//! Lancer un sous-agent, et l'attendre : ce que rend l'appel `task` de la conversation principale.

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::{Map, json};
use tokio::sync::Mutex as MutexAsync;
use tokio::sync::mpsc;

use super::rapport::issue;
use super::{Famille, laisser_en_fond};
use crate::conduite::agent::DemandeALaConduite;
use crate::conduite::debut::commencer_avec;
use crate::conduite::reponses::Reponses;
use crate::conduite::{Commence, Nouveau, Services, Suivis, Vivant};
use crate::tour::DemandeDuTour;
use axolithe_core::{Annulation, Code};
use axolithe_outils::outil::Echec;
use axolithe_outils::sous_agent::{DEBUT, Demande, Fin, Lanceur, en_fond};
use axolithe_store::arrivees;

/// Le temps entre deux regards sur un sous-agent qui travaille.
const REGARD: Duration = Duration::from_millis(100);

/// Arrête ceux qu'une réponse attend encore quand ses appels finissent, même en route.
pub struct ArretALaFin(pub Annulation);

impl Drop for ArretALaFin {
    fn drop(&mut self) {
        self.0.annuler();
    }
}

/// Rend la main une fois la réponse de `vivant` finie.
async fn finie(vivant: &Vivant) {
    while !vivant.etat().fini() {
        tokio::time::sleep(REGARD).await;
    }
}

/// Le sous-agent qu'un appel a lancé, une fois parti.
#[derive(Clone, Default)]
pub struct Lance(Arc<Mutex<Option<Parti>>>);

#[derive(Clone)]
struct Parti {
    conversation: String,
    famille: Famille,
    /// Son tour, une fois commencé.
    vivant: Option<Arc<Vivant>>,
}

impl Lance {
    fn poser(&self, parti: Option<Parti>) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = parti;
    }

    /// Le résultat de l'appel quand la réponse principale s'arrête avant de le lire : le rapport d'un sous-agent déjà
    /// fini, ce que dit un sous-agent en fond, sinon `fin`. Rien : aucun sous-agent n'est parti.
    pub fn a_l_arret(&self, fin: &Fin) -> Option<String> {
        let parti = self.0.lock().unwrap_or_else(PoisonError::into_inner).clone()?;
        if parti.vivant.as_ref().is_some_and(|vivant| vivant.en_fond()) {
            return Some(en_fond(&parti.conversation));
        }
        let deja = parti.vivant.as_ref().filter(|vivant| vivant.etat().fini());
        let fin = deja.map_or_else(|| fin.clone(), |vivant| issue(vivant));
        Some(parti.famille.rendre(&parti.conversation, &fin))
    }
}

/// Le lanceur d'un appel `task` de la conversation principale.
pub struct LanceurDuTour {
    pub services: Arc<Services>,
    pub vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    pub suivis: Suivis,
    /// La conversation principale : la sienne, son projet, ce que sa page avait demandé, son historique gardé.
    pub conversation: String,
    pub projet: String,
    pub demande: DemandeDuTour,
    pub historique: bool,
    pub reponses: Arc<Reponses>,
    /// Le tour de la conversation principale : il montre les messages de ses sous-agents.
    pub tour: String,
    /// L'arrêt de la réponse principale : il arrête les sous-agents qu'elle attend ; et la fin de ses appels.
    pub annulation: Annulation,
    pub fin: Annulation,
    /// Les demandes d'accord de la réponse principale.
    pub accords: mpsc::UnboundedSender<DemandeALaConduite>,
    pub appel: String,
    /// Déjà lancé avec les autres sous-agents de la réponse : il n'y a qu'à l'attendre.
    pub prelance: Mutex<Option<tokio::task::JoinHandle<Result<String, Echec>>>>,
    /// Le sous-agent lancé pour cet appel, une fois parti (partagé avec son lancement d'avance).
    pub lance: Lance,
}

impl LanceurDuTour {
    /// La conversation du sous-agent : celle de `task_id` (un sous-agent de cette conversation, à reprendre), ou une
    /// neuve.
    async fn conversation(&self, demande: &Demande) -> Result<String, Echec> {
        let Some(id) = &demande.task_id else {
            return Ok(uuid::Uuid::new_v4().to_string());
        };
        let lu = {
            let id = id.clone();
            self.services
                .base
                .faire(move |connexion| axolithe_store::sous_agents::parente(connexion, &id))
                .await
        };
        match lu {
            Ok(Some(parente)) if parente.parent == self.conversation => Ok(id.clone()),
            _ => Err(Echec::new(format!(
                "Unknown task_id: {id} is not a subagent of this conversation. Leave task_id empty to start a new one."
            ))),
        }
    }

    /// L'utilisateur a écrit avant que ce sous-agent ne soit là : personne ne l'attendra.
    async fn un_message_attendait(&self) -> bool {
        let conversation = self.conversation.clone();
        let attendent = self
            .services
            .base
            .faire(move |connexion| arrivees::en_attente(connexion, &conversation))
            .await;
        attendent.is_ok_and(|attendent| !attendent.is_empty())
    }

    /// Le sous-agent `conversation` commence ; son tour.
    async fn commencer(&self, demande: &Demande, conversation: &str) -> Result<Arc<Vivant>, Echec> {
        let nouveau = Nouveau {
            conversation: conversation.to_string(),
            projet: self.projet.clone(),
            message: json!({"role": "user", "content": format!("{DEBUT}{}", demande.prompt)}),
            copies: Map::new(),
            demande: self.demande.clone(),
            consignes: Some(String::new()),
            revision: None,
            historique: self.historique,
            messages: None,
            consignes_globales: String::new(),
            regenerer: false,
            au_fil: false,
        };
        let famille = Famille {
            parent: self.conversation.clone(),
            appel: self.appel.clone(),
            genre: demande.genre,
            nom: demande.description.clone(),
            reponses: self.reponses.clone(),
            accords: Some(self.accords.clone()),
            rapports: Arc::default(),
            messages: Arc::default(),
            tour_parent: self.tour.clone(),
            lien: Arc::default(),
        };
        let mut parti = Parti {
            conversation: conversation.to_string(),
            famille: famille.clone(),
            vivant: None,
        };
        self.lance.poser(Some(parti.clone()));
        let commence = commencer_avec(
            self.services.clone(),
            nouveau,
            self.vivants.clone(),
            self.suivis.clone(),
            None,
            Some(famille),
        )
        .await;
        let refus = match commence {
            Ok(Commence::Tour(vivant, _)) => {
                // La page de la conversation principale dessine son bloc et suit son tour.
                crate::evenement::publier(
                    &self.services.fil,
                    &self.tour,
                    &self.conversation,
                    &crate::evenement::EvenementTour::SousAgent {
                        appel: self.appel.clone(),
                        conversation: conversation.to_string(),
                        nom: demande.description.clone(),
                        genre: demande.genre.nom().to_string(),
                    },
                );
                parti.vivant = Some(vivant.clone());
                self.lance.poser(Some(parti));
                return Ok(vivant);
            }
            Err(probleme) if probleme.code != Code::BoucleTourEnCours => {
                format!("This subagent could not start: {}", probleme.texte())
            }
            Ok(Commence::EnAttente(_)) | Err(_) => format!(
                "This subagent is still working: wait for its result before resuming it (task_id: {conversation})."
            ),
        };
        self.lance.poser(None);
        Err(Echec::new(refus))
    }
}

impl Lanceur for LanceurDuTour {
    fn lancer<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, Result<String, Echec>> {
        Box::pin(async move {
            let prelance = self.prelance.lock().unwrap_or_else(PoisonError::into_inner).take();
            if let Some(prelance) = prelance {
                return prelance
                    .await
                    .unwrap_or_else(|erreur| Err(Echec::new(erreur.to_string())));
            }
            let conversation = self.conversation(demande).await?;
            let vivant = self.commencer(demande, &conversation).await?;
            if self.un_message_attendait().await {
                laisser_en_fond(&self.services.fil, std::slice::from_ref(&vivant), &self.conversation);
            }
            // Axolithe attend sa fin, ou qu'il passe en fond ; la réponse principale arrêtée l'arrête, une seule fois : un arrêt
            // donné le reste, et le regarder de nouveau tournerait à vide sans laisser le sous-agent finir.
            tokio::select! {
                () = finie(&vivant) => {}
                () = vivant.passe_en_fond() => {}
                () = self.annulation.annulee() => vivant.arreter_avec_sa_reponse(),
                () = self.fin.annulee() => vivant.arreter_avec_sa_reponse(),
            }
            if vivant.en_fond() {
                return Ok(en_fond(&conversation));
            }
            finie(&vivant).await;
            Ok(vivant.rapport())
        })
    }
}

impl Vivant {
    /// Le rapport de ce sous-agent, fini : le résultat de l'appel qui l'attendait.
    fn rapport(&self) -> String {
        let fin = issue(self);
        self.famille
            .as_ref()
            .map(|famille| famille.rendre(&self.conversation, &fin))
            .unwrap_or_default()
    }
}
