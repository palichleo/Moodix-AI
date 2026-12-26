//! Les routes du catalogue des workflows, du registre des fichiers et des réglages du Studio, par le vrai serveur
//! (tests/native-catalog.mjs, tests/studio.mjs pour « Enregistrer », ce qui passe par HTTP). La page est posée à côté
//! d'une copie de `runner/` (familles, workflows livrés), comme le programme installé l'a.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::fs;
use std::path::{Path, PathBuf};

use axolithe_core::chemins::Dossiers;
use axolithe_essais::AU_PLUS;
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const RESTAURATION: &str = "5e1b8c3a-9d2f-4a6e-b7c4-1f0d6e3a9b85";

struct Reponse {
    statut: u16,
    corps: Value,
}

async fn demander(lance: &Lance, ligne: &str, corps: &[u8]) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let tete = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\n\r\n",
        corps.len(),
        lance.adresse.port(),
        lance.etat.jeton
    );
    // D'un seul envoi : le serveur a pu répondre et fermer avant que le corps, parti à part, n'arrive.
    flux.write_all(&[tete.as_bytes(), corps].concat()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|m| m == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8_lossy(&octets[..fin]).to_string();
    let statut = tete.lines().next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let mut corps = octets[fin + 4..].to_vec();
    if tete.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        let mut sortie = Vec::new();
        let mut rang = 0;
        loop {
            let fin = rang + corps[rang..].windows(2).position(|p| p == b"\r\n").unwrap();
            let taille = usize::from_str_radix(std::str::from_utf8(&corps[rang..fin]).unwrap().trim(), 16).unwrap();
            if taille == 0 {
                break;
            }
            sortie.extend_from_slice(&corps[fin + 2..fin + 2 + taille]);
            rang = fin + 2 + taille + 2;
        }
        corps = sortie;
    }
    Reponse {
        statut,
        corps: serde_json::from_slice(&corps).unwrap_or(Value::Null),
    }
}

fn copier(de: &Path, vers: &Path) {
    fs::create_dir_all(vers).unwrap();
    for entree in fs::read_dir(de).unwrap() {
        let entree = entree.unwrap();
        if entree.file_type().unwrap().is_file() {
            fs::copy(entree.path(), vers.join(entree.file_name())).unwrap();
        }
    }
}

struct Essai {
    racine: axolithe_essais::Dossier,
    lance: Lance,
}

impl Essai {
    async fn nouveau() -> Essai {
        let racine = axolithe_essais::dossier().unwrap();
        let depot = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
        copier(&depot.join("runner/families"), &racine.path().join("runner/families"));
        copier(&depot.join("runner/workflows"), &racine.path().join("runner/workflows"));
        let public = racine.path().join("public");
        fs::create_dir_all(&public).unwrap();
        fs::write(public.join("index.html"), "<!doctype html><title>Axolithe</title>").unwrap();
        let dossiers = Dossiers::depuis(racine.path().join("donnees"), None, public);
        let lance = lancer(Options {
            port: 0,
            dossiers,
            coffre: ChoixCoffre::Memoire,
            controle: Default::default(),
        })
        .await
        .unwrap();
        Essai { racine, lance }
    }

    async fn post(&self, chemin: &str, corps: Value) -> Reponse {
        demander(&self.lance, &format!("POST {chemin}"), corps.to_string().as_bytes()).await
    }

    fn donnees(&self) -> PathBuf {
        self.racine.path().join("donnees")
    }
}

#[tokio::test]
async fn enregistrer_les_reglages_d_un_modele_dans_le_studio() {
    let essai = Essai::nouveau().await;
    let garde = essai
        .post(
            "/api/studio/preset",
            json!({ "workflow": "krea", "preset": { "seed": "42", "format": "16:9", "size": "1344x768", "x": 1 } }),
        )
        .await;
    assert_eq!(garde.statut, 200);
    assert_eq!(garde.corps["workflow"], "krea");
    assert_eq!(garde.corps["preset"]["seed"], "42");
    assert_eq!(garde.corps["preset"]["size"], "1344x768");
    assert!(garde.corps["preset"].get("x").is_none());
    assert!(garde.corps["preset"]["savedAt"].as_str().unwrap().ends_with('Z'));
    let refus = essai
        .post("/api/studio/preset", json!({ "workflow": "a b", "preset": {} }))
        .await;
    assert_eq!(
        (refus.statut, refus.corps["error"].clone()),
        (400, json!("Modèle invalide."))
    );
    let refus = essai
        .post(
            "/api/studio/preset",
            json!({ "workflow": "krea", "preset": { "length": 0 } }),
        )
        .await;
    assert_eq!(refus.corps["error"], "Durée invalide.");
}

#[tokio::test]
async fn un_fichier_choisi_est_enregistre_puis_nomme_par_le_workflow_garde() {
    let essai = Essai::nouveau().await;
    let modeles = essai.racine.path().join("modeles");
    fs::create_dir_all(&modeles).unwrap();
    let fichier = modeles.join("RealESRGAN_x4plus.pth");
    fs::write(&fichier, vec![0_u8; 64]).unwrap();
    let enregistre = essai
        .post(
            "/api/generation/assets",
            json!({ "path": fichier.to_string_lossy(), "kind": "upscaler", "pipeline": "realesrgan_image" }),
        )
        .await;
    assert_eq!(enregistre.statut, 200, "{}", enregistre.corps);
    assert_eq!(enregistre.corps["family"], "realesrgan_image");
    assert_eq!(enregistre.corps["inspection"], json!({ "format": "pth", "bytes": 64 }));
    let id = enregistre.corps["id"].as_str().unwrap().to_string();
    // Un fichier qui n'est pas de la bonne sorte : refusé, dit.
    let faux = modeles.join("faux.safetensors");
    fs::write(&faux, "pas des poids").unwrap();
    let refus = essai
        .post(
            "/api/generation/assets",
            json!({ "path": faux.to_string_lossy(), "kind": "upscaler", "family": "realesrgan_image" }),
        )
        .await;
    assert_eq!(refus.statut, 400);
    // Le workflow livré, avec ce fichier : gardé dans le dossier de l'utilisateur, le fichier nommé.
    let mut workflow: Value = serde_json::from_slice(
        &fs::read(
            essai
                .racine
                .path()
                .join("runner/workflows")
                .join(format!("{RESTAURATION}.json")),
        )
        .unwrap(),
    )
    .unwrap();
    workflow["components"]["upscaler"] = json!({ "policy": "fixed", "asset": id });
    let garde = essai.post("/api/generation/workflows", workflow.clone()).await;
    assert_eq!(garde.statut, 200, "{}", garde.corps);
    assert_eq!(garde.corps["components"]["upscaler"]["file"], "RealESRGAN_x4plus.pth");
    assert_eq!(garde.corps["digest"].as_str().unwrap().len(), 64);
    let ecrit = fs::read_to_string(essai.donnees().join("workflow").join(format!("{RESTAURATION}.json"))).unwrap();
    assert!(ecrit.contains("\"file\": \"RealESRGAN_x4plus.pth\""));
    assert!(!ecrit.contains("digest"));
    // Un fichier qui manque : refusé dans les mots de l'utilisateur, rien d'écrit.
    workflow["id"] = json!("autre");
    workflow["components"]["upscaler"] = json!({ "policy": "fixed", "asset": "absent" });
    let refus = essai.post("/api/generation/workflows", workflow).await;
    assert_eq!(refus.statut, 400);
    assert!(
        refus.corps["error"]
            .as_str()
            .unwrap()
            .starts_with("Fichier introuvable pour « Modèle d’agrandissement »"),
        "{}",
        refus.corps
    );
    assert!(!essai.donnees().join("workflow").join("autre.json").exists());
}

#[tokio::test]
async fn un_tokenizer_n_est_cherche_que_pour_une_famille_qui_en_a_un() {
    let essai = Essai::nouveau().await;
    let refus = essai
        .post(
            "/api/generation/tokenizer",
            json!({ "encoder": "x", "family": "realesrgan_image" }),
        )
        .await;
    assert_eq!(
        (refus.statut, refus.corps["error"].clone()),
        (400, json!("Cette famille n’utilise pas de tokenizer séparé."))
    );
    let refus = essai
        .post(
            "/api/generation/tokenizer",
            json!({ "encoder": "inconnu", "family": "krea2" }),
        )
        .await;
    assert_eq!(
        (refus.statut, refus.corps["error"].clone()),
        (400, json!("Asset inconnu not found"))
    );
}

#[tokio::test]
async fn tout_l_etat_de_la_generation_et_ce_qui_le_change() {
    let essai = Essai::nouveau().await;
    let etat = demander(&essai.lance, "GET /api/generation", b"").await;
    assert_eq!(etat.statut, 200, "{}", etat.corps);
    let corps = &etat.corps;
    let workflows = corps["workflows"].as_array().unwrap();
    assert!(workflows.len() >= 18);
    // Aucun moteur prêt : chaque workflow est dit indisponible, avec sa raison.
    assert!(
        workflows
            .iter()
            .all(|w| w["ready"] == false && w["unavailableReason"].is_string())
    );
    assert!(workflows.iter().all(|w| w["builtin"] == true));
    assert_eq!(corps["hiddenWorkflows"], 0);
    assert_eq!(corps["config"]["enabled"], true);
    assert!(corps["folders"]["models"].is_string());
    assert!(corps["defaultFolders"]["vae"].as_str().unwrap().ends_with("vae"));
    assert!(
        corps["families"]
            .as_array()
            .unwrap()
            .iter()
            .all(|f| f.get("template").is_none())
    );
    assert!(!corps["models"].as_array().unwrap().is_empty());
    assert_eq!(corps["downloads"]["hasToken"], false);
    for (chemin, corps_envoye, statut, phrase) in [
        (
            "/api/generation/reset",
            json!({ "id": RESTAURATION }),
            400,
            "Seul un modèle fourni et modifié peut être rétabli.",
        ),
        (
            "/api/generation/models/version",
            json!({ "workflowId": RESTAURATION }),
            400,
            "Version invalide.",
        ),
        (
            "/api/generation/models/version",
            json!({ "workflowId": "inconnu", "path": "/x" }),
            404,
            "Ce modèle n’est pas fourni avec Axolithe.",
        ),
    ] {
        let refus = essai.post(chemin, corps_envoye).await;
        assert_eq!(
            (refus.statut, refus.corps["error"].clone()),
            (statut, json!(phrase)),
            "{chemin}"
        );
    }
    let montres = essai.post("/api/generation/unhide", json!({})).await;
    assert_eq!(montres.statut, 200);
    assert_eq!(montres.corps["hiddenWorkflows"], 0);
}

#[tokio::test]
async fn convertir_une_version_se_refuse_en_disant_pourquoi() {
    let essai = Essai::nouveau().await;
    let lire = demander(&essai.lance, "GET /api/generation/conversion", b"").await;
    assert_eq!((lire.statut, &lire.corps["state"]), (200, &json!("idle")));
    // Rien à arrêter : l'arrêt le dit sans erreur.
    let arret = essai.post("/api/generation/conversion/cancel", json!({})).await;
    assert_eq!((arret.statut, &arret.corps["state"]), (200, &json!("idle")));
    let sans_chemin = essai
        .post("/api/generation/conversion", json!({ "workflowId": RESTAURATION }))
        .await;
    assert_eq!(sans_chemin.corps["code"], "version-invalide", "{}", sans_chemin.corps);
    let inconnu = essai
        .post(
            "/api/generation/conversion",
            json!({ "workflowId": "inconnu", "path": "C:\\modele.gguf" }),
        )
        .await;
    assert_eq!(inconnu.corps["code"], "modele-non-fourni", "{}", inconnu.corps);
    // Un chemin qu'Axolithe n'a pas trouvé pour ce modèle : jamais lu, jamais écrit à côté.
    let ailleurs = essai.racine.path().join("ailleurs.gguf");
    fs::write(&ailleurs, b"GGUF").unwrap();
    let ailleurs = essai
        .post(
            "/api/generation/conversion",
            json!({ "workflowId": RESTAURATION, "path": ailleurs }),
        )
        .await;
    assert!((400..500).contains(&ailleurs.statut), "{}", ailleurs.corps);
    assert_eq!(fs::read_dir(essai.racine.path()).unwrap().count(), 4, "rien d'écrit");
}

/// Ce que `/api/status` dit du dossier des modèles, attendu jusqu'à `voulu` (la page demande : il est revu).
async fn dossier_dit(essai: &Essai, voulu: &str) {
    let debut = std::time::Instant::now();
    loop {
        let statut = demander(&essai.lance, "GET /api/status", b"").await.corps;
        if statut["modelsFolderMissing"] == json!(voulu) {
            return;
        }
        assert!(debut.elapsed() < AU_PLUS, "attendu « {voulu} », dit {statut}");
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
}

#[tokio::test]
async fn l_etat_dit_le_dossier_des_modeles_qui_manque_puis_plus_rien_a_son_retour() {
    let essai = Essai::nouveau().await;
    // Installation neuve : le dossier par défaut n'est pas fait, rien n'est dit.
    dossier_dit(&essai, "").await;
    let choisi = essai.racine.path().join("cle").join("Modeles");
    fs::create_dir_all(&choisi).unwrap();
    let reglages = axolithe_create::reglages::ReglagesGeneration {
        models_dir: choisi.to_string_lossy().into_owned(),
        ..Default::default()
    };
    axolithe_store::reglages::ecrire(
        &essai.lance.etat.base,
        axolithe_store::reglages::Cle::Generation,
        &serde_json::to_value(reglages).unwrap(),
    )
    .await
    .unwrap();
    // Les réglages gardés par une route : vus aussitôt.
    let garde = essai.post("/api/auto-launch", json!({ "niveau": "demander" })).await;
    assert_eq!(garde.statut, 200, "{}", garde.corps);
    assert_eq!(garde.corps["generation"]["modelsDir"], json!(choisi.to_string_lossy()));
    // Le disque débranché.
    fs::remove_dir_all(essai.racine.path().join("cle")).unwrap();
    dossier_dit(&essai, &choisi.to_string_lossy()).await;
    // Revenu.
    fs::create_dir_all(&choisi).unwrap();
    dossier_dit(&essai, "").await;
}
