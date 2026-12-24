//! Le flux d'une réponse, au format des « chat completions ».

use std::pin::Pin;

use futures_util::{Stream, StreamExt};
use serde_json::{Value, json};

use super::Echec;

/// Un morceau de réponse.
#[derive(Debug, Clone, PartialEq)]
pub enum Morceau {
    Json(Value),
    /// Un morceau qu'un service a envoyé et qui ne se lit pas : passé tel quel, le lecteur de la page le dit.
    Illisible(String),
}

/// Les morceaux d'une réponse ; une erreur la finit.
pub type Flux = Pin<Box<dyn Stream<Item = Result<Morceau, Echec>> + Send>>;

/// `{ choices: [{ index: 0, delta }] }`.
pub fn dit(delta: Value) -> Morceau {
    Morceau::Json(json!({ "choices": [{ "index": 0, "delta": delta }] }))
}

/// La réponse entière d'un flux (une demande sans `stream`) : ses mots, comme l'ancien serveur la rendait pour
/// ChatGPT et Claude.
pub async fn entiere(mut flux: Flux) -> Result<Value, Echec> {
    let mut contenu = String::new();
    while let Some(morceau) = flux.next().await {
        if let Morceau::Json(valeur) = morceau?
            && let Some(mots) = valeur.pointer("/choices/0/delta/content").and_then(Value::as_str)
        {
            contenu.push_str(mots);
        }
    }
    Ok(json!({
        "choices": [{ "index": 0, "message": { "role": "assistant", "content": contenu }, "finish_reason": "stop" }]
    }))
}
