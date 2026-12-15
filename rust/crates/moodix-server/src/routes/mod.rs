//! L'assemblage des routes : celles de chaque domaine, puis ce qu'aucune ne prend (la page, les routes pas encore
//! portées, les refus de l'ancien serveur), le tout derrière le garde de sécurité.

mod agent;
mod bobines;
pub mod capacites;
pub mod catalogue;
mod cloud;
pub mod creation;
pub mod distants;
pub mod donnees;
// Seulement pour le contrôle d'interface : absentes du programme livré.
#[cfg(debug_assertions)]
mod essai;
pub mod exports;
pub mod installation;
pub mod llama;
pub mod machine;
pub mod maquette;
pub mod medias;
pub mod modeles;
pub mod moteur_python;
pub mod moteurs;
mod references;
pub mod systeme;
pub mod tours;
mod vignettes;

use axum::Router;
use axum::middleware;

use crate::etat::Etat;
use crate::inventaire::{RouteConnue, ailleurs};
use crate::securite::garde;

pub fn routeur(etat: Etat) -> Router {
    let routes = Router::new()
        .merge(systeme::routes())
        .merge(donnees::routes())
        .merge(references::routes())
        .merge(bobines::routes())
        .merge(vignettes::routes())
        .merge(machine::routes())
        .merge(llama::routes())
        .merge(modeles::routes())
        .merge(capacites::routes())
        .merge(moteurs::routes())
        .merge(catalogue::routes())
        .merge(moteur_python::routes())
        .merge(creation::routes())
        .merge(maquette::routes())
        .merge(cloud::routes())
        .merge(agent::routes())
        .merge(tours::routes())
        .merge(distants::routes())
        .merge(medias::routes())
        .merge(exports::routes())
        .merge(installation::routes());
    #[cfg(debug_assertions)]
    let routes = routes.merge(essai::routes());
    routes
        .fallback(ailleurs)
        .layer(middleware::from_fn_with_state(etat.clone(), onglet_vu))
        .layer(middleware::from_fn_with_state(etat.clone(), garde))
        .with_state(etat)
}

/// Toutes les routes de l'ancien serveur pas encore portées.
pub fn non_portees() -> impl Iterator<Item = RouteConnue> {
    [
        systeme::NON_PORTEES,
        donnees::NON_PORTEES,
        bobines::NON_PORTEES,
        vignettes::NON_PORTEES,
        machine::NON_PORTEES,
        llama::NON_PORTEES,
        modeles::NON_PORTEES,
        moteurs::NON_PORTEES,
        creation::NON_PORTEES,
        cloud::NON_PORTEES,
        agent::NON_PORTEES,
        medias::NON_PORTEES,
        installation::NON_PORTEES,
    ]
    .into_iter()
    .flatten()
    .copied()
}

/// L'onglet qui a lancé la création parle (`X-Moodix-Tab`, à chaque demande de la page) : il est là, et aucun autre ne
/// reprend la création (`runtime.seen`).
async fn onglet_vu(
    axum::extract::State(etat): axum::extract::State<Etat>,
    requete: axum::extract::Request,
    suite: middleware::Next,
) -> axum::response::Response {
    if requete.uri().path().starts_with("/api/") {
        etat.createur.vu(&creation::onglet(requete.headers()));
    }
    suite.run(requete).await
}
