//! Le moteur Python des créations (étape 4, `moodix_engines::python`) : le premier lancement (`/api/setup` :
//! Python et ses bibliothèques, le dossier des modèles et son disque) et la préparation de l'environnement
//! (`/api/setup/python`). Ici aussi : le moteur assemblé au lancement du serveur, et son état dit sur le fil.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use moodix_core::chemins::Dossiers;
use moodix_core::file::File;
use moodix_engines::python::{MoteurPython, OptionsMoteurPython, ReglagesMoteur};
use moodix_store::Base;
use moodix_store::reglages::{self, Cle};
use serde_json::Value;

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::cartes::Affectation;
use crate::routes::systeme::{dire_statut, statut};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/setup", route_get(installation))
        .route("/api/setup/python", route_post(preparer))
}

/// Le dossier qui tient `runner/` : celui de la page (`public/`) et du moteur sont côte à côte.
fn racine(page: &Path) -> PathBuf {
    page.parent().map_or_else(|| page.to_path_buf(), Path::to_path_buf)
}

/// Les réglages de la génération qui touchent au moteur, lus dans la base (`generation.json` repris).
fn reglages_du_moteur(generation: Option<&Value>) -> ReglagesMoteur {
    let defaut = ReglagesMoteur::default();
    let Some(generation) = generation else { return defaut };
    ReglagesMoteur {
        active: generation
            .get("enabled")
            .and_then(Value::as_bool)
            .unwrap_or(defaut.active),
        python: generation
            .get("pythonPath")
            .and_then(Value::as_str)
            .filter(|chemin| !chemin.is_empty())
            .map(PathBuf::from),
        // Allumé sauf s'il est coupé (`warmEngine !== false`).
        prechauffage: generation.get("warmEngine") != Some(&Value::Bool(false)),
    }
}

/// Le dossier des modèles : celui des réglages de la génération, sinon celui de l'instance.
async fn dossier_des_modeles(etat: &Etat) -> PathBuf {
    let generation = reglages::lire(&etat.base, Cle::Generation).await.ok().flatten();
    generation
        .as_ref()
        .and_then(|generation| generation.get("modelsDir"))
        .and_then(Value::as_str)
        .filter(|chemin| !chemin.is_empty())
        .map_or_else(|| etat.dossiers.modeles.clone(), PathBuf::from)
}

/// Le moteur Python de cette instance : ses réglages, et l'environnement d'une ancienne version reprise s'il est le
/// bon (le dossier repris est dans la table `reprises`).
/// `cartes` : la carte que le moteur reçoit à chaque démarrage (le bloc des cartes graphiques).
pub async fn construire(dossiers: &Dossiers, base: &Base, file: Arc<File>, cartes: Arc<Affectation>) -> MoteurPython {
    let generation = reglages::lire(base, Cle::Generation).await.ok().flatten();
    let ancien: Option<String> = base
        .avec(|connexion| {
            Ok(connexion
                .query_row(
                    "SELECT ancien_dossier FROM reprises ORDER BY id DESC LIMIT 1",
                    [],
                    |ligne| ligne.get(0),
                )
                .ok())
        })
        .await
        .ok()
        .flatten();
    let mut options = OptionsMoteurPython::new(
        racine(&dossiers.page),
        dossiers.donnees.clone(),
        dossiers.sorties.clone(),
    );
    options.reglages = reglages_du_moteur(generation.as_ref());
    options.anciens = ancien
        .map(|ancien| PathBuf::from(ancien).join("data").join("runtime"))
        .into_iter()
        .collect();
    options.cartes = Some(Arc::new(move || {
        let cartes = cartes.clone();
        Box::pin(async move { cartes.generation().await })
    }));
    MoteurPython::new(options, file)
}

/// Démarre ce qui doit l'être au lancement, et dit l'état sur le fil à chaque changement du moteur.
pub fn suivre(etat: &Etat) {
    let mut changements = etat.moteur_python.moteur().suivre();
    let suivi = etat.clone();
    tokio::spawn(async move {
        while changements.changed().await.is_ok() {
            dire_statut(&suivi);
        }
    });
    // Le matériel lu d'abord (une machine sans carte NVIDIA le dit aussitôt dans l'état), puis le moteur démarré
    // si son environnement est là.
    let (moteur, suivi) = (etat.moteur_python.clone(), etat.clone());
    tokio::spawn(async move {
        let avant = statut(&suivi);
        moteur.materiel().await;
        if statut(&suivi) != avant {
            dire_statut(&suivi);
        }
        moteur.au_lancement().await;
    });
}

/// Le premier lancement : Python et ses bibliothèques, le dossier des modèles et la place de son disque.
async fn installation(State(etat): State<Etat>) -> Resultat {
    let modeles = dossier_des_modeles(&etat).await;
    let vue = etat.moteur_python.vue_installation(&modeles).await;
    Ok(json(StatusCode::OK, &vue))
}

/// « Installation » du premier lancement : l'environnement préparé maintenant ; ce qui l'arrête est dans son état.
async fn preparer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (parties, corps) = requete.into_parts();
    corps::objet(&parties.headers, corps, corps::LIMITE).await?;
    etat.moteur_python.preparer();
    let modeles = dossier_des_modeles(&etat).await;
    let vue = etat.moteur_python.vue_installation(&modeles).await;
    Ok(json(StatusCode::ACCEPTED, &vue))
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn les_reglages_du_moteur_se_lisent_comme_avant() {
        assert_eq!(reglages_du_moteur(None), ReglagesMoteur::default());
        let lus = reglages_du_moteur(Some(
            &json!({ "enabled": false, "pythonPath": "C:/Python/python.exe", "warmEngine": false }),
        ));
        assert_eq!(
            lus,
            ReglagesMoteur {
                active: false,
                python: Some(PathBuf::from("C:/Python/python.exe")),
                prechauffage: false,
            }
        );
        assert!(reglages_du_moteur(Some(&json!({ "pythonPath": "" }))).python.is_none());
        assert!(reglages_du_moteur(Some(&json!({ "warmEngine": null }))).prechauffage);
    }

    #[test]
    fn le_moteur_est_a_cote_de_la_page() {
        let page = Path::new("moodix").join("public");
        assert_eq!(racine(&page), PathBuf::from("moodix"));
    }
}
