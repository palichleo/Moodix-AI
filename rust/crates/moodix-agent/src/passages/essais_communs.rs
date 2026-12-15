//! Ce que les essais des passages lisent du dépôt : les verbes des outils (lib/tasks.json) et les familles livrées
//! (runner/families).

use std::path::PathBuf;
use std::sync::OnceLock;

use serde_json::{Map, Value};

pub fn depot() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

pub fn taches() -> &'static Map<String, Value> {
    static TACHES: OnceLock<Map<String, Value>> = OnceLock::new();
    TACHES.get_or_init(|| {
        let lu = std::fs::read(depot().join("lib/tasks.json")).unwrap();
        serde_json::from_slice(&lu).unwrap()
    })
}

pub fn familles() -> &'static moodix_models::familles::Familles {
    static FAMILLES: OnceLock<moodix_models::familles::Familles> = OnceLock::new();
    FAMILLES.get_or_init(|| moodix_models::familles::lire(&depot().join("runner/families")).unwrap())
}

pub fn manifestes() -> &'static Map<String, Value> {
    &familles().manifestes
}
