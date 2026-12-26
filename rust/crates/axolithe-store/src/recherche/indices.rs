//! Les anciennes conversations dites au modèle à la fin d'un message (l'indice), gardées telles qu'il les a lues : à chaque
//! passage et à chaque réponse suivante, elles se redisent au même endroit avec les mêmes mots. Jamais dans le message lui-même,
//! que l'utilisateur relit.

use std::collections::BTreeMap;

use rusqlite::{Connection, params};
use serde_json::Value;
use sha2::{Digest, Sha256};

use axolithe_core::Probleme;

use super::Ancienne;
use crate::Sql;
use crate::messages::{ecrit_par_l_utilisateur, mots_et_images};

/// Ce que le modèle lit, après une ligne vide, à la fin du message de l'utilisateur.
pub fn dit(anciennes: &[Ancienne]) -> String {
    let liste: Vec<String> = anciennes
        .iter()
        .map(|une| format!("{} « {} » ({})", une.numero, une.titre, une.le))
        .collect();
    format!(
        "\n\n[Added by Axolithe. Earlier conversations with some of these words, maybe unrelated: {}. If the user refers to one of \
         them, open it with recall before answering. Otherwise ignore them and do not mention them.]",
        liste.join(" ; ")
    )
}

/// Ce qui reconnaît un message : son texte. Un message modifié n'a plus l'indice de l'ancien.
fn empreinte(texte: &str) -> String {
    hex::encode(&Sha256::digest(texte.as_bytes())[..8])
}

/// Les messages que l'utilisateur a écrits, dans l'ordre : leur rang dans la conversation, et eux.
fn ecrits(messages: &[Value]) -> Vec<(usize, &Value)> {
    let tous = messages.iter().enumerate();
    tous.filter(|(_, message)| ecrit_par_l_utilisateur(message)).collect()
}

/// Garde l'indice du message de rang `rang` parmi ceux que l'utilisateur a écrits dans la conversation `id`, à la place de l'ancien ;
/// `texte` : ce que dit ce message (`mots_et_images`).
pub fn poser(
    connexion: &Connection,
    id: &str,
    rang: usize,
    texte: &str,
    anciennes: &[Ancienne],
) -> Result<(), Probleme> {
    let (rang, empreinte) = (rang as i64, empreinte(texte));
    connexion
        .execute(
            "DELETE FROM indices WHERE conversation = ?1 AND message >= ?2",
            params![id, rang],
        )
        .sql()?;
    for (ordre, une) in anciennes.iter().enumerate() {
        connexion
            .execute(
                "INSERT INTO indices (conversation, message, ordre, empreinte, visee, numero, titre, le)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    id,
                    rang,
                    ordre as i64,
                    empreinte,
                    une.conversation,
                    une.numero,
                    une.titre,
                    une.le
                ],
            )
            .sql()?;
    }
    Ok(())
}

/// Les indices de la conversation `id`, par le rang du message parmi ceux de l'utilisateur.
pub fn lire(connexion: &Connection, id: &str) -> Result<BTreeMap<usize, String>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT message, visee, numero, titre, le FROM indices WHERE conversation = ?1 ORDER BY message, ordre",
        )
        .sql()?;
    let lignes = requete
        .query_map(params![id], |ligne| {
            Ok((
                ligne.get::<_, i64>(0)?,
                Ancienne {
                    conversation: ligne.get(1)?,
                    numero: ligne.get(2)?,
                    titre: ligne.get(3)?,
                    le: ligne.get(4)?,
                },
            ))
        })
        .sql()?;
    let mut par_message: BTreeMap<usize, Vec<Ancienne>> = BTreeMap::new();
    for ligne in lignes {
        let (message, ancienne) = ligne.sql()?;
        par_message
            .entry(usize::try_from(message).unwrap_or(0))
            .or_default()
            .push(ancienne);
    }
    Ok(par_message
        .into_iter()
        .map(|(rang, anciennes)| (rang, dit(&anciennes)))
        .collect())
}

/// Les messages de `id` ont changé à partir du rang `premier` : l'indice d'un message retiré ou modifié s'en va.
pub(super) fn couper(connexion: &Connection, id: &str, messages: &[Value], premier: usize) -> Result<(), Probleme> {
    let gardes: Vec<(i64, String)> = connexion
        .prepare_cached("SELECT DISTINCT message, empreinte FROM indices WHERE conversation = ?1")
        .and_then(|mut requete| {
            let lignes = requete.query_map(params![id], |ligne| Ok((ligne.get(0)?, ligne.get(1)?)))?;
            lignes.collect()
        })
        .sql()?;
    if gardes.is_empty() {
        return Ok(());
    }
    let ecrits = ecrits(messages);
    for (rang, gardee) in gardes {
        let encore = usize::try_from(rang)
            .ok()
            .and_then(|rang| ecrits.get(rang))
            .is_some_and(|(place, message)| *place < premier || empreinte(&mots_et_images(message).0) == gardee);
        if !encore {
            connexion
                .execute(
                    "DELETE FROM indices WHERE conversation = ?1 AND message = ?2",
                    params![id, rang],
                )
                .sql()?;
        }
    }
    Ok(())
}
