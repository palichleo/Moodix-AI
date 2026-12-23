//! Où couper ce qui est en train d'être dit. L'aperçu ne relit que le son d'une fenêtre, depuis le dernier silence :
//! chaque passage reste court, et ce qui précède la coupe ne change plus. La pause demandée raccourcit à mesure que la
//! fenêtre s'allonge ; quelqu'un qui parle sans s'arrêter est coupé à l'instant le plus calme. La durée d'une fenêtre est
//! celle que l'ordinateur tient (`allure::fenetre`).

/// Les échantillons d'une seconde (mono, 16 kHz : le son de la dictée).
pub const DEBIT: usize = 16000;
/// Un niveau toutes les 20 ms.
const PAS: usize = DEBIT / 50;
const PAR_SECONDE: f64 = 50.0;
/// Sous ce niveau (dB, plein niveau à 0), personne ne parle : celui où la page dit le micro coupé.
const MUET: f64 = -54.0;
/// La voix la plus faible d'une phrase, sous ses instants les plus forts.
const ETENDUE: f64 = 30.0;
/// Ce qui dépasse d'autant le fond du micro n'est plus du fond.
const AU_DESSUS_DU_FOND: f64 = 5.0;
/// À moins que cela sous les instants les plus forts, c'est encore de la voix.
const PRESQUE: f64 = 6.0;

/// Ce qu'une fenêtre donne à entendre.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ecoute {
    /// Quelqu'un y parle.
    pub parole: bool,
    /// Le silence à sa fin, en secondes.
    pub calme: f64,
    pub coupe: Option<Coupe>,
    /// Le niveau des instants les plus forts (dB), gardé d'une fenêtre à la suivante : un silence seul n'a pas de voix à
    /// laquelle se comparer.
    pub voix: f64,
}

/// Une coupe : son échantillon, et si la fenêtre contient encore des mots après elle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Coupe {
    pub ou: usize,
    pub avant_des_mots: bool,
}

/// La pause qui suffit à couper après ces secondes, quand une fenêtre peut en durer `au_plus` ; rien : couper sans pause.
fn pause_voulue(secondes: f64, au_plus: f64) -> Option<f64> {
    if secondes < au_plus * 0.4 {
        Some(0.4)
    } else if secondes < au_plus * 0.7 {
        Some(0.25)
    } else if secondes < au_plus {
        Some(0.12)
    } else {
        None
    }
}

fn niveaux(son: &[i16]) -> Vec<f64> {
    son.as_chunks::<PAS>()
        .0
        .iter()
        .map(|pas| {
            let energie: f64 = pas.iter().map(|v| (f64::from(*v) / 32768.0).powi(2)).sum();
            10.0 * (energie / PAS as f64 + 1e-9).log10()
        })
        .collect()
}

fn au_rang(tries: &[f64], part: f64) -> f64 {
    let rang = ((tries.len() as f64 * part) as usize).min(tries.len().saturating_sub(1));
    tries.get(rang).copied().unwrap_or(MUET)
}

/// Écoute une fenêtre, qui dure `au_plus` secondes. `voix` : le niveau rendu par la précédente, s'il y en a eu une.
pub fn ecouter(son: &[i16], voix: Option<f64>, au_plus: f64) -> Ecoute {
    let niveaux = niveaux(son);
    let mut tries = niveaux.clone();
    tries.sort_by(f64::total_cmp);
    let forts = au_rang(&tries, 0.95);
    // La voix d'avant compte tant qu'on ne parle pas plus fort ; plus bas, elle s'oublie peu à peu.
    let voix = voix.map_or(forts, |avant| forts.max(avant - 1.0));
    // Une fenêtre pleine de voix n'a pas de fond à montrer : ce qui est presque aussi fort que la voix en est.
    let seuil = (au_rang(&tries, 0.1) + AU_DESSUS_DU_FOND)
        .max(voix - ETENDUE)
        .min(voix - PRESQUE)
        .max(MUET);
    let parle = |niveau: &f64| *niveau >= seuil;
    let (Some(premier), Some(dernier)) = (niveaux.iter().position(parle), niveaux.iter().rposition(parle)) else {
        return Ecoute {
            parole: false,
            calme: niveaux.len() as f64 / PAR_SECONDE,
            coupe: None,
            voix,
        };
    };
    let calme = (niveaux.len() - 1 - dernier) as f64 / PAR_SECONDE;
    let coupe = match pause_voulue(niveaux.len() as f64 / PAR_SECONDE, au_plus) {
        Some(pause) => dans_un_silence(&niveaux, seuil, premier, pause),
        None => Some(au_plus_calme(&niveaux)),
    };
    Ecoute {
        parole: true,
        calme,
        coupe: coupe.map(|pas| Coupe {
            ou: pas * PAS,
            avant_des_mots: pas <= dernier,
        }),
        voix,
    }
}

/// Le milieu du dernier silence assez long, après les premiers mots.
fn dans_un_silence(niveaux: &[f64], seuil: f64, premier: usize, pause: f64) -> Option<usize> {
    let mut fin = None;
    for rang in (premier..niveaux.len()).rev() {
        if niveaux[rang] < seuil {
            fin.get_or_insert(rang);
        } else if let Some(fin) = fin.take()
            && (fin - rang) as f64 / PAR_SECONDE >= pause
        {
            return Some(rang + 1 + (fin - rang) / 2);
        }
    }
    None
}

/// L'instant le plus calme du deuxième tiers : ce qui reste après lui est encore court, et le mot en cours reste entier.
fn au_plus_calme(niveaux: &[f64]) -> usize {
    let (de, a) = (niveaux.len() / 3, niveaux.len() * 2 / 3);
    let autour = |rang: usize| -> f64 {
        niveaux[rang.saturating_sub(3)..(rang + 4).min(niveaux.len())]
            .iter()
            .sum()
    };
    (de..a)
        .min_by(|a, b| autour(*a).total_cmp(&autour(*b)))
        .unwrap_or(niveaux.len() / 2)
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Du son fait de tranches : (secondes, amplitude).
    fn son(tranches: &[(f64, i16)]) -> Vec<i16> {
        let mut son = Vec::new();
        for (secondes, amplitude) in tranches {
            for rang in 0..(secondes * DEBIT as f64) as usize {
                son.push(if rang % 40 < 20 { *amplitude } else { -*amplitude });
            }
        }
        son
    }

    fn secondes(coupe: Coupe) -> f64 {
        coupe.ou as f64 / DEBIT as f64
    }

    #[test]
    fn une_pause_coupe_la_fenetre_en_son_milieu() {
        let ecoute = ecouter(&son(&[(1.5, 6000), (0.6, 5), (1.0, 6000)]), None, 8.0);
        assert!(ecoute.parole);
        let coupe = ecoute.coupe.unwrap();
        assert!((secondes(coupe) - 1.8).abs() < 0.05, "{coupe:?}");
        assert!(coupe.avant_des_mots);
        // La phrase finie : la coupe est dans le silence de la fin.
        let ecoute = ecouter(&son(&[(1.5, 6000), (0.6, 5)]), None, 8.0);
        assert!(!ecoute.coupe.unwrap().avant_des_mots);
        assert!((ecoute.calme - 0.6).abs() < 0.05);
    }

    #[test]
    fn une_petite_pause_ne_coupe_qu_une_longue_fenetre() {
        let courte = ecouter(&son(&[(1.5, 6000), (0.3, 5), (1.0, 6000)]), None, 8.0);
        assert_eq!(courte.coupe, None);
        let longue = ecouter(&son(&[(3.5, 6000), (0.3, 5), (2.0, 6000)]), None, 8.0);
        assert!((secondes(longue.coupe.unwrap()) - 3.65).abs() < 0.05);
        // Un ordinateur plus lent coupe plus tôt.
        assert!(
            ecouter(&son(&[(1.5, 6000), (0.3, 5), (1.0, 6000)]), None, 4.0)
                .coupe
                .is_some()
        );
    }

    #[test]
    fn sans_pause_l_instant_le_plus_calme() {
        let ecoute = ecouter(&son(&[(6.0, 6000), (0.1, 2500), (6.0, 6000)]), None, 8.0);
        let coupe = ecoute.coupe.unwrap();
        assert!((secondes(coupe) - 6.05).abs() < 0.1, "{coupe:?}");
        assert!(coupe.avant_des_mots);
    }

    #[test]
    fn un_silence_n_est_pas_de_la_parole() {
        assert!(!ecouter(&son(&[(2.0, 3)]), None, 8.0).parole);
        // Le souffle du micro, après une voix : du silence aussi.
        let voix = ecouter(&son(&[(2.0, 6000)]), None, 8.0).voix;
        assert!(!ecouter(&son(&[(2.0, 60)]), Some(voix), 8.0).parole);
        assert!(!ecouter(&[], None, 8.0).parole);
        // Une voix égale, sans une pause : pas de fond auquel la comparer, et c'est de la voix.
        assert!(ecouter(&son(&[(1.0, 6000)]), None, 8.0).parole);
    }
}
