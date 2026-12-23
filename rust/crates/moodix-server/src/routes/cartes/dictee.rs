//! La dictée en Automatique : la carte la plus libre au moment où l'on dicte, si elle y tient avec sa marge
//! (`moodix_machine::affectation::dictee`), jamais celle d'une création ni celle où le modèle de chat s'ouvre.

use std::sync::{Arc, PoisonError};

use futures_util::future::join_all;
use moodix_core::file::{Genre, Lieu};
use moodix_engines::dictee::automatique::Cartes;
use moodix_engines::etat::EtatModele;
use moodix_machine::affectation::dictee::{Place, a_l_etroit, la_plus_libre};
use moodix_models::profils::AUTRES;

use super::Affectation;

impl Affectation {
    /// Ce que la dictée demande aux cartes.
    pub fn pour_la_dictee(self: &Arc<Self>) -> Cartes {
        let (libre, etroit) = (self.clone(), self.clone());
        Cartes {
            libre: Arc::new(move |octets| {
                let cartes = libre.clone();
                Box::pin(async move { cartes.place_pour_la_dictee(octets).await })
            }),
            a_l_etroit: Arc::new(move || {
                let cartes = etroit.clone();
                Box::pin(async move { cartes.dictee_a_l_etroit().await })
            }),
        }
    }

    /// Retient la carte où la dictée a la place maintenant ; faux sans aucune. Une carte que personne ne sait lire (pas de
    /// nvidia-smi) n'en est pas une.
    async fn place_pour_la_dictee(&self, octets: u64) -> bool {
        let choisie = la_plus_libre(&self.places_de_la_dictee().await, octets as f64 + AUTRES);
        let trouvee = choisie.is_some();
        *self.a_la_dictee.write().unwrap_or_else(PoisonError::into_inner) = choisie;
        // Le compte la suit : la file lit sa carte, et son moteur ses variables.
        self.plan().await;
        trouvee
    }

    async fn places_de_la_dictee(&self) -> Vec<Place> {
        let Some(etat) = self.etat() else {
            return Vec::new();
        };
        let planificateur = self.planificateur(&etat).await;
        let cartes = planificateur.cartes();
        // `CUDA_VISIBLE_DEVICES` mis par l'utilisateur, plusieurs cartes : celle où elle irait n'est pas connue d'ici.
        if cartes.len() > 1 && planificateur.rien_a_choisir() {
            return Vec::new();
        }
        let creations: Vec<Lieu> = etat
            .file
            .vue()
            .into_iter()
            .filter(|vue| vue.genre == Genre::Creation)
            .flat_map(|vue| vue.lieux)
            .collect();
        let chat = (etat.moteurs.chat.etat_seul() == EtatModele::Loading).then(|| {
            etat.moteurs
                .chat
                .pose()
                .and_then(|pose| pose.cartes)
                .unwrap_or_default()
        });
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
            .map(|(_, carte)| self.place_sur(&carte.id));
        join_all(lues).await.into_iter().flatten().collect()
    }

    async fn place_sur(&self, carte: &str) -> Option<Place> {
        let lue = self.memoire_de(carte).await?;
        Some(Place {
            carte: carte.to_string(),
            totale: lue.totale,
            libre: lue.libre,
        })
    }

    fn carte_de_l_invitee(&self) -> Option<String> {
        self.a_la_dictee.read().unwrap_or_else(PoisonError::into_inner).clone()
    }

    async fn dictee_a_l_etroit(&self) -> bool {
        match self.carte_de_l_invitee() {
            Some(carte) => self.place_sur(&carte).await.is_some_and(|place| a_l_etroit(&place)),
            None => false,
        }
    }

    /// Ce que la dictée en Automatique rendra de cette carte à une création qui la prend.
    pub(super) fn rendu_par_la_dictee(&self, carte: &str) -> f64 {
        let Some(etat) = self.etat() else {
            return 0.0;
        };
        let dictee = &etat.moteurs.dictee;
        let dessus = dictee.invitee() && self.carte_de_l_invitee().as_deref() == Some(carte);
        dictee
            .moteur()
            .pose()
            .filter(|_| dessus)
            .map_or(0.0, |pose| pose.fichiers as f64)
    }
}
