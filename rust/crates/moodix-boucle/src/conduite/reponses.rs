//! Le garde-fou d'un message qui ne finirait pas : les réponses demandées au modèle, comptées pour toute la famille
//! d'un tour (le tour et, demain, ses sous-agents, qui partagent ce même compte). Passé chaque bloc de
//! `PASSAGES_MAX` réponses, l'utilisateur dit s'il faut continuer (« Continuer ? », Continuer ou Arrêter), dans la zone
//! des accords au-dessus de la saisie ; Continuer ouvre un nouveau bloc du même nombre.

use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::{Value, json};
use tokio::sync::Mutex;

use super::{Arret, Conduite, Reponse};
use crate::accords::Choix;
use crate::tour::{Attente, EtatTour};
use moodix_core::{Code, Probleme};
use moodix_store::etapes::Genre;

/// Le compte des réponses d'une famille de tours.
#[derive(Debug)]
pub struct Reponses {
    /// Les réponses demandées depuis le message de l'utilisateur.
    faites: AtomicU32,
    /// Au-delà, la question est posée.
    seuil: AtomicU32,
    /// La taille d'un bloc (`Modeles::passages_max`).
    bloc: u32,
    /// Un seul membre de la famille pose la question à la fois ; les autres attendent sa réponse.
    question: Mutex<()>,
}

impl Reponses {
    pub fn new(bloc: u32) -> Self {
        Reponses {
            faites: AtomicU32::new(0),
            seuil: AtomicU32::new(bloc),
            bloc,
            question: Mutex::new(()),
        }
    }

    /// Une réponse de plus ; vrai quand elle dépasse le bloc en cours (la question est à poser avant elle).
    pub fn compter(&self) -> bool {
        let faites = self.faites.fetch_add(1, Ordering::SeqCst) + 1;
        faites > self.seuil.load(Ordering::SeqCst)
    }

    /// Une réponse comptée qui n'est pas partie (la demande allégée d'abord, ou refusée par le modèle pour sa taille).
    pub fn rendre(&self) {
        let mut faites = self.faites.load(Ordering::SeqCst);
        while faites > 0 {
            match self
                .faites
                .compare_exchange(faites, faites - 1, Ordering::SeqCst, Ordering::SeqCst)
            {
                Ok(_) => return,
                Err(lu) => faites = lu,
            }
        }
    }

    /// Les réponses demandées jusque-là.
    pub fn faites(&self) -> u32 {
        self.faites.load(Ordering::SeqCst)
    }

    /// Le bloc en cours, en réponses (ce que la question dit).
    pub fn seuil(&self) -> u32 {
        self.seuil.load(Ordering::SeqCst)
    }

    /// Continuer : un nouveau bloc, compté depuis les réponses déjà faites.
    fn continuer(&self) {
        let faites = self.faites();
        self.seuil.store(faites.saturating_sub(1) + self.bloc, Ordering::SeqCst);
    }

    /// Toujours au-delà du seuil (un autre membre de la famille a déjà eu sa réponse, ou non) ?
    fn depasse(&self) -> bool {
        self.faites() > self.seuil()
    }
}

/// Ce que la page montre au-dessus de la saisie : la question, et le nombre de réponses déjà faites.
pub fn question(id: &str, faites: u32) -> Value {
    json!({"kind": "continuer", "id": id, "reponses": faites})
}

impl Conduite {
    /// La réponse qui part dépasse le bloc : la question est posée, le tour en attente jusqu'à la réponse. Continuer :
    /// un nouveau bloc. Arrêter (ou « Arrêter » de la réponse) : le tour s'arrête, sans erreur.
    pub(super) async fn continuer_ou_arreter(&mut self) -> Result<(), Arret> {
        let reponses = self.reponses_du_tour.clone();
        let _seul = reponses.question.lock().await;
        // Un autre membre de la famille a posé la question pendant l'attente et l'utilisateur a dit de continuer.
        if !reponses.depasse() {
            return Ok(());
        }
        let id = uuid::Uuid::new_v4().to_string();
        let faites = reponses.faites().saturating_sub(1);
        self.vivant.etape_commence(Genre::Attend, "");
        self.changer(|d| {
            d.attente = Some(Attente::Accord {
                appel: String::new(),
                demande: question(&id, faites),
            });
        });
        self.ecrire(EtatTour::Attente, None, false).await?;
        let annulation = self.vivant.annulation.clone();
        let choix = loop {
            let recue = tokio::select! {
                reponse = self.reponses.recv() => reponse,
                () = annulation.annulee() => None,
            };
            match recue {
                Some(Reponse::Accord { id: dit, choix }) if dit == id => break Some(choix),
                // Une décision sur une proposition d'avant restée dans un autre onglet : refusée, la question attend.
                Some(Reponse::Decision(decidee)) => {
                    let _ = decidee.retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                }
                Some(Reponse::Accord { .. } | Reponse::SurPrises(_) | Reponse::Personnage { .. }) => {}
                None => break None,
            }
        };
        self.vivant.etape_finie(None);
        self.changer(|d| d.attente = None);
        match choix {
            Some(Choix::Autoriser | Choix::ToujoursAutoriser) => {
                reponses.continuer();
                self.ecrire(EtatTour::Contexte, None, false).await?;
                Ok(())
            }
            Some(Choix::Refuser) | None => Err(Arret::Arrete),
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_question_vient_apres_chaque_bloc_et_continuer_en_ouvre_un_autre() {
        let reponses = Reponses::new(3);
        assert!(!reponses.compter());
        assert!(!reponses.compter());
        assert!(!reponses.compter());
        assert!(reponses.compter());
        reponses.continuer();
        assert!(!reponses.depasse());
        assert!(!reponses.compter());
        assert!(!reponses.compter());
        assert!(reponses.compter());
        assert_eq!(reponses.faites(), 7);
    }

    #[test]
    fn une_reponse_rendue_ne_compte_pas() {
        let reponses = Reponses::new(1);
        assert!(!reponses.compter());
        reponses.rendre();
        assert!(!reponses.compter());
        assert!(reponses.compter());
    }
}
