//! La corbeille des prises (30 jours) : une prise mise là sous son numéro, lue, et rendue à sa place.

use std::collections::BTreeMap;

use axolithe_core::{Code, Probleme};
use rusqlite::{Connection, params};
use serde_json::{Map, Value, json};

use super::lecture::{HORS_CORBEILLE, Lue, Vue, conversation_a_la_corbeille, lire, lire_creations, lire_une};
use super::verification::verifier_id;
use super::{refus, retiree};
use crate::Sql;
use crate::instants;
use crate::texte;

/// Une prise de la corbeille des prises : un lot (une suppression), ses sorties, et ce que sa création disait.
fn entree_de_corbeille(
    lot: &str,
    conversation: &str,
    creation: &str,
    rangs: &[usize],
    projet: &str,
    le: &str,
    fiche: Map<String, Value>,
) -> Value {
    json!({
        "id": lot,
        "conversationId": conversation,
        "runId": creation,
        "indices": rangs,
        "project": projet,
        "deletedAt": le,
        "record": fiche,
    })
}

/// Les entrées de la corbeille des prises lues dans une création.
fn entrees_de(lue: &Lue) -> Vec<Value> {
    let mut lots: BTreeMap<String, (String, String, Vec<usize>)> = BTreeMap::new();
    for ligne in &lue.sorties {
        if let Some((le, lot, projet)) = &ligne.corbeille {
            lots.entry(lot.clone())
                .or_insert_with(|| (le.clone(), projet.clone(), Vec::new()))
                .2
                .push(ligne.rang);
        }
    }
    let base = lue.creation(Vue::Rendues);
    lots.into_iter()
        .map(|(lot, (le, projet, rangs))| {
            let mut fiche = base.clone();
            if let Some(Value::Array(sorties)) = fiche.get_mut("outputs") {
                for (rang, sortie) in sorties.iter_mut().enumerate() {
                    if rangs.contains(&rang) {
                        if let Some(objet) = sortie.as_object_mut() {
                            objet.remove("trashed");
                        }
                    } else {
                        *sortie = json!({ "removed": true });
                    }
                }
            }
            entree_de_corbeille(
                &lot,
                lue.tete["conversationId"].as_str().unwrap_or_default(),
                lue.tete["id"].as_str().unwrap_or_default(),
                &rangs,
                &projet,
                &le,
                fiche,
            )
        })
        .collect()
}

/// Une prise, ou la création entière, à la corbeille des prises (`trashTake`). Rien quand la création n'est pas
/// dans la base (l'historique désactivé) : le retrait de la session revient à l'appelant.
pub fn mettre_a_la_corbeille(
    connexion: &Connection,
    conversation: &str,
    creation: &str,
    rang: Option<usize>,
    projet: &str,
) -> Result<Option<Value>, Probleme> {
    let Some(lue) = lire_une(connexion, conversation, creation)?.filter(|lue| lue.vivante()) else {
        return Ok(None);
    };
    if conversation_a_la_corbeille(connexion, conversation)? {
        return Ok(None);
    }
    let vivantes: Vec<usize> = lue
        .sorties
        .iter()
        .filter(|ligne| ligne.corbeille.is_none() && !retiree(&ligne.sortie))
        .map(|ligne| ligne.rang)
        .collect();
    let rangs = match rang {
        Some(rang) if vivantes.contains(&rang) => vec![rang],
        Some(_) => return Err(refus(Code::SortieIntrouvable)),
        None => vivantes,
    };
    if rangs.is_empty() {
        return Ok(None);
    }
    let lot = uuid::Uuid::new_v4().to_string();
    let le = instants::maintenant();
    let projet: String = texte::debut(projet, 80).to_string();
    for rang in &rangs {
        connexion
            .execute(
                "UPDATE sorties SET corbeille_le = ?1, corbeille_lot = ?2, corbeille_projet = ?3
                 WHERE creation = ?4 AND rang = ?5",
                params![le, lot, projet, creation, *rang as i64],
            )
            .sql()?;
    }
    let lue = lire_une(connexion, conversation, creation)?.ok_or_else(|| refus(Code::EntreeIntrouvable))?;
    Ok(entrees_de(&lue)
        .into_iter()
        .find(|entree| entree["id"].as_str() == Some(lot.as_str())))
}

/// Les prises de la corbeille des prises (des conversations `ids`, ou de toutes), la plus récemment supprimée
/// d'abord. Celles d'une conversation à la corbeille n'y sont pas : elles sont dans la sienne.
pub fn corbeille(connexion: &Connection, ids: Option<&[String]>) -> Result<Vec<Value>, Probleme> {
    let filtre = format!("c.id IN (SELECT creation FROM sorties WHERE corbeille_lot IS NOT NULL) AND {HORS_CORBEILLE}");
    let mut entrees: Vec<Value> = lire_creations(connexion, &filtre, &[])?
        .iter()
        .filter(|lue| {
            ids.is_none_or(|ids| {
                ids.iter()
                    .any(|id| lue.tete["conversationId"].as_str() == Some(id.as_str()))
            })
        })
        .flat_map(entrees_de)
        .collect();
    entrees.sort_by(|a, b| {
        let cle = |entree: &Value| {
            (
                entree["deletedAt"].as_str().unwrap_or("").to_string(),
                entree["id"].as_str().unwrap_or("").to_string(),
            )
        };
        let (date_a, id_a) = cle(a);
        let (date_b, id_b) = cle(b);
        date_b.cmp(&date_a).then(id_a.cmp(&id_b))
    });
    Ok(entrees)
}

/// Une prise de la corbeille des prises, ou « Cette prise n'est plus dans la corbeille. ».
pub fn entree(connexion: &Connection, conversation: Option<&Value>, lot: Option<&Value>) -> Result<Value, Probleme> {
    let conversation = verifier_id(conversation)?;
    let lot = verifier_id(lot)?;
    if conversation_a_la_corbeille(connexion, &conversation)? {
        return Err(refus(Code::PrisePlusDansCorbeille));
    }
    let filtre = "c.conversation = ?1 AND c.id IN (SELECT creation FROM sorties WHERE corbeille_lot = ?2)";
    lire_creations(connexion, filtre, &[&conversation, &lot])?
        .iter()
        .flat_map(entrees_de)
        .find(|entree| entree["id"].as_str() == Some(lot.as_str()))
        .ok_or_else(|| refus(Code::PrisePlusDansCorbeille))
}

/// Une prise de la corbeille rendue à sa création, là où elle était (`restoreTake`). `numeros` : ses nouveaux
/// numéros, un par sortie rendue, quand sa conversation a changé de projet entre-temps. La création maintenant.
pub fn rendre(
    connexion: &Connection,
    conversation: &str,
    lot: &str,
    numeros: Option<&[i64]>,
) -> Result<Map<String, Value>, Probleme> {
    let entree = entree(connexion, Some(&json!(conversation)), Some(&json!(lot)))?;
    let creation = entree["runId"].as_str().unwrap_or_default().to_string();
    let rangs: Vec<i64> = entree["indices"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_i64)
        .collect();
    for (ici, rang) in rangs.iter().enumerate() {
        let numero = numeros.and_then(|numeros| numeros.get(ici)).copied();
        connexion
            .execute(
                "UPDATE sorties SET corbeille_le = NULL, corbeille_lot = NULL, corbeille_projet = NULL,
                    prise = COALESCE(?1, prise)
                 WHERE creation = ?2 AND rang = ?3 AND corbeille_lot = ?4",
                params![numero, creation, rang, lot],
            )
            .sql()?;
    }
    lire(connexion, conversation, &creation)?.ok_or_else(|| refus(Code::EntreeIntrouvable))
}
