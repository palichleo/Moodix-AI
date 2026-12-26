use super::*;
use serde_json::json;

fn appelle(id: &str, nom: &str, chemin: &str) -> Value {
    json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": id, "type": "function", "function": {"name": nom, "arguments": json!({"path": chemin}).to_string()}}
    ]})
}

fn rend(id: &str, contenu: &str) -> Value {
    json!({"role": "tool", "tool_call_id": id, "content": contenu})
}

#[test]
fn la_ligne_dit_les_tailles_connues_et_rien_d_autre() {
    assert_eq!(ligne(118_000, Some(31_000)), "118 k → 31 k");
    assert_eq!(ligne(117_400, Some(30_100)), "118 k → 31 k");
    // Un résumé qui s'écrit encore : la taille d'après n'est pas connue.
    assert_eq!(ligne(90_000, None), "90 k");
}

#[test]
fn ce_qui_est_retire_se_dit_par_niveau_avec_ses_comptes() {
    let fait = Allegement {
        resultats: 14,
        lectures: 3,
        images: 1,
        reflexions: 2,
        resume: true,
        ..Allegement::default()
    };
    assert_eq!(
        retires(&fait),
        vec![
            "14 anciens résultats d’outils",
            "3 lectures déjà relues",
            "1 image déjà vue",
            "2 anciennes réflexions",
            "Le début de la conversation, remplacé par un résumé",
        ]
    );
    assert!(retires(&Allegement::default()).is_empty());
}

#[test]
fn ce_qui_est_garde_se_dit_avec_des_comptes_et_des_noms_reels() {
    let mut messages = vec![
        json!({"role": "user", "content": "Ajoute l'export WebP."}),
        appelle("a", "edit", "src/archives/export.ts"),
        rend("a", "Edit applied successfully."),
        appelle("b", "write", "ExportMenu.tsx"),
        rend("b", "Wrote file."),
        appelle("c", "read", "a.ts"),
        rend("c", "1: x"),
        json!({"role": "user", "content": "Lance les tests."}),
        appelle("d", "shell", ""),
        rend("d", "ok"),
    ];
    // Sans résumé : vos messages, le plan, les résultats restés entiers.
    messages[6]["allege"] = json!({"texte": "[Old tool output cleared.]"});
    assert_eq!(
        gardes(&messages, true, &[]),
        vec![
            "Vos 2 messages",
            "Le plan et l’étape en cours",
            "Les 3 résultats d’outils les plus récents"
        ]
    );
    // Avec un résumé : l'objectif d'abord, les fichiers modifiés du début résumé, puis les autres rubriques.
    messages[7]["allege"] = json!({"resume": "<conversation-summary>…</conversation-summary>"});
    let rubriques = vec![
        (
            "Goal".to_string(),
            "Export WebP à qualité réglable, PNG par défaut".to_string(),
        ),
        ("Findings".to_string(), "Le menu est dans ExportMenu.tsx".to_string()),
        ("Next step".to_string(), "Lancer les tests".to_string()),
    ];
    assert_eq!(
        gardes(&messages, false, &rubriques),
        vec![
            "L’objectif : Export WebP à qualité réglable, PNG par défaut",
            "Vos 2 messages",
            "L’étape en cours",
            "Les modifications de src/archives/export.ts et ExportMenu.tsx",
            "Le résultat d’outil le plus récent",
            "Ce qui a été appris",
            "La prochaine étape : Lancer les tests",
        ]
    );
}
