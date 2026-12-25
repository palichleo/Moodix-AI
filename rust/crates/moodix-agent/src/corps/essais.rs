use serde_json::json;

use super::*;

#[test]
fn le_plafond_des_lectures_vient_de_la_demande_sinon_le_nombre_d_avant() {
    assert_eq!(plafond_des_lectures(&json!({})), LECTURES_PAR_TOUR);
    assert_eq!(plafond_des_lectures(&json!({PLAFOND_DES_LECTURES: 40})), 40);
    assert_eq!(plafond_des_lectures(&json!({PLAFOND_DES_LECTURES: 0})), 0);
}

/// Muse Glimmer refuse toute la demande quand les paramètres d'un seul appel ne sont pas un objet, et à chaque message ensuite.
#[test]
fn les_parametres_de_chaque_appel_partent_en_objet() {
    for (gardes, envoyes) in [
        (r#"{"b": 1, "a": 2}"#, r#"{"b": 1, "a": 2}"#),
        (r#""{\"path\":\"a.rs\"}""#, r#"{"path":"a.rs"}"#),
        ("null", "{}"),
        ("[1]", "{}"),
    ] {
        let appel = json!({"id": "a", "type": "function", "function": {"name": "read", "arguments": gardes}});
        let demande = json!({"messages": [
            {"role": "user", "content": "Lis."},
            {"role": "assistant", "content": "", "tool_calls": [appel]},
            {"role": "tool", "tool_call_id": "a", "content": "Error: path is required"},
        ]});
        let charge = charge(&demande, true, &json!(4096), false).expect("demande valable");
        let lus = &charge["messages"][1]["tool_calls"][0]["function"]["arguments"];
        assert_eq!(lus, envoyes, "{gardes}");
    }
}

/// Ce qu'il reste à lire est dit par le refus de la boucle, jamais par l'outil : ses mots changeraient à chaque lecture.
#[test]
fn les_outils_de_lecture_disent_les_memes_mots_quoi_qu_il_y_ait_a_lire() {
    let references = crate::references::outil_references(Formulation::Rails, true);
    assert_eq!(
        references["function"]["parameters"]["properties"]["refs"]["maxItems"],
        json!(8)
    );
    let vide = outil_sortie(&[]);
    assert_eq!(
        vide,
        outil_sortie(&[json!({"id": "a", "outputs": [{"take": 4}, {"take": 5}]})])
    );
    assert_eq!(vide["function"]["parameters"]["required"], json!(["takes"]));
}
