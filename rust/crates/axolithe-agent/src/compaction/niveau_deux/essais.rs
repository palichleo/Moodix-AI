use super::*;
use serde_json::json;

fn appelle(id: &str, nom: &str) -> Value {
    json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": id, "type": "function", "function": {"name": nom, "arguments": "{}"}}
    ]})
}

fn rend(id: &str, contenu: &str) -> Value {
    json!({"role": "tool", "tool_call_id": id, "content": contenu})
}

fn effacables() -> Vec<String> {
    ["read", "grep", "glob", "edit", "write", "shell"]
        .map(String::from)
        .to_vec()
}

fn tel_quel(n: u64) -> u64 {
    n
}

#[test]
fn les_vieux_resultats_partent_du_plus_ancien_jusqu_a_la_cible() {
    let gros = "x".repeat(3_000);
    let messages = vec![
        json!({"role": "user", "content": "Cherche."}),
        appelle("a", "grep"),
        rend("a", &gros),
        appelle("b", "shell"),
        rend("b", &gros),
        appelle("c", "read"),
        rend("c", &gros),
        appelle("d", "read"),
        rend("d", &gros),
    ];
    let protege = super::super::groupes::passage_en_cours(&messages);
    // De quoi gagner un peu plus d'un résultat : les deux plus anciens partent, pas plus.
    let fait = niveau_deux(&messages, protege, &effacables(), 1_100, &tel_quel, &[]);
    let rangs: Vec<usize> = fait.marques.iter().map(|(rang, _)| *rang).collect();
    assert_eq!(rangs, vec![2, 4]);
    assert!(fait.gagne >= 1_100);
    assert_eq!(fait.marques[0].1.texte.as_deref(), Some(EFFACE));
    // Tout ce qu'il y a : jamais le passage en cours.
    let tout = niveau_deux(&messages, protege, &effacables(), u64::MAX, &tel_quel, &[]);
    let rangs: Vec<usize> = tout.marques.iter().map(|(rang, _)| *rang).collect();
    assert_eq!(rangs, vec![2, 4, 6]);
    // Déjà marqués par le niveau 1 : laissés à lui.
    let apres_un = niveau_deux(&messages, protege, &effacables(), u64::MAX, &tel_quel, &[2]);
    assert_eq!(apres_un.marques[0].0, 4);
}

#[test]
fn le_plan_une_creation_et_un_petit_resultat_restent() {
    let gros = "x".repeat(3_000);
    let messages = vec![
        json!({"role": "user", "content": "Fais un phare."}),
        appelle("a", "todowrite"),
        rend("a", &gros),
        appelle("b", "create_image"),
        rend("b", &format!("{{\"run_id\":\"r1\",\"takes\":[3],\"note\":\"{gros}\"}}")),
        appelle("c", "shell"),
        rend("c", "ok"),
        appelle("d", "read"),
        rend("d", &gros),
    ];
    let fait = niveau_deux(&messages, 7, &effacables(), u64::MAX, &tel_quel, &[]);
    assert!(fait.marques.is_empty(), "{fait:?}");
}

#[test]
fn un_resultat_garde_entier_ailleurs_dit_ou_le_relire() {
    let coupe = "début\n\n[lines 1001-4000 of 5000 cut (90 KB); full output saved to C:\\d\\tool_1a.txt]\n\nfin";
    assert_eq!(
        efface(coupe),
        "[Old tool output cleared to save context. The full output is saved to C:\\d\\tool_1a.txt; read it if you still need it.]"
    );
    assert_eq!(efface("rien de gardé"), EFFACE);
    assert_eq!(efface("[1 MB cut; full output not saved]"), EFFACE);
}
