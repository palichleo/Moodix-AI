//! Le dossier des modèles introuvable (son disque débranché) : vérifié à part, gardé en mémoire et dit par l'état
//! (`modelsFolderMissing`), qui le lit ici sans jamais toucher le disque : un partage réseau coupé peut retenir
//! longtemps.
//!
//! Quand : au lancement, les réglages gardés, et quand la page demande quelque chose (une fois par 5 s au plus) ; tant
//! qu'il manque, toutes les 5 s tant qu'une page écoute. Le dossier là et la page au repos, rien ne lit le disque : un
//! disque externe peut s'endormir.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use axolithe_core::{Code, Probleme};
use axolithe_models::dossiers::DossiersModeles;
use tokio::sync::Notify;

use crate::etat::Etat;

const ENTRE_DEUX: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct Veille {
    /// Le dossier qui manque à la dernière vérification, vide sinon.
    manquant: Mutex<String>,
    derniere: Mutex<Option<Instant>>,
    demande: Notify,
}

impl Veille {
    pub fn manquant(&self) -> String {
        self.manquant.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    /// Les réglages viennent d'être gardés : vérifié de nouveau.
    pub fn revoir(&self) {
        self.demande.notify_one();
    }

    /// La page demande quelque chose : vérifié de nouveau, sauf si c'est fait depuis peu.
    pub fn demander(&self) {
        let derniere = *self.derniere.lock().unwrap_or_else(PoisonError::into_inner);
        if derniere.is_none_or(|instant| instant.elapsed() >= ENTRE_DEUX) {
            self.revoir();
        }
    }
}

/// Les dossiers des réglages, tels que la dernière demande les a relus.
fn les_dossiers(etat: &Etat) -> DossiersModeles {
    etat.catalogue
        .dossiers
        .read()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
}

/// Une vérification à la fois, hors du fil des demandes ; l'arrêt du serveur ne l'attend pas.
pub fn au_lancement(etat: &Etat) {
    let lui = etat.clone();
    tokio::spawn(async move {
        let veille = &lui.dossier_modeles;
        loop {
            let dossiers = les_dossiers(&lui);
            *veille.derniere.lock().unwrap_or_else(PoisonError::into_inner) = Some(Instant::now());
            let lecture = tokio::task::spawn_blocking(move || dossiers.introuvable());
            let trouve = tokio::select! {
                lu = lecture => lu.ok().flatten().map_or_else(String::new, |d| d.to_string_lossy().into_owned()),
                () = lui.arret.annulee() => return,
            };
            let change = {
                let mut garde = veille.manquant.lock().unwrap_or_else(PoisonError::into_inner);
                let change = *garde != trouve;
                *garde = trouve;
                change
            };
            if change {
                crate::routes::systeme::dire_statut(&lui);
            }
            tokio::select! {
                () = veille.demande.notified() => {}
                () = son_retour(&lui) => {}
                () = lui.arret.annulee() => return,
            }
        }
    });
}

/// Tant qu'il manque : toutes les 5 s, tant qu'une page écoute. Sinon, jamais de lui-même.
async fn son_retour(etat: &Etat) {
    if etat.dossier_modeles.manquant().is_empty() {
        return std::future::pending().await;
    }
    loop {
        tokio::time::sleep(ENTRE_DEUX).await;
        if etat.fil.est_suivi() {
            return;
        }
    }
}

/// Avant un téléchargement vers `cible` : refusé si le dossier choisi qui doit la tenir manque.
pub async fn exiger(etat: &Etat, cible: &Path) -> Result<(), Probleme> {
    let (dossiers, cible) = (les_dossiers(etat), PathBuf::from(cible));
    let absent = tokio::task::spawn_blocking(move || dossiers.absent_pour(&cible))
        .await
        .map_err(Probleme::interne)?;
    match absent {
        Some(dossier) => Err(Probleme::new(Code::DossierModelesIntrouvable).avec("dossier", dossier.display())),
        None => Ok(()),
    }
}
