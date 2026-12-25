use super::*;
use serde_json::json;

use crate::compaction::estimation;

fn tel_quel(n: u64) -> u64 {
    n
}

fn appelle(id: &str) -> Value {
    json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": id, "type": "function", "function": {"name": "read", "arguments": "{}"}}
    ]})
}

fn rend(id: &str) -> Value {
    json!({"role": "tool", "tool_call_id": id, "content": "x".repeat(3_000)})
}

fn tache() -> Vec<Value> {
    vec![
        json!({"role": "user", "content": "Lis tout."}),
        appelle("a"),
        rend("a"),
        appelle("b"),
        rend("b"),
        json!({"role": "assistant", "content": "Lu."}),
        json!({"role": "user", "content": "Et ensuite ?"}),
        appelle("c"),
        rend("c"),
    ]
}

#[test]
fn la_coupe_tombe_sur_une_borne_sure_le_plus_tot_possible() {
    let messages = tache();
    // De la place pour presque tout : on coupe au plus tôt, après le premier message, sur un appel.
    assert_eq!(coupe(&messages, 1_000_000, &tel_quel), Some(1));
    // De la place pour deux résultats : la coupe tombe sur un appel, jamais sur un résultat.
    let place = tel_quel(estimation::messages(&messages[3..]));
    assert_eq!(coupe(&messages, place, &tel_quel), Some(3));
    // Pas de place du tout : le passage en cours seul (le dernier appel), jamais plus loin.
    assert_eq!(coupe(&messages, 0, &tel_quel), Some(7));
}

#[test]
fn les_images_gardees_sont_les_plus_recentes_et_celles_du_message_qui_attend() {
    let jointes = |combien: usize| json!({"role": "user", "content": vec![json!({"type": "image_url", "file": "a.png"}); combien]});
    let tete = [jointes(5), json!({"role": "assistant", "content": "Vu."}), jointes(2)];
    // Toutes tiennent : rien n'est retiré.
    assert_eq!(images_gardees(&tete, 7_000, 1_000, true), None);
    assert_eq!(images_gardees(&tete, 3_500, 1_000, true), Some(3));
    assert_eq!(images_gardees(&tete, 0, 1_000, true), Some(2));
    assert_eq!(images_gardees(&tete, 0, 1_000, false), Some(0));
    assert_eq!(images_gardees(&tete[1..2], 0, 1_000, true), None);
}

#[test]
fn rien_de_nouveau_a_resumer_ne_coupe_pas() {
    let mut messages = tache();
    // Déjà résumé jusqu'au passage en cours : rien de plus.
    messages[7]["allege"] = json!({"resume": "<conversation-summary>…</conversation-summary>"});
    assert_eq!(dernier_resume(&messages), Some(7));
    assert_eq!(coupe(&messages, 0, &tel_quel), None);
    // Un seul message : rien avant lui.
    assert_eq!(
        coupe(&[json!({"role": "user", "content": "Bonjour."})], 0, &tel_quel),
        None
    );
}
