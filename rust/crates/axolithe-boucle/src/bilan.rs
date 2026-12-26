//! Le bilan d'un tour qui finit (`axolithe_store::bilan` dit ce qu'il est) : ce qu'il a duré, sans le temps passé à
//! attendre l'utilisateur, et les vitesses moyennes du modèle (`crate::vitesses`).

use std::time::Duration;

use serde_json::Value;

use axolithe_agent::valeur::role_est;
use axolithe_store::bilan::{Bilan, CHAMP};
use axolithe_store::etapes::{Etape, Genre};

/// Le bilan d'un tour qui finit : `ecoule`, le temps depuis son message (rien pour un tour repris après un arrêt du
/// serveur, dont le début n'est plus connu), moins ce que ses étapes ont passé à attendre l'utilisateur.
pub fn du_tour<'a>(ecoule: Option<Duration>, etapes: impl IntoIterator<Item = &'a Value>) -> Bilan {
    let attendu: u64 = etapes
        .into_iter()
        .filter_map(Etape::lire)
        .filter(|etape| etape.genre == Genre::Attend)
        .map(|etape| etape.ms)
        .sum();
    Bilan {
        ms: ecoule.map(|ecoule| {
            u64::try_from(ecoule.as_millis())
                .unwrap_or(u64::MAX)
                .saturating_sub(attendu)
        }),
        ..Bilan::default()
    }
}

/// Pose le bilan sur le dernier message d'Axolithe depuis celui de l'utilisateur ; faux, et rien n'est gardé, sans un tel
/// message (rien n'a été reçu).
pub fn poser(bilan: &Bilan, messages: &mut [Value]) -> bool {
    if bilan.vide() {
        return false;
    }
    let debut = crate::etapes::debut_du_tour(messages);
    let sien = messages[debut..]
        .iter_mut()
        .rev()
        .find(|message| role_est(message, "assistant"))
        .and_then(Value::as_object_mut);
    sien.is_some_and(|message| {
        message.insert(CHAMP.into(), bilan.json());
        true
    })
}

/// Un tour commence : la réponse d'avant, arrêtée ou reprise sous un message écrit pendant elle, ne continue plus. Ses
/// blocs ne sont pas ceux de ce tour.
pub fn clore(messages: &mut [Value]) {
    let Some(message) = messages
        .iter_mut()
        .rev()
        .find(|message| role_est(message, "assistant"))
        .filter(|message| axolithe_store::bilan::continue_apres(message))
        .and_then(Value::as_object_mut)
    else {
        return;
    };
    let bilan = message
        .get(CHAMP)
        .and_then(Bilan::lire)
        .map(|bilan| Bilan { suite: false, ..bilan });
    match bilan.filter(|bilan| !bilan.vide()) {
        Some(bilan) => message.insert(CHAMP.into(), bilan.json()),
        None => message.shift_remove(CHAMP),
    };
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn le_bilan_d_un_tour_ne_compte_pas_le_temps_passe_a_attendre_l_utilisateur() {
        let etapes = vec![
            json!({"genre": "pense", "ms": 4000, "resume": ""}),
            json!({"genre": "attend", "ms": 9000, "resume": "Krea 2"}),
            json!({"genre": "genere", "ms": 48000, "resume": "Krea 2"}),
            json!({"genre": "attend", "ms": 1000, "resume": ""}),
        ];
        let bilan = du_tour(Some(Duration::from_secs(72)), &etapes);
        assert_eq!(bilan.json(), json!({"ms": 62000}));
        // Repris après un arrêt du serveur : son début n'est plus connu, rien n'est dit.
        assert!(du_tour(None, &etapes).vide());
        // Plus de temps attendu que de temps écoulé ne donne jamais un temps négatif.
        assert_eq!(du_tour(Some(Duration::from_secs(5)), &etapes).ms, Some(0));
    }

    #[test]
    fn le_bilan_se_pose_sur_le_dernier_message_d_axolithe_du_tour() {
        let bilan = Bilan {
            ms: Some(4000),
            ..Bilan::default()
        };
        let mut messages = vec![
            json!({"role": "user", "content": "Avant."}),
            json!({"role": "assistant", "content": "Réponse d'avant."}),
            json!({"role": "user", "content": "Un phare."}),
        ];
        poser(&bilan, &mut messages);
        assert!(
            messages[1].get("bilan").is_none(),
            "pas sur le message d'un tour d'avant"
        );
        messages.push(json!({"role": "assistant", "content": "", "tool_calls": []}));
        messages.push(json!({"role": "tool", "tool_call_id": "a", "content": "{}"}));
        messages.push(json!({"role": "assistant", "content": "Voilà."}));
        poser(&bilan, &mut messages);
        assert!(messages[3].get("bilan").is_none());
        assert_eq!(messages[5]["bilan"], json!({"ms": 4000}));
        // Un bilan qui ne dit rien n'est pas posé.
        let mut autres = vec![json!({"role": "assistant", "content": "Seul."})];
        poser(&Bilan::default(), &mut autres);
        assert!(autres[0].get("bilan").is_none());
    }
}
