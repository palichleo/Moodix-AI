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
//! L'ordre des cartes est celui qui est donné : le lancement met la plus libre en premier (CUDA_VISIBLE_DEVICES). Une carte
//! qu'un autre programme remplit rendrait le partage impossible, ou moins bon : le modèle est compté aussi sans la moins
//! libre, puis sans la suivante, jusqu'à la meilleure seule, et le meilleur compte est gardé (`Placement::cartes`).

use super::{
    MOTEUR, NOUVEL_ESSAI, Parties, allegeable, avis, cache, cache_conversations, conversation, entier,
    lecture_a_la_demande, octets_projecteur, parties, placer_les_experts, processeur_seul, reservable, vive,
};
use crate::gguf::Disposition;
use crate::leger;
use crate::placement::{Materiel, Memoire, Placement, Suite, marge_de_carte, utiles};

/// Les couches de chaque carte, quand tout tient ; rien sinon. `places` : ce que chaque carte peut tenir de couches
/// (sa place libre, moins ce qu'elle porte d'autre) ; la dernière tient aussi `sortie`.
pub(super) fn repartir(poids: &[f64], places: &[f64], sortie: f64) -> Option<Vec<usize>> {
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

/// Ce que vaut un placement, pour en comparer deux.
struct Valeur {
    conversation_en_vive: bool,
    /// Les octets d'experts qui manquent aux cartes (`cache::manque`).
    manque: f64,
    projecteur_en_vive: bool,
}

impl Valeur {
    /// Vaut-il mieux que `large`, qui prend une carte de plus ? À égalité, une carte de moins va plus vite (rien n'y passe
    /// de l'une à l'autre) ; un modèle qui tient entier garde les cartes qui lui sont données.
    fn passe(&self, large: &Valeur) -> bool {
        if self.conversation_en_vive != large.conversation_en_vive {
            return large.conversation_en_vive;
        }
        self.manque < large.manque
            || (self.manque == large.manque
                && self.manque > 0.0
                && (large.projecteur_en_vive || !self.projecteur_en_vive))
    }
}

/// Le placement sur `cartes` (au moins deux), dans l'ordre où llama.cpp les voit, ou sur les premières seulement. `tete` :
/// ce que la tête MTP prend sur la dernière qu'il garde.
pub fn placer(disposition: &Disposition, materiel: &Materiel, cartes: &[Memoire], tete: f64) -> Placement {
    let Some(parties) = parties(disposition).map(|parties| parties.mesurees(materiel)) else {
        return Placement::vide();
    };
    if materiel.couches_gpu <= 0 || cartes.len() < 2 {
        return super::placer(disposition, materiel);
    }
    // Une boucle de couches ne se partage pas entre des cartes d'après ces comptes : seules celles qui n'en tiendraient pas
    // une couche sont laissées.
    if !parties.ordre.is_empty() {
        let couche = (parties.base + parties.experts.iter().sum::<f64>()) / parties.couches as f64;
        let gardees = utiles(cartes, f64::from(1 + materiel.essai), MOTEUR + couche + tete);
        let placement = super::a_l_aveugle(&parties, materiel, super::PLUSIEURS);
        return laisser(placement, cartes.len(), gardees);
    }
    // Les couches que llama.cpp compte, celles qui devinent les jetons suivants comprises.
    let blocs = (entier(disposition, "block_count") as usize).max(parties.couches);
    let devine = blocs - parties.couches;
    let mut meilleur: Option<(Valeur, Placement)> = None;
    for nombre in (1..=cartes.len()).rev() {
        let mut gardees = cartes[..nombre].to_vec();
        if let Some(derniere) = gardees.last_mut() {
            derniere.libre = (derniere.libre - tete).max(0.0);
        }
        let Some((valeur, placement)) = sur(&parties, materiel, &gardees, devine) else {
            continue;
        };
        if meilleur.as_ref().is_none_or(|(large, _)| valeur.passe(large)) {
            meilleur = Some((valeur, laisser(placement, cartes.len(), nombre)));
        }
    }
    meilleur.map_or_else(
        // Trop petites pour le modèle lui-même.
        || Placement {
            couches_gpu: Some(0),
            ..processeur_seul(&parties, materiel)
        },
        |(_, placement)| placement,
    )
}

/// Le placement sur toutes ces cartes, et ce qu'il vaut ; rien quand elles ne tiennent pas le modèle.
fn sur(parties: &Parties, materiel: &Materiel, cartes: &[Memoire], devine: usize) -> Option<(Valeur, Placement)> {
    let avec_projecteur = materiel.projecteur > 0.0;
    if let [seule] = cartes {
        let plan = super::sur_une_carte(parties, materiel, *seule)?;
        let valeur = Valeur {
            conversation_en_vive: plan.conversation.en_vive,
            manque: plan.manque,
            projecteur_en_vive: avec_projecteur && !plan.vu,
        };
        return Some((valeur, super::dire(&plan, parties, materiel)));
    }
    let trouve = conversation::choisir(
        parties,
        materiel,
        |gardee| essayer(parties, materiel, cartes, devine, gardee),
        |trouve| trouve.hors,
    )?;
    let valeur = Valeur {
        conversation_en_vive: trouve.conversation.en_vive,
        manque: trouve.manque,
        projecteur_en_vive: avec_projecteur && !trouve.vu,
    };
    Some((valeur, finir(trouve, parties, materiel, devine)))
}

/// Ce placement ne prend que les `gardees` premières cartes sur `toutes`.
fn laisser(mut placement: Placement, toutes: usize, gardees: usize) -> Placement {
    let laissees = toutes - gardees;
    if laissees > 0 && placement.couches_gpu != Some(0) {
        placement.cartes = Some(gardees);
        placement.dit.push_str(&match laissees {
            1 => ", sans la carte la moins libre".to_string(),
            laissees => format!(", sans les {laissees} cartes les moins libres"),
        });
    }
    placement
}

/// Ce qu'un essai a trouvé : les couches de chaque carte, les experts gardés en mémoire vive, le projecteur.
struct Trouve {
    conversation: conversation::Gardee,
    comptes: Vec<usize>,
    sur_processeur: usize,
    /// La taille du cache d'experts, sur toutes les cartes (0 : aucun).
    cache: f64,
    vu: bool,
    hote: f64,
    /// Les octets d'experts que les cartes ne tiennent pas.
    hors: f64,
    /// Ceux qui leur manquent vraiment (`cache::manque`).
    manque: f64,
}

/// Ce que la conversation prend sur la carte de chaque couche.
fn par_couche(parties: &Parties, materiel: &Materiel, conversation: conversation::Gardee) -> Vec<f64> {
    let attention = parties.attentions.iter().filter(|a| **a).count().max(1) as f64;
    let sans = (parties.couches as f64 - attention).max(1.0);
    let etat = if conversation.en_vive { 0.0 } else { parties.etat };
    let gardee = conversation.sur_carte(parties, f64::from(materiel.contexte)) - etat;
    let couches = parties.attentions.iter();
    couches
        .map(|attentive| if *attentive { gardee / attention } else { etat / sans })
        .collect()
}

fn essayer(
    parties: &Parties,
    materiel: &Materiel,
    cartes: &[Memoire],
    devine: usize,
    conversation: conversation::Gardee,
) -> Option<Trouve> {
    let jetons = f64::from(materiel.contexte);
    let gardee = par_couche(parties, materiel, conversation);
    let fixes: Vec<f64> = parties
        .fixes
        .iter()
        .zip(gardee)
        .map(|(fixe, gardee)| fixe + gardee)
        .collect();
    let couches = cache::Couches {
        fixes,
        experts: &parties.experts,
        sortie: parties.sortie,
        en_plus: 1 + devine,
    };
    let calcul = conversation.calcul(parties, jetons);
    let projecteur = octets_projecteur(materiel.projecteur);
    // Après un lancement qui a manqué de mémoire : une marge double, puis triple.
    let marge = |carte: &Memoire| marge_de_carte(carte.totale) * (1.0 + f64::from(materiel.essai.min(2)));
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
        let autre =
            parties.jetons + conversation.sur_hote(parties, jetons) + if vu { 0.0 } else { materiel.projecteur };
        let entieres = (0..=parties.couches).find_map(|sur_processeur| {
            repartir(&couches.poids(sur_processeur), &places, parties.sortie).map(|comptes| (sur_processeur, comptes))
        });
        if let Some((sur_processeur, comptes)) = entieres {
            let experts: f64 = parties.experts[..sur_processeur].iter().sum();
            // Plusieurs cartes n'ont de cache que dans une mémoire réservée : sans elle, il les ralentit.
            let cache = (experts > 0.0)
                .then(|| cache::permise(materiel, autre))
                .flatten()
                .and_then(|vive| cache::chercher(&couches, &places, vive));
            return Some(match cache {
                Some(cache) => Trouve {
                    conversation,
                    comptes: cache.comptes,
                    sur_processeur: cache.sur_processeur,
                    cache: cache.taille,
                    vu,
                    hote: cache.hote + autre,
                    hors: cache.hote - cache.tenus,
                    manque: cache::manque(cache.hote, cache.tenus),
                },
                None => Trouve {
                    conversation,
                    comptes,
                    sur_processeur,
                    cache: 0.0,
                    vu,
                    hote: experts + autre,
                    hors: experts,
                    manque: experts,
                },
            });
        }
        if projecteur == 0.0 {
            break;
        }
    }
    None
}

fn finir(trouve: Trouve, parties: &Parties, materiel: &Materiel, devine: usize) -> Placement {
    let mut args = lecture_a_la_demande(parties);
    args.extend(trouve.conversation.arguments());
    // La sortie compte comme une couche de plus, sur la dernière carte, avec les couches qui devinent les jetons
    // suivants (laissées de côté par le moteur).
    let mut split = trouve.comptes.clone();
    if let Some(derniere) = split.last_mut() {
        *derniere += 1 + devine;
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
    let des_experts = trouve.sur_processeur > 0;
    let reserve = des_experts && reservable(materiel, trouve.hote);
    let (experts, dits) = placer_les_experts(parties, trouve.sur_processeur, trouve.cache, reserve);
    args.extend(experts);
    args.extend(leger::arguments(allegeable(materiel, trouve.hote, des_experts)));
    if !dits.is_empty() {
        dit.push_str(&format!(", {dits}"));
    }
    if materiel.projecteur > 0.0 && !trouve.vu {
        args.push("--no-mmproj-offload".into());
    }
    let reste = vive(materiel, reserve) - trouve.hote;
    args.extend(cache_conversations(reste));
    dit.push_str(&trouve.conversation.dite());
    if materiel.projecteur > 0.0 {
        dit.push_str(if trouve.vu {
            ", projecteur sur la première carte"
        } else {
            ", projecteur sur le processeur"
        });
    }
    if materiel.essai > 0 {
        dit.push_str(NOUVEL_ESSAI);
    }
    let entier = !des_experts && !trouve.conversation.en_vive;
    let suite = suite(&trouve, parties, materiel);
    Placement {
        args,
        dit,
        avis: Some(avis(trouve.conversation, -reste)),
        conversation_en_vive: trouve.conversation.en_vive,
        prises: if entier {
            prises(&trouve, parties, &suite)
        } else {
            Vec::new()
        },
        suite: Some(suite),
        entier,
        hors: (reserve && !trouve.conversation.en_vive).then(|| trouve.hors / parties.experts.iter().sum::<f64>()),
        ..Placement::default()
    }
}

/// Ce que chaque carte tient d'un modèle entier : ses couches, la sortie sur la dernière, et leur suite.
fn prises(trouve: &Trouve, parties: &Parties, suite: &Suite) -> Vec<f64> {
    let mut debut = 0;
    let cartes = trouve.comptes.iter().zip(&suite.cartes);
    let mut prises: Vec<f64> = cartes
        .map(|(compte, suite)| {
            let siennes = debut..debut + compte;
            debut += compte;
            let poids = |couche: usize| parties.fixes[couche] + parties.experts[couche];
            siennes.map(poids).sum::<f64>() + suite + MOTEUR
        })
        .collect();
    if let Some(derniere) = prises.last_mut() {
        *derniere += parties.sortie;
    }
    prises
}

/// Ce que chaque carte prendra une fois les poids lus : la conversation de ses couches, et ses tampons ; la première, le
/// projecteur, et le cache quand tous les experts qu'il sert sont des siens (partagé, personne ne le compte ici).
fn suite(trouve: &Trouve, parties: &Parties, materiel: &Materiel) -> Suite {
    let seule = trouve.conversation.suite(parties, materiel, trouve.comptes.len());
    let gardee = par_couche(parties, materiel, trouve.conversation);
    let mut debut = 0;
    let cartes = trouve.comptes.iter().zip(&seule.cartes).map(|(compte, tampons)| {
        let siennes = &gardee[debut..debut + compte];
        debut += compte;
        tampons + siennes.iter().sum::<f64>()
    });
    let cartes = cartes.collect();
    let projecteur = if trouve.vu {
        octets_projecteur(materiel.projecteur)
    } else {
        0.0
    };
    let a_elle = trouve
        .comptes
        .first()
        .is_some_and(|siennes| trouve.sur_processeur <= *siennes);
    let cache = if a_elle { trouve.cache } else { 0.0 };
    Suite { cartes, ..seule }.et(projecteur + cache)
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
