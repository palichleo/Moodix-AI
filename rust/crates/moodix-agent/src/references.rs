//! Les références du projet telles que le modèle les lit (lib/resources.mjs : `shownCatalog`,
//! `resourceCatalogPrompt`, `resourceReadIds`, les outils de lecture, `refsToIds`) et celles que l'utilisateur cite
//! sans que l'appel les passe (lib/cited-resources.mjs, la part lue par le modèle).

use serde_json::{Map, Value, json};

use crate::formulation::Formulation;
use crate::motif;
use crate::motifs::trouve;
use crate::textes::consignes;
use crate::valeur::{champ, ecrit_par_l_utilisateur, entier, role_est, texte};
use moodix_core::{Code, Probleme};

/// Ce que le catalogue garde au plus pour le modèle, en caractères (`budget` de `shownCatalog`).
pub const BUDGET: usize = 120_000;

/// `shownCatalog` : la liste lue par le modèle. `catalogue` : les références actives `{id, reference, label, name,
/// description, type, width?, height?, duration?, frameTimes?, uses, usedAt}` ; `citees` : leurs numéros cités.
pub fn catalogue_montre(catalogue: &[Value], citees: &[i64], budget: usize) -> Vec<Value> {
    let montrer = |items: &[&Value]| -> Vec<Value> {
        items
            .iter()
            .map(|item| {
                let mut objet = item.as_object().cloned().unwrap_or_default();
                objet.shift_remove("uses");
                objet.shift_remove("usedAt");
                Value::Object(objet)
            })
            .collect()
    };
    let mut gardes: Vec<&Value> = catalogue.iter().collect();
    let mut partants: Vec<&Value> = catalogue
        .iter()
        .filter(|item| !entier(champ(Some(item), "reference")).is_some_and(|n| citees.contains(&n)))
        .collect();
    let usages = |item: &Value| {
        crate::valeur::fini(champ(Some(item), "uses"))
            .filter(|n| *n != 0.0)
            .unwrap_or(0.0)
    };
    let date = |item: &Value| texte(Some(item), "usedAt").unwrap_or_default().to_string();
    partants.sort_by(|a, b| {
        usages(a)
            .partial_cmp(&usages(b))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| date(a).cmp(&date(b)))
    });
    let mut partants = partants.into_iter();
    while moodix_store::js::longueur(&crate::json::ecrire(&Value::Array(montrer(&gardes)))) > budget {
        let Some(partant) = partants.next() else { break };
        gardes.retain(|item| !std::ptr::eq(*item, partant));
    }
    montrer(&gardes)
}

/// `resourceCatalogPrompt` : la liste des références dite au modèle, ou ''.
pub fn texte_du_catalogue(catalogue: &[Value], citees: &[i64], formulation: Formulation) -> String {
    let montre = catalogue_montre(catalogue, citees, BUDGET);
    if montre.is_empty() {
        return String::new();
    }
    let sans_ids: Vec<Value> = montre
        .iter()
        .map(|item| {
            let mut objet = item.as_object().cloned().unwrap_or_default();
            objet.shift_remove("id");
            objet.shift_remove("reference");
            Value::Object(objet)
        })
        .collect();
    let donnees = crate::json::ecrire(&Value::Array(sans_ids));
    let c = consignes();
    match formulation {
        Formulation::Capable => format!("{}{donnees}{}", c.references_capable_avant, c.references_capable_apres),
        Formulation::Rails => format!("{}{donnees}{}", c.references_avant, c.references_apres),
    }
}

/// La lecture des références par leurs numéros, pour un grand modèle (`capableResourceTool`).
pub fn outil_references_capable() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "local_read_resource",
            "description": consignes().lecture_references,
            "parameters": {
                "type": "object",
                "properties": {
                    "refs": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 8,
                        "uniqueItems": true,
                        "items": {"type": "integer", "minimum": 1},
                        "description": "Numbers of the references to look at (#ref2 is 2).",
                    },
                },
                "required": ["refs"],
                "additionalProperties": false,
            },
        },
    })
}

/// La même pour le modèle local : les numéros qu'il y a, et autant que le tour peut encore en lire
/// (`localResourceTool`).
pub fn outil_references_local(actives: &[Value], reste: i64) -> Value {
    let mut outil = outil_references_capable();
    if let Some(refs) = outil
        .pointer_mut("/function/parameters/properties/refs")
        .and_then(Value::as_object_mut)
    {
        let numeros: Vec<Value> = actives
            .iter()
            .map(|item| champ(Some(item), "reference").cloned().unwrap_or(Value::Null))
            .collect();
        refs.insert("items".into(), json!({"type": "integer", "enum": numeros}));
        refs.insert("maxItems".into(), json!(1.max(8.min(reste))));
    }
    outil
}

/// `resourceReadIds` : les références qu'une lecture demande.
pub fn ids_a_lire(arguments: &Value) -> Result<Vec<String>, Probleme> {
    let Some(objet) = arguments.as_object() else {
        return Err(Probleme::new(Code::AgentChoisirRessource));
    };
    if objet.keys().any(|cle| cle != "resource_id" && cle != "resource_ids")
        || objet.contains_key("resource_id") == objet.contains_key("resource_ids")
    {
        return Err(Probleme::new(Code::AgentChoisirRessource));
    }
    let ids: Vec<Value> = match objet.get("resource_id") {
        Some(un) => vec![un.clone()],
        None => match objet.get("resource_ids") {
            Some(Value::Array(liste)) => liste.clone(),
            _ => return Err(Probleme::new(Code::AgentLireUneAHuit)),
        },
    };
    let distincts = ids
        .iter()
        .enumerate()
        .all(|(rang, id)| !ids[..rang].iter().any(|autre| crate::valeur::identiques(autre, id)));
    if ids.is_empty() || ids.len() > 8 || !distincts {
        return Err(Probleme::new(Code::AgentLireUneAHuit));
    }
    ids.iter()
        .map(|id| match id.as_str() {
            Some(id) if moodix_store::js::est_uuid(id) => Ok(id.to_string()),
            _ => Err(Probleme::new(Code::RessourceInvalide)),
        })
        .collect()
}

/// `refsToIds` : les arguments d'un appel avec les références nommées par leur numéro faites ces références.
pub fn numeros_en_ids(texte_: &str, catalogue: &[Value]) -> Result<String, Probleme> {
    let Some(Value::Object(mut arguments)) = crate::json::lire(texte_) else {
        return Ok(texte_.to_string());
    };
    let trouver = |numero: &Value| -> Result<Value, Probleme> {
        catalogue
            .iter()
            .find(|item| champ(Some(item), "reference").is_some_and(|r| crate::valeur::identiques(r, numero)))
            .map(|item| champ(Some(item), "id").cloned().unwrap_or(Value::Null))
            .ok_or_else(|| Probleme::new(Code::AgentReferenceInconnue).avec("numero", crate::valeur::dit(Some(numero))))
    };
    let nommee = |valeur: &Value| valeur.as_object().is_some_and(|o| o.contains_key("ref"));
    let mut change = false;
    if let Some(Value::Array(refs)) = arguments.get("refs").cloned()
        && !arguments.contains_key("resource_ids")
        && !arguments.contains_key("resource_id")
    {
        arguments.shift_remove("refs");
        let ids: Result<Vec<Value>, Probleme> = refs.iter().map(&trouver).collect();
        arguments.insert("resource_ids".into(), Value::Array(ids?));
        change = true;
    }
    let resoudre = |valeur: &Value| -> Result<Value, Probleme> {
        let mut reste = valeur.as_object().cloned().unwrap_or_default();
        let numero = reste.shift_remove("ref").unwrap_or(Value::Null);
        reste.insert("resource".into(), trouver(&numero)?);
        Ok(Value::Object(reste))
    };
    let cles: Vec<String> = arguments.keys().cloned().collect();
    for cle in cles {
        let valeur = arguments[&cle].clone();
        if nommee(&valeur) {
            arguments.insert(cle, resoudre(&valeur)?);
            change = true;
        } else if let Value::Array(liste) = &valeur
            && liste.iter().any(nommee)
        {
            let nouvelle: Result<Vec<Value>, Probleme> = liste
                .iter()
                .map(|item| if nommee(item) { resoudre(item) } else { Ok(item.clone()) })
                .collect();
            arguments.insert(cle, Value::Array(nouvelle?));
            change = true;
        }
    }
    Ok(if change {
        crate::json::ecrire(&Value::Object(arguments))
    } else {
        texte_.to_string()
    })
}

const MARQUE: &str = "n’est pas transmis à l’outil";
const MARQUES: [&str; 2] = [MARQUE, "n’est pas transmise à l’outil"];
const GENERATEURS: [&str; 3] = ["create_image", "create_video", "replace_character"];
const VIDEOS: [&str; 3] = ["create_video", "extend_video", "replace_character"];

fn texte_du(message: &Value) -> String {
    match champ(Some(message), "content") {
        Some(Value::String(t)) => t.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .map(|p| texte(Some(p), "text").unwrap_or_default())
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    }
}

/// Les références image actives que le dernier message nomme (`citedImages`).
pub fn images_citees<'a>(messages: &[Value], catalogue: &'a [Value]) -> Vec<&'a Value> {
    let numeros = moodix_store::references::cites::numeros_cites(messages);
    if numeros.is_empty() {
        return Vec::new();
    }
    catalogue
        .iter()
        .filter(|item| {
            texte(Some(item), "type") == Some("image")
                && entier(champ(Some(item), "reference")).is_some_and(|n| numeros.contains(&n))
        })
        .collect()
}

/// Si le modèle a déjà appris, pour cette demande, qu'une image citée est laissée de côté (`citedSaid`).
pub fn citees_dites(messages: &[Value]) -> bool {
    let Some(dernier) = messages.iter().rposition(ecrit_par_l_utilisateur) else {
        return false;
    };
    messages[dernier + 1..]
        .iter()
        .any(|m| role_est(m, "tool") && MARQUES.iter().any(|marque| texte_du(m).contains(marque)))
}

/// Si un appel qui laisse une image citée est renvoyé pour elle (`citedAsked`).
pub fn citees_demandees(nom: &str, formulation: Formulation) -> bool {
    !(formulation == Formulation::Capable && nom == "create_image")
}

motif!(reprise, r#""reuse_output"\s*:"#, "");

/// Si les arguments passent une image par sa place parmi celles jointes (`byPosition`).
fn par_position(passe: &str) -> bool {
    let Some(lus) = crate::json::lire(passe) else {
        return false;
    };
    let valeurs: Vec<&Value> = lus.as_object().map(|o| o.values().collect()).unwrap_or_default();
    valeurs.iter().any(|valeur| {
        let sources: Vec<&Value> = match valeur {
            Value::Array(liste) => liste.iter().collect(),
            autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => {
                vec![*autre]
            }
        };
        sources
            .iter()
            .any(|s| s.as_object().is_some_and(|o| o.contains_key("image")))
    })
}

/// Les références image que le dernier message nomme et que cet appel laisse (`citedUnused`).
pub fn citees_laissees<'a>(
    messages: &[Value],
    catalogue: &'a [Value],
    nom: &str,
    arguments: &str,
    formulation: Formulation,
) -> Vec<&'a Value> {
    if !GENERATEURS.contains(&nom) || !citees_demandees(nom, formulation) || citees_dites(messages) {
        return Vec::new();
    }
    if trouve(reprise(), arguments) || par_position(arguments) {
        return Vec::new();
    }
    images_citees(messages, catalogue)
        .into_iter()
        .filter(|item| !arguments.contains(&crate::valeur::dit(champ(Some(item), "id"))))
        .collect()
}

fn role_en_mots(role: &str) -> String {
    match role {
        "source" => "image à modifier",
        "start_image" => "image de départ",
        "end_image" => "image de fin",
        "reference" => "référence",
        autre => autre,
    }
    .to_string()
}

/// Ce que le modèle apprend : quelle image manque, et comment la passer (`citedMessage`).
pub fn message_des_citees(laissees: &[&Value], roles: Option<&[String]>, verbe: &str) -> String {
    let liste = laissees
        .iter()
        .map(|item| {
            format!(
                "{} ({{\"ref\": {}}})",
                crate::valeur::dit(champ(Some(item), "label")),
                crate::valeur::dit(champ(Some(item), "reference"))
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    let nommes: Vec<String> = match roles {
        Some(roles) if !roles.is_empty() => roles.to_vec(),
        _ if !verbe.is_empty() => crate::catalogue::roles_d_image(verbe),
        _ => Vec::new(),
    };
    let ou = if nommes.is_empty() {
        String::new()
    } else {
        let mots: Vec<String> = nommes
            .iter()
            .map(|role| format!("{} : {role}", role_en_mots(role)))
            .collect();
        let un_de = if mots.len() > 1 {
            format!("{} ou {}", mots[..mots.len() - 1].join(", "), mots[mots.len() - 1])
        } else {
            mots[0].clone()
        };
        format!(" ({un_de})")
    };
    let sortie = if VIDEOS.contains(&verbe) {
        format!(
            " Si l’utilisateur ne veut pas de {} dans la vidéo, refais le même appel.",
            if laissees.len() > 1 {
                "ces images"
            } else {
                "cette image"
            }
        )
    } else {
        String::new()
    };
    format!(
        "L’utilisateur cite {liste} : ce qu’il cite {MARQUE}. Décrire une image dans le prompt ne la montre pas au générateur. Refais l’appel en la passant dans le rôle qui convient à sa demande{ou}.{sortie}"
    )
}

/// Ce que l'utilisateur lit sur une proposition qui laisse une image qu'il a nommée (`citedNote`).
pub fn note_des_citees(
    laissees: &[&Value],
    workflow: &str,
    ici: &[String],
    aucune: bool,
    autre: Option<&str>,
    suite: bool,
) -> String {
    let plusieurs = laissees.len() > 1;
    let etiquettes: Vec<String> = laissees
        .iter()
        .map(|item| crate::valeur::dit(champ(Some(item), "label")))
        .collect();
    let liste = if plusieurs {
        format!(
            "{} et {}",
            etiquettes[..etiquettes.len() - 1].join(", "),
            etiquettes[etiquettes.len() - 1]
        )
    } else {
        etiquettes.first().cloned().unwrap_or_else(|| "undefined".into())
    };
    let la = if plusieurs { "les" } else { "la" };
    let pourquoi = if !ici.is_empty() {
        String::new()
    } else if aucune {
        format!(
            " : {workflow} ne prend pas d’image{}",
            if suite { " pour la suite d’une vidéo" } else { "" }
        )
    } else {
        format!(
            " : {workflow} n’a pas de place pour {} avec les autres entrées",
            if plusieurs { "elles" } else { "elle" }
        )
    };
    let ailleurs = match autre {
        Some(autre) if ici.is_empty() && !autre.is_empty() => format!(" {autre} peut {la} recevoir."),
        _ => String::new(),
    };
    format!(
        "{liste} {}{pourquoi}. Le générateur ne {la} verra pas, seul le prompt peut {la} décrire.{ailleurs}",
        if plusieurs {
            "ne sont pas transmises"
        } else {
            "n’est pas transmise"
        }
    )
}

/// Les références d'une conversation qui n'ont jamais été montrées au modèle et qu'un appel passe : ce que le modèle
/// lit avec elles (`SEEN_NOTE`).
pub fn note_non_vues() -> &'static str {
    &consignes().references_non_vues
}

/// Les références du catalogue du store, sous la forme que le modèle lit (avec `uses` et `usedAt` pour le rangement).
pub fn depuis_le_store(articles: &[moodix_store::references::Article]) -> Vec<Value> {
    articles.iter().map(moodix_store::references::Article::entier).collect()
}

/// `{id, reference}` de chaque référence active, pour les appels relus par leurs numéros.
pub fn ids_et_numeros(catalogue: &[Value]) -> Vec<Value> {
    catalogue
        .iter()
        .map(|item| {
            let mut objet = Map::new();
            objet.insert("id".into(), champ(Some(item), "id").cloned().unwrap_or(Value::Null));
            objet.insert(
                "reference".into(),
                champ(Some(item), "reference").cloned().unwrap_or(Value::Null),
            );
            Value::Object(objet)
        })
        .collect()
}
