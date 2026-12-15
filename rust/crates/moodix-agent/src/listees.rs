//! Les créations que les outils du petit modèle local listent une à une (lib/listed-takes.mjs) : les dernières de
//! chaque sorte, celles que le dernier échange écrit, celles que le dernier message nomme, la prise à l'écran, et
//! ce dont elles sont faites. Un grand modèle ne reçoit aucune liste.

use std::collections::HashSet;

use serde_json::Value;

use crate::citees::{Genre, cites_dans};
use crate::formulation::Ecran;
use crate::motif;
use crate::valeur::{champ, ecrit_par_l_utilisateur, entier, liste, texte};

/// Combien de créations de chaque sorte (`LISTED`).
pub const LISTEES: usize = 8;

motif!(uuid, r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", "");

fn sorte(item: &Value) -> String {
    texte(Some(item), "mediaType")
        .filter(|m| !m.is_empty())
        .unwrap_or("image")
        .to_string()
}

/// Les textes d'un message où un identifiant ou un numéro peut être écrit : ses mots, ses appels (`textsOf`).
fn textes_de(message: Option<&Value>) -> Vec<String> {
    let mut textes = Vec::new();
    match champ(message, "content") {
        Some(Value::String(t)) => textes.push(t.clone()),
        Some(Value::Array(parties)) => {
            for partie in parties {
                if texte(Some(partie), "type") == Some("text")
                    && let Some(t) = texte(Some(partie), "text")
                {
                    textes.push(t.to_string());
                }
            }
        }
        _ => {}
    }
    for appel in liste(message, "tool_calls") {
        if let Some(arguments) = texte(champ(Some(appel), "function"), "arguments") {
            textes.push(arguments.to_string());
        }
    }
    textes
}

/// Ce que les outils du modèle local listent (`listedSources`) : les créations gardées, dans leur ordre, et les
/// prises d'autres conversations du projet que le message nomme ou dont il est informé (`read`).
pub struct Listees {
    pub creations: Vec<Value>,
    pub lues: Vec<Value>,
}

pub fn sources_listees(
    creations: &[Value],
    prises: &[Value],
    messages: &[Value],
    ecran: Option<&Ecran>,
    avant: Option<&Ecran>,
    marquees: &[i64],
    par: usize,
) -> Listees {
    let mut numeros: HashSet<i64> = marquees.iter().copied().collect();
    for t in textes_de(messages.iter().rev().find(|m| ecrit_par_l_utilisateur(m))) {
        for cite in cites_dans(&t) {
            if cite.genre == Genre::Prise {
                numeros.insert(cite.numero);
            }
        }
    }
    for vue in [ecran, avant].into_iter().flatten() {
        numeros.insert(vue.take);
    }
    let rangs: Vec<usize> = messages
        .iter()
        .enumerate()
        .filter(|(_, m)| ecrit_par_l_utilisateur(m))
        .map(|(r, _)| r)
        .collect();
    let depuis = if rangs.len() > 1 { rangs[rangs.len() - 2] } else { 0 };
    let mut ids: HashSet<String> = HashSet::new();
    for message in &messages[depuis.min(messages.len())..] {
        for t in textes_de(Some(message)) {
            for trouve in uuid().find_iter(&t).flatten() {
                ids.insert(trouve.as_str().to_string());
            }
        }
    }
    let mut gardes: Vec<String> = Vec::new();
    let mut comptes: Vec<(String, usize)> = Vec::new();
    for creation in creations {
        let genre = sorte(creation);
        let compte = match comptes.iter_mut().find(|(g, _)| *g == genre) {
            Some((_, n)) => {
                *n += 1;
                *n
            }
            None => {
                comptes.push((genre, 1));
                1
            }
        };
        let id = crate::valeur::dit(champ(Some(creation), "id"));
        let nommee = liste(Some(creation), "outputs")
            .iter()
            .any(|s| entier(champ(Some(s), "take")).is_some_and(|n| numeros.contains(&n)));
        if (compte <= par || ids.contains(&id) || nommee) && !gardes.contains(&id) {
            gardes.push(id);
        }
    }
    let siennes: Vec<String> = creations
        .iter()
        .map(|c| crate::valeur::dit(champ(Some(c), "id")))
        .collect();
    for id in gardes.clone() {
        let Some(creation) = creations
            .iter()
            .find(|c| crate::valeur::dit(champ(Some(c), "id")) == id)
        else {
            continue;
        };
        for reference in liste(champ(Some(creation), "parameters"), "references") {
            if let Some(source) = champ(Some(reference), "output_id").map(|v| crate::valeur::dit(Some(v)))
                && siennes.contains(&source)
                && !gardes.contains(&source)
            {
                gardes.push(source);
            }
        }
    }
    let lues = prises
        .iter()
        .filter(|prise| {
            entier(champ(Some(prise), "take")).is_some_and(|n| numeros.contains(&n))
                && !siennes.contains(&crate::valeur::dit(champ(Some(prise), "id")))
                && matches!(sorte(prise).as_str(), "image" | "video")
        })
        .cloned()
        .collect();
    Listees {
        creations: creations
            .iter()
            .filter(|c| gardes.contains(&crate::valeur::dit(champ(Some(c), "id"))))
            .cloned()
            .collect(),
        lues,
    }
}
