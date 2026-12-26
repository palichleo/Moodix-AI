//! Les essais des versions d'un modèle (tests/model-versions.mjs) : de vrais fichiers, leur en-tête seul (le corps
//! est creux), et le vrai registre.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::{Map, Value, json};

use super::*;
use crate::registre::Lieux;
use crate::workflows::fichiers_du_dossier;

fn racine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn familles() -> Arc<Familles> {
    Arc::new(crate::familles::lire(&racine().join("runner/families")).unwrap())
}

fn livre(pipeline: &str) -> Workflow {
    let familles = familles();
    fichiers_du_dossier(&racine().join("runner/workflows"))
        .unwrap()
        .into_iter()
        .map(|(_, chemin)| verifier(&serde_json::from_slice(&fs::read(chemin).unwrap()).unwrap(), &familles).unwrap())
        .find(|w| w.pipeline() == pipeline)
        .unwrap()
}

const PROVIDED: &str = "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors";
const OWN: &str = "ltx25_essai_v1.1-int8-convrot.safetensors";
const OMNI: &str = "fasth3_omniref_8step_pruned_int8_convrot.safetensors";
const FAST: &str = "fastvideo_fasth3_8step_v2_pruned_int8_convrot.safetensors";
const FL2VA: &str = "minimax_h3_fl2va_pruned_int8_convrot.safetensors";
const REF2VA: &str = "MiniMax_H3_Ref2VA_pruned_int8_convrot.safetensors";

fn ltx() -> Vec<(&'static str, Vec<u64>)> {
    vec![
        ("adaln_single.linear.weight", vec![36864, 4096]),
        ("transformer_blocks.47.attn1.to_q.weight", vec![4096, 4096]),
        ("audio_patchify_proj.weight", vec![2048, 128]),
    ]
}

fn minimax(porte: bool) -> Vec<(&'static str, Vec<u64>)> {
    let mut tenseurs = vec![
        ("adaln_t_table", vec![1025, 8]),
        ("blocks.49.attn.qkv_proj.weight", vec![21504, 5376]),
        ("audio_patch_proj.weight", vec![5376, 32]),
        ("final_layer.video_out.weight", vec![96, 5376]),
    ];
    if porte {
        tenseurs.push(("blocks.0.attn.to_gate_compress.weight", vec![1, 5376]));
    }
    tenseurs
}

/// Un safetensors en-tête seul, de ce type de poids, son corps creux ; `titre` : `modelspec.title`.
fn poids(chemin: &Path, tenseurs: &[(&str, Vec<u64>)], genre: &str, titre: Option<&str>) {
    let largeur = if genre == "I8" || genre == "F8_E4M3" { 1 } else { 2 };
    let mut entete = Map::new();
    if let Some(titre) = titre {
        entete.insert("__metadata__".into(), json!({ "modelspec.title": titre }));
    }
    let mut place = 0;
    for (cle, forme) in tenseurs {
        let taille: u64 = forme.iter().product::<u64>() * largeur;
        entete.insert(
            (*cle).into(),
            json!({ "dtype": genre, "shape": forme, "data_offsets": [place, place + taille] }),
        );
        place += taille;
    }
    let texte = Value::Object(entete).to_string().into_bytes();
    let mut octets = (texte.len() as u64).to_le_bytes().to_vec();
    octets.extend(texte);
    let fichier = fs::File::create(chemin).unwrap();
    (&fichier).write_all(&octets).unwrap();
    fichier.set_len(octets.len() as u64 + place).unwrap();
}

/// Un GGUF en-tête seul, ses poids en Q8_0.
fn poids_gguf(chemin: &Path, tenseurs: &[(&str, Vec<u64>)]) {
    let mut octets = b"GGUF".to_vec();
    octets.extend(3u32.to_le_bytes());
    octets.extend((tenseurs.len() as u64).to_le_bytes());
    octets.extend(0u64.to_le_bytes());
    for (cle, forme) in tenseurs {
        octets.extend((cle.len() as u64).to_le_bytes());
        octets.extend(cle.as_bytes());
        octets.extend((forme.len() as u32).to_le_bytes());
        for taille in forme.iter().rev() {
            octets.extend(taille.to_le_bytes());
        }
        octets.extend(8u32.to_le_bytes());
        octets.extend(0u64.to_le_bytes());
    }
    fs::write(chemin, octets).unwrap();
}

struct DossierSeul(PathBuf);

impl Lieux for DossierSeul {
    fn racines(&self) -> Vec<PathBuf> {
        vec![self.0.clone()]
    }

    fn dossiers(&self, _famille: &str, sorte: &str) -> Vec<PathBuf> {
        if sorte == "model" || sorte == "referenceModel" {
            vec![self.0.clone()]
        } else {
            Vec::new()
        }
    }
}

struct Monde {
    _dossier: tempfile::TempDir,
    modeles: PathBuf,
    versions: VersionsDesModeles,
    garde: Arc<Mutex<Option<Value>>>,
}

fn monde() -> Monde {
    let dossier = tempfile::tempdir().unwrap();
    let modeles = dossier.path().join("diffusion_models");
    fs::create_dir_all(&modeles).unwrap();
    monde_dans(dossier, modeles)
}

fn monde_dans(dossier: tempfile::TempDir, modeles: PathBuf) -> Monde {
    let familles = familles();
    let registre = Arc::new(Registre::new(
        familles.clone(),
        Box::new(DossierSeul(modeles.clone())),
        Box::new(|| None),
        None,
        Box::new(|_| Ok(())),
    ));
    let garde = Arc::new(Mutex::new(None));
    let copie = garde.clone();
    let versions = VersionsDesModeles::new(
        familles,
        registre,
        None,
        Box::new(move |valeur: &Value| {
            *copie.lock().unwrap() = Some(valeur.clone());
            Ok(())
        }),
    );
    Monde {
        _dossier: dossier,
        modeles,
        versions,
        garde,
    }
}

fn bref(liste: &Value) -> Vec<(String, String, String, bool)> {
    liste["versions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| {
            (
                v["file"].as_str().unwrap().to_string(),
                v["source"].as_str().unwrap().to_string(),
                v["how"].as_str().unwrap().to_string(),
                v["used"] == true,
            )
        })
        .collect()
}

/// Des modèles rangés sur un autre disque, derrière un lien : la version utilisée s'y reconnaît.
#[test]
fn la_version_utilisee_se_reconnait_derriere_un_lien() {
    let dossier = tempfile::tempdir().unwrap();
    let (ranges, modeles) = (dossier.path().join("ranges"), dossier.path().join("diffusion_models"));
    fs::create_dir_all(&ranges).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&ranges, &modeles).unwrap();
    // Une jonction : un lien symbolique demande un droit que Windows ne donne pas à tous.
    #[cfg(windows)]
    {
        let jonction = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .args([&modeles, &ranges])
            .output();
        assert!(jonction.unwrap().status.success());
    }
    let m = monde_dans(dossier, modeles);
    poids(&m.modeles.join(PROVIDED), &ltx(), "I8", None);
    assert_eq!(
        bref(&m.versions.liste(&livre("ltx25"), None).unwrap()),
        [(PROVIDED.into(), "provided".into(), "direct".into(), true)]
    );
}

#[test]
fn la_version_livree_sert_une_version_choisie_est_gardee_et_son_fichier_parti_rend_la_livree() {
    let m = monde();
    let ltx25 = livre("ltx25");
    poids(&m.modeles.join(PROVIDED), &ltx(), "I8", None);
    poids(&m.modeles.join(OWN), &ltx(), "I8", None);
    // Rien de choisi : le workflow tel que livré.
    assert_eq!(m.versions.applique(&ltx25), ltx25);
    let liste = m.versions.liste(&ltx25, None).unwrap();
    assert_eq!(
        bref(&liste)[0],
        (PROVIDED.into(), "provided".into(), "direct".into(), true)
    );
    let siens = m.modeles.join(OWN);
    let choisie = m.versions.utiliser(&ltx25, &siens).unwrap().unwrap();
    assert_eq!(bref(&choisie)[0], (OWN.into(), "found".into(), "direct".into(), true));
    let garde = m.garde.lock().unwrap().clone().unwrap();
    assert_eq!(garde["used"]["ltx25"]["path"], json!(siens.to_string_lossy()));
    assert_eq!(garde["schemaVersion"], 1);
    assert!(garde.get("settings").is_none());
    let fait = m.versions.applique(&ltx25);
    assert_eq!(fait.composant("model").unwrap()["file"], OWN);
    assert_ne!(fait.empreinte(), ltx25.empreinte());
    // Son fichier parti : la livrée de nouveau ; revenu, il sert de nouveau.
    fs::rename(&siens, m.modeles.join("ailleurs.bin")).unwrap();
    assert_eq!(m.versions.applique(&ltx25), ltx25);
    fs::rename(m.modeles.join("ailleurs.bin"), &siens).unwrap();
    assert_eq!(m.versions.applique(&ltx25).composant("model").unwrap()["file"], OWN);
    // La livrée choisie de nouveau : plus rien de gardé.
    m.versions.utiliser(&ltx25, &m.modeles.join(PROVIDED)).unwrap();
    assert_eq!(m.garde.lock().unwrap().clone().unwrap()["used"], json!({}));
    // Ce qui ne peut pas servir est dit dans les mots de l'utilisateur.
    let refus = m
        .versions
        .utiliser(&ltx25, &m.modeles.join("absent.safetensors"))
        .unwrap_err();
    assert_eq!(
        (refus.statut, refus.texte()),
        (404, "Cette version n’est plus sur cet ordinateur.".to_string())
    );
    let musique = livre("acestep15");
    assert_eq!(
        m.versions.utiliser(&musique, &siens).unwrap_err().texte(),
        "Musique (ACE-Step 1.5 XL) n’a pas de version à choisir."
    );
}

#[test]
fn un_modele_calcule_de_deux_facons_le_dit_par_son_fichier_avec_son_second_fichier() {
    let m = monde();
    let h3 = livre("minimax_h3");
    poids(&m.modeles.join(OMNI), &minimax(true), "I8", None);
    poids(&m.modeles.join(FAST), &minimax(true), "I8", None);
    poids(
        &m.modeles.join(FL2VA),
        &minimax(false),
        "I8",
        Some("minimax_h3_fl2va_pruned_int8_convrot"),
    );
    poids(
        &m.modeles.join(REF2VA),
        &minimax(false),
        "I8",
        Some("MiniMax_H3_Ref2VA_pruned_int8_convrot"),
    );
    let liste = m.versions.liste(&h3, None).unwrap();
    let vues: Vec<(String, Value, Value)> = liste["versions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| {
            (
                v["file"].as_str().unwrap().to_string(),
                v["recipe"].clone(),
                v["parameters"]["steps"].clone(),
            )
        })
        .collect();
    assert_eq!(
        vues,
        vec![
            (OMNI.to_string(), json!("fast"), json!(8)),
            (FAST.to_string(), json!("fast"), json!(8)),
            (FL2VA.to_string(), json!("full"), json!(20)),
        ]
    );
    assert_eq!(liste["versions"][2]["companion"]["file"], REF2VA);
    m.versions.utiliser(&h3, &m.modeles.join(FL2VA)).unwrap();
    let fait = m.versions.applique(&h3);
    assert_eq!(fait.composant("model").unwrap()["file"], FL2VA);
    assert_eq!(fait.composant("referenceModel").unwrap()["file"], REF2VA);
    assert_eq!(fait.parametres()["steps"], json!({ "policy": "fixed", "value": 20 }));
    for profil in fait.profils().unwrap().values() {
        assert_eq!(profil["parameters"]["steps"], 20);
    }
    // Son second fichier parti : la version sans lui.
    fs::remove_file(m.modeles.join(REF2VA)).unwrap();
    assert!(m.versions.applique(&h3).composant("referenceModel").is_none());
}

#[test]
fn un_gguf_se_convertit_avec_son_second_fichier_puis_les_deux_convertis_servent_ensemble() {
    let m = monde();
    let h3 = livre("minimax_h3");
    let premier = m.modeles.join("MiniMax_H3_FL2VA-Q8_0.gguf");
    let second = m.modeles.join("MiniMax_H3_Ref2VA-Q8_0.gguf");
    poids_gguf(&premier, &minimax(false));
    poids_gguf(&second, &minimax(false));
    let liste = m.versions.liste(&h3, None).unwrap();
    let version = &liste["versions"][0];
    assert_eq!(version["how"], "convert", "{liste}");
    assert_eq!(version["companion"]["path"], json!(second.to_string_lossy()));
    let pieces = m.versions.a_convertir(&h3, &premier).unwrap();
    assert_eq!(
        pieces.iter().map(|piece| piece.de.clone()).collect::<Vec<_>>(),
        [premier.clone(), second.clone()]
    );
    let octets: u64 = pieces.iter().map(|piece| piece.octets).sum();
    assert_eq!(version["convertBytes"], json!(octets), "la page dit la place avant");
    assert!(version.get("converted").is_none());
    // Un fichier qu'Axolithe n'a pas trouvé pour ce modèle ne se convertit pas.
    let refus = m
        .versions
        .a_convertir(&h3, &m.modeles.join("ailleurs.gguf"))
        .unwrap_err();
    assert_eq!(refus.code, Code::VersionAbsente);

    // Convertis : le GGUF le dit, et la version convertie prend le second converti, jamais le GGUF.
    for piece in &pieces {
        poids(&piece.vers, &minimax(false), "I8", None);
    }
    let liste = m.versions.liste(&h3, None).unwrap();
    let versions = liste["versions"].as_array().unwrap();
    let de = |chemin: &Path| {
        let chemin = json!(chemin.to_string_lossy());
        versions.iter().find(|v| v["path"] == chemin).unwrap()
    };
    assert_eq!(de(&premier)["converted"], json!(pieces[0].vers.to_string_lossy()));
    assert_eq!(de(&pieces[0].vers)["how"], "direct");
    assert_eq!(
        de(&pieces[0].vers)["companion"]["path"],
        json!(pieces[1].vers.to_string_lossy())
    );
    assert!(m.versions.a_convertir(&h3, &pieces[0].vers).unwrap().is_empty());
    m.versions.utiliser(&h3, &pieces[0].vers).unwrap();
    let fait = m.versions.applique(&h3);
    assert_eq!(
        fait.composant("referenceModel").unwrap()["file"],
        json!(pieces[1].vers.file_name().unwrap().to_string_lossy())
    );
}

#[test]
fn une_version_d_un_workflow_son_fichier_ce_que_sa_recette_regle_les_seconds_vides() {
    let familles = familles();
    let h3 = livre("minimax_h3");
    let mut tenu = h3.objet().clone();
    tenu["components"]["referenceModel"] = json!({ "policy": "fixed", "asset": "old", "file": "old.safetensors" });
    tenu["parameters"]["steps"] = json!({ "policy": "model", "default": 8 });
    let tenu = verifier(&Value::Object(tenu), &familles).unwrap().en_valeur();
    let choix = Choix {
        role: "model".into(),
        asset: "a".into(),
        file: "a.safetensors".into(),
        parameters: json!({ "steps": 20, "unknown": 3 }).as_object().cloned().unwrap(),
        companions: vec!["referenceModel".into()],
        companion: None,
    };
    let fait = avec_version(&tenu, &choix, &familles).unwrap();
    assert_eq!(
        fait.composant("model").map(|c| Value::Object(c.clone())),
        Some(json!({ "policy": "fixed", "asset": "a", "file": "a.safetensors" }))
    );
    assert!(fait.composant("referenceModel").is_none());
    assert_eq!(fait.parametres()["steps"], json!({ "policy": "model", "default": 20 }));
    assert!(!fait.parametres().contains_key("unknown"));
    let zero = Choix {
        parameters: json!({ "steps": 0 }).as_object().cloned().unwrap(),
        companions: Vec::new(),
        ..choix.clone()
    };
    assert!(avec_version(&h3.clone().en_valeur(), &zero, &familles).is_err());
    let douze = Choix {
        parameters: json!({ "steps": 12 }).as_object().cloned().unwrap(),
        companions: Vec::new(),
        ..choix
    };
    assert_eq!(
        avec_version(&h3.en_valeur(), &douze, &familles).unwrap().parametres()["steps"]["value"],
        12
    );
}

#[test]
fn une_version_se_nomme_sans_son_modele_son_format_ni_sa_fabrication() {
    let familles = familles();
    let nom = |famille: &str, fichier: &str| nom_de_version(fichier, familles.manifestes.get(famille));
    for (famille, fichier, attendu) in [
        ("ltx25", PROVIDED, "Distillé"),
        ("ltx25", OWN, "Essai v1.1"),
        ("ltx25", "ltx25_essai_v1.1-fp8_scaled.safetensors", "Essai v1.1"),
        ("minimax_h3", OMNI, "Omni"),
        ("minimax_h3", FAST, "Fastvideo fasth3 v2"),
        ("minimax_h3", FL2VA, "De base"),
        ("seedvr2", "seedvr2_7b_sharp_fp8_e4m3fn.safetensors", "7B Sharp"),
        ("seedvr2", "seedvr2_ema_7b_fp16.safetensors", "7B EMA"),
        ("krea2", "krea2TurboOfficialComfy_krea2TurboInt8.safetensors", "Turbo"),
        ("wan22", "wan2.2_i2v_high_int8_convrot.safetensors", "Image vers vidéo"),
        (
            "ltx25",
            "D:/modeles/LTX-2.5_mon-essai_8steps_pruned.safetensors",
            "Mon essai",
        ),
        ("ltx25", "mon-modele.Q8_0.gguf", "Mon modele"),
        ("ltx25", "cinema-Q4_K_M.gguf", "Cinema"),
        // Converti par Axolithe (`conversion::cible`) : la marque du GGUF reste au milieu du nom.
        ("ltx25", "essai-Q8_0-int8.safetensors", "Essai"),
        ("ltx25", "essai.Q4_K_M-int8.safetensors", "Essai"),
        ("ltx25", "essai-Q5_K_S-int8.safetensors", "Essai"),
        ("ltx25", "essai-IQ4_XS.gguf", "Essai"),
        ("ltx25", "essai-Q3_K_XL-int8.safetensors", "Essai"),
        ("ltx25", "essai_Q6_K.gguf", "Essai"),
        ("ltx25", "essai-F16.gguf", "Essai"),
        ("ltx25", "essai-BF16-int8.safetensors", "Essai"),
        ("ltx25", "essai-FP8.safetensors", "Essai"),
        ("ltx25", "essai_fp8_scaled.safetensors", "Essai"),
        ("ltx25", "essai-INT8.safetensors", "Essai"),
        ("ltx25", "LTX-2.5-dev-Q4_0-int8.safetensors", "Dev"),
        ("krea2", "krea2_portraits_v3-Q8_0-int8.safetensors", "Portraits v3"),
        // Un nom qui ressemble à une marque sans en être une reste entier.
        ("ltx25", "essai_quartz_k2.safetensors", "Essai quartz k2"),
        ("krea2", "krea2_portraits_v3_bf16.safetensors", "Portraits v3"),
        ("ltx25", "ltx25-int8.safetensors", "ltx25-int8"),
        (
            "minimax_h3",
            "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
            "Hybrid fl2va ref2va b25 49",
        ),
    ] {
        assert_eq!(nom(famille, fichier), attendu, "{fichier}");
    }
    assert_eq!(nom_de_version("portraits_int8.safetensors", None), "Portraits");
}

#[test]
fn une_recette_se_dit_aussi_par_le_nom_et_un_nom_dit_ses_etapes() {
    let familles = familles();
    let manifeste = familles.manifestes.get("minimax_h3").unwrap();
    let (_, spec) = composant_des_versions(manifeste).unwrap();
    let decrit = json!({ "shapes": { "final_layer.video_out.weight": [96, 5376] } });
    let dit = |nom: &str| {
        let recette = recette(spec, &decrit, nom).and_then(|r| r.get("id")).cloned();
        let mut etapes = recette
            .as_ref()
            .and_then(|_| recette_parametres(spec, &decrit, nom))
            .unwrap_or_default();
        etapes.extend(dit_par_le_nom(spec, nom));
        (recette, etapes.get("steps").cloned())
    };
    assert_eq!(dit(FL2VA), (Some(json!("full")), Some(json!(20))));
    assert_eq!(dit(REF2VA), (Some(json!("full")), Some(json!(20))));
    for nom in [
        "FastVideo-H3.safetensors",
        "h3_turbo.safetensors",
        "h3-distilled.safetensors",
    ] {
        assert_eq!(dit(nom), (Some(json!("fast")), Some(json!(8))), "{nom}");
    }
    assert_eq!(dit("h3_4step.safetensors"), (Some(json!("fast")), Some(json!(4))));
    assert_eq!(dit("h3_6-steps.safetensors"), (Some(json!("fast")), Some(json!(6))));
    assert_eq!(dit("h3 12 Steps.safetensors"), (Some(json!("fast")), Some(json!(12))));
    assert_eq!(dit("h3_8steps_v2.gguf"), (Some(json!("fast")), Some(json!(8))));
    for nom in [
        "h3_v2_768p.safetensors",
        "h3_0step.safetensors",
        "h3_2footsteps.safetensors",
        "h3_3stepsister.safetensors",
    ] {
        assert!(dit_par_le_nom(spec, nom).is_empty(), "{nom}");
    }
    let (_, spec_ltx) = composant_des_versions(familles.manifestes.get("ltx25").unwrap()).unwrap();
    assert!(dit_par_le_nom(spec_ltx, "ltx_8step.safetensors").is_empty());
    // Le second fichier d'une recette, par son titre ou son nom, jamais par son dossier.
    let complete = liste_de(spec.get("recipes")).first();
    let titre = |t: &str| json!({ "metadata": { "modelspec.title": t } });
    assert!(est_second(
        complete,
        &titre("MiniMax_H3_Ref2VA"),
        Path::new("x.safetensors")
    ));
    assert!(est_second(complete, &json!({}), Path::new("mon_REF2VA.safetensors")));
    assert!(!est_second(
        complete,
        &titre("minimax_h3_fl2va"),
        Path::new("fl2va.safetensors")
    ));
    assert!(!est_second(
        complete,
        &json!({}),
        &Path::new("ref2va").join("fl2va.safetensors")
    ));
    assert!(!est_second(
        complete,
        &json!({}),
        Path::new("minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors")
    ));
}

/// Les réglages d'une recette, comme `fait` les prend.
fn recette_parametres(spec: &Value, decrit: &Value, nom: &str) -> Option<Map<String, Value>> {
    recette(spec, decrit, nom).map(|r| objet_de(r.get("parameters")).clone())
}

#[test]
fn chaque_version_garde_ses_reglages_et_ce_qui_est_dit_d_elle() {
    let m = monde();
    let familles = familles();
    let h3 = livre("minimax_h3");
    let mut sien = h3.objet().clone();
    sien["parameters"]["steps"] = json!({ "policy": "fixed", "value": 6 });
    m.versions.garder("h3", OMNI, &Value::Object(sien)).unwrap();
    let garde = m.versions.garde_de("h3", &OMNI.to_uppercase()).unwrap();
    assert_eq!(garde["parameters"]["steps"]["value"], 6);
    assert_eq!(
        avec_reglages(&h3, Some(&garde), &familles).parametres()["steps"]["value"],
        6
    );
    assert_eq!(avec_reglages(&h3, None, &familles), h3);
    m.versions.proposer("h3", OMNI, false).unwrap();
    assert_eq!(m.versions.proposees("h3")[&OMNI.to_lowercase()], false);
    m.versions.oublier("h3").unwrap();
    assert!(m.versions.garde_de("h3", OMNI).is_none());
    assert!(m.versions.proposees("h3").is_empty());
    // Une version seule à télécharger : son identifiant à elle, son nom, livrée et pas prête.
    let seule = m
        .versions
        .version_seule(
            &h3,
            &json!({ "file": FL2VA, "name": "De base", "download": "h3_v0123456789abcdef" }),
        )
        .unwrap();
    assert_eq!(seule.id(), "h3_v0123456789abcdef");
    assert_eq!(seule.nom(), "MiniMax H3 · De base");
    assert!(
        seule.composant("model").unwrap()["asset"]
            .as_str()
            .unwrap()
            .starts_with("version-")
    );
}

/// Un GGUF en-tête seul, ses poids du type `genre` (2 : Q4_0, 8 : Q8_0, 12 : Q4_K, 13 : Q5_K, 14 : Q6_K).
fn poids_en(chemin: &Path, tenseurs: &[(&str, Vec<u64>)], genre: u32) {
    let mut octets = b"GGUF".to_vec();
    octets.extend(3u32.to_le_bytes());
    octets.extend((tenseurs.len() as u64).to_le_bytes());
    octets.extend(0u64.to_le_bytes());
    for (cle, forme) in tenseurs {
        octets.extend((cle.len() as u64).to_le_bytes());
        octets.extend(cle.as_bytes());
        octets.extend((forme.len() as u32).to_le_bytes());
        for taille in forme.iter().rev() {
            octets.extend(taille.to_le_bytes());
        }
        octets.extend(genre.to_le_bytes());
        octets.extend(0u64.to_le_bytes());
    }
    fs::write(chemin, octets).unwrap();
}

/// L'officiel dit pour chaque fichier de la liste, par son nom.
fn officiels(m: &Monde, pipeline: &str) -> Vec<(String, Option<String>)> {
    m.versions.liste(&livre(pipeline), None).unwrap()["versions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| {
            (
                v["file"].as_str().unwrap().to_string(),
                v["official"].as_str().map(str::to_string),
            )
        })
        .collect()
}

#[test]
fn un_gguf_q5_ou_moins_du_modele_livre_dit_son_int8_officiel() {
    for (genre, nom, dit) in [
        (2, "ltx-2.5-22b-distilled-Q4_0.gguf", true),
        (12, "LTX-2.5-distilled.Q4_K_M.gguf", true),
        (13, "ltx2.5_22b_distilled_transformer-Q5_K_S.gguf", true),
        // Q6 et plus : comme avant, quoi que dise le nom.
        (14, "ltx-2.5-22b-distilled-Q6_K.gguf", false),
        (8, "ltx-2.5-22b-distilled-Q4_K_M.gguf", false),
        // Le doute : un mot de plus, ou un mot qui manque.
        (12, "ltx-2.5-22b-distilled-uncensored-Q4_K_M.gguf", false),
        (12, "ltx-2.5-22b-Q4_K_M.gguf", false),
        (12, "mon_modele-Q4_K_M.gguf", false),
    ] {
        let m = monde();
        poids_en(&m.modeles.join(nom), &ltx(), genre);
        assert_eq!(
            officiels(&m, "ltx25"),
            [(nom.to_string(), dit.then(|| PROVIDED.to_string()))],
            "{nom} {genre}"
        );
    }
}

#[test]
fn l_int8_officiel_deja_la_est_dit_aussi_et_une_version_convertie_ne_le_dit_plus() {
    let m = monde();
    let nom = "ltx-2.5-22b-distilled-Q4_K_M.gguf";
    poids(&m.modeles.join(PROVIDED), &ltx(), "I8", None);
    poids_en(&m.modeles.join(nom), &ltx(), 12);
    assert_eq!(
        officiels(&m, "ltx25"),
        [
            (PROVIDED.to_string(), None),
            (nom.to_string(), Some(PROVIDED.to_string()))
        ]
    );
    poids(&cible(&m.modeles.join(nom)), &ltx(), "I8", None);
    assert!(officiels(&m, "ltx25").iter().all(|(_, officiel)| officiel.is_none()));
}

#[test]
fn les_deux_fichiers_d_une_recette_doivent_etre_le_modele_livre() {
    let m = monde();
    let (premier, second) = (
        "minimax_h3_fl2va_pruned-Q4_K_M.gguf",
        "minimax_h3_ref2va_pruned-Q4_K_M.gguf",
    );
    poids_en(&m.modeles.join(premier), &minimax(false), 12);
    poids_en(&m.modeles.join(second), &minimax(false), 12);
    assert_eq!(
        officiels(&m, "minimax_h3"),
        [(premier.to_string(), Some(FL2VA.to_string()))]
    );
    // Le second en Q8, ou retravaillé : rien.
    poids_en(&m.modeles.join(second), &minimax(false), 8);
    let autre = monde();
    poids_en(&autre.modeles.join(premier), &minimax(false), 12);
    poids_en(&autre.modeles.join("MonMix_Ref2VA-Q4_K_M.gguf"), &minimax(false), 12);
    for m in [m, autre] {
        assert_eq!(officiels(&m, "minimax_h3"), [(premier.to_string(), None)]);
    }
}

/// Chaque officiel écrit dans une famille est un INT8 qu'Axolithe livre et sait télécharger.
#[test]
fn chaque_officiel_est_un_int8_qu_axolithe_telecharge() {
    let familles = familles();
    let telechargeables: Value =
        serde_json::from_slice(&fs::read(racine().join("runner/downloads.json")).unwrap()).unwrap();
    let mut vus = 0;
    for (famille, manifeste) in &familles.manifestes {
        let Some((role, spec)) = composant_des_versions(manifeste) else {
            continue;
        };
        for officiel in liste_de(spec.get("official")) {
            let fichier = officiel["file"].as_str().unwrap();
            vus += 1;
            assert!(fichier.to_lowercase().contains("int8"), "{famille}");
            assert!(telechargeables.get(fichier).is_some(), "{famille} {fichier}");
            let livre_avec = livre(famille).composant(role).unwrap()["file"] == fichier;
            let nomme = liste_de(manifeste["model"].get("downloads"))
                .iter()
                .any(|f| f == fichier);
            assert!(livre_avec || nomme, "{famille} {fichier}");
        }
    }
    assert_eq!(vus, 8);
}
