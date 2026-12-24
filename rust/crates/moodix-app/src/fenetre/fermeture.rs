//! Fermer alors qu'un programme de l'agent tourne encore : Alt+F4 et la barre des tâches posent la même question que la
//! croix, une seule fois.
//!
//! La croix la pose avant de fermer (public/fenetre/fenetre.mjs) ; Alt+F4, la barre des tâches et la croix acceptée
//! arrivent ensuite ici, et le système ne les distingue pas. La page, qui pose la question, dit où elle en est
//! (`window.moodixFermeture`). Au moindre doute, la fenêtre se ferme : rien ne tourne, le serveur ou la page se taisent,
//! la page n'est pas encore là, ou l'on insiste. L'arrêt de Windows n'arrive pas ici (il ne demande pas à fermer).

use std::sync::PoisonError;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use serde_json::Value;
use tauri::{AppHandle, Manager};

use super::{demander_a_la_page, etat, rouvrir};
use crate::lanceur::http::{ecoute, get};

/// Ce que le serveur peut mettre à dire ce qui tourne.
const REPONSE: Duration = Duration::from_secs(1);
/// Deux demandes plus proches sont le même geste : Alt+F4 gardé appuyé se répète, et fermerait sans laisser lire.
const MEME_GESTE: Duration = Duration::from_secs(1);

/// Où en est la question, d'après la page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Question {
    /// « Fermer » vient d'être choisi.
    Acceptee,
    /// Elle est déjà à l'écran.
    Ouverte,
    /// La page s'en charge : elle la pose, et ferme elle-même la fenêtre si c'est oui.
    Posee,
    /// Pas de réponse à temps, ou une page qui ne sait pas la poser.
    Impossible,
}

/// Ce que devient la demande de fermer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Suite {
    Fermer,
    /// La fenêtre vient devant, avec la question : elle a pu être fermée depuis la barre des tâches, réduite.
    Montrer,
    Rien,
}

/// Ce que `window.moodixFermeture()` a rendu, en JSON.
fn question(reponse: Option<&str>) -> Question {
    match reponse
        .and_then(|json| serde_json::from_str::<String>(json).ok())
        .as_deref()
    {
        Some("acceptee") => Question::Acceptee,
        Some("ouverte") => Question::Ouverte,
        Some("posee") => Question::Posee,
        _ => Question::Impossible,
    }
}

/// `avant` : le temps passé depuis la demande précédente.
fn suite(question: Question, avant: Option<Duration>) -> Suite {
    match question {
        Question::Posee => Suite::Montrer,
        Question::Ouverte if avant.is_some_and(|avant| avant < MEME_GESTE) => Suite::Rien,
        Question::Ouverte | Question::Acceptee | Question::Impossible => Suite::Fermer,
    }
}

/// La fenêtre peut-elle se fermer maintenant ? Faux : la question est posée, ou elle se ferme déjà. Hors du fil de la
/// fenêtre ; une demande à la fois, la suivante attend (un oui de la page ne se perd pas).
pub(super) fn permise(handle: &AppHandle) -> bool {
    let etat = etat(handle);
    let mut derniere = etat.demande.lock().unwrap_or_else(PoisonError::into_inner);
    if etat.cachee.load(Ordering::SeqCst) {
        return false;
    }
    let avant = derniere.replace(Instant::now()).map(|quand| quand.elapsed());
    let voulue = if un_programme_s_arreterait(handle) && la_page_se_voit(handle) {
        let reponse = demander_a_la_page(handle, "window.moodixFermeture?.()");
        let question = question(reponse.as_deref());
        let voulue = suite(question, avant);
        if voulue != Suite::Rien {
            tracing::info!("fermer alors qu'un programme tourne : {question:?}, {voulue:?}");
        }
        voulue
    } else {
        Suite::Fermer
    };
    match voulue {
        Suite::Fermer => {
            // Avant de laisser passer la demande suivante : celle-ci ferme.
            etat.cachee.store(true, Ordering::SeqCst);
            true
        }
        Suite::Montrer => {
            rouvrir(handle);
            false
        }
        Suite::Rien => false,
    }
}

/// Un programme lancé par l'agent tourne, et s'arrêterait avec Moodix : pas sur un serveur que la fenêtre ne conduit pas.
fn un_programme_s_arreterait(handle: &AppHandle) -> bool {
    let etat = etat(handle);
    let (conduit, jeton) = {
        let serveur = etat.serveur();
        (serveur.conduit, serveur.jeton.clone())
    };
    // (`ecoute` : un serveur parti se sait tout de suite.)
    conduit
        && ecoute(etat.port())
        && get(etat.port(), "/api/programmes", jeton.as_deref(), REPONSE)
            .ok()
            .and_then(|reponse| serde_json::from_str::<Value>(&reponse.corps).ok())
            .is_some_and(|dit| dit["programmes"].as_array().is_some_and(|vivants| !vivants.is_empty()))
}

/// Rien n'est posé devant la page : ni l'écran de démarrage, ni la panne.
fn la_page_se_voit(handle: &AppHandle) -> bool {
    ["splash", "panne"].iter().all(|vue| handle.get_webview(vue).is_none())
}

#[cfg(test)]
mod essais {
    use super::*;

    const JUSTE_AVANT: Option<Duration> = Some(Duration::from_millis(500));
    const PLUS_TOT: Option<Duration> = Some(Duration::from_secs(4));

    #[test]
    fn la_question_ne_se_pose_qu_une_fois_et_son_oui_ferme() {
        assert_eq!(suite(question(Some(r#""posee""#)), None), Suite::Montrer);
        // Annulée puis redemandée : elle se pose de nouveau.
        assert_eq!(suite(question(Some(r#""posee""#)), PLUS_TOT), Suite::Montrer);
        // Oui, même tout de suite.
        for avant in [None, JUSTE_AVANT, PLUS_TOT] {
            assert_eq!(suite(question(Some(r#""acceptee""#)), avant), Suite::Fermer);
        }
    }

    #[test]
    fn insister_ferme_mais_pas_alt_f4_garde_appuye() {
        assert_eq!(suite(Question::Ouverte, JUSTE_AVANT), Suite::Rien);
        assert_eq!(suite(Question::Ouverte, PLUS_TOT), Suite::Fermer);
        // Celle de la croix, ou d'un redémarrage : la fenêtre n'avait encore rien demandé.
        assert_eq!(suite(Question::Ouverte, None), Suite::Fermer);
    }

    /// Figée, pas encore chargée, d'une autre version : aucune réponse connue ne retient la fenêtre.
    #[test]
    fn une_page_qui_ne_sait_pas_repondre_ne_retient_pas_la_fenetre() {
        for reponse in [
            None,
            Some(""),
            Some("null"),
            Some("true"),
            Some("{}"),
            Some(r#""autre""#),
        ] {
            assert_eq!(question(reponse), Question::Impossible, "{reponse:?}");
            assert_eq!(suite(question(reponse), JUSTE_AVANT), Suite::Fermer);
        }
    }
}
