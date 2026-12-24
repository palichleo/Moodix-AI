use serde_json::json;

use super::*;
use crate::creation::echouee;

#[test]
fn un_resultat_reste_sans_reponse_se_reconnait_a_son_texte() {
    for nom in ["ask_user", "write"] {
        assert!(reste_sans_reponse(&sans_suite(nom).to_string()), "{nom}");
    }
    for autre in [
        "",
        "unanswered",
        r#"{"unanswered":false}"#,
        r#"{"unanswered":1}"#,
        r#"{"unanswered":"true"}"#,
        r#"{"unanswered": true}"#,
    ] {
        assert!(!reste_sans_reponse(autre), "{autre}");
    }
}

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

#[test]
fn une_action_coupee_a_un_resultat_inconnu_et_une_creation_ou_une_lecture_n_a_rien_produit() {
    let ferme = |nom: &str| -> Value {
        let appel = json!({"id": "c1", "type": "function", "function": {"name": nom, "arguments": "{}"}});
        let fermes = appels_fermes(&[json!({"role": "assistant", "content": "", "tool_calls": [appel]})]);
        assert_eq!(fermes[1]["tool_call_id"], "c1");
        serde_json::from_str(fermes[1]["content"].as_str().unwrap()).unwrap()
    };
    for nom in ["shell", "bash", "write", "edit"] {
        let resultat = ferme(nom);
        assert_eq!(
            (&resultat["status"], &resultat["unanswered"]),
            (&json!("unknown"), &json!(true)),
            "{nom}"
        );
        let message = resultat["message"].as_str().unwrap();
        assert!(
            message.contains("Its result is unknown") && message.contains("First check the current state"),
            "{message}"
        );
    }
    for nom in ["create_image", "read", "task"] {
        let resultat = ferme(nom);
        assert_eq!(
            (&resultat["status"], &resultat["unanswered"]),
            (&json!("cancelled"), &json!(true)),
            "{nom}"
        );
        assert_eq!(resultat["message"], json!(consignes().sans_reponse), "{nom}");
    }
}
