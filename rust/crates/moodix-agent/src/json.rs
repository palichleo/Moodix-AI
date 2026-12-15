//! Le JSON du texte envoyé au modèle : celui de `moodix_core::json`, écrit comme `JSON.stringify` (nombres de
//! JavaScript, indices d'abord) et lu comme `JSON.parse`. Ici, les deux formes que ce crate lit le plus.

pub use moodix_core::json::{cles_dans_l_ordre, ecrire, nombre, nombre_js};
use serde_json::{Number, Value};

/// Un nombre de `serde_json` tel que JavaScript l'écrirait après l'avoir lu.
pub fn nombre_json(nombre: &Number) -> String {
    ecrire(&Value::Number(nombre.clone()))
}

/// `JSON.parse(texte)` : une valeur, ou rien quand JavaScript lèverait une erreur.
pub fn lire(texte: &str) -> Option<Value> {
    moodix_core::json::lire(texte.as_bytes()).ok()
}
