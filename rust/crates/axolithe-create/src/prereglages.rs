//! Les réglages que le Studio garde pour chaque modèle (lib/studio-presets.mjs) : « Enregistrer », la disquette du
//! bloc Modèle. Sa durée, son format et sa taille, sa graine et ses LoRA, rendus chaque fois que le modèle est choisi.
//! À part : rien ici ne change ce que Paramètres › Modèles tient. Gardés par l'appelant (une ligne `studio-presets`
//! de la base) : ce module lit la valeur gardée et rend la suivante.

use axolithe_core::json::{fini, longueur};
use axolithe_core::{Code, Probleme};
use serde_json::{Map, Value, json};

/// Les modèles dont les réglages sont gardés, au plus : les plus anciens partent.
pub const PLUS: usize = 200;

fn invalide(code: Code) -> Probleme {
    Probleme::new(code)
}

/// Une durée en secondes : de plus de 0 à une heure.
fn secondes(valeur: Option<&Value>) -> bool {
    fini(valeur).is_some_and(|n| n > 0.0 && n <= 3600.0)
}

fn chiffres(texte: &str, de: usize, a: usize) -> bool {
    (de..=a).contains(&texte.len()) && texte.bytes().all(|o| o.is_ascii_digit())
}

/// `\w`, `.` et `-`, de 1 à 120 : un identifiant de modèle ou de LoRA (`/^[\w.-]{1,120}$/`).
fn mot(texte: &str) -> bool {
    (1..=120).contains(&texte.len())
        && texte
            .bytes()
            .all(|o| o.is_ascii_alphanumeric() || matches!(o, b'_' | b'.' | b'-'))
}

/// Les LoRA de style du Studio (`checkStyles` de lib/tool-runtime.mjs) : trois au plus, chacun un nom de la liste et
/// une force entre -4 et 4 (1 sinon).
pub fn styles(valeur: &Value) -> Result<Vec<Value>, Probleme> {
    let Some(liste) = valeur.as_array().filter(|liste| liste.len() <= 3) else {
        return Err(invalide(Code::StylesInvalides));
    };
    liste
        .iter()
        .map(|style| {
            let force = match style.get("strength") {
                None | Some(Value::Null) => Some(1.0),
                Some(force) => fini(Some(force)),
            };
            let nom = style.get("name").and_then(Value::as_str).filter(|nom| {
                !nom.is_empty() && longueur(nom) <= 300 && !nom.chars().any(|c| c < ' ' || c == '\u{7f}')
            });
            match (nom, force.filter(|force| (-4.0..=4.0).contains(force))) {
                (Some(nom), Some(_)) => Ok(json!({
                    "name": nom,
                    "strength": style.get("strength").filter(|f| !f.is_null()).cloned().unwrap_or(json!(1))
                })),
                (None, _) | (_, None) => Err(invalide(Code::StyleInvalide)),
            }
        })
        .collect()
}

/// Un réglage gardé (`checkPreset`) : seulement les champs que le Studio enregistre, chacun de son type, dans des
/// bornes simples. La page n'envoie que ce que le workflow laisse libre ; le serveur ne garde rien d'autre.
pub fn verifier(valeur: &Value) -> Result<Map<String, Value>, Probleme> {
    let Some(objet) = valeur.as_object() else {
        return Err(invalide(Code::ReglagesInvalides));
    };
    let mut garde = Map::new();
    if let Some(duree) = objet.get("length") {
        if !secondes(Some(duree)) {
            return Err(invalide(Code::DureeInvalide));
        }
        garde.insert("length".into(), duree.clone());
    }
    if objet.contains_key("format") || objet.contains_key("size") {
        let format = objet.get("format").and_then(Value::as_str).filter(|format| {
            format
                .split_once(':')
                .is_some_and(|(a, b)| chiffres(a, 1, 2) && chiffres(b, 1, 2))
        });
        let Some(format) = format else {
            return Err(invalide(Code::FormatInvalide));
        };
        let taille = objet.get("size").and_then(Value::as_str).filter(|taille| {
            taille
                .split_once('x')
                .is_some_and(|(l, h)| chiffres(l, 2, 5) && chiffres(h, 2, 5))
        });
        let Some(taille) = taille else {
            return Err(invalide(Code::TailleInvalide));
        };
        garde.insert("format".into(), json!(format));
        garde.insert("size".into(), json!(taille));
    }
    if let Some(graine) = objet.get("seed") {
        if !graine.as_str().is_some_and(|graine| chiffres(graine, 0, 20)) {
            return Err(invalide(Code::SeedInvalide));
        }
        garde.insert("seed".into(), graine.clone());
    }
    if let Some(liste) = objet.get("styles") {
        garde.insert("styles".into(), Value::Array(styles(liste)?));
    }
    if let Some(loras) = objet.get("loras") {
        let Some(loras) = loras.as_object().filter(|loras| loras.len() <= 32) else {
            return Err(invalide(Code::LorasInvalides));
        };
        let mut gardes = Map::new();
        for (id, entree) in loras {
            // `!entry || typeof entry !== 'object'` : un tableau passe, comme avant.
            if !mot(id) || !matches!(entree, Value::Object(_) | Value::Array(_)) {
                return Err(invalide(Code::LorasInvalides));
            }
            let mut garde_lora = Map::new();
            if let Some(allume) = entree.get("on") {
                if !allume.is_boolean() {
                    return Err(invalide(Code::LorasInvalides));
                }
                garde_lora.insert("on".into(), allume.clone());
            }
            if let Some(force) = entree.get("strength") {
                if !fini(Some(force)).is_some_and(|f| f.abs() <= 10.0) {
                    return Err(invalide(Code::LorasInvalides));
                }
                garde_lora.insert("strength".into(), force.clone());
            }
            gardes.insert(id.clone(), Value::Object(garde_lora));
        }
        garde.insert("loras".into(), Value::Object(gardes));
    }
    if let Some(reglages) = objet.get("settings") {
        // Les réglages du modèle lui-même qui se gardent : la durée d'un son, et le débruitage d'une image à modifier.
        let Some(reglages) = reglages.as_object() else {
            return Err(invalide(Code::ReglagesInvalides));
        };
        let mut gardes = Map::new();
        if let Some(duree) = reglages.get("seconds") {
            if !secondes(Some(duree)) {
                return Err(invalide(Code::ReglagesInvalides));
            }
            gardes.insert("seconds".into(), duree.clone());
        }
        if let Some(debruitage) = reglages.get("denoise") {
            if !fini(Some(debruitage)).is_some_and(|d| d > 0.0 && d <= 1.0) {
                return Err(invalide(Code::DebruitageInvalide));
            }
            gardes.insert("denoise".into(), debruitage.clone());
        }
        if gardes.is_empty() {
            return Err(invalide(Code::ReglagesInvalides));
        }
        garde.insert("settings".into(), Value::Object(gardes));
    }
    Ok(garde)
}

/// Les réglages gardés, par modèle (`all`) : ceux de la valeur gardée, aucun si elle ne se lit pas.
pub fn tous(garde: Option<&Value>) -> Map<String, Value> {
    garde
        .and_then(|garde| garde.get("models"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

/// Garde les réglages d'un modèle à la place de ceux qu'il avait (`save`) : rend ceux gardés et la valeur à écrire.
/// `maintenant` : l'instant ISO 8601 de l'enregistrement.
pub fn garder(garde: Option<&Value>, id: &str, valeur: &Value, maintenant: &str) -> Result<(Value, Value), Probleme> {
    if !mot(id) {
        return Err(invalide(Code::ModeleInvalide));
    }
    let mut reglage = verifier(valeur)?;
    let mut modeles = tous(garde);
    modeles.shift_remove(id);
    reglage.insert("savedAt".into(), json!(maintenant));
    modeles.insert(id.to_string(), Value::Object(reglage.clone()));
    let quand = |cle: &str| {
        modeles
            .get(cle)
            .and_then(|m| m.get("savedAt"))
            .map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_string))
            .unwrap_or_default()
    };
    let mut autres: Vec<String> = modeles.keys().filter(|cle| cle.as_str() != id).cloned().collect();
    autres.sort_by_key(|cle| quand(cle));
    let trop = (autres.len() + 1).saturating_sub(PLUS);
    for vieux in autres.into_iter().chain(std::iter::once(id.to_string())).take(trop) {
        modeles.shift_remove(&vieux);
    }
    let gardee = modeles.get(id).cloned().unwrap_or(Value::Null);
    Ok((gardee, json!({ "schemaVersion": 1, "models": modeles })))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn seuls_les_champs_du_studio_se_gardent_dans_leurs_bornes() {
        let garde = verifier(&json!({
            "settings": { "denoise": 0.6, "autre": 1 }, "loras": { "style.v1": { "on": true, "strength": -2, "x": 1 } },
            "seed": "123", "styles": [{ "name": "grain.safetensors" }], "size": "1344x768", "format": "16:9",
            "length": 5, "inconnu": true
        }))
        .unwrap();
        assert_eq!(
            Value::Object(garde),
            json!({
                "length": 5, "format": "16:9", "size": "1344x768", "seed": "123",
                "styles": [{ "name": "grain.safetensors", "strength": 1 }],
                "loras": { "style.v1": { "on": true, "strength": -2 } }, "settings": { "denoise": 0.6 }
            })
        );
        for (valeur, phrase) in [
            (json!([]), "Réglages invalides."),
            (json!({ "length": 0 }), "Durée invalide."),
            (json!({ "length": "5" }), "Durée invalide."),
            (json!({ "size": "1344x768" }), "Format invalide."),
            (json!({ "format": "16:9", "size": "1x768" }), "Taille invalide."),
            (json!({ "seed": 12 }), "Seed invalide."),
            (json!({ "loras": { "a b": {} } }), "LoRA invalides."),
            (json!({ "loras": { "a": { "strength": 11 } } }), "LoRA invalides."),
            (json!({ "settings": {} }), "Réglages invalides."),
            (json!({ "settings": { "denoise": 0 } }), "Débruitage invalide."),
            (
                json!({ "styles": [{}, {}, {}, {}] }),
                "Styles invalides : trois LoRA au plus.",
            ),
            (
                json!({ "styles": [{ "name": "a", "strength": 5 }] }),
                "Style invalide : un LoRA de la liste et une force entre -4 et 4.",
            ),
        ] {
            assert_eq!(verifier(&valeur).unwrap_err().texte(), phrase, "{valeur}");
        }
    }

    #[test]
    fn un_modele_garde_remplace_le_sien_et_les_plus_anciens_partent() {
        let (garde, valeur) = garder(None, "krea", &json!({ "seed": "7" }), "2026-12-15T10:00:00.000Z").unwrap();
        assert_eq!(garde, json!({ "seed": "7", "savedAt": "2026-12-15T10:00:00.000Z" }));
        let (_, valeur) = garder(
            Some(&valeur),
            "ltx",
            &json!({ "length": 5 }),
            "2026-12-15T11:00:00.000Z",
        )
        .unwrap();
        let (_, valeur) = garder(
            Some(&valeur),
            "krea",
            &json!({ "seed": "8" }),
            "2026-12-15T12:00:00.000Z",
        )
        .unwrap();
        let modeles = tous(Some(&valeur));
        assert_eq!(modeles.keys().collect::<Vec<_>>(), ["ltx", "krea"]);
        assert_eq!(modeles["krea"]["seed"], "8");
        let mut plein = Some(valeur);
        for rang in 0..PLUS {
            let quand = format!("2026-12-16T{:02}:{:02}:00.000Z", rang / 60, rang % 60);
            plein = Some(
                garder(plein.as_ref(), &format!("m{rang}"), &json!({}), &quand)
                    .unwrap()
                    .1,
            );
        }
        let modeles = tous(plein.as_ref());
        assert_eq!(modeles.len(), PLUS);
        assert!(!modeles.contains_key("ltx") && !modeles.contains_key("krea"));
        assert_eq!(
            garder(None, "a/b", &json!({}), "").unwrap_err().texte(),
            "Modèle invalide."
        );
        // Une valeur gardée illisible : aucun réglage, et le prochain enregistrement repart de là.
        assert!(tous(Some(&json!({ "models": null }))).is_empty());
    }
}
