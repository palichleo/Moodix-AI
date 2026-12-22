//! Les conversations des sous-agents (format 5) : chacune a son parent (la conversation qui l'a lancée) et l'appel de
//! l'outil `task` qui l'a lancée. Elles ne sont jamais montrées seules (panneau, Archives, corbeille) : elles suivent
//! leur parent. Et l'origine d'un message que Moodix dépose au nom d'un sous-agent dans la conversation de son parent
//! (`origine`, à côté de `internal`).

use moodix_core::{Code, Probleme};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};

use crate::Sql;

/// Le champ d'un message déposé au nom d'un sous-agent.
pub const CHAMP: &str = "origine";

/// Une conversation de sous-agent : son parent et l'appel qui l'a lancée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Parente {
    pub parent: String,
    pub appel: String,
}

/// `id` devient la conversation d'un sous-agent de `parent`, lancée par l'appel `appel`.
pub fn poser(connexion: &Connection, id: &str, parent: &str, appel: &str) -> Result<(), Probleme> {
    if id == parent {
        return Err(Probleme::interne("une conversation n'est pas son propre sous-agent"));
    }
    let poses = connexion
        .execute(
            "UPDATE conversations SET parent = ?2, appel = ?3 WHERE id = ?1",
            params![id, parent, appel],
        )
        .sql()?;
    if poses == 0 {
        return Err(Probleme::new(Code::ConversationOuImageIntrouvable));
    }
    Ok(())
}

/// La parenté de `id` ; rien : une conversation de l'utilisateur.
pub fn parente(connexion: &Connection, id: &str) -> Result<Option<Parente>, Probleme> {
    connexion
        .query_row(
            "SELECT parent, appel FROM conversations WHERE id = ?1 AND parent IS NOT NULL",
            params![id],
            |ligne| {
                Ok(Parente {
                    parent: ligne.get(0)?,
                    appel: ligne.get::<_, Option<String>>(1)?.unwrap_or_default(),
                })
            },
        )
        .optional()
        .sql()
}

/// Les conversations des sous-agents de `parent`, dans l'ordre où ils ont été lancés.
pub fn enfants(connexion: &Connection, parent: &str) -> Result<Vec<String>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT id FROM conversations WHERE parent = ?1 ORDER BY cree_le, id")
        .sql()?;
    let ids = requete
        .query_map(params![parent], |ligne| ligne.get::<_, String>(0))
        .sql()?
        .collect::<rusqlite::Result<Vec<_>>>()
        .sql()?;
    Ok(ids)
}

/// Le sous-agent que l'appel `appel` de `parent` a lancé ou repris en dernier.
pub fn de_l_appel(connexion: &Connection, parent: &str, appel: &str) -> Result<Option<String>, Probleme> {
    connexion
        .query_row(
            "SELECT id FROM conversations WHERE parent = ?1 AND appel = ?2 ORDER BY modifie_le DESC, id LIMIT 1",
            params![parent, appel],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()
}

/// L'origine d'un message déposé au nom d'un sous-agent, si elle a sa forme :
/// `{"genre": "sous-agent", "conversation": uuid, "nom": texte}`.
pub fn garde(message: &Map<String, Value>) -> Option<Value> {
    let origine = message.get(CHAMP)?.as_object()?;
    let conversation = origine.get("conversation")?.as_str()?;
    let nom = origine.get("nom")?.as_str()?;
    (origine.get("genre")?.as_str()? == "sous-agent"
        && crate::js::est_uuid(conversation)
        && crate::js::longueur(nom) <= 200)
        .then(|| json!({"genre": "sous-agent", "conversation": conversation, "nom": nom}))
}

#[cfg(test)]
mod essais;
