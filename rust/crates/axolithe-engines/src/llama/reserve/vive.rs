//! Ce que les conversations rangées prennent de la mémoire vive, et ce qui en reste à Windows.

use axolithe_models::placement::{GIO, MIO, Memoire};

/// Ce que les conversations rangées peuvent prendre de la mémoire vive.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Vive {
    /// Ce qu'Axolithe en remplit, en octets : ce qui en est libre à l'ouverture, moins la marge, la moitié de toute au plus.
    pub(super) remplie: f64,
    /// Et ce que le moteur accepte (`--cache-ram`) : une conversation entière de plus, le temps d'un échange.
    pub(super) permise: f64,
}

impl Vive {
    /// `une` : ce que pèse la plus longue conversation.
    pub fn new(ram: Memoire, une: f64) -> Self {
        // Une valeur trop petite empêcherait le moteur de garder quoi que ce soit.
        let au_moins = GIO;
        let remplie = (ram.libre - marge(ram)).min(ram.totale / 2.0).max(au_moins);
        Vive {
            remplie,
            permise: (remplie + une).min(ram.libre - marge(ram) / 2.0).max(remplie),
        }
    }

    pub fn en_mio(self) -> u32 {
        (self.permise / MIO) as u32
    }
}

/// Ce qui reste toujours libre à Windows et aux créations.
pub(super) fn marge(ram: Memoire) -> f64 {
    (4.0 * GIO).max(ram.totale / 8.0)
}

/// Ce que pèse une conversation de ce modèle, sans ses points de reprise : elle les a déjà en mémoire vive avant d'être rangée.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Poids {
    pub par_jeton: f64,
    /// Ce qui ne dépend pas de sa longueur : une fenêtre glissante, un état récurrent.
    pub fixe: f64,
}

impl Poids {
    pub fn de(self, jetons: u64) -> f64 {
        jetons as f64 * self.par_jeton + self.fixe
    }
}
