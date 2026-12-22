//! Une création ratée faute de mémoire : la taille plus petite que la page propose, gardée à côté du résultat de son
//! appel (message `tool`). Le modèle de chat ne la lit jamais.

use serde_json::{Map, Value, json};

use crate::a_reprendre::{self, Reprise};

/// Le champ du message.
pub const CHAMP: &str = "refaire";
/// Ce qu'un changement peut porter.
const CLES_MAX: usize = 8;
const MOT_MAX: usize = 60;

/// Ce que la conversation garde du résultat d'une création.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Resultat {
    /// Ce que le modèle lit.
    pub contenu: String,
    /// Ce que la page propose (`{mot, change}`).
    pub refaire: Option<Value>,
    /// Pas allée au bout : de quoi la proposer de nouveau.
    pub reprise: Option<Reprise>,
    /// Arrêtée en route : où elle en était.
    pub part: Option<f64>,
    /// Ratée sans rien savoir de ses réglages : ceux que le message garde déjà y restent.
    pub garder: bool,
}

impl From<String> for Resultat {
    fn from(contenu: String) -> Self {
        Resultat {
            contenu,
            ..Resultat::default()
        }
    }
}

impl Resultat {
    /// Le résultat posé dans son message ; celui d'avant n'y laisse rien.
    pub fn poser(&self, message: &mut Map<String, Value>) {
        message.insert("content".into(), json!(self.contenu));
        let mut mettre = |cle: &str, valeur: Option<Value>| match valeur {
            Some(valeur) => {
                message.insert(cle.into(), valeur);
            }
            None => {
                message.shift_remove(cle);
            }
        };
        mettre(CHAMP, self.refaire.clone());
        mettre(a_reprendre::PART, self.part.map(|part| json!(part.clamp(0.0, 1.0))));
        if self.reprise.is_some() || !self.garder {
            mettre(a_reprendre::CHAMP, self.reprise.as_ref().map(Reprise::json));
        }
    }
}

/// Ce qu'un message en garde : un mot court, et des réglages simples ; rien d'autre, ni sur un autre rôle.
pub(crate) fn garde(message: &Map<String, Value>) -> Option<Value> {
    if message.get("role").and_then(Value::as_str) != Some("tool") {
        return None;
    }
    let refaire = message.get(CHAMP)?;
    let mot = refaire
        .get("mot")?
        .as_str()
        .filter(|mot| !mot.is_empty() && mot.chars().count() <= MOT_MAX)?;
    let change = refaire.get("change")?.as_object()?;
    let simple = |valeur: &Value| match valeur {
        Value::Number(_) | Value::Bool(_) => true,
        Value::String(dit) => dit.chars().count() <= MOT_MAX,
        Value::Null | Value::Array(_) | Value::Object(_) => false,
    };
    (!change.is_empty() && change.len() <= CLES_MAX && change.values().all(simple))
        .then(|| json!({ "mot": mot, "change": change }))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_taille_plus_petite_se_garde_sur_le_resultat_seulement() {
        let refaire = json!({ "mot": "768 × 448", "change": { "width": 768, "height": 448, "stage": "draft" } });
        let message = |role: &str, refaire: &Value| {
            json!({ "role": role, "content": "{}", "tool_call_id": "a", "refaire": refaire })
                .as_object()
                .cloned()
                .unwrap_or_default()
        };
        assert_eq!(garde(&message("tool", &refaire)), Some(refaire.clone()));
        assert_eq!(garde(&message("assistant", &refaire)), None);
        for mauvais in [
            json!({ "mot": "", "change": { "width": 1 } }),
            json!({ "mot": "x", "change": {} }),
            json!({ "mot": "x", "change": { "width": [1] } }),
            json!("x"),
        ] {
            assert_eq!(garde(&message("tool", &mauvais)), None, "{mauvais}");
        }
        let mut sien = message("tool", &refaire);
        Resultat::from("fait".to_string()).poser(&mut sien);
        assert_eq!(
            Value::Object(sien),
            json!({ "role": "tool", "content": "fait", "tool_call_id": "a" })
        );
    }
}
