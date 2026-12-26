//! Un message interne qui commence un tour que l'utilisateur n'a pas écrit : la note qui ouvre la suite d'une création (« une image,
//! puis sa vidéo », un message écrit entre les deux), ou l'avis qui rappelle le modèle (`arrivees`). La page y ouvre une réponse à
//! part ; le même avis lu en pleine réponse ne porte pas cette marque.

use serde_json::{Map, Value};

pub const CHAMP: &str = "suite";

/// Ce message ouvre un tour sans l'utilisateur.
pub fn ouvre_un_tour(message: &Value) -> bool {
    message.as_object().and_then(garde).is_some()
}

pub(crate) fn garde(message: &Map<String, Value>) -> Option<Value> {
    let vrai = |cle: &str| message.get(cle) == Some(&Value::Bool(true));
    let interne = message.get("role").and_then(Value::as_str) == Some("user") && vrai("internal");
    (interne && vrai(CHAMP)).then_some(Value::Bool(true))
}
