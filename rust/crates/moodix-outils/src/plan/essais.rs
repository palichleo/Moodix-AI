use std::sync::Arc;

use moodix_core::Annulation;
use serde_json::json;

use super::*;
use crate::accord::Refus;
use crate::appel::{Boite, Sortie};
use crate::workspace::Workspace;

/// Une boîte avec le plan seul, sans Workspace : il n'en a pas besoin.
fn boite() -> (tempfile::TempDir, Boite) {
    let temp = tempfile::tempdir().expect("dossier");
    let workspace = Arc::new(Workspace::aucun(temp.path()).expect("workspace"));
    (temp, Boite::new(workspace, vec![Box::new(Plan::new())]))
}

/// Un appel du plan ; `Refus` : il ne demande jamais d'accord, un refus ne change donc rien.
async fn appeler(boite: &Boite, nom: &str, arguments: &str) -> Sortie {
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord: &Refus,
        annulation: &annulation,
        lanceur: None,
        messager: None,
    };
    boite.appeler(nom, arguments, &contexte).await.expect("pas arrêté")
}

fn texte_de(sortie: &Sortie) -> &str {
    match &sortie.rendu {
        Rendu::Texte(texte) | Rendu::Commande { texte, .. } | Rendu::Image { texte, .. } => texte,
    }
}

fn tache(texte: &str, etat: Etat) -> Tache {
    Tache {
        texte: texte.into(),
        etat,
    }
}

#[test]
fn le_modele_lit_le_texte_d_opencode_et_trois_etats() {
    let plan = Plan::new();
    let spec = plan.spec().pour_le_modele();
    assert_eq!(spec["function"]["name"], "todowrite");
    let description = spec["function"]["description"].as_str().expect("texte");
    assert!(description.starts_with("Create and update a todo list for the current session."));
    assert!(description.contains("Skip it for a single simple task or a purely conversational request."));
    assert!(description.contains("\n- Keep only one item `in_progress` at a time.\n"));
    // Rien de propre aux fichiers ni aux commandes : une étape peut être une création.
    assert!(!description.contains("file") && !description.contains("command"));
    let todos = &spec["function"]["parameters"]["properties"]["todos"];
    assert_eq!(todos["type"], "array");
    assert_eq!(
        todos["items"]["properties"]["status"]["enum"],
        json!(["pending", "in_progress", "completed"])
    );
    assert_eq!(spec["function"]["parameters"]["required"], json!(["todos"]));
}

#[tokio::test]
async fn un_plan_pose_puis_mis_a_jour_dit_au_modele_ou_il_en_est() {
    let (_temp, boite) = boite();
    let pose = appeler(
        &boite,
        "todowrite",
        r#"{"todos":[{"content":"Créer l'image","status":"in_progress"},{"content":"L'animer","status":"pending"},{"content":"Ajouter le son","status":"pending"}]}"#,
    )
    .await;
    assert!(!pose.echoue);
    assert_eq!(
        texte_de(&pose),
        "Todos updated: 0/3 completed, 1 in progress, 2 pending. In progress: \"Créer l'image\""
    );
    assert_eq!(pose.detail, "0/3");
    let suite = appeler(
        &boite,
        "TodoWrite",
        r#"{"todos":[{"content":"Créer l'image","status":"completed"},{"content":"L'animer","status":"In progress"},{"content":"Ajouter le son","status":"pending"}]}"#,
    )
    .await;
    assert_eq!(suite.outil, "todowrite");
    assert_eq!(
        texte_de(&suite),
        "Todos updated: 1/3 completed, 1 in progress, 1 pending. In progress: \"L'animer\""
    );
    let fini = appeler(
        &boite,
        "todowrite",
        r#"{"todos":[{"content":"Tout","status":"completed"}]}"#,
    )
    .await;
    assert_eq!(texte_de(&fini), "Todos updated: 1/1 completed");
    let vide = appeler(&boite, "todowrite", r#"{"todos":[]}"#).await;
    assert_eq!(texte_de(&vide), "Todos cleared");
}

#[tokio::test]
async fn une_liste_mal_formee_rend_l_erreur_exacte() {
    let (_temp, boite) = boite();
    for (ecrit, attendu) in [
        (
            r#"{"todos":[{"content":"A","status":"in_progress"},{"content":"B","status":"pending"},{"content":"C","status":"in_progress"}]}"#,
            "Error: only one item can be in_progress at a time, got 2: todos[0], todos[2]",
        ),
        (
            r#"{"todos":[{"content":"A","status":"cancelled"}]}"#,
            "Error: todos[0].status must be \"pending\", \"in_progress\" or \"completed\", got \"cancelled\"",
        ),
        (
            r#"{"todos":[{"content":"A"}]}"#,
            "Error: todos[0].status must be \"pending\", \"in_progress\" or \"completed\", got nothing",
        ),
        (
            r#"{"todos":[{"content":"A","status":"pending"},{"content":"  ","status":"pending"}]}"#,
            "Error: todos[1].content must be a non-empty string",
        ),
        (
            r#"{"todos":["Lire","Écrire"]}"#,
            "Error: todos[0] must be an object with \"content\" and \"status\"",
        ),
        (
            r#"{"todos":"rien"}"#,
            "Error: invalid input for todowrite: \"todos\" must be a array, got string. Expected parameters: todos.",
        ),
        (
            r#"{}"#,
            "Error: invalid input for todowrite: missing required parameter \"todos\". Expected parameters: todos.",
        ),
    ] {
        let sortie = appeler(&boite, "todowrite", ecrit).await;
        assert!(sortie.echoue, "{ecrit}");
        assert_eq!(texte_de(&sortie), attendu, "{ecrit}");
    }
    let longue = "x".repeat(TEXTE_MAX + 1);
    let trop_long = appeler(
        &boite,
        "todowrite",
        &json!({"todos": [{"content": longue, "status": "pending"}]}).to_string(),
    )
    .await;
    assert_eq!(
        texte_de(&trop_long),
        "Error: todos[0].content is too long (301 characters, at most 300)"
    );
    let beaucoup: Vec<Value> = (0..=TACHES_MAX)
        .map(|rang| json!({"content": format!("Étape {rang}"), "status": "pending"}))
        .collect();
    let trop = appeler(&boite, "todowrite", &json!({ "todos": beaucoup }).to_string()).await;
    assert_eq!(
        texte_de(&trop),
        "Error: too many items (51, at most 50). Merge small steps."
    );
}

#[test]
fn le_plan_d_un_appel_se_relit_tel_que_l_outil_l_a_accepte() {
    let plan = Plan::new();
    assert_eq!(
        plan.lire_l_appel(r#"{"todos":[{"content":" Lire\n le code ","status":"Completed","id":"1"},{"content":"Corriger","status":"in-progress"}]}"#),
        Some(vec![tache("Lire le code", Etat::Faite), tache("Corriger", Etat::EnCours)])
    );
    assert_eq!(plan.lire_l_appel(r#"{"todos":[]}"#), Some(Vec::new()));
    assert_eq!(
        plan.lire_l_appel(r#"{"todos":[{"content":"A","status":"cancelled"}]}"#),
        None
    );
    assert_eq!(plan.lire_l_appel("pas du JSON"), None);
}

#[test]
fn le_compte_rendu_suit_celui_d_opencode() {
    assert_eq!(compte_rendu(&[]), "Todos cleared");
    assert_eq!(
        compte_rendu(&[tache("Un « essai »", Etat::EnCours), tache("B", Etat::AFaire)]),
        "Todos updated: 0/2 completed, 1 in progress, 1 pending. In progress: \"Un « essai »\""
    );
}
