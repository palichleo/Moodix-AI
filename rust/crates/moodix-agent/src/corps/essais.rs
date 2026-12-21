use serde_json::json;

use super::*;

#[test]
fn le_plafond_des_lectures_vient_de_la_demande_sinon_le_nombre_d_avant() {
    assert_eq!(plafond_des_lectures(&json!({})), LECTURES_PAR_TOUR);
    assert_eq!(plafond_des_lectures(&json!({PLAFOND_DES_LECTURES: 40})), 40);
    assert_eq!(plafond_des_lectures(&json!({PLAFOND_DES_LECTURES: 0})), 0);
}

#[test]
fn le_modele_local_peut_lire_au_plus_huit_references_par_appel_meme_avec_beaucoup_de_place() {
    let actives = [json!({"reference": 1}), json!({"reference": 2})];
    let maximum = |reste: i64| {
        crate::references::outil_references_local(&actives, reste)["function"]["parameters"]["properties"]["refs"]
            ["maxItems"]
            .clone()
    };
    assert_eq!(maximum(40), json!(8));
    assert_eq!(maximum(3), json!(3));
    assert_eq!(maximum(0), json!(1));
}
