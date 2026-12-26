//! Le JSON du texte envoyé au modèle : celui d'`axolithe_core::json`, écrit comme `JSON.stringify` (nombres de
//! JavaScript, indices d'abord) et lu comme `JSON.parse`. Ici, les deux formes que ce crate lit le plus.

pub use axolithe_core::json::{cles_dans_l_ordre, ecrire, nombre, nombre_js};
use serde_json::{Map, Number, Value};

/// Un nombre de `serde_json` tel que JavaScript l'écrirait après l'avoir lu.
pub fn nombre_json(nombre: &Number) -> String {
    ecrire(&Value::Number(nombre.clone()))
}

/// `JSON.parse(texte)` : une valeur, ou rien quand JavaScript lèverait une erreur.
pub fn lire(texte: &str) -> Option<Value> {
    axolithe_core::json::lire(texte.as_bytes()).ok()
}

/// Les paramètres d'un appel que la conversation garde, en objet : ni Claude ni le gabarit de Muse Glimmer ne prennent autre
/// chose. Encodés deux fois par un autre modèle, ils sont relus ; ceux qui n'en sont pas un ont déjà reçu leur erreur :
/// l'appel reste, vide.
pub fn parametres(ecrits: &str) -> Value {
    let lus = match lire(ecrits) {
        Some(Value::String(encodes)) => lire(&encodes),
        lus => lus,
    };
    lus.filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Map::new()))
}
