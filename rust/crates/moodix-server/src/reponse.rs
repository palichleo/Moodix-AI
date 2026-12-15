//! Les réponses : du JSON comme l'ancien serveur l'écrivait (`application/json; charset=utf-8`), et les erreurs
//! dites par leur code et leur phrase.

use axum::body::Body;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use moodix_core::Probleme;
use serde::Serialize;

pub const TYPE_JSON: &str = "application/json; charset=utf-8";

/// `valeur` en JSON, avec le statut `statut`.
pub fn json(statut: StatusCode, valeur: &impl Serialize) -> Response {
    match serde_json::to_vec(valeur) {
        Ok(octets) => {
            let mut reponse = Response::new(Body::from(octets));
            *reponse.status_mut() = statut;
            reponse
                .headers_mut()
                .insert(header::CONTENT_TYPE, HeaderValue::from_static(TYPE_JSON));
            reponse
        }
        Err(erreur) => Erreur(Probleme::interne(erreur)).into_response(),
    }
}

/// Une erreur dite à la page. Le détail d'une erreur inattendue va au journal, jamais dans la réponse.
#[derive(Debug)]
pub struct Erreur(pub Probleme);

impl From<Probleme> for Erreur {
    fn from(probleme: Probleme) -> Self {
        Erreur(probleme)
    }
}

impl IntoResponse for Erreur {
    fn into_response(self) -> Response {
        let probleme = self.0;
        if probleme.statut >= 500 && probleme.statut != 501 {
            tracing::error!("{probleme}");
        } else if let Some(cause) = probleme.cause_journal() {
            tracing::debug!("{} : {cause}", probleme.code.cle());
        }
        let statut = StatusCode::from_u16(probleme.statut).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        json(statut, &probleme.corps())
    }
}

pub type Resultat<T = Response> = Result<T, Erreur>;
