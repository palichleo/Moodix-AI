//! Ce que le programme écrit : gardé pour la page et sur le disque, et lu au fil de l'eau pour ce qu'il dit de ses
//! couches, de sa lecture et de sa vitesse.

use std::sync::Arc;

use axolithe_machine::processus::Lignes;
use axolithe_models::profils;

use super::ajustement::dire_en_partie;
use super::constats::{self, Note};
use super::{Moteur, lecture, places};
use crate::etat::EtatModele;
use crate::texte::{debut, sans_couleurs};

/// Les lignes du journal gardées pour la page.
const LIGNES_GARDEES: usize = 70;
const LIGNE_MAX: usize = 1500;

impl Moteur {
    /// Une ligne (ou plusieurs) du journal du moteur.
    pub fn ecrire(&self, texte: &str) {
        let propre = sans_couleurs(texte);
        let mut interieur = self.verrou();
        for ligne in propre.split('\n').map(|ligne| ligne.trim_end_matches('\r')) {
            if ligne.trim().is_empty() {
                continue;
            }
            let ligne = debut(ligne, LIGNE_MAX);
            interieur.carnet.ecrire(&ligne);
            interieur.journal.push_back(ligne);
            interieur.ecrites += 1;
        }
        while interieur.journal.len() > LIGNES_GARDEES {
            interieur.journal.pop_front();
        }
        // Ses derniers mots peuvent venir après sa fin : une architecture qu'il ne connaît pas est dite quand même.
        if interieur.etat == EtatModele::Error && interieur.enfant.is_none() {
            let lignes: Vec<String> = propre.lines().map(String::from).collect();
            let illisible = profils::modele_illisible(&lignes);
            if !illisible.is_empty() {
                interieur.erreur = illisible;
            }
        }
    }

    /// Ce que le programme `id` écrit, dans le journal ; lu au fil de l'eau pour ce qu'il dit de ses couches.
    pub(super) fn lire<R: tokio::io::AsyncRead + Unpin + Send + 'static>(
        self: &Arc<Self>,
        flux: R,
        id: u64,
    ) -> tokio::task::JoinHandle<()> {
        let moteur = self.clone();
        tokio::spawn(async move {
            let mut lignes = Lignes::new(flux);
            while let Ok(Some(ligne)) = lignes.suivante().await {
                moteur.ecrire(&ligne);
                moteur.noter_les_couches(id, &ligne);
                moteur.noter_la_lecture(id, &ligne);
                moteur.noter_la_mesure(id, &ligne);
                if let Some(debuts) = &moteur.debuts {
                    debuts.entendre(&ligne);
                }
            }
        })
    }

    /// La ligne « offloaded N/M layers to GPU » du programme `id`, quand elle est attendue : toutes ses couches sur
    /// sa carte, le modèle y est entier ; il en manque, c'est dit. Lue une fois, pour le programme qui tourne
    /// seulement.
    fn noter_les_couches(&self, id: u64, ligne: &str) {
        let propre = sans_couleurs(ligne);
        let Some((mises, toutes)) = profils::couches_mises(&propre) else {
            return;
        };
        let mut interieur = self.verrou();
        if !interieur.est_le_sien(id) {
            return;
        }
        if interieur.entier_si_dit == Some(id) {
            interieur.entier_si_dit = None;
            if profils::tout_sur_la_carte(&propre) == Some(true)
                && let Some(pose) = interieur.pose.as_mut()
            {
                pose.entier = true;
            }
        }
        if interieur.partie_si_dit != Some(id) {
            return;
        }
        interieur.partie_si_dit = None;
        let Some(avis) = dire_en_partie(mises, toutes) else {
            return;
        };
        interieur.ajouter_a_l_avis(&avis);
        drop(interieur);
        self.ecrire(&avis);
        self.avertir();
    }

    /// La ligne du programme `id` qui dit ses poids lus : ce que leur lecture a pris, gardé pour les ouvertures suivantes. Pas à
    /// côté d'une création, qui la ralentit.
    fn noter_la_lecture(&self, id: u64, ligne: &str) {
        let Some(secondes) = lecture::poids_lus(&sans_couleurs(ligne)) else {
            return;
        };
        let mut interieur = self.verrou();
        if !interieur.est_le_sien(id) {
            return;
        }
        let lecture = interieur.lecture.take();
        drop(interieur);
        if let Some((cle, facon)) = lecture.filter(|_| !self.creation_en_cours()) {
            self.options.constats.fichier_lu(&cle, facon, secondes);
        }
    }

    /// Une vitesse, ou des mots devinés, que le programme `id` vient d'écrire : gardés pour les prochains lancements, quand
    /// ils viennent d'une réponse écrite seule.
    fn noter_la_mesure(&self, id: u64, ligne: &str) {
        let (mesure, commence) = (constats::mesure(ligne), places::commence(ligne));
        let creation = (commence || mesure.is_some()) && self.creation_en_cours();
        let mut interieur = self.verrou();
        if interieur.est_le_sien(id) {
            if let Some(mesuree) = interieur.mesuree.as_mut().filter(|_| commence) {
                mesuree.creation = creation;
            }
            let seule = interieur.constat.en_cours.seule(ligne);
            let Some(mesure) = mesure.filter(|_| seule) else { return };
            let note = interieur.constat.noter(mesure);
            let cle = interieur.constat.cle.clone();
            let mesuree = match &note {
                Some(Note::Reponse { passage, .. }) => {
                    let mesuree = interieur
                        .mesuree
                        .as_mut()
                        .and_then(|mesuree| mesuree.avec(passage, creation));
                    mesuree.map(|mesuree| (mesuree, *passage))
                }
                Some(Note::Devines { .. }) | None => None,
            };
            drop(interieur);
            if let Some((mesuree, passage)) = mesuree {
                self.mesurer(&mesuree, passage);
            }
            if let Some(note) = note {
                self.options.constats.garder(&cle, note);
            }
        }
    }
}
