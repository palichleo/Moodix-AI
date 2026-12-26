//! Ce qu'on demande au moteur sans rien changer : son état, son journal, où lui parler, ce que son lancement a mis
//! sur les cartes.

use std::time::{Duration, Instant};

use axolithe_core::Probleme;
use axolithe_models::effort::Effort;
use axolithe_models::profils::Architecture;

use super::Moteur;
use crate::etat::{EtatModele, EtatModeleChat};

/// Un moteur tombé : le temps d'apprendre comment, une fois sa connexion coupée.
const CHUTE: Duration = Duration::from_secs(5);

/// Ce que le dernier lancement a mis où, gardé après un arrêt : lu quand une création décide si le modèle doit
/// partir de la carte.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pose {
    pub cle: String,
    pub cartes: Option<Vec<String>>,
    /// Tout le modèle est sur sa carte : par le compte d'Axolithe, ou, pour un modèle sans profil seul sur une carte de
    /// plusieurs, ses fichiers tenant dans la mémoire libre de sa carte et llama.cpp disant y avoir mis toutes ses
    /// couches.
    pub entier: bool,
    /// Ses experts qui ne tiennent pas sur la carte sont copiés en mémoire vive, à lui seul (`--load-mode none`).
    pub reserve: bool,
    /// Les couches données à la carte (0 : le processeur seul).
    pub couches_gpu: i64,
    /// Ce que pèsent ses fichiers, en octets.
    pub fichiers: u64,
}

/// L'adresse du llama-server prêt, pour lui parler.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Adresse {
    pub base: String,
    pub cle: String,
    pub architecture: Option<Architecture>,
    /// Ce que son gabarit écoute de la réflexion, quand ce n'est pas `enable_thinking`.
    pub effort: Option<Effort>,
}

impl Moteur {
    /// Ce que `/api/status` dit du modèle local (`status()`).
    pub fn etat(&self) -> EtatModeleChat {
        let interieur = self.verrou();
        let la = matches!(interieur.etat, EtatModele::Loading | EtatModele::Ready);
        EtatModeleChat {
            state: interieur.etat,
            vision: interieur.vision,
            busy: false,
            logs: interieur.journal.iter().cloned().collect(),
            error: interieur.erreur.clone(),
            progress: if interieur.etat == EtatModele::Loading {
                interieur.progression
            } else {
                None
            },
            notice: if la { interieur.avis.clone() } else { String::new() },
            carte_occupee: interieur.carte_occupee.clone().filter(|_| la),
            contexte_propose: interieur.contexte_propose.filter(|_| la),
            remote: None,
        }
    }

    pub fn etat_seul(&self) -> EtatModele {
        self.verrou().etat
    }

    /// Combien de réponses le modèle ouvert peut écrire ensemble (places.rs) ; une seule tant qu'il n'est pas prêt.
    pub fn places(&self) -> u16 {
        let interieur = self.verrou();
        if interieur.etat == EtatModele::Ready {
            interieur.places
        } else {
            1
        }
    }

    /// Vient-il de s'arrêter tout seul, prêt, en devinant les mots suivants ou avec plusieurs places ? Il se rouvrira sans :
    /// ce qu'il écrivait est à refaire. Demandé dès que sa connexion est coupée, avant que sa fin soit lue.
    pub async fn tombe_en_devinant(&self) -> bool {
        let fin = Instant::now() + CHUTE;
        loop {
            {
                let interieur = self.verrou();
                let attendue = interieur.a_l_essai && interieur.etat == EtatModele::Ready;
                if interieur.tombe || !attendue || Instant::now() >= fin {
                    return interieur.tombe;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    pub fn erreur(&self) -> String {
        self.verrou().erreur.clone()
    }

    pub fn journal(&self) -> Vec<String> {
        self.verrou().journal.iter().cloned().collect()
    }

    /// Un programme tourne (`engine.child`).
    pub fn tourne(&self) -> bool {
        self.verrou().enfant.is_some()
    }

    /// Le contexte avec lequel le modèle tourne, celui de ses réglages quand il a été lancé.
    pub fn contexte(&self) -> Option<u32> {
        self.verrou().contexte
    }

    pub fn pose(&self) -> Option<Pose> {
        self.verrou().pose.clone()
    }

    /// Où lui parler, une fois prêt.
    pub fn adresse(&self) -> Option<Adresse> {
        let interieur = self.verrou();
        if interieur.etat != EtatModele::Ready {
            return None;
        }
        interieur.adresse.as_ref().map(|(port, cle)| Adresse {
            base: format!("http://127.0.0.1:{port}"),
            cle: cle.clone(),
            architecture: interieur.architecture,
            effort: interieur.effort.clone(),
        })
    }

    /// La température que ses auteurs donnent au modèle `chemin`, quand il est ouvert et que ses réponses la prennent.
    pub fn temperature_du_fichier(&self, chemin: &str) -> Option<f64> {
        let interieur = self.verrou();
        interieur.du_chat.as_ref().filter(|(ouvert, _)| ouvert == chemin)?;
        interieur.effort.as_ref()?.tirage.get("temperature")?.as_f64()
    }

    pub fn client(&self) -> Result<&reqwest::Client, Probleme> {
        self.client.as_ref().map_err(Probleme::interne)
    }

    /// Les moteurs dont un modèle encore là se sert.
    pub fn moteurs_utiles(&self) -> Vec<String> {
        self.options.constats.moteurs_utiles()
    }
}
