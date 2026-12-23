//! La réflexion du modèle local, en quatre niveaux que la page nomme Instant, Low, Medium et High.
//!
//! Sur le fil et dans un tour gardé, c'est la valeur `thinking` : `false` (Instant), `"low"`, `"medium"`, `true`
//! (High). Les deux bouts sont ceux d'avant, « Off » et « On » : une demande et un tour d'une version d'avant se
//! lisent tels quels, et leur requête au modèle ne change pas d'un caractère. Low et Medium ajoutent seulement un
//! budget de jetons de réflexion, que llama.cpp tient lui-même (`reasoning_budget_tokens`) quel que soit le modèle.
//!
//! La page n'envoie jamais `"retenue"` : c'est le serveur qui fait taire ainsi un passage d'un tour qui réfléchit.

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Value, json};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Reflexion {
    /// Instant : le modèle répond sans réfléchir.
    Aucune,
    /// Low.
    Courte,
    /// Medium.
    Moyenne,
    /// High : il réfléchit autant qu'il veut, comme « On » avant.
    #[default]
    Entiere,
    /// Le modèle ne réfléchit pas, mais sa demande s'écrit comme celle d'un tour qui réfléchit, avec un budget nul. Le
    /// gabarit de Qwen4 dit la réflexion au tout début : coupée par lui, le moteur relirait toute la conversation.
    Retenue,
}

impl Reflexion {
    /// Lue d'une demande ou d'un tour gardé ; ce qui n'est pas un niveau (rien, un mot inconnu) : entière.
    pub fn lue(valeur: Option<&Value>) -> Self {
        match valeur {
            Some(Value::Bool(false)) => Reflexion::Aucune,
            Some(Value::String(mot)) if mot == "low" => Reflexion::Courte,
            Some(Value::String(mot)) if mot == "medium" => Reflexion::Moyenne,
            Some(Value::String(mot)) if mot == "retenue" => Reflexion::Retenue,
            Some(_) | None => Reflexion::Entiere,
        }
    }

    pub fn en_json(self) -> Value {
        match self {
            Reflexion::Aucune => json!(false),
            Reflexion::Courte => json!("low"),
            Reflexion::Moyenne => json!("medium"),
            Reflexion::Entiere => json!(true),
            Reflexion::Retenue => json!("retenue"),
        }
    }

    /// Le gabarit du modèle écrit la demande d'un tour qui réfléchit.
    pub fn reflechit(self) -> bool {
        self != Reflexion::Aucune
    }

    /// Les jetons de réflexion permis pour une réponse de `sortie` jetons au plus ; rien : pas de budget à donner.
    /// La réflexion et la réponse partagent la sortie : le plafond est sa moitié, 2 048 au plus (256 et 1 024 pour
    /// une sortie de 4 096 ou plus, automatique comprise).
    pub fn budget(self, sortie: u64) -> Option<u64> {
        let plafond = (sortie / 2).min(2048);
        match self {
            Reflexion::Courte => Some(plafond / 8),
            Reflexion::Moyenne => Some(plafond / 2),
            Reflexion::Retenue => Some(0),
            Reflexion::Aucune | Reflexion::Entiere => None,
        }
    }
}

/// La réflexion entière (High) d'une réponse que rien ne borne que le contexte : la moitié de la `place` qui reste, que
/// llama.cpp tient lui-même. Sans elle, un modèle qui réfléchit sans fin remplirait tout, et sa réponse n'aurait plus de
/// place. Les autres niveaux ont déjà leur budget.
pub fn borner_l_entiere(charge: &mut Value, place: u64) {
    let reflechit = charge.pointer("/chat_template_kwargs/enable_thinking") == Some(&Value::Bool(true));
    if reflechit && charge.get("reasoning_budget_tokens").is_none() {
        charge["reasoning_budget_tokens"] = json!(place / 2);
    }
}

impl Serialize for Reflexion {
    fn serialize<S: Serializer>(&self, ecrivain: S) -> Result<S::Ok, S::Error> {
        self.en_json().serialize(ecrivain)
    }
}

impl<'de> Deserialize<'de> for Reflexion {
    fn deserialize<D: Deserializer<'de>>(lecteur: D) -> Result<Self, D::Error> {
        Ok(Reflexion::lue(Some(&Value::deserialize(lecteur)?)))
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_quatre_niveaux_se_lisent_et_s_ecrivent_ceux_d_avant_compris() {
        for (valeur, niveau) in [
            (json!(false), Reflexion::Aucune),
            (json!("low"), Reflexion::Courte),
            (json!("medium"), Reflexion::Moyenne),
            (json!(true), Reflexion::Entiere),
            (json!("retenue"), Reflexion::Retenue),
        ] {
            assert_eq!(Reflexion::lue(Some(&valeur)), niveau);
            assert_eq!(niveau.en_json(), valeur);
            assert_eq!(serde_json::to_value(niveau).unwrap(), valeur);
            assert_eq!(serde_json::from_value::<Reflexion>(valeur).unwrap(), niveau);
        }
        // Rien, ou ce qui n'est pas un niveau : entière, comme « On » avant.
        for autre in [json!(null), json!("high"), json!("zorglub"), json!(1)] {
            assert_eq!(Reflexion::lue(Some(&autre)), Reflexion::Entiere, "{autre}");
        }
        assert_eq!(Reflexion::lue(None), Reflexion::Entiere);
        assert_eq!(Reflexion::default(), Reflexion::Entiere);
        assert!(!Reflexion::Aucune.reflechit() && Reflexion::Courte.reflechit());
    }

    #[test]
    fn la_reflexion_entiere_ne_prend_que_la_moitie_de_la_place_les_autres_gardent_la_leur() {
        let charge = |kwargs: Value, budget: Option<u64>| {
            let mut charge = json!({ "chat_template_kwargs": kwargs });
            if let Some(budget) = budget {
                charge["reasoning_budget_tokens"] = json!(budget);
            }
            borner_l_entiere(&mut charge, 20_000);
            charge.get("reasoning_budget_tokens").and_then(Value::as_u64)
        };
        assert_eq!(charge(json!({ "enable_thinking": true }), None), Some(10_000));
        assert_eq!(charge(json!({ "enable_thinking": true }), Some(256)), Some(256));
        assert_eq!(charge(json!({ "enable_thinking": true }), Some(0)), Some(0));
        assert_eq!(charge(json!({ "enable_thinking": false }), None), None);
    }

    #[test]
    fn low_et_medium_ont_un_budget_les_deux_bouts_n_en_ont_pas() {
        assert_eq!(Reflexion::Courte.budget(4096), Some(256));
        assert_eq!(Reflexion::Moyenne.budget(4096), Some(1024));
        assert_eq!(Reflexion::Courte.budget(32_768), Some(256));
        assert_eq!(Reflexion::Moyenne.budget(1024), Some(256));
        assert_eq!(Reflexion::Aucune.budget(4096), None);
        assert_eq!(Reflexion::Entiere.budget(4096), None);
        assert_eq!(Reflexion::Retenue.budget(4096), Some(0));
    }
}
