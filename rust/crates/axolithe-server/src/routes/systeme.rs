//! Le serveur lui-même : qui répond (`/api/bootstrap`), son état (`/api/status`), son arrêt (`/api/shutdown`) et
//! le fil d'événements (`/api/events`, nouveau : rust/ARCHITECTURE.md, « Le fil d'événements »).

use std::collections::HashMap;
use std::convert::Infallible;
use std::time::Duration;

use axolithe_core::evenements::{Genre, Recu};
use axolithe_core::file::Genre as TravailFile;
use axolithe_core::{Code, Probleme};
use axolithe_engines::etat::EtatModele;
use axolithe_store::reglages::{self, Cle};
use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::routing::{get as route_get, post as route_post};
use futures_util::stream;
use serde_json::{Map, Value, json};

use crate::controle::DemandeDeRelance;
use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/bootstrap", route_get(bootstrap))
        .route("/api/status", route_get(status))
        .route("/api/shutdown", route_post(shutdown))
        .route("/api/lifecycle", route_get(cycle_de_vie))
        .route("/api/relaunch", route_post(relancer))
        .route("/api/events", route_get(evenements))
}

/// Ce que l'ancien serveur disait de son système (`process.platform`), que la page lit.
fn plateforme() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        autre => autre,
    }
}

/// L'état que `/api/status` donne : le modèle de chat, la création en cours, le moteur des créations, le dossier des
/// modèles s'il manque (lu en mémoire : rien ici ne touche le disque).
pub fn statut(etat: &Etat) -> Value {
    // Un modèle distant choisi : prêt dès qu'il l'est, occupé pendant une réponse ; sinon le modèle local.
    let occupe = etat
        .file
        .en_cours()
        .iter()
        .any(|(genre, _)| matches!(genre, TravailFile::ReponseChat | TravailFile::DemandeChat));
    let distant = etat.distants.modele.statut(occupe);
    let mut statut = match distant
        .map(Ok)
        .unwrap_or_else(|| serde_json::to_value(etat.moteurs.chat.etat()))
    {
        Ok(Value::Object(objet)) => objet,
        Ok(_) | Err(_) => Map::new(),
    };
    // La création qui tient la carte (`runtime.active ? runtime.status() : null`), ou celle d'un service distant.
    let creation = if etat.createur.active() {
        etat.createur.etat_dit(false)
    } else {
        etat.distant.travail().filter(|t| {
            !matches!(
                t.get("state").and_then(Value::as_str),
                Some("done" | "error" | "cancelled") | None
            )
        })
    };
    statut.insert("toolJob".into(), creation.unwrap_or(Value::Null));
    statut.insert(
        "runner".into(),
        serde_json::to_value(etat.moteur_python.etat()).unwrap_or(Value::Null),
    );
    statut.insert("modelsFolderMissing".into(), etat.dossier_modeles.manquant().into());
    Value::Object(statut)
}

async fn status(State(etat): State<Etat>) -> Response {
    json(StatusCode::OK, &statut(&etat))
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
                "controlled": etat.controle.tenu(),
                "token": etat.jeton,
                "status": statut,
                "version": axolithe_core::VERSION,
                "updateNonce": crate::routes::installation::jeton_de_relance(),
                "updating": crate::routes::installation::en_cours(&etat),
                "pid": std::process::id(),
            }),
        ));
    }
    let config = crate::routes::moteurs::config(&etat).await?.en_json();
    let instructions = reglage_ou(&etat, Cle::Consignes, || json!("")).await?;
    let preferences = reglage_ou(&etat, Cle::Preferences, || json!({ "saveHistory": true })).await?;
    let generation = crate::routes::catalogue::config(
        axolithe_store::reglages::lire(&etat.base, Cle::Generation)
            .await?
            .as_ref(),
    );
    // Une liste de LLM illisible n'en montre aucun, et le dit : la page s'ouvre quand même.
    let (llm, avertissement) = crate::routes::modeles::llm_enregistres(&etat).await;
    let nom_du_modele = crate::routes::modeles::nom_du_llm(&llm, &config);
    let moteur = statut.get("runner").cloned().unwrap_or(Value::Null);
    Ok(json(
        StatusCode::OK,
        &json!({
            "application": "atelier-local",
            "installationId": etat.installation,
            "sourceRevision": etat.revision,
            "controlled": etat.controle.tenu(),
            "token": etat.jeton,
            "config": config,
            "instructions": instructions,
            "models": llm,
            "modelName": nom_du_modele,
            "preferences": preferences,
            "status": statut,
            "generation": generation,
            "runner": moteur,
            "platform": plateforme(),
            "warning": avertissement,
            "version": axolithe_core::VERSION,
            "updateNonce": crate::routes::installation::jeton_de_relance(),
            "updating": crate::routes::installation::en_cours(&etat),
            // La boucle de l’agent est conduite ici : la page prend le chemin des tours (ARCHITECTURE.md § 7).
            "tours": true,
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
        if etat.llama.installation_en_cours() {
            return Err(Probleme::new(Code::LlamaAvantRelance).into());
        }
        if occupe(&etat).await {
            return Err(Probleme::new(Code::OperationEnCoursRelance).into());
        }
        // Celui qui le remplace le relance : la fenêtre attendra le serveur suivant au lieu de se fermer.
        etat.controle.annoncer_relance();
    }
    let arret = etat.arret.clone();
    // La réponse part avant que le serveur ne s'arrête.
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        arret.annuler();
    });
    Ok(json(StatusCode::ACCEPTED, &json!({ "stopping": true })))
}

/// Les travaux de la file qu'un arrêt couperait. Pas ce que personne ne voit et qui se refait au lancement suivant : un message
/// que la mémoire lit, ce que le modèle lit d'avance.
fn a_finir(etat: &Etat) -> Vec<TravailFile> {
    let genres = etat.file.en_cours().into_iter().map(|(genre, _)| genre);
    genres
        .filter(|genre| !matches!(genre, TravailFile::Memoire | TravailFile::Debut))
        .collect()
}

/// Quelque chose tourne qu'une relance couperait : un travail de la file, une réponse d'Axolithe (une commande de l'agent
/// comprise, que la file ne connaît pas), un modèle qui se charge ou s'arrête.
pub(crate) async fn occupe(etat: &Etat) -> bool {
    !a_finir(etat).is_empty()
        || matches!(
            etat.moteurs.chat.etat_seul(),
            EtatModele::Loading | EtatModele::Stopping
        )
        || etat.boucle().travaille(None).await
}

/// Le flux de qui conduit le serveur (la fenêtre) : voir `controle.rs`.
async fn cycle_de_vie(State(etat): State<Etat>) -> Resultat {
    let corps = etat.controle.prendre()?;
    let mut reponse = Response::new(corps);
    let entetes = reponse.headers_mut();
    entetes.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/x-ndjson"));
    entetes.insert("x-accel-buffering", HeaderValue::from_static("no"));
    Ok(reponse)
}

/// Recharge les fichiers de ce dossier (`always` : « Redémarrer », même s'ils n'ont pas changé) : `axolithe relancer`,
/// lancé à part, attend que ce serveur ne fasse plus rien, l'arrête et lance le suivant ; s'il ne le peut pas, ce
/// serveur reste. La page attend un nouveau jeton puis se recharge.
async fn relancer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (parties, corps) = requete.into_parts();
    let demande = corps::objet(&parties.headers, corps, corps::LIMITE).await?;
    if etat.llama.installation_en_cours() {
        return Err(Probleme::new(Code::LlamaAvantRelance).into());
    }
    let toujours = demande.get("always") == Some(&Value::Bool(true));
    // « Redémarrer » arrête les agents en fond, la page l'a demandé avant ; pas quand autre chose le retient.
    let retenu = etat.arret.est_annulee()
        || a_finir(&etat).iter().any(|genre| *genre != TravailFile::ReponseChat)
        || etat.boucle().repond(None).await;
    if toujours && !retenu {
        etat.boucle().arreter_ceux_en_fond(|_, _| true).await;
    }
    if retenu || occupe(&etat).await {
        return Err(Probleme::new(Code::RelanceOccupee).into());
    }
    if !toujours {
        let page = etat.dossiers.page.clone();
        let actuelle = tokio::task::spawn_blocking(move || crate::page::Page::lire(&page))
            .await
            .map_err(Probleme::interne)??;
        if crate::serveur::revision(&actuelle) == etat.revision {
            return Err(Probleme::new(Code::RienARecharger).into());
        }
    }
    // « Redémarrer » garde la conversation, son brouillon et ses images pour la page qui viendra, comme une mise à
    // jour ; une session refusée ou trop lourde n'est pas gardée : la page repart de l'historique.
    if toujours
        && let Some(session) = demande.get("session")
        && let Ok(session) = axolithe_store::session_maj::normaliser(session)
        && let Err(probleme) = crate::routes::installation::garder_la_session(&etat, session, true).await
    {
        tracing::info!("session de « Redémarrer » non gardée : {probleme}");
    }
    let relance = DemandeDeRelance {
        port: etat.port,
        dossiers: etat.dossiers.clone(),
        redemarrer: toujours,
        controle: etat.controle.regles().pour_une_fenetre || etat.controle.tenu(),
    };
    let relanceur = etat.controle.regles().relanceur.clone();
    relanceur.lancer(&relance).map_err(Probleme::interne)?;
    Ok(json(StatusCode::ACCEPTED, &json!({ "relaunching": true })))
}

/// Ce qui suit le lancement : un serveur lancé pour une fenêtre s'arrête si aucune ne le prend, et démarre le modèle
/// de chat local enregistré ; un modèle distant choisi attend qu'on l'appelle, et le modèle local n'est pas démarré.
pub fn au_lancement(etat: &Etat) {
    etat.controle.surveiller_le_debut();
    if !etat.controle.regles().pour_une_fenetre {
        return;
    }
    let lui = etat.clone();
    tokio::spawn(async move {
        let config = match crate::routes::moteurs::config(&lui).await {
            Ok(config) => config,
            Err(probleme) => return tracing::warn!("démarrage automatique du modèle : {probleme}"),
        };
        if config.engine_path.is_empty() || config.model_path.is_empty() || !crate::routes::cartes::local(&lui) {
            return;
        }
        // Personne n'a rien demandé : le premier message l'ouvrira.
        if lui.moteurs.chat.demanderait_windows() {
            return;
        }
        if let Err(probleme) = lui
            .moteurs
            .chat
            .demarrer(axolithe_engines::llama::Lancement::depuis(&config))
            .await
        {
            tracing::warn!("démarrage automatique du modèle : {probleme}");
        }
    });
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

/// Dit l'état sur le fil : au lancement, puis à chaque changement du moteur Python (les autres moteurs suivront).
pub fn dire_statut(etat: &Etat) {
    etat.fil.publier(Genre::Etat, statut(etat));
}
