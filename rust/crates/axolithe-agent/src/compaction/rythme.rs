//! Le rythme de l'allègement, choisi d'après ce que fait le moteur de cette machine, mesuré à chaque passage.
//!
//! - Par lots (le défaut) : le moteur reprend son cache, le début de la demande n'est pas relu ; rien ne bouge tant
//!   que la demande tient sous le seuil, puisque toucher au début ferait tout relire.
//! - Continu : deux passages de suite où le moteur a presque tout relu alors qu'Axolithe n'avait fait qu'ajouter à la
//!   fin (certains modèles hybrides, certaines versions de llama.cpp) ; retoucher le début ne coûte alors rien de
//!   plus, et le niveau 1 (ce qui ne perd rien) est appliqué à chaque passage : un contexte plus court accélère
//!   chaque tour. Les autres niveaux ne changent pas.
//!
//! Seuls comptent les passages où le début est inchangé. Sans mesure (un service qui ne dit rien), par lots. Le
//! rythme revient par lots dès que le cache est repris.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use serde_json::Value;

/// Une part reprise du cache sous ce rapport de l'entrée (un dixième) : le moteur a presque tout relu.
const RELU: u64 = 10;
/// Les passages de suite où tout est relu avant de passer au rythme continu.
const DE_SUITE: u32 = 2;

/// Le rythme d'une conversation pour un modèle.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Rythme {
    relus_de_suite: u32,
    continu: bool,
}

impl Rythme {
    /// Un passage fait : `ajout_seul`, Axolithe n'a fait qu'ajouter à la fin de la demande d'avant ; `entree` et
    /// `repris`, ce que le moteur dit de sa lecture.
    pub fn passage(&mut self, ajout_seul: bool, entree: Option<u64>, repris: Option<u64>) {
        let (Some(entree), Some(repris)) = (entree, repris) else {
            return;
        };
        if !ajout_seul || entree == 0 {
            return;
        }
        if repris * RELU < entree {
            self.relus_de_suite += 1;
            self.continu |= self.relus_de_suite >= DE_SUITE;
        } else {
            self.relus_de_suite = 0;
            self.continu = false;
        }
    }

    /// Le niveau 1 est-il appliqué à chaque passage ?
    pub fn continu(&self) -> bool {
        self.continu
    }
}

/// L'empreinte de chaque partie d'une demande, dans l'ordre : ses définitions d'outils, puis chaque message.
pub fn empreintes(charge: &Value) -> Vec<u64> {
    let empreinte = |valeur: &Value| {
        let mut hacheur = DefaultHasher::new();
        valeur.to_string().hash(&mut hacheur);
        hacheur.finish()
    };
    let mut toutes = vec![empreinte(charge.get("tools").unwrap_or(&Value::Null))];
    toutes.extend(
        charge
            .get("messages")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(empreinte),
    );
    toutes
}

/// La demande `apres` ne fait-elle qu'ajouter à la fin de `avant` (le début inchangé) ?
pub fn ajout_seul(avant: &[u64], apres: &[u64]) -> bool {
    !avant.is_empty() && apres.len() >= avant.len() && apres[..avant.len()] == *avant
}

#[cfg(test)]
mod essais;
