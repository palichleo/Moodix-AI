//! Les prises (lib/gallery.mjs, lib/takes.mjs) : chaque création (« run ») et ses sorties à leur rang, numérotées
//! par projet (« PRISE n »). Ce qui ne change pas :
//! - le rang d'une sortie ne change jamais (les adresses des médias, les références et les bobines le nomment) ;
//!   une sortie retirée garde sa ligne ;
//! - un numéro est donné quand la prise est faite et ne change qu'avec le projet de sa conversation (il prend
//!   alors les suivants du projet qu'il rejoint) ; un numéro n'est jamais redonné : un compteur ne fait que monter ;
//! - une prise supprimée seule va à la corbeille des prises (30 jours), sous son numéro ; rendue, elle revient à
//!   sa place ; effacée pour de bon, son numéro seul est gardé (« supprimée définitivement ») ;
//! - les copies d'analyse pour le modèle ne vivent que le temps de la session, jamais écrites ;
//! - l'historique désactivé, les prises restent en mémoire (`Session`), jamais écrites.

mod consultation;
mod ecriture;
mod effacement;
mod jetees;
mod lecture;
mod numeros;
mod session;
mod verification;

use axolithe_core::{Code, Probleme};
use serde_json::Value;

pub use consultation::{Listes, liste, listes, obtenir, trier};
pub use ecriture::{ecrire, marquer, mettre, mettre_et_finir};
pub use effacement::{Partie, effacer_conversation, effacer_entree, sources_citees};
pub use jetees::{corbeille, entree, mettre_a_la_corbeille, rendre};
pub use lecture::lire;
pub use numeros::{
    Numeros, dernier_numero, donner_numeros, numeros_effaces, numeros_suivants, numerotees, projet_pour, renumeroter,
};
pub use session::{Session, retirer_de_la_session};
pub use verification::{AVIS, Copies, place_en_bobine, verifier, verifier_id, verifier_rang};

/// La conversation du Studio d'avant les conversations : ses prises sont « Sans projet ».
pub const STUDIO_ID: &str = "57ad1000-0000-4000-8000-000000000001";
/// Les sorties d'une création, au plus.
const SORTIES_MAX: usize = 64;

fn refus(code: Code) -> Probleme {
    Probleme::new(code)
}

fn retiree(sortie: &Value) -> bool {
    sortie.get("removed") == Some(&Value::Bool(true))
}

#[cfg(test)]
mod essais;
