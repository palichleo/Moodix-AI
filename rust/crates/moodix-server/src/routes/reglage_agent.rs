//! L'agent vu de la page, hors d'un tour : `GET /api/agent?project=…` (la capacité allumée ou non, le Workspace du
//! projet, les niveaux réglés de chaque fournisseur et les accords retenus pour le projet), `POST /api/agent/workspace`
//! (`{project, path}` : le dossier choisi, ou `null` pour tout l'ordinateur), `POST /api/agent/settings` (`{agent,
//! creation}` : les deux capacités, au moins une allumée ; `{fournisseur, niveau}` : le niveau d'un fournisseur,
//! `toujours-demander`, `workspace`, `tout-autoriser`), `POST
//! /api/agent/accords/forget` (`{project, genre, commande}`) et `GET /api/agent/couts` (ce que chaque capacité ajoute
//! à chaque demande au modèle, en jetons, estimé sur ce qui part vraiment). `POST /api/agent/averti` (`{service,
//! path}`) retient qu'un modèle distant a été annoncé pour ce dossier : ce qu'il lit part chez ce service, dit une
//! fois par dossier et par service (`avertis` dans la vue). Le Workspace et
//! les accords retenus sont gardés avec le projet : toutes ses conversations les partagent. Aucune route ne retient un
//! accord : seule la réponse de l'utilisateur à une demande le fait (`tours/{id}/reponse`).

use std::collections::HashMap;
use std::path::Path;

use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use moodix_boucle::accords::Niveau;
use moodix_core::{Code, Probleme};
use moodix_outils::Workspace;
use moodix_store::accords::{self, Retenu};
use moodix_store::projets;
use moodix_store::reglages::{self, Cle};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::tours::outils_d_agent::{allumee, creation_allumee};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/agent", route_get(lire))
        .route("/api/agent/workspace", route_post(choisir_workspace))
        .route("/api/agent/settings", route_post(regler))
        .route("/api/agent/accords/forget", route_post(oublier))
        .route("/api/agent/couts", route_get(couts))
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

/// Des octets de JSON en jetons, à la centaine : environ quatre caractères par jeton (aucun modèle n'est demandé).
fn jetons(octets: usize) -> u64 {
    (octets as u64 + 200) / 400 * 100
}

/// Ce que la Création ajoute à une demande au modèle choisi : ses outils, tels qu'ils partiraient maintenant.
async fn cout_de_la_creation(etat: &Etat) -> Result<u64, Probleme> {
    let (_, vue) = crate::routes::tours::modele_actuel(etat).await?;
    let mut catalogue = crate::routes::tours::catalogue_du_chat(etat).await?;
    let demande = json!({ "messages": [{ "role": "system", "content": "" }, { "role": "user", "content": "." }] });
    let mut tailles = Vec::new();
    for offertes in [true, false] {
        catalogue.offertes = offertes;
        let construit = moodix_boucle::contexte::construire(
            &etat.base,
            &etat.dossiers.donnees,
            &etat.session,
            false,
            &demande,
            &vue,
            &catalogue,
            0,
            0,
            false,
            true,
        )
        .await?;
        tailles.push(construit.charge.to_string().len());
    }
    Ok(jetons(tailles[0].saturating_sub(tailles[1])))
}

/// Ce que l'Agent ajoute : ses outils et ses consignes.
fn cout_de_l_agent(etat: &Etat) -> Result<u64, Probleme> {
    let boite = moodix_outils::outils_d_agent(moodix_outils::Options {
        workspace: Workspace::aucun(&crate::routes::tours::outils_d_agent::depart(etat))?,
        limites: moodix_outils::Limites {
            octets: 8 * 1024,
            dossier: None,
        },
        images: None,
        interprete: Some(moodix_outils::commande::Interprete::detecter()),
    });
    let mut charge = json!({ "messages": [{ "role": "system", "content": "" }] });
    let avant = charge.to_string().len();
    moodix_boucle::agent::ajouter(&mut charge, &mut Vec::new(), &boite);
    Ok(jetons(charge.to_string().len().saturating_sub(avant)))
}

/// Ce que chaque capacité ajoute à chaque demande au modèle, en jetons ; rien quand ce n'est pas calculable (aucun
/// modèle choisi).
async fn couts(State(etat): State<Etat>) -> Resultat {
    let creation = cout_de_la_creation(&etat).await.ok();
    let agent = cout_de_l_agent(&etat).ok();
    Ok(json(StatusCode::OK, &json!({ "creation": creation, "agent": agent })))
}

/// Les annonces retenues, au plus : les plus anciennes partent.
const AVERTIS_MAX: usize = 200;

/// Un modèle distant annoncé pour un dossier (`path` : le Workspace, ou vide pour tout l'ordinateur) : l'annonce ne se
/// refait pas pour ce dossier et ce service.
async fn averti(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let service = entree
        .get("service")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|service| !service.is_empty())
        .ok_or_else(|| Probleme::new(Code::AgentReglageInvalide))?
        .to_string();
    let dossier = match entree.get("path") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(dossier)) => dossier.trim().to_string(),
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
    let annonce = json!({ "service": service, "dossier": dossier });
    if !avertis.contains(&annonce) {
        avertis.push(annonce);
        let trop = avertis.len().saturating_sub(AVERTIS_MAX);
        avertis.drain(..trop);
        reglage.insert("avertis".into(), Value::Array(avertis));
        reglages::ecrire(&etat.base, Cle::Agent, &Value::Object(reglage)).await?;
    }
    let projet = projet_de(entree.get("project"))?;
    Ok(json(StatusCode::OK, &vue(&etat, projet).await?))
}
