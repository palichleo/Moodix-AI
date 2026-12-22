//! Deux réglages d'un LLM, facultatifs : sans eux (« Automatique »), Moodix choisit. Un choix de l'utilisateur est
//! suivi tel quel, ou dit quand il ne peut pas l'être.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::moe::TypeContexte;

/// « Mémoire de la conversation » : avec combien de bits elle est gardée.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Conversation {
    #[default]
    Auto,
    F16,
    Q8,
    Q4,
}

impl Conversation {
    /// Le type demandé à llama.cpp ; rien : à Moodix de choisir.
    pub fn genre(self) -> Option<TypeContexte> {
        match self {
            Conversation::Auto => None,
            Conversation::F16 => Some(TypeContexte::F16),
            Conversation::Q8 => Some(TypeContexte::Q8_0),
            Conversation::Q4 => Some(TypeContexte::Q4_0),
        }
    }
}

/// « Deviner les mots suivants (MTP) », avec la tête que certains modèles ont pour cela.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mtp {
    /// Essayé un lancement sur deux, puis gardé s'il fait gagner du temps ici (`llama::devine`).
    #[default]
    Auto,
    Always,
    Never,
}

/// Les deux, tels que `config.json` et `models.json` les gardent : absents quand ils sont automatiques.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    #[serde(skip_serializing_if = "automatique")]
    pub kv_cache: Conversation,
    #[serde(skip_serializing_if = "automatique")]
    pub mtp: Mtp,
}

fn automatique<T: Default + PartialEq>(valeur: &T) -> bool {
    *valeur == T::default()
}

/// Les noms de ces réglages.
pub const CLES: [&str; 2] = ["kvCache", "mtp"];

impl Options {
    /// Ceux de `objet` : une valeur inconnue y est automatique, sans gêner l'autre.
    pub fn relire(objet: &Map<String, Value>) -> Options {
        let lire = |cle: &str| objet.get(cle).cloned().unwrap_or_default();
        Options {
            kv_cache: serde_json::from_value(lire(CLES[0])).unwrap_or_default(),
            mtp: serde_json::from_value(lire(CLES[1])).unwrap_or_default(),
        }
    }

    /// Les deux, « auto » compris : dit à qui garde la valeur d'avant quand rien n'est dit.
    pub fn explicites(self) -> Map<String, Value> {
        [
            (CLES[0].to_string(), serde_json::json!(self.kv_cache)),
            (CLES[1].to_string(), serde_json::json!(self.mtp)),
        ]
        .into_iter()
        .collect()
    }

    /// Ceux que la page envoie ; un réglage qu'elle n'envoie pas garde sa valeur d'`avant`. Le nom de celui dont la
    /// valeur n'existe pas, sinon.
    pub fn recevoir(objet: &Map<String, Value>, avant: Options) -> Result<Options, &'static str> {
        fn un<T: for<'de> Deserialize<'de>>(
            objet: &Map<String, Value>,
            cle: &'static str,
            avant: T,
        ) -> Result<T, &'static str> {
            match objet.get(cle) {
                None | Some(Value::Null) => Ok(avant),
                Some(donne) => serde_json::from_value(donne.clone()).map_err(|_| cle),
            }
        }
        Ok(Options {
            kv_cache: un(objet, CLES[0], avant.kv_cache)?,
            mtp: un(objet, CLES[1], avant.mtp)?,
        })
    }
}

#[cfg(test)]
mod essais {
    use serde_json::json;

    use super::*;

    #[test]
    fn un_reglage_absent_reste_et_un_reglage_abime_ne_gene_pas_l_autre() {
        let objet = |valeur: Value| valeur.as_object().cloned().unwrap();
        let q8 = Options {
            kv_cache: Conversation::Q8,
            mtp: Mtp::Always,
        };
        assert_eq!(json!(q8), json!({ "kvCache": "q8", "mtp": "always" }));
        assert_eq!(json!(Options::default()), json!({}));
        assert_eq!(Options::relire(&objet(json!(q8))), q8);
        assert_eq!(
            Options::relire(&objet(json!({ "kvCache": 3, "mtp": "always" }))),
            Options {
                mtp: Mtp::Always,
                ..Options::default()
            }
        );
        assert_eq!(Options::recevoir(&objet(json!({ "contextSize": 1 })), q8), Ok(q8));
        assert_eq!(
            Options::recevoir(&objet(json!({ "kvCache": "auto" })), q8),
            Ok(Options {
                kv_cache: Conversation::Auto,
                ..q8
            })
        );
        assert_eq!(Options::recevoir(&objet(json!({ "mtp": "oui" })), q8), Err("mtp"));
    }
}
