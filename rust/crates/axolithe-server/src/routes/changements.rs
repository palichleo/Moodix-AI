//! Ce que l'agent a changé sur le disque dans une conversation (`axolithe_boucle::changements`), et le retour en arrière :
//! - `GET /api/changements/{conversation}` : réponse par réponse, les fichiers changés, ceux qui ne pourront pas revenir, et si
//!   une commande a tourné ;
//! - `GET /api/changements/{conversation}/{reponse}?sens=remettre|retablir` : ce que l'une des deux routes suivantes ferait
//!   maintenant, sans rien toucher ;
//! - `POST /api/changements/{conversation}/{reponse}/remettre` : le disque comme avant cette réponse ;
//! - `POST /api/changements/{conversation}/{reponse}/retablir` : comme après elle, de nouveau.
//!
//! Au clic de l'utilisateur seulement : le modèle n'a pas ces routes, et une commande qu'il écrit ne les atteint pas
//! (`client.rs`). Une remise reçue va au bout, même si sa page se ferme.

use axum::Router;
use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};

use axolithe_boucle::changements::Sens;
use axolithe_core::{Code, Probleme};

use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::donnees::historique_garde;

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/changements/{conversation}", route_get(lister))
        .route("/api/changements/{conversation}/{reponse}", route_get(prevoir))
        .route(
            "/api/changements/{conversation}/{reponse}/remettre",
            route_post(remettre),
        )
        .route(
            "/api/changements/{conversation}/{reponse}/retablir",
            route_post(retablir),
        )
}

async fn lister(State(etat): State<Etat>, Path(conversation): Path<String>) -> Resultat {
    Ok(json(StatusCode::OK, &etat.boucle().changements(&conversation).await?))
}

async fn prevoir(
    State(etat): State<Etat>,
    Path((conversation, reponse)): Path<(String, String)>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    let sens = question
        .get("sens")
        .and_then(|sens| Sens::depuis(sens))
        .ok_or_else(|| Probleme::new(Code::BoucleDemandeInvalide))?;
    let prevue = etat.boucle().prevoir_la_remise(&conversation, &reponse, sens).await?;
    Ok(json(StatusCode::OK, &prevue))
}

async fn remettre(State(etat): State<Etat>, Path((conversation, reponse)): Path<(String, String)>) -> Resultat {
    appliquer(&etat, &conversation, &reponse, Sens::Remettre).await
}

async fn retablir(State(etat): State<Etat>, Path((conversation, reponse)): Path<(String, String)>) -> Resultat {
    appliquer(&etat, &conversation, &reponse, Sens::Retablir).await
}

async fn appliquer(etat: &Etat, conversation: &str, reponse: &str, sens: Sens) -> Resultat {
    let historique = historique_garde(etat).await?;
    let fait = etat.boucle().remettre(conversation, reponse, sens, historique).await?;
    Ok(json(StatusCode::OK, &fait))
}
