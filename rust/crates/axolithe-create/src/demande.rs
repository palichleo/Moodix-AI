//! Proposer : un appel de verbe (du modèle de chat, ou de la main de l'utilisateur) devient une proposition
//! (`request` de lib/tool-runtime.mjs). Tout ce qui peut être refusé l'est ici, avant que l'utilisateur ne confirme
//! et que le modèle de chat ne quitte la carte.

mod a_la_main;
mod brouillon;
mod citees;
mod nouvelle_video;
mod proposer;
mod regles;
mod routage;
mod serie;
mod styles;
mod taille;

use axolithe_core::Probleme;
use serde_json::{Map, Value};

use crate::createur::Createur;

pub(crate) use regles::{
    dire_le_telechargement, libre_au_modele, taille_du_travail, tient_avec_la_camera, verifier_l_image_de_debut,
    verifier_les_composants,
};
pub(crate) use routage::Routee;
/// Ce qu'une proposition garde elle-même quand son modèle est choisi sur sa carte (`CHOSEN_KEPT`).
pub(crate) const GARDES_AU_CHOIX: [&str; 11] = [
    "workflow",
    "prompt",
    "intention",
    "reuse_output",
    "loras",
    "components",
    "duration",
    "seed",
    "format",
    "stage",
    "series",
];

/// Ce qu'on sait d'une demande en plus de son appel.
#[derive(Debug, Clone, Default)]
pub struct Contexte {
    pub conversation: String,
    pub tour: String,
    pub messages: Vec<Value>,
    /// Les LoRA choisis à la main dans le Studio (`[{ name, strength }]`).
    pub styles: Option<Value>,
    /// Les images que l'utilisateur nomme dans sa demande (`[{ id, label, reference? }]`).
    pub citees: Vec<Value>,
    /// Demandée dans le Chat : les LoRA gardés pour son modèle sont pris.
    pub gardes: bool,
    /// L'image suivante d'une série : le même appel.
    pub suite_de_serie: bool,
    /// Un appel du Chat proposé de nouveau : il garde son identifiant, même quand une partie de sa série est déjà faite.
    pub meme_appel: bool,
    /// De la main de l'utilisateur (le Studio, les boutons d'une prise).
    pub a_la_main: bool,
    /// Demandée à la main, avec un prompt déjà écrit en entier (une création du Chat reproposée) : il n'est pas enrichi.
    pub tel_quel: bool,
    /// « Refaire » d'une prise : sa fiche et le rang de sa sortie.
    pub refaite: Option<(Map<String, Value>, usize)>,
    /// La demande du Studio dont cette prise est une version (« − 1 + »).
    pub versions: Option<String>,
}

/// Ce qu'une suite que personne n'a demandée devient : la nouvelle vidéo qu'elle représente (`#asNewVideo`).
struct Refaite {
    appel: Value,
    taille: Option<(f64, f64)>,
    longueur_gardee: bool,
    note: String,
}

/// Un identifiant d'appel neuf (`call_` et 24 chiffres hexadécimaux).
pub(crate) fn appel_neuf() -> String {
    format!("call_{}", &uuid::Uuid::new_v4().simple().to_string()[..24])
}

impl Createur {
    /// Une proposition pour cet appel (`request`). `appels` : un seul appel de verbe.
    pub async fn proposer(&self, appels: &[Value], contexte: Contexte) -> Result<Value, Probleme> {
        self.proposer_avec(appels, contexte, None).await
    }

    fn proposer_avec<'a>(
        &'a self,
        appels: &'a [Value],
        contexte: Contexte,
        refaite: Option<Refaite>,
    ) -> crate::monde::Futur<'a, Result<Value, Probleme>> {
        Box::pin(async move { self.proposer_dedans(appels, contexte, refaite).await })
    }
}
