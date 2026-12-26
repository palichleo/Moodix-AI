//! Ce qu'une page ou la boucle envoie, vérifié et remis dans sa forme avant d'être gardé (`record`, `metadata`,
//! `source`) : identifiants, rangs, textes, chemins, copies d'analyse, place en bobine.

use axolithe_core::{Code, Probleme};
use base64::Engine as _;
use serde_json::{Map, Value, json};

use super::{SORTIES_MAX, refus};
use crate::instants;
use crate::js::{self, est_uuid, longueur};
use crate::medias::dossier_de_sortie;
use crate::texte::motifs;

const IMAGE_MAX: usize = 5 * 1024 * 1024;

/// Un identifiant de galerie (conversation, création, entrée de la corbeille).
pub fn verifier_id(valeur: Option<&Value>) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(id)) if est_uuid(id) => Ok(id.clone()),
        Some(_) | None => Err(refus(Code::GalerieIdInvalide)),
    }
}

/// Un rang de sortie (0 à 63), ou « Index de sortie invalide. ».
pub fn verifier_rang(valeur: Option<&Value>) -> Result<usize, Probleme> {
    valeur
        .and_then(Value::as_u64)
        .filter(|rang| *rang <= 63)
        .map(|rang| rang as usize)
        .ok_or_else(|| refus(Code::IndexSortieInvalide))
}

fn texte_galerie(valeur: Option<&Value>, max: usize, requis: bool) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(texte))
            if longueur(texte) <= max && (!requis || !texte.trim_matches(js::espace).is_empty()) =>
        {
            Ok(texte.clone())
        }
        Some(_) | None => Err(refus(Code::GalerieTexteInvalide)),
    }
}

/// Des métadonnées sans image en data URL, 20 niveaux au plus, `max` octets de JSON au plus (`metadata`).
fn metadonnees(valeur: &Value, max: usize) -> Result<Value, Probleme> {
    fn visiter(valeur: &Value, profondeur: usize) -> Result<(), Probleme> {
        if profondeur > 20 {
            return Err(refus(Code::GalerieMetadonneesProfondes));
        }
        match valeur {
            Value::String(texte) => {
                if texte.to_ascii_lowercase().contains("data:image/") {
                    return Err(refus(Code::GalerieImagesSeparees));
                }
                Ok(())
            }
            Value::Null | Value::Bool(_) | Value::Number(_) => Ok(()),
            Value::Array(liste) => liste.iter().try_for_each(|enfant| visiter(enfant, profondeur + 1)),
            Value::Object(objet) => objet.values().try_for_each(|enfant| visiter(enfant, profondeur + 1)),
        }
    }
    visiter(valeur, 0)?;
    if valeur.to_string().len() > max {
        return Err(refus(Code::GalerieMetadonneesLourdes));
    }
    Ok(valeur.clone())
}

/// La source d'une sortie, vérifiée (`source`).
fn source(valeur: Option<&Value>) -> Result<Value, Probleme> {
    let Some(valeur) = valeur.filter(|valeur| valeur.get("type").and_then(Value::as_str) == Some("output")) else {
        return Err(refus(Code::SourceSortieInvalide));
    };
    let segment = |texte: &str| {
        !texte.is_empty()
            && longueur(texte) <= 255
            && !texte
                .chars()
                .any(|c| matches!(c, '\\' | '/' | ':' | '%') || (c as u32) < 0x20 || c == '\u{7f}')
            && texte != "."
            && texte != ".."
            && !texte.ends_with(['.', ' '])
    };
    let nom = valeur.get("filename").and_then(Value::as_str);
    let dossier = valeur.get("subfolder").and_then(Value::as_str);
    match (nom, dossier) {
        (Some(nom), Some(dossier))
            if segment(nom) && longueur(dossier) <= 1000 && (dossier.is_empty() || dossier.split('/').all(segment)) =>
        {
            Ok(json!({ "filename": nom, "subfolder": dossier, "type": "output" }))
        }
        (Some(_) | None, Some(_) | None) => Err(refus(Code::CheminSortieInvalide)),
    }
}

/// Une image d'analyse en data URL (PNG ou JPEG, 5 Mo au plus, base64 exacte).
fn image_d_analyse(valeur: Option<&Value>) -> Result<String, Probleme> {
    let Some(texte) = valeur.and_then(Value::as_str) else {
        return Err(refus(Code::CopieAnalyseInvalide));
    };
    let (png, reste) = if let Some(reste) = texte.strip_prefix("data:image/png;base64,") {
        (true, reste)
    } else if let Some(reste) = texte.strip_prefix("data:image/jpeg;base64,") {
        (false, reste)
    } else {
        return Err(refus(Code::CopieAnalyseInvalide));
    };
    let forme = reste
        .trim_end_matches('=')
        .bytes()
        .all(|o| o.is_ascii_alphanumeric() || o == b'+' || o == b'/')
        && reste.len() - reste.trim_end_matches('=').len() <= 2
        && !reste.is_empty();
    if texte.len() > 4 * IMAGE_MAX.div_ceil(3) + 30 || !forme {
        return Err(refus(Code::CopieAnalyseInvalide));
    }
    let moteur = base64::engine::general_purpose::STANDARD;
    let octets = moteur
        .decode(reste)
        .map_err(|_| refus(Code::ContenuCopieAnalyseInvalide))?;
    let bon = if png {
        octets.starts_with(&[137, 80, 78, 71, 13, 10, 26, 10])
    } else {
        octets.starts_with(&[255, 216, 255])
    };
    if octets.len() > IMAGE_MAX || moteur.encode(&octets) != reste || !bon {
        return Err(refus(Code::ContenuCopieAnalyseInvalide));
    }
    Ok(texte.to_string())
}

fn images_video(valeur: &Value) -> Result<Value, Probleme> {
    let mut derniere = -1.0f64;
    let mut gardees = Vec::new();
    for image in valeur.as_array().into_iter().flatten() {
        let temps = image.get("time").and_then(Value::as_f64);
        let Some(temps) =
            temps.filter(|temps| temps.is_finite() && *temps >= 0.0 && *temps <= 86400.0 && *temps > derniere)
        else {
            return Err(refus(Code::HorodatageVideoInvalide));
        };
        derniere = temps;
        let url = image_d_analyse(image.get("url"))?;
        gardees.push(json!({ "time": image.get("time").cloned().unwrap_or(Value::Null), "url": url }));
    }
    Ok(Value::Array(gardees))
}

/// Où va une prise demandée dans la Bobine : `{id, plan, from}`, ou rien (`bobinePlace`).
pub fn place_en_bobine(valeur: Option<&Value>) -> Option<Value> {
    let objet = valeur?.as_object()?;
    let id = objet.get("id")?.as_str().filter(|id| est_uuid(id))?;
    let plan = objet.get("plan")?.as_str().filter(|plan| est_uuid(plan))?;
    let depuis = match objet.get("from") {
        None => Value::from(0),
        Some(Value::Number(nombre))
            if nombre
                .as_f64()
                .is_some_and(|n| n.is_finite() && (0.0..=86400.0).contains(&n)) =>
        {
            Value::Number(nombre.clone())
        }
        Some(_) => return None,
    };
    Some(json!({ "id": id, "plan": plan, "from": depuis }))
}

/// L'avis de l'utilisateur sur une prise.
pub const AVIS: [&str; 2] = ["like", "dislike"];

/// L'étoile et l'avis d'une sortie tels qu'ils sont gardés (`marksOf`).
pub(super) fn marques(sortie: &Value, dans: &mut Map<String, Value>) {
    if sortie.get("favorite") == Some(&Value::Bool(true)) {
        dans.insert("favorite".into(), Value::Bool(true));
    }
    if let Some(avis) = sortie
        .get("opinion")
        .and_then(Value::as_str)
        .filter(|avis| AVIS.contains(avis))
    {
        dans.insert("opinion".into(), json!(avis));
    }
}

/// Les copies d'analyse d'une sortie, gardées pour la session seulement.
pub type Copies = Vec<Option<Map<String, Value>>>;

/// Une création vérifiée et remise dans sa forme (`record`), et ses copies d'analyse mises à part.
pub fn verifier(entree: &Value) -> Result<(Map<String, Value>, Copies), Probleme> {
    let Some(entree) = entree.as_object() else {
        return Err(refus(Code::GalerieEntreeInvalide));
    };
    let media = match entree.get("mediaType") {
        None => None,
        Some(Value::String(media)) if ["image", "video", "audio", "object"].contains(&media.as_str()) => Some(media),
        Some(_) => return Err(refus(Code::TypeMediaInvalide)),
    };
    let natif = match entree.get("provider") {
        None => false,
        Some(Value::String(fournisseur)) if fournisseur == "native" => true,
        Some(Value::String(fournisseur)) if fournisseur == "comfy" => false,
        Some(_) => return Err(refus(Code::FournisseurInvalide)),
    };
    let workflow = entree
        .get("workflowId")
        .and_then(Value::as_str)
        .filter(|id| motifs::workflow().is_match(id))
        .ok_or_else(|| refus(Code::WorkflowGalerieInvalide))?;
    let parametres = entree
        .get("parameters")
        .filter(|valeur| valeur.is_object())
        .ok_or_else(|| refus(Code::ParametresGalerieInvalides))?;
    let cree_le = entree
        .get("createdAt")
        .and_then(Value::as_str)
        .filter(|date| longueur(date) <= 40 && instants::ms(date).is_some())
        .ok_or_else(|| refus(Code::DateGalerieInvalide))?;
    let sorties = entree
        .get("outputs")
        .and_then(Value::as_array)
        .filter(|sorties| !sorties.is_empty() && sorties.len() <= SORTIES_MAX)
        .ok_or_else(|| refus(Code::SortiesGalerieInvalides))?;
    let mut forme = Map::new();
    if let Some(media) = media {
        forme.insert("mediaType".into(), json!(media));
    }
    forme.insert("id".into(), json!(verifier_id(entree.get("id"))?));
    forme.insert(
        "conversationId".into(),
        json!(verifier_id(entree.get("conversationId"))?),
    );
    forme.insert("workflowId".into(), json!(workflow));
    forme.insert(
        "workflowName".into(),
        json!(texte_galerie(entree.get("workflowName"), 200, true)?),
    );
    forme.insert(
        "prompt".into(),
        json!(texte_galerie(entree.get("prompt"), 200_000, true)?),
    );
    forme.insert(
        "parameters".into(),
        metadonnees(parametres, if natif { 64_000 } else { 20_000 })?,
    );
    if natif {
        forme.insert("provider".into(), json!("native"));
    } else {
        let adresse = entree
            .get("comfyUrl")
            .and_then(Value::as_str)
            .filter(|adresse| longueur(adresse) <= 2048)
            .ok_or_else(|| refus(Code::AdresseComfyInvalide))?;
        forme.insert("comfyUrl".into(), json!(adresse));
    }
    forme.insert("createdAt".into(), json!(cree_le));
    let mut copies: Copies = Vec::with_capacity(sorties.len());
    let mut gardees = Vec::with_capacity(sorties.len());
    for sortie in sorties {
        if sortie.get("removed") == Some(&Value::Bool(true)) {
            gardees.push(json!({ "removed": true }));
            copies.push(None);
            continue;
        }
        let mut garde = Map::new();
        let la_source = source(sortie.get("source"))?;
        if natif && !dossier_de_sortie(la_source["subfolder"].as_str().unwrap_or("/")) {
            return Err(refus(Code::CheminSortieInvalide));
        }
        garde.insert("source".into(), la_source);
        if let Some(prise) = sortie.get("take") {
            let prise = prise
                .as_u64()
                .filter(|prise| (1..=10_000_000).contains(prise))
                .ok_or_else(|| refus(Code::NumeroPriseInvalide))?;
            garde.insert("take".into(), json!(prise));
        }
        marques(sortie, &mut garde);
        if sortie.get("width").is_some() || sortie.get("height").is_some() {
            let cote = |cle: &str| {
                sortie
                    .get(cle)
                    .and_then(Value::as_u64)
                    .filter(|cote| (1..=131_072).contains(cote))
            };
            let (Some(largeur), Some(hauteur)) = (cote("width"), cote("height")) else {
                return Err(refus(Code::ResolutionInvalide));
            };
            garde.insert("width".into(), json!(largeur));
            garde.insert("height".into(), json!(hauteur));
        }
        let mut copie = Map::new();
        if sortie.get("analysisDataUrl").is_some() {
            copie.insert(
                "analysisDataUrl".into(),
                json!(image_d_analyse(sortie.get("analysisDataUrl"))?),
            );
        }
        if let Some(images) = sortie.get("analysisFrames") {
            let liste = images.as_array().filter(|liste| !liste.is_empty() && liste.len() <= 3);
            if media.map(String::as_str) != Some("video") || liste.is_none() {
                return Err(refus(Code::ImagesAnalyseVideoInvalides));
            }
            copie.insert("analysisFrames".into(), images_video(images)?);
        }
        copies.push(Some(copie).filter(|copie| !copie.is_empty()));
        gardees.push(Value::Object(garde));
    }
    forme.insert("outputs".into(), Value::Array(gardees));
    if let Some(analyse) = entree.get("analysis") {
        forme.insert("analysis".into(), metadonnees(analyse, 200_000)?);
    }
    if let Some(appel) = entree
        .get("callId")
        .and_then(Value::as_str)
        .filter(|appel| motifs::appel_galerie().is_match(appel))
    {
        forme.insert("callId".into(), json!(appel));
    }
    if let Some(place) = place_en_bobine(entree.get("bobine")) {
        forme.insert("bobine".into(), place);
    }
    Ok((forme, copies))
}
