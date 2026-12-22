//! Un mélange d'experts réparti sur plusieurs cartes, compté comme sur une seule (moe.rs) d'après les octets de ses
//! tenseurs, la mémoire libre mesurée de chaque carte et la mémoire vive libre ; rien n'y est réglé pour une carte ou
//! un modèle.
//!
//! llama.cpp donne à chaque carte une suite de couches (`--split-mode layer`, celui par défaut), dans l'ordre où il
//! voit les cartes : la première prend les premières couches, la dernière les dernières et la sortie. `--tensor-split`
//! dit combien chacune en prend, en comptant la sortie comme une couche de plus ; `--n-cpu-moe N` garde en mémoire vive
//! les experts des N premières couches. Le compte cherche le plus petit N qui tienne : chaque carte reçoit des couches
//! entières tant que sa place le permet, sa part de la conversation gardée (les couches d'attention qu'elle tient) et
//! ses tampons de calcul ; la première a aussi le projecteur de vision.
//!
//! L'ordre des cartes est celui qui est donné : le lancement met la plus libre en premier (CUDA_VISIBLE_DEVICES).

use super::{
    MOTEUR, PLUS_PETIT_CONTEXTE, Parties, TypeContexte, entier, garde, lecture_a_la_demande, lent, octets_calcul,
    octets_contexte, octets_projecteur, parties, type_contexte,
};
use crate::gguf::Disposition;
use crate::placement::{GIO, MIO, Materiel, Memoire, Placement, marge_de_carte, milliers};

/// Ce que chaque couche prend sur sa carte, ses experts gardés à part.
struct Poids {
    fixes: Vec<f64>,
    experts: Vec<f64>,
}

/// Les couches de chaque carte, quand tout tient ; rien sinon. `places` : ce que chaque carte peut tenir de couches
/// (sa place libre, moins ce qu'elle porte d'autre) ; la dernière tient aussi `sortie`.
fn repartir(poids: &[f64], places: &[f64], sortie: f64) -> Option<Vec<usize>> {
    let total: f64 = poids.iter().sum::<f64>() + sortie;
    let place: f64 = places.iter().sum();
    if places.is_empty() || total > place {
        return None;
    }
    // D'abord, chaque carte remplie à la même part de sa place : la marge reste partagée. Sinon, chacune au plus.
    let part = total / place;
    remplir(poids, places, sortie, |place| place * part).or_else(|| remplir(poids, places, sortie, |place| place))
}

fn remplir(poids: &[f64], places: &[f64], sortie: f64, visee: impl Fn(f64) -> f64) -> Option<Vec<usize>> {
    let derniere = places.len() - 1;
    let mut comptes = vec![0; places.len()];
    let mut couche = 0;
    for (rang, place) in places.iter().enumerate() {
        if rang == derniere {
            let reste: f64 = poids[couche..].iter().sum::<f64>() + sortie;
            comptes[rang] = poids.len() - couche;
            return (reste <= *place).then_some(comptes);
        }
        let mut pris = 0.0;
        // Au moins jusqu'à la visée, sans jamais dépasser sa place.
        while couche < poids.len() && pris + poids[couche] <= *place && pris < visee(*place) {
            pris += poids[couche];
            couche += 1;
            comptes[rang] += 1;
        }
    }
    None
}

/// Le placement sur `cartes` (au moins deux), dans l'ordre où llama.cpp les voit.
pub fn placer(disposition: &Disposition, materiel: &Materiel, cartes: &[Memoire]) -> Placement {
    let Some(parties) = parties(disposition) else {
        return Placement::vide();
    };
    if materiel.couches_gpu <= 0 || cartes.len() < 2 {
        return super::placer(disposition, materiel);
    }
    // Les couches que llama.cpp compte, celles qui devinent les jetons suivants comprises.
    let blocs = (entier(disposition, "block_count") as usize).max(parties.couches);
    let totale: f64 = cartes.iter().map(|carte| carte.totale).sum();
    let contexte = f64::from(materiel.contexte);
    // Après un lancement qui a manqué de mémoire : une marge double, puis triple.
    let marge = |carte: &Memoire| marge_de_carte(carte.totale) * (1.0 + f64::from(materiel.essai.min(2)));
    let mut jetons = contexte;
    let mut genre = type_contexte(&parties, jetons, totale, 0);
    loop {
        if let Some(placement) = essayer(&parties, materiel, cartes, jetons, genre, &marge) {
            return finir(placement, &parties, materiel, jetons, genre, blocs);
        }
        // Rien ne tient, même tous les experts en mémoire vive : un contexte plus petit, jusqu'au plus petit.
        if jetons <= PLUS_PETIT_CONTEXTE {
            break;
        }
        jetons = PLUS_PETIT_CONTEXTE.max((jetons / 2.0 / 1024.0).floor() * 1024.0);
        genre = TypeContexte::Q4_0;
    }
    // Trop petites pour le modèle lui-même : le processeur seul.
    let seul = Materiel {
        carte: None,
        couches_gpu: 0,
        essai: 0,
        ..*materiel
    };
    Placement {
        couches_gpu: Some(0),
        ..super::placer(disposition, &seul)
    }
}

/// Ce qu'un essai a trouvé : les couches de chaque carte, les experts gardés en mémoire vive, le projecteur.
struct Trouve {
    comptes: Vec<usize>,
    sur_processeur: usize,
    vu: bool,
    hote: f64,
}

fn essayer(
    parties: &Parties,
    materiel: &Materiel,
    cartes: &[Memoire],
    jetons: f64,
    genre: TypeContexte,
    marge: &dyn Fn(&Memoire) -> f64,
) -> Option<Trouve> {
    let attention = parties.attentions.iter().filter(|a| **a).count().max(1) as f64;
    let sans = (parties.couches as f64 - attention).max(1.0);
    let contexte_total = octets_contexte(parties, jetons, genre) - parties.etat;
    let poids = Poids {
        fixes: (0..parties.couches)
            .map(|rang| {
                parties.fixes[rang]
                    + if parties.attentions[rang] {
                        contexte_total / attention
                    } else {
                        parties.etat / sans
                    }
            })
            .collect(),
        experts: parties.experts.clone(),
    };
    let calcul = octets_calcul(parties, jetons, genre);
    let projecteur = octets_projecteur(materiel.projecteur);
    let places = |vu: bool| -> Vec<f64> {
        cartes
            .iter()
            .enumerate()
            .map(|(rang, carte)| {
                let projecteur = if vu && rang == 0 { projecteur } else { 0.0 };
                (carte.libre - marge(carte) - MOTEUR - calcul - projecteur).max(0.0)
            })
            .collect()
    };
    // Le projecteur sur la carte quand il tient ; sinon en mémoire vive (comme sur une seule carte).
    for vu in [projecteur > 0.0 && materiel.essai < 2, false] {
        let places = places(vu);
        for sur_processeur in 0..=parties.couches {
            let poids: Vec<f64> = (0..parties.couches)
                .map(|rang| {
                    poids.fixes[rang]
                        + if rang < sur_processeur {
                            0.0
                        } else {
                            poids.experts[rang]
                        }
                })
                .collect();
            if let Some(comptes) = repartir(&poids, &places, parties.sortie) {
                let experts_hote: f64 = parties.experts.iter().take(sur_processeur).sum();
                let hote = experts_hote + parties.jetons + if vu { 0.0 } else { materiel.projecteur };
                return Some(Trouve {
                    comptes,
                    sur_processeur,
                    vu,
                    hote,
                });
            }
        }
        if projecteur == 0.0 {
            break;
        }
    }
    None
}

fn finir(
    trouve: Trouve,
    parties: &Parties,
    materiel: &Materiel,
    jetons: f64,
    genre: TypeContexte,
    blocs: usize,
) -> Placement {
    let mut args = lecture_a_la_demande(parties);
    args.extend(garde(genre));
    // La sortie compte comme une couche de plus, sur la dernière carte, avec les couches qui devinent les jetons
    // suivants (laissées de côté par le moteur).
    let mut split = trouve.comptes.clone();
    if let Some(derniere) = split.last_mut() {
        *derniere += 1 + blocs.saturating_sub(parties.couches);
    }
    args.extend([
        "--tensor-split".to_string(),
        split.iter().map(usize::to_string).collect::<Vec<_>>().join(","),
    ]);
    let mut dit = format!(
        "réparti sur {} cartes ({} couches)",
        trouve.comptes.len(),
        liste(&trouve.comptes)
    );
    if trouve.sur_processeur >= parties.couches {
        args.push("--cpu-moe".into());
        dit.push_str(", tous les experts sur le processeur");
    } else if trouve.sur_processeur > 0 {
        args.extend(["--n-cpu-moe".into(), trouve.sur_processeur.to_string()]);
        dit.push_str(&format!(
            ", experts de {} couches sur {} sur le processeur",
            trouve.sur_processeur, parties.couches
        ));
    }
    if materiel.projecteur > 0.0 && !trouve.vu {
        args.push("--no-mmproj-offload".into());
    }
    let reste = hote_libre_de(materiel) - trouve.hote;
    if !reste.is_nan() && reste < 8.0 * GIO {
        let mio = ((reste / MIO / 256.0).floor() * 256.0).max(1024.0);
        args.extend(["--cache-ram".into(), format!("{mio:.0}")]);
    }
    let reduit = if jetons == f64::from(materiel.contexte) {
        String::new()
    } else {
        format!("réduit à {} tokens ", milliers(jetons))
    };
    dit.push_str(&format!(", contexte {reduit}en {}", genre.bits()));
    if materiel.projecteur > 0.0 {
        dit.push_str(if trouve.vu {
            ", projecteur sur la première carte"
        } else {
            ", projecteur sur le processeur"
        });
    }
    if materiel.essai > 0 {
        dit.push_str(" (nouvel essai après un manque de mémoire)");
    }
    let manque = (trouve.hote - hote_libre_de(materiel)).max(0.0);
    Placement {
        args,
        dit,
        avis: Some(if manque > 0.0 { lent(manque) } else { String::new() }),
        contexte: (jetons != f64::from(materiel.contexte)).then_some(jetons as u32),
        entier: trouve.sur_processeur == 0,
        ..Placement::default()
    }
}

fn hote_libre_de(materiel: &Materiel) -> f64 {
    let reserve = materiel.ram.map_or(0.0, |ram| (2.0 * GIO).max(ram.totale / 10.0));
    materiel.ram.map_or(f64::INFINITY, |ram| ram.libre - reserve)
}

/// « 28 et 14 », « 20, 12 et 10 ».
fn liste(comptes: &[usize]) -> String {
    let textes: Vec<String> = comptes.iter().map(usize::to_string).collect();
    match textes.split_last() {
        Some((dernier, debut)) if !debut.is_empty() => format!("{} et {dernier}", debut.join(", ")),
        Some((dernier, _)) => dernier.clone(),
        None => String::new(),
    }
}

#[cfg(test)]
mod essais;
