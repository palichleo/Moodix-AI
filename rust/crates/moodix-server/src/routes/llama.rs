//! llama.cpp et le LLM conseillé (étape 3, `moodix-models`) : les builds officiels installés par Moodix, la
//! version la plus récente, et « Conseillé pour votre carte ».
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use moodix_core::file::{Demande, Genre, Politique, Refus};
use moodix_core::{Code, Probleme};
use moodix_models::conseil::{self, Machine};
use moodix_models::llama::{Builds, Systeme, VERSIONS};
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::inventaire::{Domaine::Modeles, RouteConnue, post};
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/llama", route_get(etat_llama))
        .route("/api/llama/news", route_get(nouvelles))
        .route("/api/llama/check", route_post(verifier))
        .route("/api/llama/install", route_post(installer))
        .route("/api/llm/advice", route_get(conseil))
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    // Le téléchargement du LLM conseillé passe par celui des modèles (lib/model-downloads.mjs), porté ensuite.
    post("/api/llm/advice/download", Modeles, 3),
    post("/api/llm/advice/cancel", Modeles, 3),
];

/// Les builds de llama.cpp de ce serveur.
pub struct Llama {
    pub builds: Arc<Builds>,
    /// Une installation demandée et pas encore finie : une à la fois.
    en_cours: AtomicBool,
}

impl Llama {
    pub fn new(donnees: &std::path::Path) -> Self {
        Llama {
            builds: Builds::new(
                donnees.join("engines").join("llama.cpp"),
                VERSIONS.into(),
                Arc::new(Systeme),
            ),
            en_cours: AtomicBool::new(false),
        }
    }
}

async fn moteur(etat: &Etat) -> Result<String, Probleme> {
    Ok(reglages::lire(&etat.base, Cle::Config)
        .await?
        .and_then(|config| config.get("enginePath").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default())
}

/// Où en est l'installation, et si le moteur du chat est un des builds de Moodix.
async fn etat_llama(State(etat): State<Etat>) -> Resultat {
    let chemin = moteur(&etat).await?;
    let mut reponse = match etat.llama.builds.etat() {
        Value::Object(objet) => objet,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    reponse.insert("ours".into(), json!(etat.llama.builds.possede(&chemin)));
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}

/// Une version plus récente que celle en usage est-elle sortie ? (GitHub demandé au plus une fois par heure ; un
/// refus de GitHub est dit dans `error`, jamais comme un échec de la page.)
async fn nouvelles(State(etat): State<Etat>) -> Resultat {
    let chemin = moteur(&etat).await?;
    let notre = etat.llama.builds.possede(&chemin);
    let (offre, erreur) = match etat.llama.builds.verifier(false).await {
        Ok(offre) => (offre, String::new()),
        Err(probleme) => (Value::Null, probleme.texte()),
    };
    let installe = if notre {
        chemin
            .split(['\\', '/'])
            .find_map(|dossier| {
                let (build, genre) = dossier.split_once('-')?;
                let chiffres = build.strip_prefix(['b', 'B'])?;
                (!chiffres.is_empty() && chiffres.bytes().all(|o| o.is_ascii_digit()) && !genre.is_empty())
                    .then(|| build.to_string())
            })
            .unwrap_or_default()
    } else {
        String::new()
    };
    let premier = &offre["candidates"][0];
    Ok(json(
        StatusCode::OK,
        &json!({
            "engine": !chemin.is_empty(),
            "ours": notre,
            "installed": installe,
            "latest": offre["tag"].as_str().unwrap_or_default(),
            "label": premier["label"].as_str().unwrap_or_default(),
            "size": premier["size"].as_u64().unwrap_or(0),
            "error": erreur,
        }),
    ))
}

/// La version la plus récente et les builds qu'elle offre à cet ordinateur (GitHub demandé au plus une fois par
/// heure, sauf `again`).
async fn verifier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let encore = corps.get("again") == Some(&Value::Bool(true));
    Ok(json(StatusCode::OK, &etat.llama.builds.verifier(encore).await?))
}

/// Téléchargé, vérifié, décompressé et essayé en arrière-plan ; l'état dit où il en est.
async fn installer(State(etat): State<Etat>) -> Resultat {
    let active = matches!(
        etat.llama.builds.etat()["state"].as_str(),
        Some("checking" | "downloading" | "unpacking" | "trying" | "switching")
    );
    if active || etat.llama.en_cours.swap(true, Ordering::SeqCst) {
        return Err(Probleme::new(Code::LlamaInstallationEnCours).into());
    }
    let liberer = || etat.llama.en_cours.store(false, Ordering::SeqCst);
    let place = match etat
        .file
        .prendre(Demande::new(Genre::InstallationLlama, &[], false), Politique::SiLibre)
        .await
    {
        Ok(place) => place,
        Err(refus) => {
            liberer();
            return Err(match refus {
                Refus::Occupe { .. } | Refus::Annule => Probleme::new(Code::LlamaInstallationEnCours),
                Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
            }
            .into());
        }
    };
    let en_usage = match moteur(&etat).await {
        Ok(chemin) => chemin,
        Err(probleme) => {
            liberer();
            return Err(probleme.into());
        }
    };
    let lui = etat.clone();
    tokio::spawn(async move {
        let _fin = Liberer(lui.clone());
        // La place tenue jusqu'à la fin : l'arrêt et la relance attendent l'installation.
        let _place = place;
        // Le build en usage reste sur le disque quoi qu'il arrive : c'est celui où revenir.
        if let Ok(installe) = lui.llama.builds.installer(&en_usage).await
            && let Err(probleme) = mettre_en_service(&lui, &installe.chemin).await
        {
            lui.llama.builds.poser(&[
                ("state", json!("error")),
                ("step", json!("")),
                ("error", json!(probleme.texte())),
            ]);
        }
    });
    // Le temps que l'état passe à « checking » avant de le dire.
    tokio::time::sleep(Duration::from_millis(10)).await;
    Ok(json(StatusCode::ACCEPTED, &etat.llama.builds.etat()))
}

/// Rend la main à une prochaine installation quand celle-ci finit, même arrêtée en route.
struct Liberer(Etat);

impl Drop for Liberer {
    fn drop(&mut self) {
        self.0.llama.en_cours.store(false, Ordering::SeqCst);
    }
}

/// Le build gardé devient le moteur du chat. Aucun modèle ne tourne encore dans ce serveur : son chemin est écrit
/// dans les réglages. Le recharger sur le nouveau build et revenir à l'ancien s'il ne le lit pas : étape 4.
async fn mettre_en_service(etat: &Etat, chemin: &std::path::Path) -> Result<(), Probleme> {
    let mut config = match reglages::lire(&etat.base, Cle::Config).await? {
        Some(Value::Object(config)) => config,
        Some(_) | None => match serde_json::to_value(moodix_engines::reglages::ConfigLlm::default()) {
            Ok(Value::Object(config)) => config,
            Ok(_) | Err(_) => Map::new(),
        },
    };
    config.insert("enginePath".into(), json!(chemin.to_string_lossy()));
    reglages::ecrire(&etat.base, Cle::Config, &Value::Object(config)).await
}

/// « Conseillé pour votre carte » : rien (le bloc n'est pas montré), ou le modèle et sa version ici.
async fn conseil(State(etat): State<Etat>) -> Resultat {
    let modeles = crate::routes::machine::dossier_des_modeles(&etat).await?;
    let carte = etat
        .machine
        .direct
        .cartes()
        .await
        .iter()
        .map(|carte| carte.memory)
        .fold(None, |plus: Option<f64>, memoire| {
            Some(plus.map_or(memoire, |p| p.max(memoire)))
        });
    let machine = Machine {
        carte,
        ram: moodix_machine::direct::memoire_vive().0 as f64,
    };
    let table = conseil::table();
    let chemin = moteur(&etat).await?;
    // La version du moteur, demandée seulement si le modèle conseillé en exige une.
    let exigee = conseil::choix(&table, machine)
        .is_some_and(|(modele, _)| modele.get("minBuild").and_then(Value::as_u64).is_some());
    let version = if chemin.is_empty() || !exigee {
        None
    } else {
        moodix_machine::commande::executer(&chemin, &["--version"], &[], Duration::from_secs(15))
            .await
            .and_then(|reponse| moodix_models::profils::version_moteur(&reponse.sortie))
    };
    let vue = conseil::vue(&table, machine, &modeles, || version);
    // Le téléchargement du conseil passe par celui des modèles : rien en cours tant qu'il n'est pas porté.
    let travail = json!({ "state": "idle", "received": 0, "total": 0, "current": "", "error": "" });
    Ok(json(StatusCode::OK, &json!({ "advice": vue, "job": travail })))
}
