//! Les prises par leurs numéros (la part lue par le modèle de lib/takes.mjs) : une source `{ "take": 12 }` devient la
//! prise qu'elle désigne, et les appels gardés par la conversation sont relus par leurs numéros pour le modèle local.

use std::collections::HashMap;

use serde_json::{Map, Value, json};

use crate::valeur::{champ, entier, liste, role_est, texte, vrai};
use axolithe_core::{Code, Probleme};

fn nommee(valeur: &Value) -> bool {
    valeur.as_object().is_some_and(|objet| objet.contains_key("take"))
}

/// Combien de numéros un refus cite, les plus récents.
const CITES: usize = 12;

/// Les numéros qui existent, pour un refus : « 1, 2, 5 », « 31, 32 et 30 autres avant ».
pub fn existants(mut numeros: Vec<i64>, avant: &str) -> String {
    numeros.sort_unstable();
    let plus = numeros.len().saturating_sub(CITES);
    let dits: Vec<String> = numeros[plus..].iter().map(|n| format!("{avant}{n}")).collect();
    let reste = match plus {
        0 => String::new(),
        1 => " et 1 autre avant".into(),
        n => format!(" et {n} autres avant"),
    };
    format!("{}{reste}", dits.join(", "))
}

/// Le refus d'une prise qui n'est pas là : effacée, ou jamais faite, et alors lesquelles existent.
pub fn absente(numero: &Value, prises: &[Value], effacees: &[i64]) -> Probleme {
    let la: Vec<i64> = prises
        .iter()
        .filter(|prise| !vrai(champ(Some(prise), "trashed")))
        .filter_map(|prise| entier(champ(Some(prise), "take")))
        .collect();
    let probleme = if entier(Some(numero)).is_some_and(|n| effacees.contains(&n)) {
        Probleme::new(Code::AgentPriseEffacee)
    } else if la.is_empty() {
        Probleme::new(Code::AgentAucunePrise)
    } else {
        Probleme::new(Code::AgentPriseInconnue).avec("existantes", existants(la, ""))
    };
    probleme.avec("numero", crate::valeur::dit(Some(numero)))
}

/// Ce que l'interface dit à un modèle local, juste avant un message qui nomme une prise que ce projet n'a pas : Qwen 4,
/// sans cette ligne, en lançait la vidéo sept fois sur dix au lieu de le dire.
pub fn nommees_absentes(messages: &[Value], prises: &[Value]) -> Option<String> {
    let la = |numero: i64| prises.iter().any(|p| entier(champ(Some(p), "take")) == Some(numero));
    let absentes: Vec<String> = crate::citees::cites_dans(&crate::remarques::derniers_mots(messages))
        .iter()
        .filter(|cite| cite.genre == crate::citees::Genre::Prise && !la(cite.numero))
        .map(|cite| cite.numero.to_string())
        .collect();
    match absentes.split_last()? {
        (seule, []) => Some(format!("La prise {seule} n’existe pas dans ce projet.")),
        (derniere, avant) => Some(format!(
            "Les prises {} et {derniere} n’existent pas dans ce projet.",
            avant.join(", ")
        )),
    }
}

/// `takesToOutputs` : les sources d'un appel nommées par leur numéro, faites la prise qu'elles désignent.
/// `prises` : celles du projet `{take, id, index, conversationId}` ; `effacees` : les numéros effacés pour de bon.
pub fn prises_en_sorties(
    texte_: &str,
    prises: &[Value],
    conversation: Option<&str>,
    effacees: &[i64],
) -> Result<String, Probleme> {
    let Some(Value::Object(mut arguments)) = crate::json::lire(texte_) else {
        return Ok(texte_.to_string());
    };
    let promue = entier(arguments.get("reuse_output")).is_some();
    let nomme = arguments
        .values()
        .any(|valeur| nommee(valeur) || valeur.as_array().is_some_and(|liste| liste.iter().any(nommee)));
    if !promue && !nomme {
        return Ok(texte_.to_string());
    }
    let resoudre = |source: &Value| -> Result<Value, Probleme> {
        let mut reste = source.as_object().cloned().unwrap_or_default();
        let prise = reste.shift_remove("take").unwrap_or(Value::Null);
        for cle in ["index", "output", "conversation"] {
            reste.shift_remove(cle);
        }
        let trouvee = prises
            .iter()
            .find(|item| champ(Some(item), "take").is_some_and(|t| crate::valeur::identiques(t, &prise)));
        let Some(trouvee) = trouvee else {
            return Err(absente(&prise, prises, effacees));
        };
        reste.insert(
            "output".into(),
            champ(Some(trouvee), "id").cloned().unwrap_or(Value::Null),
        );
        if let Some(rang) = champ(Some(trouvee), "index").filter(|r| vrai(Some(r))) {
            reste.insert("index".into(), rang.clone());
        }
        let sienne = champ(Some(trouvee), "conversationId");
        if sienne.and_then(Value::as_str) != conversation {
            reste.insert("conversation".into(), sienne.cloned().unwrap_or(Value::Null));
        }
        Ok(Value::Object(reste))
    };
    let cles: Vec<String> = arguments.keys().cloned().collect();
    for cle in cles {
        let valeur = arguments[&cle].clone();
        if nommee(&valeur) {
            arguments.insert(cle, resoudre(&valeur)?);
        } else if let Value::Array(liste) = valeur {
            let nouvelle: Result<Vec<Value>, Probleme> = liste
                .iter()
                .map(|item| if nommee(item) { resoudre(item) } else { Ok(item.clone()) })
                .collect();
            arguments.insert(cle, Value::Array(nouvelle?));
        }
    }
    if let Some(numero) = arguments
        .get("reuse_output")
        .filter(|v| entier(Some(v)).is_some())
        .cloned()
    {
        let sortie = resoudre(&json!({"take": numero}))?;
        arguments.insert(
            "reuse_output".into(),
            sortie.get("output").cloned().unwrap_or(Value::Null),
        );
    }
    Ok(crate::json::ecrire(&Value::Object(arguments)))
}

/// `callsByNumber` : les appels gardés par la conversation relus par les numéros de leurs sources.
/// `prises` : `{take, id, index}` ; `references` : `{id, reference}`.
pub fn appels_par_numeros(messages: &[Value], prises: &[Value], references: &[Value]) -> Vec<Value> {
    let mut pris: HashMap<String, Value> = HashMap::new();
    for item in prises {
        let rang = champ(Some(item), "index")
            .filter(|r| vrai(Some(r)))
            .map_or("0".to_string(), |r| crate::valeur::dit(Some(r)));
        let cle = format!("{}/{rang}", crate::valeur::dit(champ(Some(item), "id")));
        pris.insert(cle, champ(Some(item), "take").cloned().unwrap_or(Value::Null));
    }
    let mut referencees: HashMap<String, Value> = HashMap::new();
    for item in references {
        referencees.insert(
            crate::valeur::dit(champ(Some(item), "id")),
            champ(Some(item), "reference").cloned().unwrap_or(Value::Null),
        );
    }
    let source = |valeur: &Value| -> Value {
        let Some(objet) = valeur.as_object() else {
            return valeur.clone();
        };
        let mut reste = objet.clone();
        let sortie = reste.shift_remove("output");
        let rang = reste.shift_remove("index");
        reste.shift_remove("conversation");
        let ressource = reste.shift_remove("resource");
        if let Some(sortie) = &sortie {
            let rang = rang
                .as_ref()
                .filter(|r| vrai(Some(r)))
                .map_or("0".to_string(), |r| crate::valeur::dit(Some(r)));
            if let Some(prise) = pris.get(&format!("{}/{rang}", crate::valeur::dit(Some(sortie)))) {
                let mut nouvelle = Map::new();
                nouvelle.insert("take".into(), prise.clone());
                nouvelle.extend(reste);
                return Value::Object(nouvelle);
            }
        }
        if let Some(numero) = ressource
            .as_ref()
            .and_then(|r| referencees.get(&crate::valeur::dit(Some(r))))
        {
            let mut nouvelle = Map::new();
            nouvelle.insert("ref".into(), numero.clone());
            nouvelle.extend(reste);
            return Value::Object(nouvelle);
        }
        valeur.clone()
    };
    let reecrire = |texte_: &str| -> String {
        let Some(Value::Object(arguments)) = crate::json::lire(texte_) else {
            return texte_.to_string();
        };
        let mut propres = arguments.clone();
        let ressource_id = propres.shift_remove("resource_id");
        let ressource_ids = propres.shift_remove("resource_ids");
        let cles: Vec<String> = propres.keys().cloned().collect();
        for cle in cles {
            let valeur = propres[&cle].clone();
            let nouvelle = match valeur {
                Value::Array(liste) => Value::Array(liste.iter().map(source).collect()),
                autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => {
                    source(&autre)
                }
            };
            propres.insert(cle, nouvelle);
        }
        if let Some(reprise) = propres
            .get("reuse_output")
            .map(|r| format!("{}/0", crate::valeur::dit(Some(r))))
            && let Some(prise) = pris.get(&reprise)
        {
            propres.insert("reuse_output".into(), prise.clone());
        }
        if propres.get("reuse_output").is_none()
            && let Some(prise) = pris.get("undefined/0")
        {
            propres.insert("reuse_output".into(), prise.clone());
        }
        let lues: Vec<Value> = match ressource_ids
            .as_ref()
            .filter(|v| !v.is_null())
            .or(ressource_id.as_ref().filter(|v| !v.is_null()))
        {
            Some(Value::Array(liste)) => liste.clone(),
            Some(une) => vec![une.clone()],
            None => Vec::new(),
        };
        if !lues.is_empty()
            && lues
                .iter()
                .all(|id| referencees.contains_key(&crate::valeur::dit(Some(id))))
        {
            let numeros: Vec<Value> = lues
                .iter()
                .map(|id| referencees[&crate::valeur::dit(Some(id))].clone())
                .collect();
            propres.insert("refs".into(), Value::Array(numeros));
        } else {
            if let Some(id) = ressource_id.filter(|v| vrai(Some(v))) {
                propres.insert("resource_id".into(), id);
            }
            if let Some(ids) = ressource_ids.filter(|v| vrai(Some(v))) {
                propres.insert("resource_ids".into(), ids);
            }
        }
        let dit = crate::json::ecrire(&Value::Object(propres));
        if dit == crate::json::ecrire(&Value::Object(arguments)) {
            texte_.to_string()
        } else {
            dit
        }
    };
    messages
        .iter()
        .map(|message| {
            if !role_est(message, "assistant") || !champ(Some(message), "tool_calls").is_some_and(Value::is_array) {
                return message.clone();
            }
            let appels: Vec<Value> = liste(Some(message), "tool_calls")
                .iter()
                .map(|appel| {
                    let mut nouveau = appel.as_object().cloned().unwrap_or_default();
                    let mut fonction = champ(Some(appel), "function")
                        .and_then(Value::as_object)
                        .cloned()
                        .unwrap_or_default();
                    let arguments = texte(champ(Some(appel), "function"), "arguments");
                    let reecrits = match arguments {
                        Some(a) => Value::String(reecrire(a)),
                        None => champ(champ(Some(appel), "function"), "arguments")
                            .cloned()
                            .unwrap_or(Value::Null),
                    };
                    if arguments.is_some() || fonction.contains_key("arguments") {
                        fonction.insert("arguments".into(), reecrits);
                    }
                    nouveau.insert("function".into(), Value::Object(fonction));
                    Value::Object(nouveau)
                })
                .collect();
            let mut nouveau = message.as_object().cloned().unwrap_or_default();
            nouveau.insert("tool_calls".into(), Value::Array(appels));
            Value::Object(nouveau)
        })
        .collect()
}
