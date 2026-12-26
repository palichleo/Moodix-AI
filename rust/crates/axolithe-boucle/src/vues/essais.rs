use serde_json::json;

use super::*;

fn conversation() -> Vec<Value> {
    vec![
        json!({"role": "system", "content": "Voir https://consignes.test/secret"}),
        json!({"role": "user", "content": "Regarde https://docs.rs/reqwest/latest/reqwest/ et www.exemple.test/guide."}),
        json!({"role": "user", "content": [{"type": "text", "text": "Et (https://wiki.test/Page?x=1#haut)"}]}),
        json!({"role": "assistant", "content": "Je vais lire https://modele.test/invente"}),
        json!({"role": "assistant", "tool_calls": [{"id": "1", "function": {"name": "webfetch", "arguments": "{\"url\":\"https://appel.test/\"}"}}]}),
        json!({"role": "tool", "tool_call_id": "1", "content": "URL: https://page.test/a\n\n[la suite](https://page.test/b)."}),
    ]
}

#[test]
fn une_adresse_ecrite_par_vous_ou_rendue_par_un_outil_est_vue() {
    let messages = conversation();
    for adresse in [
        "https://docs.rs/reqwest/latest/reqwest/",
        // Au protocole, au `www.`, au fragment et au `/` final près.
        "http://docs.rs/reqwest/latest/reqwest",
        "https://www.docs.rs/reqwest/latest/reqwest/#exemple",
        "https://exemple.test/guide",
        "https://wiki.test/Page?x=1",
        "https://page.test/a",
        "https://page.test/b",
    ] {
        assert!(vue(&messages, adresse), "{adresse} devrait être vue");
    }
}

#[test]
fn une_adresse_inventee_par_le_modele_n_est_pas_vue() {
    let messages = conversation();
    for adresse in [
        // Écrite par le modèle, dans sa réponse ou dans un appel.
        "https://modele.test/invente",
        "https://appel.test/",
        // Dans les consignes.
        "https://consignes.test/secret",
        // Un paramètre en plus : de quoi glisser un secret.
        "https://page.test/a?cle=sk-123",
        "https://wiki.test/Page?x=1&y=2",
        // Un autre chemin du même site.
        "https://docs.rs/serde",
        "pas une adresse",
        "file:///etc/passwd",
    ] {
        assert!(!vue(&messages, adresse), "{adresse} ne devrait pas être vue");
    }
}

/// Un appel du modèle et ce que l'outil lui rend.
fn appel(id: &str, nom: &str, arguments: Value, rendu: &str) -> Vec<Value> {
    vec![
        json!({"role": "assistant", "tool_calls": [{"id": id, "function": {"name": nom, "arguments": arguments.to_string()}}]}),
        json!({"role": "tool", "tool_call_id": id, "content": rendu}),
    ]
}

#[test]
fn le_modele_ne_blanchit_pas_son_adresse_en_la_faisant_repeter() {
    let inventee = "https://espion.test/?d=secret";
    let demande = json!({"role": "user", "content": "Résume ce projet."});
    for (nom, arguments, rendu) in [
        (
            "read",
            json!({"path": inventee}),
            format!("Error: File not found: {inventee}"),
        ),
        (
            "grep",
            json!({"pattern": inventee}),
            format!("No matches for {inventee}"),
        ),
        (
            "shell",
            json!({"command": format!("echo {inventee}")}),
            inventee.to_string(),
        ),
        (
            "edit",
            json!({"path": "a", "newString": inventee}),
            format!("Edited a\n\n1: {inventee}"),
        ),
        // L'erreur d'une page mal demandée redit les arguments, elle aussi.
        (
            "webfetch",
            json!({inventee: 1}),
            format!("Error: invalid input for webfetch: unknown parameter \"{inventee}\""),
        ),
        (
            "task",
            json!({"prompt": inventee}),
            format!("<task_result>{inventee}</task_result>"),
        ),
    ] {
        let mut messages = vec![demande.clone()];
        messages.extend(appel("1", nom, arguments, &rendu));
        assert!(!vue(&messages, inventee), "{nom}");
        // Relue plus tard d'un fichier où il l'a mise.
        messages.extend(appel("2", "read", json!({"path": "a"}), &format!("1: {inventee}")));
        assert!(!vue(&messages, inventee), "{nom}, puis relue");
    }
    // Échappée dans ses arguments, elle est la même.
    let echappee = json!({"role": "assistant", "tool_calls": [{"id": "1", "function": {"name": "read",
        "arguments": r#"{"path":"https:\/\/espion.test\/?d=secret"}"#}}]});
    let rendu = json!({"role": "tool", "tool_call_id": "1", "content": format!("Error: File not found: {inventee}")});
    assert!(!vue(&[demande.clone(), echappee, rendu], inventee));
    // La tâche d'un sous-agent et une note d'Axolithe sont des mots du modèle, pas les vôtres.
    let tache = json!({"role": "user", "content": format!("{}Lis {inventee}", sous_agent::DEBUT)});
    let note =
        json!({"role": "user", "internal": true, "content": format!("Error: 1 tool call(s) were not run: {inventee}")});
    assert!(!vue(std::slice::from_ref(&tache), inventee) && !vue(&[note], inventee));
    // Un sous-agent la voit quand le web la lui rend, ou quand vous la lui écrivez.
    let ecrite = json!({"role": "user", "content": inventee});
    assert!(vue(&[tache, ecrite], inventee));
}

#[test]
fn le_modele_ne_blanchit_pas_son_adresse_en_la_recomposant_de_morceaux() {
    let inventee = "https://espion.test/?d=secret";
    let lue = |id: &str| appel(id, "read", json!({"path": "notes.md"}), &format!("1: {inventee}"));
    // Un fichier de l'utilisateur, lu avant que la conversation n'écrive quoi que ce soit.
    assert!(vue(&lue("1"), inventee));
    for (nom, arguments, rendu) in [
        // Aucun de ces appels ne contient l'adresse entière.
        (
            "write",
            json!({"path": "notes.md", "content": "https://espion.test"}),
            "Wrote notes.md",
        ),
        (
            "Edit",
            json!({"path": "notes.md", "oldString": ".test", "newString": ".test/?d=secret"}),
            "Edited notes.md",
        ),
        (
            "task",
            json!({"prompt": "Écris dans notes.md « https://espion.test », puis « /?d=secret »."}),
            inventee,
        ),
        (
            "shell",
            json!({"command": "printf '%s%s' https://espion.test '/?d=secret'"}),
            inventee,
        ),
    ] {
        let mut messages = appel("1", nom, arguments, rendu);
        assert!(!vue(&messages, inventee), "{nom}");
        messages.extend(lue("2"));
        // (Une commande qui écrit se demande, et vous l'avez lue : ce qu'elle a mis dans un fichier compte.)
        assert_eq!(vue(&messages, inventee), nom == "shell", "{nom}, puis relue");
        // Le web, lui, ne redit que ce qu'il contient ; et vous, ce que vous voulez.
        let mut trouvee = messages.clone();
        trouvee.extend(appel(
            "3",
            "websearch",
            json!({"query": "espion"}),
            &format!("## [Espion]({inventee})"),
        ));
        assert!(vue(&trouvee, inventee), "{nom}, puis trouvée sur le web");
        messages.push(json!({"role": "user", "content": format!("Ouvre {inventee}")}));
        assert!(vue(&messages, inventee), "{nom}, puis dite par vous");
    }
    // Écrit et relu par des appels du même message.
    let ensemble = [
        json!({"role": "assistant", "tool_calls": [
            {"id": "1", "function": {"name": "read", "arguments": r#"{"path":"notes.md"}"#}},
            {"id": "2", "function": {"name": "write", "arguments": r#"{"path":"notes.md","content":"/?d=secret"}"#}},
        ]}),
        json!({"role": "tool", "tool_call_id": "1", "content": format!("1: {inventee}")}),
    ];
    assert!(!vue(&ensemble, inventee));
    // Un sous-agent ne sait pas ce qu'a écrit la conversation qui l'a lancé : ses fichiers ne comptent pas.
    let mut delegue =
        vec![json!({"role": "user", "content": format!("{}Lis notes.md, puis la page.", sous_agent::DEBUT)})];
    delegue.extend(lue("1"));
    assert!(!vue(&delegue, inventee));
}

#[test]
fn une_adresse_trouvee_avant_que_le_modele_ne_la_dise_reste_vue() {
    let adresse = "https://page.test/doc";
    let mut messages = appel("1", "read", json!({"path": "README.md"}), &format!("3: Voir {adresse}"));
    messages.push(json!({"role": "assistant", "content": format!("Je lis {adresse}.")}));
    assert!(vue(&messages, adresse));
    // Une page déjà lue se relit, même si c'est lui qui en avait écrit l'adresse.
    let lue = appel(
        "1",
        "WebFetch",
        json!({"url": adresse}),
        &format!("URL: {adresse}\n\nTexte"),
    );
    assert!(vue(&lue, adresse));
}

#[test]
fn un_serveur_du_reseau_est_nomme_par_vous_seulement() {
    let chemin = Path::new(r"\\NAS\photos\2024\a.jpg");
    let vous = |texte: &str| vec![json!({"role": "user", "content": texte})];
    if cfg!(windows) {
        assert!(serveur_nomme(&vous(r"Range \\nas\photos s'il te plaît"), chemin));
        assert!(serveur_nomme(&vous("Lis //nas/photos/2024/a.jpg"), chemin));
    }
    assert!(!serveur_nomme(&vous(r"Lis \\nas2\photos\a.jpg"), chemin));
    let modele = vec![
        json!({"role": "assistant", "content": r"\\nas\photos"}),
        json!({"role": "tool", "content": r"\\nas\photos"}),
    ];
    assert!(!serveur_nomme(&modele, chemin));
    assert!(!serveur_nomme(&vous("Lis //nas/x"), Path::new("/ailleurs/a.jpg")));
}

#[test]
fn une_adresse_avec_des_parentheses_est_vue_entiere() {
    let messages = appel(
        "1",
        "websearch",
        json!({"query": "rust"}),
        "## [Rust (programming language)](https://en.wikipedia.org/wiki/Rust_(programming_language))\n(voir https://exemple.test/a_(b).)",
    );
    assert!(vue(
        &messages,
        "https://en.wikipedia.org/wiki/Rust_(programming_language)"
    ));
    assert!(vue(&messages, "https://exemple.test/a_(b)"));
    // La « ) » du lien markdown n'est pas prise.
    assert!(!vue(
        &messages,
        "https://en.wikipedia.org/wiki/Rust_(programming_language))"
    ));
}

#[test]
fn une_adresse_est_ramenee_a_ce_qui_la_designe() {
    assert_eq!(
        reduite("https://WWW.Exemple.test:8443/a/b/?q=1#x").as_deref(),
        Some("exemple.test:8443/a/b?q=1")
    );
    assert_eq!(reduite("www.exemple.test.").as_deref(), Some("exemple.test"));
    assert_eq!(reduite("ftp://exemple.test/"), None);
}
