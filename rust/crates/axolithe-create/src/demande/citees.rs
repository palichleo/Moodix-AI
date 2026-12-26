//! Les images que l'utilisateur nomme : celles qu'une proposition laisse sont dites sur sa carte.

use axolithe_agent::catalogue::Catalogue;
use serde_json::{Map, Value};

use super::Contexte;
use crate::createur::Createur;

/// Les verbes faits d'un prompt et d'images : une image que l'utilisateur nomme et qu'une proposition laisse est dite.
const CITANTS: [&str; 4] = ["create_image", "create_video", "extend_video", "replace_character"];

/// Une image nommée, telle qu'elle est gardée : son identifiant, son nom, et son numéro de référence.
fn citee_gardee(citee: &Value) -> Value {
    let mut gardee = Map::new();
    gardee.insert("id".into(), citee.get("id").cloned().unwrap_or(Value::Null));
    gardee.insert("label".into(), citee.get("label").cloned().unwrap_or(Value::Null));
    if let Some(numero) = citee
        .get("reference")
        .filter(|r| axolithe_agent::valeur::entier(Some(r)).is_some())
    {
        gardee.insert("reference".into(), numero.clone());
    }
    Value::Object(gardee)
}

impl Createur {
    /// Ce que la proposition dit des images nommées : celles qu'elle laisse, et la liste gardée avec elle. La version
    /// finale d'un brouillon reprend les siennes, et le dit.
    pub(super) async fn ce_qui_est_cite(
        &self,
        workflow_valeur: &Value,
        nom: &str,
        entrees: &[Map<String, Value>],
        contexte: &Contexte,
        version_finale: bool,
        notes: &mut Vec<String>,
    ) -> (Option<Map<String, Value>>, Vec<Value>) {
        let mut cite = self.cite(workflow_valeur, nom, entrees, &contexte.citees).await;
        if let Some(dite) = cite.as_ref().filter(|_| version_finale) {
            let etiquettes: Vec<String> = dite
                .get("left")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|i| axolithe_agent::valeur::dit(i.get("label")))
                .collect();
            notes.push(format!(
                "{} {} : la version finale reprend les entrées du brouillon.",
                axolithe_agent::catalogue::et_liste(&etiquettes),
                if etiquettes.len() > 1 {
                    "ne sont pas transmises"
                } else {
                    "n’est pas transmise"
                }
            ));
            cite = None;
        }
        let citees: Vec<Value> = if version_finale {
            Vec::new()
        } else {
            contexte.citees.iter().map(citee_gardee).collect()
        };
        (cite, citees)
    }

    /// Les images que l'utilisateur nomme et qu'une proposition laisse (`#cite`), avec ce que son workflow ferait d'une
    /// de plus ; rien quand rien n'est laissé, ou quand on ne peut pas le dire.
    pub(crate) async fn cite(
        &self,
        workflow: &Value,
        nom: &str,
        entrees: &[Map<String, Value>],
        citees: &[Value],
    ) -> Option<Map<String, Value>> {
        if citees.is_empty() || !CITANTS.contains(&nom) || entrees.iter().any(|e| e.contains_key("image")) {
            return None;
        }
        let passees: Vec<&str> = entrees
            .iter()
            .filter_map(|e| e.get("resource_id").and_then(Value::as_str))
            .collect();
        let laissees: Vec<Value> = citees
            .iter()
            .filter(|c| {
                !c.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| passees.contains(&id))
            })
            .map(citee_gardee)
            .collect();
        if laissees.is_empty() {
            return None;
        }
        let workflows = self.monde().workflows().await.ok()?;
        let familles = self.monde().familles();
        let catalogue = Catalogue {
            workflows: &workflows,
            familles: &familles,
        };
        let place = catalogue.place_en_plus(nom, workflow, entrees);
        let mut cite = Map::new();
        cite.insert("left".into(), Value::Array(laissees));
        if let Some(objet) = place.as_object() {
            for (cle, valeur) in objet {
                cite.insert(cle.clone(), valeur.clone());
            }
        }
        Some(cite)
    }
}
