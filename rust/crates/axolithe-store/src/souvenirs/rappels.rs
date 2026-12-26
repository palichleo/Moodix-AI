//! Ce qui est donné au modèle dans une conversation : au début, tout ce qui vaut là ; ensuite, avec chaque nouveau message de
//! l'utilisateur, ce qui a changé ailleurs depuis. Donné une fois, il garde ses mots et sa place : le moteur n'a rien à relire.

use std::collections::HashMap;

use axolithe_core::Probleme;
use rusqlite::{Connection, params};

use super::{EN_SERVICE, ICI, LIGNEE, Ou, Souvenir, ici, projet_de, rangs_ecrits};
use crate::Sql;

/// Ce que pèse une ligne donnée, sa puce et son retour compris.
fn poids(texte: &str) -> usize {
    texte.len() + "- \n".len()
}

/// Un souvenir donné, tel que le modèle le lit.
#[derive(Debug, Clone, PartialEq)]
pub struct Rappel {
    /// Le message de l'utilisateur qui le porte, compté parmi les siens ; rien : au début.
    pub message: Option<usize>,
    pub souvenir: String,
    pub ou: Ou,
    pub texte: String,
    pub avant: Option<String>,
}

/// Ce que `conversation` a reçu, dans l'ordre où le modèle le lit.
pub fn donnes(connexion: &Connection, conversation: &str) -> Result<Vec<Rappel>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT rang, souvenir, ou, texte, avant FROM rappels WHERE conversation = ?1 ORDER BY rang, ordre",
        )
        .sql()?;
    let lignes = requete
        .query_map(params![conversation], |ligne| {
            let rappel = Rappel {
                message: None,
                souvenir: ligne.get(1)?,
                ou: super::ou_de(ligne, 2)?,
                texte: ligne.get(3)?,
                avant: ligne.get(4)?,
            };
            Ok((ligne.get::<_, i64>(0)?, rappel))
        })
        .sql()?;
    let lus = lignes.collect::<rusqlite::Result<Vec<_>>>().sql()?;
    if lus.is_empty() {
        return Ok(Vec::new());
    }
    let ecrits = rangs_ecrits(connexion, conversation)?;
    let places = lus.into_iter().filter_map(|(rang, rappel)| match rang {
        0 => Some(rappel),
        _ => Some(Rappel {
            message: Some(ecrits.iter().position(|ecrit| *ecrit == rang)?),
            ..rappel
        }),
    });
    Ok(places.collect())
}

/// Donne, avec le dernier message que l'utilisateur a écrit dans `conversation`, ce que le modèle n'y a pas encore lu ; `octets`
/// au plus pour toute la conversation. Un message qui a déjà reçu les siens n'en reçoit pas d'autres.
pub fn donner(connexion: &Connection, conversation: &str, octets: usize) -> Result<(), Probleme> {
    let ecrits = rangs_ecrits(connexion, conversation)?;
    let Some(dernier) = ecrits.last().copied() else {
        return Ok(());
    };
    let premier = ecrits.len() == 1;
    let rang = if premier { 0 } else { dernier };
    let deja: i64 = connexion
        .query_row(
            "SELECT COUNT(*) FROM rappels WHERE conversation = ?1 AND rang = ?2",
            params![conversation, rang],
            |ligne| ligne.get(0),
        )
        .sql()?;
    if deja > 0 {
        return Ok(());
    }
    let neufs = if premier {
        les_plus_recents(ici(connexion, conversation)?, octets)
    } else {
        ce_qui_a_change(connexion, conversation, octets)?
    };
    ecrire(connexion, conversation, rang, &neufs)
}

/// Les premiers de `souvenirs` (du plus récent au plus ancien) qui tiennent dans `octets`, du plus ancien au plus récent.
fn les_plus_recents(souvenirs: Vec<Souvenir>, octets: usize) -> Vec<(Souvenir, Option<String>)> {
    let mut reste = octets;
    let mut gardes: Vec<_> = souvenirs
        .into_iter()
        .map_while(|souvenir| {
            reste = reste.checked_sub(poids(&souvenir.texte))?;
            Some((souvenir, None))
        })
        .collect();
    gardes.reverse();
    gardes
}

/// Du plus ancien au plus récent, ce qui vaut dans `conversation` et qu'elle ne sait pas, ou plus sous ces mots, avec ceux
/// qu'elle connaît.
fn ce_qui_a_change(
    connexion: &Connection,
    conversation: &str,
    octets: usize,
) -> Result<Vec<(Souvenir, Option<String>)>, Probleme> {
    let connus = connus(connexion, conversation)?;
    let (donne, le_plus_ancien): (i64, Option<String>) = connexion
        .query_row(
            "SELECT COALESCE(SUM(LENGTH(CAST(r.texte AS BLOB)) + 3), 0), MIN(s.le)
             FROM rappels r JOIN souvenirs s ON s.id = r.souvenir WHERE r.conversation = ?1",
            params![conversation],
            |ligne| Ok((ligne.get(0)?, ligne.get(1)?)),
        )
        .sql()?;
    let mut reste = octets.saturating_sub(usize::try_from(donne).unwrap_or(usize::MAX));
    let mut plein = false;
    let mut neufs = Vec::new();
    for souvenir in ici(connexion, conversation)? {
        let avant = match connus.get(&souvenir.id) {
            Some(connu) if *connu == souvenir.texte => continue,
            connu => connu.cloned(),
        };
        // Plus ancien que tout ce qui a été donné, il n'avait pas eu la place au début : il ne vient que s'il l'a maintenant.
        let laisse = avant.is_none() && le_plus_ancien.as_ref().is_none_or(|donne| souvenir.le < *donne);
        let tient = reste.checked_sub(poids(&souvenir.texte));
        plein |= tient.is_none();
        if laisse && plein {
            continue;
        }
        reste = tient.unwrap_or(0);
        neufs.push((souvenir, avant));
    }
    neufs.reverse();
    Ok(neufs)
}

/// De chaque souvenir en service ici, les derniers mots que `conversation` en a lus : donnés par Axolithe, ou écrits là par
/// l'utilisateur, pour lui ou pour un souvenir qu'il a remplacé. Le message où il l'avait dit modifié ou retiré (`rang` vide),
/// elle ne le sait plus.
fn connus(connexion: &Connection, conversation: &str) -> Result<HashMap<String, String>, Probleme> {
    let projet = projet_de(connexion, conversation)?.unwrap_or_default();
    let mut requete = connexion
        .prepare_cached(&format!(
            "WITH RECURSIVE lignee(id, tete) AS (
                SELECT s.id, s.id FROM souvenirs s WHERE {EN_SERVICE} AND {ICI}
                UNION SELECT s.id, l.tete FROM souvenirs s JOIN lignee l ON s.remplace_par = l.id)
             SELECT tete, texte FROM (
                SELECT l.tete, r.texte, r.rang, 0 AS dit, r.ordre AS ordre
                FROM lignee l JOIN rappels r ON r.souvenir = l.id AND r.conversation = ?1
                UNION ALL
                SELECT l.tete, COALESCE(s.lu, s.texte), s.rang, 1, s.rowid
                FROM lignee l JOIN souvenirs s ON s.id = l.id AND s.conversation = ?1 AND s.rang IS NOT NULL)
             ORDER BY rang, dit, ordre"
        ))
        .sql()?;
    let lignes = requete
        .query_map(params![conversation, projet], |ligne| {
            Ok((ligne.get(0)?, ligne.get(1)?))
        })
        .sql()?;
    lignes.collect::<rusqlite::Result<HashMap<_, _>>>().sql()
}

fn ecrire(
    connexion: &Connection,
    conversation: &str,
    rang: i64,
    donnes: &[(Souvenir, Option<String>)],
) -> Result<(), Probleme> {
    for (ordre, (souvenir, avant)) in donnes.iter().enumerate() {
        connexion
            .execute(
                "INSERT INTO rappels (conversation, rang, ordre, souvenir, ou, texte, avant)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    conversation,
                    rang,
                    ordre as i64,
                    souvenir.id,
                    souvenir.ou.nom(),
                    souvenir.texte,
                    avant
                ],
            )
            .sql()?;
        // Corrigé ailleurs, il est lu maintenant là où il a été dit.
        connexion
            .execute(
                "UPDATE souvenirs SET lu = NULL WHERE id = ?1 AND conversation = ?2 AND lu IS NOT NULL",
                params![souvenir.id, conversation],
            )
            .sql()?;
    }
    Ok(())
}

/// Le début de `conversation` vient d'être résumé : tout ce qui vaut là y est redit, ce qu'elle a dit elle-même compris, et ce
/// qui avait été donné plus loin s'en va. Vrai si cela change ce que le modèle lit.
pub fn redonner(connexion: &Connection, conversation: &str, octets: usize) -> Result<bool, Probleme> {
    let neufs = les_plus_recents(ici(connexion, conversation)?, octets);
    let avant = donnes(connexion, conversation)?;
    let pareil = avant.len() == neufs.len()
        && avant.iter().zip(&neufs).all(|(avant, (souvenir, _))| {
            avant.message.is_none()
                && (&avant.souvenir, avant.ou, &avant.texte) == (&souvenir.id, souvenir.ou, &souvenir.texte)
        });
    if pareil {
        return Ok(false);
    }
    connexion
        .execute("DELETE FROM rappels WHERE conversation = ?1", params![conversation])
        .sql()?;
    ecrire(connexion, conversation, 0, &neufs)?;
    Ok(true)
}

/// Le souvenir `id` a été oublié, ou sert ailleurs : lui et ceux qu'il a remplacés sortent des conversations où il ne vaut plus.
pub(super) fn faire_sortir(connexion: &Connection, id: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            &format!(
                "{LIGNEE} DELETE FROM rappels WHERE souvenir IN (SELECT id FROM lignee) AND NOT EXISTS (
                    SELECT 1 FROM souvenirs s JOIN conversations c ON c.id = rappels.conversation
                    WHERE s.id = ?1 AND s.oublie_le IS NULL AND (s.ou = 'partout'
                        OR (s.ou = 'projet' AND s.projet = c.projet)
                        OR (s.ou = 'conversation' AND s.conversation = c.id)))"
            ),
            params![id],
        )
        .sql()?;
    Ok(())
}
