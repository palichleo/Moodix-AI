//! Le niveau 3 de l'allègement : les réflexions des réponses d'Axolithe, de la plus ancienne à la plus récente,
//! jusqu'à la cible, en deux temps : (a) celles d'avant le dernier message de l'utilisateur ; (b) celles du tour en
//! cours, sauf celles du passage en cours. Dans une seule longue tâche, ce sont elles qui s'accumulent le plus. Le texte
//! visible des réponses reste toujours. Le gabarit de certains modèles locaux (Qwen 4) renvoie toutes les réflexions
//! au modèle à chaque passage ; un service distant ne les reçoit jamais, d'où ce niveau pour le modèle local seulement.

use serde_json::Value;

use axolithe_store::allege::Allege;

use super::estimation;
use super::groupes::de_l_utilisateur;
use crate::valeur::role_est;

/// Ce que le niveau 3 retire.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Niveau3 {
    pub marques: Vec<(usize, Allege)>,
    /// Les jetons gagnés, corrigés.
    pub gagne: u64,
}

/// Le niveau 3 : de quoi gagner `a_gagner` jetons ; `protege` : le premier message du passage en cours ; `corrige` :
/// une estimation corrigée par le compte du modèle.
pub fn niveau_trois(messages: &[Value], protege: usize, a_gagner: u64, corrige: &dyn Fn(u64) -> u64) -> Niveau3 {
    let mut fait = Niveau3::default();
    let fin = protege.min(messages.len());
    let dernier = messages[..fin].iter().rposition(de_l_utilisateur);
    // (a) avant le dernier message de l'utilisateur, puis (b) le tour en cours jusqu'au passage en cours.
    let rangs = match dernier {
        Some(dernier) => (0..dernier).chain(dernier + 1..fin),
        None => (0..0).chain(0..fin),
    };
    for rang in rangs {
        if fait.gagne >= a_gagner {
            break;
        }
        let message = &messages[rang];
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
