//! Les routes de l'installation (étape 9) par le vrai serveur : un programme de travail ne se met pas à jour, la
//! session gardée par une mise à jour se relit avec les adresses de ses images, puis s'efface.

#![cfg(test)]

use std::path::Path;
use std::time::Duration;

use moodix_core::chemins::Dossiers;
use moodix_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

struct Reponse {
    statut: u16,
    corps: String,
}

impl Reponse {
    fn json(&self) -> Value {
        serde_json::from_str(&self.corps).unwrap_or_else(|_| panic!("JSON attendu : {}", self.corps))
    }
}

/// Une demande HTTP/1.1 écrite à la main, sa réponse lue jusqu'à la fermeture.
async fn demander(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &str) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\n",
        corps.len()
    );
    if !entetes.iter().any(|(nom, _)| nom.eq_ignore_ascii_case("host")) {
        texte.push_str(&format!("Host: 127.0.0.1:{}\r\n", lance.adresse.port()));
    }
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    texte.push_str("\r\n");
    texte.push_str(corps);
    flux.write_all(texte.as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let texte = String::from_utf8(octets).unwrap();
    let (tete, corps) = texte.split_once("\r\n\r\n").unwrap();
    let statut = tete.lines().next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    Reponse {
        statut,
        corps: corps.to_string(),
    }
}

fn page(dossier: &Path) {
    std::fs::create_dir_all(dossier.join("fonts")).unwrap();
    std::fs::write(dossier.join("index.html"), "<!doctype html><title>Moodix</title>").unwrap();
    std::fs::write(dossier.join("app.js"), "console.log('été');").unwrap();
    std::fs::write(dossier.join("fonts").join("OFL-Jost.txt"), "licence").unwrap();
}

async fn lancer_sur(donnees: &Path, page_dossier: &Path) -> Lance {
    let dossiers = Dossiers::depuis(donnees.to_path_buf(), None, page_dossier.to_path_buf());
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

fn cle(lance: &Lance) -> String {
    format!("Bearer {}", lance.etat.jeton)
}

#[tokio::test]
async fn un_programme_de_travail_ne_se_met_pas_a_jour() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let cle = cle(&lance);
    let entetes = [("Authorization", cle.as_str()), ("Content-Type", "application/json")];
    let offre = demander(&lance, "GET /api/updates?refresh=1", &entetes, "").await;
    assert_eq!((offre.statut, offre.json()), (200, json!({ "available": false })));
    let etat = demander(&lance, "GET /api/updates/install", &entetes, "").await;
    assert_eq!(etat.json(), json!({ "state": "idle", "error": "" }));
    let installer = demander(&lance, "POST /api/updates/install", &entetes, r#"{"session":{}}"#).await;
    assert_eq!(installer.statut, 409);
    assert_eq!(installer.json()["code"], "mise-a-jour-non-installe");
    let session = r#"{"session":{"conversationId":null,"prompt":"","title":"","images":[],"messages":[]}}"#;
    let relance = demander(&lance, "POST /api/updates/restart", &entetes, session).await;
    assert_eq!(relance.json()["code"], "mise-a-jour-non-installe");
    let annulee = demander(&lance, "POST /api/updates/cancel", &entetes, "{}").await;
    assert_eq!((annulee.statut, annulee.json()), (200, json!({ "cancelled": false })));
    let bref = demander(&lance, "GET /api/bootstrap?brief=1", &[], "").await;
    assert_eq!(bref.json()["updating"], json!(false));
    assert_eq!(bref.json()["updateNonce"], json!(""));
    arreter(lance).await;
}

#[tokio::test]
async fn la_session_gardee_se_relit_puis_s_efface() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let id = "123e4567-e89b-42d3-a456-426614174000";
    let fichier = format!("original-{}.png", "a".repeat(64));
    let session = json!({
        "conversationId": id, "prompt": "suite", "title": "Titre", "images": [{ "name": "a.png", "file": fichier }],
        "messages": [{ "role": "user", "content": [{ "type": "text", "text": "x" }, { "type": "image_url", "file": fichier }] }],
        "gallery": [{ "id": "prise" }], "restarted": true
    });
    std::fs::write(donnees.path().join("update-session.json"), session.to_string()).unwrap();
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let cle = cle(&lance);
    let entetes = [("Authorization", cle.as_str()), ("Content-Type", "application/json")];
    let lue = demander(&lance, "GET /api/updates/session", &entetes, "").await.json();
    assert_eq!(lue["prompt"], "suite");
    assert_eq!(lue["restarted"], true);
    assert_eq!(lue["gallery"], json!([{ "id": "prise" }]));
    let vue = lue["images"][0]["view"].as_str().unwrap();
    assert!(
        vue.starts_with(&format!("/media/attachments/{id}/{fichier}?key=")),
        "{vue}"
    );
    assert!(lue["messages"][0]["content"][1]["view"].is_string());
    // Ce qui a été écrit pendant que Moodix redémarrait la remplace ; les autres brouillons ont leurs images.
    let derniere = json!({ "session": {
        "conversationId": id, "prompt": "suite et fin", "title": "Titre", "images": [], "messages": [],
        "brouillons": [{ "conversationId": id, "projectId": "inbox", "prompt": "ailleurs", "images": [{ "name": "a.png", "file": fichier }] }],
        "page": { "vue": "studio" }
    } });
    let gardee = demander(&lance, "POST /api/updates/session", &entetes, &derniere.to_string()).await;
    assert_eq!(gardee.json(), json!({ "kept": true }));
    let relue = demander(&lance, "GET /api/updates/session", &entetes, "").await.json();
    assert_eq!(
        (&relue["prompt"], &relue["page"]["vue"]),
        (&json!("suite et fin"), &json!("studio"))
    );
    let vue = relue["brouillons"][0]["images"][0]["view"].as_str().unwrap();
    assert!(
        vue.starts_with(&format!("/media/attachments/{id}/{fichier}?key=")),
        "{vue}"
    );
    let efface = demander(&lance, "POST /api/updates/session/clear", &entetes, "{}").await;
    assert_eq!(efface.json(), json!({ "cleared": true }));
    let apres = demander(&lance, "GET /api/updates/session", &entetes, "").await;
    assert_eq!(apres.corps, "null");
    arreter(lance).await;
}
