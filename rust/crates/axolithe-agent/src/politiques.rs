//! Ce que les outils disent des réglages d'un workflow : les règles de lib/native-workflows.mjs (`effective`,
//! `madePolicy`, `madeLora`, `onlyRoles`, `referenceLora`, `policySchema`, `workflowSchema`), portées une seule
//! fois par le catalogue dans `axolithe_models::workflows` ; ici, leur lecture sur les workflows tels que le catalogue
//! les liste (JSON) et ce que le catalogue des outils lit des familles.

use axolithe_models::familles::Familles;
use axolithe_models::workflows::{Workflow, regles, travail};
use serde_json::{Map, Value};

use crate::valeur::{champ, contient};

/// La famille d'un workflow, telle qu'écrite.
pub fn famille<'a>(familles: &'a Familles, workflow: &Value) -> Option<&'a Value> {
    crate::valeur::texte(Some(workflow), "pipeline").and_then(|nom| familles.manifestes.get(nom))
}

/// Un workflow de la liste, dans le type du catalogue (lu tel quel : la liste ne donne que des workflows vérifiés).
fn en_workflow(workflow: &Value) -> Option<Workflow> {
    serde_json::from_value(workflow.clone()).ok()
}

fn objet(valeur: Option<&Value>) -> Map<String, Value> {
    valeur.and_then(Value::as_object).cloned().unwrap_or_default()
}

/// `effective(policy, spec)`.
pub fn effectif(politique: Option<&Value>, spec: Option<&Value>) -> Map<String, Value> {
    regles::effectif(&objet(politique), &objet(spec))
}

/// `madePolicy(workflow, nom)`.
pub fn politique_faite(familles: &Familles, workflow: &Value, nom: &str) -> Option<Value> {
    regles::politique_faite(&en_workflow(workflow)?, nom, familles).map(Value::Object)
}

/// `onlyRoles(spec)` : les rôles des entrées avec lesquelles seulement un réglage est lu.
pub fn roles_seulement(spec: Option<&Value>) -> Vec<String> {
    regles::roles_seuls(&objet(spec))
        .into_iter()
        .map(str::to_string)
        .collect()
}

/// `policySchema(policy, spec)`.
pub fn schema_du_reglage(politique: Option<&Value>, spec: Option<&Value>) -> Map<String, Value> {
    match travail::schema_du_reglage(&objet(politique), &objet(spec)) {
        Value::Object(schema) => schema,
        // Un schéma est toujours un objet.
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    }
}

/// Les LoRA que le modèle peut régler (la propriété `loras` de `workflowSchema`), ou rien.
pub fn loras_du_schema(familles: &Familles, workflow: &Value) -> Option<Value> {
    let schema = travail::schema(&en_workflow(workflow)?, familles).ok()?;
    champ(champ(Some(&schema), "properties"), "loras").cloned()
}

/// `familyPrompt(pipeline, verbe)` : ce qu'une famille dit de son prompt pour ce verbe, ou ''.
pub fn prompt_de_famille<'a>(familles: &'a Familles, pipeline: &str, verbe: &str) -> &'a str {
    crate::valeur::texte(champ(familles.manifestes.get(pipeline), "prompts"), verbe).unwrap_or_default()
}

/// `family(pipeline).chatFirst?.includes(verbe)`.
pub fn mene_le_chat(familles: &Familles, pipeline: &str, verbe: &str) -> bool {
    contient(champ(familles.manifestes.get(pipeline), "chatFirst"), verbe)
}
