//! La capacité Agent vue du serveur : son réglage (`agent`, allumée tant que l'utilisateur ne l'a pas éteinte), le Workspace du projet
//! (`moodix_store::projets::workspace`, partagé par ses conversations), et la boîte d'outils d'un tour, ses résultats à
//! la taille de la fenêtre du modèle choisi. Sans Workspace, l'agent travaille sur tout l'ordinateur : toute écriture et
//! toute commande demandent alors un accord.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};

use futures_util::future::BoxFuture;
use serde_json::Value;

use moodix_core::{Annulation, Code, Probleme};
use moodix_outils::commande::Interprete;
use moodix_outils::image::Images;
use moodix_outils::taille::taille_pour;
use moodix_outils::{Boite, Limites, Options, Workspace, outils_d_agent};
use moodix_store::reglages::{self, Cle};

use crate::etat::{Etat, Interieur};

/// La capacité Agent est allumée : sauf `{"allume": false}` dans le réglage `agent`, écrit quand l'utilisateur l'éteint
/// (allumée par défaut depuis le 21/12, à côté de la Création ; celui qui l'avait éteinte la garde éteinte).
pub(crate) fn allumee(reglage: Option<&Value>) -> bool {
    reglage.and_then(|reglage| reglage.get("allume")) != Some(&Value::Bool(false))
}

/// La capacité Création est allumée : sauf `{"creation": false}` dans le réglage `agent` (allumée par défaut).
pub(crate) fn creation_allumee(reglage: Option<&Value>) -> bool {
    reglage.and_then(|reglage| reglage.get("creation")) != Some(&Value::Bool(false))
}

/// Le dossier d'où partent les chemins relatifs sans Workspace : celui de l'utilisateur.
pub(crate) fn depart(etat: &Etat) -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_dir())
        .unwrap_or_else(|| etat.dossiers.donnees.clone())
}

/// Les outils d'agent d'un tour du projet `projet` ; rien quand la capacité est éteinte. Un Workspace choisi qui
/// n'existe plus n'est jamais remplacé en silence par tout l'ordinateur : l'erreur le dit.
pub(super) async fn boite(etat: &Etat, projet: &str) -> Result<Option<Boite>, Probleme> {
    let reglage = reglages::lire(&etat.base, Cle::Agent).await?;
    if !allumee(reglage.as_ref()) {
        return Ok(None);
    }
    let dossier = {
        let projet = projet.to_string();
        etat.base
            .faire(move |connexion| moodix_store::projets::workspace(connexion, &projet))
            .await?
    };
    let workspace = match dossier.map(PathBuf::from) {
        Some(dossier) => Workspace::dossier(&dossier)?,
        None => Workspace::aucun(&depart(etat))?,
    };
    let config = crate::routes::moteurs::config(etat).await?;
    let (_, vue) = super::modele_actuel(etat).await?;
    // Un modèle distant ne dit pas sa fenêtre ici : la plus petite que Moodix accepte.
    let fenetre = if vue.local {
        config.context_size
    } else {
        moodix_models::contexte::MIN
    };
    let images: Option<Arc<dyn Images>> = vue
        .vision
        .then(|| Arc::new(ImagesDuServeur { etat: etat.faible() }) as Arc<dyn Images>);
    Ok(Some(outils_d_agent(Options {
        workspace,
        creation: creation_allumee(reglage.as_ref()),
        limites: Limites {
            octets: taille_pour(fenetre as usize, config.max_output_tokens as usize),
            dossier: Some(etat.dossiers.donnees.join("tmp").join("agent")),
        },
        images,
        interprete: Some(Interprete::detecter()),
        // Le client du web, gardé de cet ordinateur et du réseau de la maison ; sans lui, pas de `webfetch`.
        web: moodix_outils::web::Toile::new().ok(),
        // La recherche par Exa, avec votre clé d'Exa si vous en avez gardé une (Paramètres › Cloud), sinon sans ;
        // sans elle, pas de `websearch`.
        recherche: match moodix_outils::web::Exa::new() {
            Ok(exa) => Some(exa.avec_cle(crate::routes::web::cle_d_exa(etat).await)),
            Err(_) => None,
        },
    })))
}

/// La copie réduite d'une image lue par l'agent, faite comme celle d'une image jointe.
struct ImagesDuServeur {
    etat: Weak<Interieur>,
}

impl Images for ImagesDuServeur {
    fn copie<'a>(&'a self, chemin: &'a Path, annulation: &'a Annulation) -> BoxFuture<'a, Result<String, Probleme>> {
        Box::pin(async move {
            let etat = Etat::depuis(&self.etat).ok_or_else(|| Probleme::new(Code::ApplicationFermeture))?;
            let ffmpeg = etat.ffmpeg.obtenir().await?;
            let travail = etat.dossiers.donnees.join("tmp");
            tokio::fs::create_dir_all(&travail).await.map_err(Probleme::interne)?;
            moodix_media::copie::copie_reduite(&ffmpeg, chemin, 1, &travail, annulation).await
        })
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn allumee_tant_que_l_utilisateur_ne_l_a_pas_eteinte() {
        // Jamais écrit, ou écrit sans l'interrupteur (les accords seuls) : allumée.
        assert!(allumee(None));
        assert!(allumee(Some(&json!({}))));
        assert!(allumee(Some(&json!({"accords": "demander"}))));
        assert!(allumee(Some(&json!({"allume": true}))));
        // Éteinte par l'utilisateur : elle le reste.
        assert!(!allumee(Some(&json!({"allume": false}))));
        assert!(!allumee(Some(&json!({"allume": false, "accords": "tout"}))));
        // La Création, elle, est allumée tant qu'elle n'est pas éteinte exprès.
        assert!(creation_allumee(None));
        assert!(creation_allumee(Some(&json!({"allume": true}))));
        assert!(!creation_allumee(Some(&json!({"creation": false}))));
    }
}
