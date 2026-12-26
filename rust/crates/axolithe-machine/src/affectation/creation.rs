//! La carte d'une création, choisie à chaque création quand l'ordinateur en a plusieurs :
//! 1. celle que l'utilisateur a choisie ;
//! 2. pour une image ou un son, une carte que le modèle de chat ouvert n'utilise pas, si le modèle de la création y tient
//!    comme il faut : le chat reste ouvert et répond pendant ce temps ;
//! 3. la plus grande, comme avant : le modèle de chat qui l'utilise en sort, puis revient.

use super::{Plan, a_part};
use crate::cartes::{CAPACITE_GENERATION, Carte, PROCESSEUR};

const GIO: f64 = 1024.0 * 1024.0 * 1024.0;
/// Ce qu'une image d'un mégapixel demande à la carte à côté de son modèle : de 2,9 à 4 Go d'une famille à l'autre
/// (`RESERVE_GIB` et `AHEAD_GIB` des pipelines, runner/pipelines).
const TRAVAIL: f64 = 3.5 * GIO;
/// La part du modèle que la carte doit garder : le reste y repasse à chaque pas, depuis la mémoire vive.
const PART_GARDEE: f64 = 1.0 / 3.0;
/// La mémoire vive laissée aux autres programmes : comme pour un modèle de chat qui en réserve (axolithe-models, `moe`).
const VIVE_AUX_AUTRES: f64 = 4.0 * GIO;

/// Ce qu'une création demande à sa carte.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Besoin {
    /// Une image ou un son : elle peut prendre une plus petite carte que le chat n'utilise pas.
    pub legere: bool,
    /// Son plus gros fichier, en octets (0 : pas connu).
    pub octets: f64,
}

/// Le modèle de chat ouvert ici : ses cartes, et ce qu'il tient en mémoire vive.
#[derive(Debug, Clone, PartialEq)]
pub struct ChatOuvert {
    pub cartes: Vec<String>,
    pub ailleurs: Ailleurs,
}

/// Ce que ses cartes ne tiennent pas du modèle de chat.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ailleurs {
    /// Rien : il est tout entier sur ses cartes.
    Rien,
    /// Une part copiée en mémoire vive, à lui : ce qui reste libre l'est vraiment.
    Reserve,
    /// Une part lue dans son fichier à la demande : une création la chasserait, et le ralentirait.
    Partage,
}

/// Ce qui est libre au moment du choix.
pub struct Moment<'a> {
    pub chat: Option<&'a ChatOuvert>,
    /// La mémoire libre de cette carte, en octets.
    pub libre: &'a dyn Fn(&Carte) -> f64,
    /// La mémoire vive : toute, et ce qui en est libre.
    pub vive: (f64, f64),
}

/// La carte prise, et si le modèle de chat reste ouvert pendant la création.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Choisie {
    pub carte: String,
    pub chat_reste: bool,
}

/// La carte de cette création ; rien sur un ordinateur d'une carte ou sans, où il n'y a rien à choisir.
pub fn choisir(plan: &Plan, besoin: Besoin, moment: &Moment<'_>) -> Option<Choisie> {
    if plan.cartes.len() < 2 {
        return None;
    }
    let habituelle = plan.placement.generation.first().filter(|carte| *carte != PROCESSEUR)?;
    let a_cote = moment
        .chat
        .filter(|chat| a_part(&chat.cartes, std::slice::from_ref(habituelle)));
    if let Some(chat) = a_cote {
        return Some(Choisie {
            carte: habituelle.clone(),
            chat_reste: reste(chat, besoin, moment, plan, habituelle),
        });
    }
    let choisie_a_la_main = plan.choix.generation == *habituelle;
    let autre = moment
        .chat
        .filter(|chat| besoin.legere && !choisie_a_la_main && !chat.cartes.is_empty())
        .and_then(|chat| {
            let mut libres: Vec<&Carte> = plan
                .cartes
                .iter()
                .filter(|carte| !chat.cartes.contains(&carte.id))
                .filter(|carte| carte.compute_cap.is_none_or(|capacite| capacite >= CAPACITE_GENERATION))
                .filter(|carte| tient(besoin, (moment.libre)(carte)))
                .filter(|carte| reste(chat, besoin, moment, plan, &carte.id))
                .collect();
            // Tri stable, la plus grande d'abord : à mémoire égale, l'ordre de nvidia-smi.
            libres.sort_by(|a, b| b.memory.total_cmp(&a.memory));
            libres.first().map(|carte| carte.id.clone())
        });
    Some(match autre {
        Some(carte) => Choisie {
            carte,
            chat_reste: true,
        },
        None => Choisie {
            carte: habituelle.clone(),
            chat_reste: false,
        },
    })
}

/// Ce que la carte garde du modèle de la création, avec `libre` octets de libres.
fn garde(besoin: Besoin, libre: f64) -> f64 {
    (libre - TRAVAIL).clamp(0.0, besoin.octets)
}

fn tient(besoin: Besoin, libre: f64) -> bool {
    libre >= TRAVAIL && garde(besoin, libre) >= besoin.octets * PART_GARDEE
}

/// Le modèle de chat, sur d'autres cartes que `carte`, peut-il rester pendant cette création ? Entier, toujours ; une
/// part en mémoire vive, si celle qui est libre suffit à ce que la carte ne garde pas de la création.
fn reste(chat: &ChatOuvert, besoin: Besoin, moment: &Moment<'_>, plan: &Plan, carte: &str) -> bool {
    match chat.ailleurs {
        Ailleurs::Rien => true,
        Ailleurs::Partage => false,
        Ailleurs::Reserve => {
            let libre = plan.cartes.iter().find(|c| c.id == carte).map_or(0.0, moment.libre);
            let (totale, vive) = moment.vive;
            besoin.octets - garde(besoin, libre) + VIVE_AUX_AUTRES.max(totale / 10.0) <= vive
        }
    }
}

#[cfg(test)]
mod essais;
