use serde_json::json;

use super::*;
use crate::creation::echouee;

/// Une création ratée, puis un nouveau message de l'utilisateur : ce que le modèle relit du résultat.
fn relu(agent: bool) -> String {
    let messages = vec![
        json!({"role": "user", "content": "Fais un phare."}),
        json!({"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "create_image", "arguments": "{}"}}]}),
        json!({"role": "tool", "tool_call_id": "c1", "content": echouee("Plus de mémoire.", agent)}),
        json!({"role": "assistant", "content": "La création a raté."}),
        json!({"role": "user", "content": "Recommence."}),
    ];
    notes_passees(&messages)[2]["content"].as_str().unwrap().to_string()
}

#[test]
fn la_note_d_un_echec_dit_quels_outils_restent_selon_l_agent() {
    let eteint = echouee("Plus de mémoire.", false);
    let allume = echouee("Plus de mémoire.", true);
    assert!(eteint.contains(&dans_json(&consignes().echec)), "{eteint}");
    assert!(allume.contains(&dans_json(&consignes().echec_agent)), "{allume}");
    assert!(!allume.contains("Aucun outil"), "{allume}");
}

#[test]
fn apres_un_nouveau_message_les_deux_notes_d_echec_deviennent_passees() {
    for agent in [false, true] {
        let relu = relu(agent);
        assert!(relu.contains(&dans_json(&consignes().echec_passe)), "{relu}");
        assert!(!relu.contains(&dans_json(&consignes().echec)), "{relu}");
        assert!(!relu.contains(&dans_json(&consignes().echec_agent)), "{relu}");
    }
}
