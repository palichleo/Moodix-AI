//! L'agent vu de la page, hors d'un tour : `GET /api/agent?project=…` (la capacité allumée ou non, le Workspace du
//! projet, le réglage général des accords et ceux retenus pour le projet), `POST /api/agent/workspace` (`{project,
//! path}` : le dossier choisi, ou `null` pour tout l'ordinateur), `POST /api/agent/settings` (`{accords}` :
//! `demander`, `tout`, `rien`) et `POST /api/agent/accords/forget` (`{project, genre, commande}`). Le Workspace et
//! les accords retenus sont gardés avec le projet : toutes ses conversations les partagent. Aucune route ne retient un
//! accord : seule la réponse de l'utilisateur à une demande le fait (`tours/{id}/reponse`).

use std::collections::HashMap;
use std::path::Path;

use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use moodix_boucle::accords::Reglage;
use moodix_core::{Code, Probleme};
use moodix_outils::Workspace;
use moodix_store::accords::{self, Retenu};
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
        .route("/api/agent/settings", route_post(regler))
        .route("/api/agent/accords/forget", route_post(oublier))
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
    let (dossier, retenus) = etat
        .base
        .faire(move |connexion| {
            Ok((
                projets::workspace(connexion, &projet)?,
                accords::liste(connexion, &projet)?,
            ))
        })
        .await?;
    let workspace = dossier.map(|dossier| {
        let chemin = Path::new(&dossier);
        let nom = chemin
            .file_name()
            .map(|nom| nom.to_string_lossy().into_owned())
            .unwrap_or_else(|| dossier.clone());
        json!({ "path": dossier, "name": nom, "exists": chemin.is_dir() })
    });
    Ok(json!({
        "agent": allumee(reglage.as_ref()),
        "workspace": workspace,
        "accords": Reglage::lu(reglage.as_ref()).mot(),
        "retenus": retenus.iter().map(Retenu::json).collect::<Vec<_>>(),
    }))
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

/// Le réglage général des accords, écrit avec le reste du réglage `agent` (ses autres clés gardées).
async fn regler(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let mut reglage = reglages::lire(&etat.base, Cle::Agent)
        .await?
        .and_then(|reglage| reglage.as_object().cloned())
        .unwrap_or_default();
    if let Some(valeur) = entree.get("accords") {
        let accords = valeur
            .as_str()
            .and_then(Reglage::depuis)
            .ok_or_else(|| Probleme::new(Code::AgentReglageInvalide))?;
        reglage.insert("accords".into(), json!(accords.mot()));
    }
    reglages::ecrire(&etat.base, Cle::Agent, &Value::Object(reglage)).await?;
    let projet = projet_de(entree.get("project"))?;
    Ok(json(StatusCode::OK, &vue(&etat, projet).await?))
}

/// Un accord retenu pour le projet, oublié : il sera demandé de nouveau.
async fn oublier(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let projet = projet_de(entree.get("project"))?;
    let retenu = Retenu::depuis(
        entree.get("genre").and_then(Value::as_str).unwrap_or_default(),
        entree.get("commande").and_then(Value::as_str).unwrap_or_default(),
    )
    .ok_or_else(|| Probleme::new(Code::AgentReglageInvalide))?;
    {
        let projet = projet.clone();
        etat.base
            .faire(move |connexion| accords::oublier(connexion, &projet, &retenu))
            .await?;
    }
    Ok(json(StatusCode::OK, &vue(&etat, projet).await?))
}
