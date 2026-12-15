//! Le compte du contexte par le modèle local (`lib/context-count.mjs`) : llama.cpp compte lui-même ce qu'il lirait
//! (`/v1/chat/completions/input_tokens`) ; un llama.cpp plus ancien applique son gabarit (`/apply-template`) puis
//! compte le texte (`/tokenize`), sans pouvoir compter les images. Un modèle distant estime (`compatible::estimer`).

use moodix_core::{Annulation, Probleme};
use serde_json::{Value, json};

use super::js::{entier_sur, lire_json};
use super::reseau;
use super::{Compte, Echec, Precision};

/// Ce que le corps occupe pour le llama.cpp à `base` (sa clé : `cle`). Une erreur : le compte n'est pas possible, à
/// estimer autrement.
pub async fn compter_llama(base: &str, cle: &str, corps: &Value, annulation: &Annulation) -> Result<Compte, Echec> {
    let client = moodix_net::client()?;
    let poster = |chemin: &str, charge: &Value| {
        reseau::envoyer(
            client
                .post(format!("{base}{chemin}"))
                .header("Content-Type", "application/json")
                .bearer_auth(cle)
                .body(moodix_agent::json::ecrire(charge)),
            base,
        )
    };
    let travail = async {
        let reponse = poster("/v1/chat/completions/input_tokens", corps).await?;
        let statut = reponse.status().as_u16();
        if reponse.status().is_success() {
            let lu = lire_json(&reseau::texte(reponse).await).unwrap_or(Value::Null);
            return match entier_sur(lu.get("input_tokens")).and_then(|n| u64::try_from(n).ok()) {
                Some(used) => Ok(Compte {
                    used,
                    precision: Precision::Exact,
                }),
                None => Err(impossible("compte de jetons illisible")),
            };
        }
        if !matches!(statut, 404 | 405 | 501) {
            return Err(impossible("compte de jetons indisponible"));
        }
        let mut images = false;
        let mut texte_seul = corps.clone();
        if let Some(Value::Array(messages)) = texte_seul.get_mut("messages") {
            for message in messages.iter_mut() {
                if let Some(Value::Array(parties)) = message.get("content").cloned() {
                    let textes: Vec<String> = parties
                        .iter()
                        .filter(|partie| {
                            let genre = partie.get("type").and_then(Value::as_str);
                            if genre == Some("image_url") {
                                images = true;
                            }
                            genre == Some("text")
                        })
                        .map(|partie| partie.get("text").map(super::js::chaine).unwrap_or_default())
                        .collect();
                    if let Value::Object(message) = message {
                        message.insert("content".into(), json!(textes.join("\n")));
                    }
                }
            }
        }
        let gabarit = poster("/apply-template", &texte_seul).await?;
        if !gabarit.status().is_success() {
            return Err(impossible("gabarit indisponible"));
        }
        let lu = lire_json(&reseau::texte(gabarit).await).unwrap_or(Value::Null);
        let Some(invite) = lu.get("prompt").and_then(Value::as_str) else {
            return Err(impossible("gabarit illisible"));
        };
        let jetons = poster(
            "/tokenize",
            &json!({ "content": invite, "add_special": true, "parse_special": true }),
        )
        .await?;
        if !jetons.status().is_success() {
            return Err(impossible("découpage indisponible"));
        }
        let lu = lire_json(&reseau::texte(jetons).await).unwrap_or(Value::Null);
        let Some(jetons) = lu.get("tokens").and_then(Value::as_array) else {
            return Err(impossible("jetons illisibles"));
        };
        Ok(Compte {
            used: jetons.len() as u64,
            precision: if images {
                Precision::TextOnly
            } else {
                Precision::Estimated
            },
        })
    };
    reseau::borne(travail, annulation, None, base).await
}

fn impossible(cause: &str) -> Echec {
    Echec::dit(Probleme::interne(cause))
}
