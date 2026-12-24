//! Un programme laissé en marche (`moodix_outils::programmes`) finit pendant que sa conversation ne répond pas : l'avis de sa
//! fin attend dans la boîte, et le modèle le lit avec le message suivant.
//!
//! Proposé, pas allumé (`Modeles::repond_a_la_fin_d_un_programme`) : le geste d'une création finie (`suite`). Le modèle est
//! rappelé avec cet avis pour seul message, et répond (« Vos 200 vidéos sont converties. ») ou fait la suite demandée.
//! À la différence d'une suite, ses mots seuls se montrent : c'est eux que l'utilisateur attend. Jamais après une réponse
//! arrêtée ou ratée, ni quand un message attend, ni l'historique éteint ; un programme arrêté n'appelle personne.

use std::sync::Arc;

use serde_json::{Value, json};
use tokio::sync::Mutex as MutexAsync;

use super::arrivees::{DeLaBoite, message_de};
use super::{Boucle, Nouveau, Services, Suivis, Vivant};
use crate::tour::{Donnees, EtatTour};
use moodix_core::{Code, Probleme};
use moodix_outils::programmes::A_DIRE;
use moodix_store::arrivees::{self, Arrivee};
use moodix_store::{conversations, tours};

impl Boucle {
    /// Un programme de `conversation` vient de finir de lui-même, son avis déposé.
    pub async fn programme_fini(&self, conversation: String) {
        repondre(
            self.services.clone(),
            self.vivants.clone(),
            self.suivis.clone(),
            conversation,
        )
        .await;
    }
}

/// Rappelle le modèle pour les avis qui attendent dans `conversation`, si c'est allumé et le moment.
pub(super) async fn repondre(
    services: Arc<Services>,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    conversation: String,
) {
    if !services.modeles.repond_a_la_fin_d_un_programme() {
        return;
    }
    let occupee = {
        let vivants = vivants.lock().await;
        vivants
            .iter()
            .any(|vivant| vivant.conversation == conversation && !vivant.etat().fini())
    };
    // La réponse en cours les lira ; finie sans les avoir lus, elle repasse par ici.
    if occupee {
        return;
    }
    let (nouveau, boite) = match preparer(&services, &conversation).await {
        Ok(Some(pret)) => pret,
        Ok(None) => return,
        Err(probleme) => return tracing::warn!("Fin d'un programme non lue : {probleme}"),
    };
    // Un message arrivé entre-temps passe devant : les avis retournent dans la boîte, et partent avec lui.
    match super::commencer_avec(services, nouveau, vivants, suivis, Some(boite), None).await {
        Ok(_) => {}
        Err(probleme) if probleme.code == Code::BoucleTourEnCours => {}
        Err(probleme) => tracing::info!("Fin d'un programme pas dite : {probleme}"),
    }
}

async fn preparer(services: &Services, conversation: &str) -> Result<Option<(Nouveau, DeLaBoite)>, Probleme> {
    let (dossier, ici) = (services.historique_dossier.clone(), conversation.to_string());
    let lu = services
        .base
        .faire(move |connexion| {
            let Some(ligne) = tours::dernier_message_de(connexion, &ici)? else {
                return Ok(None);
            };
            let la = conversations::resume_de(connexion, &ici)?.is_some()
                && !conversations::a_la_corbeille(connexion, &ici)?;
            if !la || ligne.etat != EtatTour::Fini.nom() || !arrivees::en_attente(connexion, &ici)?.is_empty() {
                return Ok(None);
            }
            let lue = conversations::lire(connexion, &dossier, &ici)?;
            if lue["incomplete"] == true {
                return Ok(None);
            }
            Ok(Some((ligne, lue, arrivees::prendre(connexion, &ici, usize::MAX)?)))
        })
        .await?;
    let Some((ligne, lue, mut avis)) = lu else {
        return Ok(None);
    };
    let Some(dernier) = avis.pop() else {
        return Ok(None);
    };
    let donnees: Donnees = serde_json::from_value(ligne.json).map_err(Probleme::interne)?;
    let messages = lue["messages"].as_array().map(Vec::as_slice).unwrap_or_default();
    let nouveau = Nouveau {
        conversation: conversation.to_string(),
        projet: lue["projectId"].as_str().unwrap_or(&donnees.projet).to_string(),
        message: a_dire(&dernier),
        copies: services.creations.copies_jointes(conversation, messages).await,
        demande: donnees.demande,
        consignes: lue["instructions"].as_str().map(str::to_string),
        revision: None,
        historique: true,
        messages: None,
        consignes_globales: String::new(),
        regenerer: false,
    };
    let ids = avis.iter().map(|un| un.id).chain([dernier.id]).collect();
    let boite = DeLaBoite {
        avant: avis,
        ids,
        suite: None,
    };
    Ok(Some((nouveau, boite)))
}

/// L'avis, et ce que le modèle a à en faire : personne ne lui a écrit.
fn a_dire(avis: &Arrivee) -> Value {
    let mut message = message_de(avis);
    message["content"] = json!(format!("{}\n{A_DIRE}", message["content"].as_str().unwrap_or_default()));
    message
}
