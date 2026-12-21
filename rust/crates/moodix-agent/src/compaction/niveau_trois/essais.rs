use super::*;
use serde_json::json;

fn tel_quel(n: u64) -> u64 {
    n
}

fn pense(texte: &str, reflexion: &str) -> Value {
    json!({"role": "assistant", "content": texte, "reasoning_content": reflexion})
}

fn conversation() -> Vec<Value> {
    let longue = "Je réfléchis longuement. ".repeat(200);
    vec![
        json!({"role": "user", "content": "Un phare."}),
        pense("Voici un phare.", &longue),
        json!({"role": "user", "content": "Plus sombre."}),
        pense("Plus sombre.", &longue),
        json!({"role": "user", "content": "Et la nuit ?"}),
        // La tâche en cours : sa réflexion reste.
        pense("", &longue),
    ]
}

#[test]
fn les_reflexions_d_avant_le_dernier_message_partent_de_la_plus_ancienne() {
    let messages = conversation();
    // Un peu : la plus ancienne seulement.
    let fait = niveau_trois(&messages, 5, 10, &tel_quel);
    let rangs: Vec<usize> = fait.marques.iter().map(|(rang, _)| *rang).collect();
    assert_eq!(rangs, vec![1]);
    assert!(fait.marques[0].1.sans_reflexion);
    assert!(fait.gagne > 1_000);
    // Tout ce qu'il faut : jamais celle de la tâche en cours.
    let tout = niveau_trois(&messages, 5, u64::MAX, &tel_quel);
    let rangs: Vec<usize> = tout.marques.iter().map(|(rang, _)| *rang).collect();
    assert_eq!(rangs, vec![1, 3]);
}

#[test]
fn une_reflexion_deja_allegee_ou_absente_et_un_message_de_l_utilisateur_restent() {
    let mut messages = conversation();
    messages[1]["allege"] = json!({"reflexion": false});
    messages[3]["reasoning_content"] = json!("  ");
    assert!(niveau_trois(&messages, 5, u64::MAX, &tel_quel).marques.is_empty());
    // Sans message de l'utilisateur, rien n'est d'avant.
    assert!(
        niveau_trois(&[pense("", "x")], 0, u64::MAX, &tel_quel)
            .marques
            .is_empty()
    );
}

#[test]
fn dans_une_seule_longue_tache_les_reflexions_du_tour_partent_aussi_sauf_celles_du_passage_en_cours() {
    let longue = "Je réfléchis longuement. ".repeat(200);
    let appel = |id: &str| {
        json!({"role": "assistant", "content": "", "reasoning_content": longue, "tool_calls": [
            {"id": id, "type": "function", "function": {"name": "read", "arguments": "{}"}}
        ]})
    };
    let rend = |id: &str| json!({"role": "tool", "tool_call_id": id, "content": "ok"});
    let mut messages = conversation();
    messages.truncate(5);
    messages.extend([appel("a"), rend("a"), appel("b"), rend("b"), appel("c"), rend("c")]);
    let protege = crate::compaction::groupes::passage_en_cours(&messages);
    assert_eq!(protege, 9);
    let tout = niveau_trois(&messages, protege, u64::MAX, &tel_quel);
    let rangs: Vec<usize> = tout.marques.iter().map(|(rang, _)| *rang).collect();
    // D'abord celles d'avant le dernier message de l'utilisateur, puis celles du tour, jamais celle du passage en
    // cours ; le texte visible n'est jamais touché.
    assert_eq!(rangs, vec![1, 3, 5, 7]);
    assert!(tout.marques.iter().all(|(_, marque)| marque.texte.is_none()));
    // Un peu : la plus ancienne seulement.
    let peu = niveau_trois(&messages, protege, 10, &tel_quel);
    assert_eq!(peu.marques[0].0, 1);
    assert_eq!(peu.marques.len(), 1);
}
