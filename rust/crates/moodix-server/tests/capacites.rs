//! La table des modèles et les choix de l'utilisateur par HTTP (lib/model-routes.mjs) : la table de la page, un
//! défaut posé puis rendu à Moodix, « Quand il le choisit » réécrit puis rétabli, les refus dans les mots d'avant.

#![cfg(test)]

use std::path::{Path, PathBuf};
use std::time::Duration;

use moodix_core::chemins::Dossiers;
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
    tokio::time::timeout(Duration::from_secs(10), lance.fini)
        .await
        .unwrap()
        .unwrap();
}

const KREA: &str = "fefb88eb-8311-4409-b636-6efbb42e952c";
const MOSS: &str = "3d6f1a8c-2b7e-4f59-9c41-8e0a5d2b7c36";

#[tokio::test]
async fn la_table_les_defauts_et_les_mots() {
    let dossier = moodix_essais::dossier().unwrap();
    let (donnees, modeles) = (dossier.path().join("data"), dossier.path().join("models"));
    let lance = lancer_sur(&donnees, &modeles).await;
    let (statut, table) = demander(&lance, "GET /api/capabilities", None).await;
    assert_eq!(statut, 200, "{table}");
    assert_eq!(table["usages"].as_array().unwrap().len(), 12);
    assert_eq!(table["cloud"], json!({"on": false, "reading": false}));
    let image = &table["usages"][0];
    assert_eq!(
        (image["id"].clone(), image["verb"].clone(), image["hand"].clone()),
        (json!("image"), json!("create_image"), json!(false))
    );
    // Rien de choisi : le défaut est celui de Moodix (Krea 2 avant MOSS Image), jamais « choisi par vous ».
    assert_eq!(image["default"], json!({"id": KREA, "explicit": false}));
    assert!(
        table["models"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["id"] == MOSS && m["words"].is_null())
    );

    let (statut, refus) = demander(
        &lance,
        "POST /api/capabilities/default",
        Some(json!({"usage": "image", "model": "inconnu"})),
    )
    .await;
    assert_eq!((statut, refus["error"].clone()), (404, json!("Modèle inconnu.")));
    let (statut, refus) = demander(
        &lance,
        "POST /api/capabilities/default",
        Some(json!({"usage": "video", "model": MOSS})),
    )
    .await;
    assert_eq!(
        (statut, refus["error"].clone()),
        (400, json!("MOSS Image ne fait pas cela."))
    );
    let (statut, refus) = demander(
        &lance,
        "POST /api/capabilities/default",
        Some(json!({"usage": "rien", "model": null})),
    )
    .await;
    assert_eq!((statut, refus["error"].clone()), (400, json!("Usage inconnu.")));

    let (statut, table) = demander(
        &lance,
        "POST /api/capabilities/default",
        Some(json!({"usage": "image", "model": MOSS})),
    )
    .await;
    assert_eq!(statut, 200);
    assert_eq!(table["usages"][0]["default"], json!({"id": MOSS, "explicit": true}));
    // Le modèle que Moodix prendrait de lui-même, remis par défaut : le choix est retiré.
    let (_, table) = demander(
        &lance,
        "POST /api/capabilities/default",
        Some(json!({"usage": "image", "model": KREA})),
    )
    .await;
    assert_eq!(table["usages"][0]["default"], json!({"id": KREA, "explicit": false}));

    let (statut, mots) = demander(
        &lance,
        "POST /api/capabilities/words",
        Some(json!({"model": KREA, "text": "  Pour les portraits.  "})),
    )
    .await;
    assert_eq!(statut, 200, "{mots}");
    assert_eq!(mots["words"], "Pour les portraits.");
    assert_eq!(mots["changed"], true);
    assert_ne!(mots["original"], mots["words"]);
    let (_, table) = demander(&lance, "GET /api/capabilities", None).await;
    let krea = table["models"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == KREA)
        .unwrap();
    assert_eq!(
        (krea["words"].clone(), krea["description"].clone()),
        (json!("Pour les portraits."), json!("Pour les portraits."))
    );
    let (_, mots) = demander(
        &lance,
        "POST /api/capabilities/words",
        Some(json!({"model": KREA, "text": null})),
    )
    .await;
    assert_eq!(
        (mots["changed"].clone(), mots["words"].clone() == mots["original"]),
        (json!(false), true)
    );
    let (statut, refus) = demander(
        &lance,
        "POST /api/capabilities/words",
        Some(json!({"model": KREA, "text": "x".repeat(2001)})),
    )
    .await;
    assert_eq!(
        (statut, refus["error"].clone()),
        (400, json!("Le texte tient en 2000 caractères."))
    );
    arreter(lance).await;
}
