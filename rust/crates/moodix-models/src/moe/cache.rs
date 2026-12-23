//! Les experts qui ne tiennent pas sur les cartes, gardés en mémoire vive réservée (`--load-mode none`), les plus
//! demandés d'entre eux gardés aussi sur la carte (`--moe-cache-mib`).
//!
//! La carte prend elle-même dans cette mémoire les experts qui lui manquent ; dans une mémoire non réservée, elle passe
//! par le processeur à chaque couche. Mesuré le 22/12 avec NemoChonk 95B (33,8 Gio d'experts), llama.cpp b13465, deux
//! cartes de 24 et 12 Go, 32 Go de mémoire vive : 41 mots par seconde sans cache ; avec, 57 dans une mémoire réservée
//! et 22 dans une qui ne l'est pas.
//!
//! llama.cpp met le cache d'une couche sur la carte de cette couche, et partage sa taille entre les cartes qui ont des
//! experts en mémoire vive, d'après leurs parts de `--tensor-split`.

use super::cartes::repartir;
use super::{reservable, vive};
use crate::placement::{GIO, MIO, Materiel};

/// Ce que le moteur prend de mémoire vive à côté des experts (1,3 Go mesurés), et les conversations qu'il y garde : un
/// cache en réserve plus que les cartes ne le demandent, il leur laisse leur place.
const MOTEUR: f64 = 2.0 * GIO;
/// Ce que le cache prend sur sa carte en plus de sa taille (llama.cpp en compte autant).
const A_COTE: f64 = 72.0 * MIO;
/// La plus petite part des experts de la mémoire vive qu'un cache doit tenir pour servir.
pub(super) const PART_UTILE: f64 = 0.2;
/// La part où il suffit : au-delà, un Gio réservé de plus en épargne moins d'un quart à la carte.
const PART_SUFFISANTE: f64 = 0.5;

/// La mémoire vive qu'un cache peut réserver aux experts, à côté de ce qui y est déjà (`autre`) ; rien quand ce
/// lancement ne peut pas en avoir.
pub(super) fn permise(materiel: &Materiel, autre: f64) -> Option<f64> {
    let permise = vive(materiel, true) - MOTEUR - autre;
    (materiel.savoir.cache && permise > 0.0 && reservable(materiel, autre)).then_some(permise)
}

/// Ce que chaque couche prend sur sa carte, et la sortie sur la dernière.
pub(super) struct Couches<'a> {
    pub fixes: Vec<f64>,
    pub experts: &'a [f64],
    pub sortie: f64,
    /// Les parts de `--tensor-split` que la dernière carte a en plus de ses couches.
    pub en_plus: usize,
}

impl<'a> Couches<'a> {
    /// Les experts d'une seule carte, où ce que les couches prennent d'autre est déjà compté.
    pub(super) fn seules(experts: &'a [f64]) -> Self {
        Couches {
            fixes: vec![0.0; experts.len()],
            experts,
            sortie: 0.0,
            en_plus: 0,
        }
    }

    /// Ce que chaque couche prend sur sa carte, les experts des `sur_processeur` premières en mémoire vive.
    pub(super) fn poids(&self, sur_processeur: usize) -> Vec<f64> {
        let experts = |rang: usize| if rang < sur_processeur { 0.0 } else { self.experts[rang] };
        (0..self.fixes.len())
            .map(|rang| self.fixes[rang] + experts(rang))
            .collect()
    }
}

/// Les experts des `sur_processeur` premières couches en mémoire vive réservée, et la taille du cache.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Cache {
    pub comptes: Vec<usize>,
    pub sur_processeur: usize,
    pub taille: f64,
    /// Les octets d'experts en mémoire vive, et ceux que le cache tient.
    pub hote: f64,
    pub tenus: f64,
}

/// Les experts qui manquent à la carte, sur `hote` octets en mémoire vive : plus rares à mesure que le cache en tient une
/// plus grande part (`tenus`), les plus demandés y sont déjà.
pub(super) fn manque(hote: f64, tenus: f64) -> f64 {
    if hote > 0.0 { (hote - tenus).powi(2) / hote } else { 0.0 }
}

impl Cache {
    fn cout(&self) -> f64 {
        manque(self.hote, self.tenus)
    }
}

/// Le meilleur cache sur ces cartes, sans réserver plus de `vive` ; rien quand aucun n'en tient assez.
pub(super) fn chercher(couches: &Couches<'_>, places: &[f64], vive: f64) -> Option<Cache> {
    let mut meilleur: Option<Cache> = None;
    for sur_processeur in 1..=couches.experts.len() {
        let suffit = |cache: &Cache| cache.tenus >= cache.hote * PART_SUFFISANTE;
        if couches.experts[..sur_processeur].iter().sum::<f64>() > vive || meilleur.as_ref().is_some_and(suffit) {
            break;
        }
        let poids = couches.poids(sur_processeur);
        let repartitions = [
            depuis_la_fin(&poids, places, couches.sortie),
            repartir(&poids, places, couches.sortie),
        ];
        for comptes in repartitions.into_iter().flatten() {
            let Some(cache) = mesurer(couches, &poids, places, comptes, sur_processeur) else {
                continue;
            };
            if meilleur.as_ref().is_none_or(|meilleur| cache.cout() < meilleur.cout()) {
                meilleur = Some(cache);
            }
        }
    }
    meilleur
}

/// Les couches de chaque carte, les dernières cartes remplies d'abord : la place qui reste est alors sur la première,
/// où sont les premières couches, celles dont les experts sont en mémoire vive.
fn depuis_la_fin(poids: &[f64], places: &[f64], sortie: f64) -> Option<Vec<usize>> {
    let mut comptes = vec![0; places.len()];
    let mut reste = poids.len();
    let mut pris = sortie;
    for (rang, place) in places.iter().enumerate().rev() {
        if pris > *place {
            return None;
        }
        while reste > 0 && pris + poids[reste - 1] <= *place {
            reste -= 1;
            pris += poids[reste];
            comptes[rang] += 1;
        }
        pris = 0.0;
    }
    (reste == 0).then_some(comptes)
}

/// Le plus grand cache que cette répartition permet : chaque carte tient sa part.
fn mesurer(
    couches: &Couches<'_>,
    poids: &[f64],
    places: &[f64],
    comptes: Vec<usize>,
    sur_processeur: usize,
) -> Option<Cache> {
    // Pour chaque carte qui a des experts en mémoire vive : sa part, ce qui lui reste, ces experts.
    let mut cartes: Vec<(f64, f64, f64)> = Vec::new();
    let mut debut = 0;
    for (rang, compte) in comptes.iter().enumerate() {
        let fin = debut + compte;
        let derniere = rang + 1 == comptes.len();
        let hote: f64 = couches.experts[debut..fin.min(sur_processeur).max(debut)].iter().sum();
        if hote > 0.0 {
            let pris = poids[debut..fin].iter().sum::<f64>() + if derniere { couches.sortie } else { 0.0 };
            let part = compte + if derniere { couches.en_plus } else { 0 };
            cartes.push((part as f64, places[rang] - pris - A_COTE, hote));
        }
        debut = fin;
    }
    let parts: f64 = cartes.iter().map(|(part, _, _)| part).sum();
    // Une carte qui a la place de tous les siens ne limite pas les autres ; quand c'est le cas de toutes, ces experts
    // n'ont rien à faire en mémoire vive.
    let taille = cartes
        .iter()
        .filter(|(_, reste, hote)| reste < hote)
        .map(|(part, reste, _)| reste * parts / part)
        .fold(f64::INFINITY, f64::min);
    let taille = (taille / MIO).floor() * MIO;
    let hote: f64 = cartes.iter().map(|(_, _, hote)| hote).sum();
    let tenus: f64 = cartes
        .iter()
        .map(|(part, _, hote)| hote.min(taille * part / parts))
        .sum();
    (taille.is_finite() && tenus >= hote * PART_UTILE).then_some(Cache {
        comptes,
        sur_processeur,
        taille,
        hote,
        tenus,
    })
}

#[cfg(test)]
mod essais;
