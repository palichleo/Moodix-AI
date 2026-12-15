//! L'outil qui regarde des prises (lib/output-tools.mjs) : par leurs numéros, plusieurs en un appel ; un résultat
//! sans numéro se lit encore par son `run_id`.

use std::collections::HashMap;

use serde_json::{Map, Value, json};

use crate::textes::consignes;
use crate::valeur::{champ, entier, liste, possede, texte, vrai};
use moodix_core::{Code, Probleme};

/// Combien de prises un appel regarde ensemble : ce qu'une planche tient (`TAKES_AT_ONCE`).
pub const PRISES_D_UN_COUP: usize = 12;
pub const OUTIL_SORTIE: &str = "local_read_output";

fn propriete_prises() -> Map<String, Value> {
    json!({
        "type": "array",
        "items": {"type": "integer", "minimum": 1},
        "minItems": 1,
        "maxItems": PRISES_D_UN_COUP,
        "description": "Numbers of the takes to look at, as the user says them (« les prises 47, 49 et 50 » is [47, 49, 50]).",
    })
    .as_object()
    .cloned()
    .unwrap_or_default()
}

fn outil_de_base() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": OUTIL_SORTIE,
            "description": consignes().lecture_sortie,
            "parameters": {
                "type": "object",
                "properties": {
                    "run_id": {"type": "string", "description": "run_id from a generation result in this conversation."},
                    "output_index": {"type": "integer", "minimum": 0, "maximum": 63, "description": "Zero-based output index; defaults to 0."},
                },
                "required": ["run_id"],
                "additionalProperties": false,
            },
        },
    })
}

/// La lecture telle qu'un grand modèle la reçoit (`capableOutputTool`) : la même à chaque demande.
pub fn outil_sortie_capable() -> Value {
    let mut prises = propriete_prises();
    prises.insert(
        "description".into(),
        json!("Numbers of the takes to look at (« PRISE 12 » is 12), up to twelve at once."),
    );
    json!({
        "type": "function",
        "function": {
            "name": OUTIL_SORTIE,
            "description": consignes().lecture_prises_capable,
            "parameters": {
                "type": "object",
                "properties": {
                    "takes": prises,
                    "run_id": {"type": "string", "description": "Only for a result that has no take number: its run_id."},
                    "output_index": {"type": "integer", "minimum": 0, "maximum": 63, "description": "Position of the output in its run; 0 by default."},
                },
                "required": [],
                "additionalProperties": false,
            },
        },
    })
}

/// L'outil restreint aux résultats de cette conversation, ou rien (`outputToolFor`). `ailleurs` : des prises
/// d'autres conversations du projet dont l'utilisateur parle.
pub fn outil_sortie(creations: &[Value], ailleurs: &[Value]) -> Option<Value> {
    let utiles: Vec<&Value> = creations
        .iter()
        .filter(|c| texte(Some(c), "id").is_some() && !liste(Some(c), "outputs").is_empty())
        .collect();
    if utiles.is_empty() && ailleurs.is_empty() {
        return None;
    }
    let mut outil = outil_de_base();
    let mut numeros: Vec<i64> = utiles
        .iter()
        .flat_map(|c| liste(Some(c), "outputs"))
        .map(|s| champ(Some(s), "take"))
        .chain(ailleurs.iter().map(|item| champ(Some(item), "take")))
        .filter_map(entier)
        .collect();
    numeros.sort_unstable();
    numeros.dedup();
    let sans_numero: Vec<&&Value> = utiles
        .iter()
        .filter(|c| {
            liste(Some(c), "outputs")
                .iter()
                .any(|s| !vrai(champ(Some(s), "removed")) && entier(champ(Some(s), "take")).is_none())
        })
        .collect();
    let fonction = outil["function"].as_object_mut()?;
    let mut proprietes = fonction["parameters"]["properties"]
        .as_object()
        .cloned()
        .unwrap_or_default();
    if sans_numero.is_empty() {
        proprietes.shift_remove("run_id");
        proprietes.shift_remove("output_index");
    } else {
        let ids: Vec<Value> = sans_numero
            .iter()
            .filter_map(|c| champ(Some(c), "id").cloned())
            .collect();
        let plus = sans_numero
            .iter()
            .map(|c| liste(Some(c), "outputs").len())
            .max()
            .unwrap_or(0) as i64;
        if let Some(run) = proprietes.get_mut("run_id").and_then(Value::as_object_mut) {
            run.insert("enum".into(), Value::Array(ids));
        }
        if let Some(rang) = proprietes.get_mut("output_index").and_then(Value::as_object_mut) {
            rang.insert("maximum".into(), json!(63.min(plus - 1)));
        }
    }
    if !numeros.is_empty() {
        let mots = &consignes().lecture_prises;
        let description = if ailleurs.is_empty() {
            mots.clone()
        } else {
            mots.replacen("of this conversation", "of the project", 1)
        };
        fonction.insert("description".into(), json!(description));
        let mut prises = propriete_prises();
        prises.insert("items".into(), json!({"type": "integer", "enum": numeros}));
        prises.insert("maxItems".into(), json!(PRISES_D_UN_COUP.min(numeros.len())));
        let mut toutes = Map::new();
        toutes.insert("takes".into(), Value::Object(prises));
        toutes.extend(proprietes);
        proprietes = toutes;
    }
    let requis = if !numeros.is_empty() {
        if sans_numero.is_empty() {
            json!(["takes"])
        } else {
            json!([])
        }
    } else {
        json!(["run_id"])
    };
    if let Some(parametres) = fonction.get_mut("parameters").and_then(Value::as_object_mut) {
        parametres.insert("properties".into(), Value::Object(proprietes));
        parametres.insert("required".into(), requis);
    }
    Some(outil)
}

/// Une prise à regarder, trouvée par son numéro (`takesToRead`).
#[derive(Debug, Clone, PartialEq)]
pub struct PriseALire {
    pub take: i64,
    pub run_id: Value,
    pub output_index: Value,
    pub media_type: Value,
    pub workflow_name: Option<Value>,
    pub conversation_id: Option<Value>,
}

/// `takesToRead(args, runs, { erased, takes })`.
pub fn prises_a_lire(
    arguments: &Value,
    creations: &[Value],
    effacees: &[i64],
    prises: &[Value],
) -> Result<Vec<PriseALire>, Probleme> {
    let numeros = champ(Some(arguments), "takes").and_then(Value::as_array);
    let valides = arguments.is_object()
        && arguments
            .as_object()
            .is_some_and(|objet| objet.keys().all(|cle| cle == "takes"))
        && numeros.is_some_and(|n| {
            !n.is_empty() && n.len() <= PRISES_D_UN_COUP && n.iter().all(|x| entier(Some(x)).is_some_and(|x| x >= 1))
        });
    if !valides {
        return Err(Probleme::new(Code::AgentNumerosDePriseInvalides));
    }
    let mut connues: HashMap<i64, PriseALire> = HashMap::new();
    for creation in creations {
        for (rang, sortie) in liste(Some(creation), "outputs").iter().enumerate() {
            if let Some(take) = entier(champ(Some(sortie), "take")) {
                connues.insert(
                    take,
                    PriseALire {
                        take,
                        run_id: champ(Some(creation), "id").cloned().unwrap_or(Value::Null),
                        output_index: json!(rang),
                        media_type: json!(
                            texte(Some(creation), "mediaType")
                                .filter(|m| !m.is_empty())
                                .unwrap_or("image")
                        ),
                        workflow_name: Some(champ(Some(creation), "workflowName").cloned().unwrap_or(Value::Null)),
                        conversation_id: None,
                    },
                );
            }
        }
    }
    let mut vus = Vec::new();
    let mut lues = Vec::new();
    for numero in numeros.into_iter().flatten().filter_map(|n| entier(Some(n))) {
        if vus.contains(&numero) {
            continue;
        }
        vus.push(numero);
        if let Some(connue) = connues.get(&numero) {
            lues.push(connue.clone());
            continue;
        }
        let Some(trouvee) = prises
            .iter()
            .find(|item| entier(champ(Some(item), "take")) == Some(numero))
        else {
            let code = if effacees.contains(&numero) {
                Code::AgentPriseEffacee
            } else {
                Code::AgentPriseInconnue
            };
            return Err(Probleme::new(code).avec("numero", numero).statut(404));
        };
        lues.push(PriseALire {
            take: numero,
            run_id: champ(Some(trouvee), "id").cloned().unwrap_or(Value::Null),
            output_index: champ(Some(trouvee), "index").cloned().unwrap_or(Value::Null),
            media_type: champ(Some(trouvee), "mediaType").cloned().unwrap_or(Value::Null),
            workflow_name: None,
            conversation_id: Some(champ(Some(trouvee), "conversationId").cloned().unwrap_or(Value::Null)),
        });
    }
    let _ = possede;
    Ok(lues)
}
