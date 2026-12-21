//! L'icône d'un site lu par l'agent (`moodix_outils::web::icone`), rendue à la page pour le bloc d'une page lue :
//! `GET /api/web/icone/{site}`. Rien n'est demandé au site ici : seule l'icône déjà gardée par l'outil est rendue,
//! sinon 404 (la page montre alors l'initiale du site). Comme toute route sous `/api/`, elle demande la clé de la page.

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::get as route_get;
use moodix_core::{Code, Probleme};
use moodix_outils::web::icone;

use crate::etat::Etat;
use crate::reponse::Resultat;

pub fn routes() -> Router<Etat> {
    Router::new().route("/api/web/icone/{site}", route_get(servir))
}

async fn servir(State(etat): State<Etat>, Path(site): Path<String>) -> Resultat {
    let dossier = etat.dossiers.donnees.join("tmp").join(icone::DOSSIER);
    let introuvable = || Probleme::new(Code::PageIntrouvable);
    let chemin = icone::fichier(&dossier, &site).ok_or_else(introuvable)?;
    let octets = tokio::fs::read(&chemin).await.map_err(|_| introuvable())?;
    let genre = icone::type_d_icone(&octets).ok_or_else(introuvable)?;
    let longueur = octets.len();
    let mut reponse = Response::new(Body::from(octets));
    *reponse.status_mut() = StatusCode::OK;
    let entetes = reponse.headers_mut();
    entetes.insert(header::CONTENT_TYPE, HeaderValue::from_static(genre));
    entetes.insert(header::CONTENT_LENGTH, HeaderValue::from(longueur));
    entetes.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=86400"),
    );
    Ok(reponse)
}
