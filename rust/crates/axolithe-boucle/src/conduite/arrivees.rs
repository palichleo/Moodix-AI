//! La boîte d'arrivée dans la boucle (`axolithe_store::arrivees`) : un message écrit pendant qu'Axolithe répond attend
//! dans la boîte de sa conversation au lieu d'être refusé ; il part avant la prochaine réponse du modèle, même en plein
//! travail (`livrer`), et une réponse qui finit avec des messages en attente en lance une nouvelle (`relancer`). Un
//! message part une seule fois : il est pris (marqué parti), puis effacé dans l'écriture même de la conversation.
//! « Arrêter », une erreur ou un redémarrage ne relancent rien : les messages restent en attente, à modifier ou
//! retirer, et partent avec le message suivant.
//!
//! Ce qu'Axolithe annonce au modèle (la fin d'un programme, d'une lecture, le rapport d'un sous-agent en fond) part par le même
//! chemin, sans un mot à l'écran : il rejoint la conversation avant la réponse suivante, et devant ce que l'utilisateur a écrit
//! (`messages_de`). `programmes` dit quand un avis lance une réponse à lui seul.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use serde_json::{Value, json};
use tokio::sync::Mutex as MutexAsync;

use super::debut::{commencer_avec, remettre_les_copies};
use super::memoire::{self, ARappeler};
use super::vivant::une_reponse_en_cours;
use super::{Arret, Conduite, Nouveau, Services, Suivis, Vivant};
use crate::evenement::EvenementTour;
use crate::tour::EtatTour;
use axolithe_agent::valeur::ecrit_par_l_utilisateur;
use axolithe_store::arrivees::{self, Arrivee, Origine};
use axolithe_store::bilan::Bilan;
use axolithe_store::js::longueur;
use axolithe_store::messages::TEXTE_MAX;

/// Ce que donne un message envoyé : une réponse qui commence, ou un message mis en attente (une réponse tourne déjà
/// dans sa conversation).
pub enum Commence {
    /// Régénérée : ce que la conversation garde, son message le dernier.
    Tour(Arc<Vivant>, Option<Vec<Value>>),
    EnAttente(Arrivee),
}

/// Des messages pris dans la boîte pour une réponse qui commence : ceux d'avant son message, et tous ceux à effacer
/// une fois la conversation écrite.
pub(super) struct DeLaBoite {
    pub avant: Vec<Value>,
    pub ids: Vec<i64>,
    /// Aucun message : c'est la suite d'une création.
    pub suite: Option<super::suite::Depart>,
}

/// Ce que des arrivées ajoutent à la conversation : ce qu'Axolithe annonce, tous les rapports de sous-agents en un seul message,
/// puis ce que l'utilisateur a écrit, ses images avec leurs copies.
pub(super) fn messages_de(pris: &[Arrivee]) -> Vec<Value> {
    let de = |origine: Origine| pris.iter().filter(move |arrivee| arrivee.origine == origine);
    let message = |arrivee: &Arrivee| arrivee.nouveau.get("message").cloned().unwrap_or(Value::Null);
    let mut messages: Vec<Value> = de(Origine::Programme).map(message).collect();
    let mut rapports: Vec<Value> = Vec::new();
    for rapport in de(Origine::SousAgent).map(message) {
        let dit = rapport["content"].as_str().unwrap_or_default();
        // (Un message a sa taille, au-delà de laquelle la conversation ne s'écrirait plus.)
        let ensemble = rapports.last().and_then(|avant| avant["content"].as_str());
        let ensemble = ensemble
            .map(|avant| format!("{avant}\n{dit}"))
            .filter(|ensemble| longueur(ensemble) <= TEXTE_MAX);
        match (ensemble, rapports.last_mut()) {
            (Some(ensemble), Some(avant)) => avant["content"] = json!(ensemble),
            _ => rapports.push(rapport),
        }
    }
    messages.extend(rapports);
    for arrivee in de(Origine::Utilisateur) {
        let mut sien = [message(arrivee)];
        if let Some(copies) = arrivee.nouveau.get("copies").and_then(Value::as_object) {
            remettre_les_copies(&mut sien, copies);
        }
        messages.extend(sien);
    }
    messages
}

/// La demande gardée dans la boîte pour `nouveau`.
pub(super) fn a_deposer(nouveau: &Nouveau) -> Value {
    json!({
        "conversation": nouveau.conversation,
        "projet": nouveau.projet,
        "message": nouveau.message,
        "copies": nouveau.copies,
        "demande": nouveau.demande,
        "consignes": nouveau.consignes,
        "historique": nouveau.historique,
        "consignes_globales": nouveau.consignes_globales,
    })
}

/// La demande d'une réponse lancée depuis la boîte : celle du message `arrivee`, sans révision tenue.
fn nouveau_de(arrivee: &Arrivee) -> Nouveau {
    let n = &arrivee.nouveau;
    Nouveau {
        conversation: arrivee.conversation.clone(),
        projet: n.get("projet").and_then(Value::as_str).unwrap_or("inbox").to_string(),
        message: n.get("message").cloned().unwrap_or(Value::Null),
        copies: n.get("copies").and_then(Value::as_object).cloned().unwrap_or_default(),
        demande: serde_json::from_value(n.get("demande").cloned().unwrap_or(Value::Null)).unwrap_or_default(),
        consignes: n.get("consignes").and_then(Value::as_str).map(str::to_string),
        revision: None,
        historique: n.get("historique") != Some(&Value::Bool(false)),
        messages: None,
        consignes_globales: n
            .get("consignes_globales")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        regenerer: false,
        au_fil: false,
    }
}

impl Conduite {
    /// Avant la prochaine réponse du modèle : les messages qui attendent dans la boîte de la conversation partent,
    /// dans l'ordre, à la suite de la conversation ; la page les montre (`Livres`). Pas entre une proposition annoncée et
    /// les mots qui l'annoncent : ils vont ensemble, et le message part après elle.
    pub(super) async fn livrer(&mut self) -> Result<(), Arret> {
        // Un passage caché n'écrit rien dans la conversation : un message qu'il prendrait n'y serait jamais.
        if self.donnees().plan.is_some() || self.vivant.cachee() {
            return Ok(());
        }
        let conversation = self.vivant.conversation.clone();
        let pris = self
            .services
            .base
            .faire(move |connexion| arrivees::prendre(connexion, &conversation, usize::MAX))
            .await?;
        if pris.is_empty() {
            return Ok(());
        }
        self.a_effacer.extend(pris.iter().map(|arrivee| arrivee.id));
        // Ce qu'Axolithe annonce, rien d'autre : le modèle l'apprend, la page n'a rien à montrer.
        if pris.iter().all(|arrivee| arrivee.origine != Origine::Utilisateur) {
            // Devant un message encore sans réponse, comme à son départ : arrêté là, il est rendu, et doit être le dernier.
            let sans_reponse = self.messages.last().is_some_and(ecrit_par_l_utilisateur);
            let place = self.messages.len() - usize::from(sans_reponse);
            self.messages.splice(place..place, messages_de(&pris));
            self.ecrire(EtatTour::Contexte, None, true).await?;
            return Ok(());
        }
        let bilan = self.finir_le_bloc();
        self.livres = true;
        let arrives = messages_de(&pris);
        let neufs = memoire::a_retenir(&arrives);
        self.changer(|donnees| donnees.a_retenir += neufs);
        self.a_rappeler = ARappeler::Donner;
        self.manques.arrives(arrives.len());
        self.messages.extend(arrives);
        // Après une création, le modèle est rappelé sans rien montrer : jamais pour répondre à quelqu'un.
        self.silencieux = false;
        self.regarder_encore().await;
        self.publier(EvenementTour::Livres {
            arrivees: pris
                .iter()
                .filter(|arrivee| arrivee.origine == Origine::Utilisateur)
                .map(Arrivee::json)
                .collect(),
            bilan,
        });
        self.ecrire(EtatTour::Contexte, None, true).await?;
        Ok(())
    }

    /// Ce qu'Axolithe a gardé depuis le message précédent finit ici : son bilan y est posé. Rien de gardé encore : ce temps
    /// ira au bloc suivant.
    fn finir_le_bloc(&mut self) -> Option<Value> {
        let ms = self.ms_du_tour();
        let bilan = Bilan {
            suite: true,
            ..self.bilan_du_bloc(ms)
        };
        if !crate::bilan::poser(&bilan, &mut self.messages) {
            return None;
        }
        self.vitesses
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .nouveau_bloc();
        self.avant_le_bloc = Some(ms.unwrap_or_default());
        Some(bilan.json())
    }

    /// Ce que le tour a pris jusqu'ici, sans le temps passé à attendre l'utilisateur.
    pub(super) fn ms_du_tour(&self) -> Option<u64> {
        crate::bilan::du_tour(self.vivant.debut.map(|debut| debut.elapsed()), &self.donnees().etapes).ms
    }

    /// Le bilan du bloc en cours, le tour en étant à `ms`.
    pub(super) fn bilan_du_bloc(&self, ms: Option<u64>) -> Bilan {
        let (lus, ecrits) = self
            .vitesses
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .du_bloc();
        Bilan {
            ms: ms.map(|ms| ms.saturating_sub(self.avant_le_bloc.unwrap_or_default())),
            ..Bilan::default()
        }
        .avec_vitesses(lus, ecrits)
    }

    /// Un message attend dans la boîte de la conversation.
    pub(super) async fn un_message_attend(&self) -> bool {
        let conversation = self.vivant.conversation.clone();
        let attendent = self
            .services
            .base
            .faire(move |connexion| arrivees::en_attente(connexion, &conversation))
            .await;
        match attendent {
            Ok(attendent) => !attendent.is_empty(),
            Err(probleme) => {
                tracing::warn!("Boîte d'arrivée illisible : {probleme}");
                false
            }
        }
    }

    /// Un sous-agent a dit ses derniers mots. Vrai : sa boîte est fermée, il finit (ce qui lui est écrit ensuite est
    /// refusé, jamais mis en attente pour personne). Faux : un message y attend, écrit pendant ces mots ; il lui
    /// répond avant de finir. Sous le verrou des dépôts : aucun message ne passe entre les deux.
    pub(super) async fn clore(&self) -> bool {
        let _depots = self.vivants.lock().await;
        if !self.vivant.annulation.est_annulee() && self.un_message_attend().await {
            return false;
        }
        self.vivant.close.store(true, Ordering::SeqCst);
        true
    }
}

/// Une réponse finie (`etat`) : si des messages attendent dans la boîte de sa conversation, ils lancent la
/// suivante, le dernier comme son message, les autres avant lui ; aucun n'attend, la suite due à une création part
/// (`suite`). Seulement après une réponse finie : arrêtée ou en échec, ils restent en attente. Arrêtée par l'utilisateur, elle
/// ne retient pas ce qu'il attend d'autre (`programmes`). Un sous-agent en fond a sa propre règle (`sous_agents::fond`).
/// `essais` : ceux du passage caché qui finit (`suite::Depart`).
pub(super) async fn relancer(
    services: Arc<Services>,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    conversation: String,
    etat: EtatTour,
    vivant: Arc<Vivant>,
    essais: u32,
) {
    if vivant.en_fond() {
        return super::sous_agents::apres_la_fin(services, vivants, suivis, &vivant).await;
    }
    let arret = &vivant.annulation;
    // Un passage caché qui s'efface sans être arrêté : la conversation a été écrite ailleurs, la suite se juge de nouveau.
    let a_relire = etat == EtatTour::Interrompu && vivant.cachee() && !arret.est_annulee();
    if a_relire {
        return super::suite::enchainer(services, vivants, suivis, conversation, None, essais + 1).await;
    }
    if etat != EtatTour::Fini {
        if vivant.arret_demande.load(Ordering::SeqCst) {
            super::programmes::repondre(services, vivants, suivis, conversation).await;
        }
        return;
    }
    let pris = {
        let gardes = vivants.lock().await;
        // « Interrompre » pendant que la réponse finissait : elle est entière, mais ni les messages ni la suite ne repartent seuls.
        if arret.est_annulee() {
            if let Err(probleme) = super::suite::renoncer(&services, &gardes, &conversation).await {
                tracing::warn!("Suite d'une création non oubliée : {probleme}");
            }
            drop(gardes);
            if vivant.arret_demande.load(Ordering::SeqCst) {
                super::programmes::repondre(services, vivants, suivis, conversation).await;
            }
            return;
        }
        // Finie, elle reste là jusqu'à la suivante : ses appels se relisent même quand rien n'est gardé.
        if une_reponse_en_cours(&gardes, &conversation) {
            return;
        }
        let conversation = conversation.clone();
        services
            .base
            .faire(move |connexion| {
                // Aucun message : ce qui attend d'autre part avec la réponse suivante.
                if arrivees::en_attente(connexion, &conversation)?.is_empty() {
                    return Ok(Vec::new());
                }
                arrivees::prendre(connexion, &conversation, usize::MAX)
            })
            .await
    };
    let mut pris = match pris {
        Ok(pris) => pris,
        Err(probleme) => {
            tracing::warn!("Boîte d'arrivée illisible : {probleme}");
            return;
        }
    };
    let Some(rang) = pris.iter().rposition(|arrivee| arrivee.origine == Origine::Utilisateur) else {
        let (s, v, ici) = (services.clone(), vivants.clone(), conversation.clone());
        super::suite::enchainer(s, v, suivis.clone(), ici, None, 0).await;
        return super::programmes::repondre(services, vivants, suivis, conversation).await;
    };
    let derniere = pris.remove(rang);
    let nouveau = nouveau_de(&derniere);
    let mut ids: Vec<i64> = pris.iter().map(|a| a.id).collect();
    ids.push(derniere.id);
    let boite = DeLaBoite {
        avant: messages_de(&pris),
        ids,
        suite: None,
    };
    if let Err(probleme) = commencer_avec(services, nouveau, vivants, suivis, Some(boite), None).await {
        tracing::warn!("Réponse suivante non lancée : {probleme}");
    }
}

/// Remet en attente des messages pris mais jamais écrits dans leur conversation.
pub(super) async fn remettre(services: &Services, ids: Vec<i64>) {
    if ids.is_empty() {
        return;
    }
    let remis = services
        .base
        .faire(move |connexion| arrivees::rendre(connexion, &ids))
        .await;
    if let Err(probleme) = remis {
        tracing::warn!("Messages en attente non remis : {probleme}");
    }
}
