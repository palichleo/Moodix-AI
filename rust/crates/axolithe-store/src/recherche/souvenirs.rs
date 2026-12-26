//! Les souvenirs en service qui répondent aux mots cherchés : `recall` les donne avant les passages. Ce lot les lit seulement ;
//! ils s'écrivent ailleurs.

use rusqlite::{Connection, params};

use axolithe_core::Probleme;

use super::mots;
use crate::Sql;

/// Ceux d'une recherche, au plus.
const COMBIEN: usize = 5;

/// Les souvenirs qui valent dans `conversation`, du projet `projet`, et qui portent l'un des mots `cherches` : une ligne chacun,
/// telle que le modèle la lit, celui qui en porte le plus d'abord, puis le plus récent.
pub fn chercher(
    connexion: &Connection,
    cherches: &[String],
    projet: &str,
    conversation: &str,
) -> Result<Vec<String>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT ou, texte FROM souvenirs WHERE remplace_par IS NULL AND oublie_le IS NULL
                AND (ou = 'partout' OR (ou = 'projet' AND projet = ?1) OR (ou = 'conversation' AND conversation = ?2))
             ORDER BY le DESC",
        )
        .sql()?;
    let lignes = requete
        .query_map(params![projet, conversation], |ligne| {
            Ok((ligne.get::<_, String>(0)?, ligne.get::<_, String>(1)?))
        })
        .sql()?;
    let mut trouves: Vec<(usize, String)> = Vec::new();
    for ligne in lignes {
        let (ou, texte) = ligne.sql()?;
        let siens = mots::tous(&texte);
        let porte = |cherche: &&String| {
            siens
                .iter()
                .any(|mot| mots::repond(mot, std::slice::from_ref(*cherche)))
        };
        let combien = cherches.iter().filter(porte).count();
        if combien > 0 {
            let ou = match ou.as_str() {
                "projet" => "this project",
                "conversation" => "this conversation",
                _ => "everywhere",
            };
            trouves.push((combien, format!("- {texte} ({ou})")));
        }
    }
    trouves.sort_by_key(|(combien, _)| std::cmp::Reverse(*combien));
    trouves.truncate(COMBIEN);
    Ok(trouves.into_iter().map(|(_, ligne)| ligne).collect())
}
