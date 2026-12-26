//! Un passage muet (après une création, une annonce, un résumé) : le modèle répond sans réfléchir. Dans un tour qui
//! réfléchit, sa demande s'écrit comme les autres, avec un budget de réflexion nul (`Reflexion::Retenue`) : le moteur
//! reprend ce qu'il a déjà lu. Couper la réflexion par le gabarit change le tout début de la demande de Qwen4, et la
//! conversation entière est relue, une fois à ce passage et une fois au suivant.
//!
//! Un moteur ou un modèle qui ne tient pas ce budget se met à réfléchir : le passage est arrêté et redemandé, réflexion
//! coupée par le gabarit, comme tous les suivants de cette conversation avec ce modèle.

use axolithe_agent::reflexion::Reflexion;
use axolithe_core::Annulation;

use super::Conduite;
use crate::evenement::EvenementTour;

/// Les caractères de réflexion permis à un passage retenu : quelques mots passent, une vraie réflexion non.
const PENSEE_TOLEREE: usize = 200;

/// Ce qu'un passage retenu a pensé quand même.
#[derive(Default)]
pub(super) struct Retenue {
    pensee: usize,
}

impl Retenue {
    /// Ces mots de plus sont-ils de trop ?
    pub(super) fn deborde(&mut self, raison: &str) -> bool {
        self.pensee += raison.trim().chars().count();
        self.pensee > PENSEE_TOLEREE
    }

    pub(super) fn a_deborde(&self) -> bool {
        self.pensee > PENSEE_TOLEREE
    }
}

/// L'arrêt d'un seul passage, qui suit celui du tour.
pub(super) struct ArretDuPassage {
    pub(super) arret: Annulation,
    lien: tokio::task::JoinHandle<()>,
}

impl ArretDuPassage {
    pub(super) fn du_tour(tour: &Annulation) -> Self {
        let arret = Annulation::new();
        let lien = tokio::spawn({
            let (tour, arret) = (tour.clone(), arret.clone());
            async move {
                tour.annulee().await;
                arret.annuler();
            }
        });
        ArretDuPassage { arret, lien }
    }
}

impl Drop for ArretDuPassage {
    fn drop(&mut self) {
        self.lien.abort();
    }
}

impl Conduite {
    /// La réflexion d'un passage muet de ce tour.
    pub(super) fn reflexion_muette(&self, distant: bool) -> Reflexion {
        let retenue = !distant && !self.suivi.reflechit_quand_meme && self.donnees().demande.thinking.reflechit();
        if retenue { Reflexion::Retenue } else { Reflexion::Aucune }
    }

    /// Ce modèle ne sait pas se taire ainsi : les passages muets suivants coupent sa réflexion par son gabarit. Le passage
    /// qui l'a montré ne compte pas, et la page efface ce qu'elle en a reçu.
    pub(super) fn ne_plus_retenir(&mut self) {
        tracing::info!(
            "Réflexion coupée par le gabarit dans la conversation {} : ce modèle ne tient pas un budget nul.",
            self.vivant.conversation
        );
        self.suivi.reflechit_quand_meme = true;
        self.garder_le_suivi();
        self.reponses_du_tour.rendre();
        self.publier(EvenementTour::Redemande { note: String::new() });
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn quelques_mots_passent_une_vraie_reflexion_non() {
        let mut retenue = Retenue::default();
        assert!(!retenue.deborde("\n") && !retenue.deborde("Rien à ajouter."));
        assert!(!retenue.a_deborde());
        assert!(retenue.deborde(&"mot ".repeat(60)));
        assert!(retenue.a_deborde());
    }

    #[tokio::test]
    async fn le_passage_s_arrete_seul_ou_avec_le_tour() {
        let tour = Annulation::new();
        let passage = ArretDuPassage::du_tour(&tour);
        passage.arret.annuler();
        assert!(!tour.est_annulee());
        let passage = ArretDuPassage::du_tour(&tour);
        assert!(!passage.arret.est_annulee());
        tour.annuler();
        tokio::time::timeout(axolithe_essais::AU_PLUS, passage.arret.annulee())
            .await
            .unwrap();
    }
}
