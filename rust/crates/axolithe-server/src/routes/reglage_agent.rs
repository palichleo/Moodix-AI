//! L'agent vu de la page, hors d'un tour : `GET /api/agent?project=…` (la capacité allumée ou non, le Workspace du
//! projet ou, sans lui dans le projet par défaut, le dossier d'où l'agent part (`travaux`), les niveaux réglés de chaque
//! fournisseur et les accords retenus pour le projet), `POST /api/agent/workspace`
//! (`{project, path}` : le dossier choisi, ou `null` pour tout l'ordinateur), `POST /api/agent/settings` (`{agent,
//! creation}` : les deux capacités, au moins une allumée ; `{fournisseur, niveau}` : le niveau d'un fournisseur,
//! `toujours-demander`, `workspace`, `tout-autoriser`), `POST
//! /api/agent/accords/forget` (`{project, genre, commande}`). `POST /api/agent/averti` (`{service,
//! path, images}`) retient ce que la page a dit d'un modèle distant (`avertis` dans la vue) : ce qu'il lit part chez ce
//! service, une fois par dossier et par service ; avec `images`, une copie réduite des créations aussi, une fois par
//! service (sans `path`, cela seul). Le Workspace et
//! les accords retenus sont gardés avec le projet : toutes ses conversations les partagent. Aucune route ne retient un
//! accord : seule la réponse de l'utilisateur à une demande le fait (`tours/{id}/reponse`).

use std::collections::HashMap;
use std::path::Path;

use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use axolithe_boucle::accords::Niveau;
use axolithe_core::{Code, Probleme};
use axolithe_outils::Workspace;
use axolithe_store::accords::{self, Retenu};
use axolithe_store::projets;
use axolithe_store::reglages::{self, Cle};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::tours::outils_d_agent::{allumee, creation_allumee, travaux};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/agent", route_get(lire))
        .route("/api/agent/workspace", route_post(choisir_workspace))
        .route("/api/agent/settings", route_post(regler))
        .route("/api/agent/accords/forget", route_post(oublier))
        .route("/api/agent/averti", route_post(averti))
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
    let par_defaut = projet == projets::INBOX;
    let (dossier, retenus) = etat
        .base
        .faire(move |connexion| {
            Ok((
                projets::workspace(connexion, &projet)?,
                accords::liste(connexion, &projet)?,
            ))
        })
        .await?;
    // Dans le projet par défaut sans Workspace, l'agent part du dossier de ses travaux.
    let travaux = (par_defaut && dossier.is_none()).then(|| travaux(etat));
    let workspace = dossier.map(|dossier| {
        let chemin = Path::new(&dossier);
        let nom = chemin
            .file_name()
            .map(|nom| nom.to_string_lossy().into_owned())
            .unwrap_or_else(|| dossier.clone());
        json!({ "path": dossier, "name": nom, "exists": chemin.is_dir() })
    });
    let mut vue = json!({
        "agent": allumee(reglage.as_ref()),
        "creation": creation_allumee(reglage.as_ref()),
        "workspace": workspace,
        // Les niveaux réglés ; un fournisseur absent est à son défaut (la page le sait : `autorisations.mjs`).
        "niveaux": reglage
            .as_ref()
            .and_then(|reglage| reglage.get("niveaux"))
            .filter(|niveaux| niveaux.is_object())
            .cloned()
            .unwrap_or_else(|| json!({})),
        "retenus": retenus.iter().map(Retenu::json).collect::<Vec<_>>(),
        "avertis": reglage
            .as_ref()
            .and_then(|reglage| reglage.get("avertis"))
            .filter(|avertis| avertis.is_array())
            .cloned()
            .unwrap_or_else(|| json!([])),
    });
    if let (Some(travaux), Some(objet)) = (travaux, vue.as_object_mut()) {
        objet.insert("travaux".into(), json!(travaux));
    }
    Ok(vue)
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

/// Les capacités, ou le niveau d'un fournisseur, écrits avec le reste du réglage `agent` (ses autres clés gardées).
/// Un niveau reste écrit quand son compte se déconnecte : reconnecté, il le retrouve.
async fn regler(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let mut reglage = reglages::lire(&etat.base, Cle::Agent)
        .await?
        .and_then(|reglage| reglage.as_object().cloned())
        .unwrap_or_default();
    // L'ancien réglage général n'existe plus : le dire plutôt que l'ignorer.
    if entree.contains_key("accords") {
        return Err(Probleme::new(Code::AgentReglageInvalide).into());
    }
    match (entree.get("fournisseur"), entree.get("niveau")) {
        (None, None) => {}
        (Some(fournisseur), Some(niveau)) => {
            let fournisseur = fournisseur
                .as_str()
                .map(str::trim)
                .filter(|cle| !cle.is_empty() && cle.len() <= 300)
                .ok_or_else(|| Probleme::new(Code::AgentReglageInvalide))?;
            let niveau = niveau
                .as_str()
                .and_then(Niveau::depuis)
                .ok_or_else(|| Probleme::new(Code::AgentReglageInvalide))?;
            let mut niveaux = reglage
                .get("niveaux")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            niveaux.insert(fournisseur.to_string(), json!(niveau.mot()));
            reglage.insert("niveaux".into(), Value::Object(niveaux));
        }
        _ => return Err(Probleme::new(Code::AgentReglageInvalide).into()),
    }
    for (cle, nom) in [("agent", "allume"), ("creation", "creation")] {
        if let Some(valeur) = entree.get(cle) {
            let allumee = valeur
                .as_bool()
                .ok_or_else(|| Probleme::new(Code::AgentReglageInvalide))?;
            reglage.insert(nom.into(), json!(allumee));
        }
    }
    // Au moins une capacité reste allumée.
    let ecrit = Value::Object(reglage.clone());
    if !allumee(Some(&ecrit)) && !creation_allumee(Some(&ecrit)) {
        return Err(Probleme::new(Code::CapacitesToutesEteintes).into());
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

/// Les annonces retenues, au plus : les plus anciennes partent.
const AVERTIS_MAX: usize = 200;

/// Ce que `avertis` retient d'un service chez qui les copies des créations partent.
fn annonce_des_copies(service: &str) -> Value {
    json!({ "service": service, "images": true })
}

/// Les copies de ce qui vient d'être créé peuvent partir chez le modèle distant du chat : il tourne sur cette machine, ou
/// la page l'a dit à l'utilisateur.
pub(crate) async fn copies_dites(etat: &Etat) -> Result<bool, Probleme> {
    let Some(distant) = etat.distants.modele.decrire() else {
        return Ok(true);
    };
    let reglage = reglages::lire(&etat.base, Cle::Agent).await?;
    Ok(dites_pour(&distant, reglage.as_ref()))
}

fn dites_pour(distant: &Value, reglage: Option<&Value>) -> bool {
    if distant["leaves"] == false {
        return true;
    }
    // Le service, tel que la page le nomme (`annonceDistante`).
    let nom = |cle: &str| distant[cle].as_str().map(str::trim).filter(|nom| !nom.is_empty());
    let Some(service) = nom("host").or_else(|| nom("name")) else {
        return false;
    };
    let avertis = reglage.and_then(|reglage| reglage["avertis"].as_array());
    avertis.is_some_and(|avertis| avertis.contains(&annonce_des_copies(service)))
}

/// Un modèle distant annoncé pour un dossier (`path` : le Workspace, ou vide pour tout l'ordinateur), et pour les copies
/// des créations (`images`) : l'annonce ne se refait pas pour ce dossier et ce service.
async fn averti(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let service = entree
        .get("service")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|service| !service.is_empty())
        .ok_or_else(|| Probleme::new(Code::AgentReglageInvalide))?
        .to_string();
    let images = entree.get("images") == Some(&Value::Bool(true));
    let dossier = match entree.get("path") {
        None if images => None,
        None | Some(Value::Null) => Some(String::new()),
        Some(Value::String(dossier)) => Some(dossier.trim().to_string()),
        Some(_) => return Err(Probleme::new(Code::AgentReglageInvalide).into()),
    };
    let mut reglage = reglages::lire(&etat.base, Cle::Agent)
        .await?
        .and_then(|reglage| reglage.as_object().cloned())
        .unwrap_or_default();
    let mut avertis: Vec<Value> = reglage
        .get("avertis")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let lu = dossier.map(|dossier| json!({ "service": service, "dossier": dossier }));
    let dites = lu.into_iter().chain(images.then(|| annonce_des_copies(&service)));
    let neuves: Vec<Value> = dites.filter(|annonce| !avertis.contains(annonce)).collect();
    if !neuves.is_empty() {
        avertis.extend(neuves);
        let trop = avertis.len().saturating_sub(AVERTIS_MAX);
        avertis.drain(..trop);
        reglage.insert("avertis".into(), Value::Array(avertis));
        reglages::ecrire(&etat.base, Cle::Agent, &Value::Object(reglage)).await?;
    }
    let projet = projet_de(entree.get("project"))?;
    Ok(json(StatusCode::OK, &vue(&etat, projet).await?))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_copies_ne_partent_pas_avant_d_avoir_ete_dites_pour_ce_service() {
        let claude = json!({"host": "api.anthropic.com", "name": "Claude", "leaves": true});
        // Annoncé avant que les copies ne partent : seul ce que l'agent lit l'avait été.
        let ancien = json!({"avertis": [{"service": "api.anthropic.com", "dossier": ""}]});
        let dit = json!({"avertis": [annonce_des_copies("api.anthropic.com")]});
        for (reglage, attendu) in [(None, false), (Some(&ancien), false), (Some(&dit), true)] {
            assert_eq!(dites_pour(&claude, reglage), attendu, "{reglage:?}");
        }
        let autre = json!({"host": "openrouter.ai", "leaves": true});
        assert!(!dites_pour(&autre, Some(&dit)));
        // Un serveur de cette machine : rien ne part.
        assert!(dites_pour(&json!({"host": "127.0.0.1:11434", "leaves": false}), None));
    }
}
