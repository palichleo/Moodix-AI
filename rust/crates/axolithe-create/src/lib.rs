//! Axolithe, la création : de la demande à la prise rangée (étape 5, ARCHITECTURE.md § 11).
//!
//! - `createur` : ce que les routes et la boucle de l'agent appellent (lib/tool-runtime.mjs, `ToolRuntime`, en
//!   types) ; `demande`, `revision`, `attente`, `execution`, `rangement`, `relance`, `entrees`, `series`, `reprise` : son
//!   travail.
//! - `cadre`, `choix` : ce qu'une création sera et ses réglages, tels que la page les montre pour n'importe quel modèle.
//! - `proposition`, `travail` : une proposition et une création, leurs états fermés, ce que la page en lit.
//! - `monde` : ce que la création lit et fait hors d'elle (le catalogue, le moteur, le modèle de chat), que le serveur
//!   implémente.
//! - `distant` : les créations faites par un service distant (OpenRouter, Runware), leur accord, leur prix, leur
//!   registre des dépenses, et leurs modèles dans le Studio (lib/cloud/, lib/studio-cloud.mjs) ; `defaut_choisi` : le
//!   modèle par défaut choisi pour un usage.
//! - `reglages`, `prereglages`, `durees`, `modele_nomme`, `styles`, `distribution`, `etapes` : les réglages de la
//!   génération et du Studio, la durée d'une création, le modèle nommé d'une vidéo, les LoRA de l'utilisateur, la
//!   Distribution d'une prise, les étapes du moteur dites en mots.
//!
//! Dépend d'`axolithe-core`, `axolithe-store`, `axolithe-models`, `axolithe-engines`, `axolithe-media` et `axolithe-agent` (le
//! catalogue des outils).

pub mod attente;
pub(crate) mod cadre;
pub mod choix;
pub mod createur;
pub mod defaut_choisi;
pub mod demande;
pub mod distant;
pub mod distribution;
pub mod durees;
pub mod entrees;
pub mod etapes;
pub mod execution;
pub mod film;
pub mod modele_nomme;
pub mod monde;
pub mod prereglages;
pub mod proposition;
mod rangement;
pub mod reglages;
mod relance;
pub mod reprise;
pub mod revision;
pub mod series;
pub mod styles;
pub mod suivi;
pub mod travail;

pub use createur::{Createur, OptionsCreateur};

/// Ce qu'une création fait.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Media {
    Image,
    Video,
    Audio,
    Objet,
}

impl Media {
    /// `mediaType` d'un workflow ou d'une prise : `image` quand il n'est pas dit.
    pub fn depuis(nom: Option<&str>) -> Media {
        match nom {
            Some("video") => Media::Video,
            Some("audio") => Media::Audio,
            Some("object") => Media::Objet,
            Some(_) | None => Media::Image,
        }
    }

    pub fn nom(self) -> &'static str {
        match self {
            Media::Image => "image",
            Media::Video => "video",
            Media::Audio => "audio",
            Media::Objet => "object",
        }
    }
}
