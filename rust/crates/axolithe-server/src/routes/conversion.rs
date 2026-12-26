//! La conversion d'un GGUF en un fichier que le moteur lit (`axolithe_models::conversion`), demandée par l'utilisateur sur
//! une version dite « à convertir » (`how: "convert"`). Le modèle choisi ne change pas : la version convertie se prend
//! ensuite comme une autre (`POST /api/generation/models/version`).

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axolithe_core::evenements::{Fil, Genre};
use axolithe_core::{Code, Probleme};
use axolithe_engines::python::MoteurPython;
use axolithe_models::conversion::{Conversions, Etat as EtatConversion};
use axolithe_models::telechargements::EtatTache;
use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use serde_json::Value;

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/generation/conversion", route_get(lire).post(commencer))
        .route("/api/generation/conversion/cancel", route_post(arreter))
}

/// Les conversions de cette instance : faites par le Python du moteur, dites sur le fil.
pub fn construire(donnees: &Path, moteur: &MoteurPython, fil: Arc<Fil>) -> Conversions {
    let moteur = moteur.clone();
    Conversions::new(
        Arc::new(move |source, sortie, annulation| {
            let moteur = moteur.clone();
            Box::pin(async move { moteur.convertir(&source, &sortie, annulation).await })
        }),
        Arc::new(axolithe_core::disque::place),
        donnees.join("conversion.json"),
        move |etat| {
            fil.publier(Genre::Conversion, vue(etat));
        },
    )
}

fn vue(etat: &EtatConversion) -> Value {
    serde_json::to_value(etat).unwrap_or(Value::Null)
}

async fn lire(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &vue(&etat.conversions.etat())))
}

async fn arreter(State(etat): State<Etat>) -> Resultat {
    etat.conversions.arreter();
    Ok(json(StatusCode::OK, &vue(&etat.conversions.etat())))
}

/// `POST /api/generation/conversion` `{workflowId, path}` : le fichier est l'une des versions qu'Axolithe a trouvées pour ce
/// modèle, jamais un chemin quelconque.
async fn commencer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    if etat.arret.est_annulee() {
        return Err(Probleme::new(Code::ApplicationFermeture).into());
    }
    let texte = |cle: &str| {
        demande
            .get(cle)
            .and_then(Value::as_str)
            .filter(|texte| !texte.is_empty())
            .map(str::to_string)
    };
    let (Some(id), Some(chemin)) = (texte("workflowId"), texte("path").map(PathBuf::from)) else {
        return Err(Probleme::new(Code::VersionInvalide).into());
    };
    super::catalogue::rafraichir(&etat).await?;
    let suivi = etat.clone();
    let dit = id.clone();
    let pieces = super::catalogue::hors_du_fil(move || {
        let livre = suivi
            .catalogue
            .livre(&dit)
            .ok_or_else(|| Probleme::new(Code::ModeleNonFourni))?;
        suivi.catalogue.versions.a_convertir(&livre, &chemin)
    })
    .await?;
    if !pieces.is_empty() && !etat.moteur_python.a_un_python() {
        return Err(Probleme::new(Code::ConversionSansMoteur).into());
    }
    let reserve = pieces.first().map_or(0, |piece| a_telecharger(&etat, &piece.vers));
    let commencee = etat.conversions.commencer(&id, pieces, reserve)?;
    Ok(json(StatusCode::ACCEPTED, &vue(&commencee)))
}

/// Ce qu'un téléchargement en cours doit encore écrire sur le disque de `cible`.
fn a_telecharger(etat: &Etat, cible: &Path) -> u64 {
    let tache = etat.modeles.telechargements.etat();
    if tache.state != EtatTache::Running {
        return 0;
    }
    let disque = |chemin: &Path| match chemin.components().next() {
        Some(Component::Prefix(prefixe)) => Some(prefixe.as_os_str().to_ascii_lowercase()),
        Some(_) | None => None,
    };
    let modeles = etat
        .modeles
        .dossiers
        .read()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .dossier_des_modeles();
    if disque(&modeles) == disque(cible) {
        tache.total.saturating_sub(tache.received)
    } else {
        0
    }
}
