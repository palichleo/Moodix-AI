//! `POST /api/chemins/dossier` (`{chemin, conversation, ouvrir}` → `{dossier}`) : où mène un chemin écrit dans une
//! réponse, et, avec `ouvrir`, ce dossier montré dans l'explorateur. Un relatif part du dossier de travail de la
//! conversation, le même que celui de l'agent (`tours/outils_d_agent.rs`).

use axolithe_core::Probleme;
use axolithe_machine::{chemins, systeme};
use axolithe_store::projets::{self, INBOX};
use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post as route_post;
use serde_json::{Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::tours::outils_d_agent::depart_de;

pub fn routes() -> Router<Etat> {
    Router::new().route("/api/chemins/dossier", route_post(dossier))
}

async fn dossier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let mot = |nom: &str| corps.get(nom).and_then(Value::as_str).unwrap_or_default().to_string();
    let (chemin, conversation) = (mot("chemin"), mot("conversation"));
    let ouvrir = corps.get("ouvrir").and_then(Value::as_bool).unwrap_or(false);
    let session = etat.session.clone();
    let (projet, choisi) = etat
        .base
        .faire(move |connexion| {
            let projet = if conversation.is_empty() {
                INBOX.to_string()
            } else {
                axolithe_store::prises::projet_pour(connexion, &session, &conversation)?
            };
            let choisi = projets::workspace(connexion, &projet)?;
            Ok((projet, choisi))
        })
        .await?;
    let base = depart_de(&etat, &projet, choisi);
    let trouve = tokio::task::spawn_blocking(move || {
        let trouve = chemins::dossier_de(&chemin, Some(&base))?;
        if ouvrir {
            systeme::montrer_le_dossier(&trouve)?;
        }
        Ok::<_, Probleme>(trouve)
    })
    .await
    .map_err(Probleme::interne)??;
    Ok(json(StatusCode::OK, &json!({ "dossier": trouve.to_string_lossy() })))
}
