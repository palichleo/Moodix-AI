//! Les essais du registre (tests/generation-assets.mjs, tests/workflow-tokenizer.mjs sans la migration du réglage
//! d'avant, qui est celle de generation-service).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::{Map, Value, json};

use super::*;
use crate::telechargements::RegistreFichiers;
use crate::workflows::catalogue::{Catalogue, Enregistrement, Etat};
use crate::workflows::travail::{self, Options};

fn familles() -> Arc<Familles> {
    let racine = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    Arc::new(crate::familles::lire(&racine.join("runner/families")).unwrap())
}

struct Dossiers {
    racines: Arc<Mutex<Vec<PathBuf>>>,
    loras: Option<PathBuf>,
    autres: Option<PathBuf>,
}

impl Lieux for Dossiers {
    fn racines(&self) -> Vec<PathBuf> {
        self.racines.lock().unwrap().clone()
    }

    fn dossiers(&self, famille: &str, sorte: &str) -> Vec<PathBuf> {
        let lora = est_un_lora(&familles(), famille, sorte);
        if lora { self.loras.clone() } else { self.autres.clone() }
            .into_iter()
            .collect()
    }
}

/// Un registre dont les entrées gardées sont lisibles par l'essai.
fn registre_avec(garde: Option<Value>, lieux: Dossiers) -> (Registre, Arc<Mutex<Option<Value>>>) {
    let ecrit = Arc::new(Mutex::new(garde.clone()));
    let copie = ecrit.clone();
    let registre = Registre::new(
        familles(),
        Box::new(lieux),
        Box::new(|| None),
        garde.as_ref(),
        Box::new(move |valeur: &Value| {
            *copie.lock().unwrap() = Some(valeur.clone());
            Ok(())
        }),
    );
    (registre, ecrit)
}

fn sans_lieux() -> Dossiers {
    Dossiers {
        racines: Arc::new(Mutex::new(Vec::new())),
        loras: None,
        autres: None,
    }
}

/// Un safetensors : son en-tête, puis assez d'octets pour ses tenseurs.
fn poids(chemin: &Path, tenseurs: Value) {
    let entete = tenseurs.to_string().into_bytes();
    let fin = tenseurs
        .as_object()
        .unwrap()
        .values()
        .map(|t| t["data_offsets"][1].as_u64().unwrap())
        .max()
        .unwrap_or(0);
    let mut octets = (entete.len() as u64).to_le_bytes().to_vec();
    octets.extend(entete);
    octets.extend(vec![0_u8; fin.min(10_240) as usize]);
    fs::write(chemin, octets).unwrap();
}

fn tenseur() -> Value {
    json!({ "dtype": "F32", "shape": [1], "data_offsets": [0, 4] })
}

fn encodeur() -> Value {
    json!({ "dtype": "F32", "shape": [1, 2560], "data_offsets": [0, 10240] })
}

fn demande(sorte: &str, famille: &str) -> AEnregistrer {
    AEnregistrer {
        path: String::new(),
        kind: sorte.into(),
        family: famille.into(),
        ..AEnregistrer::default()
    }
}

fn texte(echec: EchecFichier) -> String {
    echec.en_probleme().texte()
}

fn reel(chemin: &Path) -> PathBuf {
    travail::chemin_reel(chemin).unwrap()
}

#[test]
fn un_fichier_enregistre_est_lu_par_son_entete_et_garde_son_identifiant() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("anything.safetensors");
    poids(&chemin, json!({ "model.embed_tokens.weight": encodeur() }));
    let (registre, ecrit) = registre_avec(None, sans_lieux());
    let garde = registre
        .enregistrer(&AEnregistrer {
            id: Some("encoder".into()),
            name: Some("My encoder".into()),
            path: chemin.to_string_lossy().into(),
            ..demande("textEncoder", "krea2")
        })
        .unwrap();
    assert_eq!(garde.path, reel(&chemin));
    let resolu = |sorte, famille| {
        registre.resoudre(
            "encoder",
            DemandeFichier {
                sorte,
                famille,
                fichier: None,
                encodeur: None,
            },
        )
    };
    assert_eq!(resolu("textEncoder", "krea2").unwrap().path, reel(&chemin));
    // Relu depuis ce qui est gardé.
    let (relu, _) = registre_avec(ecrit.lock().unwrap().clone(), sans_lieux());
    assert_eq!(relu.lire("encoder").unwrap().name, "My encoder");
    assert!(texte(resolu("vae", "krea2").unwrap_err()).contains("incompatible kind"));
    assert!(texte(resolu("textEncoder", "ltx25").unwrap_err()).contains("incompatible family"));
    let sans_nom = registre
        .enregistrer(&AEnregistrer {
            path: chemin.to_string_lossy().into(),
            ..demande("textEncoder", "krea2")
        })
        .unwrap();
    assert_eq!(
        (sans_nom.name.as_str(), sans_nom.id.as_str()),
        ("My encoder", "encoder")
    );
    assert_eq!(registre.liste().unwrap().len(), 1);
}

#[test]
fn un_entete_faux_ou_une_autre_disposition_n_ecrase_rien() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("valid.safetensors");
    poids(&chemin, json!({ "model.embed_tokens.weight": encodeur() }));
    let (registre, ecrit) = registre_avec(None, sans_lieux());
    let enregistrer = |chemin: &Path, sorte: &str, id: Option<&str>| {
        registre.enregistrer(&AEnregistrer {
            id: id.map(str::to_string),
            path: chemin.to_string_lossy().into(),
            ..demande(sorte, "krea2")
        })
    };
    enregistrer(&chemin, "textEncoder", Some("encoder")).unwrap();
    let avant = ecrit.lock().unwrap().clone();
    let faux = dossier.path().join("bad.safetensors");
    fs::write(&faux, "not weights").unwrap();
    assert!(texte(enregistrer(&faux, "textEncoder", Some("encoder")).unwrap_err()).contains("safetensors"));
    assert!(texte(enregistrer(&chemin, "vae", Some("encoder")).unwrap_err()).contains("structure de ce fichier"));
    assert_eq!(*ecrit.lock().unwrap(), avant);
    poids(
        &faux,
        json!({ "model.embed_tokens.weight": { "dtype": "F32", "shape": [1], "data_offsets": [0, 400] } }),
    );
    assert!(texte(enregistrer(&faux, "textEncoder", None).unwrap_err()).contains("offsets or size"));
    // Une forme fausse sous le bon nom : refusée aussi.
    let forme = dossier.path().join("wrong-shape.safetensors");
    poids(&forme, json!({ "model.embed_tokens.weight": tenseur() }));
    assert!(texte(enregistrer(&forme, "textEncoder", None).unwrap_err()).contains("structure de ce fichier"));
}

#[test]
fn une_entree_abimee_est_mise_a_part_dite_et_gardee() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("weights.safetensors");
    poids(&chemin, json!({ "model.embed_tokens.weight": encodeur() }));
    let autre = json!({ "id": "other", "family": "gone", "path": chemin.to_string_lossy(), "kind": "textEncoder" });
    let garde = json!({ "schemaVersion": 1, "assets": [autre, { "id": "../unsafe" }] });
    let (registre, ecrit) = registre_avec(Some(garde), sans_lieux());
    assert!(registre.liste().unwrap().is_empty());
    assert_eq!(registre.avertissements().len(), 2);
    assert!(registre.avertissements()[1].starts_with("Skipped invalid asset registry entry ../unsafe"));
    registre
        .enregistrer(&AEnregistrer {
            id: Some("encoder".into()),
            path: chemin.to_string_lossy().into(),
            ..demande("textEncoder", "krea2")
        })
        .unwrap();
    let gardes = ecrit.lock().unwrap().clone().unwrap();
    assert_eq!(gardes["assets"][1], autre);
    // Un registre entier illisible : dit à chaque fois, rien n'est écrit par-dessus.
    let (illisible, ecrit) = registre_avec(Some(json!({ "schemaVersion": 2 })), sans_lieux());
    assert!(illisible.liste().is_err());
    assert!(
        illisible
            .enregistrer(&AEnregistrer {
                path: chemin.to_string_lossy().into(),
                ..demande("textEncoder", "krea2")
            })
            .is_err()
    );
    assert_eq!(*ecrit.lock().unwrap(), Some(json!({ "schemaVersion": 2 })));
}

#[test]
fn moss_image_chaque_fichier_seulement_dans_son_role() {
    let dossier = tempfile::tempdir().unwrap();
    let large = json!({ "dtype": "F16", "shape": [1, 4096], "data_offsets": [0, 8192] });
    let modele = dossier.path().join("MOSS-Image-SFT-INT8.safetensors");
    poids(
        &modele,
        json!({ "text_embedder.proj.weight": large, "layers.0.proj.qkv.weight": { "dtype": "I8", "shape": [4], "data_offsets": [8192, 8196] } }),
    );
    let encodeur_large = dossier.path().join("qwen3.5_9b.safetensors");
    poids(
        &encodeur_large,
        json!({ "model.language_model.embed_tokens.weight": large }),
    );
    let petit = dossier.path().join("qwen_4b.safetensors");
    poids(&petit, json!({ "model.embed_tokens.weight": encodeur() }));
    let vae = dossier.path().join("flux2-vae.safetensors");
    poids(
        &vae,
        json!({
            "encoder.conv_in.weight": { "dtype": "F32", "shape": [1, 3, 3, 3], "data_offsets": [0, 108] },
            "decoder.conv_in.weight": { "dtype": "F32", "shape": [1, 32, 3, 3], "data_offsets": [108, 1260] }
        }),
    );
    let (registre, _) = registre_avec(None, sans_lieux());
    let enregistrer = |chemin: &Path, sorte: &str| {
        registre.enregistrer(&AEnregistrer {
            path: chemin.to_string_lossy().into(),
            ..demande(sorte, "moss")
        })
    };
    let refus = texte(enregistrer(&modele, "textEncoder").unwrap_err());
    assert!(
        refus.starts_with(
            "La structure de ce fichier n’est pas celle attendue pour « Encodeur de texte » (MOSS Image). Attendu : "
        ),
        "{refus}"
    );
    assert!(
        refus.contains("Qwen3.5-9B") && refus.contains("non le modèle"),
        "{refus}"
    );
    assert!(enregistrer(&petit, "textEncoder").is_err());
    assert!(enregistrer(&encodeur_large, "model").is_err());
    assert!(enregistrer(&modele, "vae").is_err());
    assert_eq!(enregistrer(&modele, "model").unwrap().kind, "model");
    assert_eq!(enregistrer(&encodeur_large, "textEncoder").unwrap().kind, "textEncoder");
    assert_eq!(enregistrer(&vae, "vae").unwrap().kind, "vae");
}

#[test]
fn un_fichier_change_est_relu_jamais_pris_de_ce_qui_etait_garde() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("encoder.safetensors");
    poids(&chemin, json!({ "model.embed_tokens.weight": encodeur() }));
    let (registre, _) = registre_avec(None, sans_lieux());
    registre
        .enregistrer(&AEnregistrer {
            id: Some("encoder".into()),
            path: chemin.to_string_lossy().into(),
            ..demande("textEncoder", "krea2")
        })
        .unwrap();
    let resolu = || {
        registre.resoudre(
            "encoder",
            DemandeFichier {
                sorte: "textEncoder",
                famille: "krea2",
                fichier: None,
                encodeur: None,
            },
        )
    };
    let premier = resolu().unwrap();
    assert_eq!(resolu().unwrap(), premier);
    poids(&chemin, json!({ "unrelated.weight": tenseur() }));
    assert!(texte(resolu().unwrap_err()).contains("structure"));
}

#[test]
fn un_fichier_retrouve_par_son_nom_est_garde_tant_qu_il_reste_la() {
    let dossier = tempfile::tempdir().unwrap();
    let (premier, second) = (dossier.path().join("first"), dossier.path().join("second"));
    fs::create_dir_all(premier.join("sub")).unwrap();
    fs::create_dir_all(&second).unwrap();
    fs::write(premier.join("sub").join("model.safetensors"), "x").unwrap();
    let racines = Arc::new(Mutex::new(vec![premier.clone(), second.clone()]));
    let (registre, _) = registre_avec(
        None,
        Dossiers {
            racines: racines.clone(),
            loras: None,
            autres: None,
        },
    );
    assert_eq!(
        registre.trouver("model.safetensors"),
        Some(premier.join("sub").join("model.safetensors"))
    );
    fs::write(premier.join("model.safetensors"), "y").unwrap();
    assert_eq!(
        registre.trouver("model.safetensors"),
        Some(premier.join("sub").join("model.safetensors"))
    );
    fs::remove_file(premier.join("sub").join("model.safetensors")).unwrap();
    assert_eq!(
        registre.trouver("model.safetensors"),
        Some(premier.join("model.safetensors"))
    );
    *racines.lock().unwrap() = vec![second];
    assert_eq!(registre.trouver("model.safetensors"), None);
}

#[test]
fn d_un_regard_chaque_dossier_n_est_lu_qu_une_fois_et_les_memes_fichiers_se_trouvent() {
    let dossier = tempfile::tempdir().unwrap();
    let racine = dossier.path().join("models");
    fs::create_dir_all(racine.join("loras").join("styles")).unwrap();
    for la in [
        "Modele.safetensors",
        "loras/Grain.safetensors",
        "loras/styles/a.safetensors",
        "loras/é.safetensors",
    ] {
        fs::write(racine.join(la), "x").unwrap();
    }
    let (registre, _) = registre_avec(
        None,
        Dossiers {
            racines: Arc::new(Mutex::new(vec![racine.clone(), dossier.path().join("absent")])),
            loras: None,
            autres: None,
        },
    );
    let noms = [
        "Modele.safetensors",
        "Grain.safetensors",
        "styles/a.safetensors",
        "é.safetensors",
        "a.safetensors",
        "loras",
    ];
    let un_a_un = noms.map(|nom| regard::chercher(nom, &registre.lieux.racines()));
    assert_eq!(
        un_a_un.each_ref().map(Option::is_some),
        [true, true, true, true, false, true]
    );
    d_un_regard(|| {
        assert_eq!(
            noms.map(|nom| regard::chercher(nom, &registre.lieux.racines())),
            un_a_un
        );
        fs::write(racine.join("loras").join("arrive.safetensors"), "x").unwrap();
        assert_eq!(registre.trouver("arrive.safetensors"), None);
    });
    // Le regard fini, ce qui est arrivé pendant lui se trouve.
    assert_eq!(
        registre.trouver("arrive.safetensors"),
        Some(racine.join("loras").join("arrive.safetensors"))
    );
}

#[test]
fn un_lora_n_est_jamais_remplace_par_un_autre() {
    let dossier = tempfile::tempdir().unwrap();
    let loras = dossier.path().join("loras");
    let autres = dossier.path().join("vae");
    fs::create_dir_all(&loras).unwrap();
    fs::create_dir_all(&autres).unwrap();
    let (registre, _) = registre_avec(
        None,
        Dossiers {
            racines: Arc::new(Mutex::new(vec![dossier.path().to_path_buf()])),
            loras: Some(loras.clone()),
            autres: Some(autres),
        },
    );
    let part = |lignes: u64, colonnes: u64, debut: u64| json!({ "dtype": "I8", "shape": [lignes, colonnes], "data_offsets": [debut, debut + lignes * colonnes] });
    let ltx = json!({ "blocks.0.attn1.to_k.lora_A.weight": part(1, 4096, 0), "blocks.0.attn1.to_k.lora_B.weight": part(4096, 1, 4096) });
    let wan = json!({ "blocks.0.self_attn.q.lora_down.weight": part(1, 5120, 0), "blocks.0.self_attn.q.lora_up.weight": part(5120, 1, 5120) });
    poids(&loras.join("a-style.safetensors"), ltx.clone());
    poids(&loras.join("another-wan-lora.safetensors"), wan);
    let nom = |fichier: &Fichier| fichier.path.file_name().unwrap().to_string_lossy().into_owned();
    // Le dossier répond toujours à qui le demande (un composant qu'aucun workflow ne fixe).
    assert_eq!(
        nom(&registre.choisir("lora", "ltx25", "", None).unwrap()),
        "a-style.safetensors"
    );
    assert_eq!(
        nom(&registre.choisir("stepLora", "wan22", "", None).unwrap()),
        "another-wan-lora.safetensors"
    );
    const ID: &str = "11111111-1111-4111-8111-111111111111";
    const MSR: &str = "LTX-2.5-Licon-MSR-V1.safetensors";
    let resolu = |sorte: &'static str, famille: &'static str, fichier: Option<&'static str>| {
        registre.resoudre(
            ID,
            DemandeFichier {
                sorte,
                famille,
                fichier,
                encodeur: None,
            },
        )
    };
    let manque = |echec: Result<Fichier, EchecFichier>| matches!(echec, Err(EchecFichier::Absent(_)));
    assert!(manque(resolu("lora", "ltx25", Some(MSR))));
    assert!(manque(resolu("lora", "ltx25", None)));
    for (famille, sorte) in [
        ("wan22", "stepLora"),
        ("wan22", "stepLoraLow"),
        ("wan_scail2", "stepLora"),
        ("wan_scail2", "identityLora"),
        ("ltx25_refilm", "guideLora"),
        ("qwen_image_edit", "stepLora"),
    ] {
        assert!(est_un_lora(&familles(), famille, sorte), "{sorte}");
        assert!(
            manque(resolu(sorte, famille, Some("absent.safetensors"))),
            "{famille} {sorte}"
        );
    }
    poids(&loras.join(MSR), ltx.clone());
    let trouve = resolu("lora", "ltx25", Some(MSR)).unwrap();
    assert_eq!(
        (nom(&trouve), trouve.id.as_str(), trouve.automatique),
        (MSR.to_string(), ID, false)
    );
    fs::remove_file(loras.join(MSR)).unwrap();
    assert!(manque(resolu("lora", "ltx25", Some(MSR))));
    fs::create_dir_all(dossier.path().join("elsewhere")).unwrap();
    poids(&dossier.path().join("elsewhere").join(MSR), ltx);
    let deplace = resolu("lora", "ltx25", Some(MSR)).unwrap();
    assert_eq!((nom(&deplace), deplace.automatique), (MSR.to_string(), true));
    assert!(!est_un_lora(&familles(), "ltx25", "vae"));
    assert!(!est_un_lora(&familles(), "unknown", "model"));
}

/// Un safetensors en-tête seul, ses tenseurs adossés à un corps creux (`checkpoint` des essais d'avant).
fn point_de_controle(chemin: &Path, tenseurs: &[(&str, Vec<u64>)]) -> PathBuf {
    let mut entete = Map::new();
    let mut place = 0;
    for (cle, forme) in tenseurs {
        let taille: u64 = forme.iter().product();
        entete.insert(
            (*cle).into(),
            json!({ "dtype": "I8", "shape": forme, "data_offsets": [place, place + taille] }),
        );
        place += taille;
    }
    let texte = Value::Object(entete).to_string().into_bytes();
    let mut octets = (texte.len() as u64).to_le_bytes().to_vec();
    octets.extend(texte);
    let fichier = fs::File::create(chemin).unwrap();
    use std::io::Write;
    (&fichier).write_all(&octets).unwrap();
    fichier.set_len(octets.len() as u64 + place).unwrap();
    chemin.to_path_buf()
}

/// Un tokenizer BPE comme ComfyUI les livre (vocab.json + merges.txt), de `taille` jetons.
fn tokenizer(dossier: &Path, taille: usize, ajoutes: Value) -> PathBuf {
    fs::create_dir_all(dossier).unwrap();
    let n = taille - ajoutes.as_object().map_or(0, Map::len);
    let vocab: Map<String, Value> = (0..n).map(|rang| (format!("t{rang}"), json!(rang))).collect();
    fs::write(dossier.join("vocab.json"), Value::Object(vocab).to_string()).unwrap();
    fs::write(dossier.join("merges.txt"), "").unwrap();
    fs::write(
        dossier.join("tokenizer_config.json"),
        json!({ "added_tokens_decoder": ajoutes }).to_string(),
    )
    .unwrap();
    dossier.to_path_buf()
}

struct Comfy {
    modele: PathBuf,
    encodeur: PathBuf,
    vae: PathBuf,
    pareil: PathBuf,
    autre: PathBuf,
}

fn comfy(racine: &Path) -> Comfy {
    let modeles = racine.join("ComfyUI").join("models");
    for sous in ["diffusion_models", "text_encoders", "vae"] {
        fs::create_dir_all(modeles.join(sous)).unwrap();
    }
    let livres = racine.join("ComfyUI").join("comfy").join("text_encoders");
    Comfy {
        modele: point_de_controle(
            &modeles.join("diffusion_models").join("krea.safetensors"),
            &[
                ("first.weight", vec![6144, 64]),
                ("blocks.0.attn.wq.weight", vec![6144, 6144]),
            ],
        ),
        encodeur: point_de_controle(
            &modeles.join("text_encoders").join("qwen.safetensors"),
            &[("model.embed_tokens.weight", vec![12, 2560])],
        ),
        vae: point_de_controle(
            &modeles.join("vae").join("vae.safetensors"),
            &[
                ("encoder.conv1.weight", vec![1, 3, 1, 1, 1]),
                ("decoder.conv1.weight", vec![1, 16, 1, 1, 1]),
            ],
        ),
        pareil: tokenizer(
            &livres.join("qwen25_tokenizer"),
            12,
            json!({ "10": { "content": "<|im_start|>" }, "11": { "content": "<|im_end|>" } }),
        ),
        autre: tokenizer(&livres.join("qwen35_tokenizer"), 5000, json!({})),
    }
}

#[test]
fn un_tokenizer_se_lit_des_deux_facons_et_son_vocabulaire_doit_aller_a_l_encodeur() {
    let dossier = tempfile::tempdir().unwrap();
    let fichiers = comfy(dossier.path());
    let (registre, _) = registre_avec(None, sans_lieux());
    assert_eq!(
        registre.lire_tokenizer(&fichiers.pareil).unwrap(),
        (reel(&fichiers.pareil), 12)
    );
    assert_eq!(
        registre.lire_tokenizer(&fichiers.pareil.join("vocab.json")).unwrap().0,
        reel(&fichiers.pareil)
    );
    let rapide = dossier.path().join("fast");
    fs::create_dir_all(&rapide).unwrap();
    fs::write(rapide.join("tokenizer_config.json"), "{}").unwrap();
    fs::write(
        rapide.join("tokenizer.json"),
        json!({ "model": { "vocab": { "a": 0, "b": 1 } }, "added_tokens": [{ "id": 2, "content": "<s>" }] })
            .to_string(),
    )
    .unwrap();
    assert_eq!(registre.lire_tokenizer(&rapide).unwrap().1, 3);
    assert!(
        texte(
            registre
                .lire_tokenizer(&dossier.path().join("ComfyUI").join("models"))
                .unwrap_err()
        )
        .contains("tokenizer_config.json")
    );
    assert!(texte(registre.lire_tokenizer(&fichiers.vae).unwrap_err()).contains("dossier du tokenizer"));
    assert!(ecart_tokenizer(151_669, Some(151_936)).is_none());
    assert!(ecart_tokenizer(248_077, Some(248_320)).is_none());
    assert!(
        ecart_tokenizer(151_669, Some(248_320))
            .unwrap()
            .texte()
            .contains("ne correspond pas")
    );
    assert!(ecart_tokenizer(248_077, Some(151_936)).is_some());
    assert!(ecart_tokenizer(10, None).is_none());
}

#[test]
fn le_tokenizer_que_comfyui_livre_est_trouve_depuis_l_encodeur() {
    let dossier = tempfile::tempdir().unwrap();
    let fichiers = comfy(dossier.path());
    let (registre, _) = registre_avec(None, sans_lieux());
    let (chemin, _, lignes) = registre.tokenizer_pour(&fichiers.encodeur, &[], &|_| true).unwrap();
    assert_eq!((chemin, lignes), (reel(&fichiers.pareil), 12));
    assert!(registre.tokenizer_pour(&fichiers.vae, &[], &|_| true).is_none());
    let enregistrer = |chemin: &Path, famille: &str| {
        registre.enregistrer(&AEnregistrer {
            path: chemin.to_string_lossy().into(),
            ..demande("tokenizer", famille)
        })
    };
    let garde = enregistrer(&fichiers.pareil.join("tokenizer_config.json"), "krea2").unwrap();
    assert_eq!(garde.path, reel(&fichiers.pareil));
    assert_eq!(garde.name, "qwen25_tokenizer");
    assert_eq!(
        garde.inspection,
        Some(json!({ "format": "tokenizer", "vocabulary": 12 }))
    );
    assert_eq!(enregistrer(&fichiers.pareil, "krea2").unwrap().id, garde.id);
    assert!(texte(enregistrer(&fichiers.vae, "krea2").unwrap_err()).contains("tokenizer"));
    assert!(texte(enregistrer(&fichiers.pareil, "ltx25").unwrap_err()).contains("Unsupported asset kind"));
}

/// Krea 2 déjà rangé dans ComfyUI, sur une installation neuve : son tokenizer, livré hors de « models », n'est pas à
/// télécharger. Parti, il l'est.
#[test]
fn le_tokenizer_livre_par_comfyui_n_est_pas_a_telecharger() {
    let dossier = tempfile::tempdir().unwrap();
    let fichiers = comfy(dossier.path());
    let modeles = dossier.path().join("ComfyUI").join("models");
    let workflow: Workflow = serde_json::from_value(json!({
        "id": "krea", "pipeline": "krea2",
        "components": {
            "textEncoder": {
                "policy": "fixed", "asset": "0c8b0769-3995-40ec-ab6b-490eeb992489", "file": "qwen.safetensors",
            },
            "tokenizer": {
                "policy": "fixed", "asset": "c7932ea5-58cc-4abc-a617-083cd00fdd3f", "file": "qwen25_tokenizer",
            },
        },
    }))
    .unwrap();
    let absent = || {
        let lieux = Dossiers {
            racines: Arc::new(Mutex::new(vec![modeles.clone()])),
            loras: None,
            autres: Some(modeles.join("text_encoders")),
        };
        let asset = "c7932ea5-58cc-4abc-a617-083cd00fdd3f";
        registre_avec(None, lieux)
            .0
            .absent(&workflow, "tokenizer", asset, "qwen25_tokenizer")
    };
    assert!(!absent());
    fs::remove_dir_all(&fichiers.pareil).unwrap();
    assert!(absent());
}

#[test]
fn krea_2_demande_son_tokenizer_et_celui_donne_doit_aller() {
    let dossier = tempfile::tempdir().unwrap();
    let fichiers = comfy(dossier.path());
    let familles = familles();
    let (registre, _) = registre_avec(None, sans_lieux());
    let mut composants = Map::new();
    for (sorte, chemin) in [
        ("model", &fichiers.modele),
        ("textEncoder", &fichiers.encodeur),
        ("vae", &fichiers.vae),
    ] {
        let id = registre
            .enregistrer(&AEnregistrer {
                path: chemin.to_string_lossy().into(),
                ..demande(sorte, "krea2")
            })
            .unwrap()
            .id;
        composants.insert(sorte.into(), json!({ "policy": "fixed", "asset": id }));
    }
    let workflow = |composants: &Map<String, Value>| {
        json!({
            "schemaVersion": 1, "id": "krea", "name": "Krea 2", "description": "Creer une image", "enabled": true,
            "pipeline": "krea2", "mediaType": "image", "components": composants,
            "parameters": {
                "prompt": { "policy": "model", "type": "string", "maxLength": 8000 },
                "seed": { "policy": "random", "type": "integer" },
                "width": { "policy": "fixed", "value": 512 }, "height": { "policy": "fixed", "value": 512 },
                "steps": { "policy": "fixed", "value": 8 }
            },
            "loras": [], "references": []
        })
    };
    let siens = dossier.path().join("workflow");
    fs::create_dir_all(&siens).unwrap();
    fs::write(siens.join("krea.json"), workflow(&composants).to_string()).unwrap();
    let catalogue = Catalogue::new(&siens, None);
    let capacites = json!({ "krea2": { "ready": true } }).as_object().cloned().unwrap();
    // Sans dossier des réglages pour les tokenizers, rien ne tient lieu du sien : il le dit, et ne se fait pas.
    let (liste, _) = catalogue
        .liste(&familles, &Etat::default(), None, &registre, &capacites)
        .unwrap();
    assert_eq!(liste[0]["ready"], false);
    assert!(
        liste[0]["unavailableReason"]
            .as_str()
            .unwrap()
            .contains("Aucun fichier pour « Tokenizer »")
    );
    let nom = |_: &str| None;
    let avec = Enregistrement {
        fichiers: &registre,
        nom_du_fichier: &nom,
        versions: None,
        maintenant: 0,
    };
    assert!(
        catalogue
            .enregistrer(&workflow(&composants), &familles, None, &avec)
            .is_err()
    );
    let autre = registre
        .enregistrer(&AEnregistrer {
            path: fichiers.autre.to_string_lossy().into(),
            ..demande("tokenizer", "krea2")
        })
        .unwrap();
    let mut avec_autre = composants.clone();
    avec_autre.insert("tokenizer".into(), json!({ "policy": "fixed", "asset": autre.id }));
    let refus = catalogue
        .enregistrer(&workflow(&avec_autre), &familles, None, &avec)
        .unwrap_err()
        .texte();
    assert!(refus.contains("ne correspond pas"), "{refus}");
    let pareil = registre
        .enregistrer(&AEnregistrer {
            path: fichiers.pareil.to_string_lossy().into(),
            ..demande("tokenizer", "krea2")
        })
        .unwrap();
    let mut au_choix = composants.clone();
    au_choix.insert("tokenizer".into(), json!({ "policy": "model", "choices": [pareil.id] }));
    assert!(
        catalogue
            .enregistrer(&workflow(&au_choix), &familles, None, &avec)
            .unwrap_err()
            .texte()
            .contains("must be fixed")
    );
    let mut bon = composants;
    bon.insert("tokenizer".into(), json!({ "policy": "fixed", "asset": pareil.id }));
    catalogue.enregistrer(&workflow(&bon), &familles, None, &avec).unwrap();
    let (liste, _) = catalogue
        .liste(&familles, &Etat::default(), None, &registre, &capacites)
        .unwrap();
    assert_eq!(liste[0]["ready"], true, "{}", liste[0]["unavailableReason"]);
    let lu = catalogue.lire("krea", &familles, &Etat::default(), None).unwrap();
    let (_, job) = Catalogue::preparer(
        lu,
        &json!({ "prompt": "a boat" }),
        &registre,
        &Options::default(),
        &familles,
    )
    .unwrap();
    assert_eq!(
        job["components"]["tokenizer"],
        json!(reel(&fichiers.pareil).to_string_lossy())
    );
}

#[test]
fn les_fichiers_livres_ne_sont_jamais_pris_pour_un_autre_composant() {
    let dossier = tempfile::tempdir().unwrap();
    let workflows = dossier.path().join("workflows");
    fs::create_dir_all(&workflows).unwrap();
    fs::write(
        workflows.join("a.json"),
        json!({ "pipeline": "ltx25", "components": { "vae": { "file": "LTX-vae.safetensors" } },
                "loras": [{ "file": "msr.safetensors" }] })
        .to_string(),
    )
    .unwrap();
    let catalogue = dossier.path().join("downloads.json");
    fs::write(
        &catalogue,
        json!({ "LTX-vae.safetensors": { "path": "vae/ltx_vae.safetensors" } }).to_string(),
    )
    .unwrap();
    let livres = fichiers_livres(&workflows, &catalogue).unwrap();
    assert!(livres["ltx-vae.safetensors"].contains("ltx25|vae"));
    assert!(livres["ltx_vae.safetensors"].contains("ltx25|vae"));
    assert!(livres["msr.safetensors"].contains("ltx25|lora"));
    assert!(fichiers_livres(&dossier.path().join("absent"), &catalogue).is_none());
}
