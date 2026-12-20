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
    let fait = niveau_trois(&messages, 10, &tel_quel);
    let rangs: Vec<usize> = fait.marques.iter().map(|(rang, _)| *rang).collect();
    assert_eq!(rangs, vec![1]);
    assert!(fait.marques[0].1.sans_reflexion);
    assert!(fait.gagne > 1_000);
    // Tout ce qu'il faut : jamais celle de la tâche en cours.
    let tout = niveau_trois(&messages, u64::MAX, &tel_quel);
    let rangs: Vec<usize> = tout.marques.iter().map(|(rang, _)| *rang).collect();
    assert_eq!(rangs, vec![1, 3]);
}

#[test]
fn une_reflexion_deja_allegee_ou_absente_et_un_message_de_l_utilisateur_restent() {
    let mut messages = conversation();
    messages[1]["allege"] = json!({"reflexion": false});
    messages[3]["reasoning_content"] = json!("  ");
    assert!(niveau_trois(&messages, u64::MAX, &tel_quel).marques.is_empty());
    // Sans message de l'utilisateur, rien n'est d'avant.
    assert!(niveau_trois(&[pense("", "x")], u64::MAX, &tel_quel).marques.is_empty());
}
