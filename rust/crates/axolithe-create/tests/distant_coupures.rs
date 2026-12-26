//! Le programme coupé net à chaque étape d'une création cloud envoyée (la ligne écrite, l'envoi fait, le travail noté,
//! le fichier reçu, la prise rangée), puis relancé : rien ne repart de lui-même, la dépense reste comptée, et ce qui
//! a un travail chez le service est dit perdu de vue, à retrouver d'une seule lecture (jamais un nouvel envoi).
//!
//! Ce programme d'essais se relance lui-même (`enfant_coupe`) avec `AXOLITHE_ESSAI_COUPURE` : l'enfant envoie une vidéo
//! au faux OpenRouter du parent et s'arrête net (`abort`) à l'étape dite ; le parent rouvre le même dossier.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "des essais : un échec fait tomber l'essai"
)]

mod commun_cloud;
mod faux_cloud;

use std::sync::Arc;
use std::time::Duration;

use axolithe_create::distant::modele::Compte;
use axolithe_create::distant::{Adresses, Etape};
use commun_cloud::{accord, monde_avec};
use serde_json::json;

const COUPURE: &str = "AXOLITHE_ESSAI_COUPURE";
const DOSSIER: &str = "AXOLITHE_ESSAI_DOSSIER";
const FAUX: &str = "AXOLITHE_ESSAI_FAUX";

fn adresses(base: &str) -> Adresses {
    Adresses {
        openrouter: Some(base.to_owned()),
        ..Adresses::default()
    }
}

/// L'enfant : sans `AXOLITHE_ESSAI_COUPURE`, rien (l'essai passe).
#[tokio::test]
async fn enfant_coupe() {
    let (Ok(coupure), Ok(dossier), Ok(base)) = (std::env::var(COUPURE), std::env::var(DOSSIER), std::env::var(FAUX))
    else {
        return;
    };
    let monde = monde_avec(std::path::Path::new(&dossier), adresses(&base), |options| {
        options.coupure = Some(Arc::new(move |etape: Etape| {
            if format!("{etape:?}") == coupure {
                std::process::abort();
            }
        }));
    });
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    std::fs::write(
        std::path::Path::new(&dossier).join("appel.txt"),
        proposition["call"]["id"].as_str().unwrap(),
    )
    .unwrap();
    monde.generer(&proposition).await.unwrap();
    monde.fini().await;
    // Jamais ici : l'étape a coupé le programme.
    std::process::exit(3);
}

/// Lance l'enfant coupé à `etape` sur `dossier` ; rend quand il est mort.
fn couper(etape: Etape, dossier: &std::path::Path, base: &str) {
    let sortie = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["enfant_coupe", "--exact", "--nocapture", "--test-threads=1"])
        .env(COUPURE, format!("{etape:?}"))
        .env(DOSSIER, dossier)
        .env(FAUX, base)
        .output()
        .unwrap();
    assert!(
        !sortie.status.success() && sortie.status.code() != Some(3),
        "l'enfant devait être coupé à {etape:?} : {:?}\n{}",
        sortie.status,
        String::from_utf8_lossy(&sortie.stderr)
    );
}

async fn apres_coupure(etape: Etape) {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let base = faux.base.clone();
    let chemin = dossier.path().to_owned();
    tokio::task::spawn_blocking(move || couper(etape, &chemin, &base))
        .await
        .unwrap();
    let appel = std::fs::read_to_string(dossier.path().join("appel.txt")).unwrap();
    let envois_avant = faux.envois("/api/v1/videos");
    // Relancé : le même dossier, le coffre de nouveau avec sa clé.
    let monde = monde_avec(dossier.path(), adresses(&faux.base), |_| {});
    monde.cle_openrouter();
    assert!(
        !monde.sorties.join(".cloud").exists(),
        "les téléchargements d'avant sont retirés"
    );
    let lignes = monde.lignes().await;
    assert_eq!(lignes.len(), 1, "{etape:?} : une seule ligne");
    let ligne = &lignes[0];
    assert_eq!(ligne["state"], json!("sent"), "{etape:?} : {ligne}");
    // La dépense reste comptée : au prix accordé, puis à son coût réel dès que son fichier est écrit.
    let resume = monde.resume().await;
    let comptee = if etape == Etape::PriseRangee { 0.37 } else { 0.378 };
    assert!(
        (resume["month"]["usd"].as_f64().unwrap() - comptee).abs() < 1e-9,
        "{etape:?}"
    );
    // Rien ne repart de lui-même.
    tokio::time::sleep(Duration::from_millis(150)).await;
    monde.resume().await;
    assert_eq!(
        faux.envois("/api/v1/videos"),
        envois_avant,
        "{etape:?} : aucun nouvel envoi"
    );
    match etape {
        Etape::LigneEcrite | Etape::Envoyee => {
            assert_eq!(envois_avant, usize::from(etape == Etape::Envoyee));
            assert!(ligne.get("job").is_none());
            // Comptée sans rien à relire chez le service : dite quand même, et « Retrouver » dit où regarder.
            let perdue = &resume["lost"][0];
            assert_eq!(
                perdue["said"],
                json!("Une vidéo demandée en ligne était en cours quand Axolithe s’est arrêté : elle a pu être payée.")
            );
            let dite = monde.distant.retrouver(perdue["id"].as_str().unwrap()).await.unwrap();
            assert_eq!(dite["state"], json!("missing"), "{dite}");
            assert_eq!(monde.lignes().await[0]["state"], json!("sent"), "toujours comptée");
        }
        Etape::TravailNote | Etape::Recue | Etape::PriseRangee => {
            assert_eq!(envois_avant, 1);
            assert_eq!(ligne["job"], json!("gen-vid-1"));
            let perdue = &resume["lost"][0];
            assert_eq!(
                perdue["said"],
                json!("Une vidéo demandée en ligne était en cours quand Axolithe s’est arrêté : elle a pu être payée.")
            );
            assert_eq!(perdue["accountName"], json!("OpenRouter"));
            assert_eq!(perdue["model"], json!("Seedance 2.0 Mini"));
            let prix = if etape == Etape::PriseRangee {
                "0,37 $"
            } else {
                "0,38 $"
            };
            assert_eq!(perdue["price"], json!(prix));
            assert_eq!(resume["lostCalls"][&appel], perdue["said"]);
            let id = perdue["id"].as_str().unwrap().to_owned();
            // Retrouvée d'une seule lecture : la même ligne au coût réel, une prise, jamais un nouvel envoi.
            faux.finir("gen-vid-1");
            let trouvee = monde.distant.retrouver(&id).await.unwrap();
            assert_eq!(trouvee["state"], json!("done"), "{etape:?} : {trouvee}");
            let prise = trouvee["take"].as_u64().unwrap();
            let said = trouvee["said"].as_str().unwrap();
            if etape == Etape::PriseRangee {
                assert_eq!(said, "Retrouvée, dans les Archives.");
            } else {
                assert_eq!(said, format!("Retrouvée : prise {prise}, dans les Archives."));
            }
            assert_eq!(faux.envois("/api/v1/videos"), 1);
            let lignes = monde.lignes().await;
            assert_eq!(lignes.len(), 1);
            assert_eq!(lignes[0]["state"], json!("done"));
            assert_eq!(lignes[0]["cost"], json!(0.37));
            assert_eq!(lignes[0]["take"], json!(prise));
            let videos = std::fs::read_dir(monde.sorties.join("video")).unwrap().count();
            assert_eq!(videos, 1, "{etape:?} : une seule prise rangée");
            let resume = monde.resume().await;
            assert!(resume.get("lost").is_none());
            assert!(resume.get("lostCalls").is_none());
            assert!((resume["month"]["usd"].as_f64().unwrap() - 0.37).abs() < 1e-9);
            // Une seconde fois : plus rien à retrouver.
            assert_eq!(monde.distant.retrouver(&id).await.unwrap_err().statut, 409);
        }
    }
}

#[tokio::test]
async fn coupe_la_ligne_ecrite() {
    apres_coupure(Etape::LigneEcrite).await;
}

#[tokio::test]
async fn coupe_l_envoi_fait() {
    apres_coupure(Etape::Envoyee).await;
}

#[tokio::test]
async fn coupe_le_travail_note() {
    apres_coupure(Etape::TravailNote).await;
}

#[tokio::test]
async fn coupe_le_fichier_recu() {
    apres_coupure(Etape::Recue).await;
}

#[tokio::test]
async fn coupe_la_prise_rangee() {
    apres_coupure(Etape::PriseRangee).await;
}
