//! Ce que devient chaque conversation (lib/history-journal.mjs) : une ligne par conversation mise à la corbeille,
//! rendue, effacée, purgée après ses 30 jours, déplacée, enregistrée avec des messages en moins, et chaque suppression
//! refusée. Sa date, son identifiant, son nom, ses nombres de messages et de prises, pourquoi, l'onglet qui l'a demandé et
//! la version : jamais ce qu'elle disait.

use rusqlite::{Connection, params};
use serde_json::{Map, Value};

use crate::instants::maintenant;

/// La place du journal, au plus : passée, la moitié la plus ancienne part (il ne grandit jamais sans fin).
const LIMITE: i64 = 512 * 1024;

/// Une ligne du journal : `{date, event, …entrée, version}`, dans la transaction de ce qu'elle dit.
pub fn noter(connexion: &Connection, evenement: &str, entree: Map<String, Value>) -> rusqlite::Result<()> {
    let date = maintenant();
    let conversation = entree.get("id").and_then(Value::as_str).map(str::to_string);
    let mut ligne = Map::new();
    ligne.insert("date".into(), Value::String(date.clone()));
    ligne.insert("event".into(), Value::String(evenement.into()));
    for (cle, valeur) in entree {
        ligne.insert(cle, valeur);
    }
    ligne.insert("version".into(), Value::String(axolithe_core::VERSION.into()));
    let texte = Value::Object(ligne).to_string();
    connexion.execute(
        "INSERT INTO journal (le, evenement, conversation, json) VALUES (?1, ?2, ?3, ?4)",
        params![date, evenement, conversation, texte],
    )?;
    let taille: i64 = connexion.query_row("SELECT COALESCE(SUM(length(json) + 1), 0) FROM journal", [], |ligne| {
        ligne.get(0)
    })?;
    if taille > LIMITE {
        // Les lignes les plus anciennes partent jusqu'à la moitié de la limite.
        connexion.execute(
            "DELETE FROM journal WHERE id IN (
                SELECT id FROM (
                    SELECT id, SUM(length(json) + 1) OVER (ORDER BY id DESC) AS depuis_la_fin FROM journal
                ) WHERE depuis_la_fin > ?1
            )",
            params![LIMITE / 2],
        )?;
    }
    Ok(())
}

/// Toutes les lignes d'une conversation effacée pour de bon : son nom était dans chacune.
pub fn oublier(connexion: &Connection, conversation: &str) -> rusqlite::Result<()> {
    connexion.execute("DELETE FROM journal WHERE conversation = ?1", params![conversation])?;
    Ok(())
}

/// Son nom a quitté la conversation avec le message d'où il venait : ses lignes ne le disent plus.
pub fn oublier_le_nom(connexion: &Connection, conversation: &str) -> rusqlite::Result<()> {
    connexion.execute(
        "UPDATE journal SET json = json_remove(json, '$.title') WHERE conversation = ?1",
        params![conversation],
    )?;
    Ok(())
}

/// Les lignes écrites, la plus ancienne d'abord.
pub fn lignes(connexion: &Connection) -> rusqlite::Result<Vec<Value>> {
    let mut requete = connexion.prepare("SELECT json FROM journal ORDER BY id")?;
    let lignes = requete.query_map([], |ligne| ligne.get::<_, String>(0))?;
    let mut lues = Vec::new();
    for ligne in lignes {
        lues.push(axolithe_core::json::lire(ligne?.as_bytes()).unwrap_or(Value::Null));
    }
    Ok(lues)
}

/// Une entrée du journal, écrite comme un objet JSON dans l'ordre donné.
#[macro_export]
macro_rules! entree {
    ($($cle:literal : $valeur:expr),* $(,)?) => {{
        let mut entree = serde_json::Map::new();
        $(entree.insert($cle.to_string(), serde_json::json!($valeur));)*
        entree
    }};
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_journal_garde_les_dernieres_lignes_et_oublie_une_conversation_effacee() {
        let dossier = tempfile::tempdir().unwrap();
        let base = crate::Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
        runtime
            .block_on(base.avec(|connexion| {
                noter(
                    connexion,
                    "corbeille",
                    entree! {"id": "a", "title": "Un", "reason": "user"},
                )?;
                noter(connexion, "corbeille", entree! {"id": "b", "title": "Deux"})?;
                oublier(connexion, "a")?;
                let lues = lignes(connexion)?;
                assert_eq!(lues.len(), 1);
                assert_eq!(lues[0]["title"], "Deux");
                assert_eq!(lues[0]["event"], "corbeille");
                assert_eq!(lues[0]["version"], axolithe_core::VERSION);
                let longue = "x".repeat(4000);
                for _ in 0..200 {
                    noter(connexion, "version gardée", entree! {"id": "c", "title": longue})?;
                }
                let taille: i64 =
                    connexion.query_row("SELECT SUM(length(json) + 1) FROM journal", [], |ligne| ligne.get(0))?;
                assert!(taille <= LIMITE);
                Ok(())
            }))
            .unwrap();
    }
}
