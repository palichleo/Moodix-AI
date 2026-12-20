//! Le contexte d'un LLM local : ses bornes, les mêmes pour tous les modèles. Tout ce qui vérifie ou relit un contexte
//! les prend ici.

use serde_json::{Value, json};

/// Le plus petit contexte, et celui d'un LLM jamais réglé : les outils du chat pèsent à eux seuls près de 9 K.
pub const MIN: u32 = 32_768;
pub const MAX: u32 = 262_144;
/// Le plus petit contexte que les versions d'avant gardaient.
const ANCIEN_MIN: f64 = 1024.0;

/// Un contexte gardé par une version d'avant : sous le minimum d'aujourd'hui, il y est monté. Tout autre est rendu
/// tel quel, valide ou non.
pub fn releve(garde: Option<&Value>) -> Value {
    match garde.and_then(Value::as_f64) {
        Some(jetons) if jetons.fract() == 0.0 && (ANCIEN_MIN..f64::from(MIN)).contains(&jetons) => json!(MIN),
        Some(_) | None => garde.cloned().unwrap_or(Value::Null),
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_contexte_d_avant_monte_au_minimum_les_autres_ne_bougent_pas() {
        for ancien in [json!(1024), json!(8192), json!(16384.0), json!(32767)] {
            assert_eq!(releve(Some(&ancien)), json!(MIN), "{ancien}");
        }
        for garde in [
            json!(32768),
            json!(65536),
            json!(262_144),
            json!(512),
            json!(8192.5),
            json!("8192"),
            Value::Null,
        ] {
            assert_eq!(releve(Some(&garde)), garde, "{garde}");
        }
        assert_eq!(releve(None), Value::Null);
    }
}
