//! Le garde-fou d'un message qui ne finirait pas : les réponses demandées au modèle, comptées pour toute la famille
//! d'un tour (le tour et ses sous-agents, qui partagent ce même compte). Passé chaque bloc de
//! `PASSAGES_MAX` réponses, l'utilisateur dit s'il faut continuer (« Continuer ? », Continuer ou Arrêter), dans la zone
//! des accords au-dessus de la saisie ; Continuer ouvre un nouveau bloc du même nombre.

use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::{Value, json};
use tokio::sync::{Mutex, mpsc, oneshot};

use super::agent::DemandeALaConduite;
use super::{Arret, Conduite, Reponse};
use crate::accords::Choix;
use crate::tour::{Attente, Effet, EtatTour};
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
    /// La réponse qui part dépasse le bloc : la question est posée dans la conversation principale, et la famille attend
    /// la réponse. Continuer : un nouveau bloc. Arrêter (ou « Arrêter » de la réponse) : le tour s'arrête, sans erreur.
    pub(super) async fn continuer_ou_arreter(&mut self) -> Result<(), Arret> {
        let reponses = self.reponses_du_tour.clone();
        let annulation = self.vivant.annulation.clone();
        let _seul = tokio::select! {
            seul = reponses.question.lock() => seul,
            () = annulation.annulee() => return Err(Arret::Arrete),
        };
        // Un autre membre de la famille a posé la question pendant l'attente et l'utilisateur a dit de continuer.
        if !reponses.depasse() {
            return Ok(());
        }
        let continuer = match self.famille.as_ref().and_then(|famille| famille.accords.clone()) {
            Some(principale) => self.continuer_par_la_principale(&principale).await?,
            None => self.demander_de_continuer(None, None).await?,
        };
        if continuer { Ok(()) } else { Err(Arret::Arrete) }
    }

    /// Un sous-agent : la conversation principale pose la question, où l'utilisateur la voit ; lui attend.
    async fn continuer_par_la_principale(
        &mut self,
        principale: &mpsc::UnboundedSender<DemandeALaConduite>,
    ) -> Result<bool, Arret> {
        let (retour, recu) = oneshot::channel();
        if principale.send(DemandeALaConduite::Continuer(retour)).is_err() {
            return Ok(false);
        }
        self.vivant.etape_attend_l_accord("", None);
        self.ecrire(EtatTour::Contexte, None, false).await?;
        let annulation = self.vivant.annulation.clone();
        let continuer = tokio::select! {
            dit = recu => dit.unwrap_or(false),
            () = annulation.annulee() => false,
        };
        self.vivant.etape_finie(None);
        self.ecrire(EtatTour::Contexte, None, false).await?;
        Ok(continuer)
    }

    /// « Continuer ? » posé dans cette conversation, le tour en attente jusqu'à la réponse. `effet` et `demandeur` : un
    /// sous-agent la fait poser pendant cet appel ; arrêté entre-temps, sa question s'efface (faux).
    pub(super) async fn demander_de_continuer(
        &mut self,
        effet: Option<&Effet>,
        demandeur: Option<&mut oneshot::Sender<bool>>,
    ) -> Result<bool, Arret> {
        let reponses = self.reponses_du_tour.clone();
        let id = uuid::Uuid::new_v4().to_string();
        let faites = reponses.faites().saturating_sub(1);
        let suspendue = self.vivant.etape_suspendue();
        self.vivant.etape_commence(Genre::Attend, "");
        let reprise = effet.and_then(|effet| self.a_reprendre(effet.appel(), None));
        self.changer(|d| {
            d.attente = Some(Attente::Accord {
                appel: effet.map(|effet| effet.appel().to_string()).unwrap_or_default(),
                demande: question(&id, faites),
                reprise,
            });
        });
        self.ecrire(EtatTour::Attente, effet, false).await?;
        let choix = self.reponse_a(&id, demandeur).await;
        self.vivant.etape_finie(None);
        self.vivant.etape_reprise(suspendue);
        self.changer(|d| d.attente = None);
        let continuer = match choix {
            Some(Choix::Autoriser | Choix::ToujoursAutoriser) => {
                reponses.continuer();
                true
            }
            None if !self.vivant.annulation.est_annulee() => false,
            Some(Choix::Refuser | Choix::Revoir) | None => return Err(Arret::Arrete),
        };
        let etat = if effet.is_some() {
            EtatTour::Effet
        } else {
            EtatTour::Contexte
        };
        self.ecrire(etat, effet, false).await?;
        Ok(continuer)
    }

    /// Ce que l'utilisateur répond à la demande `id`. Rien : le tour s'arrête, ou le sous-agent qui la faisait poser
    /// (`demandeur`) n'attend plus.
    pub(super) async fn reponse_a(&mut self, id: &str, demandeur: Option<&mut oneshot::Sender<bool>>) -> Option<Choix> {
        let annulation = self.vivant.annulation.clone();
        let parti = async {
            match demandeur {
                Some(demandeur) => demandeur.closed().await,
                None => std::future::pending().await,
            }
        };
        tokio::pin!(parti);
        loop {
            let recue = tokio::select! {
                reponse = self.reponses.recv() => reponse,
                () = annulation.annulee() => None,
                () = &mut parti => None,
            };
            match recue {
                Some(Reponse::Accord { id: dit, choix }) if dit == id => return Some(choix),
                // Une décision sur une proposition d'avant restée dans un autre onglet : refusée, la demande attend.
                Some(Reponse::Decision(decidee)) => {
                    let _ = decidee.retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                }
                Some(
                    Reponse::Accord { .. } | Reponse::SurPrises(_) | Reponse::Personnage { .. } | Reponse::Revue(_),
                ) => {}
                None => return None,
            }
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
