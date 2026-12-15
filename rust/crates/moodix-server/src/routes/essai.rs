//! Les routes de mise au point, pour le contrôle d'interface (scripts/check-ui.mjs, `MOODIX_CHECK_SERVEUR`). Compilées
//! seulement sans `--release` : le programme livré ne les a pas, et `moodix-livrer` refuse un programme qui les aurait
//! (rust/ARCHITECTURE.md § 10). Derrière la même protection que toutes les routes (clé de la page, Host, Origin).
//!
//! `POST /api/essai/reprendre` `{dossier}` : les étapes du contrôle posent des prises, un registre des dépenses, des
//! clés, en écrivant les fichiers de l'ancien serveur dans un ancien dossier à part ; ce serveur les prend dans sa base
//! vivante, sans rien y remplacer (`moodix_store::reprise::ajout`), comme sa reprise prend ceux d'un utilisateur.

use std::path::PathBuf;

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post as route_post;
use moodix_core::{Code, Probleme};
use moodix_store::reprise::ajout::reprendre_en_ajout;
use serde_json::{Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new().route("/api/essai/reprendre", route_post(reprendre))
}

async fn reprendre(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    let dossier = demande
        .get("dossier")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_absolute())
        .ok_or_else(|| Probleme::new(Code::JsonInvalide))?;
    let rapport = tokio::task::spawn_blocking(move || {
        reprendre_en_ajout(&dossier, &etat.base, &etat.dossiers, etat.coffre.as_ref())
    })
    .await
    .map_err(Probleme::interne)??;
    Ok(json(StatusCode::OK, &json!({ "rapport": rapport.json() })))
}
