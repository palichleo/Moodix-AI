use serde_json::json;

use super::*;
use crate::outil::spec;

/// Le schéma de l'outil de lecture d'Agentix.
fn schema_de_lecture() -> Value {
    spec(
        "read",
        String::new(),
        &[
            ("path", "string", "", true),
            ("offset", "integer", "", false),
            ("limit", "integer", "", false),
        ],
    )
    .parametres
}

fn reparer_texte(brut: &str) -> Result<Value, String> {
    lire(brut).and_then(|saisis| reparer(saisis, &schema_de_lecture()))
}

#[test]
fn les_noms_d_un_autre_outil_un_nombre_ecrit_en_texte_et_un_null_facultatif_sont_repares() {
    // Le cas d'Agentix (`an_invalid_call_returns_to_the_model_with_its_exact_reason`, appel 6).
    assert_eq!(
        reparer_texte(r#"{"file_path":"a.txt","offset":"2","limit":null,"raison":"vérifier"}"#).unwrap(),
        json!({"path": "a.txt", "offset": 2})
    );
    assert_eq!(reparer_texte(r#"{"Path":"a.txt"}"#).unwrap(), json!({"path": "a.txt"}));
    // Encodé deux fois, comme certains gabarits le font.
    assert_eq!(
        reparer_texte(r#""{\"path\":\"a.txt\"}""#).unwrap(),
        json!({"path": "a.txt"})
    );
    assert_eq!(
        reparer_texte("").unwrap_err(),
        "missing required parameter \"path\". Expected parameters: path, limit?, offset?."
    );
}

#[test]
fn un_appel_mal_forme_dit_sa_raison_exacte_et_ce_qui_est_attendu() {
    // Les cas d'Agentix (appels 2, 3 et 4).
    let pas_json = reparer_texte(r#"{"path": "a.txt""#).unwrap_err();
    assert!(pas_json.starts_with("arguments are not valid JSON ("), "{pas_json}");
    assert!(pas_json.ends_with("). Call the tool again with one complete JSON object."));
    assert_eq!(
        reparer_texte(r#"{"offset":2}"#).unwrap_err(),
        "missing required parameter \"path\". Expected parameters: path, limit?, offset?."
    );
    assert_eq!(
        reparer_texte(r#"{"path":"a.txt","limit":"beaucoup"}"#).unwrap_err(),
        "\"limit\" must be an integer, got string. Expected parameters: path, limit?, offset?."
    );
    assert_eq!(reparer_texte("[1]").unwrap_err(), "arguments must be a JSON object");
    // Un paramètre de trop n'est dit que quand l'appel est faux par ailleurs.
    assert_eq!(
        reparer_texte(r#"{"limit":1,"raison":"x","autre":2}"#).unwrap_err(),
        "missing required parameter \"path\"; unknown parameters \"autre\", \"raison\". Expected parameters: path, limit?, offset?."
    );
}

#[test]
fn un_nom_deja_donne_n_est_pas_remplace_par_son_alias() {
    let schema = spec(
        "edit",
        String::new(),
        &[
            ("path", "string", "", true),
            ("oldString", "string", "", true),
            ("newString", "string", "", true),
            ("replaceAll", "boolean", "", false),
        ],
    )
    .parametres;
    let saisis = lire(r#"{"path":"a","file":"b","old_str":"x","new":"y","replace_all":"true"}"#).unwrap();
    assert_eq!(
        reparer(saisis, &schema).unwrap(),
        json!({"path": "a", "oldString": "x", "newString": "y", "replaceAll": true})
    );
    let nombre = lire(r#"{"path":12,"oldString":"x","newString":"y"}"#).unwrap();
    assert_eq!(reparer(nombre, &schema).unwrap()["path"], json!("12"));
}
