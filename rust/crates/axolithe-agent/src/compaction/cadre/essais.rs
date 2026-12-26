use super::*;
use serde_json::json;

fn appelle(id: &str, nom: &str, arguments: Value) -> Value {
    json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": id, "type": "function", "function": {"name": nom, "arguments": arguments.to_string()}}
    ]})
}

fn rend(id: &str, contenu: &str) -> Value {
    json!({"role": "tool", "tool_call_id": id, "content": contenu})
}

#[test]
fn le_cadre_recopie_les_messages_le_plan_les_fichiers_les_prises_et_les_appels() {
    let tete = vec![
        json!({"role": "user", "content": "Corrige a.rs, garde le style."}),
        appelle("a", "read", json!({"path": "./a.rs"})),
        rend("a", "1: fn main() {}"),
        appelle("b", "edit", json!({"path": "a.rs", "oldString": "x", "newString": "y"})),
        rend("b", "Edit applied successfully."),
        appelle("c", "create_image", json!({"prompt": "Un phare"})),
        rend("c", r#"{"run_id":"r1","takes":[3,4]}"#),
        json!({"role": "user", "content": [{"type": "text", "text": "Et l'image ?"}, {"type": "image_url", "file": "x.png"}]}),
    ];
    let taches = vec![
        Tache {
            texte: "Corriger a.rs".into(),
            etat: Etat::Faite,
        },
        Tache {
            texte: "Lancer les essais".into(),
            etat: Etat::EnCours,
        },
    ];
    let bloc = bloc(&tete, &taches, Some(" ## Goal\nCorriger a.rs. "), 10_000, true);
    assert!(bloc.starts_with("<conversation-summary>\nThe earlier part of this conversation was replaced"));
    assert!(bloc.ends_with("</conversation-summary>"));
    for attendu in [
        "## User messages, word for word\n1. Corrige a.rs, garde le style.\n2. Et l'image ?",
        "## Current plan\n- [x] Corriger a.rs\n- [>] Lancer les essais",
        "## Files\n- Read: a.rs\n- Changed: a.rs",
        "## Takes created\n- create_image: takes 3, 4",
        "## Last tool calls\n- read {\"path\":\"./a.rs\"}",
        "## Summary\n## Goal\nCorriger a.rs.",
    ] {
        assert!(bloc.contains(attendu), "{attendu}\n---\n{bloc}");
    }
    // Sans texte du modèle (le secours) : le cadre seul, sans section vide.
    let secours = super::bloc(&tete, &[], None, 10_000, true);
    assert!(!secours.contains("## Summary") && !secours.contains("## Current plan"));
}

#[test]
fn trop_longs_le_premier_et_les_derniers_messages_restent_entiers_ceux_du_milieu_sont_raccourcis() {
    let long = |lettre: &str| lettre.repeat(1_000);
    let tete = vec![
        json!({"role": "user", "content": long("a")}),
        json!({"role": "assistant", "content": "ok"}),
        json!({"role": "user", "content": long("b")}),
        json!({"role": "assistant", "content": "ok"}),
        json!({"role": "user", "content": long("c")}),
        json!({"role": "assistant", "content": "ok"}),
        json!({"role": "user", "content": long("d")}),
    ];
    let bloc = bloc(&tete, &[], None, 2_500, true);
    // Le premier (l'objectif) et le plus récent entiers ; ceux du milieu coupés, avec une marque.
    assert!(bloc.contains(&format!("1. {}", long("a"))));
    assert!(bloc.contains(&format!("4. {}", long("d"))));
    assert!(bloc.contains(&format!("2. {} […]", "b".repeat(300))));
    assert!(bloc.contains(&format!("3. {} […]", "c".repeat(300))));
    assert!(!bloc.contains(&long("b")));
}

#[test]
fn une_conversation_sans_fin_ne_fait_pas_un_cadre_sans_fin() {
    let mut tete = Vec::new();
    for rang in 0..2_000 {
        let (lecture, creation) = (format!("l{rang}"), format!("c{rang}"));
        tete.push(json!({"role": "user", "content": format!("Demande {rang} : {}", "détail ".repeat(60))}));
        tete.push(appelle(
            &lecture,
            "read",
            json!({"path": format!("dossier/fichier-{rang}.rs")}),
        ));
        tete.push(rend(&lecture, "1: fn main() {}"));
        tete.push(appelle(&creation, "create_image", json!({"prompt": "Un phare"})));
        tete.push(rend(
            &creation,
            &json!({"run_id": creation, "takes": [rang]}).to_string(),
        ));
    }
    let bloc = bloc(&tete, &[], None, 6_000, false);
    // Chaque liste a sa place, et dit ce qu'elle laisse : les plus vieux messages, fichiers et prises.
    assert!(bloc.len() < 20_000, "{} octets", bloc.len());
    assert!(bloc.contains("1. Demande 0 :") && bloc.contains("2000. Demande 1999 :"));
    let laisses = bloc
        .lines()
        .find(|ligne| ligne.starts_with("2-"))
        .expect("les plus vieux comptés");
    assert!(laisses.ends_with(". […]"), "{laisses}");
    assert!(bloc.contains("- Read: …, ") && bloc.contains("dossier/fichier-1999.rs"));
    assert!(bloc.contains("## Takes created\n…\n") && bloc.contains("- create_image: takes 1999"));
}

/// Le message qui attend sa réponse est entier ; un message énorme qui a eu la sienne est coupé ; et le tout se garde.
#[test]
fn le_message_qui_attend_est_entier_quelle_que_soit_la_taille_des_autres() {
    let max = axolithe_store::messages::TEXTE_MAX;
    let mut tete = vec![json!({"role": "user", "content": "a".repeat(max)})];
    tete.extend((0..500).map(|_| json!({"role": "user", "content": "b".repeat(max / 100)})));
    tete.push(json!({"role": "user", "content": "z".repeat(max)}));
    for part in [0, 6_000, PART_MAX] {
        let sans_attente = bloc(&tete, &[], None, part, false);
        assert!(
            sans_attente.len() < 3 * PART_MAX && sans_attente.contains("1. a"),
            "part {part}"
        );
        let bloc = bloc(&tete, &[], Some(&"s".repeat(max / 2)), part, true);
        assert!(bloc.contains(&format!("502. {}\n", "z".repeat(max))), "part {part}");
        assert!(
            bloc.contains("a […]\n") && !bloc.contains(&"a".repeat(PART_MAX)),
            "part {part}"
        );
        // Plus long, il serait perdu à la relecture, et la conversation résumée sans fin.
        let garde = json!({"allege": {"resume": bloc}});
        assert_eq!(Allege::de(&garde).resume, Some(bloc), "part {part}");
    }
}
