//! Les appels d'outil d'une réponse, reçus par morceaux (`collectToolCalls`, `firstWholeCall`, `unreadAnswer` de
//! lib/tool-runtime.mjs).

use std::collections::BTreeMap;

use serde_json::{Value, json};

use moodix_agent::json::lire;
use moodix_core::{Code, Probleme};
use moodix_store::messages::{APPELS_MAX, ARGUMENTS_MAX};

/// Un appel en train d'arriver.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Appel {
    pub id: String,
    pub nom: String,
    pub arguments: String,
}

impl Appel {
    /// `{id, type: "function", function: {name, arguments}}`.
    pub fn json(&self) -> Value {
        json!({"id": self.id, "type": "function", "function": {"name": self.nom, "arguments": self.arguments}})
    }
}

/// Un service qui numérote ses appels depuis zéro à chaque réponse redonne un identifiant déjà pris dans la
/// conversation : ici, chacun a le sien dès qu'il est lu, celui que `moodix_store::messages::appels_uniques` lui donnait
/// déjà dans la demande au modèle.
pub fn distinguer(appels: &mut [Appel], messages: &[Value]) {
    let pris: std::collections::HashSet<&str> = messages
        .iter()
        .filter_map(|message| message.get("tool_calls").and_then(Value::as_array))
        .flatten()
        .filter_map(|appel| appel.get("id").and_then(Value::as_str))
        .collect();
    for appel in appels {
        let origine = appel.id.clone();
        for n in 2.. {
            if !pris.contains(appel.id.as_str()) {
                break;
            }
            let suffixe = format!("_{n}");
            let garde = 128usize.saturating_sub(suffixe.len());
            appel.id = format!("{}{suffixe}", moodix_store::texte::debut(&origine, garde));
        }
    }
}

/// Ajoute les morceaux d'appels d'un `delta` (`collectToolCalls`). Les appels au-delà de `APPELS_MAX` ne sont pas
/// faits : seul leur nom est retenu, par rang (`en_trop`), pour le dire au modèle.
pub fn recueillir(
    appels: &mut Vec<Appel>,
    en_trop: &mut BTreeMap<usize, String>,
    delta: &Value,
) -> Result<(), Probleme> {
    let Some(parties) = delta.get("tool_calls").and_then(Value::as_array) else {
        return Ok(());
    };
    for partie in parties {
        let rang = partie
            .get("index")
            .and_then(Value::as_u64)
            .and_then(|rang| usize::try_from(rang).ok())
            .ok_or_else(|| Probleme::new(Code::BoucleAppelInvalide))?;
        let fonction = partie.get("function");
        let nom = fonction.and_then(|f| f.get("name")).and_then(Value::as_str);
        if rang >= APPELS_MAX {
            en_trop.entry(rang).or_default().push_str(nom.unwrap_or_default());
            continue;
        }
        if appels.len() <= rang {
            appels.resize(rang + 1, Appel::default());
        }
        let appel = &mut appels[rang];
        if let Some(id) = partie.get("id").and_then(Value::as_str).filter(|id| !id.is_empty()) {
            appel.id = id.to_string();
        }
        if let Some(nom) = nom {
            appel.nom.push_str(nom);
        }
        if let Some(arguments) = fonction.and_then(|f| f.get("arguments")).and_then(Value::as_str) {
            appel.arguments.push_str(arguments);
        }
        if moodix_store::js::longueur(&appel.arguments) > ARGUMENTS_MAX {
            return Err(Probleme::new(Code::BoucleArgumentsTropLongs));
        }
    }
    Ok(())
}

/// Le premier appel, quand il est entier : un nom, et des arguments qui sont un objet JSON (`firstWholeCall`).
pub fn premier_entier(appels: &[Appel]) -> Option<&Appel> {
    let appel = appels.first()?;
    if appel.nom.is_empty() {
        return None;
    }
    lire(&appel.arguments).filter(Value::is_object).map(|_| appel)
}

/// Ce que llama.cpp répond quand il ne sait pas relire ce que son modèle a écrit (`unreadAnswer`) :
/// « Failed to parse input at pos 693 ».
pub fn reponse_illisible(message: &str) -> bool {
    let Some(reste) = message.strip_prefix("Failed to parse input at pos ") else {
        return false;
    };
    reste.chars().next().is_some_and(|c| c.is_ascii_digit())
}

/// Un identifiant d'appel fait par l'application : `call_` et 24 hexadécimaux.
pub fn nouvel_id() -> String {
    let id = uuid::Uuid::new_v4().simple().to_string();
    format!("call_{}", &id[..24])
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_identifiant_deja_pris_dans_la_conversation_est_distingue_comme_dans_la_demande() {
        let appel = |id: &str| Appel {
            id: id.into(),
            nom: "read".into(),
            arguments: "{}".into(),
        };
        let mut messages = vec![json!({"role": "user", "content": "Lis."})];
        let mut redonnes = messages.clone();
        for attendu in ["call_0", "call_0_2", "call_0_3"] {
            let mut appels = [appel("call_0"), appel("libre")];
            distinguer(&mut appels, &messages);
            assert_eq!((appels[0].id.as_str(), appels[1].id.as_str()), (attendu, "libre"));
            messages.push(json!({"role": "assistant", "content": "", "tool_calls": [appels[0].json()]}));
            redonnes.push(json!({"role": "assistant", "content": "", "tool_calls": [appel("call_0").json()]}));
        }
        // Ce qui part au modèle est ce qu'il recevait.
        assert_eq!(moodix_store::messages::appels_uniques(&redonnes), messages);
        assert_eq!(moodix_store::messages::appels_uniques(&messages), messages);
    }

    #[test]
    fn les_morceaux_s_assemblent_et_le_premier_entier_se_lit() {
        let mut appels = Vec::new();
        let mut en_trop = BTreeMap::new();
        recueillir(
            &mut appels,
            &mut en_trop,
            &json!({"tool_calls": [{"index": 0, "id": "c1", "function": {"name": "create_", "arguments": "{\"pro"}}]}),
        )
        .expect("lu");
        assert_eq!(premier_entier(&appels), None);
        recueillir(
            &mut appels,
            &mut en_trop,
            &json!({"tool_calls": [{"index": 0, "function": {"name": "image", "arguments": "mpt\":\"x\"}"}}]}),
        )
        .expect("lu");
        let premier = premier_entier(&appels).expect("entier");
        assert_eq!(premier.nom, "create_image");
        assert_eq!(premier.id, "c1");
        assert!(recueillir(&mut appels, &mut en_trop, &json!({"tool_calls": [{"index": -1}]})).is_err());
        assert!(recueillir(&mut appels, &mut en_trop, &json!({"tool_calls": [{}]})).is_err());
        // Au-delà du plafond, la réponse continue : le nom de l'appel est retenu, pas l'appel.
        for nom in ["re", "ad"] {
            let delta = json!({"tool_calls": [{"index": APPELS_MAX, "function": {"name": nom, "arguments": "{}"}}]});
            recueillir(&mut appels, &mut en_trop, &delta).expect("lu");
        }
        assert_eq!(appels.len(), 1);
        assert_eq!(en_trop, BTreeMap::from([(APPELS_MAX, "read".to_string())]));
        assert!(reponse_illisible("Failed to parse input at pos 693: …"));
        assert!(!reponse_illisible("Failed to parse input at pos x"));
        assert_eq!(nouvel_id().len(), 29);
    }
}
