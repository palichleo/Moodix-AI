//! Le hasard suffit-il à expliquer qu'un message et une ancienne conversation aient ces mots en commun ?
//!
//! Un mot porté par `n` conversations sur `N` est dans l'une d'elles par hasard `n / N` fois ; des mots en commun ont une force
//! `S = Σ ln(N / n)`, et une chance `e^-S`. Le hasard mène donc la meilleure de `N` conversations vers `ln N`. Mais des mots
//! viennent ensemble : ceux d'une langue, d'un métier, d'un projet. Ce que le hasard donne ici se lit alors dans l'historique : la
//! force de la première conversation qui ne serait pas dite.

use std::collections::HashMap;

/// Un indice que le hasard explique, au plus, sur tant de messages.
const MESSAGES: f64 = 20.0;

/// Les conversations, `dites` au plus et la plus forte d'abord, qui dépassent `MESSAGES` fois ce que le hasard donne parmi
/// `nombre`. `portees` : pour chaque mot du message, celles qui le portent.
pub(super) fn inexpliquees(nombre: usize, portees: &[Vec<i64>], dites: usize) -> Vec<i64> {
    let nombre = nombre as f64;
    let mut forces: HashMap<i64, f64> = HashMap::new();
    for fiches in portees {
        let rare = (nombre / fiches.len() as f64).ln();
        for fiche in fiches {
            *forces.entry(*fiche).or_default() += rare;
        }
    }
    let mut fortes: Vec<(i64, f64)> = forces.into_iter().collect();
    // À égalité, la plus récente.
    fortes.sort_by(|a, b| b.1.total_cmp(&a.1).then(b.0.cmp(&a.0)));
    let ici = fortes.get(dites).map_or(0.0, |(_, force)| *force);
    let hasard = nombre.ln().max(ici);
    let depassent = fortes.into_iter().take(dites);
    depassent
        .take_while(|(_, force)| *force >= hasard + MESSAGES.ln())
        .map(|(fiche, _)| fiche)
        .collect()
}
