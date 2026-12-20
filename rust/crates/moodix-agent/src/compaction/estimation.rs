//! La taille d'un message ou d'une demande, estimée sans le modèle : ses octets ÷ 3, et un forfait par image. Ce
//! n'est qu'un point de départ : le suivi (`suivi`) la corrige à chaque passage par le compte que le modèle a donné.

use serde_json::Value;

/// Octets par jeton, en estimation (prudente pour le français et le code).
pub const OCTETS_PAR_JETON: u64 = 3;
/// Une image, en estimation (la valeur que retient OpenCode) ; corrigée comme le reste par le compte du modèle.
pub const JETONS_PAR_IMAGE: u64 = 1_500;
/// Ce qu'un message ajoute autour de son texte (son rôle, ses balises).
const PAR_MESSAGE: u64 = 4;

fn octets(texte: &str) -> u64 {
    texte.len() as u64
}

/// Le texte et les images d'un contenu (texte seul, ou liste de parties).
fn contenu(valeur: Option<&Value>) -> (u64, u64) {
    match valeur {
        Some(Value::String(texte)) => (octets(texte), 0),
        Some(Value::Array(parties)) => parties.iter().fold((0, 0), |(texte, images), partie| {
            match partie.get("type").and_then(Value::as_str) {
                Some("image_url") => (texte, images + 1),
                _ => (
                    texte + partie.get("text").and_then(Value::as_str).map_or(0, octets),
                    images,
                ),
            }
        }),
        _ => (0, 0),
    }
}

/// La taille d'un message : son texte, sa réflexion, ses appels, ses images.
pub fn message(message: &Value) -> u64 {
    let (texte, images) = contenu(message.get("content"));
    let reflexion = message
        .get("reasoning_content")
        .and_then(Value::as_str)
        .map_or(0, octets);
    let appels = message
        .get("tool_calls")
        .filter(|appels| appels.as_array().is_some_and(|a| !a.is_empty()))
        .map_or(0, |appels| octets(&appels.to_string()));
    (texte + reflexion + appels).div_ceil(OCTETS_PAR_JETON) + images * JETONS_PAR_IMAGE + PAR_MESSAGE
}

/// La taille de messages.
pub fn messages(messages: &[Value]) -> u64 {
    messages.iter().map(message).sum()
}

fn outils(charge: &Value) -> u64 {
    charge
        .get("tools")
        .map_or(0, |outils| octets(&outils.to_string()).div_ceil(OCTETS_PAR_JETON))
}

fn messages_de(charge: &Value) -> &[Value] {
    charge
        .get("messages")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

/// La taille d'une demande entière : ses messages et ses définitions d'outils.
pub fn charge(charge: &Value) -> u64 {
    messages(messages_de(charge)) + outils(charge)
}

/// Ce qu'une demande a de fixe, jamais allégé : son message système et ses définitions d'outils.
pub fn fixe(charge: &Value) -> u64 {
    let systeme = messages_de(charge)
        .first()
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("system"))
        .map_or(0, message);
    systeme + outils(charge)
}

#[cfg(test)]
mod essais;
