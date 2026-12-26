//! Le plan de travail du modèle pendant un tour (`axolithe_store::taches` dit ce qu'il est) : la dernière liste que
//! l'outil de plan a acceptée, tenue dans la ligne du tour (`Donnees.taches`) pour la page qui le suit ou revient,
//! et posée sur le dernier message d'Axolithe du tour à chaque écriture de la conversation. Rien ici ne regarde la
//! capacité qui a offert l'outil.

use serde_json::Value;

use axolithe_agent::valeur::role_est;
use axolithe_outils::plan;
use axolithe_store::taches::{CHAMP, Etat, Tache};

/// Le plan d'un appel accepté, tel qu'il se garde.
pub fn du_plan(taches: &[plan::Tache]) -> Vec<Value> {
    taches
        .iter()
        .map(|tache| {
            Tache {
                texte: tache.texte.clone(),
                etat: match tache.etat {
                    plan::Etat::AFaire => Etat::AFaire,
                    plan::Etat::EnCours => Etat::EnCours,
                    plan::Etat::Faite => Etat::Faite,
                },
            }
            .json()
        })
        .collect()
}

/// Pose le plan sur le dernier message d'Axolithe du tour, et le retire des autres messages du tour : un tour n'a
/// qu'un plan. Vide (aucun plan, ou une liste vidée par le modèle), il n'est sur aucun. Les tours d'avant gardent
/// le leur.
pub fn poser(taches: &[Value], messages: &mut [Value]) {
    let debut = crate::etapes::debut_du_tour(messages);
    let dernier = messages[debut..]
        .iter()
        .rposition(|message| role_est(message, "assistant"))
        .map(|rang| debut + rang);
    for (rang, message) in messages.iter_mut().enumerate().skip(debut) {
        let Some(objet) = message.as_object_mut() else {
            continue;
        };
        if Some(rang) == dernier && !taches.is_empty() {
            objet.insert(CHAMP.into(), Value::Array(taches.to_vec()));
        } else {
            objet.remove(CHAMP);
        }
    }
}

/// Le plan que la conversation porte encore : le dernier gardé, sauf si le modèle l'a vidé depuis. Un plan vide n'est
/// gardé sur aucun message : seul son appel le dit.
pub fn dernier(messages: &[Value]) -> Vec<Tache> {
    for message in messages.iter().rev() {
        if let Some(taches) = message.get(CHAMP) {
            return axolithe_store::taches::lire(taches);
        }
        if vide_le_plan(message) {
            break;
        }
    }
    Vec::new()
}

fn vide_le_plan(message: &Value) -> bool {
    let appels = message["tool_calls"].as_array().into_iter().flatten();
    appels
        .filter(|appel| appel["function"]["name"] == plan::NOM)
        .any(|appel| {
            let ecrit = appel["function"]["arguments"].as_str().unwrap_or_default();
            let saisis = serde_json::from_str::<Value>(ecrit);
            saisis.is_ok_and(|saisis| plan::lire(&saisis).is_ok_and(|taches| taches.is_empty()))
        })
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn le_plan_va_sur_le_dernier_message_d_axolithe_du_tour_seulement() {
        let mut messages = vec![
            json!({"role": "user", "content": "Avant."}),
            json!({"role": "assistant", "content": "Réponse d'avant.", "taches": [{"texte": "Vieux", "etat": "faite"}]}),
            json!({"role": "user", "content": "Un phare puis sa vidéo."}),
        ];
        let premier = du_plan(&[
            plan::Tache {
                texte: "Créer l'image".into(),
                etat: plan::Etat::EnCours,
            },
            plan::Tache {
                texte: "L'animer".into(),
                etat: plan::Etat::AFaire,
            },
        ]);
        assert_eq!(
            Value::Array(premier.clone()),
            json!([{"texte": "Créer l'image", "etat": "en-cours"}, {"texte": "L'animer", "etat": "a-faire"}])
        );
        // Rien d'Axolithe encore dans ce tour : le tour d'avant garde son plan, rien d'autre ne bouge.
        poser(&premier, &mut messages);
        assert_eq!(messages[1]["taches"][0]["texte"], "Vieux");
        assert!(messages[2].get("taches").is_none());
        // Son appel, puis sa réponse : le plan suit le dernier message d'Axolithe.
        messages.push(json!({"role": "assistant", "content": "", "tool_calls": []}));
        messages.push(json!({"role": "tool", "tool_call_id": "a", "content": "Todos updated"}));
        poser(&premier, &mut messages);
        assert_eq!(messages[3]["taches"], Value::Array(premier.clone()));
        messages.push(json!({"role": "assistant", "content": "Voilà."}));
        poser(&premier, &mut messages);
        assert!(messages[3].get("taches").is_none() && messages[4].get("taches").is_none());
        assert_eq!(messages[5]["taches"], Value::Array(premier));
        // Une liste vidée : plus de plan dans ce tour ; celui d'avant reste.
        poser(&[], &mut messages);
        assert!(messages[5].get("taches").is_none());
        assert_eq!(messages[1]["taches"][0]["etat"], "faite");
    }
}
