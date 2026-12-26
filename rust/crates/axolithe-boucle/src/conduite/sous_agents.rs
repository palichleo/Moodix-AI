//! Les sous-agents dans la boucle (sous-agents-plan.md, option A) : le modèle de la conversation principale appelle
//! `task` ; Axolithe lance un sous-agent dans une conversation à lui (rattachée à la principale, cachée des listes),
//! attend sa fin en tenant la réponse principale ouverte, puis rend son rapport comme le résultat de l'appel (`lancer`).
//! L'utilisateur écrit pendant ce temps : ils passent en fond, et leurs rapports viendront plus tard (`fond`). Le
//! sous-agent a le même modèle, la même réflexion, le même Workspace, les mêmes accords retenus, jamais plus de
//! droits ; il partage le compte des réponses du message (« Continuer ? »). Attendu, il s'arrête avec la réponse principale.
//! Une seule profondeur : un sous-agent ne lance pas de sous-agent.

pub(super) mod fond;
mod lancer;
mod page;
mod rapport;

use std::sync::{Arc, Mutex, PoisonError};

use tokio::sync::mpsc;

use super::agent::DemandeALaConduite;
use super::reponses::Reponses;
use super::{Services, Vivant};
use axolithe_outils::Boite;
use axolithe_outils::sous_agent::{self, Genre, Messager};
pub(super) use fond::{apres_la_fin, laisser_en_fond, suivre, un_agent_en_fond};
pub(super) use lancer::{ArretALaFin, Lance, LanceurDuTour};
pub(super) use rapport::{principale_de, rendre_les_coupes, reprendre_en_fond};

/// Ce qu'une conduite de sous-agent sait de sa famille.
#[derive(Clone)]
pub struct Famille {
    /// La conversation principale, et l'appel `task` qui l'a lancé.
    pub parent: String,
    pub appel: String,
    pub genre: Genre,
    /// Son nom montré (la `description` de l'appel).
    pub nom: String,
    /// Le compte des réponses du message, partagé avec la conversation principale.
    pub reponses: Arc<Reponses>,
    /// Où passent ses demandes d'accord et « Continuer ? » tant qu'il est attendu : la conversation principale les pose dans sa
    /// zone, les premières avec son nom.
    pub accords: Option<mpsc::UnboundedSender<DemandeALaConduite>>,
    /// Les rapports qu'il avait finis quand un message de l'utilisateur est arrivé : son dernier les suit.
    pub rapports: Arc<Mutex<Vec<String>>>,
    /// Les messages qu'il écrit en route (`send_message`), et le tour principal qui les montre aussitôt.
    pub messages: Arc<Mutex<Vec<String>>>,
    pub tour_parent: String,
    /// Ce qui le tient à la réponse qui l'attend.
    pub lien: Arc<fond::Lien>,
}

/// Le message d'un sous-agent : montré aussitôt dans la conversation principale (`message-du-sous-agent`), et gardé
/// pour son rapport. En fond, il n'a plus de réponse où se montrer.
pub struct MessagerDuSousAgent {
    pub services: Arc<Services>,
    pub famille: Famille,
    /// Son tour à lui.
    pub vivant: Arc<Vivant>,
}

impl Messager for MessagerDuSousAgent {
    fn envoyer(&self, texte: &str) {
        self.famille
            .messages
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(texte.to_string());
        if self.vivant.en_fond() {
            return;
        }
        crate::evenement::publier(
            &self.services.fil,
            &self.famille.tour_parent,
            &self.famille.parent,
            &crate::evenement::EvenementTour::MessageDuSousAgent {
                qui: self.famille.nom.clone(),
                conversation: self.vivant.conversation.clone(),
                texte: texte.to_string(),
            },
        );
    }
}

/// La boîte d'outils d'un sous-agent : ceux de son genre, avec les consignes de l'agent (et celles d'`explore`). Rien de ce
/// qu'il lance ne lui survit.
pub fn boite_du_genre(boite: Boite, genre: Genre) -> Boite {
    let consignes = match genre {
        Genre::Explore => format!(
            "{}\n\n{}",
            boite.consignes_d_un_sous_agent(),
            sous_agent::CONSIGNES_EXPLORE
        ),
        Genre::General => boite.consignes_d_un_sous_agent().to_string(),
    };
    boite
        .sans_programmes()
        .seulement(genre.outils())
        .avec(Box::new(sous_agent::Message::new()))
        .avec_consignes(consignes)
}
