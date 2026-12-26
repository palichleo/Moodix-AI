//! Les arguments d'un appel tels que les modèles les envoient vraiment (Agentix, `input.rs`) : un nombre écrit
//! comme un texte, un paramètre nommé comme dans un autre outil, un champ facultatif à `null`. Chaque réparation
//! n'est faite que quand le schéma ne laisse aucun doute. Le reste est dit au modèle avec la raison exacte, pour
//! qu'il corrige l'appel lui-même. Les messages sont ceux d'Agentix, mot pour mot.

use serde_json::{Map, Value};

/// Les noms que d'autres outils donnent au même paramètre.
const ALIAS: &[(&str, &[&str])] = &[
    ("path", &["file_path", "filepath", "file", "filename", "file_name"]),
    ("oldString", &["old_str", "old_text", "old", "search"]),
    ("newString", &["new_str", "new_text", "new", "replace", "replacement"]),
    ("command", &["cmd", "script"]),
    ("workdir", &["cwd", "working_directory", "directory"]),
    ("pattern", &["query", "regex"]),
    ("content", &["contents", "text"]),
    ("program", &["id", "number", "program_id", "program_number"]),
];

/// Un nom sans tirets ni soulignés, en minuscules.
fn plat(cle: &str) -> String {
    cle.chars()
        .filter(|c| *c != '_' && *c != '-')
        .flat_map(char::to_lowercase)
        .collect()
}

/// Les arguments d'un appel, un objet JSON.
pub fn lire(brut: &str) -> Result<Map<String, Value>, String> {
    let texte = if brut.trim().is_empty() { "{}" } else { brut.trim() };
    let mut valeur: Value = serde_json::from_str(texte).map_err(|erreur| {
        format!("arguments are not valid JSON ({erreur}). Call the tool again with one complete JSON object.")
    })?;
    // Certains gabarits encodent l'objet deux fois.
    if let Value::String(dedans) = &valeur
        && let Ok(decode) = serde_json::from_str(dedans)
    {
        valeur = decode;
    }
    match valeur {
        Value::Object(objet) => Ok(objet),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => {
            Err("arguments must be a JSON object".into())
        }
    }
}

fn genre(valeur: &Value) -> &'static str {
    match valeur {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(n) if n.is_i64() || n.is_u64() => "integer",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

/// La valeur d'un paramètre de type `voulu`, réparée quand le doute n'est pas permis ; rien : le paramètre part.
fn reparee(valeur: &Value, voulu: &str, exige: bool) -> Option<Value> {
    match valeur {
        Value::Null if !exige => None,
        Value::String(texte) if voulu == "integer" || voulu == "number" => texte
            .trim()
            .parse::<i64>()
            .map(Value::from)
            .ok()
            .or_else(|| {
                texte
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|n| n.is_finite())
                    .map(Value::from)
            })
            .or(Some(valeur.clone())),
        Value::String(texte) if voulu == "boolean" && (texte == "true" || texte == "false") => {
            Some(Value::Bool(texte == "true"))
        }
        Value::Number(_) | Value::Bool(_) if voulu == "string" => Some(Value::String(valeur.to_string())),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) | Value::Object(_) => {
            Some(valeur.clone())
        }
    }
}

/// Répare `saisis` d'après un schéma d'objet plat, ou dit ce qui ne va pas.
pub fn reparer(saisis: Map<String, Value>, parametres: &Value) -> Result<Value, String> {
    let Some(proprietes) = parametres["properties"]
        .as_object()
        .filter(|_| parametres["type"] == "object")
    else {
        return Ok(Value::Object(saisis));
    };
    let exiges: Vec<&str> = parametres["required"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let noms: Vec<&String> = proprietes.keys().collect();
    let mut sortie = Map::new();
    let mut inconnus = Vec::new();
    // Dans l'ordre des noms, comme Agentix les lisait (ses objets JSON étaient triés) : quand deux noms visent le
    // même paramètre, le premier l'emporte, et les inconnus se disent dans cet ordre.
    let mut cles: Vec<&String> = saisis.keys().collect();
    cles.sort();
    for cle in cles {
        let valeur = &saisis[cle];
        let cible = noms
            .iter()
            .find(|nom| **nom == cle)
            .or_else(|| noms.iter().find(|nom| plat(nom) == plat(cle)))
            .or_else(|| {
                noms.iter().find(|nom| {
                    ALIAS
                        .iter()
                        .any(|(cible, alias)| cible == &nom.as_str() && alias.iter().any(|a| plat(a) == plat(cle)))
                })
            });
        match cible {
            Some(nom) if *nom == cle || !(saisis.contains_key(*nom) || sortie.contains_key(*nom)) => {
                sortie.insert((*nom).clone(), valeur.clone());
            }
            Some(_) | None => inconnus.push(cle.clone()),
        }
    }
    for (nom, propriete) in proprietes {
        let Some(valeur) = sortie.get(nom).cloned() else {
            continue;
        };
        let voulu = propriete["type"].as_str().unwrap_or_default();
        match reparee(&valeur, voulu, exiges.contains(&nom.as_str())) {
            Some(valeur) => sortie.insert(nom.clone(), valeur),
            None => sortie.remove(nom),
        };
    }
    let mut problemes = Vec::new();
    for nom in &exiges {
        if sortie.get(*nom).is_none_or(Value::is_null) {
            problemes.push(format!("missing required parameter \"{nom}\""));
        }
    }
    for (nom, propriete) in proprietes {
        let Some(valeur) = sortie.get(nom).filter(|valeur| !valeur.is_null()) else {
            continue;
        };
        let Some(voulu) = propriete["type"].as_str() else {
            continue;
        };
        let vu = genre(valeur);
        if vu != voulu && !(voulu == "number" && vu == "integer") {
            let article = if voulu == "integer" { "an" } else { "a" };
            problemes.push(format!("\"{nom}\" must be {article} {voulu}, got {vu}"));
        }
    }
    let ferme = parametres["additionalProperties"] == false;
    if !ferme {
        for cle in &inconnus {
            sortie.insert(cle.clone(), saisis[cle].clone());
        }
    } else if !problemes.is_empty() && !inconnus.is_empty() {
        // Un paramètre de trop n'est laissé de côté en silence que quand l'appel est complet par ailleurs.
        let liste = inconnus
            .iter()
            .map(|cle| format!("\"{cle}\""))
            .collect::<Vec<_>>()
            .join(", ");
        problemes.push(format!(
            "unknown parameter{} {liste}",
            if inconnus.len() > 1 { "s" } else { "" }
        ));
    }
    if problemes.is_empty() {
        return Ok(Value::Object(sortie));
    }
    let facultatifs = noms
        .iter()
        .filter(|nom| !exiges.contains(&nom.as_str()))
        .map(|nom| format!("{nom}?"));
    let attendus: Vec<String> = exiges.iter().map(|nom| (*nom).to_owned()).chain(facultatifs).collect();
    Err(format!(
        "{}. Expected parameters: {}.",
        problemes.join("; "),
        attendus.join(", ")
    ))
}

#[cfg(test)]
mod essais;
