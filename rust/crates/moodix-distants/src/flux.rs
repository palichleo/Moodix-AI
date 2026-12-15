//! Le flux d'une réponse, au format des « chat completions » que la page lit (`public/stream.mjs`), et sa forme
//! écrite (`sseOf`) : chaque morceau `data: <json>`, une erreur dite par `{"error": …}`, puis `data: [DONE]`.

use std::pin::Pin;

use bytes::Bytes;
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

/// Le flux écrit pour la page : chaque morceau, l'erreur qui l'a fini (un arrêt : rien), puis `[DONE]`.
pub fn en_sse(flux: Flux) -> impl Stream<Item = Bytes> + Send {
    let fin = futures_util::stream::once(async { Bytes::from_static(b"data: [DONE]\n\n") });
    flux.scan(false, |fini, morceau| {
        let ecrit = if *fini {
            None
        } else {
            match morceau {
                Ok(Morceau::Json(valeur)) => Some(Some(trame(&moodix_agent::json::ecrire(&valeur)))),
                Ok(Morceau::Illisible(texte)) => Some(Some(trame(&texte))),
                Err(Echec::Arrete) => {
                    *fini = true;
                    Some(None)
                }
                Err(Echec::Dit { probleme, .. }) => {
                    *fini = true;
                    Some(Some(trame(&moodix_agent::json::ecrire(
                        &json!({ "error": probleme.texte() }),
                    ))))
                }
            }
        };
        std::future::ready(ecrit)
    })
    .filter_map(std::future::ready)
    .chain(fin)
}

fn trame(donnees: &str) -> Bytes {
    Bytes::from(format!("data: {donnees}\n\n"))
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

#[cfg(test)]
mod essais {
    use super::*;
    use moodix_core::{Code, Probleme};

    async fn ecrit(morceaux: Vec<Result<Morceau, Echec>>) -> String {
        let flux: Flux = Box::pin(futures_util::stream::iter(morceaux));
        let octets: Vec<Bytes> = en_sse(flux).collect().await;
        octets
            .iter()
            .map(|octets| String::from_utf8_lossy(octets).into_owned())
            .collect()
    }

    #[tokio::test]
    async fn une_erreur_finit_le_flux_et_l_arret_ne_dit_rien() {
        let erreur = Probleme::new(Code::DistantReponseInterrompue);
        assert_eq!(
            ecrit(vec![
                Ok(dit(json!({ "content": "Bon" }))),
                Err(Echec::dit(erreur)),
                Ok(dit(json!({ "content": "jamais" }))),
            ])
            .await,
            "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Bon\"}}]}\n\n\
             data: {\"error\":\"Réponse interrompue.\"}\n\ndata: [DONE]\n\n"
        );
        assert_eq!(
            ecrit(vec![Ok(Morceau::Illisible("{coupé".into())), Err(Echec::Arrete)]).await,
            "data: {coupé\n\ndata: [DONE]\n\n"
        );
    }
}
