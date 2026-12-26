//! Les sous-agents vus de la page : leur liste, et la question que l'un d'eux reprend à la réponse qui la posait pour lui.

use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};

use super::un_agent_en_fond;
use crate::conduite::vivant::{ms_du_bilan, vue_du_tour};
use crate::conduite::{Boucle, Vivant};
use crate::tour::{Attente, Donnees, EtatTour};
use axolithe_core::Probleme;
use axolithe_store::tours;

/// Une question change de main en un instant : le temps que la page l'attend, et entre deux regards.
const REPRISE_MAX: u32 = 50;
const REGARD: Duration = Duration::from_millis(20);

/// Le dernier tour d'un sous-agent, s'il a fini en fond : l'appel qui l'a lancé ne dit pas comment.
fn fini_en_fond(ligne: tours::Ligne) -> Option<Value> {
    let donnees: Donnees = serde_json::from_value(ligne.json).ok()?;
    let etat = EtatTour::depuis(&ligne.etat).filter(|etat| etat.fini() && donnees.fond.is_some())?;
    let ms = ms_du_bilan(&donnees);
    Some(vue_du_tour(&ligne.id, &ligne.conversation, etat, &donnees, None, ms))
}

/// `vivant` attend la réponse à la question `demande`.
fn attend(vivant: &Vivant, demande: &str) -> bool {
    vivant.etat() == EtatTour::Attente
        && matches!(vivant.attente(), Some(Attente::Accord { demande: sienne, .. }) if sienne["id"] == demande)
}

impl Boucle {
    /// Les sous-agents d'une conversation : leur conversation, l'appel qui les a lancés, leur tour s'il tourne ou s'il a fini en
    /// fond, et le bilan de leur dernière réponse.
    pub async fn sous_agents(&self, conversation: &str) -> Result<Value, Probleme> {
        let parent = conversation.to_string();
        let enfants = self
            .services
            .base
            .faire(move |connexion| {
                axolithe_store::sous_agents::enfants(connexion, &parent)?
                    .into_iter()
                    .map(|id| {
                        let parente = axolithe_store::sous_agents::parente(connexion, &id)?;
                        // Illisible, elle n'a pas de bilan ; la liste reste.
                        let bilan = axolithe_store::bilan::dernier(connexion, &id).ok().flatten();
                        let fini = tours::dernier_de(connexion, &id)?.and_then(fini_en_fond);
                        Ok((id, parente.map(|p| p.appel).unwrap_or_default(), bilan, fini))
                    })
                    .collect::<Result<Vec<_>, Probleme>>()
            })
            .await?;
        let mut liste = Vec::with_capacity(enfants.len());
        for (id, appel, bilan, fini) in enfants {
            let tour = self.de_la_conversation(&id).await.or(fini);
            let mut dit = json!({ "conversationId": id, "appel": appel, "tour": tour });
            if let (Some(bilan), Some(objet)) = (bilan, dit.as_object_mut()) {
                objet.insert("bilan".into(), bilan);
            }
            liste.push(dit);
        }
        // L'historique éteint, leurs conversations ne sont que là.
        for vivant in self.vivants.lock().await.iter() {
            let famille = vivant.famille.as_ref().filter(|famille| famille.parent == conversation);
            let connu = liste
                .iter()
                .any(|dit| dit["conversationId"] == vivant.conversation.as_str());
            if let Some(famille) = famille.filter(|_| !connu && !vivant.etat().fini()) {
                liste.push(json!({
                    "conversationId": vivant.conversation,
                    "appel": famille.appel,
                    "tour": vivant.vue(),
                }));
            }
        }
        Ok(json!({ "sousAgents": liste }))
    }

    /// Le tour qui pose la question `demande`, montrée par la page sous le tour `nomme` : lui, ou l'un de ses sous-agents, qui l'a
    /// reprise en passant en fond.
    pub(in crate::conduite) async fn qui_pose(&self, nomme: &str, demande: &str) -> Option<Arc<Vivant>> {
        for essai in 0.. {
            let vivants = self.vivants.lock().await;
            let sien = vivants.iter().find(|vivant| vivant.id == nomme)?;
            let elle = vivants.iter().find(|vivant| attend(vivant, demande));
            if elle.is_some() || essai >= REPRISE_MAX || !un_agent_en_fond(&vivants, &sien.conversation) {
                return Some(elle.unwrap_or(sien).clone());
            }
            drop(vivants);
            tokio::time::sleep(REGARD).await;
        }
        None
    }
}
