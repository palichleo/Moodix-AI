//! Le serveur lui-même : qui répond (`/api/bootstrap`), son état (`/api/status`), son arrêt (`/api/shutdown`) et
//! le fil d'événements (`/api/events`, nouveau : rust/ARCHITECTURE.md, « Le fil d'événements »).
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use std::collections::HashMap;
use std::convert::Infallible;
use std::path::Path;
use std::time::Duration;

use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::routing::{get as route_get, post as route_post};
use futures_util::stream;
use moodix_core::evenements::{Genre, Recu};
use moodix_core::{Code, Probleme};
use moodix_create::reglages::ReglagesGeneration;
use moodix_engines::etat::EtatModeleChat;
use moodix_engines::python::etat::EtatMoteurCreation;
use moodix_engines::reglages::ConfigLlm;
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::inventaire::{Domaine::Serveur, RouteConnue, get, post};
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/bootstrap", route_get(bootstrap))
        .route("/api/status", route_get(status))
        .route("/api/shutdown", route_post(shutdown))
        .route("/api/events", route_get(evenements))
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    // Le lanceur et la fenêtre d'aujourd'hui ; le programme unique les remplace (étape 8).
    get("/api/lifecycle", Serveur, 8),
    post("/api/relaunch", Serveur, 8),
];

/// Ce que l'ancien serveur disait de son système (`process.platform`), que la page lit.
fn plateforme() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        autre => autre,
    }
}

/// L'état que `/api/status` donne : le modèle de chat, la création en cours, le moteur des créations.
pub fn statut(_etat: &Etat) -> Value {
    // Rien n'est lancé tant que les moteurs (étape 4) et la création (étape 5) ne sont pas portés.
    let mut statut = match serde_json::to_value(EtatModeleChat::arrete()) {
        Ok(Value::Object(objet)) => objet,
        Ok(_) | Err(_) => Map::new(),
    };
    statut.insert("toolJob".into(), Value::Null);
    statut.insert(
        "runner".into(),
        serde_json::to_value(EtatMoteurCreation::arrete()).unwrap_or(Value::Null),
    );
    Value::Object(statut)
}

async fn status(State(etat): State<Etat>) -> Response {
    json(StatusCode::OK, &statut(&etat))
}

/// Le nom du dossier d'un modèle (`modelFolderName`) : ce que la page montre d'un modèle qu'aucune ligne ne nomme.
fn dossier_du_modele(chemin: &str) -> String {
    if chemin.is_empty() {
        return String::new();
    }
    Path::new(chemin)
        .parent()
        .and_then(Path::file_name)
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default()
}

async fn reglage_ou(etat: &Etat, cle: Cle, defaut: impl FnOnce() -> Value) -> Result<Value, Probleme> {
    Ok(reglages::lire(&etat.base, cle).await?.unwrap_or_else(defaut))
}

/// Qui répond sur ce port, et tout ce que la page lit à son ouverture.
async fn bootstrap(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let statut = statut(&etat);
    if question.get("brief").map(String::as_str) == Some("1") {
        return Ok(json(
            StatusCode::OK,
            &json!({
                "application": "atelier-local",
                "installationId": etat.installation,
                "sourceRevision": etat.revision,
                "controlled": false,
                "token": etat.jeton,
                "status": statut,
                "version": moodix_core::VERSION,
                "updateNonce": "",
                "updating": false,
                "pid": std::process::id(),
            }),
        ));
    }
    let config = reglage_ou(&etat, Cle::Config, || {
        serde_json::to_value(ConfigLlm::default()).unwrap_or_default()
    })
    .await?;
    let instructions = reglage_ou(&etat, Cle::Consignes, || json!("")).await?;
    let preferences = reglage_ou(&etat, Cle::Preferences, || json!({ "saveHistory": true })).await?;
    let generation = reglage_ou(&etat, Cle::Generation, || {
        serde_json::to_value(ReglagesGeneration::default()).unwrap_or_default()
    })
    .await?;
    // « Vos LLM » viennent avec l'étape 3 : aucun n'est encore enregistré dans cette base.
    let nom_du_modele = dossier_du_modele(config.get("modelPath").and_then(Value::as_str).unwrap_or_default());
    let moteur = statut.get("runner").cloned().unwrap_or(Value::Null);
    Ok(json(
        StatusCode::OK,
        &json!({
            "application": "atelier-local",
            "installationId": etat.installation,
            "sourceRevision": etat.revision,
            "controlled": false,
            "token": etat.jeton,
            "config": config,
            "instructions": instructions,
            "models": [],
            "modelName": nom_du_modele,
            "preferences": preferences,
            "status": statut,
            "generation": generation,
            "runner": moteur,
            "platform": plateforme(),
            "warning": "",
            "version": moodix_core::VERSION,
            "updateNonce": "",
            "updating": false,
        }),
    ))
}

/// L'arrêt, demandé par la fenêtre ou le lanceur. `onlyIfIdle` : seulement si c'est bien cette instance et que
/// rien ne tourne.
async fn shutdown(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (parties, corps) = requete.into_parts();
    let demande = corps::objet(&parties.headers, corps, corps::LIMITE).await?;
    if demande.get("onlyIfIdle") == Some(&Value::Bool(true)) {
        let la_meme = demande.get("installationId").and_then(Value::as_str) == Some(etat.installation.as_str())
            && demande.get("sourceRevision").and_then(Value::as_str) == Some(etat.revision.as_str());
        if !la_meme {
            return Err(Probleme::new(Code::InstanceChangee).into());
        }
        if !etat.file.en_cours().is_empty() {
            return Err(Probleme::new(Code::OperationEnCoursRelance).into());
        }
    }
    let arret = etat.arret.clone();
    // La réponse part avant que le serveur ne s'arrête.
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        arret.annuler();
    });
    Ok(json(StatusCode::ACCEPTED, &json!({ "stopping": true })))
}

/// Le dernier événement vu par la page : `Last-Event-ID`, ou `?depuis=`.
fn depuis(entetes: &HeaderMap, question: &HashMap<String, String>) -> Option<u64> {
    entetes
        .get("last-event-id")
        .and_then(|valeur| valeur.to_str().ok())
        .or_else(|| question.get("depuis").map(String::as_str))
        .and_then(|valeur| valeur.trim().parse().ok())
}

/// Le fil d'événements : `bonjour` (ce lancement, le dernier numéro), puis chaque événement avec son numéro, ou
/// `trou` quand la page doit tout relire.
async fn evenements(
    State(etat): State<Etat>,
    entetes: HeaderMap,
    Query(question): Query<HashMap<String, String>>,
) -> Sse<impl futures_util::Stream<Item = Result<Event, Infallible>>> {
    let suite = etat.fil.suivre(depuis(&entetes, &question));
    let bonjour = Event::default()
        .event("bonjour")
        .data(json!({ "lancement": etat.fil.lancement(), "dernier": etat.fil.dernier() }).to_string());
    let arret = etat.arret.clone();
    let flux = stream::unfold(
        (Some(bonjour), suite, arret),
        |(premier, mut suite, arret)| async move {
            if let Some(bonjour) = premier {
                return Some((Ok(bonjour), (None, suite, arret)));
            }
            let evenement = tokio::select! {
                recu = suite.prochain() => match recu {
                    Recu::Evenement(evenement) => Event::default()
                        .id(evenement.numero.to_string())
                        .event(evenement.genre.nom())
                        .data(evenement.donnees.to_string()),
                    Recu::Trou => Event::default().event("trou").data("{}"),
                },
                () = arret.annulee() => return None,
            };
            Some((Ok(evenement), (None, suite, arret)))
        },
    );
    Sse::new(flux).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)).text("keepalive"))
}

/// Dit l'état sur le fil (au lancement ; ensuite à chaque changement, quand les moteurs seront portés).
pub fn dire_statut(etat: &Etat) {
    etat.fil.publier(Genre::Etat, statut(etat));
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_dossier_du_modele_est_celui_de_son_fichier() {
        assert_eq!(dossier_du_modele(""), "");
        let chemin = Path::new("modeles").join("Qwen3.5-9B").join("modele.gguf");
        assert_eq!(dossier_du_modele(&chemin.to_string_lossy()), "Qwen3.5-9B");
    }
}
