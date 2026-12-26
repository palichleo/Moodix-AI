//! Attendu, ou en fond : la règle, à ce seul endroit.
//!
//! Un sous-agent est attendu par la réponse qui l'a lancé : elle rend son rapport comme le résultat de l'appel, et l'arrête en
//! s'arrêtant. L'utilisateur écrit dans sa conversation pendant qu'il travaille : il passe en fond (`Vivant::laisser`), et n'en
//! revient pas. Son appel rend « running », le message part, et ni la fin de cette réponse ni « Interrompre » ne l'arrêtent plus.
//! `Donnees::fond` le dit, à la page aussi, qui lui donne une ligne au-dessus de la saisie.
//!
//! - Son rapport attend dans la boîte d'arrivée, déposé dans l'écriture même de sa fin (`Conduite::rapport_a_deposer`) : il arrive une
//!   fois, même si Axolithe s'arrête à cet instant. Fini juste quand l'utilisateur écrit, il va à l'appel ou à la boîte, jamais aux
//!   deux (`Lien::clos`, sous le verrou de son état).
//! - Le dernier fini rappelle le modèle, une fois pour tous (`apres_la_fin`, puis `programmes`). Arrêté par l'utilisateur, il ne
//!   rappelle personne à lui seul ; coupé avec Axolithe ou sa conversation, jamais.
//! - Ses questions (un accord, « Continuer ? »), il les pose lui-même, à son nom, dans son propre tour : elles se retrouvent après un
//!   arrêt comme les autres. Celle que la réponse posait pour lui garde son identifiant : la page n'en voit qu'une.
//! - Son appel quitte la conversation (« Régénérer », « Modifier ») : il s'arrête, et elle n'en apprend rien (`suivre`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, MutexGuard, PoisonError};

use serde_json::Value;
use tokio::sync::{Mutex as MutexAsync, oneshot};

use super::Famille;
use super::rapport::fin_de;
use crate::conduite::vivant::arreter_et_attendre;
use crate::conduite::{Boucle, Conduite, Services, Suivis, Vivant, programmes};
use crate::evenement::EvenementTour;
use crate::tour::{Donnees, EtatTour, Fond};
use axolithe_core::evenements::Fil;
use axolithe_core::{Annulation, Probleme};
use axolithe_outils::Demande;
use axolithe_outils::sous_agent::Fin;
use axolithe_store::conversations;

/// Ce qui tient un sous-agent à la réponse qui l'attend.
#[derive(Debug, Default)]
pub struct Lien {
    /// Donné quand il passe en fond.
    lache: Annulation,
    /// Sa fin s'écrit : qui l'attendait à cet instant a son rapport.
    clos: AtomicBool,
    /// Son appel a quitté la conversation.
    renvoye: AtomicBool,
}

impl Lien {
    /// Celui d'un sous-agent en fond, retrouvé après un arrêt ; `renvoye` : la conversation n'a plus son appel.
    pub(super) fn retrouve(renvoye: bool) -> Lien {
        let lien = Lien {
            renvoye: AtomicBool::new(renvoye),
            ..Lien::default()
        };
        lien.lache.annuler();
        lien
    }

    pub(in crate::conduite) fn renvoye(&self) -> bool {
        self.renvoye.load(Ordering::SeqCst)
    }
}

/// Le rapport d'un sous-agent en fond, à déposer dans la boîte de sa conversation principale (`arrivees::deposer_un_rapport`).
pub(in crate::conduite) struct Depot {
    pub principale: String,
    pub rapport: String,
    pub rappelle: bool,
}

impl Famille {
    pub(super) fn fond(&self) -> Fond {
        Fond {
            principale: self.parent.clone(),
            appel: self.appel.clone(),
            reponse: self.tour_parent.clone(),
            nom: self.nom.clone(),
            genre: self.genre.nom().to_string(),
        }
    }
}

impl Vivant {
    fn tenu(&self) -> MutexGuard<'_, (EtatTour, Donnees)> {
        self.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Un sous-agent que plus aucune réponse n'attend.
    pub(in crate::conduite) fn en_fond(&self) -> bool {
        self.tenu().1.fond.is_some()
    }

    /// La conversation dont une réponse attend ce sous-agent.
    pub(in crate::conduite) fn attendu_par(&self) -> Option<&str> {
        let famille = self.famille.as_ref()?;
        (!self.en_fond()).then_some(famille.parent.as_str())
    }

    /// Un sous-agent en fond de `conversation`, pas encore fini : son rapport n'est pas dans la boîte.
    fn travaille_en_fond_pour(&self, conversation: &str) -> bool {
        let tenu = self.tenu();
        !tenu.0.fini() && tenu.1.fond.as_ref().is_some_and(|fond| fond.principale == conversation)
    }

    /// Il passe en fond. Faux : il y est déjà, ou il finit, et la réponse qui l'attend a son rapport dans un instant.
    fn laisser(&self) -> bool {
        let Some(famille) = &self.famille else { return false };
        let mut tenu = self.tenu();
        if tenu.1.fond.is_some() || famille.lien.clos.load(Ordering::SeqCst) || self.annulation.est_annulee() {
            return false;
        }
        tenu.1.fond = Some(famille.fond());
        famille.lien.lache.annuler();
        true
    }

    /// Rend la main une fois ce sous-agent en fond ; jamais pour une conversation de l'utilisateur.
    pub(in crate::conduite) async fn passe_en_fond(&self) {
        match &self.famille {
            Some(famille) => famille.lien.lache.annulee().await,
            None => std::future::pending().await,
        }
    }

    /// Une question confiée à la réponse qui l'attend : posée à l'utilisateur, ou décidée sans l'être (faux). Rien : il passe en fond
    /// avant qu'elle ne s'en occupe, et la reprend.
    pub(in crate::conduite) async fn question_posee(&self, posee: oneshot::Receiver<()>) -> Option<bool> {
        tokio::select! {
            biased;
            posee = posee => Some(posee.is_ok()),
            () = self.annulation.annulee() => Some(false),
            () = self.passe_en_fond() => None,
        }
    }

    /// Ce qu'elle en a fait décider. Elle s'en est occupée : c'est elle qui la rend, même quand il passe en fond, et une réponse de
    /// l'utilisateur ne se perd pas entre les deux. Rien : rendue sans être décidée, il la reprend.
    pub(in crate::conduite) async fn question_decidee(&self, retour: oneshot::Receiver<bool>) -> Option<bool> {
        let decidee = tokio::select! {
            biased;
            decidee = retour => decidee.ok(),
            () = self.annulation.annulee() => Some(false),
        };
        // Sa réponse partie sans la décider, et lui toujours attendu : il s'arrête avec elle.
        decidee.or_else(|| (!self.en_fond()).then_some(false))
    }

    /// « Arrêter » à « Continuer ? » : en fond, c'est lui que l'utilisateur arrête, et son rapport le dit.
    pub(in crate::conduite) fn ne_continue_pas(&self) {
        if self.en_fond() {
            self.arret_demande.store(true, Ordering::SeqCst);
        }
    }

    /// La réponse qui l'attendait s'arrête : lui aussi, sauf s'il vient de passer en fond.
    pub(super) fn arreter_avec_sa_reponse(&self) {
        if self.tenu().1.fond.is_none() {
            self.annulation.annuler();
        }
    }
}

/// L'utilisateur vient d'écrire dans `conversation` : ceux de `vivants` que sa réponse attendait passent en fond.
pub(in crate::conduite) fn laisser_en_fond(fil: &Arc<Fil>, vivants: &[Arc<Vivant>], conversation: &str) {
    for vivant in vivants {
        if vivant.attendu_par() == Some(conversation) && vivant.laisser() {
            let etat = vivant.etat();
            let dit = EvenementTour::Etat {
                etat,
                tour: vivant.vue(),
            };
            crate::evenement::publier(fil, &vivant.id, &vivant.conversation, &dit);
        }
    }
}

/// Un sous-agent de `conversation` travaille encore en fond, ou vous attend.
pub(in crate::conduite) fn un_agent_en_fond(vivants: &[Arc<Vivant>], conversation: &str) -> bool {
    vivants.iter().any(|vivant| vivant.travaille_en_fond_pour(conversation))
}

/// `conversation` garde maintenant `messages` : ceux de ses sous-agents en fond dont l'appel n'y est plus s'arrêtent.
pub(in crate::conduite) fn suivre(vivants: &[Arc<Vivant>], conversation: &str, messages: &[Value]) {
    for vivant in vivants
        .iter()
        .filter(|vivant| vivant.travaille_en_fond_pour(conversation))
    {
        let Some(famille) = &vivant.famille else { continue };
        if super::rapport::appel_de(messages, &famille.appel).is_none() {
            famille.lien.renvoye.store(true, Ordering::SeqCst);
            vivant.annulation.annuler();
        }
    }
}

/// `vivant` a fini. En fond, c'est peut-être le dernier de sa conversation : le modèle y est rappelé. Coupé sans que l'utilisateur
/// l'arrête (Axolithe fermé, sa conversation partie), il ne rappelle personne.
pub(in crate::conduite) async fn apres_la_fin(
    services: Arc<Services>,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    vivant: &Vivant,
) {
    let Some(fond) = vivant.tenu().1.fond.clone() else {
        return;
    };
    if vivant.etat() == EtatTour::Interrompu && !vivant.arret_demande.load(Ordering::SeqCst) {
        return;
    }
    programmes::repondre(services, vivants, suivis, fond.principale).await;
}

impl Conduite {
    /// Ce sous-agent finit dans l'état `etat` : en fond, son rapport se dépose dans la même écriture. Attendu, ou son appel parti
    /// de la conversation : rien. À partir d'ici, il ne change plus de main.
    pub(in crate::conduite) fn rapport_a_deposer(&self, etat: EtatTour) -> Option<Depot> {
        let famille = self.famille.as_ref().filter(|_| etat.fini())?;
        let donnees = {
            let tenu = self.vivant.tenu();
            famille.lien.clos.store(true, Ordering::SeqCst);
            tenu.1.clone()
        };
        let fond = donnees.fond.as_ref().filter(|_| !famille.lien.renvoye())?;
        let fin = fin_de(etat, &donnees);
        Some(Depot {
            principale: fond.principale.clone(),
            rapport: famille.rendre(&self.vivant.conversation, &fin),
            rappelle: matches!(fin, Fin::Fini(_) | Fin::Echec(_)),
        })
    }

    /// L'adresse que `demande` veut lire est dans la conversation principale : en fond, ce sous-agent juge lui-même ses demandes,
    /// avec ce qu'elle savait en les jugeant pour lui.
    pub(in crate::conduite) async fn vue_par_la_principale(&self, demande: &Demande) -> bool {
        use axolithe_outils::Genre as Quoi;
        let Some(famille) = self
            .famille
            .as_ref()
            .filter(|_| matches!(demande.genre, Quoi::Web | Quoi::Lecture))
        else {
            return false;
        };
        let gardee = {
            let vivants = self.vivants.lock().await;
            let la = vivants.iter().find(|vivant| vivant.conversation == famille.parent);
            la.and_then(|vivant| vivant.gardee())
        };
        let lue = match gardee {
            Some(gardee) => Ok(gardee),
            None => {
                let (dossier, id) = (self.services.historique_dossier.clone(), famille.parent.clone());
                let base = &self.services.base;
                base.faire(move |connexion| conversations::lire(connexion, &dossier, &id))
                    .await
            }
        };
        match lue {
            Ok(lue) => {
                crate::conduite::agent::adresse_dite(lue["messages"].as_array().map_or(&[], Vec::as_slice), demande)
            }
            Err(probleme) => {
                tracing::warn!("Conversation principale illisible : {probleme}");
                false
            }
        }
    }
}

impl Boucle {
    /// `conversation` vient d'être enregistrée : ceux de ses sous-agents en fond dont l'appel n'y est plus s'arrêtent, sans rappeler
    /// personne.
    pub async fn suivre_la_conversation(&self, conversation: &str) -> Result<(), Probleme> {
        if !un_agent_en_fond(&self.vivants.lock().await, conversation) {
            return Ok(());
        }
        let id = conversation.to_string();
        let base = &self.services.base;
        let messages = base
            .faire(move |connexion| conversations::messages_de(connexion, &id))
            .await?;
        suivre(&self.vivants.lock().await, conversation, &messages);
        Ok(())
    }

    /// Les sous-agents en fond que `concerne(conversation principale, projet)` désigne s'arrêtent, et leurs rapports sont déposés :
    /// leur conversation part, son projet, ou Axolithe redémarre. Aucun ne rappelle le modèle.
    pub async fn arreter_ceux_en_fond(&self, concerne: impl Fn(&str, &str) -> bool) {
        let mut vivants = self.vivants.lock().await.clone();
        vivants.retain(|vivant| {
            let (etat, donnees) = &*vivant.tenu();
            let fond = donnees.fond.as_ref().filter(|_| !etat.fini());
            fond.is_some_and(|fond| concerne(&fond.principale, &donnees.projet))
        });
        arreter_et_attendre(&vivants).await;
    }

    /// Un tour du projet `projet` n'est pas fini, qu'il travaille ou qu'il attende ; ses sous-agents en fond, que la suppression
    /// du projet arrête, ne comptent pas.
    pub async fn pas_fini_dans(&self, projet: &str) -> bool {
        let vivants = self.vivants.lock().await;
        vivants.iter().any(|vivant| {
            let (etat, donnees) = &*vivant.tenu();
            donnees.projet == projet && !etat.fini() && donnees.fond.is_none()
        })
    }
}
