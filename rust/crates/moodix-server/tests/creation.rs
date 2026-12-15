//! Les routes de la création que la page appelle en dehors d'une création (la maquette du Studio, les réglages, les
//! modèles cloud), par HTTP, sur un dossier de données vide : rien ne se lance sur la carte. Les créations elles-mêmes :
//! `moodix-create/tests/creation.rs`, la grille de `rust/outils/comparer-creation.mjs` et le scénario `creation` du juge.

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

/// Une demande écrite à la main : sa ligne, ses en-têtes en plus, son corps.
async fn brute(lance: &Lance, ligne: &str, entetes: &str, corps: &[u8]) -> (u16, Vec<u8>, String) {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let tete = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\n{entetes}\r\n",
        lance.adresse.port(),
        lance.etat.jeton,
    );
    flux.write_all(tete.as_bytes()).await.unwrap();
    flux.write_all(corps).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(Duration::from_secs(30), flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8_lossy(&octets[..fin]).into_owned();
    let statut = tete.split(' ').nth(1).unwrap().parse().unwrap();
    (statut, octets[fin + 4..].to_vec(), tete)
}

async fn demander(lance: &Lance, ligne: &str, corps: Option<Value>) -> (u16, Value) {
    let corps = corps.map(|corps| corps.to_string()).unwrap_or_default();
    let entetes = format!("Content-Type: application/json\r\nContent-Length: {}\r\n", corps.len());
    let (statut, octets, _) = brute(lance, ligne, &entetes, corps.as_bytes()).await;
    (statut, serde_json::from_slice(&octets).unwrap_or(Value::Null))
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

#[tokio::test]
async fn la_maquette_dit_ce_qui_lui_manque_et_refuse_en_mots() {
    let dossier = tempfile::tempdir().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let modeles = dossier.path().join("models");

    let (statut, manques) = demander(&lance, "GET /api/studio/maquette", None).await;
    assert_eq!(statut, 200);
    let lora = manques["lora"].as_str().unwrap();
    assert!(
        lora.starts_with("Il manque le LoRA « Layout to Render » de LTX 2.5"),
        "{lora}"
    );
    assert!(lora.contains(&modeles.join("loras").display().to_string()), "{lora}");
    let profondeur = manques["depth"].as_str().unwrap();
    assert_eq!(
        profondeur,
        format!(
            "Il manque le modèle de profondeur Depth Anything V2 Small : posez son dossier dans {}.",
            modeles.join("3d").display()
        )
    );

    // Une scène sans le modèle de profondeur : dit avant tout le reste (409), comme le cube.
    let (statut, refus) = demander(
        &lance,
        "POST /api/studio/scene",
        Some(json!({ "source": { "output": "x" }, "width": 768, "height": 512 })),
    )
    .await;
    assert_eq!((statut, refus["error"].as_str()), (409, Some(profondeur)));

    // Ses trois fichiers posés : il ne manque plus que le LoRA.
    let profondeurs = modeles.join("3d").join("depth-anything-v2-small");
    std::fs::create_dir_all(&profondeurs).unwrap();
    for nom in ["config.json", "preprocessor_config.json", "model.safetensors"] {
        std::fs::write(profondeurs.join(nom), b"{}").unwrap();
    }
    let (_, manques) = demander(&lance, "GET /api/studio/maquette", None).await;
    assert_eq!(manques["depth"], json!(""));
    assert!(!manques["lora"].as_str().unwrap().is_empty());

    for (corps, attendu) in [
        (
            json!({ "source": { "output": "x" }, "width": 100, "height": 512 }),
            "Taille de maquette invalide.",
        ),
        (
            json!({ "source": {}, "width": 768, "height": 512 }),
            "Image de début invalide.",
        ),
    ] {
        let (statut, refus) = demander(&lance, "POST /api/studio/scene", Some(corps)).await;
        assert_eq!((statut, refus["error"].as_str()), (400, Some(attendu)));
    }

    // Les profondeurs d'une scène jamais faite, une clé qui n'en est pas une.
    let cle = "a".repeat(64);
    for ligne in [
        format!("GET /api/studio/scene/{cle}"),
        "GET /api/studio/scene/abc".to_string(),
    ] {
        let (statut, refus) = demander(&lance, &ligne, None).await;
        assert_eq!((statut, refus["error"].as_str()), (404, Some("Maquette introuvable.")));
    }
    // Faite : lue telle quelle.
    let scene = dossier.path().join("generation-cache").join("scenes").join(&cle);
    std::fs::create_dir_all(&scene).unwrap();
    std::fs::write(scene.join("scene.f32"), [1u8, 2, 3, 4]).unwrap();
    let (statut, octets, tete) = brute(&lance, &format!("GET /api/studio/scene/{cle}"), "", b"").await;
    assert_eq!((statut, octets), (200, vec![1, 2, 3, 4]));
    assert!(
        tete.to_ascii_lowercase()
            .contains("content-type: application/octet-stream"),
        "{tete}"
    );

    // Un guide pour une proposition qui n'existe pas, un guide trop lourd.
    let (statut, refus) = demander(&lance, "POST /api/studio/guide", Some(json!({}))).await;
    assert_eq!(
        (statut, refus["error"].as_str()),
        (409, Some("Cet appel a expiré. Relancez la demande."))
    );
    let (statut, octets, _) = brute(
        &lance,
        "POST /api/studio/guide",
        "X-Request-Id: r\r\nContent-Length: 2000000000\r\n",
        b"",
    )
    .await;
    let refus: Value = serde_json::from_slice(&octets).unwrap();
    assert_eq!((statut, refus["error"].as_str()), (413, Some("Maquette trop lourde.")));
    arreter(lance).await;
}
