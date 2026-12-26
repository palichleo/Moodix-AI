//! Les travaux du projet par défaut (`axolithe_outils::dossiers`) vus de la page : `GET /api/agent/travaux`, la liste des
//! dossiers que l'agent a faits, le dernier touché d'abord ; `POST /api/agent/travaux/projet` (`{folder, name}`) : faire
//! d'un de ces dossiers un projet, dont il devient le Workspace. Le dossier reste où il est, rien n'est copié.

use std::path::Path;
use std::time::UNIX_EPOCH;

use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Value, json};

use axolithe_core::{Code, Probleme};
use axolithe_outils::{Workspace, dossiers};
use axolithe_store::projets;

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::tours::outils_d_agent::travaux;

/// Le nom d'un projet, en caractères (`projets::enregistrer`).
const NOM_MAX: usize = 80;

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/agent/travaux", route_get(lire))
        .route("/api/agent/travaux/projet", route_post(en_faire_un_projet))
}

/// Les dossiers, lus sur le disque hors des tâches du serveur.
async fn lister(etat: &Etat) -> Result<Vec<dossiers::Travail>, Probleme> {
    let racine = travaux(etat);
    tokio::task::spawn_blocking(move || dossiers::lister(&racine))
        .await
        .map_err(Probleme::interne)
}

/// Le dossier `chemin` tel qu'un Workspace le garde.
fn garde(chemin: &Path) -> Result<String, Probleme> {
    Ok(Workspace::dossier(chemin)?.depart().to_string_lossy().into_owned())
}

async fn lire(State(etat): State<Etat>) -> Resultat {
    let liste = lister(&etat).await?;
    let chemins: Vec<String> = liste
        .iter()
        .map(|travail| garde(&travail.chemin).unwrap_or_default())
        .collect();
    let siens = {
        let chemins = chemins.clone();
        etat.base
            .faire(move |connexion| {
                chemins
                    .iter()
                    .map(|chemin| projets::par_workspace(connexion, chemin))
                    .collect::<Result<Vec<_>, _>>()
            })
            .await?
    };
    let vus: Vec<Value> = liste
        .iter()
        .zip(chemins)
        .zip(siens)
        .map(|((travail, chemin), projet)| {
            json!({
                "folder": travail.nom,
                "path": chemin,
                "about": travail.quoi,
                "modified": travail.modifie.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64),
                "project": projet,
            })
        })
        .collect();
    Ok(json(
        StatusCode::OK,
        &json!({ "path": travaux(&etat).to_string_lossy(), "travaux": vus }),
    ))
}

/// Le nom proposé pour le projet d'un dossier : « compteur-de-mots » se lit « Compteur de mots ».
fn nom_du_projet(dossier: &str) -> String {
    let texte = dossier.replace(['-', '_'], " ");
    let mut lettres = texte.trim().chars();
    let premiere = lettres.next().map(|c| c.to_uppercase().to_string()).unwrap_or_default();
    premiere.chars().chain(lettres).take(NOM_MAX).collect()
}

async fn en_faire_un_projet(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (parties, corps_) = requete.into_parts();
    let entree = corps::objet(&parties.headers, corps_, corps::LIMITE).await?;
    let voulu = entree.get("folder").and_then(Value::as_str).unwrap_or_default();
    // Un des dossiers de la liste, par son nom exact : jamais un chemin.
    let travail = lister(&etat)
        .await?
        .into_iter()
        .find(|travail| travail.nom == voulu)
        .ok_or_else(|| Probleme::new(Code::DossierAbsent).avec("chemin", voulu))?;
    let chemin = garde(&travail.chemin)?;
    let nom = match entree.get("name") {
        None | Some(Value::Null) => json!(nom_du_projet(&travail.nom)),
        Some(nom) => nom.clone(),
    };
    let projet = etat
        .base
        .faire(move |connexion| {
            // Déjà un projet : le sien, jamais un second.
            if let Some(id) = projets::par_workspace(connexion, &chemin)? {
                return projets::exiger(connexion, &id);
            }
            let mut fiche = serde_json::Map::new();
            fiche.insert("name".into(), nom);
            let projet = projets::enregistrer(connexion, &fiche)?;
            projets::choisir_workspace(connexion, projet["id"].as_str().unwrap_or_default(), Some(&chemin))?;
            Ok(projet)
        })
        .await?;
    Ok(json(StatusCode::OK, &json!({ "project": projet })))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_nom_d_un_dossier_se_lit_comme_un_nom_de_projet() {
        assert_eq!(nom_du_projet("compteur-de-mots"), "Compteur de mots");
        assert_eq!(nom_du_projet("été_2026"), "Été 2026");
        assert_eq!(nom_du_projet(&"a".repeat(200)).chars().count(), NOM_MAX);
    }
}
