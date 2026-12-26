//! Ce qu'Axolithe annonce (`axolithe_store::arrivees`) pendant que la conversation ne répond pas attend dans la boîte, et le modèle le
//! lit avec le message suivant. Certains avis le rappellent tout de suite, avec eux pour seul message : il répond, ou fait la suite
//! demandée. À la différence d'une suite (`suite`), ses mots seuls se montrent : c'est eux que l'utilisateur attend. Cette réponse
//! est la sienne, à part dans le fil (`axolithe_store::suite`). Jamais quand un message attend : il les emmène.
//!
//! - La fin d'une lecture (`axolithe_store::lectures`), et le rapport d'un sous-agent en fond une fois que le dernier de la conversation
//!   a fini : l'utilisateur a posé une question, et sa réponse est au bout. L'avis le dit lui-même (`Arrivee::rappelle`). Une autre
//!   réponse arrêtée entre-temps n'y change rien.
//! - La fin d'un programme laissé en marche (`axolithe_outils::programmes`) : proposé, pas allumé
//!   (`Modeles::repond_a_la_fin_d_un_programme`). Jamais après une réponse arrêtée ou ratée ; un programme arrêté n'appelle personne.

use std::sync::Arc;

use serde_json::json;
use tokio::sync::Mutex as MutexAsync;

use super::arrivees::{DeLaBoite, messages_de};
use super::debut::commencer_avec;
use super::vivant::une_reponse_en_cours;
use super::{Boucle, Nouveau, Services, Suivis, Vivant};
use crate::tour::{Donnees, EtatTour};
use axolithe_core::{Code, Probleme};
use axolithe_outils::programmes::A_DIRE;
use axolithe_store::arrivees::{self, Arrivee};
use axolithe_store::messages::attend_sa_reponse;
use axolithe_store::{conversations, tours};

impl Boucle {
    /// Un programme ou une lecture de `conversation` vient de finir, son avis déposé.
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

/// Rappelle le modèle pour les avis qui attendent dans `conversation`, si l'un d'eux le demande et que c'est le moment.
pub(super) async fn repondre(
    services: Arc<Services>,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    conversation: String,
) {
    let occupee = {
        let vivants = vivants.lock().await;
        une_reponse_en_cours(&vivants, &conversation)
    };
    // La réponse en cours les lira ; finie sans les avoir lus, elle repasse par ici.
    if occupee || services.modeles.ouvrir_demanderait_windows() {
        return;
    }
    let (nouveau, boite) = match preparer(&services, &vivants, &conversation).await {
        Ok(Some(pret)) => pret,
        Ok(None) => return,
        Err(probleme) => return tracing::warn!("Fin d'un programme non lue : {probleme}"),
    };
    // Un message arrivé entre-temps passe devant : les avis retournent dans la boîte, et partent avec lui.
    match commencer_avec(services, nouveau, vivants, suivis, Some(boite), None).await {
        Ok(_) => {}
        Err(probleme) if probleme.code == Code::BoucleTourEnCours => {}
        Err(probleme) => tracing::info!("Fin d'un programme pas dite : {probleme}"),
    }
}

async fn preparer(
    services: &Services,
    vivants: &MutexAsync<Vec<Arc<Vivant>>>,
    conversation: &str,
) -> Result<Option<(Nouveau, DeLaBoite)>, Probleme> {
    // L'historique éteint, la conversation n'est que là : sa dernière réponse la tient, tant qu'aucune autre ne commence.
    let (gardee, en_fond) = {
        let vivants = vivants.lock().await;
        let sienne = vivants.iter().find(|vivant| vivant.conversation == conversation);
        (
            sienne.and_then(|vivant| vivant.gardee()),
            super::sous_agents::un_agent_en_fond(&vivants, conversation),
        )
    };
    let historique = gardee.is_none();
    let (dossier, ici) = (services.historique_dossier.clone(), conversation.to_string());
    let programmes = services.modeles.repond_a_la_fin_d_un_programme();
    let lu = services
        .base
        .faire(move |connexion| {
            let Some(ligne) = tours::dernier_message_de(connexion, &ici)? else {
                return Ok(None);
            };
            let la = !historique
                || (conversations::resume_de(connexion, &ici)?.is_some()
                    && !conversations::a_la_corbeille(connexion, &ici)?);
            let rappel = arrivees::un_rappel_attend(connexion, &ici, en_fond)?;
            let voulu = rappel || (programmes && historique && ligne.etat == EtatTour::Fini.nom());
            if !la || !voulu || !arrivees::en_attente(connexion, &ici)?.is_empty() {
                return Ok(None);
            }
            let lue = match gardee {
                Some(gardee) => gardee,
                None => conversations::lire(connexion, &dossier, &ici)?,
            };
            if lue["incomplete"] == true && !rappel {
                return Ok(None);
            }
            // Repris dans la saisie (« Modifier »), un message est peut-être en train de se récrire : l'avis partira avec lui. Rendu
            // par une réponse arrêtée, il ne retient rien, et reste dans la conversation.
            let messages = lue["messages"].as_array().map_or(&[][..], Vec::as_slice);
            let en_saisie = lue["incomplete"] == true && attend_sa_reponse(messages);
            if en_saisie && ligne.json["fin"]["rendu"] != true {
                return Ok(None);
            }
            Ok(Some((ligne, lue, arrivees::prendre(connexion, &ici, usize::MAX)?)))
        })
        .await?;
    let Some((ligne, lue, avis)) = lu else {
        return Ok(None);
    };
    let mut avant = messages_de(&avis);
    let Some(mut message) = avant.pop() else {
        return Ok(None);
    };
    // Personne ne lui a écrit : ce qu'il a à en faire. Ceux qui rappellent le disent déjà.
    if !avis.iter().any(Arrivee::rappelle) {
        message["content"] = json!(format!("{}\n{A_DIRE}", message["content"].as_str().unwrap_or_default()));
    }
    let donnees: Donnees = serde_json::from_value(ligne.json).map_err(Probleme::interne)?;
    let messages = lue["messages"].as_array().map(Vec::as_slice).unwrap_or_default();
    let nouveau = Nouveau {
        conversation: conversation.to_string(),
        projet: donnees.projet,
        message,
        copies: services.creations.copies_jointes(conversation, messages).await,
        demande: donnees.demande,
        consignes: lue["instructions"].as_str().map(str::to_string),
        revision: None,
        historique,
        messages: None,
        consignes_globales: String::new(),
        regenerer: false,
        au_fil: false,
    };
    let boite = DeLaBoite {
        avant,
        ids: avis.iter().map(|un| un.id).collect(),
        suite: None,
    };
    Ok(Some((nouveau, boite)))
}
