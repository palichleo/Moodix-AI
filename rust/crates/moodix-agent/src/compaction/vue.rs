//! La vue du modèle : la conversation telle qu'il la relit, une fois appliqué ce que chaque message garde de son
//! allègement (`moodix_store::allege`). Sans allègement, la vue est la conversation, au caractère près.
//!
//! Ce qui ne change jamais ici : un message écrit par l'utilisateur (son texte, ses images et leur numéro), l'ordre
//! des messages, chaque appel suivi de ses résultats. Un résumé (niveau 4) remplace tout ce qui précède le message
//! qui le porte : le modèle lit le bloc du résumé, avec les images que l'utilisateur avait jointes dans ce début (leur
//! numéro ne change pas), puis la suite.

use serde_json::{Map, Value, json};

use moodix_store::allege::{self, Allege};

use crate::valeur::ecrit_par_l_utilisateur;

/// Un message tel que le modèle le relit.
fn allege(message: &Value) -> Value {
    let Some(objet) = message.as_object().filter(|o| o.contains_key(allege::CHAMP)) else {
        return message.clone();
    };
    let marque = Allege::de(message);
    let mut vu: Map<String, Value> = objet.clone();
    vu.shift_remove(allege::CHAMP);
    // Un message de l'utilisateur ne perd jamais rien : seuls les résultats, les images lues et les réflexions.
    if !ecrit_par_l_utilisateur(message) {
        if let Some(texte) = marque.texte {
            vu.insert("content".into(), Value::String(texte));
        }
        if marque.sans_reflexion {
            vu.shift_remove("reasoning_content");
        }
    }
    Value::Object(vu)
}

/// Ce que Moodix répond au bloc d'un résumé quand la suite commence par un message de l'utilisateur : deux messages
/// de l'utilisateur de suite trompent certains gabarits.
pub const ACCORD: &str = "Understood. I will continue from this summary.";

/// La conversation telle que le modèle la relit.
pub fn vue(messages: &[Value]) -> Vec<Value> {
    let Some(debut) = messages.iter().rposition(|m| Allege::de(m).resume.is_some()) else {
        return messages.iter().map(allege).collect();
    };
    let resume = Allege::de(&messages[debut]).resume.unwrap_or_default();
    let images: Vec<Value> = messages[..debut]
        .iter()
        .filter(|m| ecrit_par_l_utilisateur(m))
        .filter_map(|m| m.get("content").and_then(Value::as_array))
        .flatten()
        .filter(|partie| partie.get("type").and_then(Value::as_str) == Some("image_url"))
        .cloned()
        .collect();
    let contenu = if images.is_empty() {
        Value::String(resume)
    } else {
        let mut parties = vec![json!({"type": "text", "text": resume})];
        parties.extend(images);
        Value::Array(parties)
    };
    let mut vus = vec![json!({"role": "user", "content": contenu})];
    if ecrit_par_l_utilisateur(&messages[debut]) {
        vus.push(json!({"role": "assistant", "content": ACCORD}));
    }
    vus.extend(messages[debut..].iter().map(allege));
    vus
}

/// La vue a-t-elle quelque chose d'allégé ?
pub fn allegee(messages: &[Value]) -> bool {
    messages.iter().any(|m| !Allege::de(m).vide())
}

#[cfg(test)]
mod essais;
