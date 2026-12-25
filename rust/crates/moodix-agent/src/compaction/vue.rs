//! La vue du modèle : la conversation telle qu'il la relit, une fois appliqué ce que chaque message garde de son
//! allègement (`moodix_store::allege`). Sans allègement, la vue est la conversation, au caractère près.
//!
//! Ce qui ne change jamais ici : un message écrit par l'utilisateur (son texte, ses images et leur numéro), l'ordre
//! des messages, chaque appel suivi de ses résultats. Un résumé (niveau 4) remplace tout ce qui précède le message
//! qui le porte : le modèle lit le bloc du résumé, avec les images que l'utilisateur avait jointes dans ce début (leur
//! numéro ne change pas ; les plus anciennes ne sont que nommées quand leur place manque), puis la suite.

use serde_json::{Map, Value, json};

use moodix_store::allege::{self, Allege};

use super::estimation;
use super::groupes::de_l_utilisateur;
use super::niveau_un::image_vue;
use crate::corps::IMAGES_MAX;
use crate::valeur::role_est;

/// Un message tel que le modèle le relit.
fn allege(message: &Value) -> Value {
    let Some(objet) = message.as_object().filter(|o| o.contains_key(allege::CHAMP)) else {
        return message.clone();
    };
    let marque = Allege::de(message);
    let mut vu: Map<String, Value> = objet.clone();
    vu.shift_remove(allege::CHAMP);
    // Un message de l'utilisateur ne perd jamais rien : seuls les résultats, les images lues et les réflexions.
    if !de_l_utilisateur(message) {
        if let Some(texte) = marque.texte {
            vu.insert("content".into(), Value::String(texte));
        }
        if marque.sans_reflexion {
            vu.shift_remove("reasoning_content");
        }
    }
    Value::Object(vu)
}

/// Les images que l'utilisateur a jointes à ces messages, dans l'ordre.
pub fn images_de(messages: &[Value]) -> impl Iterator<Item = &Value> {
    let parties = messages
        .iter()
        .filter(|m| de_l_utilisateur(m))
        .filter_map(|m| m.get("content").and_then(Value::as_array))
        .flatten();
    parties.filter(|partie| partie.get("type").and_then(Value::as_str) == Some("image_url"))
}

/// La taille d'un message tel que le modèle le relit, sans le résumé qu'il porte peut-être.
pub(super) fn taille(message: &Value) -> u64 {
    estimation::message(&allege(message))
}

/// Ce que Moodix répond au bloc d'un résumé quand la suite commence par un message de l'utilisateur : deux messages
/// de l'utilisateur de suite trompent certains gabarits.
pub const ACCORD: &str = "Understood. I will continue from this summary.";

/// La conversation telle que le modèle la relit.
pub fn vue(messages: &[Value]) -> Vec<Value> {
    let Some(debut) = messages.iter().rposition(|m| Allege::de(m).resume.is_some()) else {
        return messages.iter().map(allege).collect();
    };
    let marque = Allege::de(&messages[debut]);
    let mut resume = marque.resume.unwrap_or_default();
    let mut images: Vec<Value> = images_de(&messages[..debut]).cloned().collect();
    // Les plus anciennes, quand elles ne tiennent plus toutes : leur numéro reste, dans l'ordre.
    let retirees = images.len() - marque.images.unwrap_or(usize::MAX).min(images.len());
    for image in images.drain(..retirees) {
        let numero = image.get("ref").and_then(Value::as_str).unwrap_or_default();
        resume.push('\n');
        resume.push_str(&image_vue(numero));
    }
    // Les consignes, quand la liste les porte en tête, ne se résument pas.
    let mut vus: Vec<Value> = messages[..debut]
        .first()
        .filter(|premier| role_est(premier, "system"))
        .cloned()
        .into_iter()
        .collect();
    if images.is_empty() {
        vus.push(json!({"role": "user", "content": resume}));
    }
    // Un message n'en porte pas plus : la demande entière était refusée, et la conversation bloquée.
    for (rang, siennes) in images.chunks(IMAGES_MAX).enumerate() {
        let mut parties = Vec::with_capacity(siennes.len() + 1);
        if rang == 0 {
            parties.push(json!({"type": "text", "text": resume}));
        } else {
            vus.push(json!({"role": "assistant", "content": ACCORD}));
        }
        parties.extend_from_slice(siennes);
        vus.push(json!({"role": "user", "content": parties}));
    }
    if de_l_utilisateur(&messages[debut]) {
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
