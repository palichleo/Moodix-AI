//! Un appel refait à l'identique n'est pas relancé (Agentix, `session/execute.rs`) : le troisième appel identique de
//! suite, création comme outil d'agent, n'est pas fait, et le modèle lit pourquoi, mot pour mot. Tout autre appel
//! entre deux remet le compte à un. Les outils ne lui sont jamais retirés pour autant.

use std::hash::{DefaultHasher, Hash, Hasher};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Le dernier appel du tour et combien de fois de suite il a été fait, gardé avec ses compteurs.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Repete {
    /// L'empreinte de l'appel : son outil et ses arguments, clés rangées.
    pub empreinte: u64,
    pub fois: u32,
}

impl Repete {
    /// Aucun appel compté encore.
    pub fn vide(&self) -> bool {
        self.fois == 0
    }

    /// Compte l'appel `outil(arguments)` ; quand il ne doit pas être fait, l'erreur que le modèle lit à sa place.
    pub fn compter(&mut self, outil: &str, arguments: &str) -> Option<String> {
        let empreinte = empreinte(outil, arguments);
        self.fois = if self.fois > 0 && empreinte == self.empreinte {
            self.fois + 1
        } else {
            1
        };
        self.empreinte = empreinte;
        (self.fois > 2).then(|| {
            format!(
                "Error: this exact {outil} call was just made {} times in a row and was not run again. Its result is above. Take a different action or give your answer.",
                self.fois - 1
            )
        })
    }
}

/// L'empreinte d'un appel : deux appels aux mêmes arguments, dans un autre ordre, ont la même.
fn empreinte(outil: &str, arguments: &str) -> u64 {
    let mut hacheur = DefaultHasher::new();
    outil.hash(&mut hacheur);
    match axolithe_core::json::lire(arguments.as_bytes()) {
        Ok(valeur) => axolithe_core::json::ecrire(&rangee(&valeur)).hash(&mut hacheur),
        Err(_) => arguments.trim().hash(&mut hacheur),
    }
    hacheur.finish()
}

/// La valeur, les clés de chaque objet rangées.
fn rangee(valeur: &Value) -> Value {
    match valeur {
        Value::Object(objet) => {
            let mut cles: Vec<&String> = objet.keys().collect();
            cles.sort();
            Value::Object(cles.into_iter().map(|cle| (cle.clone(), rangee(&objet[cle]))).collect())
        }
        Value::Array(liste) => Value::Array(liste.iter().map(rangee).collect()),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => valeur.clone(),
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_troisieme_appel_identique_de_suite_n_est_pas_fait() {
        let mut repete = Repete::default();
        assert!(repete.vide());
        assert_eq!(repete.compter("read", r#"{"path":"a","limit":10}"#), None);
        // Les mêmes arguments dans un autre ordre : le même appel.
        assert_eq!(repete.compter("read", r#"{"limit":10, "path":"a"}"#), None);
        assert_eq!(
            repete.compter("read", r#"{"path":"a","limit":10}"#).as_deref(),
            Some(
                "Error: this exact read call was just made 2 times in a row and was not run again. Its result is above. Take a different action or give your answer."
            )
        );
        assert!(
            repete
                .compter("read", r#"{"path":"a","limit":10}"#)
                .is_some_and(|dit| dit.contains("made 3 times"))
        );
        // Un autre appel entre deux : le compte repart.
        assert_eq!(repete.compter("glob", r#"{"pattern":"*"}"#), None);
        assert_eq!(repete.compter("read", r#"{"path":"a","limit":10}"#), None);
        assert_eq!(repete.compter("read", r#"{"path":"b","limit":10}"#), None);
        // Le même nom avec d'autres arguments, ou d'autres arguments au même outil, ne comptent pas ensemble.
        assert_eq!(repete.compter("mark_takes", "{"), None);
        assert_eq!(repete.compter("mark_takes", "{"), None);
        assert!(repete.compter("mark_takes", "{").is_some());
    }
}
