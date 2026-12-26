//! L'icône d'un site lu par l'agent (`axolithe_outils::web::icone`), rendue à la page pour le bloc d'une page lue :
//! `GET /api/web/icone/{site}`. Rien n'est demandé au site ici : seule l'icône déjà gardée par l'outil est rendue ;
//! sans icône, 204 sans rien (la page montre alors l'initiale du site, et le navigateur ne le compte pas comme une
//! erreur) ; un nom qui n'est pas celui d'un site, 404. Comme toute route sous `/api/`, elle demande la clé de la page.
//!
//! La clé d'Exa, facultative (Paramètres › Cloud) : `GET /api/web/exa` dit si elle est gardée (`{hasKey}`, jamais la
//! clé) ; `POST /api/web/exa/cle` (`{key}`) la garde dans le coffre, vide la retire. Elle n'est jamais rendue ni
//! journalisée.

use axolithe_core::coffre::{NomDeCle, cle_d_api};
use axolithe_core::{Code, Probleme};
use axolithe_outils::web::icone;
use axum::Router;
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Value, json};

use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/web/icone/{site}", route_get(servir))
        .route("/api/web/exa", route_get(etat_de_la_cle))
        .route("/api/web/exa/cle", route_post(garder_la_cle))
}

/// La clé d'Exa gardée dans le coffre ; rien sans elle (ou si le coffre ne répond pas : la recherche part sans clé).
pub async fn cle_d_exa(etat: &Etat) -> Option<String> {
    let coffre = etat.coffre.clone();
    tokio::task::spawn_blocking(move || coffre.lire(NomDeCle::Exa))
        .await
        .ok()?
        .ok()?
        .filter(|cle| !cle.trim().is_empty())
}

async fn etat_de_la_cle(State(etat): State<Etat>) -> Resultat {
    let garde = cle_d_exa(&etat).await.is_some();
    Ok(json(StatusCode::OK, &json!({ "hasKey": garde })))
}

async fn garder_la_cle(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (parties, corps) = requete.into_parts();
    let entree = crate::corps::objet(&parties.headers, corps, crate::corps::LIMITE).await?;
    let valeur = match entree.get("key") {
        Some(Value::String(texte)) => texte.clone(),
        None | Some(Value::Null) => String::new(),
        Some(_) => return Err(Probleme::new(Code::CleInvalide).into()),
    };
    let cle = if valeur.trim().is_empty() {
        None
    } else {
        Some(cle_d_api(&valeur)?)
    };
    let coffre = etat.coffre.clone();
    let garde = cle.is_some();
    tokio::task::spawn_blocking(move || match cle {
        Some(cle) => coffre.ecrire(NomDeCle::Exa, &cle),
        None => coffre.effacer(NomDeCle::Exa),
    })
    .await
    .map_err(Probleme::interne)??;
    Ok(json(StatusCode::OK, &json!({ "hasKey": garde })))
}

/// Où sont les icônes des sites lus : l'outil les y garde, `servir` les y prend.
pub fn dossier_des_icones(etat: &Etat) -> std::path::PathBuf {
    etat.dossiers.donnees.join("tmp").join("icones")
}

async fn servir(State(etat): State<Etat>, Path(site): Path<String>) -> Resultat {
    let dossier = dossier_des_icones(&etat);
    let introuvable = || Probleme::new(Code::PageIntrouvable);
    let chemin = icone::fichier(&dossier, &site).ok_or_else(introuvable)?;
    let octets = tokio::fs::read(&chemin).await.unwrap_or_default();
    let Some(genre) = icone::type_d_icone(&octets) else {
        let mut vide = Response::new(Body::empty());
        *vide.status_mut() = StatusCode::NO_CONTENT;
        return Ok(vide);
    };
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
