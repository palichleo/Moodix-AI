//! Les routes des créations cloud (`/api/cloud…`), par HTTP, sur un dossier de données vide et un coffre en mémoire :
//! ce que la page Cloud lit et change, sans aucun service joint (tests/cloud-creations.mjs, tests/cloud-review-2.mjs
//! R2-4, tests/cloud-finitions.mjs « J'ai vu »). Les créations elles-mêmes, contre de faux services :
//! `moodix-create/tests/distant_*.rs` et le scénario `cloud` du juge.

#![cfg(test)]

use std::path::{Path, PathBuf};
use std::time::Duration;

use moodix_core::chemins::Dossiers;
use moodix_core::coffre::NomDeCle;
use moodix_server::{ChoixCoffre, Lance, Options, lancer};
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
    tokio::time::timeout(Duration::from_secs(20), flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let texte = String::from_utf8(octets).unwrap();
    let (tete, corps) = texte.split_once("\r\n\r\n").unwrap();
    let statut = tete.split(' ').nth(1).unwrap().parse().unwrap();
    (statut, serde_json::from_str(corps).unwrap_or(Value::Null))
}

async fn lancer_sur(donnees: &Path) -> Lance {
    let dossiers = Dossiers::depuis(donnees.to_path_buf(), None, depot().join("public"));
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
    tokio::time::timeout(Duration::from_secs(10), lance.fini)
        .await
        .unwrap()
        .unwrap();
}

const ACCORD: &str = r#"{ "adult": true, "understood": true, "cap": 10 }"#;

#[tokio::test]
async fn la_page_cloud_sans_compte_puis_runware_connecte_et_ses_reglages() {
    let dossier = moodix_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let (statut, resume) = demander(&lance, "GET /api/cloud", None).await;
    assert_eq!(statut, 200);
    assert_eq!(resume["month"], json!({ "usd": 0, "label": "0,00 $" }));
    assert_eq!(resume["creating"], json!(false));
    assert_eq!(resume["caps"], json!([10, 25, 50, null]));
    let comptes = resume["accounts"].as_array().unwrap();
    assert_eq!(
        comptes.iter().map(|compte| compte["id"].clone()).collect::<Vec<_>>(),
        vec![json!("openrouter"), json!("runware")]
    );
    assert_eq!(comptes[0]["keyFrom"], json!("remote"));
    assert_eq!(comptes[0]["tried"], json!(false));
    assert_eq!(
        comptes[0]["spentLabel"],
        json!({ "today": "0,00 $", "week": "0,00 $", "month": "0,00 $" })
    );
    assert_eq!(comptes[0]["remaining"], Value::Null);
    let (statut, catalogue) = demander(&lance, "GET /api/cloud/catalog?account=openrouter", None).await;
    assert_eq!(statut, 409);
    assert_eq!(catalogue["error"], json!("Activez d’abord les créations d’un compte."));
    let accord: Value = serde_json::from_str(ACCORD).unwrap();
    let (statut, refus) = demander(
        &lance,
        "POST /api/cloud/creations",
        Some(json!({ "account": "openrouter", "on": true, "accord": accord })),
    )
    .await;
    assert_eq!(statut, 409);
    assert_eq!(refus["code"], json!("cloud-connecter-d-abord"));
    let (statut, _) = demander(
        &lance,
        "POST /api/cloud/creations",
        Some(json!({ "account": "inconnu", "on": true })),
    )
    .await;
    assert_eq!(statut, 404);
    // La clé de Runware : au coffre, jamais renvoyée ; celle d'OpenRouter est celle de sa connexion de chat.
    let (statut, _) = demander(
        &lance,
        "POST /api/cloud/key",
        Some(json!({ "account": "openrouter", "key": "x" })),
    )
    .await;
    assert_eq!(statut, 409);
    let (statut, garde) = demander(
        &lance,
        "POST /api/cloud/key",
        Some(json!({ "account": "runware", "key": "rw-test" })),
    )
    .await;
    assert_eq!(statut, 200);
    assert!(!garde.to_string().contains("rw-test"));
    assert_eq!(garde["accounts"][1]["connected"], json!(true));
    let coffre = lance
        .etat
        .distant
        .cle(moodix_create::distant::modele::Compte::Runware)
        .await
        .unwrap();
    assert_eq!(coffre, "rw-test");
    let _ = NomDeCle::Runware;
    // Activer exige un plafond choisi ; « aucun » se dit.
    let (statut, refus) = demander(
        &lance,
        "POST /api/cloud/creations",
        Some(json!({ "account": "runware", "on": true, "accord": { "adult": true, "understood": true } })),
    )
    .await;
    assert_eq!(statut, 400);
    assert_eq!(refus["error"], json!("Choisissez un plafond : 10, 25, 50 $, ou aucun."));
    let (statut, actives) = demander(
        &lance,
        "POST /api/cloud/creations",
        Some(json!({ "account": "runware", "on": true, "accord": { "adult": true, "understood": true, "cap": null } })),
    )
    .await;
    assert_eq!(statut, 200);
    let runware = &actives["accounts"][1];
    assert_eq!(runware["creations"], json!(true));
    assert_eq!(runware["cap"], Value::Null);
    assert_eq!(runware["accord"]["cap"], Value::Null);
    assert_eq!(runware["serves"], json!(["CRÉATIONS"]));
    let (statut, plafond) = demander(
        &lance,
        "POST /api/cloud/cap",
        Some(json!({ "account": "runware", "cap": 25 })),
    )
    .await;
    assert_eq!(statut, 200);
    assert_eq!(plafond["accounts"][1]["cap"], json!(25));
    assert_eq!(plafond["accounts"][1]["remaining"], json!(25));
    let (statut, _) = demander(&lance, "POST /api/cloud/cap", Some(json!({ "account": "runware" }))).await;
    assert_eq!(statut, 400);
    let (statut, _) = demander(
        &lance,
        "POST /api/cloud/cap",
        Some(json!({ "account": "runware", "cap": 7 })),
    )
    .await;
    assert_eq!(statut, 400);
    let (statut, donnees) = demander(
        &lance,
        "POST /api/cloud/data",
        Some(json!({ "account": "openrouter", "training": "allow", "visible": true })),
    )
    .await;
    assert_eq!(statut, 200);
    assert_eq!(
        donnees["accounts"][0]["data"],
        json!({ "training": "allow", "visible": true })
    );
    let (statut, via) = demander(
        &lance,
        "POST /api/cloud/via",
        Some(json!({ "model": "cloud:seedance-2-0-mini", "account": "runware" })),
    )
    .await;
    assert_eq!((statut, via), (200, json!({ "ok": true })));
    // Runware ne dit pas ses dépenses ; OpenRouter sans clé : pas connecté.
    let (statut, lu) = demander(&lance, "POST /api/cloud/spent", Some(json!({ "account": "runware" }))).await;
    assert_eq!((statut, lu), (200, json!({ "account": "runware", "reads": null })));
    let (statut, refus) = demander(
        &lance,
        "POST /api/cloud/spent",
        Some(json!({ "account": "openrouter" })),
    )
    .await;
    assert_eq!(statut, 409);
    assert_eq!(refus["error"], json!("Le compte OpenRouter n’est pas connecté."));
    let (statut, registre) = demander(&lance, "GET /api/cloud/spending", None).await;
    assert_eq!(statut, 200);
    assert_eq!(registre["entries"], json!([]));
    assert_eq!(registre["totals"]["accounts"], json!({}));
    let (statut, refus) = demander(&lance, "POST /api/cloud/lost/seen", Some(json!({ "id": "inconnue" }))).await;
    assert_eq!(statut, 404);
    assert_eq!(refus["error"], json!("Cette création n’est plus au registre."));
    let (statut, refus) = demander(&lance, "POST /api/cloud/lost/find", Some(json!({ "id": "inconnue" }))).await;
    assert_eq!(statut, 409);
    assert_eq!(refus["error"], json!("Cette création n’est plus à retrouver."));
    let (statut, vu) = demander(&lance, "POST /api/cloud/spending/seen", Some(json!({}))).await;
    assert_eq!(statut, 200);
    assert_eq!(vu["creating"], json!(true));
    // Retirer la clé coupe les créations du compte.
    let (statut, _) = demander(
        &lance,
        "POST /api/cloud/key",
        Some(json!({ "account": "runware", "key": "" })),
    )
    .await;
    assert_eq!(statut, 200);
    let (_, resume) = demander(&lance, "GET /api/cloud", None).await;
    assert_eq!(resume["creating"], json!(false));
    // Un modèle CLOUD qui n'en est pas un : refusé en mots (la table elle-même : le scénario `cloud` du juge).
    let (statut, refus) = demander(
        &lance,
        "POST /api/cloud/models",
        Some(json!({ "model": "x", "added": true })),
    )
    .await;
    assert_eq!(statut, 400);
    assert_eq!(refus["code"], "agent-modele-cloud-inconnu");
    arreter(lance).await;
}

#[tokio::test]
async fn les_reglages_des_comptes_et_le_registre_survivent_au_redemarrage() {
    let dossier = moodix_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    demander(
        &lance,
        "POST /api/cloud/key",
        Some(json!({ "account": "runware", "key": "rw-test" })),
    )
    .await;
    let accord: Value = serde_json::from_str(ACCORD).unwrap();
    demander(
        &lance,
        "POST /api/cloud/creations",
        Some(json!({ "account": "runware", "on": true, "accord": accord })),
    )
    .await;
    let ligne = json!({ "account": "runware", "model": "x", "estimate": 0.41, "state": "done", "cost": 0.41 });
    moodix_create::distant::registre::ajouter(&lance.etat.base, ligne.as_object().unwrap().clone())
        .await
        .unwrap();
    arreter(lance).await;
    let lance = lancer_sur(dossier.path()).await;
    let (_, resume) = demander(&lance, "GET /api/cloud", None).await;
    let runware = &resume["accounts"][1];
    // Le coffre en mémoire est neuf : le compte n'est plus connecté, mais son accord et son plafond restent.
    assert_eq!(runware["connected"], json!(false));
    assert_eq!(runware["cap"], json!(10));
    assert_eq!(runware["accord"]["cap"], json!(10));
    assert_eq!(resume["month"]["label"], json!("0,41 $"));
    assert_eq!(runware["spentLabel"]["month"], json!("0,41 $"));
    arreter(lance).await;
}
