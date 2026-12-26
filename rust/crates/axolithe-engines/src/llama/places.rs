//! Combien de réponses le modèle de chat peut écrire ensemble : ses « places » (`--parallel`). Elles se partagent une
//! réserve commune (`--kv-unified`) : chaque réponse peut aller jusqu'au contexte choisi, et chaque place de plus ajoute sa
//! part à cette réserve, sauf à un grand contexte, qu'aucune conversation n'emplit d'ordinaire.
//!
//! Une place de plus ne prend que ce qui reste sur les cartes, une fois tout le reste posé. Le modèle est placé de nouveau
//! avec elle : au premier signe que quelque chose lui céderait (une couche, un expert, le projecteur, la façon de garder la
//! conversation, une carte), une de moins est essayée. La dictée et la voix, qui viendront à côté de lui, gardent aussi la
//! leur (`invites.rs`). À une seule, il est lancé comme toujours.
//!
//! Mesuré le 24/12 avec Qwen 4 35B (llama.cpp b13689, 262 144 jetons, deux cartes) : trois places prennent 1,1 Go de plus,
//! trois agents finissent en 20 s au lieu de 26 ; seule, une réponse s'écrit à la même vitesse qu'à une place.

use std::collections::BTreeMap;
use std::sync::LazyLock;

use axolithe_models::placement::Placement;
use regex::Regex;
use serde_json::json;

use super::invites::Logis;
use super::sonde::Aide;

/// Dix agents et la conversation : le but fixé pour Axolithe, pas une limite du moteur. En dessous, c'est la place libre sur les
/// cartes qui décide. L'ensemble va encore plus vite à ce nombre (26/12) : onze réponses de Qwen 4 à 331 jetons par seconde, quatre
/// à 218 ; dix de Glimmer à 433, quatre à 322 ; seule, une réponse garde sa vitesse. Au-delà, personne n'a mesuré.
pub const AU_PLUS: u16 = 11;

/// Un contexte à partir duquel la conversation laisse aux autres bien assez de place : rien ne s'y ajoute.
const GRAND: u32 = 196_608;
/// La part que chaque place de plus ajoute à un plus petit : un huitième, au moins tant de jetons. Une réponse qui en demande
/// plus se sert de ce que les autres laissent ; ce qui ne tient plus est rangé en mémoire vive (reserve).
const PART_MIN: u32 = 8_192;

/// Le contexte donné au moteur pour `places` réponses, dont chacune peut prendre `contexte` jetons.
pub fn total(contexte: u32, places: u16) -> u32 {
    if contexte >= GRAND {
        return contexte;
    }
    contexte + u32::from(places - 1) * (contexte / 8).max(PART_MIN)
}

/// Ce moteur garde-t-il son contexte entier à chaque réponse, et sait-il en mettre une en pause quand la réserve est
/// pleine ? Sans cela, elles échouent toutes ensemble (mesuré avec b13465).
pub fn sait(aide: &Aide) -> bool {
    ["--kv-unified-per-slot", "--kv-unified-preempt"]
        .into_iter()
        .all(|option| aide.connait(option))
}

/// Ce que ce réglage a montré avec plusieurs places, dans les constats ; `constat` : sa clé à une seule.
pub fn cle(constat: &str) -> String {
    json!(["places", constat]).to_string()
}

/// Le plus de places que les cartes tiennent, et le placement qui va avec. `une` : le modèle à une place ; `placer` : le
/// même, avec tant de places ; `logis` : qui d'autre viendra sur ces cartes.
pub fn choisir(une: Placement, logis: &Logis, placer: impl Fn(u16) -> Placement) -> (u16, Placement) {
    // Une part au processeur, ou une carte que personne n'a mesurée : rien ne reste.
    if !une.entier {
        return (1, une);
    }
    (2..=AU_PLUS)
        .rev()
        .map(|places| (places, placer(places)))
        .find(|(_, autre)| garde_tout(&une, autre) && logis.garde(&une.prises, &autre.prises))
        .unwrap_or((1, une))
}

/// Rien n'a-t-il bougé ? Seul le partage des couches entre les cartes le peut : chacune tient sa part de la réserve.
fn garde_tout(une: &Placement, autre: &Placement) -> bool {
    let sans_partage = |placement: &Placement| {
        let mut args = placement.args.clone();
        if let Some(rang) = args.iter().position(|arg| arg == "--tensor-split") {
            args.drain(rang..args.len().min(rang + 2));
        }
        args
    };
    autre.entier && autre.cartes == une.cartes && sans_partage(autre) == sans_partage(une)
}

/// Une réponse commence, dit cette ligne du journal.
pub fn commence(ligne: &str) -> bool {
    ligne.contains("launch_slot_:")
}

/// Les réponses en cours, d'après le journal du moteur. Deux réponses ensemble vont chacune moins vite : seule celle qui l'a
/// été du début à la fin dit la vitesse du modèle.
#[derive(Debug, Default)]
pub struct EnCours {
    plusieurs: bool,
    /// La place de chacune, et si elle est seule depuis son début.
    seules: BTreeMap<u32, bool>,
}

impl EnCours {
    pub fn new(places: u16) -> Self {
        EnCours {
            plusieurs: places > 1,
            seules: BTreeMap::new(),
        }
    }

    /// Suit cette ligne ; vrai : ce qu'elle mesure vient d'une réponse écrite seule. À une place, toujours.
    pub fn seule(&mut self, ligne: &str) -> bool {
        static LIGNE: LazyLock<Option<Regex>> =
            LazyLock::new(|| Regex::new(r"slot\s+(launch_slot_|print_timing|release): id\s+(\d+) \|").ok());
        if !self.plusieurs {
            return true;
        }
        let Some((_, [quoi, place])) = LIGNE
            .as_ref()
            .and_then(|motif| motif.captures(ligne))
            .map(|lu| lu.extract())
        else {
            return false;
        };
        let Ok(place) = place.parse() else { return false };
        match quoi {
            "launch_slot_" => {
                self.seules.remove(&place);
                let seule = self.seules.is_empty();
                self.seules.values_mut().for_each(|autre| *autre = false);
                self.seules.insert(place, seule);
                seule
            }
            "release" => self.seules.remove(&place).unwrap_or(false),
            _ => self.seules.get(&place).copied().unwrap_or(false),
        }
    }
}

#[cfg(test)]
mod essais;
