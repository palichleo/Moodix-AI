//! Le niveau 3 de l'allègement : les réflexions des anciennes réponses de Moodix, celles d'avant le dernier message
//! de l'utilisateur, de la plus ancienne à la plus récente, jusqu'à la cible. Celles de la tâche en cours restent :
//! le modèle en a besoin pour la suivre. Le gabarit de certains modèles locaux (Qwen 4) les renvoie toutes au modèle
//! à chaque passage ; un service distant ne les reçoit jamais, d'où ce niveau pour le modèle local seulement.

use serde_json::Value;

use moodix_store::allege::Allege;

use super::estimation;
use crate::valeur::{ecrit_par_l_utilisateur, role_est};

/// Ce que le niveau 3 retire.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Niveau3 {
    pub marques: Vec<(usize, Allege)>,
    /// Les jetons gagnés, corrigés.
    pub gagne: u64,
}

/// Le niveau 3 : de quoi gagner `a_gagner` jetons ; `corrige` : une estimation corrigée par le compte du modèle.
pub fn niveau_trois(messages: &[Value], a_gagner: u64, corrige: &dyn Fn(u64) -> u64) -> Niveau3 {
    let mut fait = Niveau3::default();
    let Some(dernier) = messages.iter().rposition(ecrit_par_l_utilisateur) else {
        return fait;
    };
    for (rang, message) in messages[..dernier].iter().enumerate() {
        if fait.gagne >= a_gagner {
            break;
        }
        let pense = message
            .get("reasoning_content")
            .and_then(Value::as_str)
            .is_some_and(|texte| !texte.trim().is_empty());
        let marque = Allege::de(message);
        if !role_est(message, "assistant") || !pense || marque.sans_reflexion {
            continue;
        }
        let mut sans = message.clone();
        if let Some(objet) = sans.as_object_mut() {
            objet.shift_remove("reasoning_content");
        }
        let gain = corrige(estimation::message(message)).saturating_sub(corrige(estimation::message(&sans)));
        fait.gagne += gain;
        fait.marques.push((
            rang,
            Allege {
                sans_reflexion: true,
                ..marque
            },
        ));
    }
    fait
}

#[cfg(test)]
mod essais;
