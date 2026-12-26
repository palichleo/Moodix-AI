//! Un tour qui tourne, tel que les routes et les autres tours le touchent : son état, ce qu'il attend, sa vue. Son étape en
//! cours : `etape`.

use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use serde_json::{Value, json};
use tokio::sync::mpsc;

use super::{Reponse, sous_agents};
use crate::etapes::Ouverte;
use crate::tour::{Attente, Donnees, EtatTour};
use crate::vitesses::Vitesses;
use axolithe_core::Annulation;

/// Un tour qui tourne : ce que les routes en touchent.
pub struct Vivant {
    pub id: String,
    pub conversation: String,
    pub annulation: Annulation,
    pub(super) reponses: mpsc::Sender<Reponse>,
    pub(super) etat: std::sync::Mutex<(EtatTour, Donnees)>,
    /// Un sous-agent qui a dit ses derniers mots : on ne lui écrit plus (`clore`).
    pub(super) close: AtomicBool,
    /// Un message a été mis dans la boîte de sa conversation pendant qu'il tourne.
    pub(super) message_depose: AtomicBool,
    /// « Interrompre » demandé, ici ou d'une autre fenêtre : sa fin le dit, un arrêt du serveur ne le pose pas.
    pub(super) arret_demande: AtomicBool,
    /// Un sous-agent : la conversation qui l'a lancé, et ce qui le tient à la réponse qui l'attend.
    pub(super) famille: Option<sous_agents::Famille>,
    /// L'étape en cours (il pense, lit, attend, génère) : dite à la page avec la vue du tour.
    pub(super) etape: std::sync::Mutex<Option<Ouverte>>,
    /// Quand son message est arrivé ; rien pour un tour repris après un arrêt du serveur.
    pub(super) debut: Option<Instant>,
    /// Les vitesses du modèle, passage après passage : dites à la page qui revient, et au bilan du tour.
    pub(super) vitesses: Arc<std::sync::Mutex<Vitesses>>,
    /// Ses appels d'outil et ce que le modèle en a lu, pour qui les relit pendant qu'il tourne.
    pub(super) appels: std::sync::Mutex<crate::relire::Appels>,
    /// Ce qu'Axolithe lui a rappelé, et après combien de ses étapes.
    pub(super) rappels: std::sync::Mutex<Vec<(usize, Value)>>,
    /// Sans historique, la conversation telle qu'il l'aurait écrite : la page la lit à sa fin, elle n'est nulle part ailleurs.
    pub(super) gardee: std::sync::Mutex<Option<Value>>,
}

impl Vivant {
    /// Un tour qui commence (ou reprend), et de quoi recevoir ce que l'utilisateur lui répond.
    pub(super) fn neuf(
        (id, conversation): (String, String),
        etat: EtatTour,
        donnees: Donnees,
        famille: Option<sous_agents::Famille>,
        debut: Option<Instant>,
    ) -> (Arc<Vivant>, mpsc::Receiver<Reponse>) {
        let (envoi, reception) = mpsc::channel(1);
        let vivant = Vivant {
            id,
            conversation,
            annulation: Annulation::new(),
            reponses: envoi,
            etat: std::sync::Mutex::new((etat, donnees)),
            close: AtomicBool::new(false),
            message_depose: AtomicBool::new(false),
            arret_demande: AtomicBool::new(false),
            famille,
            etape: std::sync::Mutex::new(None),
            debut,
            vitesses: Arc::default(),
            appels: std::sync::Mutex::default(),
            rappels: std::sync::Mutex::default(),
            gardee: std::sync::Mutex::default(),
        };
        (Arc::new(vivant), reception)
    }

    /// Où il en est, pour une page qui revient (`GET /api/tours/{id}`), lu d'un seul tenant : sur un ordinateur chargé,
    /// une question déjà posée se montrait encore sous l'étape d'avant.
    pub fn vue(&self) -> Value {
        let (etat, donnees) = &*self.etat.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        self.vue_de(*etat, donnees)
    }

    /// La vue du tour dans cet état : `ms`, ce que la réponse a pris jusqu'ici, comme son bilan le comptera. Son temps
    /// est lu avant celui de son étape : l'instant entre les deux passerait sinon pour du travail pendant qu'il vous
    /// attend.
    pub(super) fn vue_de(&self, etat: EtatTour, donnees: &Donnees) -> Value {
        let ecoule = self.debut.map(|debut| debut.elapsed());
        let en_cours = self.etape_en_cours();
        let ms = if etat.fini() {
            ms_du_bilan(donnees)
        } else {
            let etapes = donnees.etapes.iter().chain(en_cours.as_ref());
            crate::bilan::du_tour(ecoule, etapes).ms
        };
        let mut vue = vue_du_tour(&self.id, &self.conversation, etat, donnees, en_cours, ms);
        if let Some(etapes) = vue["etapes"].as_array_mut() {
            for (apres, rappelle) in self.rappels().iter().rev() {
                etapes.insert(etapes.len().min(*apres), rappelle.clone());
            }
        }
        if !etat.fini()
            && let Some(objet) = vue.as_object_mut()
            && let Some(vitesses) = self.vitesses_dites()
        {
            objet.insert("vitesses".into(), vitesses);
        }
        vue
    }

    /// Les vitesses moyennes du bloc en cours (`{lus, ecrits}`), ce qui en est su.
    fn vitesses_dites(&self) -> Option<Value> {
        let (lus, ecrits) = self
            .vitesses
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .du_bloc();
        let bilan = axolithe_store::bilan::Bilan::default().avec_vitesses(lus, ecrits);
        (!bilan.vide()).then(|| bilan.json())
    }

    pub(super) fn donnees(&self) -> Donnees {
        self.etat
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .1
            .clone()
    }

    /// Ses appels d'outil.
    pub(super) fn appels(&self) -> std::sync::MutexGuard<'_, crate::relire::Appels> {
        self.appels.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(super) fn rappels(&self) -> std::sync::MutexGuard<'_, Vec<(usize, Value)>> {
        self.rappels.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Ajoute `message` à la conversation que ce tour tient, l'historique éteint.
    pub(super) fn garder_aussi(&self, message: &Value) {
        let mut gardee = self.gardee.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let messages = gardee.as_mut().and_then(|gardee| gardee.get_mut("messages"));
        if let Some(messages) = messages.and_then(Value::as_array_mut) {
            messages.push(message.clone());
        }
    }

    /// Remplace la conversation qu'il tient, l'historique éteint.
    pub(super) fn garder_ceci(&self, conversation: Value) {
        *self.gardee.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(conversation);
    }

    /// La conversation qu'il tient en mémoire, l'historique éteint.
    pub(super) fn gardee(&self) -> Option<Value> {
        self.gardee
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub fn etat(&self) -> EtatTour {
        self.etat.lock().unwrap_or_else(std::sync::PoisonError::into_inner).0
    }

    /// Un sous-agent : la conversation qui l'a lancé.
    pub(super) fn parent(&self) -> Option<&str> {
        self.famille.as_ref().map(|famille| famille.parent.as_str())
    }

    /// Le tour de `conversation` ou d'un de ses sous-agents (sans elle : n'importe lequel).
    pub(super) fn est_de(&self, conversation: Option<&str>) -> bool {
        conversation.is_none_or(|id| self.conversation == id || self.parent() == Some(id))
    }

    /// La réponse en cours dans `conversation`, c'est lui.
    pub(super) fn repond_dans(&self, conversation: &str) -> bool {
        self.conversation == conversation && !self.etat().fini()
    }

    /// … ou l'un de ses sous-agents (sans elle : n'importe où).
    pub(super) fn travaille_pour(&self, conversation: Option<&str>) -> bool {
        self.est_de(conversation) && !self.etat().fini()
    }

    /// Donne la réponse de l'utilisateur ; rendue si le tour n'attendait rien.
    pub fn repondre(&self, reponse: Reponse) -> Result<(), Reponse> {
        if !self.etat().attend() {
            return Err(reponse);
        }
        self.reponses.try_send(reponse).map_err(|erreur| match erreur {
            mpsc::error::TrySendError::Full(reponse) | mpsc::error::TrySendError::Closed(reponse) => reponse,
        })
    }

    /// Ce que le tour attend.
    pub fn attente(&self) -> Option<Attente> {
        self.etat
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .1
            .attente
            .clone()
    }
}

/// Ce que la page lit d'un tour ; `en_cours` : son étape en cours (`{genre, ms, resume}`), s'il est vivant. Son plan
/// (`taches`) n'y est que s'il en a un : un tour sans plan se lit comme avant. Ce qu'il attend n'y est que dans l'état
/// où l'on peut y répondre (`Vivant::repondre`) : préparée, la demande n'est pas encore posée. `ms` : ce qu'il a pris
/// jusqu'ici, quand c'est su.
pub(super) fn vue_du_tour(
    id: &str,
    conversation: &str,
    etat: EtatTour,
    donnees: &Donnees,
    en_cours: Option<Value>,
    ms: Option<u64>,
) -> Value {
    let mut vue = json!({
        "id": id,
        "conversationId": conversation,
        "etat": etat.nom(),
        "texte": donnees.texte,
        "raisonnement": donnees.raisonnement,
        "note": donnees.note,
        "attente": donnees.attente.as_ref().filter(|_| etat == EtatTour::Attente).map(attente_json),
        "creation": donnees.creation,
        "fin": donnees.fin,
        "etapes": donnees.etapes,
        "etape": en_cours,
        "bilan": donnees.bilan,
    });
    if !donnees.taches.is_empty()
        && let Some(objet) = vue.as_object_mut()
    {
        objet.insert("taches".into(), json!(donnees.taches));
    }
    // Il n'est pas la réponse à un message : la page qui ne le suit pas encore apprend par là qu'il commence.
    if let (true, Some(objet)) = (donnees.rappel || !donnees.suites.is_empty(), vue.as_object_mut()) {
        objet.insert("suite".into(), json!(true));
    }
    if let (Some(fond), Some(objet)) = (&donnees.fond, vue.as_object_mut()) {
        objet.insert("fond".into(), json!(fond));
    }
    if let (Some(bloc), Some(objet)) = (&donnees.bloc, vue.as_object_mut()) {
        objet.insert("bloc".into(), bloc.clone());
    }
    if let (Some(ms), Some(objet)) = (ms, vue.as_object_mut()) {
        objet.insert("ms".into(), json!(ms));
    }
    vue
}

/// Ce que le bilan d'un tour fini dit de son temps.
pub(super) fn ms_du_bilan(donnees: &Donnees) -> Option<u64> {
    donnees.bilan.as_ref()?.get("ms")?.as_u64()
}

fn attente_json(attente: &Attente) -> Value {
    match attente {
        Attente::SurPrises { demande, .. } | Attente::Creation { demande, .. } | Attente::Accord { demande, .. } => {
            demande.clone()
        }
        Attente::Personnage { fiche, .. } => json!({ "verifier": fiche }),
    }
}

/// Une réponse est-elle en cours dans `conversation` ? La page le demande à `answering` (app.js).
pub(super) fn une_reponse_en_cours(vivants: &[Arc<Vivant>], conversation: &str) -> bool {
    vivants.iter().any(|vivant| vivant.repond_dans(conversation))
}

/// Les tours finis s'en vont. Rend les messages que celui de `conversation` tenait, l'historique éteint.
pub(super) fn oublier_les_finis(vivants: &mut Vec<Arc<Vivant>>, conversation: &str) -> Option<Vec<Value>> {
    let gardee = vivants
        .iter()
        .find(|vivant| vivant.conversation == conversation && vivant.etat().fini())
        .and_then(|vivant| vivant.gardee());
    vivants.retain(|vivant| !vivant.etat().fini());
    gardee?.get("messages")?.as_array().cloned()
}

/// Ces tours arrêtés, puis attendus cinq secondes au plus : chacun écrit sa fin.
pub(super) async fn arreter_et_attendre(vivants: &[Arc<Vivant>]) {
    for vivant in vivants {
        vivant.annulation.annuler();
    }
    for _ in 0..100 {
        if vivants.iter().all(|v| v.etat().fini()) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}
