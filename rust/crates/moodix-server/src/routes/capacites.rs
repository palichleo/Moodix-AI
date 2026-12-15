//! La table des modèles et les choix de l'utilisateur (lib/model-routes.mjs) : `GET /api/capabilities`, le modèle par
//! défaut d'un usage, « Quand il le choisit ». L'état se lit ici (les workflows du catalogue, les choix gardés dans
//! les réglages) ; la table, les défauts et les refus sont ceux de `moodix_agent` (table, choix, directeur).
//!
//! Pas encore : les modèles CLOUD (leurs catalogues, leurs prix et `/api/cloud/*` viennent avec le service des
//! créations cloud) ; d'ici là la table n'a que des modèles locaux, et `cloud` dit `{on: false, reading: false}`.

use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use moodix_agent::catalogue::Catalogue;
use moodix_agent::choix::{self, Choix};
use moodix_agent::directeur::{self, Etat as EtatDirecteur};
use moodix_agent::table;
use moodix_core::{Code, Probleme};
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/capabilities", route_get(la_table))
        .route("/api/capabilities/default", route_post(poser_le_defaut))
        .route("/api/capabilities/words", route_post(poser_les_mots))
}

/// Les choix gardés (la ligne `model-choices` des réglages), tels qu'écrits.
pub(crate) async fn choix_gardes(etat: &Etat) -> Result<Option<Value>, Probleme> {
    reglages::lire(&etat.base, Cle::ChoixModeles).await
}

/// L'état du directeur (`state()`) : les entrées de la table, mots de l'utilisateur appliqués, et les défauts.
pub(crate) async fn etat_du_directeur(etat: &Etat) -> Result<EtatDirecteur, Probleme> {
    let workflows = crate::routes::catalogue::liste_actuelle(etat).await?;
    let choix = Choix::lire(choix_gardes(etat).await?.as_ref());
    let familles = etat.modeles.familles.clone();
    tokio::task::spawn_blocking(move || {
        let catalogue = Catalogue {
            workflows: &workflows,
            familles: &familles,
        };
        let mut entrees = table::entrees_de_la_table(&catalogue, &[], Some(&choix.added), &choix.offered)?;
        directeur::appliquer_mots(&mut entrees, &choix);
        Ok(EtatDirecteur::nouveau(entrees, choix))
    })
    .await
    .map_err(Probleme::interne)?
}

fn la_page(etat: &EtatDirecteur) -> Value {
    directeur::table_de_la_page(&etat.entrees, &etat.choix, &etat.defauts, false, false)
}

async fn la_table(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &la_page(&etat_du_directeur(&etat).await?)))
}

async fn corps_objet(requete: Request) -> Result<Map<String, Value>, Probleme> {
    let (parties, corps) = requete.into_parts();
    corps::objet(&parties.headers, corps, corps::LIMITE).await
}

/// `{ usage, model }` ; `model` nul : l'usage est rendu à Moodix. Le modèle que Moodix prendrait de lui-même, remis
/// par défaut, retire le choix.
async fn poser_le_defaut(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let usage = entree.get("usage").cloned().unwrap_or(Value::Null);
    let mut id = entree.get("model").filter(|m| !m.is_null()).cloned();
    if let Some(demande) = id.clone() {
        let lu = etat_du_directeur(&etat).await?;
        let Some(modele) = lu.entrees.iter().find(|e| e.get("id") == Some(&demande)) else {
            return Err(Probleme::new(Code::AgentModeleInconnu).into());
        };
        let nom = moodix_agent::valeur::dit(modele.get("name"));
        let sert = usage
            .as_str()
            .is_some_and(|u| moodix_agent::valeur::contient(modele.get("usages"), u));
        if !sert {
            return Err(Probleme::new(Code::AgentNeFaitPasCela).avec("nom", nom).into());
        }
        if modele.get("where").and_then(Value::as_str) == Some("cloud")
            && modele.get("ready") != Some(&Value::Bool(true))
        {
            let raison = moodix_agent::valeur::dit(modele.get("reason"));
            return Err(Probleme::new(Code::AgentModeleSansPrix)
                .avec("nom", nom)
                .avec("raison", raison)
                .into());
        }
        let implicite = usage.as_str().and_then(|u| table::defaut_implicite(u, &lu.entrees));
        if demande.as_str().is_some() && demande.as_str() == implicite.as_deref() {
            id = None;
        }
    }
    let suivant = choix::poser_le_defaut(choix_gardes(&etat).await?.as_ref(), &usage, id.as_ref())?;
    reglages::ecrire(&etat.base, Cle::ChoixModeles, &suivant).await?;
    Ok(json(StatusCode::OK, &la_page(&etat_du_directeur(&etat).await?)))
}

/// `{ model, text }` ; `text` nul : « Rétablir » le texte d'origine.
async fn poser_les_mots(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let modele = entree.get("model").cloned().unwrap_or(Value::Null);
    let texte = entree.get("text");
    let suivant = choix::poser_les_mots(choix_gardes(&etat).await?.as_ref(), &modele, texte)?;
    reglages::ecrire(&etat.base, Cle::ChoixModeles, &suivant).await?;
    let lu = etat_du_directeur(&etat).await?;
    let trouve = lu.entrees.iter().find(|e| e.get("id") == Some(&modele));
    let dit = |cle: &str| {
        trouve
            .and_then(|e| e.get(cle))
            .filter(|v| !v.is_null())
            .cloned()
            .unwrap_or(json!(""))
    };
    let change = texte
        .and_then(Value::as_str)
        .is_some_and(|t| !moodix_store::js::sans_espaces_autour(t).is_empty());
    Ok(json(
        StatusCode::OK,
        &json!({"model": modele, "words": dit("description"), "original": dit("original"), "changed": change}),
    ))
}
