//! Ce qui a été collé dans un message de l'utilisateur (son champ `colle`) : il ne l'a pas écrit, rien n'en est retenu. La page
//! le dit avec le message ; il n'est jamais envoyé au modèle.

use serde_json::{Value, json};

use crate::js::longueur;
use crate::messages::{ecrit_par_l_utilisateur, mots_et_images};

/// Le champ du message : une liste de `[debut, fin]` dans son texte, en unités UTF-16.
pub const CHAMP: &str = "colle";
/// Les passages d'un message, au plus.
const MAX: usize = 200;

/// Les passages collés d'un message, dans l'ordre où la page les donne ; un passage hors de son texte est laissé de côté.
pub fn passages(message: &Value) -> Vec<(usize, usize)> {
    let Some(dits) = message.get(CHAMP).and_then(Value::as_array) else {
        return Vec::new();
    };
    let fin_du_texte = longueur(&mots_et_images(message).0);
    let borne = |valeur: Option<&Value>| usize::try_from(valeur?.as_u64()?).ok();
    dits.iter()
        .filter_map(|passage| {
            let (debut, fin) = (borne(passage.get(0))?, borne(passage.get(1))?);
            (debut < fin && fin <= fin_du_texte).then_some((debut, fin))
        })
        .take(MAX)
        .collect()
}

/// Ce qui en est gardé avec le message ; rien quand rien n'est collé.
pub fn garde(message: &Value) -> Option<Value> {
    if !ecrit_par_l_utilisateur(message) {
        return None;
    }
    let passages = passages(message);
    (!passages.is_empty()).then(|| json!(passages))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_passage_colle_se_garde_dans_les_bornes_du_texte() {
        let message = |colle: Value| json!({"role": "user", "content": "été 😀 collé", "colle": colle});
        assert_eq!(
            garde(&message(json!([[4, 6], [7, 12]]))),
            Some(json!([[4, 6], [7, 12]]))
        );
        assert_eq!(garde(&message(json!([[7, 13], [3, 3], [5, 4], ["a", 2], 3]))), None);
        assert_eq!(garde(&message(json!("tout"))), None);
        let interne = json!({"role": "user", "internal": true, "content": "un avis", "colle": [[0, 2]]});
        assert_eq!(garde(&interne), None);
    }
}
