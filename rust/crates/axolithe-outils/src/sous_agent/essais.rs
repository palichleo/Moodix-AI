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

/// Chaque outil nommé dans un texte (« the grep tool », « Use grep for… ») existe chez Axolithe, avec ce nom exact.
#[test]
fn les_textes_ne_nomment_que_des_outils_qui_existent() {
    let dossier = tempfile::tempdir().expect("dossier");
    let toile = || crate::web::Toile::pour_essais(&[], &[]).expect("toile");
    let boite = crate::avec_les_sous_agents(crate::outils_d_agent(crate::Options {
        workspace: crate::Workspace::dossier(dossier.path()).expect("workspace"),
        creation: true,
        limites: crate::Limites {
            octets: 8 * 1024,
            dossier: None,
        },
        images: None,
        interprete: Some(crate::commande::Interprete::new(std::path::Path::new("bash"))),
        web: Some(toile().into()),
        recherche: Some(crate::web::Exa::pour_essais(toile(), "https://exa.test/mcp")),
    }));
    let noms: Vec<String> = boite
        .outils()
        .iter()
        .map(|o| o.spec().nom.clone())
        .chain([MESSAGE.to_string()])
        .collect();
    let mut textes: Vec<String> = boite
        .outils()
        .iter()
        .map(|o| o.spec().pour_le_modele().to_string())
        .collect();
    textes.push(Message::new().spec().pour_le_modele().to_string());
    textes.push(CONSIGNES_EXPLORE.to_string());
    textes.push(boite.consignes().to_string());
    textes.push(boite.consignes_d_un_sous_agent().to_string());
    let nommes = [
        regex::Regex::new(r"\b[Tt]he (\w+) tool\b").expect("motif"),
        regex::Regex::new(r"\b[Uu]se (\w+) (?:for|when|to)\b").expect("motif"),
    ];
    let mut lus = 0;
    for texte in &textes {
        for motif in &nommes {
            for trouve in motif.captures_iter(texte) {
                let nom = trouve[1].to_string();
                // « Use it to… », « Use this when… » : pas un nom d'outil.
                if ["it", "this"].contains(&nom.as_str()) {
                    continue;
                }
                assert!(noms.contains(&nom), "« {nom} » n'existe pas : {}", &trouve[0]);
                lus += 1;
            }
        }
        for ailleurs in ["Bash", "TodoWrite", "more targeted tool", "codebases"] {
            assert!(!texte.contains(ailleurs), "« {ailleurs} » dans {texte}");
        }
    }
    assert!(lus > 8, "les textes ne sont plus lus ({lus})");
}

#[test]
fn un_sous_agent_laisse_en_fond_le_dit_dans_la_forme_d_un_resultat() {
    let dit = en_fond("abc");
    assert_eq!(
        dit,
        "<task id=\"abc\" state=\"running\">\nThe user wrote to you while this agent works. Answer them now. The agent keeps working; its report will come to you in a later message. Do not start this task again and do not guess its result.\n</task>"
    );
    assert!(est_en_fond(&dit));
    // Un rapport qui en cite un, ou un autre résultat, n'en est pas un.
    for autre in [
        rendu("abc", &Fin::Fini(dit.clone()), &[]),
        format!("Lu : {dit}"),
        String::new(),
    ] {
        assert!(!est_en_fond(&autre), "{autre}");
    }
}

#[tokio::test]
async fn sans_lanceur_un_sous_agent_ne_lance_rien() {
    let outil = SousAgent::new();
    let annulation = axolithe_core::Annulation::new();
    let contexte = Contexte {
        accord: &crate::accord::Refus,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let rendu = outil
        .executer(
            &json!({"description": "x", "prompt": "y", "subagent_type": "general"}),
            &contexte,
        )
        .await;
    assert_eq!(rendu.unwrap_err().0, "Subagents cannot launch other subagents.");
}
