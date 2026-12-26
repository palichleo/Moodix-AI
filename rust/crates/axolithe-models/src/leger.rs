//! Le chargement allégé (`--load-mode none`) : le fichier du modèle est lu morceau par morceau et envoyé aux cartes. Sans
//! lui, Windows en garde une copie en mémoire vive, inutile une fois le modèle sur les cartes.
//!
//! Mesuré avec Qwen4-35B-A3B Q4_K_M entier sur deux cartes (22 et 23/12, 32 Go de mémoire vive) : 19 Go rendus, ni
//! l'ouverture ni la réouverture plus lentes. Ce qui reste en mémoire vive y est copié pour de bon : il faut qu'elle le
//! tienne, sinon le fichier est lu à la demande, comme avant. `DIRECT` fait de même, en lisant le disque sans passer par le
//! cache du système : `axolithe-engines` choisit la plus rapide des deux (`llama/lecture.rs`).

use crate::besoin::Mesure;
use crate::moe::MOTEUR;
use crate::placement::{GIO, Memoire, Savoir, marge_de_carte};

/// La mémoire vive qu'un lancement a pour le modèle : libre, moins ce qui en reste aux autres. Celle qui est réservée ne
/// peut plus être reprise : il en reste 4 Go au moins, comme llama.cpp en laisse (`--moe-cache-fit`).
pub(crate) fn vive(ram: Option<Memoire>, reserve: bool) -> f64 {
    let garde = if reserve { 4.0 * GIO } else { 2.0 * GIO };
    ram.map_or(f64::INFINITY, |ram| ram.libre - garde.max(ram.totale / 10.0))
}

/// Ce lancement peut-il s'alléger, avec `hote` octets qui restent en mémoire vive ? `calcules` : des couches ou des experts
/// en sont, pas seulement la table des jetons. Pas quand son moteur ne sait pas le faire, que la mémoire vive n'est pas
/// connue, ou après deux manques de mémoire.
pub(crate) fn permis(savoir: Savoir, ram: Option<Memoire>, essai: u32, hote: f64, calcules: bool) -> bool {
    savoir.allege && ram.is_some() && essai < 2 && hote <= vive(ram, calcules)
}

/// L'autre façon de s'alléger, à la place de `none`.
pub const DIRECT: &str = "dio";

/// La façon de charger d'un lancement allégé ; rien quand il ne l'est pas.
pub fn mode(args: &mut [String]) -> Option<&mut String> {
    let rang = args.iter().position(|arg| arg == "--load-mode")?;
    args.get_mut(rang + 1)
}

pub(crate) fn arguments(allege: bool) -> Vec<String> {
    if allege {
        vec!["--load-mode".into(), "none".into()]
    } else {
        Vec::new()
    }
}

/// Un modèle qu'Axolithe ne compte pas (un modèle dense, le plus souvent), dont une part au moins va sur une carte.
#[derive(Debug, Clone, Copy)]
pub struct Ordinaire<'a> {
    /// Ce que pèsent ses fichiers, projecteur compris.
    pub fichiers: f64,
    /// Ce que son moteur a compté.
    pub mesure: Option<Mesure>,
    pub ou: Ou<'a>,
}

/// Qui met ses couches sur les cartes.
#[derive(Debug, Clone, Copy)]
pub enum Ou<'a> {
    /// llama.cpp, dans la place de ces cartes (aucune : personne ne les a mesurées), en leur laissant tant de marges.
    Ajuste { cartes: &'a [Memoire], marges: f64 },
    /// L'utilisateur, ou Axolithe : tant de couches, sur toutes celles du modèle quand il les dit.
    Donne { couches: i64, blocs: Option<u32> },
}

impl Ordinaire<'_> {
    /// La part du modèle que les cartes tiennent, de 0 à 1 ; au plus juste, jamais au-dessus.
    fn part(&self) -> f64 {
        match self.ou {
            Ou::Ajuste { cartes, marges } => {
                let (corps, calcul) = self.mesure.map_or((self.fichiers, 0.0), |mesure| {
                    (mesure.poids + mesure.contexte, mesure.calcul)
                });
                let place: f64 = cartes
                    .iter()
                    .map(|carte| (carte.libre - marge_de_carte(carte.totale) * marges - MOTEUR - calcul).max(0.0))
                    .sum();
                place / corps
            }
            // Ses couches et la sortie.
            Ou::Donne { couches, blocs } => match blocs {
                Some(blocs) => couches as f64 / (f64::from(blocs) + 1.0),
                None => 0.0,
            },
        }
        .clamp(0.0, 1.0)
    }

    /// Les arguments qui allègent son chargement ; aucun quand ce lancement ne le peut pas.
    pub fn alleger(&self, savoir: Savoir, ram: Memoire, essai: u32) -> Vec<String> {
        let part = self.part();
        let sur_cartes = self.mesure.map_or(self.fichiers, |mesure| mesure.poids) * part;
        let conversation = self.mesure.map_or(0.0, |mesure| mesure.contexte) * (1.0 - part);
        let hote = (self.fichiers - sur_cartes).max(0.0) + conversation;
        arguments(permis(savoir, Some(ram), essai, hote, part < 1.0))
    }
}

#[cfg(test)]
mod essais;
