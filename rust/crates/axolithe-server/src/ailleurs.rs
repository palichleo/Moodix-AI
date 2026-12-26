//! Ce que le serveur répond à ce qu'aucune route ne prend : un fichier de la page, ou ce que l'ancien serveur
//! répondait (404 « Page introuvable. », 405, 404 « Route introuvable. »).

use axolithe_core::{Code, Probleme};
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderValue, Method, header};
use axum::response::{IntoResponse, Response};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::Erreur;

/// Ce qu'aucune route ne prend.
pub async fn ailleurs(State(etat): State<Etat>, requete: Request) -> Response {
    let (parties, corps) = requete.into_parts();
    let chemin = parties.uri.path();
    if parties.method == Method::GET
        && let Some(fichier) = etat.page.fichier(chemin)
    {
        let mut reponse = Response::new(Body::from(fichier.contenu.clone()));
        reponse
            .headers_mut()
            .insert(header::CONTENT_TYPE, HeaderValue::from_static(fichier.type_mime));
        return reponse;
    }
    if !chemin.starts_with("/api/") {
        return Erreur(Probleme::new(Code::PageIntrouvable)).into_response();
    }
    if parties.method != Method::POST {
        return Erreur(Probleme::new(Code::MethodeNonPriseEnCharge)).into_response();
    }
    // Comme avant : le corps est lu (et refusé s'il n'est pas un objet JSON) avant de dire la route inconnue.
    match corps::objet(&parties.headers, corps, corps::LIMITE).await {
        Ok(_) => Erreur(Probleme::new(Code::RouteIntrouvable)).into_response(),
        Err(probleme) => Erreur(probleme).into_response(),
    }
}
