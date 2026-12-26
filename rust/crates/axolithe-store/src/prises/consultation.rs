//! Les créations montrées : une seule, celles d'une conversation, ou de plusieurs, de la base et de la session, la
//! plus récente d'abord.

use std::collections::{BTreeMap, HashMap, HashSet};

use axolithe_core::{Code, Probleme};
use rusqlite::Connection;
use serde_json::{Map, Value, json};

use super::lecture::{HORS_CORBEILLE, Vue, conversation_a_la_corbeille, lire_creations, lire_une};
use super::refus;
use super::session::{Session, tenir};
use super::verification::verifier_id;
use crate::js::est_uuid;

/// Une création (`Gallery.get`) : de la session, sinon de la base. `corbeille` : ses sorties de la corbeille des
/// prises rendues à leur place, dites `trashed` ; une création qui n'est nulle part est dite en mots.
pub fn obtenir(
    connexion: &Connection,
    session: &Session,
    conversation: &str,
    creation: &str,
    corbeille: bool,
) -> Result<Map<String, Value>, Probleme> {
    let conversation = verifier_id(Some(&json!(conversation)))?;
    let creation = verifier_id(Some(&json!(creation)))?;
    if let Some(gardee) = session.creation(&conversation, &creation) {
        return Ok(gardee);
    }
    let a_la_corbeille = conversation_a_la_corbeille(connexion, &conversation)?;
    let lue = if a_la_corbeille {
        None
    } else {
        lire_une(connexion, &conversation, &creation)?
    };
    match (lue, corbeille) {
        (Some(lue), false) if lue.vivante() => Ok(lue.creation(Vue::Retirees)),
        (Some(lue), true) if lue.vivante() || lue.a_la_corbeille() => Ok(lue.creation(Vue::Rendues)),
        (Some(_) | None, false) => Err(refus(Code::EntreeIntrouvable)),
        (Some(_) | None, true) if a_la_corbeille => Err(refus(Code::PriseDansCorbeilleConversation)),
        (Some(_) | None, true) => Err(refus(Code::PriseEffacee)),
    }
}

/// Les créations d'une conversation, la plus récente d'abord (`Gallery.list`).
pub fn liste(
    connexion: &Connection,
    session: &Session,
    conversation: &str,
    images: bool,
    corbeille: bool,
) -> Result<Vec<Map<String, Value>>, Probleme> {
    let conversation = verifier_id(Some(&json!(conversation)))?;
    let mut creations: BTreeMap<String, Map<String, Value>> = BTreeMap::new();
    if !conversation_a_la_corbeille(connexion, &conversation)? {
        for lue in lire_creations(connexion, "c.conversation = ?1", &[&conversation])? {
            let montree = if corbeille {
                lue.vivante() || lue.a_la_corbeille()
            } else {
                lue.vivante()
            };
            if montree {
                let vue = if corbeille { Vue::Rendues } else { Vue::Retirees };
                let creation = lue.creation(vue);
                creations.insert(creation["id"].as_str().unwrap_or_default().to_string(), creation);
            }
        }
    }
    for gardee in session.creations(Some(&conversation)) {
        creations.insert(gardee["id"].as_str().unwrap_or_default().to_string(), gardee);
    }
    let mut liste: Vec<Map<String, Value>> = creations
        .into_values()
        .map(|creation| session.avec_copies(&creation, images, None))
        .collect();
    trier(&mut liste);
    Ok(liste)
}

/// La plus récente d'abord ; à date égale, l'ordre d'avant (celui des identifiants) reste.
pub fn trier(liste: &mut [Map<String, Value>]) {
    liste.sort_by(|a, b| date(b).cmp(date(a)));
}

fn date(creation: &Map<String, Value>) -> &str {
    creation.get("createdAt").and_then(Value::as_str).unwrap_or_default()
}

/// Les créations de plusieurs conversations (`Gallery.lists`) : pour chacune, sa liste, la plus récente d'abord.
/// `toutes` : en plus, chaque conversation qui tient des créations (de la base, puis de la session).
pub struct Listes {
    pub listes: HashMap<String, Vec<Map<String, Value>>>,
    pub conversations: Vec<String>,
}

pub fn listes(
    connexion: &Connection,
    session: &Session,
    ids: &[String],
    images: bool,
    toutes: bool,
) -> Result<Listes, Probleme> {
    let voulues: HashSet<&str> = ids.iter().map(String::as_str).filter(|id| est_uuid(id)).collect();
    let mut listes: HashMap<String, Vec<Map<String, Value>>> = HashMap::new();
    let lues = if toutes {
        lire_creations(connexion, HORS_CORBEILLE, &[])?
    } else {
        // Une seule lecture pour toutes : une par conversation, l'ouverture attendait quand il y en a beaucoup.
        let filtre = format!("c.conversation IN (SELECT value FROM json_each(?1)) AND {HORS_CORBEILLE}");
        lire_creations(connexion, &filtre, &[&json!(voulues).to_string()])?
    };
    let mut nommees: Vec<String> = Vec::new();
    for lue in lues {
        let conversation = lue.tete["conversationId"].as_str().unwrap_or_default().to_string();
        if toutes && !listes.contains_key(&conversation) {
            nommees.push(conversation.clone());
        }
        let liste = listes.entry(conversation).or_default();
        if lue.vivante() {
            liste.push(lue.creation(Vue::Retirees));
        }
    }
    nommees.sort();
    for gardee in session.creations(None) {
        let conversation = gardee["conversationId"].as_str().unwrap_or_default().to_string();
        if !toutes && !voulues.contains(conversation.as_str()) {
            continue;
        }
        if toutes && !nommees.contains(&conversation) {
            nommees.push(conversation.clone());
        }
        let liste = listes.entry(conversation).or_default();
        liste.retain(|creation| creation.get("id") != gardee.get("id"));
        liste.push(gardee);
    }
    for id in &voulues {
        listes.entry((*id).to_string()).or_default();
    }
    for liste in listes.values_mut() {
        // Les copies de la session seulement quand on les demande et qu'il y en a : 10 000 fiches ne se recopient pas.
        if images && !tenir(&session.copies).est_vide() {
            for creation in liste.iter_mut() {
                *creation = session.avec_copies(creation, images, None);
            }
        }
        trier(liste);
    }
    Ok(Listes {
        listes,
        conversations: if toutes { nommees } else { Vec::new() },
    })
}
