//! Les passages dédiés, appelés un par un sur une grille de cas, pour les comparer à l'ancien code :
//!
//!   passages <cas.json> <sorties.json>
//!
//! `cas.json` : `[{ "f": "<fonction>", "a": [<arguments>] }]`, écrit par rust/outils/comparer-passages.mjs, qui fait
//! la même chose avec l'ancien code et compare. Chaque sortie est la valeur rendue, ou `{"error": "<phrase>"}`.

use std::process::ExitCode;

use std::path::PathBuf;
use std::sync::OnceLock;

use moodix_agent::passages::{studio, titre};
use serde_json::{Value, json};

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let [cas, sorties] = arguments.as_slice() else {
        eprintln!("passages <cas.json> <sorties.json>");
        return ExitCode::FAILURE;
    };
    let lu = match std::fs::read(cas) {
        Ok(lu) => lu,
        Err(erreur) => {
            eprintln!("{cas} : {erreur}");
            return ExitCode::FAILURE;
        }
    };
    let cas = match moodix_core::json::lire(&lu) {
        Ok(serde_json::Value::Array(cas)) => cas,
        Ok(_) | Err(_) => {
            eprintln!("cas.json : une liste attendue");
            return ExitCode::FAILURE;
        }
    };
    let rendus: Vec<serde_json::Value> = cas.iter().map(appeler).collect();
    match std::fs::write(sorties, serde_json::Value::Array(rendus).to_string()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(erreur) => {
            eprintln!("{sorties} : {erreur}");
            ExitCode::FAILURE
        }
    }
}

fn arg(cas: &Value, rang: usize) -> &Value {
    cas.get("a").and_then(|a| a.get(rang)).unwrap_or(&Value::Null)
}

fn vrai(valeur: &Value) -> bool {
    moodix_store::js::vrai(Some(valeur))
}

fn depot() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

/// Les verbes des outils (lib/tasks.json), lus comme l'ancien serveur les lisait.
fn taches() -> &'static serde_json::Map<String, Value> {
    static TACHES: OnceLock<serde_json::Map<String, Value>> = OnceLock::new();
    TACHES.get_or_init(|| {
        std::fs::read(depot().join("lib/tasks.json"))
            .ok()
            .and_then(|lu| serde_json::from_slice(&lu).ok())
            .unwrap_or_default()
    })
}

fn familles() -> &'static moodix_models::familles::Familles {
    static FAMILLES: OnceLock<moodix_models::familles::Familles> = OnceLock::new();
    FAMILLES.get_or_init(|| moodix_models::familles::lire(&depot().join("runner/families")).unwrap_or_default())
}

fn liste(valeur: &Value) -> &[Value] {
    valeur.as_array().map(Vec::as_slice).unwrap_or_default()
}

/// Une fonction de l'ancien code, par son nom, appelée avec les arguments du cas.
fn appeler(cas: &Value) -> Value {
    let a = |rang| arg(cas, rang);
    match cas.get("f").and_then(Value::as_str).unwrap_or_default() {
        "titleRequest" => titre::demande(a(0), vrai(&a(1)["vision"])).unwrap_or(Value::Null),
        "shortTitle" => json!(titre::titre_court(a(0))),
        "enrichMessages" => {
            let options = a(1);
            let demande = studio::Enrichir {
                prompt: a(0),
                verbe: &options["verb"],
                preferences: options["preferences"].as_str().unwrap_or_default(),
                famille: &options["family"],
                images: liste(&options["pictures"]),
            };
            studio::messages(&demande, taches(), &familles().manifestes)
        }
        "enrichedPrompt" => json!(studio::prompt_enrichi(a(0))),
        autre => json!({ "error": format!("fonction inconnue : {autre}") }),
    }
}
