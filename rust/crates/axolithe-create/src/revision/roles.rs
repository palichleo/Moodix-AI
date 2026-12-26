//! Les entrées d'une proposition vues par rôle : ce que le verbe en prend, ce que le routeur en lit, l'image qui
//! donne le format.

use axolithe_agent::catalogue::Fournies;
use axolithe_models::familles::Familles;
use axolithe_models::workflows::Workflow;
use serde_json::{Map, Value, json};

use crate::proposition::role_de_famille;

/// Les entrées d'une proposition, celles qu'elle envoie et celles qu'elle tient, par rôle du verbe, avec leur média
/// (`#inputsOf`).
pub(crate) fn entrees_par_role(
    familles: &Familles,
    workflow: &Workflow,
    verbe: &str,
    entrees: &[Map<String, Value>],
    tenues: &[Map<String, Value>],
) -> Fournies {
    let pipeline = workflow.pipeline();
    let toutes: Vec<Map<String, Value>> = entrees
        .iter()
        .map(|e| {
            let mut e = e.clone();
            let role = e.get("role").and_then(Value::as_str).unwrap_or_default().to_string();
            let dit = role_de_famille(familles, pipeline, &role);
            e.insert(
                "as".into(),
                dit.and_then(|r| r.get("as")).cloned().unwrap_or(Value::Null),
            );
            e.insert(
                "media".into(),
                dit.and_then(|r| r.get("media")).cloned().unwrap_or(Value::Null),
            );
            e
        })
        .chain(tenues.iter().cloned())
        .collect();
    let mut fournies = Vec::new();
    for role in axolithe_agent::textes::taches()
        .get(verbe)
        .and_then(|t| t.get("roles"))
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(r, _)| r)
    {
        let liste: Vec<Map<String, Value>> = toutes
            .iter()
            .filter(|e| e.get("as").and_then(Value::as_str) == Some(role))
            .cloned()
            .collect();
        if !liste.is_empty() {
            fournies.push((role.clone(), liste));
        }
    }
    fournies
}

/// Une entrée de la carte comme le routeur lit une source (`routerSource`).
pub(super) fn source_du_routeur(entree: &Map<String, Value>) -> Map<String, Value> {
    let mut source = Map::new();
    if let Some(sortie) = entree.get("output_id") {
        source.insert("output".into(), sortie.clone());
        if let Some(rang) = entree.get("output_index") {
            source.insert("index".into(), rang.clone());
        }
        if let Some(conversation) = entree.get("output_conversation") {
            source.insert("conversation".into(), conversation.clone());
        }
    } else if let Some(ressource) = entree.get("resource_id") {
        source.insert("resource".into(), ressource.clone());
        if let Some(image) = entree.get("frame") {
            source.insert("frame".into(), image.clone());
        }
    } else {
        source.insert("image".into(), entree.get("image").cloned().unwrap_or(Value::Null));
    }
    source
}

/// L'image qui donne son format à une vidéo parmi les entrées (`frameOf`), '' sans elle.
pub(super) fn image_du_format(entrees: &[Map<String, Value>]) -> String {
    let trouvee = ["start_image", "end_image", "img2img", "source_image"]
        .iter()
        .find_map(|role| {
            entrees
                .iter()
                .find(|e| e.get("role").and_then(Value::as_str) == Some(role))
        });
    match trouvee {
        Some(entree) => axolithe_core::json::ecrire(&json!(
            [
                "output_id",
                "output_index",
                "output_conversation",
                "resource_id",
                "frame",
                "image"
            ]
            .iter()
            .map(|cle| entree.get(*cle).cloned().unwrap_or(Value::Null))
            .collect::<Vec<_>>()
        )),
        None => String::new(),
    }
}
