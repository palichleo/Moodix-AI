//! La note qui ouvre la suite d'une création (« une image, puis sa vidéo », un message écrit entre les deux) : interne, elle
//! commence un tour que l'utilisateur n'a pas écrit. La page y ouvre un bloc à part.

use serde_json::{Map, Value};

pub const CHAMP: &str = "suite";

/// Ce message est cette note.
pub fn est_la_note(message: &Value) -> bool {
    message.as_object().and_then(garde).is_some()
}

pub(crate) fn garde(message: &Map<String, Value>) -> Option<Value> {
    let vrai = |cle: &str| message.get(cle) == Some(&Value::Bool(true));
    let interne = message.get("role").and_then(Value::as_str) == Some("user") && vrai("internal");
    (interne && vrai(CHAMP)).then_some(Value::Bool(true))
}
