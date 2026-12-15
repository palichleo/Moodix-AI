//! Les routes des médias, le serveur lancé pour de vrai : les sons apportés de l'ordinateur pour les bobines
//! (tests/montage-sounds.mjs, ce qui passe par le serveur). La conversion demande FFmpeg : sans lui, l'essai le dit
//! et vérifie seulement les refus.

#![cfg(test)]

use std::path::Path;
use std::time::Duration;

use moodix_core::chemins::Dossiers;
use moodix_server::{Lance, Options, lancer};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

struct Reponse {
    statut: u16,
    entetes: Vec<(String, String)>,
    corps: Vec<u8>,
}

impl Reponse {
    fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes
            .iter()
            .find(|(cle, _)| cle.eq_ignore_ascii_case(nom))
            .map(|(_, valeur)| valeur.as_str())
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.corps).unwrap()
    }
}

async fn demander(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &[u8]) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\n",
        corps.len(),
        lance.adresse.port(),
        lance.etat.jeton
    );
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    texte.push_str("\r\n");
    flux.write_all(texte.as_bytes()).await.unwrap();
    flux.write_all(corps).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(Duration::from_secs(30), flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|morceau| morceau == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8(octets[..fin].to_vec()).unwrap();
    let mut lignes = tete.lines();
    let statut = lignes.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let entetes = lignes
        .filter_map(|ligne| ligne.split_once(':'))
        .map(|(nom, valeur)| (nom.trim().to_string(), valeur.trim().to_string()))
        .collect();
    Reponse {
        statut,
        entetes,
        corps: octets[fin + 4..].to_vec(),
    }
}

/// Un WAV PCM 16 bits mono à 8 kHz : une seconde de la note la.
fn wav() -> Vec<u8> {
    let donnees: Vec<u8> = (0..8000)
        .flat_map(|rang| {
            let valeur = (0.5 * (2.0 * std::f64::consts::PI * 440.0 * f64::from(rang) / 8000.0).sin() * 32767.0) as i16;
            valeur.to_le_bytes()
        })
        .collect();
    let mut octets = b"RIFF".to_vec();
    octets.extend_from_slice(&(36 + donnees.len() as u32).to_le_bytes());
    octets.extend_from_slice(b"WAVEfmt ");
    octets.extend_from_slice(&16u32.to_le_bytes());
    octets.extend_from_slice(&1u16.to_le_bytes());
    octets.extend_from_slice(&1u16.to_le_bytes());
    octets.extend_from_slice(&8000u32.to_le_bytes());
    octets.extend_from_slice(&16000u32.to_le_bytes());
    octets.extend_from_slice(&2u16.to_le_bytes());
    octets.extend_from_slice(&16u16.to_le_bytes());
    octets.extend_from_slice(b"data");
    octets.extend_from_slice(&(donnees.len() as u32).to_le_bytes());
    octets.extend(donnees);
    octets
}

async fn lancer_dans(donnees: &Path) -> Lance {
    let page = donnees.join("page");
    std::fs::create_dir_all(&page).unwrap();
    std::fs::write(page.join("index.html"), "<!doctype html><title>Moodix</title>").unwrap();
    let dossiers = Dossiers::depuis(donnees.join("données"), None, page);
    lancer(Options { port: 0, dossiers }).await.unwrap()
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(Duration::from_secs(10), lance.fini)
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn un_son_apporte_est_garde_liste_servi_avec_son_onde() {
    let dossier = tempfile::tempdir().unwrap();
    let lance = lancer_dans(dossier.path()).await;
    let vide = demander(&lance, "GET /api/montage-sounds/inbox", &[], b"").await;
    assert_eq!((vide.statut, vide.json()), (200, serde_json::json!({ "sounds": [] })));
    // Les refus, avant toute conversion.
    let importer = |nom: &'static str, projet: &'static str, corps: Vec<u8>| {
        let lance = &lance;
        async move {
            demander(
                lance,
                "POST /api/montages/import-sound",
                &[
                    ("X-Sound-Name", nom),
                    ("X-Sound-Project", projet),
                    ("Content-Type", "application/octet-stream"),
                ],
                &corps,
            )
            .await
        }
    };
    let format = importer("notes.txt", "inbox", wav()).await;
    assert_eq!(
        (format.statut, format.json()["code"].as_str()),
        (415, Some("son-format"))
    );
    let inconnu = importer("la.wav", "129dd11b-90e5-48d3-9407-990310f8b175", wav()).await;
    assert_eq!(
        (inconnu.statut, inconnu.json()["error"].as_str()),
        (404, Some("Projet introuvable."))
    );
    let vide = importer("la.wav", "inbox", Vec::new()).await;
    assert_eq!(
        (vide.statut, vide.json()["error"].as_str()),
        (400, Some("Ce fichier est vide."))
    );
    let invalide = demander(&lance, "GET /api/montage-sounds/..", &[], b"").await;
    assert!(invalide.statut == 400 || invalide.statut == 404);

    if moodix_media::ffmpeg::Ffmpeg::trouver(&dossier.path().join("nulle-part"))
        .await
        .is_none()
    {
        eprintln!("pas de FFmpeg sur cette machine : la conversion n'est pas essayée");
        arreter(lance).await;
        return;
    }
    let fait = importer("pluie%20d%E2%80%99%C3%A9t%C3%A9.wav", "inbox", wav()).await;
    assert_eq!(fait.statut, 201, "{}", String::from_utf8_lossy(&fait.corps));
    let son = fait.json();
    assert_eq!(son["name"], "pluie d’été.wav");
    assert_eq!(son["seconds"], 1.0);
    let fichier = son["file"].as_str().unwrap().to_owned();
    assert!(fichier.ends_with(".wav"));
    let liste = demander(&lance, "GET /api/montage-sounds/inbox", &[], b"").await.json();
    assert_eq!(liste["sounds"][0], son);
    // Son fichier, en entier puis en partie.
    let original = son["originalUrl"].as_str().unwrap();
    let entier = demander(&lance, &format!("GET {original}"), &[], b"").await;
    assert_eq!((entier.statut, entier.entete("content-type")), (200, Some("audio/wav")));
    assert_eq!(&entier.corps[..4], b"RIFF");
    let partie = demander(&lance, &format!("GET {original}"), &[("Range", "bytes=0-9")], b"").await;
    assert_eq!((partie.statut, partie.corps.len()), (206, 10));
    // Son onde, gardée par le navigateur.
    let onde = demander(&lance, &format!("GET {}", son["filmUrl"].as_str().unwrap()), &[], b"").await;
    assert_eq!(onde.statut, 200);
    assert_eq!(
        onde.entete("cache-control"),
        Some("private, max-age=31536000, immutable")
    );
    let lue = onde.json();
    assert_eq!(
        (lue["rate"].as_u64(), lue["frames"].as_u64(), lue["sound"].as_bool()),
        (Some(12), Some(0), Some(true))
    );
    assert_eq!(lue["levels"].as_array().unwrap().len(), 12);
    // Une clé fausse : refusé.
    let refus = demander(
        &lance,
        &format!("GET /media/montage-waves/inbox/{fichier}?key={}", "0".repeat(64)),
        &[],
        b"",
    )
    .await;
    assert_eq!(refus.statut, 401);
    // Rien laissé là où les envois attendent.
    let attente = lance.etat.dossiers.donnees.join("tmp").join("sons");
    assert_eq!(std::fs::read_dir(&attente).unwrap().count(), 0);
    arreter(lance).await;
}
