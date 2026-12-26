//! Les messages en attente d'une conversation (la boîte d'arrivée, `axolithe_store::arrivees`) : ce que l'utilisateur
//! a écrit pendant qu'Axolithe répondait. La page les montre au-dessus de la saisie (« EN ATTENTE ») ; tant qu'ils ne
//! sont pas partis, ils se modifient et se retirent.

use std::collections::HashMap;

use axum::Router;
use axum::extract::{Path, Query, Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Value, json};

use axolithe_core::{Code, Probleme};
use axolithe_store::arrivees::{self, Arrivee};

use super::{objet, uuid_de};
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/arrivees", route_get(liste))
        .route("/api/arrivees/{id}/modifier", route_post(modifier))
        .route("/api/arrivees/{id}/retirer", route_post(retirer))
}

fn id_de(texte: &str) -> Result<i64, Probleme> {
    texte.parse().map_err(|_| Probleme::new(Code::ArriveeDejaPartie))
}

/// Les messages qui attendent dans la conversation `?conversation=`.
async fn liste(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let conversation = uuid_de(question.get("conversation").map(|c| json!(c)).as_ref())?;
    let attendent = etat
        .base
        .faire(move |connexion| arrivees::en_attente(connexion, &conversation))
        .await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "arrivees": attendent.iter().map(Arrivee::json).collect::<Vec<_>>() }),
    ))
}

/// `{conversationId, message}` : le message `id` remplacé, s'il attend encore.
async fn modifier(State(etat): State<Etat>, Path(id): Path<String>, requete: Request) -> Resultat {
    let id = id_de(&id)?;
    let entree = objet(requete).await?;
    let conversation = uuid_de(entree.get("conversationId"))?;
    let message = entree.get("message").cloned().unwrap_or(Value::Null);
    let modifiee = etat
        .base
        .faire(move |connexion| arrivees::modifier(connexion, &conversation, id, &message))
        .await?;
    Ok(json(StatusCode::OK, &json!({ "arrivee": modifiee.json() })))
}

/// `{conversationId}` : le message `id` retiré, s'il attend encore.
async fn retirer(State(etat): State<Etat>, Path(id): Path<String>, requete: Request) -> Resultat {
    let id = id_de(&id)?;
    let entree = objet(requete).await?;
    let conversation = uuid_de(entree.get("conversationId"))?;
    etat.base
        .faire(move |connexion| arrivees::retirer(connexion, &conversation, id))
        .await?;
    Ok(json(StatusCode::OK, &json!({ "retire": id })))
}
