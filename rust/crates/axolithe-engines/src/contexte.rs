//! Ce qu'une conversation prend du contexte du modèle local (lib/context-count.mjs) : compté par llama-server
//! quand il sait le faire (`/v1/chat/completions/input_tokens`), sinon estimé par son gabarit et son découpage
//! (un ancien moteur ne compte pas les images).

use axolithe_core::Probleme;
use serde::Serialize;
use serde_json::{Value, json};

use crate::llama::Adresse;

/// Le compte : `exact`, `estimated` (le texte du gabarit découpé), `text-only` (des images n'y sont pas).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Precision {
    #[serde(rename = "exact")]
    Exacte,
    #[serde(rename = "estimated")]
    Estimee,
    #[serde(rename = "text-only")]
    TexteSeul,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Compte {
    pub used: u64,
    pub precision: Precision,
}

/// Pourquoi le compte n'a pas pu se faire : la route dit alors `unavailable`, sans erreur.
fn rate(raison: &str) -> Probleme {
    Probleme::interne(format!("compte du contexte : {raison}"))
}

async fn envoyer(
    client: &reqwest::Client,
    adresse: &Adresse,
    chemin: &str,
    corps: &Value,
) -> Result<reqwest::Response, Probleme> {
    client
        .post(format!("{}{chemin}", adresse.base))
        .bearer_auth(&adresse.cle)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(corps.to_string())
        .send()
        .await
        .map_err(|erreur| rate(&erreur.to_string()))
}

/// Compte ce que `demande` (le corps envoyé au modèle, tel qu'il part) prend du contexte.
pub async fn compter(client: &reqwest::Client, adresse: &Adresse, demande: &Value) -> Result<Compte, Probleme> {
    let reponse = envoyer(client, adresse, "/v1/chat/completions/input_tokens", demande).await?;
    let statut = reponse.status().as_u16();
    if reponse.status().is_success() {
        let lu = crate::lire_json(reponse).await.map_err(|_| rate("JSON illisible"))?;
        let jetons = lu
            .get("input_tokens")
            .and_then(Value::as_u64)
            .filter(|jetons| *jetons <= 9_007_199_254_740_991)
            .ok_or_else(|| rate("Invalid token count"))?;
        return Ok(Compte {
            used: jetons,
            precision: Precision::Exacte,
        });
    }
    if ![404, 405, 501].contains(&statut) {
        return Err(rate("Token counting unavailable"));
    }
    let mut images = false;
    let messages: Vec<Value> = demande
        .get("messages")
        .and_then(Value::as_array)
        .map(|messages| {
            messages
                .iter()
                .map(|message| {
                    let mut message = message.clone();
                    if let Some(parties) = message.get("content").and_then(Value::as_array) {
                        let textes: Vec<&str> = parties
                            .iter()
                            .filter(|partie| {
                                let genre = partie.get("type").and_then(Value::as_str);
                                images |= genre == Some("image_url");
                                genre == Some("text")
                            })
                            .map(|partie| partie.get("text").and_then(Value::as_str).unwrap_or(""))
                            .collect();
                        message["content"] = json!(textes.join("\n"));
                    }
                    message
                })
                .collect()
        })
        .unwrap_or_default();
    let mut gabarit = demande.clone();
    gabarit["messages"] = json!(messages);
    let reponse = envoyer(client, adresse, "/apply-template", &gabarit).await?;
    if !reponse.status().is_success() {
        return Err(rate("Template unavailable"));
    }
    let lu = crate::lire_json(reponse).await.map_err(|_| rate("JSON illisible"))?;
    let prompt = lu
        .get("prompt")
        .and_then(Value::as_str)
        .ok_or_else(|| rate("Invalid template"))?;
    let decoupe = json!({ "content": prompt, "add_special": true, "parse_special": true });
    let reponse = envoyer(client, adresse, "/tokenize", &decoupe).await?;
    if !reponse.status().is_success() {
        return Err(rate("Tokenizer unavailable"));
    }
    let lu = crate::lire_json(reponse).await.map_err(|_| rate("JSON illisible"))?;
    let jetons = lu
        .get("tokens")
        .and_then(Value::as_array)
        .ok_or_else(|| rate("Invalid tokens"))?;
    Ok(Compte {
        used: jetons.len() as u64,
        precision: if images {
            Precision::TexteSeul
        } else {
            Precision::Estimee
        },
    })
}
