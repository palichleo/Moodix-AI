//! La capacité Agent vue du serveur : son réglage (`agent`, sans interface pour l'instant ; éteinte tant qu'il n'est
//! pas écrit), le Workspace de chaque projet, et la boîte d'outils d'un tour, ses résultats à la taille de la
//! fenêtre du modèle choisi. Sans Workspace, l'agent travaille sur tout l'ordinateur : toute écriture et toute
//! commande demandent alors un accord.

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

/// Ce que le réglage dit pour un tour du projet `projet` : rien quand la capacité est éteinte ; sinon le dossier de
/// son Workspace, s'il en a un. `{"allume": true, "workspaces": {"<projet>": "<dossier>"}}`.
fn lu(reglage: Option<&Value>, projet: &str) -> Option<Option<PathBuf>> {
    let reglage = reglage?;
    if reglage.get("allume") != Some(&Value::Bool(true)) {
        return None;
    }
    Some(
        reglage
            .pointer(&format!("/workspaces/{}", projet.replace('~', "~0").replace('/', "~1")))
            .and_then(Value::as_str)
            .filter(|dossier| !dossier.trim().is_empty())
            .map(PathBuf::from),
    )
}

/// Le dossier d'où partent les chemins relatifs sans Workspace : celui de l'utilisateur.
fn depart(etat: &Etat) -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_dir())
        .unwrap_or_else(|| etat.dossiers.donnees.clone())
}

/// Les outils d'agent d'un tour du projet `projet` ; rien quand la capacité est éteinte. Un Workspace choisi qui
/// n'existe plus n'est jamais remplacé en silence par tout l'ordinateur : l'erreur le dit.
pub(super) async fn boite(etat: &Etat, projet: &str) -> Result<Option<Boite>, Probleme> {
    let reglage = reglages::lire(&etat.base, Cle::Agent).await?;
    let Some(dossier) = lu(reglage.as_ref(), projet) else {
        return Ok(None);
    };
    let workspace = match dossier {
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
        limites: Limites {
            octets: taille_pour(fenetre as usize, config.max_output_tokens as usize),
            dossier: Some(etat.dossiers.donnees.join("tmp").join("agent")),
        },
        images,
        interprete: Some(Interprete::detecter()),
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
    fn eteinte_tant_que_le_reglage_ne_l_allume_pas() {
        assert_eq!(lu(None, "inbox"), None);
        assert_eq!(lu(Some(&json!({})), "inbox"), None);
        assert_eq!(
            lu(
                Some(&json!({"allume": false, "workspaces": {"inbox": "F:\\a"}})),
                "inbox"
            ),
            None
        );
        assert_eq!(lu(Some(&json!({"allume": true})), "inbox"), Some(None));
        let reglage = json!({"allume": true, "workspaces": {"inbox": "F:\\projet", "autre": "  "}});
        assert_eq!(lu(Some(&reglage), "inbox"), Some(Some(PathBuf::from("F:\\projet"))));
        // Un projet sans Workspace, ou au dossier vide : tout l'ordinateur.
        assert_eq!(lu(Some(&reglage), "autre"), Some(None));
        assert_eq!(lu(Some(&reglage), "sans"), Some(None));
    }
}
