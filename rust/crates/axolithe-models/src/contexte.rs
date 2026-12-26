//! Le contexte d'un LLM local : ses bornes, les mêmes pour tous les modèles, et le plus grand que chaque modèle dit
//! accepter. Tout ce qui vérifie ou relit un contexte les prend ici.

use axolithe_core::{Code, Probleme};
use serde_json::{Value, json};

use crate::gguf::Entete;
use crate::placement::milliers;

/// Le plus petit contexte, et celui d'un LLM jamais réglé : les outils du chat pèsent à eux seuls près de 9 K.
pub const MIN: u32 = 32_768;
/// Le plus grand contexte, pour un modèle qui ne dit pas le sien.
pub const MAX: u32 = 1_048_576;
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

/// Le refus d'un contexte hors des bornes de tous les LLM, qui les dit.
pub fn hors_bornes(code: Code) -> Probleme {
    Probleme::new(code)
        .avec("min", milliers(f64::from(MIN)))
        .avec("max", milliers(f64::from(MAX)))
}

/// Le plus grand contexte que le modèle dit accepter (`<architecture>.context_length` de son en-tête) ; rien quand
/// il ne le dit pas.
pub fn du_modele(entete: &Entete) -> Option<u64> {
    entete
        .metadonnees
        .get(&format!("{}.context_length", entete.architecture))
        .and_then(Value::as_u64)
        .filter(|jetons| *jetons > 0)
}

/// Le plus grand contexte permis à un modèle : le sien, tenu dans les bornes de tous (un modèle qui dit moins que le
/// minimum garde ce minimum) ; celui de tous quand il ne dit rien.
pub fn plafond(du_modele: Option<u64>) -> u32 {
    match du_modele {
        Some(jetons) => u32::try_from(jetons).unwrap_or(MAX).clamp(MIN, MAX),
        None => MAX,
    }
}

/// Le contexte demandé pour un modèle : refusé au-delà de son plafond, qui est dit.
pub fn verifier(demande: u32, du_modele: Option<u64>) -> Result<(), Probleme> {
    let plafond = plafond(du_modele);
    if demande > plafond {
        return Err(Probleme::new(Code::LlmHorsContexte).avec("max", milliers(f64::from(plafond))));
    }
    Ok(())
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

    fn entete(metadonnees: Value) -> Entete {
        Entete {
            architecture: "qwen4exp".into(),
            metadonnees: metadonnees.as_object().cloned().unwrap_or_default(),
            taille: 0,
        }
    }

    #[test]
    fn le_plafond_d_un_modele_est_celui_de_son_en_tete_dans_les_bornes_de_tous() {
        let dit = |metadonnees: Value| du_modele(&entete(metadonnees));
        assert_eq!(dit(json!({ "qwen4exp.context_length": 131_072 })), Some(131_072));
        // Celui d'une autre architecture, un mot, zéro : il ne le dit pas.
        for muet in [
            json!({}),
            json!({ "llama.context_length": 131_072 }),
            json!({ "qwen4exp.context_length": "131072" }),
            json!({ "qwen4exp.context_length": 0 }),
        ] {
            assert_eq!(dit(muet.clone()), None, "{muet}");
        }
        assert_eq!(plafond(Some(131_072)), 131_072);
        assert_eq!(plafond(Some(128_000)), 128_000);
        assert_eq!(plafond(None), MAX);
        // Un modèle qui dit moins que le minimum de tous, ou plus que leur maximum.
        assert_eq!(plafond(Some(8192)), MIN);
        assert_eq!(plafond(Some(4_194_304)), MAX);
        assert_eq!(plafond(Some(u64::MAX)), MAX);
    }

    #[test]
    fn un_contexte_au_dela_du_plafond_du_modele_est_refuse_et_le_plafond_est_dit() {
        assert!(verifier(131_072, Some(131_072)).is_ok());
        assert!(verifier(32_768, Some(8192)).is_ok());
        assert!(verifier(MAX, None).is_ok());
        assert_eq!(
            verifier(262_144, Some(131_072)).unwrap_err().texte(),
            "Hors contexte : ce modèle accepte au plus 131\u{202F}072 tokens."
        );
        assert_eq!(
            verifier(65_536, Some(8192)).unwrap_err().texte(),
            "Hors contexte : ce modèle accepte au plus 32\u{202F}768 tokens."
        );
        assert_eq!(
            hors_bornes(Code::LlmContexteHorsBornes).texte(),
            "Le contexte doit être compris entre 32\u{202F}768 et 1\u{202F}048\u{202F}576 tokens."
        );
    }
}
