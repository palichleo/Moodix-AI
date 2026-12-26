//! Un appel d'outil relu : ce que le modèle a demandé et ce qu'il en a lu. Le tour vivant tient les siens, à jour dès
//! que l'appel finit et même quand rien n'est gardé ; les autres se relisent dans la conversation.

use std::collections::HashMap;

use serde_json::{Value, json};

/// Un appel, son nom, ses arguments (le JSON que la conversation garde), et ce que le modèle en a lu ; rien tant qu'il
/// n'a rien lu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Relu {
    pub nom: String,
    pub arguments: String,
    pub resultat: Option<String>,
}

impl Relu {
    fn depuis(appel: &Value) -> Option<(String, Relu)> {
        let texte = |chemin: &str| Some(appel.pointer(chemin)?.as_str()?.to_string());
        Some((
            texte("/id")?,
            Relu {
                nom: texte("/function/name")?,
                arguments: texte("/function/arguments")?,
                resultat: None,
            },
        ))
    }

    pub fn json(&self) -> Value {
        json!({"nom": self.nom, "arguments": self.arguments, "resultat": self.resultat})
    }
}

/// Les appels d'un tour vivant, par identifiant.
#[derive(Debug, Default)]
pub struct Appels(HashMap<String, Relu>);

impl Appels {
    /// Des appels que le modèle vient de faire.
    pub fn faits(&mut self, appels: &[Value]) {
        self.0.extend(appels.iter().filter_map(Relu::depuis));
    }

    /// Ce que le modèle lit de l'appel `id` ; un appel d'un autre tour est laissé.
    pub fn resultat(&mut self, id: &str, contenu: &str) {
        if let Some(relu) = self.0.get_mut(id) {
            relu.resultat = Some(contenu.to_string());
        }
    }

    pub fn lire(&self, id: &str) -> Option<Relu> {
        self.0.get(id).cloned()
    }
}

/// L'appel `id` d'une conversation gardée ; deux du même nom (une conversation d'avant) : le dernier.
pub fn dans(messages: &[Value], id: &str) -> Option<Relu> {
    let mut trouve = None;
    for message in messages {
        let appels = message.get("tool_calls").and_then(Value::as_array);
        for appel in appels.into_iter().flatten() {
            if let Some((_, relu)) = Relu::depuis(appel).filter(|(sien, _)| sien == id) {
                trouve = Some(relu);
            }
        }
        if message["role"] == "tool"
            && message["tool_call_id"] == id
            && let Some(relu) = &mut trouve
        {
            relu.resultat = message["content"].as_str().map(str::to_string);
        }
    }
    trouve
}

#[cfg(test)]
mod essais {
    use super::*;

    fn appel(id: &str, arguments: &str) -> Value {
        json!({"id": id, "type": "function", "function": {"name": "shell", "arguments": arguments}})
    }

    #[test]
    fn un_appel_se_relit_vivant_puis_dans_sa_conversation() {
        let mut vivants = Appels::default();
        vivants.faits(&[appel("a", r#"{"command":"ls"}"#), appel("b", "{}")]);
        assert_eq!(
            vivants.lire("a").unwrap().json(),
            json!({"nom": "shell", "arguments": r#"{"command":"ls"}"#, "resultat": null})
        );
        vivants.resultat("a", "x.png");
        vivants.resultat("inconnu", "rien");
        assert_eq!(vivants.lire("a").unwrap().resultat.as_deref(), Some("x.png"));
        assert_eq!(vivants.lire("inconnu"), None);
        let messages = [
            json!({"role": "assistant", "content": "", "tool_calls": [appel("a", "{\"n\":1}"), appel("b", "{}")]}),
            json!({"role": "tool", "tool_call_id": "a", "content": "un"}),
            json!({"role": "user", "content": "Encore."}),
            json!({"role": "assistant", "content": "", "tool_calls": [appel("a", "{\"n\":2}")]}),
            json!({"role": "tool", "tool_call_id": "a", "content": "deux"}),
        ];
        let relu = dans(&messages, "a").unwrap();
        assert_eq!(
            (relu.arguments.as_str(), relu.resultat.as_deref()),
            ("{\"n\":2}", Some("deux"))
        );
        assert_eq!(dans(&messages, "b").unwrap().resultat, None);
        assert_eq!(dans(&messages, "c"), None);
    }
}
