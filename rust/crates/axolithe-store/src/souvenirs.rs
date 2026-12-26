//! Ce qu'Axolithe retient de ce que l'utilisateur dit (format 15) : une phrase, l'endroit où elle sert, et d'où elle vient. La
//! réflexion d'une réponse et la page « Mémoire » se lisent ici ; rien n'en est copié dans les messages.
//!
//! - `a_retenir` : les messages où il reste à chercher, et ce qui en est écrit ;
//! - `rappels` : ce qui en est donné au modèle dans une conversation, gardé tel qu'il l'a lu ;
//! - `gestes` : corriger, déplacer, oublier, remettre, tout oublier ;
//! - `etapes` : ce que la réflexion en montre ;
//! - `suivre` : une conversation coupée ou effacée, un projet supprimé.
//!
//! Un souvenir est en service tant que rien ne le remplace et qu'il n'est pas oublié. Un souvenir n'est jamais une permission :
//! les accords n'en lisent aucun.

pub mod a_retenir;
pub mod etapes;
pub mod gestes;
pub mod rappels;
pub mod suivre;

use axolithe_core::{Code, Probleme};
use rusqlite::{Connection, OptionalExtension, Params, Row, params};
use serde_json::{Value, json};

use crate::reglages::{self, Cle};
use crate::{Sql, preferences, projets};

/// Un souvenir et la phrase dont il vient, au plus (en unités UTF-16).
pub const TEXTE_MAX: usize = 240;
pub const DIT_MAX: usize = 300;

/// Où un souvenir sert.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ou {
    /// La conversation où il a été dit.
    Conversation,
    /// Toutes celles d'un projet.
    Projet,
    Partout,
}

impl Ou {
    pub fn nom(self) -> &'static str {
        match self {
            Ou::Conversation => "conversation",
            Ou::Projet => "projet",
            Ou::Partout => "partout",
        }
    }

    pub fn lire(nom: &str) -> Option<Ou> {
        [Ou::Conversation, Ou::Projet, Ou::Partout]
            .into_iter()
            .find(|ou| ou.nom() == nom)
    }
}

/// Un souvenir, tel qu'il est maintenant.
#[derive(Debug, Clone, PartialEq)]
pub struct Souvenir {
    pub id: String,
    pub texte: String,
    pub ou: Ou,
    /// Celui où il sert ; pour une conversation, le projet où elle est rangée. Rien : partout, ou elle n'existe plus.
    pub projet: Option<String>,
    /// D'où il vient, et son nom ; rien quand elle ne peut plus s'ouvrir (effacée, à la corbeille).
    pub conversation: Option<String>,
    pub titre: Option<String>,
    pub dit: String,
    pub le: String,
    pub oublie: bool,
}

impl Souvenir {
    pub fn json(&self) -> Value {
        json!({
            "id": self.id, "texte": self.texte, "ou": self.ou.nom(), "projet": self.projet,
            "conversation": self.conversation, "titre": self.titre, "dit": self.dit, "le": self.le,
            "oublie": self.oublie,
        })
    }
}

/// Ce qui se lit d'un souvenir `s`, avec sa conversation `c`.
const COLONNES: &str = "s.id, s.texte, s.ou, CASE s.ou WHEN 'conversation' THEN c.projet ELSE s.projet END, \
    CASE WHEN c.corbeille_le IS NULL THEN c.id END, CASE WHEN c.corbeille_le IS NULL THEN c.titre_montre END, \
    s.dit, s.le, s.oublie_le IS NOT NULL";
const DEPUIS: &str = "souvenirs s LEFT JOIN conversations c ON c.id = s.conversation";
const EN_SERVICE: &str = "s.remplace_par IS NULL AND s.oublie_le IS NULL";
/// Il vaut dans la conversation `?1` du projet `?2`.
const ICI: &str = "(s.ou = 'partout' OR (s.ou = 'projet' AND s.projet = ?2) \
    OR (s.ou = 'conversation' AND s.conversation = ?1))";

fn lu(ligne: &Row<'_>) -> rusqlite::Result<Souvenir> {
    Ok(Souvenir {
        id: ligne.get(0)?,
        texte: ligne.get(1)?,
        ou: ou_de(ligne, 2)?,
        projet: ligne.get(3)?,
        conversation: ligne.get(4)?,
        titre: ligne.get(5)?,
        dit: ligne.get(6)?,
        le: ligne.get(7)?,
        oublie: ligne.get(8)?,
    })
}

/// La base n'accepte que ces trois mots (`CHECK`).
fn ou_de(ligne: &Row<'_>, colonne: usize) -> rusqlite::Result<Ou> {
    Ok(Ou::lire(&ligne.get::<_, String>(colonne)?).unwrap_or(Ou::Conversation))
}

fn lire_ceux(connexion: &Connection, condition: &str, valeurs: impl Params) -> Result<Vec<Souvenir>, Probleme> {
    let mut requete = connexion
        .prepare_cached(&format!("SELECT {COLONNES} FROM {DEPUIS} WHERE {condition}"))
        .sql()?;
    let lignes = requete.query_map(valeurs, lu).sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Tous ceux en service, le plus récent d'abord : la page « Mémoire ».
pub fn liste(connexion: &Connection) -> Result<Vec<Souvenir>, Probleme> {
    lire_ceux(
        connexion,
        &format!("{EN_SERVICE} ORDER BY s.le DESC, s.rowid DESC"),
        params![],
    )
}

/// Ceux en service qui valent dans `conversation`, le plus récent d'abord ; aucun quand elle n'est pas dans la base.
pub fn ici(connexion: &Connection, conversation: &str) -> Result<Vec<Souvenir>, Probleme> {
    let Some(projet) = projet_de(connexion, conversation)? else {
        return Ok(Vec::new());
    };
    lire_ceux(
        connexion,
        &format!("{EN_SERVICE} AND {ICI} ORDER BY s.le DESC, s.rowid DESC"),
        params![conversation, projet],
    )
}

/// Le souvenir `id`, en service ou non.
pub fn lire(connexion: &Connection, id: &str) -> Result<Souvenir, Probleme> {
    lire_ceux(connexion, "s.id = ?1", params![id])?
        .pop()
        .ok_or_else(|| Probleme::new(Code::SouvenirIntrouvable))
}

/// Le projet où `conversation` est rangée, même à la corbeille.
fn projet_de(connexion: &Connection, conversation: &str) -> Result<Option<String>, Probleme> {
    connexion
        .query_row(
            "SELECT projet FROM conversations WHERE id = ?1",
            params![conversation],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()
}

/// Un vrai projet : « Sans projet » n'en est pas un, ses conversations n'ont rien en commun.
fn est_un_projet(projet: &str) -> bool {
    projet != projets::INBOX
}

/// Les rangs des messages que l'utilisateur a écrits dans `conversation`, dans l'ordre.
fn rangs_ecrits(connexion: &Connection, conversation: &str) -> Result<Vec<i64>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT rang FROM messages WHERE conversation = ?1 AND json_extract(json, '$.role') = 'user'
             AND json_extract(json, '$.internal') IS NOT 1 ORDER BY rang",
        )
        .sql()?;
    let rangs = requete.query_map(params![conversation], |ligne| ligne.get(0)).sql()?;
    rangs.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Si l'utilisateur laisse Axolithe se souvenir.
pub fn allumee(connexion: &Connection) -> Result<bool, Probleme> {
    let enregistrees = reglages::lire_dans(connexion, Cle::Preferences)?;
    Ok(preferences::se_souvient(&preferences::relire(enregistrees.as_ref())))
}

/// `id` et ceux qu'il a remplacés, de proche en proche : ce que le modèle a pu lire de la même chose.
const LIGNEE: &str = "WITH RECURSIVE lignee(id) AS (SELECT ?1 UNION \
    SELECT s.id FROM souvenirs s JOIN lignee l ON s.remplace_par = l.id)";

#[cfg(test)]
mod essais;
