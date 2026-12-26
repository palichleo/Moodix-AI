//! La carte de la dictée : la plus libre au moment où l'on dicte, si elle y tient avec sa marge
//! (`axolithe_machine::affectation::dictee`), jamais celle d'une création ni celle où le modèle de chat s'ouvre. nvidia-smi dit
//! la place des cartes NVIDIA ; sans lui, llama.cpp dit celle des cartes qu'il voit.

use std::path::Path;
use std::sync::{Arc, PoisonError};

use axolithe_core::file::{Genre, Lieu};
use axolithe_engines::dictee::automatique::{Carte, Cartes, appareils};
use axolithe_engines::etat::EtatModele;
use axolithe_machine::affectation::Peripheriques;
use axolithe_machine::affectation::dictee::{Place, a_l_etroit, la_plus_libre, lire_un_appareil};
use axolithe_models::profils::AUTRES;
use futures_util::future::join_all;

use super::Affectation;

/// Où la dictée est invitée.
#[derive(Debug, Clone)]
pub(super) struct Invitee {
    place: Place,
    /// Vue de llama.cpp, parmi ce nombre de cartes ; rien : lue par nvidia-smi.
    parmi: Option<usize>,
}

impl Affectation {
    /// Ce que la dictée demande aux cartes.
    pub fn pour_la_dictee(self: &Arc<Self>) -> Cartes {
        let (libre, etroit) = (self.clone(), self.clone());
        Cartes {
            libre: Arc::new(move |moteur, octets| {
                let cartes = libre.clone();
                Box::pin(async move { cartes.inviter_la_dictee(&moteur, octets).await })
            }),
            a_l_etroit: Arc::new(move || {
                let cartes = etroit.clone();
                Box::pin(async move { cartes.dictee_a_l_etroit().await })
            }),
        }
    }

    /// La carte où ce moteur a la place maintenant, retenue pour la file et pour ses variables.
    async fn inviter_la_dictee(&self, moteur: &Path, octets: u64) -> Option<Carte> {
        let (places, parmi) = self.places_de_la_dictee(moteur).await;
        let invitee = la_plus_libre(&places, octets as f64 + AUTRES)
            .cloned()
            .map(|place| Invitee { place, parmi });
        self.a_la_dictee
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .clone_from(&invitee);
        invitee.map(|invitee| Carte {
            nom: invitee.place.nom,
            libre: invitee.place.libre,
            surveillee: invitee.parmi.is_none(),
        })
    }

    /// Les cartes où elle peut aller, et le nombre de celles que llama.cpp voit quand c'est lui qui les dit.
    async fn places_de_la_dictee(&self, moteur: &Path) -> (Vec<Place>, Option<usize>) {
        let Some(etat) = self.etat() else {
            return (Vec::new(), None);
        };
        let planificateur = self.planificateur(&etat).await;
        let cartes = planificateur.cartes();
        let creations: Vec<Lieu> = etat
            .file
            .vue()
            .into_iter()
            .filter(|vue| vue.genre == Genre::Creation)
            .flat_map(|vue| vue.lieux)
            .filter(|lieu| matches!(lieu, Lieu::Carte(_)))
            .collect();
        let chat = (etat.moteurs.chat.etat_seul() == EtatModele::Loading).then(|| {
            etat.moteurs
                .chat
                .pose()
                .and_then(|pose| pose.cartes)
                .unwrap_or_default()
        });
        // Aucune carte lue, ou l'utilisateur a dit lui-même lesquelles servent (`CUDA_VISIBLE_DEVICES`) : le moteur sait
        // celles qu'il voit. Laquelle tient une création ou le chat ne se sait pas.
        if cartes.is_empty() || (cartes.len() > 1 && planificateur.rien_a_choisir()) {
            if !creations.is_empty() || chat.is_some() {
                return (Vec::new(), None);
            }
            let vues = appareils(moteur).await;
            let places = vues.iter().filter_map(|ligne| lire_un_appareil(ligne)).collect();
            return (places, Some(vues.len()));
        }
        let permise = |rang: usize, id: &String| {
            let rang = u32::try_from(rang).unwrap_or(u32::MAX);
            !creations.contains(&Lieu::Carte(rang))
                && chat
                    .as_ref()
                    .is_none_or(|siennes| !siennes.is_empty() && !siennes.contains(id))
        };
        let lues = cartes
            .iter()
            .enumerate()
            .filter(|(rang, carte)| permise(*rang, &carte.id))
            .map(|(_, carte)| self.place_sur(&carte.id, &carte.name));
        (join_all(lues).await.into_iter().flatten().collect(), None)
    }

    async fn place_sur(&self, carte: &str, nom: &str) -> Option<Place> {
        let lue = self.memoire_de(carte).await?;
        Some(Place {
            carte: carte.to_string(),
            nom: nom.to_string(),
            totale: lue.totale,
            libre: lue.libre,
        })
    }

    fn invitee(&self) -> Option<Invitee> {
        self.a_la_dictee.read().unwrap_or_else(PoisonError::into_inner).clone()
    }

    pub(super) fn carte_de_l_invitee(&self) -> Option<String> {
        self.invitee().map(|invitee| invitee.place.carte)
    }

    /// Ce avec quoi son moteur est lancé (au processeur, il cache les cartes lui-même).
    pub fn peripheriques_de_la_dictee(&self) -> Option<Peripheriques> {
        let Invitee { place, parmi } = self.invitee()?;
        let Some(parmi) = parmi else {
            return self.deja_lu()?.sur(&place.carte);
        };
        // Une seule : rien à lui dire. Plusieurs : llama.cpp se répartirait sur toutes, son projecteur sur la première.
        let env = if parmi > 1 {
            ["LLAMA_ARG_DEVICE", "MTMD_BACKEND_DEVICE"]
                .map(|nom| (nom.to_string(), place.carte.clone()))
                .to_vec()
        } else {
            Vec::new()
        };
        Some(Peripheriques {
            cpu: false,
            cards: Vec::new(),
            env,
            card: None,
            several: false,
        })
    }

    async fn dictee_a_l_etroit(&self) -> bool {
        match self.invitee() {
            Some(Invitee { place, parmi: None }) => self
                .place_sur(&place.carte, &place.nom)
                .await
                .is_some_and(|place| a_l_etroit(&place)),
            Some(_) | None => false,
        }
    }

    /// Ce que la dictée rendra de cette carte à une création qui la prend.
    pub(super) fn rendu_par_la_dictee(&self, carte: &str) -> f64 {
        let Some(etat) = self.etat() else {
            return 0.0;
        };
        let dictee = &etat.moteurs.dictee;
        let dessus = dictee.place() == Some("gpu") && self.carte_de_l_invitee().as_deref() == Some(carte);
        dictee
            .moteur()
            .pose()
            .filter(|_| dessus)
            .map_or(0.0, |pose| pose.fichiers as f64)
    }
}
