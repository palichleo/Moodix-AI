//! Ce que le modèle regarde : une prise (`readOutput` de lib/output-tools.mjs, la route `/api/gallery/read`), et
//! les références (`/api/resources/read`). Les images sont les copies réduites de la session (`analysisDataUrl`,
//! `analysisFrames`).

use serde_json::{Map, Value, json};

use moodix_core::{Code, Probleme};
use moodix_store::prises::{self, Session};

/// Les mots d'une prise effacée pour de bon (`ERASED_SAID`).
const EFFACEE: &str = "Cette prise a été supprimée définitivement.";

/// Ce qu'une lecture rend : ce que le modèle apprend de la prise, et ses copies.
#[derive(Debug, Clone, PartialEq)]
pub struct Lue {
    pub metadonnees: Value,
    pub images: Vec<String>,
}

/// Combien de boîtes un prompt de boîtes a (`layoutCount`) : 0 pour tout autre texte.
pub fn nombre_de_boites(texte: &str) -> usize {
    if !texte.contains("\"bbox_format\"") {
        return 0;
    }
    let corps = texte.trim_matches(moodix_core::json::espace);
    if !corps.starts_with('{') {
        return 0;
    }
    let Ok(Value::Object(boites)) = moodix_core::json::lire(corps.as_bytes()) else {
        return 0;
    };
    let placees = boites.get("bbox_coord_space").and_then(Value::as_str) == Some("abs_centralized")
        && boites.get("bbox_format").and_then(Value::as_str) == Some("yxyx");
    match boites.get("items") {
        Some(Value::Array(items)) if placees => items.iter().filter(|item| item.is_object()).count(),
        Some(_) | None => 0,
    }
}

/// « 1 boîte », « 3 boîtes », « 1 200 boîtes » (`layoutWords`, l'espace fine insécable par milliers).
pub fn mots_des_boites(nombre: usize) -> String {
    let chiffres = nombre.to_string();
    let mut ecrit = String::new();
    for (rang, chiffre) in chiffres.chars().enumerate() {
        if rang > 0 && (chiffres.len() - rang).is_multiple_of(3) {
            ecrit.push('\u{202f}');
        }
        ecrit.push(chiffre);
    }
    format!("{ecrit} {}", if nombre > 1 { "boîtes" } else { "boîte" })
}

fn refus(code: Code) -> Probleme {
    Probleme::new(code)
}

/// `readOutput(gallery, conversationId, args, { includeImages })`.
pub fn lire_sortie(
    connexion: &rusqlite::Connection,
    session: &Session,
    conversation: &str,
    arguments: &Value,
    avec_images: bool,
) -> Result<Lue, Probleme> {
    let objet = arguments.as_object();
    let valides = objet.is_some_and(|objet| objet.keys().all(|cle| cle == "run_id" || cle == "output_index"));
    let creation = objet
        .and_then(|objet| objet.get("run_id"))
        .and_then(Value::as_str)
        .filter(|id| moodix_store::js::est_uuid(id) && valides)
        .ok_or_else(|| refus(Code::BoucleIdentifiantDeSortie))?;
    let rang = match objet.and_then(|objet| objet.get("output_index")) {
        None => 0,
        Some(valeur) => moodix_core::json::entier(Some(valeur))
            .filter(|rang| (0..=63).contains(rang))
            .and_then(|rang| usize::try_from(rang).ok())
            .ok_or_else(|| refus(Code::BoucleIndexDeSortie))?,
    };
    let fiche = prises::obtenir(connexion, session, conversation, creation, true)?;
    let fiche = session.avec_copies(&fiche, avec_images, Some(rang));
    let sortie = fiche
        .get("outputs")
        .and_then(Value::as_array)
        .and_then(|sorties| sorties.get(rang))
        .filter(|sortie| sortie.get("removed") != Some(&Value::Bool(true)))
        .ok_or_else(|| Probleme::new(Code::BoucleDit).avec("message", EFFACEE).statut(404))?;
    let images_video = sortie.get("analysisFrames").and_then(Value::as_array);
    let images: Vec<String> = match images_video.filter(|images| !images.is_empty()) {
        Some(images) => images
            .iter()
            .map(|image| image.get("url").and_then(Value::as_str).unwrap_or_default().to_string())
            .collect(),
        None => sortie
            .get("analysisDataUrl")
            .and_then(Value::as_str)
            .filter(|url| !url.is_empty())
            .map(str::to_string)
            .into_iter()
            .collect(),
    };
    let media = fiche
        .get("mediaType")
        .and_then(Value::as_str)
        .filter(|m| !m.is_empty())
        .unwrap_or("image")
        .to_string();
    let mut dit = Map::new();
    let statut = match (avec_images, images.is_empty()) {
        (false, _) => "available",
        (true, false) => "loaded",
        (true, true) => "unavailable",
    };
    dit.insert("status".into(), json!(statut));
    dit.insert("run_id".into(), fiche.get("id").cloned().unwrap_or(Value::Null));
    dit.insert("output_index".into(), json!(rang));
    dit.insert("media_type".into(), json!(media));
    if let Some(workflow) = fiche.get("workflowName") {
        dit.insert("workflow".into(), workflow.clone());
    }
    let boites = match fiche.get("prompt") {
        Some(Value::String(prompt)) => {
            dit.insert("prompt".into(), json!(moodix_store::texte::legende(prompt)));
            nombre_de_boites(prompt)
        }
        Some(autre) => {
            dit.insert("prompt".into(), autre.clone());
            0
        }
        None => 0,
    };
    if boites > 0 {
        dit.insert("boxes".into(), json!(mots_des_boites(boites)));
    }
    for (cle, nom) in [("width", "width"), ("height", "height")] {
        if let Some(valeur) = sortie.get(cle) {
            dit.insert(nom.into(), valeur.clone());
        }
    }
    if sortie.get("trashed") == Some(&Value::Bool(true)) {
        dit.insert("in_bin".into(), Value::Bool(true));
    }
    if let Some(images) = images_video {
        dit.insert(
            "frame_times".into(),
            Value::Array(
                images
                    .iter()
                    .map(|image| image.get("time").cloned().unwrap_or(Value::Null))
                    .collect(),
            ),
        );
    }
    let parametres = fiche.get("parameters");
    if media == "audio" {
        if let Some(secondes) = parametres.and_then(|p| p.get("seconds")) {
            dit.insert("seconds".into(), secondes.clone());
        }
        let paroles = parametres.and_then(|p| p.get("lyrics")).filter(|p| vrai_js(p)).cloned();
        dit.insert("lyrics".into(), paroles.unwrap_or_else(|| json!("")));
    }
    let note = match media.as_str() {
        "audio" => "A sound: there is nothing to see and you cannot hear it. Only its settings are known.",
        "video" => {
            "Sampled compressed frames only, without audio. Cannot establish continuous motion, exact last frames or audio quality."
        }
        "object" => {
            "An object in 3D, made from one image: you cannot turn it, and nothing of it is shown to you. Only its settings are known. It is never an image to enlarge, animate or start a video on."
        }
        _ => {
            "Compressed output copy. Compare relevant references visually before claiming fidelity; do not infer visual correctness from the prompt alone."
        }
    };
    dit.insert("note".into(), json!(note));
    Ok(Lue {
        metadonnees: Value::Object(dit),
        images,
    })
}

/// Ce que JavaScript tient pour vrai (`value || ''`).
fn vrai_js(valeur: &Value) -> bool {
    match valeur {
        Value::Null => false,
        Value::Bool(vrai) => *vrai,
        Value::Number(nombre) => nombre.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(texte) => !texte.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_boites_se_comptent_et_se_disent() {
        let prompt = r#"{"bbox_format":"yxyx","bbox_coord_space":"abs_centralized","summary":{"caption":"Une affiche"},"items":[{},{},3]}"#;
        assert_eq!(nombre_de_boites(prompt), 2);
        assert_eq!(nombre_de_boites("un renard"), 0);
        assert_eq!(mots_des_boites(1), "1 boîte");
        assert_eq!(mots_des_boites(1200), "1\u{202f}200 boîtes");
    }
}
