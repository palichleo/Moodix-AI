//! Les routes des modèles (« Vos LLM », téléchargements, licences), sur un dossier de données vide et la page du
//! dépôt (son `runner/` à côté : les vraies familles, les vrais workflows et les vraies sources). tests/models.mjs
//! (les essais par HTTP), et tests/model-downloads.mjs pour ce que les routes disent.

#![cfg(test)]

use std::path::{Path, PathBuf};

use axolithe_core::chemins::Dossiers;
use axolithe_essais::AU_PLUS;
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

fn depot() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

async fn demander(lance: &Lance, ligne: &str, corps: Option<Value>) -> (u16, Value) {
    let corps = corps.map(|corps| corps.to_string()).unwrap_or_default();
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\n\
         Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{corps}",
        lance.adresse.port(),
        lance.etat.jeton,
        corps.len()
    );
    flux.write_all(texte.as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let texte = String::from_utf8(octets).unwrap();
    let (tete, corps) = texte.split_once("\r\n\r\n").unwrap();
    let statut = tete.split(' ').nth(1).unwrap().parse().unwrap();
    (statut, serde_json::from_str(corps).unwrap_or(Value::Null))
}

async fn lancer_sur(donnees: &Path, modeles: &Path) -> Lance {
    let dossiers = Dossiers::depuis(
        donnees.to_path_buf(),
        Some(modeles.to_path_buf()),
        depot().join("public"),
    );
    lancer(Options {
        port: 0,
        dossiers,
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap()
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

fn gguf(dossier: &Path, nom: &str) -> String {
    std::fs::create_dir_all(dossier).unwrap();
    let chemin = dossier.join(nom);
    std::fs::write(&chemin, b"GGUF\x03\0\0\0").unwrap();
    chemin.to_string_lossy().into_owned()
}

#[tokio::test]
async fn choisir_un_llm_garde_les_reglages_du_moteur_et_survit_au_redemarrage() {
    let dossier = axolithe_essais::dossier().unwrap();
    let (donnees, modeles) = (dossier.path().join("data"), dossier.path().join("models"));
    let lance = lancer_sur(&donnees, &modeles).await;
    let modele = gguf(&modeles.join("Portable LLM"), "text.gguf");
    let (statut, ajoute) = demander(
        &lance,
        "POST /api/models/add",
        Some(json!({ "modelPath": modele, "projectorPath": "" })),
    )
    .await;
    assert_eq!(statut, 200, "{ajoute}");
    assert_eq!(ajoute["profile"]["name"], "Portable LLM");
    let (_, avant) = demander(&lance, "GET /api/bootstrap", None).await;
    let (statut, choisi) = demander(
        &lance,
        "POST /api/models/select",
        Some(json!({ "id": ajoute["profile"]["id"] })),
    )
    .await;
    assert_eq!(statut, 200, "{choisi}");
    assert_eq!(choisi["config"]["modelPath"], json!(modele));
    assert_eq!(choisi["config"]["enginePath"], avant["config"]["enginePath"]);
    assert_eq!(choisi["config"]["contextSize"], avant["config"]["contextSize"]);
    assert_eq!(choisi["status"]["state"], "stopped");
    assert_eq!(choisi["modelName"], "Portable LLM");
    let (statut, _) = demander(&lance, "POST /api/models/select", Some(json!({ "id": "../bad" }))).await;
    assert_eq!(statut, 400);
    let (_, vue) = demander(&lance, "GET /api/models", None).await;
    assert_eq!(vue["active"], ajoute["profile"]["id"]);
    assert_eq!(vue["models"].as_array().unwrap().len(), 1);
    // Trouvé dans son dossier, il est dit aussi parmi les trouvés, comme avant ; ses réglages une fois.
    assert_eq!(vue["detected"][0]["id"], ajoute["profile"]["id"]);
    assert_eq!(
        vue.as_object().unwrap().keys().collect::<Vec<_>>(),
        [
            "models", "detected", "errors", "settings", "active", "facts", "cards", "folders"
        ]
    );
    assert_eq!(
        vue["settings"][ajoute["profile"]["id"].as_str().unwrap()]["contextSize"],
        32768
    );
    assert_eq!(
        vue["folders"]["searched"][0],
        json!(modeles.join("LLMs").to_string_lossy())
    );
    arreter(lance).await;
    let lance = lancer_sur(&donnees, &modeles).await;
    let (_, apres) = demander(&lance, "GET /api/bootstrap", None).await;
    assert_eq!(apres["models"].as_array().unwrap().len(), 1);
    assert_eq!(apres["config"]["modelPath"], json!(modele));
    assert_eq!(apres["modelName"], "Portable LLM");
    arreter(lance).await;
}

#[tokio::test]
async fn retirer_un_llm_laisse_l_autre_choix_et_vide_celui_qui_tourne() {
    let dossier = axolithe_essais::dossier().unwrap();
    let (donnees, modeles) = (dossier.path().join("data"), dossier.path().join("models"));
    let lance = lancer_sur(&donnees, &modeles).await;
    let a = gguf(&modeles.join("A"), "main.gguf");
    let b = gguf(&modeles.join("B"), "main.gguf");
    let (_, un) = demander(&lance, "POST /api/models/add", Some(json!({ "modelPath": a }))).await;
    let (_, deux) = demander(&lance, "POST /api/models/add", Some(json!({ "modelPath": b }))).await;
    demander(
        &lance,
        "POST /api/models/select",
        Some(json!({ "id": un["profile"]["id"] })),
    )
    .await;
    let (_, inactif) = demander(
        &lance,
        "POST /api/models/remove",
        Some(json!({ "id": deux["profile"]["id"] })),
    )
    .await;
    assert_eq!(inactif["config"]["modelPath"], json!(a));
    let (_, actif) = demander(
        &lance,
        "POST /api/models/remove",
        Some(json!({ "id": un["profile"]["id"] })),
    )
    .await;
    assert_eq!(actif["config"]["modelPath"], "");
    assert_eq!(actif["config"]["projectorPath"], "");
    assert_eq!(actif["models"], json!([]));
    assert_eq!(actif["detected"], json!([]));
    let (statut, _) = demander(
        &lance,
        "POST /api/models/remove",
        Some(json!({ "id": un["profile"]["id"] })),
    )
    .await;
    assert_eq!(statut, 404);
    let (statut, _) = demander(&lance, "POST /api/models/remove", Some(json!({ "id": "../bad" }))).await;
    assert_eq!(statut, 400);
    assert_eq!(std::fs::read(&a).unwrap(), b"GGUF\x03\0\0\0");
    let (statut, localise) = demander(&lance, "POST /api/models/locate", Some(json!({ "path": b }))).await;
    assert_eq!(statut, 200, "{localise}");
    assert_eq!(
        (localise["known"].clone(), localise["profile"]["name"].clone()),
        (json!(false), json!("main"))
    );
    arreter(lance).await;
}

/// Les réglages facultatifs d'un LLM : gardés quand la page ne les redit pas, une valeur inconnue refusée,
/// « Automatique » dit. Un réglage qui n'existe plus (`kvCache`), quelle que soit sa valeur, ne gêne rien et ne se garde pas.
#[tokio::test]
async fn les_mots_devines_et_la_temperature_se_reglent_par_modele() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path(), &dossier.path().join("modeles")).await;
    let modele = dossier.path().join("un.gguf").display().to_string();
    let id = axolithe_models::bibliotheque::identifiant(&modele, "");
    let config = json!({ "enginePath": "", "modelPath": modele, "projectorPath": "", "contextSize": 32768,
        "maxOutputTokens": 2048, "gpuLayers": 999 });
    let mut attendus = Vec::new();
    for (plus, statut_attendu, attendu) in [
        (json!({ "kvCache": "q8", "mtp": "always" }), 200, ("always", None)),
        (json!({ "temperature": 0 }), 200, ("always", Some(0.0))),
        (json!({}), 200, ("always", Some(0.0))),
        (json!({ "kvCache": "q3" }), 200, ("always", Some(0.0))),
        (json!({ "mtp": "oui" }), 400, ("always", Some(0.0))),
        (json!({ "temperature": 2.5 }), 400, ("always", Some(0.0))),
        (json!({ "temperature": 1.15 }), 200, ("always", Some(1.15))),
        (json!({ "mtp": "auto", "temperature": "auto" }), 200, ("auto", None)),
    ] {
        let mut valeurs = json!({ "contextSize": 65536, "maxOutputTokens": 4096, "gpuLayers": 999 });
        valeurs
            .as_object_mut()
            .unwrap()
            .extend(plus.as_object().unwrap().clone());
        let corps = json!({ "config": config, "llms": { id.clone(): valeurs } });
        let (statut, reponse) = demander(&lance, "POST /api/settings", Some(corps)).await;
        assert_eq!(statut, statut_attendu, "{plus} {reponse}");
        let (_, depart) = demander(&lance, "GET /api/bootstrap", None).await;
        let lu = |cle: &str| depart["config"][cle].as_str().unwrap_or("auto").to_string();
        let temperature = depart["config"]["temperature"].as_f64();
        assert!(depart["config"].get("kvCache").is_none(), "{plus}");
        attendus.push((lu("mtp"), temperature, attendu));
    }
    for (mtp, temperature, attendu) in attendus {
        assert_eq!((mtp.as_str(), temperature), attendu);
    }
    arreter(lance).await;
}

/// Les copies de modèles des versions d'avant : dites, et effacées seulement quand la page les nomme.
#[tokio::test]
async fn les_anciennes_copies_ne_partent_que_demandees() {
    let dossier = axolithe_essais::dossier().unwrap();
    let cache = dossier.path().join("model-cache");
    std::fs::create_dir_all(&cache).unwrap();
    let nom = format!("qwen35-compatible-{}.gguf", "a".repeat(20));
    std::fs::write(cache.join(&nom), [0; 300]).unwrap();
    std::fs::write(cache.join("autre.txt"), b"x").unwrap();
    let lance = lancer_sur(dossier.path(), &dossier.path().join("modeles")).await;
    let (statut, vue) = demander(&lance, "GET /api/models/copies", None).await;
    assert_eq!(
        (statut, vue),
        (
            200,
            json!({ "bytes": 300, "copies": [{ "name": nom, "bytes": 300, "source": "", "sourcePresent": false }] })
        )
    );
    let effacer = "POST /api/models/copies/effacer";
    let (statut, _) = demander(&lance, effacer, Some(json!({ "names": ["autre.txt"] }))).await;
    assert_eq!(statut, 404);
    assert!(cache.join(&nom).exists());
    let (statut, vue) = demander(&lance, effacer, Some(json!({ "names": [nom] }))).await;
    assert_eq!((statut, vue), (200, json!({ "bytes": 0, "copies": [], "freed": 300 })));
    assert!(cache.join("autre.txt").exists() && !cache.join(&nom).exists());
    arreter(lance).await;
}

#[tokio::test]
async fn les_telechargements_et_le_jeton_sans_jamais_rendre_le_jeton() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(&dossier.path().join("data"), &dossier.path().join("models")).await;
    let (statut, vu) = demander(&lance, "GET /api/downloads", None).await;
    assert_eq!(statut, 200);
    assert_eq!(
        vu,
        json!({ "job": { "state": "idle", "received": 0, "total": 0, "current": "", "error": "" }, "hasToken": false })
    );
    let (statut, refus) = demander(&lance, "POST /api/downloads/token", Some(json!({ "token": "a b" }))).await;
    assert_eq!(
        (statut, refus["error"].clone()),
        (400, json!("Jeton Hugging Face invalide."))
    );
    let (_, garde) = demander(
        &lance,
        "POST /api/downloads/token",
        Some(json!({ "token": "hf_abcdefghijklmnop" })),
    )
    .await;
    assert_eq!(garde, json!({ "hasToken": true }));
    let (_, vu) = demander(&lance, "GET /api/downloads", None).await;
    assert_eq!(vu["hasToken"], true);
    assert!(!vu.to_string().contains("hf_abcdefghijklmnop"));
    let (_, retire) = demander(&lance, "POST /api/downloads/token", Some(json!({ "token": "" }))).await;
    assert_eq!(retire, json!({ "hasToken": false }));
    let (statut, inconnu) = demander(&lance, "POST /api/downloads/start", Some(json!({ "id": "inconnu" }))).await;
    assert_eq!((statut, inconnu["error"].clone()), (404, json!("Modèle introuvable.")));
    let (statut, arrete) = demander(&lance, "POST /api/downloads/cancel", Some(json!({}))).await;
    assert_eq!((statut, arrete["state"].clone()), (200, json!("idle")));
    // Un modèle livré dont une licence est à conditions : rien ne part sans la confirmation.
    let (_, licences) = demander(&lance, "GET /api/model-licenses", None).await;
    let restreint = licences
        .as_object()
        .unwrap()
        .iter()
        .find(|(_, liste)| liste[0]["restricted"] == true)
        .map(|(id, _)| id.clone())
        .unwrap();
    let (statut, refus) = demander(&lance, "POST /api/downloads/start", Some(json!({ "id": restreint }))).await;
    assert_eq!(statut, 409, "{refus}");
    assert!(refus["error"].as_str().unwrap().contains("à conditions"), "{refus}");
    arreter(lance).await;
}

/// Les licences des workflows livrés, comparées à la dernière réponse de l'ancien serveur
/// (lib/model-license-list.mjs sur runner/workflows et runner/downloads.json, sans workflow de l'utilisateur).
#[tokio::test]
async fn les_licences_sont_celles_de_l_ancien_code() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(&dossier.path().join("data"), &dossier.path().join("models")).await;
    let (statut, licences) = demander(&lance, "GET /api/model-licenses", None).await;
    assert_eq!(statut, 200);
    // Réponse de référence des 18 workflows livrés avant le retrait de l'ancien serveur.
    let attendu: Value = serde_json::from_str(include_str!("licences.json")).unwrap();
    assert_eq!(licences, attendu);
    assert!(!licences.as_object().unwrap().is_empty());
    arreter(lance).await;
}
