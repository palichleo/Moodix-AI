//! Ce que les essais des passages lisent du dépôt : les familles livrées (runner/families).

use std::path::PathBuf;
use std::sync::OnceLock;

use serde_json::{Map, Value};

pub fn depot() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

pub fn familles() -> &'static axolithe_models::familles::Familles {
    static FAMILLES: OnceLock<axolithe_models::familles::Familles> = OnceLock::new();
    FAMILLES.get_or_init(|| axolithe_models::familles::lire(&depot().join("runner/families")).unwrap())
}

pub fn manifestes() -> &'static Map<String, Value> {
    &familles().manifestes
}
