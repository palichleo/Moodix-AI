//! Les réglages facultatifs d'un LLM : sans eux (« Automatique »), Moodix choisit. Un choix de l'utilisateur est
//! suivi tel quel, ou dit quand il ne peut pas l'être.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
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

/// « Deviner les mots suivants (MTP) », avec la tête que certains modèles ont pour cela, ou le fichier DFLASH posé à
/// côté d'eux.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mtp {
    /// Un fichier DFLASH sert d'office, une tête MTP s'essaie un lancement sur deux ; gardé s'il fait gagner du temps ici
    /// (`llama::devine`).
    #[default]
    Auto,
    Always,
    Never,
}

/// « Température » : la part de hasard de ses réponses. Elle part avec chaque demande : la changer ne rouvre pas le modèle.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Temperature {
    /// Celle que Moodix prend pour lui (`profils::temperature_automatique`).
    #[default]
    Auto,
    /// En centièmes, `MAX` au plus.
    Choisie(u16),
}

impl Temperature {
    /// 2, en centièmes.
    pub const MAX: u16 = 200;

    /// Celle que l'utilisateur a choisie, telle qu'elle part au modèle ; rien : à Moodix de choisir.
    pub fn valeur(self) -> Option<f64> {
        match self {
            Temperature::Auto => None,
            Temperature::Choisie(centiemes) => Some(f64::from(centiemes) / 100.0),
        }
    }
}

impl Serialize for Temperature {
    fn serialize<S: Serializer>(&self, vers: S) -> Result<S::Ok, S::Error> {
        match self.valeur() {
            None => vers.serialize_str("auto"),
            Some(valeur) => vers.serialize_f64(valeur),
        }
    }
}

impl<'de> Deserialize<'de> for Temperature {
    fn deserialize<D: Deserializer<'de>>(depuis: D) -> Result<Self, D::Error> {
        let lue = Value::deserialize(depuis)?;
        if lue == "auto" {
            return Ok(Temperature::Auto);
        }
        lue.as_f64()
            .map(|valeur| (valeur * 100.0).round())
            .filter(|centiemes| (0.0..=f64::from(Temperature::MAX)).contains(centiemes))
            .map(|centiemes| Temperature::Choisie(centiemes as u16))
            .ok_or_else(|| D::Error::custom("une température va de 0 à 2"))
    }
}

/// Tous, tels que `config.json` et `models.json` les gardent : absents quand ils sont automatiques.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    #[serde(skip_serializing_if = "automatique")]
    pub kv_cache: Conversation,
    #[serde(skip_serializing_if = "automatique")]
    pub mtp: Mtp,
    #[serde(skip_serializing_if = "automatique")]
    pub temperature: Temperature,
}

fn automatique<T: Default + PartialEq>(valeur: &T) -> bool {
    *valeur == T::default()
}

/// Les noms de ces réglages.
pub const CLES: [&str; 3] = ["kvCache", "mtp", "temperature"];

impl Options {
    /// Ceux que son lancement lit : la température, qui part avec chaque demande, n'en est pas.
    pub fn du_lancement(self) -> Options {
        Options {
            temperature: Temperature::Auto,
            ..self
        }
    }

    /// Ceux de `objet` : une valeur inconnue y est automatique, sans gêner les autres.
    pub fn relire(objet: &Map<String, Value>) -> Options {
        let lire = |cle: &str| objet.get(cle).cloned().unwrap_or_default();
        Options {
            kv_cache: serde_json::from_value(lire(CLES[0])).unwrap_or_default(),
            mtp: serde_json::from_value(lire(CLES[1])).unwrap_or_default(),
            temperature: serde_json::from_value(lire(CLES[2])).unwrap_or_default(),
        }
    }

    /// Tous, « auto » compris : dit à qui garde la valeur d'avant quand rien n'est dit.
    pub fn explicites(self) -> Map<String, Value> {
        [
            (CLES[0].to_string(), serde_json::json!(self.kv_cache)),
            (CLES[1].to_string(), serde_json::json!(self.mtp)),
            (CLES[2].to_string(), serde_json::json!(self.temperature)),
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
            temperature: un(objet, CLES[2], avant.temperature)?,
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
            ..Options::default()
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

    #[test]
    fn la_temperature_se_garde_au_centieme_et_zero_n_est_pas_automatique() {
        let objet = |valeur: Value| valeur.as_object().cloned().unwrap();
        let choisie = |centiemes| Options {
            temperature: Temperature::Choisie(centiemes),
            ..Options::default()
        };
        for (ecrite, centiemes) in [
            (json!(0), 0),
            (json!(0.7), 70),
            (json!(0.15), 15),
            (json!(1), 100),
            (json!(2), 200),
        ] {
            let lue = Options::recevoir(&objet(json!({ "temperature": ecrite })), Options::default()).unwrap();
            assert_eq!(lue, choisie(centiemes), "{ecrite}");
            // Gardée, relue, dite à la page : la même.
            assert_eq!(Options::relire(&objet(json!(lue))), lue);
            assert_eq!(lue.explicites()["temperature"].as_f64(), ecrite.as_f64());
        }
        for refusee in [json!(-0.1), json!(2.01), json!("chaude"), json!([0.7]), json!(true)] {
            let objet = objet(json!({ "temperature": refusee }));
            assert_eq!(Options::recevoir(&objet, choisie(70)), Err("temperature"), "{refusee}");
            assert_eq!(Options::relire(&objet), Options::default(), "{refusee}");
        }
        // Absente, elle reste ; « auto » la rend à Moodix, et rien n'en est gardé.
        assert_eq!(Options::recevoir(&objet(json!({})), choisie(70)), Ok(choisie(70)));
        let rendue = Options::recevoir(&objet(json!({ "temperature": "auto" })), choisie(70)).unwrap();
        assert_eq!(json!(rendue), json!({}));
        assert_eq!(rendue.explicites()["temperature"], "auto");
        assert_eq!(choisie(70).du_lancement(), Options::default());
    }
}
