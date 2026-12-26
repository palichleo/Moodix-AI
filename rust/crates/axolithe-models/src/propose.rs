//! Un contexte plus petit, proposé quand celui qui est réglé ralentit nettement le modèle : le plus grand cran du réglage
//! qui lèverait ce frein. Seul l'utilisateur l'accepte ; rien ne change sans lui.

use crate::contexte::{MAX, MIN};
use crate::gguf::Disposition;
use crate::placement::{Memoire, Placement};
use crate::profils::{Lancement, placer};

/// Les crans du réglage au-dessous de `contexte`, du plus grand au plus petit.
fn crans(contexte: u32) -> impl Iterator<Item = u32> {
    std::iter::successors(Some(MAX), |cran| Some(cran / 2))
        .take_while(|cran| *cran >= MIN)
        .filter(move |cran| *cran < contexte)
}

/// Ce qui ralentit nettement un placement. Un modèle qu'Axolithe compte : 2, sa conversation ou lui-même tout entier hors
/// de la carte ; 1, la mémoire vive qui manque. Un modèle ordinaire : 1, des couches au processeur. 0 : il va bien.
fn frein(placement: &Placement, compte: bool) -> u8 {
    if !compte {
        return u8::from(!placement.entier);
    }
    if placement.conversation_en_vive || placement.couches_gpu == Some(0) {
        return 2;
    }
    u8::from(placement.avis.as_ref().is_some_and(|avis| !avis.is_empty()))
}

/// Le contexte à proposer pour ce lancement ; rien quand il va bien, ou qu'aucun plus petit n'y changerait rien.
pub fn contexte(compte: Option<&Disposition>, cartes: &[Memoire], lancement: &Lancement) -> Option<u32> {
    // Un modèle ordinaire dont son moteur ne compte pas la mémoire, ou aux couches choisies à la main : personne ne le sait.
    let su = compte.is_some() || (lancement.dense.is_some_and(|dense| dense.ajuste) && lancement.mesure.is_some());
    if !su || lancement.couches_gpu <= 0 {
        return None;
    }
    let freine = |contexte: u32| {
        let essaye = Lancement {
            contexte,
            mesure: lancement.mesure.map(|mesure| mesure.pour(lancement.contexte, contexte)),
            // Ce qu'il donnerait au prochain lancement, pas après les manques de mémoire de celui-ci.
            essai: 0,
            ..*lancement
        };
        frein(&placer(compte, cartes, &essaye), compte.is_some())
    };
    let regle = freine(lancement.contexte);
    crans(lancement.contexte)
        .filter(|_| regle > 0)
        .find(|cran| freine(*cran) < regle)
}

#[cfg(test)]
mod essais;
