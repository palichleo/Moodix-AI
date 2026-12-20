//! La vue du modèle : la conversation telle qu'il la relit, une fois appliqué ce que chaque message garde de son
//! allègement (`moodix_store::allege`). Sans allègement, la vue est la conversation, au caractère près.
//!
//! Ce qui ne change jamais ici : un message écrit par l'utilisateur (son texte, ses images et leur numéro), l'ordre
//! des messages, chaque appel suivi de ses résultats.

use serde_json::{Map, Value};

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

/// La conversation telle que le modèle la relit.
pub fn vue(messages: &[Value]) -> Vec<Value> {
    messages.iter().map(allege).collect()
}

/// La vue a-t-elle quelque chose d'allégé ?
pub fn allegee(messages: &[Value]) -> bool {
    messages.iter().any(|m| !Allege::de(m).vide())
}

#[cfg(test)]
mod essais;
