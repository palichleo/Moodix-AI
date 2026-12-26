//! La réflexion du modèle local, en quatre niveaux que la page nomme Instant, Low, Medium et High.
//!
//! Sur le fil et dans un tour gardé, c'est la valeur `thinking` : `false` (Instant), `"low"`, `"medium"`, `true`
//! (High). Les deux bouts sont ceux d'avant, « Off » et « On » : une demande et un tour d'une version d'avant se
//! lisent tels quels, et leur requête au modèle ne change pas d'un caractère. Low et Medium ajoutent seulement un
//! budget de jetons de réflexion, que llama.cpp tient lui-même (`reasoning_budget_tokens`) quel que soit le modèle.
//!
//! La page n'envoie jamais `"retenue"` : c'est le serveur qui fait taire ainsi un passage d'un tour qui réfléchit.

use axolithe_models::effort::{Effort, Voulue};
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

/// La réflexion dite à un modèle dont le gabarit n'écoute que `reasoning_effort` (`Effort`), dans `corps`, écrit pour
/// `enable_thinking`. `tour` : le niveau de son tour (rien : une demande hors d'un tour).
///
/// Ce gabarit écrit le mot au début de la demande : en changer ferait relire toute la conversation. Tous les passages d'un
/// tour gardent donc celui de son niveau, muets et sous-agents compris. Une réflexion coupée l'est par son mot s'il en a un,
/// sinon par un budget nul, qui ne change rien au texte.
pub fn dire_l_effort(corps: &mut Value, effort: &Effort, tour: Option<Reflexion>) {
    let Some(options) = corps.get_mut("chat_template_kwargs").and_then(Value::as_object_mut) else {
        return;
    };
    let coupee = options.get("enable_thinking") == Some(&Value::Bool(false));
    let voulue = match tour {
        Some(Reflexion::Aucune) => Voulue::Aucune,
        Some(Reflexion::Courte) => Voulue::Low,
        Some(Reflexion::Moyenne) => Voulue::Medium,
        Some(Reflexion::Entiere | Reflexion::Retenue) => Voulue::High,
        None if coupee => Voulue::Aucune,
        None => Voulue::High,
    };
    let muet = effort.muet().filter(|_| coupee);
    if let Some(mot) = muet.or_else(|| effort.mot(voulue)) {
        options.insert("reasoning_effort".into(), json!(mot));
    }
    if coupee && muet.is_none() {
        corps["reasoning_budget_tokens"] = json!(0);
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
    fn un_mot_qui_coupe_la_reflexion_ne_sert_qu_a_la_couper() {
        let effort = |siens: &[&str]| {
            let mots = axolithe_models::effort::MOTS.map(|mot| siens.contains(&mot).then(|| mot.to_string()));
            Effort::d_apres("", None, &mots, serde_json::Map::new()).unwrap()
        };
        let dit = |effort: &Effort, pense: bool, tour: Option<Reflexion>| {
            let mut corps = json!({ "chat_template_kwargs": { "enable_thinking": pense } });
            dire_l_effort(&mut corps, effort, tour);
            let mot = corps["chat_template_kwargs"]["reasoning_effort"]
                .as_str()
                .unwrap()
                .to_string();
            (mot, corps.get("reasoning_budget_tokens").and_then(Value::as_u64))
        };
        // Coupée au milieu d'un tour qui réfléchit : par son mot quand il en a un, sinon par le budget, le début inchangé.
        let (avec, sans) = (effort(&["none", "low", "high"]), effort(&["low", "high"]));
        assert_eq!(dit(&avec, false, Some(Reflexion::Entiere)), ("none".into(), None));
        assert_eq!(dit(&sans, false, Some(Reflexion::Entiere)), ("high".into(), Some(0)));
        assert_eq!(dit(&avec, true, Some(Reflexion::Courte)), ("low".into(), None));
        // Hors d'un tour : un titre, un prompt du Studio.
        assert_eq!(dit(&sans, false, None), ("low".into(), Some(0)));
        // Une demande qui ne dit rien au gabarit reste telle quelle.
        let mut muette = json!({ "messages": [] });
        dire_l_effort(&mut muette, &sans, None);
        assert_eq!(muette, json!({ "messages": [] }));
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
