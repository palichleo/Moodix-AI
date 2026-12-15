//! Rend, pour chaque cas de `rust/outils/comparer-creation.mjs`, le travail que le moteur reçoit de moodix-create :
//! une ligne par cas (le JSON écrit comme JavaScript l'écrit, ou « REFUS » et la phrase, « AUTRE », « RIEN »).
//!
//! `comparer_creation <cas.json> <dossier de travail>`

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "outil de comparaison : une erreur de son monde factice l'arrête"
)]

#[path = "../tests/commun/mod.rs"]
mod commun;

use std::process::ExitCode;
use std::time::Duration;

use moodix_create::demande::Contexte;
use moodix_create::execution::Acceptation;
use moodix_store::prises;
use serde_json::{Value, json};

#[tokio::main]
async fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().collect();
    let (Some(chemin), Some(dossier)) = (arguments.get(1), arguments.get(2)) else {
        eprintln!("comparer_creation <cas.json> <dossier de travail>");
        return ExitCode::FAILURE;
    };
    let lu: Value = serde_json::from_slice(&std::fs::read(chemin).unwrap()).unwrap();
    let dossier = std::path::PathBuf::from(dossier);
    let _ = std::fs::remove_dir_all(&dossier);
    let banc = commun::banc_dans(&dossier);
    let conversation = lu["conversation"].as_str().unwrap().to_string();
    for prise in lu["prises"].as_array().unwrap() {
        let id = prise["id"].as_str().unwrap();
        let (dossier_media, nom, _) = (
            lu["fichiers"][id][0].as_str().unwrap(),
            lu["fichiers"][id][1].as_str().unwrap(),
            (),
        );
        let chemin = dossier.join("sorties").join(dossier_media);
        std::fs::create_dir_all(&chemin).unwrap();
        std::fs::write(chemin.join(nom), commun::PNG).unwrap();
        let entree = prise.clone();
        let session = std::sync::Arc::default();
        banc.base
            .faire(move |c| prises::mettre(c, &session, &entree, true))
            .await
            .unwrap();
    }
    let mut sortie = String::new();
    for un in lu["cas"].as_array().unwrap() {
        let ligne = un_cas(&banc, &conversation, un).await;
        sortie.push_str(&ligne);
        sortie.push('\n');
    }
    print!("{sortie}");
    ExitCode::SUCCESS
}

async fn un_cas(banc: &commun::Banc, conversation: &str, un: &Value) -> String {
    let appel = json!({
        "id": "call_comparaison00000000001",
        "type": "function",
        "function": { "name": un["verbe"], "arguments": moodix_core::json::ecrire(&un["args"]) },
    });
    let avant = banc.moteur.recus().len();
    let contexte = Contexte {
        conversation: conversation.to_string(),
        tour: uuid::Uuid::new_v4().to_string(),
        a_la_main: un.get("chat") != Some(&Value::Bool(true)),
        ..Contexte::default()
    };
    let mut proposee = match banc.createur.proposer(&[appel], contexte).await {
        Ok(p) => p,
        Err(refus) => return format!("REFUS {}", refus.texte()),
    };
    if let Some(genre) = proposee.get("kind").and_then(Value::as_str) {
        return format!("AUTRE {genre}");
    }
    if proposee.get("missing").is_some() {
        return "AUTRE missing".into();
    }
    if let Some(edits) = un.get("edits") {
        proposee = match banc
            .createur
            .reviser(&json!({
                "requestId": proposee["requestId"],
                "approvalToken": proposee["approvalToken"],
                "edits": edits,
            }))
            .await
        {
            Ok(p) => p,
            Err(refus) => return format!("REFUS {}", refus.texte()),
        };
    }
    let acceptation = Acceptation {
        id: proposee["requestId"].as_str().unwrap_or_default().to_string(),
        permission: Some("once".into()),
        jeton: proposee["approvalToken"].as_str().map(str::to_string),
        studio: true,
        onglet: String::new(),
        bobine: None,
    };
    if let Err(refus) = banc.createur.accepter(acceptation).await {
        return format!("REFUS {}", refus.texte());
    }
    for _ in 0..1000 {
        if let Some(etat) = banc.createur.etat_dit(false)
            && matches!(etat["state"].as_str(), Some("done" | "error" | "cancelled"))
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let recus = banc.moteur.recus();
    if recus.len() == avant {
        let erreur = banc
            .createur
            .etat_dit(false)
            .and_then(|e| e.get("error").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_default();
        return format!("RIEN {erreur}");
    }
    let fiche = banc
        .createur
        .etat_dit(false)
        .and_then(|e| e.get("record").cloned())
        .unwrap_or(Value::Null);
    moodix_core::json::ecrire(&json!({ "travail": recus.last().unwrap(), "proposition": proposee, "fiche": fiche }))
}
