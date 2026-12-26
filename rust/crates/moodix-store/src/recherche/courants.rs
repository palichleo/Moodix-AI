//! Les mots de tous les jours, reconnus vite dans un grand historique : les lire en entier dans l'index prendrait presque tout le
//! temps d'une recherche, pour ne presque rien en apprendre.

use rusqlite::{Connection, params};

/// L'historique est grand à partir de tant de passages ; en dessous, chaque mot se compte.
const GRAND: i64 = 5000;
/// Un mot présent dans tant des derniers passages (sur `GRAND`) est de tous les jours.
const SOUVENT: i64 = GRAND * 3 / 10;

/// Le numéro du dernier passage : autant de passages, à peu près.
pub(super) fn dernier(connexion: &Connection) -> rusqlite::Result<i64> {
    connexion
        .prepare_cached("SELECT COALESCE(MAX(numero), 0) FROM passages")?
        .query_row([], |ligne| ligne.get(0))
}

pub(super) fn grand(dernier: i64) -> bool {
    dernier >= GRAND
}

/// Si le mot de forme `forme` est dans une bonne part des derniers passages ; toujours faux dans un petit historique.
pub(super) fn de_tous_les_jours(connexion: &Connection, forme: &str, dernier: i64) -> rusqlite::Result<bool> {
    if !grand(dernier) {
        return Ok(false);
    }
    let vus: i64 = connexion
        .prepare_cached(
            "SELECT COUNT(*) FROM (SELECT 1 FROM passages_mots WHERE passages_mots MATCH ?1
             AND rowid > (SELECT fiche << 20 FROM passages WHERE numero >= ?2 ORDER BY numero LIMIT 1) LIMIT ?3)",
        )?
        .query_row(params![forme, dernier - GRAND, SOUVENT], |ligne| ligne.get(0))?;
    Ok(vus >= SOUVENT)
}
