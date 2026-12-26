//! Les passages d'une conversation dans l'index. Suivis dans la transaction qui écrit ses messages : seuls les échanges qui
//! changent se réécrivent, et chacun garde son numéro. Les conversations d'avant le format 16 se remplissent en fond, par petits
//! morceaux ; un arrêt n'en perd aucun.

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use axolithe_core::Probleme;
use axolithe_core::ancien_nom::COLONNE_DES_REPONSES;

use crate::Sql;
use crate::messages::{ecrit_par_l_utilisateur, mots_et_images};
use crate::texte::separer_videos;

/// Un échange : ce que l'utilisateur a écrit, ce qu'Axolithe a répondu.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Echange {
    pub lui: String,
    pub axolithe: String,
}

/// Où commence chaque échange : à chaque message que l'utilisateur a écrit.
fn debuts(messages: &[Value]) -> Vec<usize> {
    let ecrits = messages
        .iter()
        .enumerate()
        .filter(|(_, message)| ecrit_par_l_utilisateur(message));
    ecrits.map(|(rang, _)| rang).collect()
}

/// Les mots visibles d'un échange : ni réflexion, ni résultat d'outil, ni image, ni note ajoutée par Axolithe.
fn echange(messages: &[Value]) -> Echange {
    let Some((demande, suite)) = messages.split_first() else {
        return Echange::default();
    };
    let reponses: Vec<String> = suite
        .iter()
        .filter(|message| message["role"] == "assistant" && message["internal"] != true)
        .map(|message| mots_et_images(message).0.trim().to_string())
        .filter(|texte| !texte.is_empty())
        .collect();
    Echange {
        lui: separer_videos(&mots_et_images(demande).0).texte,
        axolithe: reponses.join("\n"),
    }
}

/// Les échanges d'une conversation, dans l'ordre.
pub fn echanges(messages: &[Value]) -> Vec<Echange> {
    let debuts = debuts(messages);
    let fins = debuts.iter().skip(1).copied().chain([messages.len()]);
    debuts
        .iter()
        .zip(fins)
        .map(|(debut, fin)| echange(&messages[*debut..fin]))
        .collect()
}

/// Les messages de `id` viennent de changer à partir du rang `premier` : ses passages les suivent.
pub fn suivre(connexion: &Connection, id: &str, messages: &[Value], premier: usize) -> Result<(), Probleme> {
    super::indices::couper(connexion, id, messages, premier)?;
    let attend: bool = connexion
        .prepare_cached("SELECT EXISTS (SELECT 1 FROM passages_a_faire WHERE conversation = ?1)")
        .and_then(|mut requete| requete.query_row(params![id], |ligne| ligne.get(0)))
        .sql()?;
    if attend {
        Ok(())
    } else {
        ecrire(connexion, id, messages, premier)
    }
}

/// Écrit les passages de `id` touchés à partir du message `premier`.
fn ecrire(connexion: &Connection, id: &str, messages: &[Value], premier: usize) -> Result<(), Probleme> {
    let modifiee: Option<Option<String>> = connexion
        .prepare_cached("SELECT modifie_le FROM conversations WHERE id = ?1 AND parent IS NULL")
        .and_then(|mut requete| requete.query_row(params![id], |ligne| ligne.get(0)).optional())
        .sql()?;
    let Some(modifiee) = modifiee else {
        return Ok(());
    };
    let le = modifiee.unwrap_or_else(crate::instants::maintenant);
    let debuts = debuts(messages);
    connexion
        .prepare_cached("DELETE FROM passages WHERE conversation = ?1 AND echange >= ?2")
        .and_then(|mut requete| requete.execute(params![id, debuts.len() as i64]))
        .sql()?;
    for (rang, debut) in debuts.iter().enumerate() {
        let fin = debuts.get(rang + 1).copied().unwrap_or(messages.len());
        if fin > premier {
            un_passage(connexion, id, rang as i64, &echange(&messages[*debut..fin]), &le)?;
        }
    }
    Ok(())
}

fn un_passage(connexion: &Connection, id: &str, rang: i64, dit: &Echange, le: &str) -> Result<(), Probleme> {
    let connu: Option<i64> = connexion
        .prepare_cached("SELECT (fiche << 20) | echange FROM passages WHERE conversation = ?1 AND echange = ?2")
        .and_then(|mut requete| requete.query_row(params![id, rang], |ligne| ligne.get(0)).optional())
        .sql()?;
    let Some(cle) = connu else {
        connexion
            .prepare_cached(
                "INSERT INTO passages (fiche, conversation, echange, le)
                 VALUES (COALESCE((SELECT fiche FROM passages WHERE conversation = ?1 AND echange = 0), 0), ?1, ?2, ?3)",
            )
            .and_then(|mut requete| requete.execute(params![id, rang, le]))
            .sql()?;
        let cle = connexion
            .prepare_cached(
                "UPDATE passages SET fiche = iif(echange = 0, numero, fiche) WHERE numero = ?1 RETURNING (fiche << 20) | echange",
            )
            .and_then(|mut requete| requete.query_row(params![connexion.last_insert_rowid()], |ligne| ligne.get(0)))
            .sql()?;
        return poser_les_mots(connexion, cle, dit);
    };
    let avant: Option<Echange> = connexion
        .prepare_cached(&format!(
            "SELECT lui, {COLONNE_DES_REPONSES} FROM passages_mots WHERE rowid = ?1"
        ))
        .and_then(|mut requete| {
            let lu = requete.query_row(params![cle], |ligne| {
                Ok(Echange {
                    lui: ligne.get(0)?,
                    axolithe: ligne.get(1)?,
                })
            });
            lu.optional()
        })
        .sql()?;
    if avant.as_ref() == Some(dit) {
        return Ok(());
    }
    if let Some(avant) = &avant {
        if avant.lui != dit.lui {
            connexion
                .execute(
                    "UPDATE passages SET le = ?3 WHERE conversation = ?1 AND echange = ?2",
                    params![id, rang, le],
                )
                .sql()?;
        }
        connexion
            .prepare_cached("DELETE FROM passages_mots WHERE rowid = ?1")
            .and_then(|mut requete| requete.execute(params![cle]))
            .sql()?;
    }
    poser_les_mots(connexion, cle, dit)
}

fn poser_les_mots(connexion: &Connection, cle: i64, dit: &Echange) -> Result<(), Probleme> {
    connexion
        .prepare_cached(&format!(
            "INSERT INTO passages_mots (rowid, lui, {COLONNE_DES_REPONSES}) VALUES (?1, ?2, ?3)"
        ))
        .and_then(|mut requete| requete.execute(params![cle, dit.lui, dit.axolithe]))
        .sql()?;
    Ok(())
}

/// Écrit tous les passages de `id`, qui restaient à écrire.
fn rattraper(connexion: &Connection, id: &str) -> Result<(), Probleme> {
    connexion
        .prepare_cached("DELETE FROM passages_a_faire WHERE conversation = ?1")
        .and_then(|mut requete| requete.execute(params![id]))
        .sql()?;
    ecrire(connexion, id, &crate::conversations::messages_de(connexion, id)?, 0)
}

/// Les conversations ajoutées sans passer par `ecrire_messages` : leurs passages se rempliront en fond.
pub fn inscrire_ce_qui_manque(connexion: &Connection) -> Result<(), Probleme> {
    connexion
        .execute(
            "INSERT OR IGNORE INTO passages_a_faire SELECT id FROM conversations
             WHERE parent IS NULL AND id NOT IN (SELECT conversation FROM passages)",
            [],
        )
        .sql()?;
    Ok(())
}

/// Remplit les passages d'anciennes conversations, les plus récentes d'abord, jusqu'à en avoir lu `assez` octets. Vrai tant
/// qu'il en reste.
pub fn remplir(connexion: &mut Connection, assez: i64) -> Result<bool, Probleme> {
    /// Une conversation vide compte aussi : une transaction ne dure jamais.
    const CHACUNE: i64 = 2000;
    let transaction = connexion.transaction().sql()?;
    let prochaines: Vec<String> = transaction
        .prepare_cached(
            "SELECT f.conversation FROM passages_a_faire f JOIN conversations c ON c.id = f.conversation
             ORDER BY c.modifie_le DESC LIMIT ?1",
        )
        .and_then(|mut requete| {
            let lignes = requete.query_map(params![assez / CHACUNE + 1], |ligne| ligne.get(0))?;
            lignes.collect()
        })
        .sql()?;
    let (mut lus, mut faites) = (0, 0);
    for id in &prochaines {
        if lus >= assez {
            break;
        }
        let taille: i64 = transaction
            .prepare_cached("SELECT COALESCE(SUM(LENGTH(json)), 0) FROM messages WHERE conversation = ?1")
            .and_then(|mut requete| requete.query_row(params![id], |ligne| ligne.get(0)))
            .sql()?;
        rattraper(&transaction, id)?;
        lus += taille + CHACUNE;
        faites += 1;
    }
    transaction.commit().sql()?;
    Ok(faites < prochaines.len() || lus >= assez)
}

/// Ce qu'un morceau du remplissage lit, en lettres : la base n'est tenue que quelques millisecondes.
pub const MORCEAU: i64 = 60_000;
