//! Le bilan d'un tour de conversation, gardé avec le dernier message de Moodix du tour (son champ `bilan`) : ce que
//! la réponse a pris de temps, et les vitesses du modèle quand son moteur les dit. `moodix-boucle` le fait à la fin du
//! tour ; comme les étapes, il ne part jamais au modèle.

use serde_json::{Map, Value};

/// Le champ d'un message de Moodix où le bilan de son tour est gardé.
pub const CHAMP: &str = "bilan";

/// Ce qu'un tour a pris.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Bilan {
    /// Ce que la réponse a duré, en millisecondes, sans le temps passé à attendre l'utilisateur.
    pub ms: Option<u64>,
    /// Les jetons lus par seconde (le texte envoyé au modèle), quand le moteur le dit.
    pub lus: Option<u64>,
    /// Les jetons écrits par seconde (sa réponse), quand le moteur le dit.
    pub ecrits: Option<u64>,
}

impl Bilan {
    /// Rien n'est su de ce tour.
    pub fn vide(&self) -> bool {
        self.ms.is_none() && self.lus.is_none() && self.ecrits.is_none()
    }

    /// Tel qu'il est gardé : `{ms, lus, ecrits}`, chacun seulement quand il est su.
    pub fn json(&self) -> Value {
        let mut objet = Map::new();
        for (cle, valeur) in [("ms", self.ms), ("lus", self.lus), ("ecrits", self.ecrits)] {
            if let Some(valeur) = valeur {
                objet.insert(cle.into(), Value::from(valeur));
            }
        }
        Value::Object(objet)
    }

    /// Relu ; rien quand il n'a pas cette forme ou ne dit rien.
    pub fn lire(valeur: &Value) -> Option<Bilan> {
        let objet = valeur.as_object()?;
        let bilan = Bilan {
            ms: objet.get("ms").and_then(Value::as_u64),
            lus: objet.get("lus").and_then(Value::as_u64),
            ecrits: objet.get("ecrits").and_then(Value::as_u64),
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
    use serde_json::json;

    #[test]
    fn un_bilan_s_ecrit_et_se_relit_avec_ce_qui_est_su() {
        let entier = Bilan {
            ms: Some(72_000),
            lus: Some(1760),
            ecrits: Some(58),
        };
        assert_eq!(
            moodix_core::json::ecrire(&entier.json()),
            r#"{"ms":72000,"lus":1760,"ecrits":58}"#
        );
        assert_eq!(Bilan::lire(&entier.json()), Some(entier));
        // Un service distant ne dit pas ses vitesses : le temps seul.
        let temps = Bilan {
            ms: Some(4000),
            ..Bilan::default()
        };
        assert_eq!(moodix_core::json::ecrire(&temps.json()), r#"{"ms":4000}"#);
        assert_eq!(Bilan::lire(&temps.json()), Some(temps));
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
            json!({"bilan": [1]}),
        ] {
            assert!(garde(sans.as_object().unwrap()).is_none());
        }
    }
}
