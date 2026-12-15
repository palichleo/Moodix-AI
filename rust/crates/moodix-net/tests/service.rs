//! Les demandes aux services distants, contre de petits serveurs locaux (tests/cloud-review-2.mjs, R2-5 ;
//! tests/cloud-review.mjs, M5 et M6) : une redirection vers un autre hôte n'est jamais suivie avec la demande, un
//! fichier trop gros est refusé, une réponse qui ne vient pas s'arrête au délai ou à l'arrêt.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "des essais : un échec fait tomber l'essai"
)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use moodix_core::Annulation;
use moodix_net::service::{Appel, ErreurService, Lecture, REDIRECTION_DEMANDE, Reponse, appeler};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// Ce que le serveur répond : statut, en-têtes, corps.
type Repondu = (u16, Vec<(String, String)>, Vec<u8>);

type Repondre = dyn Fn(&str) -> Option<Repondu> + Send + Sync;

/// Un serveur qui note le chemin et le corps de chaque demande ; `None` : aucune réponse.
async fn serveur(
    repondre: impl Fn(&str) -> Option<Repondu> + Send + Sync + 'static,
) -> (String, Arc<Mutex<Vec<(String, String)>>>) {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let vues = Arc::new(Mutex::new(Vec::new()));
    let repondre: Arc<Repondre> = Arc::new(repondre);
    let gardees = vues.clone();
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let (repondre, gardees) = (repondre.clone(), gardees.clone());
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut tampon = [0u8; 4096];
                let fin = loop {
                    let n = flux.read(&mut tampon).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    lu.extend_from_slice(&tampon[..n]);
                    if let Some(fin) = lu.windows(4).position(|morceau| morceau == b"\r\n\r\n") {
                        break fin;
                    }
                };
                let tete = String::from_utf8_lossy(&lu[..fin]).to_string();
                let chemin = tete.split(' ').nth(1).unwrap_or_default().to_owned();
                let longueur: usize = tete
                    .lines()
                    .find_map(|ligne| {
                        ligne
                            .to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|n| n.trim().parse().unwrap_or(0))
                    })
                    .unwrap_or(0);
                let mut corps = lu[fin + 4..].to_vec();
                while corps.len() < longueur {
                    let n = flux.read(&mut tampon).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    corps.extend_from_slice(&tampon[..n]);
                }
                gardees
                    .lock()
                    .unwrap()
                    .push((chemin.clone(), String::from_utf8_lossy(&corps).into_owned()));
                let Some((statut, entetes, octets)) = repondre(chemin.split('?').next().unwrap_or_default()) else {
                    tokio::time::sleep(Duration::from_secs(600)).await;
                    return;
                };
                let mut reponse = format!(
                    "HTTP/1.1 {statut} X\r\nContent-Length: {}\r\nConnection: close\r\n",
                    octets.len()
                );
                for (nom, valeur) in entetes {
                    reponse.push_str(&format!("{nom}: {valeur}\r\n"));
                }
                reponse.push_str("\r\n");
                let _ = flux.write_all(reponse.as_bytes()).await;
                let _ = flux.write_all(&octets).await;
            });
        }
    });
    (adresse, vues)
}

fn json_200(valeur: &Value) -> Option<Repondu> {
    Some((
        200,
        vec![("Content-Type".into(), "application/json".into())],
        valeur.to_string().into_bytes(),
    ))
}

#[tokio::test]
async fn une_redirection_vers_un_autre_hote_n_est_jamais_suivie_avec_la_demande() {
    let (ailleurs, vues_ailleurs) = serveur(|_| json_200(&json!({ "id": "ailleurs" }))).await;
    // (« localhost » : une autre origine que 127.0.0.1.)
    let ailleurs = ailleurs.replace("127.0.0.1", "localhost");
    let (service, _) = serveur(move |chemin| match chemin {
        "/moved" => json_200(&json!({ "ok": true })),
        "/here" => Some((308, vec![("Location".into(), "/moved".into())], Vec::new())),
        _ => Some((307, vec![("Location".into(), format!("{ailleurs}/x"))], Vec::new())),
    })
    .await;
    let corps = json!({ "prompt": "secret", "image": "data:image/png;base64,AAAA" });
    let refus = appeler(
        Appel::envoyer(format!("{service}/videos"), corps.clone()).cle("sk-or-test"),
        None,
    )
    .await
    .unwrap_err();
    assert_eq!(refus, ErreurService::Redirection(REDIRECTION_DEMANDE));
    assert!(refus.message().contains("n’est pas suivie"));
    // Un catalogue lu sans clé : pas davantage vers une adresse qui n'est ni publique ni en https.
    let refus = appeler(Appel::lire(format!("{service}/models")), None)
        .await
        .unwrap_err();
    assert_eq!(refus, ErreurService::Redirection(REDIRECTION_DEMANDE));
    assert!(vues_ailleurs.lock().unwrap().is_empty());
    // Chez le même service : suivie, avec la même demande.
    let suivie = appeler(Appel::envoyer(format!("{service}/here"), corps).cle("sk-or-test"), None)
        .await
        .unwrap();
    assert_eq!(suivie, Reponse::Json(json!({ "ok": true })));
}

#[tokio::test]
async fn un_fichier_ecrit_a_mesure_son_type_son_empreinte_et_ses_bornes() {
    let (service, _) = serveur(|chemin| match chemin {
        "/video.mp4" => Some((
            200,
            vec![("Content-Type".into(), "video/mp4; codecs=x".into())],
            b"film".to_vec(),
        )),
        "/ailleurs" => Some((
            302,
            vec![("Location".into(), "http://127.0.0.1:9/x".into())],
            Vec::new(),
        )),
        "/erreur" => Some((
            404,
            vec![("Content-Type".into(), "application/json".into())],
            br#"{"error":{"message":"Not found"}}"#.to_vec(),
        )),
        "/texte" => Some((
            500,
            vec![("Content-Type".into(), "text/plain".into())],
            "é".repeat(3000).into_bytes(),
        )),
        _ => None,
    })
    .await;
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("v.partie");
    let lu = appeler(
        Appel::lire(format!("{service}/video.mp4?index=0")).lecture(Lecture::Fichier(chemin.clone())),
        None,
    )
    .await
    .unwrap();
    let Reponse::Fichier {
        octets, mime, sha256, ..
    } = lu
    else {
        panic!("un fichier")
    };
    assert_eq!((octets, mime.as_str()), (4, "video/mp4"));
    assert_eq!(sha256.len(), 64);
    assert_eq!(std::fs::read(&chemin).unwrap(), b"film");
    // Un fichier redirigé vers une adresse qui n'est pas publique : refusé.
    let refus = appeler(
        Appel::lire(format!("{service}/ailleurs")).lecture(Lecture::Octets),
        None,
    )
    .await
    .unwrap_err();
    assert!(matches!(refus, ErreurService::Redirection(_)));
    // Une erreur du service : son code, son corps, l'adresse sans ses paramètres (jamais une clé).
    let refus = appeler(Appel::lire(format!("{service}/erreur?cle=secret")).cle("sk"), None)
        .await
        .unwrap_err();
    let ErreurService::Http { statut, corps, ou } = refus else {
        panic!("une erreur du service")
    };
    assert_eq!(statut, 404);
    assert_eq!(corps.unwrap()["error"]["message"], json!("Not found"));
    assert!(ou.ends_with("/erreur"));
    let ErreurService::Http { corps, .. } = appeler(Appel::lire(format!("{service}/texte")), None)
        .await
        .unwrap_err()
    else {
        panic!("une erreur du service")
    };
    assert_eq!(corps.unwrap().as_str().unwrap().chars().count(), 2000);
}

#[tokio::test]
async fn une_reponse_qui_ne_vient_pas_s_arrete_au_delai_ou_a_l_arret() {
    let (service, _) = serveur(|_| None).await;
    let debut = std::time::Instant::now();
    let refus = appeler(
        Appel::lire(format!("{service}/lent")).delai(Duration::from_millis(200)),
        None,
    )
    .await
    .unwrap_err();
    assert_eq!(refus, ErreurService::Delai);
    assert!(refus.a_pu_partir());
    assert!(debut.elapsed() < Duration::from_secs(5));
    let annulation = Annulation::new();
    let arret = annulation.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        arret.annuler();
    });
    let refus = appeler(Appel::lire(format!("{service}/lent")), Some(&annulation))
        .await
        .unwrap_err();
    assert_eq!(refus, ErreurService::Arrete);
    // Une connexion jamais établie : rien n'est parti.
    let ferme = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}", ferme.local_addr().unwrap());
    drop(ferme);
    let refus = appeler(Appel::envoyer(format!("{adresse}/videos"), json!({})), None)
        .await
        .unwrap_err();
    assert!(matches!(refus, ErreurService::JamaisParti(_)), "{refus:?}");
    assert!(!refus.a_pu_partir());
}
