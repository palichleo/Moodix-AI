//! Les numéros des prises (« PRISE n ») : le compteur de chaque projet, qui ne fait que monter, et les numéros des
//! prises effacées pour de bon.

use axolithe_core::Probleme;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};

use super::consultation::liste;
use super::ecriture::{reordonner, sorties_mut};
use super::session::{Session, tenir};
use super::{STUDIO_ID, retiree};
use crate::Sql;
use crate::projets::INBOX;

/// Le projet où une prise d'une conversation prend son numéro : celui de la conversation enregistrée, sinon
/// celui que la page a nommé, sinon « Sans projet ».
pub fn projet_pour(connexion: &Connection, session: &Session, conversation: &str) -> Result<String, Probleme> {
    if conversation == STUDIO_ID {
        return Ok(INBOX.into());
    }
    if let Some(projet) = crate::conversations::projet_de(connexion, conversation)? {
        return Ok(projet);
    }
    Ok(session.projet_nomme(conversation).unwrap_or_else(|| INBOX.into()))
}

/// Les numéros de `nombre` nouvelles prises de `projet`, ceux qui suivent son compteur.
pub fn numeros_suivants(connexion: &Connection, projet: &str, nombre: usize) -> Result<Vec<i64>, Probleme> {
    if nombre == 0 {
        return Ok(Vec::new());
    }
    let premier = dernier_numero(connexion, projet)? + 1;
    let dernier = premier + nombre as i64 - 1;
    connexion
        .execute(
            "INSERT INTO compteurs_prises (projet, dernier) VALUES (?1, ?2)
             ON CONFLICT (projet) DO UPDATE SET dernier = excluded.dernier",
            params![projet, dernier],
        )
        .sql()?;
    Ok((premier..=dernier).collect())
}

/// Le dernier numéro donné dans un projet (0 avant le premier).
pub fn dernier_numero(connexion: &Connection, projet: &str) -> Result<i64, Probleme> {
    Ok(connexion
        .query_row(
            "SELECT dernier FROM compteurs_prises WHERE projet = ?1",
            params![projet],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()?
        .unwrap_or(0))
}

/// Les numéros des prises effacées pour de bon dans un projet : la page et le modèle disent « supprimée
/// définitivement », jamais « n'existe pas ».
pub fn numeros_effaces(connexion: &Connection, projet: &str) -> Result<Vec<i64>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT prise FROM prises_effacees WHERE projet = ?1 ORDER BY prise")
        .sql()?;
    let lignes = requete.query_map(params![projet], |ligne| ligne.get(0)).sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

pub(super) fn noter_effaces(connexion: &Connection, projet: &str, numeros: &[i64]) -> Result<(), Probleme> {
    for numero in numeros.iter().filter(|numero| **numero > 0) {
        connexion
            .execute(
                "INSERT OR IGNORE INTO prises_effacees (projet, prise) VALUES (?1, ?2)",
                params![projet, numero],
            )
            .sql()?;
    }
    Ok(())
}

/// Les numéros des prises d'une création donnés de nouveau, un par sortie (`setTakes`).
pub fn donner_numeros(
    connexion: &Connection,
    session: &Session,
    conversation: &str,
    creation: &str,
    numeros: &[Option<i64>],
) -> Result<(), Probleme> {
    if let Some(mut gardee) = session.creation(conversation, creation) {
        for (sortie, numero) in sorties_mut(&mut gardee).into_iter().flatten().zip(numeros) {
            if let (Some(numero), false) = (numero, retiree(sortie))
                && let Some(objet) = sortie.as_object_mut()
            {
                objet.insert("take".into(), json!(numero));
            }
        }
        let gardee = reordonner(&gardee);
        tenir(&session.creations).insert((conversation.to_string(), creation.to_string()), gardee);
    }
    for (rang, numero) in numeros.iter().enumerate() {
        if let Some(numero) = numero {
            connexion
                .execute(
                    "UPDATE sorties SET prise = ?1 WHERE creation = ?2 AND rang = ?3 AND retiree = 0
                        AND corbeille_lot IS NULL",
                    params![numero, creation, rang as i64],
                )
                .sql()?;
        }
    }
    Ok(())
}

/// L'ordre dans lequel les numéros sont donnés : celui de la création.
fn rang_de_creation(creation: &Map<String, Value>) -> (String, String) {
    let texte = |cle: &str| creation.get(cle).and_then(Value::as_str).unwrap_or("").to_string();
    (texte("createdAt"), texte("id"))
}

/// Les conversations qui changent de projet : leurs prises prennent les numéros qui suivent dans celui-ci, dans
/// l'ordre de leur création. Combien.
pub fn renumeroter(
    connexion: &Connection,
    session: &Session,
    conversations: &[String],
    projet: &str,
) -> Result<usize, Probleme> {
    let mut creations = Vec::new();
    for conversation in conversations {
        creations.extend(liste(connexion, session, conversation, false, false)?);
    }
    creations.sort_by_cached_key(rang_de_creation);
    let nombre: usize = creations
        .iter()
        .map(|creation| {
            creation["outputs"]
                .as_array()
                .map_or(0, |sorties| sorties.iter().filter(|s| !retiree(s)).count())
        })
        .sum();
    if nombre == 0 {
        return Ok(0);
    }
    let mut numeros = numeros_suivants(connexion, projet, nombre)?.into_iter();
    for creation in &creations {
        let donnes: Vec<Option<i64>> = creation["outputs"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|sortie| if retiree(sortie) { None } else { numeros.next() })
            .collect();
        donner_numeros(
            connexion,
            session,
            creation["conversationId"].as_str().unwrap_or_default(),
            creation["id"].as_str().unwrap_or_default(),
            &donnes,
        )?;
    }
    Ok(nombre)
}

/// Les numéros à donner, création par création (une valeur par sortie, rien pour une sortie retirée).
pub type Numeros = Vec<(String, Vec<Option<i64>>)>;

/// Les numéros des créations d'avant les numéros, dans leur ordre de création : chaque sortie garde son numéro,
/// celles sans numéro prennent ceux qui suivent `dernier` (`numbered`). Les numéros à écrire, et le compteur.
pub fn numerotees(creations: &[Map<String, Value>], dernier: i64) -> (Numeros, i64) {
    let mut compteur = creations
        .iter()
        .flat_map(|creation| creation["outputs"].as_array().into_iter().flatten())
        .filter_map(|sortie| sortie.get("take").and_then(Value::as_i64))
        .fold(dernier.max(0), i64::max);
    let mut ordre: Vec<&Map<String, Value>> = creations.iter().collect();
    ordre.sort_by_cached_key(|creation| rang_de_creation(creation));
    let mut changees = Vec::new();
    for creation in ordre {
        let sorties = creation["outputs"].as_array().cloned().unwrap_or_default();
        if sorties
            .iter()
            .all(|sortie| retiree(sortie) || sortie.get("take").is_some_and(Value::is_i64))
        {
            continue;
        }
        let numeros = sorties
            .iter()
            .map(|sortie| {
                if retiree(sortie) {
                    None
                } else {
                    Some(sortie.get("take").and_then(Value::as_i64).unwrap_or_else(|| {
                        compteur += 1;
                        compteur
                    }))
                }
            })
            .collect();
        changees.push((creation["id"].as_str().unwrap_or_default().to_string(), numeros));
    }
    (changees, compteur)
}
