use serde_json::json;

use super::*;

#[test]
fn un_appel_se_lit_avec_son_genre_et_sa_reprise() {
    let lu =
        lire(&json!({"description": " Tests des exports ", "prompt": "Lance les tests.", "subagent_type": "general"}))
            .unwrap();
    assert_eq!(
        lu,
        Demande {
            description: "Tests des exports".into(),
            prompt: "Lance les tests.".into(),
            genre: Genre::General,
            task_id: None,
        }
    );
    let repris =
        lire(&json!({"description": "Suite", "prompt": "Continue.", "subagent_type": "explore", "task_id": "abc"}))
            .unwrap();
    assert_eq!(repris.genre, Genre::Explore);
    assert_eq!(repris.task_id.as_deref(), Some("abc"));
}

#[test]
fn un_appel_mal_forme_rend_l_erreur_exacte() {
    assert_eq!(
        lire(&json!({"description": "", "prompt": "x", "subagent_type": "general"}))
            .unwrap_err()
            .0,
        "description must be a short non-empty text (3-5 words)"
    );
    assert_eq!(
        lire(&json!({"description": "x", "prompt": " ", "subagent_type": "general"}))
            .unwrap_err()
            .0,
        "prompt must be a non-empty text: the task for the agent to perform"
    );
    assert_eq!(
        lire(&json!({"description": "x", "prompt": "y", "subagent_type": "build"}))
            .unwrap_err()
            .0,
        "Unknown agent type: build is not a valid agent type. Available: explore, general."
    );
}

#[test]
fn le_resultat_a_la_forme_d_opencode() {
    assert_eq!(
        rendu("c1", &Fin::Fini("Tout passe.".into()), &[]),
        "<task id=\"c1\" state=\"completed\">\n<task_result>\nTout passe.\n</task_result>\n</task>"
    );
    assert_eq!(
        rendu("c1", &Fin::Echec("Le modèle n'est pas prêt.".into()), &[]),
        "<task id=\"c1\" state=\"error\">\n<task_error>\nLe modèle n'est pas prêt.\n</task_error>\n</task>"
    );
    assert!(rendu("c1", &Fin::Arrete, &[]).contains("The user stopped this subagent."));
    // Les messages écrits en route viennent d'abord, dans l'ordre.
    assert_eq!(
        rendu("c1", &Fin::Fini("Fini.".into()), &["Un.".into(), "Deux.".into()]),
        "<task id=\"c1\" state=\"completed\">\n<task_messages>\nUn.\n\nDeux.\n</task_messages>\n<task_result>\nFini.\n</task_result>\n</task>"
    );
}

#[test]
fn l_outil_porte_le_texte_d_opencode_sans_l_arriere_plan_et_ses_deux_genres() {
    let outil = SousAgent::new();
    let spec = outil.spec();
    assert_eq!(spec.nom, "task");
    assert!(
        spec.description
            .starts_with("Launch a new agent to handle complex, multistep tasks autonomously.")
    );
    assert!(!spec.description.contains("background"));
    // Les textes partent au modèle sans retour chariot, quelle que soit la machine qui compile (.gitattributes).
    assert!(!spec.description.contains('\r') && !CONSIGNES_EXPLORE.contains('\r'));
    assert_eq!(
        spec.parametres["properties"]["subagent_type"]["enum"],
        json!(["explore", "general"])
    );
    assert!(spec.parametres["properties"].get("model").is_none());
    assert!(spec.parametres["properties"].get("command").is_none());
    // Aucun genre ne lance de sous-agent ; explore ne fait que lire.
    for genre in [Genre::Explore, Genre::General] {
        assert!(!genre.outils().contains(&NOM));
    }
    assert!(
        !Genre::Explore
            .outils()
            .iter()
            .any(|o| ["edit", "write", "todowrite"].contains(o))
    );
}

#[tokio::test]
async fn sans_lanceur_un_sous_agent_ne_lance_rien() {
    let outil = SousAgent::new();
    let annulation = moodix_core::Annulation::new();
    let contexte = Contexte {
        accord: &crate::accord::Refus,
        annulation: &annulation,
        lanceur: None,
        messager: None,
    };
    let rendu = outil
        .executer(
            &json!({"description": "x", "prompt": "y", "subagent_type": "general"}),
            &contexte,
        )
        .await;
    assert_eq!(rendu.unwrap_err().0, "Subagents cannot launch other subagents.");
}
