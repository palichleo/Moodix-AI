use serde_json::json;

use super::*;

fn conversation() -> Vec<Value> {
    vec![
        json!({"role": "system", "content": "Voir https://consignes.test/secret"}),
        json!({"role": "user", "content": "Regarde https://docs.rs/reqwest/latest/reqwest/ et www.exemple.test/guide."}),
        json!({"role": "user", "content": [{"type": "text", "text": "Et (https://wiki.test/Page?x=1#haut)"}]}),
        json!({"role": "assistant", "content": "Je vais lire https://modele.test/invente"}),
        json!({"role": "assistant", "tool_calls": [{"function": {"name": "webfetch", "arguments": "{\"url\":\"https://appel.test/\"}"}}]}),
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

#[test]
fn une_adresse_avec_des_parentheses_est_vue_entiere() {
    let messages = vec![json!({
        "role": "tool",
        "content": "## [Rust (programming language)](https://en.wikipedia.org/wiki/Rust_(programming_language))\n(voir https://exemple.test/a_(b).)"
    })];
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
