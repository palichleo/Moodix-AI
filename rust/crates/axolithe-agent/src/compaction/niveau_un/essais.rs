use super::*;
use serde_json::json;

use crate::compaction::groupes;

fn appelle(id: &str, nom: &str, arguments: Value) -> Value {
    json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": id, "type": "function", "function": {"name": nom, "arguments": arguments.to_string()}}
    ]})
}

fn rend(id: &str, contenu: &str) -> Value {
    json!({"role": "tool", "tool_call_id": id, "content": contenu})
}

fn lignes(n: usize) -> String {
    (1..=n).map(|i| format!("{i}: ligne\n")).collect()
}

fn textes(fait: &Niveau1) -> Vec<(usize, String)> {
    fait.marques
        .iter()
        .map(|(rang, marque)| (*rang, marque.texte.clone().unwrap_or_default()))
        .collect()
}

/// Un tour qui finit par un dernier appel (le passage en cours, protégé).
fn fin(mut messages: Vec<Value>) -> Vec<Value> {
    messages.push(appelle("z", "shell", json!({"command": "cargo test"})));
    messages.push(rend("z", "ok"));
    messages
}

#[test]
fn une_lecture_part_seulement_si_une_plus_recente_la_couvre() {
    let messages = fin(vec![
        json!({"role": "user", "content": "Corrige a.rs."}),
        appelle("a", "read", json!({"path": "a.rs", "offset": 10, "limit": 20})),
        rend("a", &lignes(20)),
        appelle("b", "read", json!({"path": "./a.rs"})),
        rend("b", &lignes(200)),
        // Plus étroite que celle d'avant : elle ne la couvre pas, et rien ne la couvre ensuite.
        appelle("c", "read", json!({"path": "a.rs", "offset": 50, "limit": 10})),
        rend("c", &lignes(10)),
        // Un autre fichier : rien à voir.
        appelle("d", "read", json!({"path": "b.rs"})),
        rend("d", &lignes(5)),
    ]);
    let fait = niveau_un(&messages, groupes::passage_en_cours(&messages));
    assert_eq!(textes(&fait), vec![(2, couverte("a.rs"))]);
    assert_eq!((fait.lectures, fait.images), (1, 0));
}

#[test]
fn une_lecture_plus_courte_ou_ratee_ne_couvre_rien() {
    let messages = fin(vec![
        json!({"role": "user", "content": "Lis a.rs."}),
        appelle("a", "read", json!({"path": "a.rs"})),
        rend("a", &lignes(300)),
        // La même plage, mais le fichier a raccourci entre deux (une commande l'a changé) : on garde l'ancienne.
        appelle("b", "read", json!({"path": "a.rs"})),
        rend("b", &lignes(3)),
        appelle("c", "read", json!({"path": "a.rs"})),
        rend("c", "Error: File not found: a.rs"),
    ]);
    let fait = niveau_un(&messages, groupes::passage_en_cours(&messages));
    assert!(fait.marques.is_empty(), "{fait:?}");
}

#[test]
fn une_lecture_d_un_fichier_change_ensuite_est_perimee() {
    let messages = fin(vec![
        json!({"role": "user", "content": "Corrige a.rs."}),
        appelle("a", "read", json!({"path": "a.rs"})),
        rend("a", &lignes(30)),
        appelle("b", "read", json!({"path": "b.rs"})),
        rend("b", &lignes(30)),
        appelle("c", "edit", json!({"path": "a.rs", "oldString": "x", "newString": "y"})),
        rend("c", "Edit applied successfully."),
        // Une modification ratée ne périme rien.
        appelle("d", "edit", json!({"path": "b.rs", "oldString": "x", "newString": "y"})),
        rend("d", "Error: oldString not found in b.rs"),
    ]);
    let fait = niveau_un(&messages, groupes::passage_en_cours(&messages));
    assert_eq!(textes(&fait), vec![(2, perimee("a.rs"))]);
    // Les arguments d'une écriture ne sont jamais touchés, ni les messages d'Axolithe.
    assert!(fait.marques.iter().all(|(rang, _)| messages[*rang]["role"] == "tool"));
}

#[test]
fn le_passage_en_cours_les_messages_de_l_utilisateur_et_ce_qui_est_deja_allege_ne_bougent_pas() {
    let mut messages = vec![
        json!({"role": "user", "content": "Lis a.rs."}),
        appelle("a", "read", json!({"path": "a.rs"})),
        rend("a", &lignes(30)),
        appelle("b", "read", json!({"path": "a.rs"})),
        rend("b", &lignes(30)),
    ];
    // La seconde lecture est le passage en cours : la première, couverte par elle, part ; elle, jamais.
    let fait = niveau_un(&messages, groupes::passage_en_cours(&messages));
    assert_eq!(textes(&fait), vec![(2, couverte("a.rs"))]);
    // Déjà allégée : rien de plus.
    messages[2]["allege"] = json!({"texte": couverte("a.rs")});
    assert!(
        niveau_un(&messages, groupes::passage_en_cours(&messages))
            .marques
            .is_empty()
    );
}

#[test]
fn une_image_lue_dans_un_passage_d_avant_garde_son_nom() {
    let image = |nom: &str| {
        json!({"role": "user", "internal": true, "imageLue": "a", "content": [
            {"type": "text", "text": format!("Image file: {nom}")},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
        ]})
    };
    let messages = vec![
        json!({"role": "user", "content": [
            {"type": "text", "text": "Regarde."},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,CCCC"}},
        ]}),
        appelle("a", "read", json!({"path": "a.png"})),
        rend("a", "Image file: a.png"),
        image("a.png"),
        appelle("b", "read", json!({"path": "b.png"})),
        rend("b", "Image file: b.png"),
        image("b.png"),
    ];
    let fait = niveau_un(&messages, groupes::passage_en_cours(&messages));
    // L'image du passage en cours reste ; celle d'avant garde son nom ; celle de l'utilisateur ne bouge jamais.
    assert_eq!(textes(&fait), vec![(3, image_vue("Image file: a.png"))]);
    assert_eq!((fait.lectures, fait.images), (0, 1));
}
