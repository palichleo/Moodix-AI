//! Pendant qu'un passage répond : chaque morceau du modèle relayé aux pages qui suivent le tour, et ce qu'il a écrit gardé
//! dans sa ligne toutes les deux secondes.

use std::sync::Arc;
use std::time::Instant;

use serde_json::Value;

use super::{Services, Vivant, appel_ecrit, en_rond, muet};
use crate::evenement::EvenementTour;
use crate::passage::Relais;
use crate::vitesses::Vitesses;
use axolithe_core::Annulation;
use axolithe_core::evenements::Fil;
use axolithe_store::etapes::Genre;
use axolithe_store::tours;

/// Ce qu'un passage relaie : chaque morceau du modèle, sur le fil, pour les pages qui suivent ce tour.
pub(super) struct RelaisDuFil {
    pub(super) fil: Arc<Fil>,
    pub(super) id: String,
    pub(super) conversation: String,
    pub(super) vivant: Arc<Vivant>,
    pub(super) vitesses: Arc<std::sync::Mutex<Vitesses>>,
    pub(super) reflexion: Option<Instant>,
    pub(super) reflexion_finie: Option<f64>,
    /// L'appel d'outil que le modèle écrit.
    pub(super) ecriture: appel_ecrit::Ecriture,
    /// Un passage retenu : ce qu'il pense quand même, et de quoi l'arrêter.
    pub(super) retenue: Option<(muet::Retenue, Annulation)>,
    /// Un passage qui réfléchit : de quoi voir qu'il tourne en rond, et l'arrêter.
    pub(super) en_rond: Option<(en_rond::EnRond, Annulation)>,
    /// De quoi voir que sa réponse n'est plus qu'un motif sans fin, et l'arrêter.
    pub(super) sans_fin: (en_rond::EnRond, Annulation),
    /// De même pour ce qu'il écrit dans ses appels d'outils.
    pub(super) parametres: (en_rond::EnRond, String),
}

impl RelaisDuFil {
    pub(super) fn a_deborde(&self) -> bool {
        self.retenue.as_ref().is_some_and(|(retenue, _)| retenue.a_deborde())
    }

    pub(super) fn tourne_en_rond(&self) -> bool {
        self.en_rond.as_ref().is_some_and(|(en_rond, _)| en_rond.constate())
    }

    pub(super) fn sans_fin(&self) -> bool {
        self.sans_fin.0.constate() || self.parametres.0.constate()
    }

    /// Les paramètres d'appels de ce morceau : ne sont-ils plus qu'un motif sans fin ?
    fn parametres_sans_fin(&mut self, delta: Option<&Value>) -> bool {
        let (sans_fin, ecrits) = &mut self.parametres;
        let appels = delta.and_then(|d| d.get("tool_calls")).and_then(Value::as_array);
        appels.is_some_and(|appels| {
            ecrits.extend(
                appels
                    .iter()
                    .filter_map(|appel| appel.pointer("/function/arguments").and_then(Value::as_str)),
            );
            sans_fin.lire_la_reponse(ecrits)
        })
    }
}

impl Relais for RelaisDuFil {
    fn morceau(&mut self, valeur: &Value) {
        self.vitesses
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .lire(valeur, Instant::now());
        let delta = valeur.pointer("/choices/0/delta");
        let raison = delta
            .and_then(|d| d.get("reasoning_content"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let mots = delta
            .and_then(|d| d.get("content"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        if let Some((retenue, arret)) = &mut self.retenue
            && retenue.deborde(raison)
        {
            arret.annuler();
        }
        if !raison.is_empty() && self.reflexion.is_none() {
            self.reflexion = Some(Instant::now());
            self.vivant.etape_commence(Genre::Pense, "");
        }
        if self.parametres_sans_fin(delta) {
            self.sans_fin.1.annuler();
        }
        let rang = self.ecriture.rang();
        let ecrit = delta.and_then(|delta| self.ecriture.lire(delta));
        let finie = (!mots.is_empty() || ecrit.is_some()) && self.reflexion.is_some() && self.reflexion_finie.is_none();
        if let (true, Some(depuis)) = (finie, self.reflexion) {
            self.reflexion_finie = Some(depuis.elapsed().as_secs_f64());
        }
        {
            let mut etat = self
                .vivant
                .etat
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            etat.1.texte.push_str(mots);
            etat.1.raisonnement.push_str(raison);
            if let Some((en_rond, arret)) = &mut self.en_rond
                && !raison.is_empty()
                && en_rond.lire(&etat.1.raisonnement)
            {
                arret.annuler();
            }
            let (sans_fin, arret) = &mut self.sans_fin;
            if !mots.is_empty() && sans_fin.lire_la_reponse(&etat.1.texte) {
                arret.annuler();
            }
        }
        // Ses mots commencent, ou l'appel d'un outil : sa réflexion est une étape finie.
        if finie {
            self.vivant.etape_finie(None);
        }
        if let Some(ecrit) = &ecrit {
            self.vivant.etape_qui_s_ecrit(ecrit, rang == Some(ecrit.rang));
        }
        if self.vivant.cachee() {
            return;
        }
        crate::evenement::publier(
            &self.fil,
            &self.id,
            &self.conversation,
            &EvenementTour::Morceau {
                morceau: valeur.clone(),
            },
        );
        if ecrit.is_some() {
            let tour = self.vivant.vue();
            crate::evenement::publier(&self.fil, &self.id, &self.conversation, &EvenementTour::Etape { tour });
        }
    }
}

/// Pendant qu'un passage répond : la ligne du tour réécrite toutes les deux secondes avec ce qui est reçu.
/// `assez` l'arrête ENTRE deux écritures, jamais pendant : coupée, une écriture déjà partie passait après celle de la
/// suite, et le tour fini redevenait « en cours » dans la base.
pub(super) async fn garder_en_route(services: Arc<Services>, vivant: Arc<Vivant>, cree_le: String, assez: Annulation) {
    let mut deja = (0, 0);
    loop {
        tokio::select! {
            () = tokio::time::sleep(std::time::Duration::from_secs(2)) => {}
            () = assez.annulee() => return,
        }
        let (etat, donnees) = vivant
            .etat
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        let maintenant = (donnees.texte.len(), donnees.raisonnement.len());
        if maintenant == deja {
            continue;
        }
        deja = maintenant;
        let Ok(json) = serde_json::to_value(&donnees) else {
            continue;
        };
        let ligne = tours::Ligne {
            id: vivant.id.clone(),
            conversation: vivant.conversation.clone(),
            etat: etat.nom().into(),
            cree_le: cree_le.clone(),
            modifie_le: String::new(),
            en_cours: None,
            json,
        };
        if let Err(probleme) = services
            .base
            .faire(move |connexion| tours::ecrire(connexion, &ligne))
            .await
        {
            tracing::warn!("Réponse en cours non gardée : {probleme}");
        }
    }
}
