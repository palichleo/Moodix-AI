use super::*;
use serde_json::json;

fn appelle(id: &str, nom: &str, arguments: &str) -> Value {
    json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": id, "type": "function", "function": {"name": nom, "arguments": arguments}}
    ]})
}

fn rend(id: &str, contenu: &str) -> Value {
    json!({"role": "tool", "tool_call_id": id, "content": contenu})
}

#[test]
fn les_appels_sont_lus_avec_leurs_arguments_et_leur_resultat() {
    let messages = vec![
        json!({"role": "user", "content": "Lis."}),
        appelle("a", "read", r#"{"path":"a.rs","offset":3}"#),
        rend("a", "3: fn main() {}"),
        appelle("b", "edit", "pas du JSON"),
        rend("b", "Error: oldString not found"),
        appelle("c", "shell", r#"{"command":"ls"}"#),
    ];
    let trouves = appels(&messages);
    assert_eq!(trouves.len(), 3);
    assert_eq!((trouves[0].message, trouves[0].resultat), (1, Some(2)));
    assert_eq!(trouves[0].texte("path"), Some("a.rs"));
    assert_eq!(trouves[0].arguments["offset"], 3);
    assert!(trouves[0].reussi(&messages));
    assert_eq!(trouves[1].arguments, Value::Null);
    assert!(!trouves[1].reussi(&messages));
    // Sans résultat (le passage en cours, ou un appel resté sans suite) : rien de réussi.
    assert_eq!(trouves[2].resultat, None);
    assert!(!trouves[2].reussi(&messages));
}

/// Un service qui numérote ses appels depuis zéro à chaque réponse : le résultat d'un autre tour n'est pas le sien.
#[test]
fn le_resultat_d_un_autre_appel_au_meme_identifiant_n_est_pas_le_sien() {
    let messages = vec![
        appelle("call_0", "shell", "{}"),
        json!({"role": "user", "content": "Lis plutôt."}),
        appelle("call_0", "read", r#"{"path":"a.rs"}"#),
        rend("call_0", "1: fn main() {}"),
    ];
    let resultats: Vec<Option<usize>> = appels(&messages).iter().map(|appel| appel.resultat).collect();
    assert_eq!(resultats, [None, Some(3)]);
}

#[test]
fn le_passage_en_cours_est_le_dernier_message_d_axolithe_et_sa_suite() {
    let mut messages = vec![
        json!({"role": "user", "content": "Lis."}),
        appelle("a", "read", r#"{"path":"a.rs"}"#),
        rend("a", "…"),
        appelle("b", "read", r#"{"path":"b.rs"}"#),
        rend("b", "…"),
        json!({"role": "user", "internal": true, "content": [{"type": "text", "text": "Image file: b.png"}]}),
    ];
    assert_eq!(passage_en_cours(&messages), 3);
    // Un nouveau message de l'utilisateur : le passage en cours commence à lui.
    messages.push(json!({"role": "assistant", "content": "Fini."}));
    messages.push(json!({"role": "user", "content": "Et ensuite ?"}));
    assert_eq!(passage_en_cours(&messages), 7);
    assert_eq!(passage_en_cours(&[]), 0);
}

#[test]
fn deux_ecritures_d_un_meme_chemin_se_reconnaissent() {
    assert_eq!(chemin(" ./src\\main.rs "), "src/main.rs");
    assert_eq!(chemin("././a.rs"), "a.rs");
    assert_eq!(chemin("../a.rs"), "../a.rs");
}
