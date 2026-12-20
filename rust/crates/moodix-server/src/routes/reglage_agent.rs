//! L'agent vu de la page, hors d'un tour : `GET /api/agent?project=…` (la capacité allumée ou non, le Workspace du
//! projet) et `POST /api/agent/workspace` (`{project, path}` : le dossier choisi, ou `null` pour tout l'ordinateur).
//! Le Workspace est gardé avec le projet (`moodix_store::projets`) : toutes ses conversations le partagent.

use std::collections::HashMap;
use std::path::Path;

use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use moodix_core::{Code, Probleme};
use moodix_outils::Workspace;
use moodix_store::projets;
use moodix_store::reglages::{self, Cle};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::tours::outils_d_agent::allumee;

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/agent", route_get(lire))
        .route("/api/agent/workspace", route_post(choisir_workspace))
}

async fn objet(requete: Request) -> Result<Map<String, Value>, Probleme> {
    let (parties, corps_) = requete.into_parts();
    corps::objet(&parties.headers, corps_, corps::LIMITE).await
}

/// Le projet nommé (`inbox` ou un UUID) ; rien : « Sans projet ».
fn projet_de(valeur: Option<&Value>) -> Result<String, Probleme> {
    match valeur {
        None | Some(Value::Null) => Ok(projets::INBOX.to_string()),
        Some(valeur) => projets::verifier_id(Some(valeur)),
    }
}

/// Ce que la page montre de l'agent pour le projet `projet`.
async fn vue(etat: &Etat, projet: String) -> Result<Value, Probleme> {
    let reglage = reglages::lire(&etat.base, Cle::Agent).await?;
    let dossier = etat
        .base
        .faire(move |connexion| projets::workspace(connexion, &projet))
        .await?;
    let workspace = dossier.map(|dossier| {
        let chemin = Path::new(&dossier);
        let nom = chemin
            .file_name()
            .map(|nom| nom.to_string_lossy().into_owned())
            .unwrap_or_else(|| dossier.clone());
        json!({ "path": dossier, "name": nom, "exists": chemin.is_dir() })
    });
    Ok(json!({ "agent": allumee(reglage.as_ref()), "workspace": workspace }))
}

async fn lire(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let projet = projet_de(question.get("project").map(|p| json!(p)).as_ref())?;
    Ok(json(StatusCode::OK, &vue(&etat, projet).await?))
}

async fn choisir_workspace(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let projet = projet_de(entree.get("project"))?;
    // Un dossier qui existe, gardé tel que le disque le nomme ; rien : tout l'ordinateur.
    let dossier = match entree.get("path") {
        None | Some(Value::Null) => None,
        Some(Value::String(texte)) if texte.trim().is_empty() => None,
        Some(Value::String(texte)) => {
            let workspace = Workspace::dossier(Path::new(texte.trim()))?;
            workspace.racine().map(|racine| racine.to_string_lossy().into_owned())
        }
        Some(_) => return Err(Probleme::new(Code::AgentReglageInvalide).into()),
    };
    {
        let projet = projet.clone();
        etat.base
            .faire(move |connexion| projets::choisir_workspace(connexion, &projet, dossier.as_deref()))
            .await?;
    }
    Ok(json(StatusCode::OK, &vue(&etat, projet).await?))
}
