//! La place de la dictée et de la voix dans la file de travail (ARCHITECTURE.md § 5) : leur lieu à elles (une dictée,
//! une réplique à la fois, que l'arrêt attend), et la carte seulement le temps de s'y charger, demandée sans attendre.
//! Une dictée déjà prête sur la carte écrit pendant une création sans rien demander : elle n'attend jamais sa fin.

use std::sync::Arc;

use moodix_core::file::{Acces, Demande, EtatTravail, File, Genre, Lieu, Place, Politique, Refus};
use moodix_core::{Code, Probleme};

/// La file du serveur, et la carte où ce moteur se charge : son rang parmi les cartes (0 sur un ordinateur d'une
/// carte), lu à chaque chargement, le bloc des cartes graphiques pouvant l'avoir changée.
#[derive(Clone)]
pub struct DansLaFile {
    pub file: Arc<File>,
    pub carte: Arc<dyn Fn() -> u32 + Send + Sync>,
}

impl DansLaFile {
    /// Son tour parmi les dictées (ou les répliques) : attendu. La fermeture : refusé avec `fermee`.
    pub async fn tour(&self, genre: Genre, lieu: Lieu, fermee: Code) -> Result<Place, Probleme> {
        self.file
            .prendre(Demande::new(genre, &[(lieu, Acces::Seul)], false), Politique::Attendre)
            .await
            .map_err(|refus| match refus {
                Refus::Fermee | Refus::Annule | Refus::Occupe { .. } => Probleme::new(fermee),
            })
    }

    /// La carte, le temps d'y charger le moteur : rien quand elle est prise (une création la tient ou l'attend).
    pub async fn carte_pour_charger(&self, genre: Genre) -> Option<Place> {
        self.file
            .prendre(
                Demande::new(genre, &[(Lieu::Carte((self.carte)()), Acces::Seul)], false),
                Politique::SiLibre,
            )
            .await
            .ok()
    }

    /// Une création attend cette carte (elle est arrivée pendant un chargement).
    pub fn creation_attend(&self) -> bool {
        let carte = Lieu::Carte((self.carte)());
        self.file
            .vue()
            .iter()
            .any(|vue| vue.genre == Genre::Creation && vue.etat == EtatTravail::Attente && vue.lieux.contains(&carte))
    }
}
