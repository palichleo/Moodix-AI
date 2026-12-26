//! Où la conversation est gardée quand la place manque, à la taille demandée, jamais moins : sur la carte ; quand elle n'y
//! tient plus, même sans les experts ni le projecteur, en mémoire vive.
//!
//! En mémoire vive (`--no-kv-offload`), le processeur calcule l'attention : le modèle va moins vite, et bien plus que
//! sur le processeur seul, car tout le reste est encore à la carte.

use super::{Parties, octets_calcul, octets_contexte};
use crate::placement::{Materiel, Suite};

/// Ce que les tampons d'une carte prennent en plus, par jeton du contexte, quand la conversation n'y est pas : le masque
/// de l'attention (512 lignes de 4 octets) y passe à chaque lot. Compté le 23/12 par llama.cpp b13465 pour trois
/// modèles, de 65 536 à 1 048 576 jetons : 2 250 octets au plus.
const MASQUE: f64 = 2304.0;

/// Où la conversation est gardée.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Gardee {
    pub en_vive: bool,
}

impl Gardee {
    /// Ce qu'elle prend sur les cartes.
    pub(super) fn sur_carte(self, parties: &Parties, jetons: f64) -> f64 {
        if self.en_vive {
            0.0
        } else {
            octets_contexte(parties, jetons)
        }
    }

    /// Ce qu'elle prend en mémoire vive.
    pub(super) fn sur_hote(self, parties: &Parties, jetons: f64) -> f64 {
        if self.en_vive {
            octets_contexte(parties, jetons)
        } else {
            0.0
        }
    }

    /// Les tampons où chaque carte calcule.
    pub(super) fn calcul(self, parties: &Parties, jetons: f64) -> f64 {
        octets_calcul(parties, jetons) + if self.en_vive { jetons * MASQUE } else { 0.0 }
    }

    /// Ce qu'elle et les calculs prendront une fois les poids lus, partagés entre `cartes` cartes : au moins les tampons sur
    /// chacune, la conversation sur une seule.
    pub(super) fn suite(self, parties: &Parties, materiel: &Materiel, cartes: usize) -> Suite {
        let jetons = f64::from(materiel.contexte);
        let conversation = if cartes == 1 {
            self.sur_carte(parties, jetons)
        } else {
            0.0
        };
        Suite {
            cartes: vec![conversation + self.calcul(parties, jetons); cartes],
            vive: self.sur_hote(parties, jetons),
            a_lire: parties.base + parties.jetons + parties.experts.iter().sum::<f64>(),
        }
    }

    pub(super) fn argument(self) -> Option<String> {
        self.en_vive.then(|| "--no-kv-offload".into())
    }

    pub(super) fn dite(self) -> &'static str {
        if self.en_vive {
            ", contexte en mémoire vive"
        } else {
            ""
        }
    }
}

/// La première façon qui tient : sur la carte, puis en mémoire vive.
pub(super) fn choisir<T>(essayer: impl Fn(Gardee) -> Option<T>) -> Option<T> {
    [false, true]
        .into_iter()
        .find_map(|en_vive| essayer(Gardee { en_vive }))
}
