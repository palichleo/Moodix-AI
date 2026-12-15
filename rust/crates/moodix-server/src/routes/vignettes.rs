//! Les vignettes des créations (`moodix_store::vignettes`), servies à la page (`/media/thumbs/…?key=&v=`).
//!
//! Les recevoir (`/api/gallery/thumbnail`, `/api/gallery/thumbnail-colors`) demande de savoir que la sortie existe et
//! quelle création couvre une conversation : elles attendent les prises (`routes/donnees.rs`), qui appelleront
//! `vignettes::ecrire` et `vignettes::peindre`, et feront l'adresse d'une vignette (`thumbUrl` :
//! `cle_media(secret, "<conversation>/<création>/<sortie>", "thumb")` et `&v=` + `vignettes::version_dans_l_adresse`).

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, RawQuery, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::get as route_get;
use moodix_core::{Code, Probleme};
use moodix_store::vignettes;

use crate::etat::Etat;
use crate::fichier_servi::cle_donnee;
use crate::inventaire::{Domaine::Donnees, RouteConnue, post};
use crate::reponse::Resultat;
use crate::securite::cle_media_valide;

pub fn routes() -> Router<Etat> {
    Router::new().route("/media/thumbs/{conversation}/{creation}/{sortie}", route_get(servir))
}

/// Les routes de ce domaine pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    post("/api/gallery/thumbnail", Donnees, 2),
    post("/api/gallery/thumbnail-colors", Donnees, 2),
];

fn identifiant_d_adresse(texte: &str) -> bool {
    texte.len() == 36
        && texte
            .bytes()
            .all(|octet| octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet) || octet == b'-')
}

async fn servir(
    State(etat): State<Etat>,
    Path((conversation, creation, sortie)): Path<(String, String, String)>,
    RawQuery(requete): RawQuery,
) -> Resultat {
    let sortie_lisible = (1..=3).contains(&sortie.len()) && sortie.bytes().all(|octet| octet.is_ascii_digit());
    if !identifiant_d_adresse(&conversation) || !identifiant_d_adresse(&creation) || !sortie_lisible {
        return Err(Probleme::new(Code::PageIntrouvable).into());
    }
    let partie = format!("{conversation}/{creation}/{sortie}");
    cle_media_valide(&etat.secret_medias, cle_donnee(requete.as_deref()), &partie, "thumb")?;
    let cle = vignettes::cle(&conversation, &creation, &sortie)?;
    let octets = vignettes::lire(&etat.base, &etat.dossiers.donnees, &cle).await?;
    let longueur = octets.len();
    let mut reponse = Response::new(Body::from(octets));
    *reponse.status_mut() = StatusCode::OK;
    let entetes = reponse.headers_mut();
    entetes.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/jpeg"));
    entetes.insert(header::CONTENT_LENGTH, HeaderValue::from(longueur));
    // Écrite une fois et jamais changée : le navigateur la garde.
    entetes.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    Ok(reponse)
}
