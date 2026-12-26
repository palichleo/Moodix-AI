//! Les essais du catalogue (tests/native-workflows.mjs, tests/native-catalog.mjs, ce qui ne passe pas par l'outil du
//! chat ni le Studio). La comparaison avec l'ancien code sur tous les workflows livrés : rust/outils/comparer-catalogue.mjs.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use super::catalogue::{Catalogue, Enregistrement, Etat, raison_nommee, verifier_fichiers};
use super::regles::{empreinte, parties_changees, reglages_propres, stabiliser, verifier};
use super::travail::{
    self, DemandeFichier, EchecFichier, Fichiers, Options, Trouve, lora_des_sujets, reglages_modifiables,
    reglages_non_lus,
};
use super::{Origine, definitions, fichiers_du_dossier, lire};
use crate::familles::{self, Familles};

fn racine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn familles() -> Familles {
    familles::lire(&racine().join("runner/families")).unwrap()
}

fn livre(id_court: &str) -> Value {
    let (_, chemin) = fichiers_du_dossier(&racine().join("runner/workflows"))
        .unwrap()
        .into_iter()
        .find(|(id, _)| id.starts_with(id_court))
        .unwrap();
    serde_json::from_slice(&fs::read(chemin).unwrap()).unwrap()
}

/// Le faux registre des essais : chaque identifiant a son chemin, sauf ceux dits absents ou impropres.
#[derive(Default)]
struct Faux {
    absents: Vec<&'static str>,
    impropres: Vec<&'static str>,
}

impl Fichiers for Faux {
    fn resoudre(&self, id: &str, demande: DemandeFichier<'_>) -> Result<Trouve, EchecFichier> {
        let refus = |texte: String| {
            axolithe_core::Probleme::new(axolithe_core::Code::FichierModeleInvalide).avec("raison", texte)
        };
        if self.absents.contains(&id) {
            return Err(EchecFichier::Absent(refus(format!("Asset {id} not found"))));
        }
        if self.impropres.contains(&id) {
            return Err(EchecFichier::Refuse(refus(format!(
                "Asset {id} has incompatible kind; expected {}",
                demande.sorte
            ))));
        }
        Ok(Trouve {
            chemin: std::env::temp_dir().join(id),
            automatique: false,
            vocabulaire: None,
        })
    }

    fn choisir(&self, sorte: &str, _famille: &str, _encodeur: Option<&Path>) -> Option<Trouve> {
        Some(Trouve {
            chemin: std::env::temp_dir().join(format!("auto-{sorte}")),
            automatique: true,
            vocabulaire: None,
        })
    }

    fn vocabulaire_encodeur(&self, _chemin: &Path) -> Option<i64> {
        None
    }
}

fn fixture() -> Value {
    json!({
        "schemaVersion": 1,
        "id": "portrait",
        "name": "Portrait",
        "description": "For portraits",
        "enabled": true,
        "pipeline": "krea2",
        "mediaType": "image",
        "components": {
            "model": { "policy": "fixed", "asset": "model" },
            "textEncoder": { "policy": "fixed", "asset": "textEncoder" },
            "tokenizer": { "policy": "fixed", "asset": "tokenizer" },
            "vae": { "policy": "fixed", "asset": "vae" }
        },
        "parameters": {
            "prompt": { "policy": "model", "type": "string", "maxLength": 8000 },
            "seed": { "policy": "random", "type": "integer" },
            "width": { "policy": "fixed", "value": 512 },
            "height": { "policy": "fixed", "value": 512 },
            "steps": { "policy": "fixed", "value": 8 },
            "cfg": { "policy": "fixed", "value": 1 },
            "denoise": { "policy": "fixed", "value": 1 }
        },
        "loras": [{
            "id": "style",
            "asset": "lora",
            "description": "A style",
            "enabled": { "policy": "off" },
            "strength": { "policy": "fixed", "value": 0.5 }
        }],
        "references": []
    })
}

fn graine(n: i64) -> Options {
    Options {
        graine: Some(json!(n)),
        ..Options::default()
    }
}

fn job(workflow: &Value, arguments: Value, options: &Options) -> Result<Value, String> {
    travail::travail(workflow, &arguments, &Faux::default(), options, &familles()).map_err(|refus| refus.texte())
}

#[test]
fn les_workflows_livres_se_lisent_tous_sans_rien_perdre() {
    let familles = familles();
    let dossier = racine().join("runner/workflows");
    let fichiers = fichiers_du_dossier(&dossier).unwrap();
    assert!(fichiers.len() >= 18);
    for (id, chemin) in &fichiers {
        let workflow = lire(chemin, id, &familles).unwrap_or_else(|erreur| panic!("{id} : {erreur}"));
        let ecrit: Value = serde_json::from_slice(&fs::read(chemin).unwrap()).unwrap();
        // Lu tel qu'il est écrit, clés dans leur ordre, avec son empreinte en dernier.
        let mut relu = workflow.objet().clone();
        assert_eq!(relu.keys().next_back().map(String::as_str), Some("digest"));
        relu.shift_remove("digest");
        assert_eq!(Value::Object(relu), ecrit, "{id}");
    }
}

#[test]
fn un_schema_refuse_l_inconnu_et_tient_les_bornes_de_la_famille() {
    let familles = familles();
    for (cle, valeur) in [
        ("schemaVersion", json!(2)),
        ("module", json!("custom.py")),
        ("pipeline", json!("arbitrary")),
        ("pipeline", json!(["krea2"])),
        ("mediaType", json!("video")),
    ] {
        let mut workflow = fixture();
        workflow[cle] = valeur;
        assert!(verifier(&workflow, &familles).is_err(), "{cle}");
    }
    let mut workflow = fixture();
    workflow["parameters"]["seed"] = json!({ "policy": "random", "type": "number" });
    assert_eq!(
        verifier(&workflow, &familles).unwrap_err().texte(),
        "Random seed type must be integer"
    );
    let mut workflow = fixture();
    workflow["parameters"]["width"] =
        json!({ "policy": "model", "type": "integer", "choices": [512, 768], "default": 512 });
    assert_eq!(
        verifier(&workflow, &familles).unwrap().parametres()["width"]["default"],
        512
    );
    workflow["parameters"]["width"]["choices"] = json!([513]);
    assert!(verifier(&workflow, &familles).unwrap_err().texte().contains("multiple"));
    let mut workflow = fixture();
    workflow["parameters"]["denoise"]["value"] = json!(0);
    assert_eq!(
        verifier(&workflow, &familles).unwrap_err().texte(),
        "Débruitage : plus de 0 et 1 au plus."
    );
}

#[test]
fn un_nombre_ecrit_avec_un_point_zero_est_le_meme_entier() {
    let familles = familles();
    let mut ecrit = fixture();
    ecrit["parameters"]["steps"]["value"] = json!(8.0);
    let avec = verifier(&ecrit, &familles).unwrap();
    let sans = verifier(&fixture(), &familles).unwrap();
    assert_eq!(avec.empreinte(), sans.empreinte());
    let travail = job(&ecrit, json!({ "prompt": "un chat" }), &graine(5)).unwrap();
    assert_eq!(
        axolithe_core::json::ecrire(&travail["parameters"]["steps"]),
        "8",
        "le moteur reçoit un entier"
    );
}

#[test]
fn les_loras_et_les_composants_ne_prennent_que_ce_qui_est_permis() {
    let mut workflow = fixture();
    workflow["loras"][0]["enabled"] = json!({ "policy": "model", "default": false });
    workflow["loras"][0]["strength"] =
        json!({ "policy": "model", "type": "number", "min": 0, "max": 1, "default": 0.5 });
    let fait = job(
        &workflow,
        json!({ "prompt": "test", "loras": { "style": { "enabled": true, "strength": 0.75 } } }),
        &graine(7),
    )
    .unwrap();
    assert_eq!(
        fait["loras"],
        json!([{ "id": "style", "path": std::env::temp_dir().join("lora").to_string_lossy(), "strength": 0.75 }])
    );
    assert_eq!(
        job(
            &workflow,
            json!({ "prompt": "test", "loras": { "style": { "enabled": true, "strength": 1.1 } } }),
            &graine(7)
        )
        .unwrap_err(),
        "Intensité du LoRA « A style » : entre 0 et 1."
    );
    assert_eq!(
        job(
            &fixture(),
            json!({ "prompt": "test", "loras": { "style": { "enabled": true } } }),
            &graine(7)
        )
        .unwrap_err(),
        "Activation du LoRA « A style » : valeur fixée par ce workflow, elle ne se change pas."
    );
    assert_eq!(
        job(
            &workflow,
            json!({ "prompt": "test", "components": { "model": "/arbitrary/file" } }),
            &graine(7)
        )
        .unwrap_err(),
        "« Modèle » : fichier fixé par ce workflow, il ne se change pas."
    );
    let mut signe = fixture();
    signe["loras"][0]["enabled"] = json!({ "policy": "fixed", "value": true });
    signe["loras"][0]["strength"]["value"] = json!(-0.5);
    assert_eq!(
        job(&signe, json!({ "prompt": "test" }), &graine(1)).unwrap()["loras"][0]["strength"],
        -0.5
    );
    signe["loras"][0]["strength"]["value"] = json!(-4.1);
    assert_eq!(
        verifier(&signe, &familles()).unwrap_err().texte(),
        "Intensité du LoRA « A style » : entre -4 et 4."
    );
}

#[test]
fn le_resolveur_refuse_ce_qui_est_tenu_et_ce_qui_sort_des_bornes() {
    let mut workflow = fixture();
    workflow["parameters"]["steps"] =
        json!({ "policy": "model", "type": "integer", "min": 1, "max": 12, "default": 8 });
    for (arguments, attendu) in [
        (
            json!({ "prompt": "test", "width": 512 }),
            "Largeur : valeur fixée par ce workflow, elle ne se change pas.",
        ),
        (
            json!({ "prompt": "test", "seed": 2 }),
            "Seed : tirée à chaque création par ce workflow, elle ne se donne pas ainsi.",
        ),
        (json!({ "prompt": "test", "steps": 13 }), "Étapes : entre 1 et 12."),
        (
            json!({ "prompt": "test", "module": "os" }),
            "Unsupported or invalid workflow arguments",
        ),
    ] {
        assert_eq!(job(&workflow, arguments, &Options::default()).unwrap_err(), attendu);
    }
    let options = Options {
        graine: Some(json!(0)),
        id: Some("job-one".into()),
        ..Options::default()
    };
    let fait = job(&workflow, json!({ "prompt": "test", "steps": 10 }), &options).unwrap();
    assert_eq!(fait["id"], "job-one");
    assert_eq!(fait["parameters"]["seed"], 0);
    assert_eq!(fait["parameters"]["steps"], 10);
    assert_eq!(fait["loras"], json!([]));
    assert_eq!(fait["workflowId"], "portrait");
    // Une graine tirée : un entier sûr pour JavaScript.
    let tiree = job(&workflow, json!({ "prompt": "test" }), &Options::default()).unwrap()["parameters"]["seed"]
        .as_u64()
        .unwrap();
    assert!(tiree <= 9_007_199_254_740_991);
}

#[test]
fn l_enrichissement_garde_ses_reglages_et_un_modele_de_prompt_se_fait_une_fois() {
    let mut workflow = fixture();
    workflow["parameters"]["expandPrompt"] = json!({ "policy": "fixed", "value": true });
    workflow["promptExpansion"] = json!({
        "template": "Rewrite {{prompt}}", "maxTokens": 512, "temperature": 0.5, "topK": 64, "topP": 0.95,
        "minP": 0.05, "repetitionPenalty": 1.05, "seed": 0, "suffix": ", style"
    });
    let fait = job(&workflow, json!({ "prompt": "a scene" }), &graine(5)).unwrap();
    assert_eq!(fait["promptExpansion"], workflow["promptExpansion"]);
    assert_eq!(fait["parameters"]["prompt"], "a scene");
    workflow["promptExpansion"]["template"] = json!("missing placeholder");
    assert!(
        verifier(&workflow, &familles())
            .unwrap_err()
            .texte()
            .contains("placeholder")
    );
    workflow.as_object_mut().unwrap().shift_remove("promptExpansion");
    assert!(
        verifier(&workflow, &familles())
            .unwrap_err()
            .texte()
            .contains("expansion")
    );
    workflow["parameters"]["expandPrompt"]["value"] = json!(false);
    workflow["promptTemplate"] = json!("{{prompt}}, style");
    assert_eq!(
        job(&workflow, json!({ "prompt": "a scene" }), &graine(5)).unwrap()["parameters"]["prompt"],
        "a scene, style"
    );
}

#[test]
fn un_prompt_n_est_enrichi_qu_une_fois_et_seulement_pour_creer() {
    let mut workflow = fixture();
    workflow["parameters"]["expandPrompt"] = json!({ "policy": "fixed", "value": true });
    workflow["promptExpansion"] = json!(familles().get("krea2").unwrap())["promptExpansionDefault"].clone();
    workflow["references"] = json!([{ "id": "source", "role": "img2img", "required": false, "name": "Source" }]);
    let enrichi = |arguments: Value, options: &Options| {
        let fait = job(&workflow, arguments, options).unwrap();
        // Le moteur reçoit la consigne quand il réécrit, et jamais autrement.
        assert_eq!(
            fait.get("promptExpansion").is_some(),
            fait["parameters"]["expandPrompt"] == json!(true)
        );
        fait["parameters"]["expandPrompt"].clone()
    };
    // Tapé en quelques mots : enrichi.
    assert_eq!(
        enrichi(json!({ "prompt": "un phare la nuit" }), &graine(5)),
        json!(true)
    );
    // Déjà détaillé à la main : il part tel quel, même en français (compté en lettres, pas en octets).
    assert_eq!(enrichi(json!({ "prompt": "é".repeat(140) }), &graine(5)), json!(false));
    assert_eq!(enrichi(json!({ "prompt": "é".repeat(139) }), &graine(5)), json!(true));
    // Écrit par Axolithe : déjà enrichi, même court.
    let tel_quel = Options {
        tel_quel: true,
        ..graine(5)
    };
    assert_eq!(
        enrichi(json!({ "prompt": "un phare la nuit" }), &tel_quel),
        json!(false)
    );
    // Une image à modifier garde les mots de l'utilisateur.
    let a_venir = Options {
        entrees_a_venir: true,
        ..graine(5)
    };
    let modifier = json!({ "prompt": "en rouge", "references": [{ "input": "source", "image": 0 }] });
    assert_eq!(enrichi(modifier, &a_venir), json!(false));
    // Éteint dans le modèle : il le reste.
    let mut eteint = workflow.clone();
    eteint["parameters"]["expandPrompt"]["value"] = json!(false);
    let fait = job(&eteint, json!({ "prompt": "un phare la nuit" }), &graine(5)).unwrap();
    assert_eq!(fait["parameters"]["expandPrompt"], json!(false));
}

#[test]
fn les_reglages_implicites_de_krea_font_un_travail_complet() {
    let mut workflow = fixture();
    let parametres = workflow["parameters"].as_object_mut().unwrap();
    parametres.shift_remove("cfg");
    parametres.shift_remove("denoise");
    let fait = job(&workflow, json!({ "prompt": "a scene" }), &graine(5)).unwrap();
    assert_eq!(fait["parameters"]["cfg"], 1);
    assert_eq!(fait["parameters"]["denoise"], 1);
}

#[test]
fn l_empreinte_ne_depend_ni_de_l_ordre_ni_des_noms_de_fichiers() {
    let familles = familles();
    let une = verifier(&fixture(), &familles).unwrap();
    let inverse: serde_json::Map<String, Value> = fixture().as_object().unwrap().clone().into_iter().rev().collect();
    assert_eq!(
        verifier(&Value::Object(inverse), &familles).unwrap().empreinte(),
        une.empreinte()
    );
    let mut nomme = fixture();
    nomme["components"]["model"]["file"] = json!("krea2.safetensors");
    nomme["loras"][0]["description"] = json!("");
    let mut sans_description = fixture();
    sans_description["loras"][0]
        .as_object_mut()
        .unwrap()
        .shift_remove("description");
    sans_description["loras"][0]["description"] = json!("");
    assert_eq!(empreinte(&nomme), empreinte(&sans_description));
    assert_ne!(empreinte(&fixture()), empreinte(&nomme));
}

#[test]
fn un_reglage_laisse_a_l_assistant_est_rendu_a_l_utilisateur() {
    let familles = familles();
    let mut workflow = fixture();
    workflow["parameters"]["steps"] = json!({ "policy": "model", "type": "integer", "min": 4, "max": 12 });
    workflow["parameters"]["width"] = json!({ "policy": "model", "type": "integer", "default": 768 });
    let propre = stabiliser(&workflow, &familles).unwrap();
    // Le nombre d'étapes prend celui que la famille donne à un workflow neuf, dans ses bornes ; la largeur, part de
    // la demande, reste à l'assistant.
    assert_eq!(propre.parametres()["steps"]["policy"], "fixed");
    assert_eq!(propre.parametres()["steps"]["min"], 4);
    assert_eq!(propre.parametres()["width"]["policy"], "model");
    assert!(reglages_propres(&propre, &familles).is_none());
}

#[test]
fn les_entrees_viennent_de_places_declarees_et_de_fichiers_prets() {
    let dossier = tempfile::tempdir().unwrap();
    let mut workflow = fixture();
    workflow["references"] = json!([{ "id": "source", "role": "img2img", "required": true, "name": "Source" }]);
    let arguments = json!({ "prompt": "edit", "references": [{ "input": "source", "image": 0 }] });
    assert!(
        job(&workflow, arguments.clone(), &graine(5))
            .unwrap_err()
            .contains("staged")
    );
    let chemin = dossier.path().join("source.png");
    fs::write(&chemin, "test").unwrap();
    let mut options = graine(5);
    options.entrees.insert("source".into(), json!(chemin.to_string_lossy()));
    let fait = job(&workflow, arguments.clone(), &options).unwrap();
    let reel = travail::chemin_reel(&chemin).unwrap();
    assert_eq!(
        fait["references"],
        json!([{ "input": "source", "role": "img2img", "path": reel.to_string_lossy() }])
    );
    let mut sans_chemin = arguments.clone();
    sans_chemin["references"][0] = json!({ "input": "source", "path": chemin.to_string_lossy() });
    assert!(job(&workflow, sans_chemin, &graine(5)).is_err());
    assert_eq!(
        job(&workflow, json!({ "prompt": "test" }), &graine(5)).unwrap_err(),
        "« Source » : une entrée est obligatoire pour ce workflow."
    );
    let a_venir = Options {
        entrees_a_venir: true,
        ..graine(5)
    };
    assert_eq!(
        job(&workflow, arguments, &a_venir).unwrap()["references"][0]["path"],
        Value::Null
    );
}

#[test]
fn une_entree_de_sujet_allume_son_lora_ou_est_refusee_en_mots() {
    let familles = familles();
    let ltx = livre("eaec4e2f");
    let a_venir = Options {
        entrees_a_venir: true,
        ..Options::default()
    };
    let avec = |entrees: Value, workflow: &Value, loras: Option<Value>| {
        let mut arguments = json!({ "prompt": "a tiger runs", "intention": "x", "references": entrees });
        if let Some(loras) = loras {
            arguments["loras"] = loras;
        }
        job(workflow, arguments, &a_venir)
    };
    let ids = |fait: Value| -> Vec<Value> {
        fait["loras"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| l["id"].clone())
            .collect()
    };
    assert_eq!(
        ids(avec(json!([{ "input": "subject-1", "image": 0 }]), &ltx, None).unwrap()),
        vec![json!("reference-slots")]
    );
    assert!(ids(avec(json!([{ "input": "start", "image": 0 }]), &ltx, None).unwrap()).is_empty());
    assert!(ids(avec(json!([]), &ltx, Some(json!({ "reference-slots": { "enabled": true } }))).unwrap()).is_empty());
    assert_eq!(
        ids(avec(
            json!([{ "input": "subject-1", "image": 0 }]),
            &ltx,
            Some(json!({ "reference-slots": { "enabled": false } }))
        )
        .unwrap()),
        vec![json!("reference-slots")]
    );
    let verifie = verifier(&ltx, &familles).unwrap();
    assert_eq!(lora_des_sujets(&verifie, &familles), Some(0));
    assert!(
        travail::schema(&verifie, &familles).unwrap()["properties"]
            .get("loras")
            .is_none()
    );
    let mut sans = ltx.clone();
    sans["loras"][0]["enabled"] = json!({ "policy": "off" });
    assert_eq!(
        avec(json!([{ "input": "subject-1", "image": 0 }]), &sans, None).unwrap_err(),
        "LTX 2.5 ne peut pas utiliser de sujet : le LoRA nécessaire n’est pas activé dans ce workflow."
    );
}

#[test]
fn un_composant_facultatif_absent_est_laisse_de_cote() {
    let familles = familles();
    let mut ltx = livre("eaec4e2f");
    ltx["components"]["upscaler"] =
        json!({ "policy": "fixed", "asset": "latent-upscaler", "file": "upscaler-x2.safetensors" });
    let arguments = json!({ "prompt": "a boat", "intention": "x" });
    let a_venir = Options {
        entrees_a_venir: true,
        ..Options::default()
    };
    let fait = |faux: &Faux| travail::travail(&ltx, &arguments, faux, &a_venir, &familles);
    assert!(fait(&Faux::default()).unwrap()["components"].get("upscaler").is_some());
    let sans = fait(&Faux {
        absents: vec!["latent-upscaler"],
        ..Faux::default()
    })
    .unwrap();
    assert!(sans["components"].get("upscaler").is_none());
    assert!(sans["components"].get("model").is_some());
    let impropre = fait(&Faux {
        impropres: vec!["latent-upscaler"],
        ..Faux::default()
    });
    assert!(impropre.unwrap_err().texte().contains("incompatible kind"));
}

#[test]
fn le_debruitage_de_krea_ne_vaut_qu_avec_une_image_a_modifier() {
    let krea = livre("fefb88eb");
    let image = json!([{ "input": "source", "image": 0 }]);
    let fait = |workflow: &Value, entrees: Option<&Value>, changes: Value| {
        let mut arguments = json!({ "prompt": "a boat" });
        if let Some(entrees) = entrees {
            arguments["references"] = entrees.clone();
        }
        let options = Options {
            entrees_a_venir: true,
            changes: changes.as_object().cloned().unwrap_or_default(),
            ..graine(1)
        };
        job(workflow, arguments, &options).unwrap()["parameters"]["denoise"].clone()
    };
    assert_eq!(fait(&krea, Some(&image), json!({})), 0.6);
    assert_eq!(fait(&krea, None, json!({})), 1);
    let mut sien = fixture();
    sien["references"] = json!([{ "id": "source", "role": "img2img", "required": false }]);
    assert_eq!(fait(&sien, Some(&image), json!({})), 1);
    sien["parameters"]["denoise"]["value"] = json!(0.5);
    assert_eq!(fait(&sien, Some(&image), json!({})), 0.5);
    assert_eq!(fait(&sien, None, json!({})), 1);
    // Une valeur changée avant de confirmer : prise avec l'image, sans effet sans elle.
    assert_eq!(fait(&sien, Some(&image), json!({ "denoise": 0.3 })), 0.3);
    assert_eq!(fait(&sien, None, json!({ "denoise": 0.3 })), 1);
}

#[test]
fn un_reglage_inutilise_ou_non_lu_n_est_pas_a_changer() {
    let familles = familles();
    let mut workflow = fixture();
    workflow["parameters"]["attention"] = json!({ "policy": "fixed", "value": "pytorch" });
    let fait = job(&workflow, json!({ "prompt": "test" }), &graine(1)).unwrap();
    assert_eq!(fait["parameters"]["attention"], "pytorch");
    let verifie = verifier(&workflow, &familles).unwrap();
    let parametres = fait["parameters"].as_object().unwrap();
    let mut cles: Vec<String> = reglages_modifiables(&verifie, parametres, false, None, &familles)
        .unwrap()
        .into_iter()
        .map(|element| element["key"].as_str().unwrap().to_string())
        .collect();
    cles.sort();
    assert_eq!(cles, ["cfg", "denoise", "height", "seed", "steps", "width"]);
    let options = Options {
        changes: json!({ "attention": "comfy_kitchen", "steps": 9 })
            .as_object()
            .cloned()
            .unwrap(),
        ..graine(1)
    };
    let change = job(&workflow, json!({ "prompt": "test" }), &options).unwrap();
    assert_eq!(change["parameters"]["attention"], "pytorch");
    assert_eq!(change["parameters"]["steps"], 9);
    let options = Options {
        changes: json!({ "sampler": "euler" }).as_object().cloned().unwrap(),
        ..graine(1)
    };
    assert!(
        job(&workflow, json!({ "prompt": "test" }), &options)
            .unwrap_err()
            .contains("cannot be edited")
    );
    // LTX 2.5 : ce qui n'est lu qu'avec une entrée sort du travail sans elle.
    let ltx = livre("eaec4e2f");
    let verifie = verifier(&ltx, &familles).unwrap();
    let non_lus: Vec<String> = reglages_non_lus(&verifie, &[json!({ "input": "start" })], &familles)
        .unwrap()
        .into_iter()
        .map(|(nom, valeur)| {
            assert!(valeur.is_none());
            nom
        })
        .collect();
    assert_eq!(non_lus, ["end_strength", "overlap_frames", "follow_sound"]);
    let options = Options {
        entrees_a_venir: true,
        changes: json!({ "end_strength": 0.2, "start_strength": 0.9 })
            .as_object()
            .cloned()
            .unwrap(),
        ..graine(1)
    };
    let fait = job(
        &ltx,
        json!({ "prompt": "a boat", "intention": "x", "references": [{ "input": "start", "image": 0 }] }),
        &options,
    )
    .unwrap();
    assert_eq!(fait["parameters"]["start_strength"], 0.9);
    assert!(fait["parameters"].get("end_strength").is_none());
    assert!(fait["parameters"].get("overlap_frames").is_none());
}

#[test]
fn un_brouillon_importe_est_liste_a_verifier_jamais_lance() {
    let familles = familles();
    let mut brouillon = fixture();
    brouillon["id"] = json!("imported");
    brouillon["name"] = json!("Importé");
    brouillon["enabled"] = json!(false);
    brouillon["importDraft"] = json!({
        "source": { "3": { "class_type": "KSampler" } },
        "extras": [{ "id": "cfg", "label": "CFG", "value": 1 }],
        "format": "comfy-api",
        "files": { "model": "krea2.safetensors" },
        "warnings": ["Un nœud du workflow d’origine est ignoré."],
        "blockers": []
    });
    let dossier = tempfile::tempdir().unwrap();
    fs::write(dossier.path().join("imported.json"), brouillon.to_string()).unwrap();
    let catalogue = Catalogue::new(dossier.path(), None);
    let (liste, ecartes) = catalogue
        .liste(
            &familles,
            &Etat::default(),
            None,
            &Faux::default(),
            &serde_json::Map::new(),
        )
        .unwrap();
    assert!(ecartes.is_empty());
    assert_eq!(liste[0]["ready"], false);
    assert_eq!(liste[0]["importSummary"], true);
    assert_eq!(
        liste[0]["unavailableReason"],
        "Brouillon importé · à vérifier avant activation"
    );
    assert_eq!(
        liste[0]["importDraft"],
        json!({ "format": "comfy-api", "files": { "model": "krea2.safetensors" },
                "warnings": ["Un nœud du workflow d’origine est ignoré."], "blockers": [] })
    );
    let lu = catalogue.lire("imported", &familles, &Etat::default(), None).unwrap();
    let options = Options {
        a_la_main: true,
        ..Options::default()
    };
    assert_eq!(
        job(&lu.en_valeur(), json!({ "prompt": "test" }), &options).unwrap_err(),
        "Ce workflow est un brouillon importé, pas un outil exécutable."
    );
    brouillon["enabled"] = json!(true);
    assert!(verifier(&brouillon, &familles).unwrap().import_draft().is_none());
    brouillon["importDraft"]["blockers"] = json!(["Pas de VAE."]);
    assert_eq!(
        verifier(&brouillon, &familles).unwrap_err().texte(),
        "Ce brouillon ne peut pas encore être exécuté : Pas de VAE."
    );
}

#[test]
fn ce_qui_manque_ici_est_dit_sous_le_nom_du_modele() {
    let dite =
        |etiquette: &str| format!("{etiquette} demande une carte graphique NVIDIA : son pilote n’en voit aucune.");
    assert_eq!(raison_nommee(&dite("LTX2.5"), "LTX2.5", "LTX 2.5"), dite("LTX 2.5"));
    assert_eq!(
        raison_nommee("Krea2x demande une carte", "Krea2", "Krea 2"),
        "Krea2x demande une carte"
    );
    assert_eq!(
        raison_nommee("Rien pour Krea2 ici", "Krea2", "Krea 2"),
        "Rien pour Krea2 ici"
    );
    let familles = familles();
    let dossier = tempfile::tempdir().unwrap();
    let mut workflow = fixture();
    workflow["name"] = json!("Krea 2");
    fs::write(dossier.path().join("portrait.json"), workflow.to_string()).unwrap();
    let catalogue = Catalogue::new(dossier.path(), None);
    let capacites = json!({ "krea2": { "ready": false, "hardware": true, "reason": dite("Krea2") } });
    let (liste, _) = catalogue
        .liste(
            &familles,
            &Etat::default(),
            None,
            &Faux::default(),
            capacites.as_object().unwrap(),
        )
        .unwrap();
    assert_eq!(liste[0]["ready"], false);
    assert_eq!(liste[0]["unavailableKind"], "hardware");
    assert_eq!(liste[0]["unavailableReason"], dite("Krea 2"));
    // Ses fichiers absents en plus : la même raison, rien à télécharger pour une machine qui n'en ferait rien.
    let (liste, _) = catalogue
        .liste(
            &familles,
            &Etat::default(),
            None,
            &Faux {
                absents: vec!["vae"],
                ..Faux::default()
            },
            capacites.as_object().unwrap(),
        )
        .unwrap();
    assert_eq!(liste[0]["unavailableKind"], "hardware");
    assert_eq!(liste[0]["unavailableReason"], dite("Krea 2"));
    // Un fichier qui manque : dit dans les mots de l'utilisateur, et proposé au téléchargement.
    let (liste, _) = catalogue
        .liste(
            &familles,
            &Etat::default(),
            None,
            &Faux {
                absents: vec!["vae"],
                ..Faux::default()
            },
            &serde_json::Map::new(),
        )
        .unwrap();
    assert_eq!(liste[0]["unavailableKind"], "files");
    assert_eq!(
        liste[0]["unavailableReason"],
        "Fichier introuvable pour « VAE » : choisissez-le avec « Localiser », sur la page de ce modèle."
    );
}

fn enregistrer(
    catalogue: &Catalogue,
    workflow: &Value,
    garde: Option<&Value>,
) -> Result<(super::Workflow, Option<Etat>), String> {
    let nom = |_: &str| None;
    let avec = Enregistrement {
        fichiers: &Faux::default(),
        nom_du_fichier: &nom,
        versions: None,
        maintenant: 1000,
    };
    catalogue
        .enregistrer(workflow, &familles(), garde, &avec)
        .map_err(|refus| refus.texte())
}

#[test]
fn un_fichier_de_l_utilisateur_abime_ne_fait_rien_planter_et_n_est_jamais_ecrase() {
    let familles = familles();
    let dossier = tempfile::tempdir().unwrap();
    let catalogue = Catalogue::new(dossier.path(), None);
    let (garde, _) = enregistrer(&catalogue, &fixture(), None).unwrap();
    let avant = fs::read_to_string(dossier.path().join("portrait.json")).unwrap();
    // Écrit comme l'ancien serveur l'écrivait : JSON.stringify(…, null, 2), sans l'empreinte.
    assert!(avant.starts_with("{\n  \"schemaVersion\": 1,\n  \"id\": \"portrait\""));
    assert!(!avant.contains("digest"));
    let mut impropre = fixture();
    impropre["components"]["vae"]["asset"] = json!("missing");
    let refus = Catalogue::enregistrer(
        &catalogue,
        &impropre,
        &familles,
        None,
        &Enregistrement {
            fichiers: &Faux {
                absents: vec!["missing"],
                ..Faux::default()
            },
            nom_du_fichier: &|_: &str| None,
            versions: None,
            maintenant: 0,
        },
    );
    assert!(refus.is_err());
    assert_eq!(fs::read_to_string(dossier.path().join("portrait.json")).unwrap(), avant);
    let mut change = fixture();
    change["description"] = json!("Changed");
    assert_ne!(
        enregistrer(&catalogue, &change, None).unwrap().0.empreinte(),
        garde.empreinte()
    );
    fs::write(dossier.path().join("broken.json"), "{oops").unwrap();
    let (liste, ecartes) = catalogue
        .liste(
            &familles,
            &Etat::default(),
            None,
            &Faux::default(),
            &json!({ "krea2": true }).as_object().cloned().unwrap(),
        )
        .unwrap();
    assert_eq!(liste.len(), 1);
    assert_eq!(liste[0]["ready"], true);
    assert!(ecartes[0].starts_with("Skipped workflow broken.json"));
    assert_eq!(fs::read_to_string(dossier.path().join("broken.json")).unwrap(), "{oops");
    // Enregistrer par-dessus un fichier abîmé le met à part, jamais ne l'écrase.
    fs::write(dossier.path().join("portrait.json"), "{abîmé").unwrap();
    enregistrer(&catalogue, &fixture(), None).unwrap();
    let a_part: Vec<String> = fs::read_dir(dossier.path())
        .unwrap()
        .map(|entree| entree.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|nom| nom.starts_with("portrait.illisible-"))
        .collect();
    assert_eq!(a_part.len(), 1);
    assert_eq!(fs::read_to_string(dossier.path().join(&a_part[0])).unwrap(), "{abîmé");
    assert!(lire(&dossier.path().join("portrait.json"), "portrait", &familles).is_ok());
}

#[test]
fn un_etat_abime_empeche_d_enregistrer_de_retablir_et_de_montrer() {
    let dossier = tempfile::tempdir().unwrap();
    let catalogue = Catalogue::new(dossier.path(), None);
    let abime = json!({ "basedOn": [] });
    assert_eq!(
        enregistrer(&catalogue, &fixture(), Some(&abime)).unwrap_err(),
        "Le fichier d’état des workflows ne se lit pas."
    );
    assert!(
        catalogue
            .retablir("portrait", &familles(), Some(&abime), None, 0)
            .is_err()
    );
    assert!(Catalogue::montrer_caches(Some(&abime)).is_err());
    // Lu sans rigueur pour lister : un état vide.
    assert_eq!(Etat::lire(Some(&abime), false).unwrap(), Etat::default());
}

/// Un catalogue avec un dossier de workflows livrés à lui (`portrait`) et un dossier de l'utilisateur.
fn deux_dossiers() -> (tempfile::TempDir, Catalogue, PathBuf, PathBuf) {
    let dossier = tempfile::tempdir().unwrap();
    let livres = dossier.path().join("livres");
    let siens = dossier.path().join("workflow");
    fs::create_dir_all(&livres).unwrap();
    fs::write(livres.join("portrait.json"), fixture().to_string()).unwrap();
    let catalogue = Catalogue::new(&siens, Some(&livres));
    (dossier, catalogue, livres, siens)
}

#[test]
fn un_workflow_livre_enregistre_sans_changement_reste_livre() {
    let familles = familles();
    let (_dossier, catalogue, _livres, siens) = deux_dossiers();
    let (liste, _) = catalogue
        .liste(
            &familles,
            &Etat::default(),
            None,
            &Faux::default(),
            &json!({ "krea2": { "ready": true } }).as_object().cloned().unwrap(),
        )
        .unwrap();
    assert_eq!(
        (liste[0]["ready"].clone(), liste[0]["builtin"].clone()),
        (json!(true), json!(true))
    );
    let (garde, etat) = enregistrer(&catalogue, &fixture(), None).unwrap();
    assert_eq!(garde.id(), "portrait");
    assert!(!siens.join("portrait.json").exists());
    assert!(etat.unwrap().base.is_empty());
}

#[test]
fn une_mise_a_jour_ne_remplace_jamais_un_workflow_modifie() {
    let familles = familles();
    let (_dossier, catalogue, livres, siens) = deux_dossiers();
    let mut sien = fixture();
    sien["parameters"]["steps"]["value"] = json!(6);
    let (_, etat) = enregistrer(&catalogue, &sien, None).unwrap();
    let etat = etat.unwrap();
    assert!(etat.base.contains_key("portrait"));
    assert!(siens.join("portrait.json").exists());
    // Une mise à jour change la version livrée : seule la sienne est listée.
    let mut nouvelle = fixture();
    nouvelle["parameters"]["steps"]["value"] = json!(10);
    fs::write(livres.join("portrait.json"), nouvelle.to_string()).unwrap();
    let lus = catalogue.entrees(&familles, &etat, None).unwrap();
    assert_eq!(lus.entrees.len(), 1);
    assert_eq!(lus.entrees[0].origine, Origine::Modifie);
    assert_eq!(lus.entrees[0].workflow.parametres()["steps"]["value"], 6);
    let (liste, _) = catalogue
        .liste(&familles, &etat, None, &Faux::default(), &serde_json::Map::new())
        .unwrap();
    assert_eq!(liste[0]["customized"], true);
    assert_eq!(liste[0]["base"]["parameters"]["steps"]["value"], 10);
    // « Rétablir » reprend celle livrée, et dit ce qui a changé.
    let etat = catalogue
        .retablir("portrait", &familles, Some(&etat.en_valeur()), None, 2000)
        .unwrap();
    assert!(!siens.join("portrait.json").exists());
    assert_eq!(etat.changes["portrait"]["steps"], 2000);
    assert!(catalogue.retablir("portrait", &familles, None, None, 0).is_err());
}

#[test]
fn un_workflow_livre_nomme_comme_un_des_siens_devient_v2_et_un_cache_le_reste() {
    let familles = familles();
    let (_dossier, catalogue, _livres, siens) = deux_dossiers();
    fs::create_dir_all(&siens).unwrap();
    let mut autre = fixture();
    autre["id"] = json!("autre");
    autre["name"] = json!(" portrait ");
    fs::write(siens.join("autre.json"), autre.to_string()).unwrap();
    let noms: Vec<String> = catalogue
        .entrees(&familles, &Etat::default(), None)
        .unwrap()
        .entrees
        .iter()
        .map(|entree| entree.workflow.nom().to_string())
        .collect();
    assert_eq!(noms, ["portrait", "Portrait V2"]);
    let livre = super::lire(
        &catalogue.dossier().join("../livres/portrait.json"),
        "portrait",
        &familles,
    )
    .unwrap();
    let mut etat = Etat::default();
    etat.caches
        .insert("portrait".into(), json!(empreinte(&livre.en_valeur())));
    assert_eq!(catalogue.entrees(&familles, &etat, None).unwrap().entrees.len(), 1);
    assert_eq!(catalogue.nombre_caches(&etat).unwrap(), 1);
    assert!(
        Catalogue::montrer_caches(Some(&etat.en_valeur()))
            .unwrap()
            .caches
            .is_empty()
    );
}

#[test]
fn les_copies_laissees_par_d_anciennes_versions() {
    let familles = familles();
    let (dossier, catalogue, _livres, siens) = deux_dossiers();
    fs::create_dir_all(&siens).unwrap();
    // Une copie identique à la version livrée part ; une copie modifiée reste, fondée sur celle d'aujourd'hui ;
    // une copie identique à une ancienne version livrée part aussi.
    fs::write(siens.join("portrait.json"), fixture().to_string()).unwrap();
    let adoption = catalogue.adopter_livres(&familles, None, None).unwrap();
    assert_eq!(adoption.retirees, ["portrait"]);
    let mut modifiee = fixture();
    modifiee["parameters"]["steps"]["value"] = json!(5);
    fs::write(siens.join("portrait.json"), modifiee.to_string()).unwrap();
    let historique = dossier.path().join("workflow-history.json");
    fs::write(&historique, json!({ "workflows": { "portrait": [] } }).to_string()).unwrap();
    let adoption = catalogue.adopter_livres(&familles, None, Some(&historique)).unwrap();
    assert_eq!(adoption.gardees, ["portrait"]);
    let etat = adoption.etat.unwrap();
    assert!(etat.base.contains_key("portrait"));
    // Enregistrée par l'utilisateur : jamais comparée, même identique à une ancienne version.
    fs::write(
        &historique,
        json!({ "workflows": { "portrait": [empreinte(&modifiee)] } }).to_string(),
    )
    .unwrap();
    let adoption = catalogue
        .adopter_livres(&familles, Some(&etat.en_valeur()), Some(&historique))
        .unwrap();
    assert_eq!(adoption.gardees, ["portrait"]);
    assert!(siens.join("portrait.json").exists());
    let adoption = catalogue.adopter_livres(&familles, None, Some(&historique)).unwrap();
    assert_eq!(adoption.retirees, ["portrait"]);
}

#[test]
fn ltx_est_livre_en_largeur_et_ses_copies_non_modifiees_suivent() {
    // Le workflow livré est en largeur, le format d'une vidéo ordinaire. Il est passé de la hauteur à la largeur quand
    // Axolithe lisait mal la demande avec LTX 2.5 : la hauteur en souffrait le plus. Une copie de sa version d'avant,
    // jamais modifiée, part ; une copie modifiée garde sa hauteur.
    let familles = familles();
    let ltx = livre("eaec4e2f");
    let id = ltx["id"].as_str().unwrap().to_string();
    let taille = |de: &Value| (de["width"].clone(), de["height"].clone());
    assert_eq!(
        taille(&ltx["profiles"]["draft"]["parameters"]),
        (json!(512), json!(288))
    );
    assert_eq!(
        taille(&ltx["profiles"]["final"]["parameters"]),
        (json!(1600), json!(896))
    );
    let mut avant = ltx.clone();
    for (version, largeur, hauteur) in [("draft", 288, 512), ("final", 896, 1600)] {
        avant["profiles"][version]["parameters"]["width"] = json!(largeur);
        avant["profiles"][version]["parameters"]["height"] = json!(hauteur);
    }
    avant["parameters"]["width"]["value"] = json!(896);
    avant["parameters"]["height"]["value"] = json!(1600);

    let dossier = tempfile::tempdir().unwrap();
    let copie = dossier.path().join(format!("{id}.json"));
    let catalogue = Catalogue::new(dossier.path(), Some(&racine().join("runner/workflows")));
    let historique = racine().join("runner/workflow-history.json");
    fs::write(&copie, avant.to_string()).unwrap();
    let adoption = catalogue.adopter_livres(&familles, None, Some(&historique)).unwrap();
    assert_eq!(adoption.retirees, [id.as_str()]);
    assert!(!copie.exists());

    avant["profiles"]["draft"]["parameters"]["fps"] = json!(30);
    fs::write(&copie, avant.to_string()).unwrap();
    let adoption = catalogue.adopter_livres(&familles, None, Some(&historique)).unwrap();
    assert_eq!(adoption.gardees, [id.as_str()]);
    let gardee: Value = serde_json::from_slice(&fs::read(&copie).unwrap()).unwrap();
    assert_eq!(
        taille(&gardee["profiles"]["draft"]["parameters"]),
        (json!(288), json!(512))
    );
}

#[test]
fn le_catalogue_garde_quand_chaque_partie_a_change() {
    let mut apres = fixture();
    apres["parameters"]["steps"]["value"] = json!(6);
    apres["parameters"]["cfg"]["description"] = json!("Dit au modèle seulement");
    apres["loras"][0]["strength"]["value"] = json!(0.8);
    assert_eq!(
        parties_changees(Some(&fixture()), Some(&apres)),
        ["steps", "lora:style"]
    );
}

#[test]
fn les_definitions_lisent_les_copies_avant_celles_livrees_sans_chercher_les_fichiers() {
    let familles = familles();
    let livres = racine().join("runner/workflows");
    let (id, chemin) = fichiers_du_dossier(&livres).unwrap().remove(0);
    let siens = tempfile::tempdir().unwrap();
    let mut copie: Value = serde_json::from_slice(&fs::read(chemin).unwrap()).unwrap();
    copie["name"] = "Ma copie".into();
    fs::write(siens.path().join(format!("{id}.json")), copie.to_string()).unwrap();
    fs::write(siens.path().join("abime.json"), "{").unwrap();
    let lues = definitions(&livres, siens.path(), &familles).unwrap();
    assert_eq!(lues.liste[0].0, Origine::Modifie);
    assert_eq!(lues.liste[0].1.nom(), "Ma copie");
    assert_eq!(lues.liste.iter().filter(|(_, w)| w.id() == id).count(), 1);
    assert_eq!(lues.ecartes.len(), 1);
    assert!(lues.ecartes[0].starts_with("Skipped workflow abime.json"));
}

#[test]
fn les_fichiers_d_un_workflow_sont_verifies() {
    let familles = familles();
    let workflow = verifier(&fixture(), &familles).unwrap();
    assert!(
        verifier_fichiers(&workflow, &Faux::default(), &familles)
            .unwrap()
            .is_empty()
    );
    let refus = verifier_fichiers(
        &workflow,
        &Faux {
            impropres: vec!["model"],
            ..Faux::default()
        },
        &familles,
    )
    .unwrap_err();
    assert!(!refus.manquant);
    assert!(
        refus
            .probleme
            .texte()
            .starts_with("Fichier incompatible pour « Modèle » : Asset model")
    );
}

#[test]
fn chaque_workflow_livre_est_dans_l_historique_et_nomme_ses_fichiers() {
    // L'empreinte d'aujourd'hui de chaque workflow livré est dans runner/workflow-history.json : une copie d'une
    // ancienne version laissée chez l'utilisateur est reconnue (adopter_livres). Deux workflows livrés n'ont jamais le
    // même nom, et chaque composant fixé nomme son fichier (une autre installation le retrouve).
    let familles = familles();
    let historique: Value =
        serde_json::from_slice(&fs::read(racine().join("runner/workflow-history.json")).unwrap()).unwrap();
    let mut noms = Vec::new();
    for (id, chemin) in fichiers_du_dossier(&racine().join("runner/workflows")).unwrap() {
        let workflow = verifier(&serde_json::from_slice(&fs::read(&chemin).unwrap()).unwrap(), &familles).unwrap();
        assert_eq!(workflow.id(), id);
        let nom = workflow.nom().to_lowercase();
        assert!(!noms.contains(&nom), "{nom} deux fois");
        noms.push(nom);
        for (role, politique) in workflow.composants() {
            if politique["policy"] == "fixed" {
                assert!(
                    politique.get("file").is_some(),
                    "{} : {role} sans son fichier",
                    workflow.nom()
                );
            }
        }
        let connues = historique["workflows"][&id].as_array().unwrap();
        assert!(connues.contains(&json!(empreinte(&workflow.en_valeur()))), "{id}");
    }
}
