//! Le bilan d'un tour de conversation, gardé avec le dernier message de Moodix du tour (son champ `bilan`) : ce que
//! la réponse a pris de temps. `moodix-boucle` le fait à la fin du tour ; comme les étapes, il ne part jamais au
//! modèle. Les vitesses du modèle ne se gardent pas : la page ne les montre que pendant qu'il répond.

use serde_json::{Map, Value, json};

/// Le champ d'un message de Moodix où le bilan de son tour est gardé.
pub const CHAMP: &str = "bilan";

/// Ce qu'un tour a pris.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Bilan {
    /// Ce que la réponse a duré, en millisecondes, sans le temps passé à attendre l'utilisateur.
    pub ms: Option<u64>,
}

impl Bilan {
    /// Rien n'est su de ce tour.
    pub fn vide(&self) -> bool {
        self.ms.is_none()
    }

    /// Tel qu'il est gardé : `{ms}`, quand il est su.
    pub fn json(&self) -> Value {
        match self.ms {
            Some(ms) => json!({ "ms": ms }),
            None => json!({}),
        }
    }

    /// Relu ; rien quand il n'a pas cette forme ou ne dit rien. Les vitesses qu'une version d'avant y gardait sont
    /// laissées.
    pub fn lire(valeur: &Value) -> Option<Bilan> {
        let bilan = Bilan {
            ms: valeur.as_object()?.get("ms").and_then(Value::as_u64),
        };
        (!bilan.vide()).then_some(bilan)
    }
}

/// Le bilan d'un message tel qu'il se garde ; rien quand il n'en a pas qui ait sa forme.
pub fn garde(message: &Map<String, Value>) -> Option<Value> {
    Bilan::lire(message.get(CHAMP)?).map(|bilan| bilan.json())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_bilan_s_ecrit_et_se_relit() {
        let bilan = Bilan { ms: Some(72_000) };
        assert_eq!(moodix_core::json::ecrire(&bilan.json()), r#"{"ms":72000}"#);
        assert_eq!(Bilan::lire(&bilan.json()), Some(bilan));
        // Celui d'une version d'avant, avec les vitesses du modèle : son temps seul.
        assert_eq!(
            Bilan::lire(&json!({"ms": 4000, "lus": 1760, "ecrits": 58})),
            Some(Bilan { ms: Some(4000) })
        );
    }

    #[test]
    fn seul_un_bilan_bien_forme_est_garde() {
        let message = json!({"role": "assistant", "bilan": {"ms": 4000, "lus": -3, "ecrits": 58.5, "plus": true}});
        assert_eq!(garde(message.as_object().unwrap()), Some(json!({"ms": 4000})));
        for sans in [
            json!({"role": "assistant"}),
            json!({"bilan": {}}),
            json!({"bilan": "non"}),
            json!({"bilan": {"ms": "4"}}),
            json!({"bilan": {"lus": 1760}}),
            json!({"bilan": [1]}),
        ] {
            assert!(garde(sans.as_object().unwrap()).is_none());
        }
    }
}
