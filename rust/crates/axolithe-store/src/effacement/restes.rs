//! Ce qu'une conversation effacée, ou un message qui n'y est plus, laisse dans le dossier `history/<id>/` : à effacer une fois la
//! base écrite, et réessayé tant que Windows tient un fichier.

use std::fs;
use std::io;
use std::path::Path;

use axolithe_core::Probleme;
use axolithe_core::fichiers::reste_dedans;
use rusqlite::{Connection, params};
use serde_json::{Value, json};

use crate::changements::Carnet;
use crate::js::est_uuid;
use crate::{Sql, apercus, conversations, session_maj};

/// Un fichier n'est plus là. Faux : Windows le tient encore.
fn parti(chemin: &Path) -> bool {
    match fs::remove_file(chemin) {
        Ok(()) => true,
        Err(erreur) => erreur.kind() == io::ErrorKind::NotFound,
    }
}

/// Ce qui part du dossier d'une conversation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Quoi {
    /// Tout : elle est effacée.
    Tout,
    /// Un fichier, par son chemin dans ce dossier.
    Fichier(String),
    /// Le résultat entier d'un outil, d'avant qu'il soit gardé là : dans `tmp/agent/`.
    AncienResultat(String),
    /// Ce qu'une réponse partie y a gardé entre ces deux instants : les versions de ses maquettes, ses changements.
    Entre(String, String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reste {
    pub conversation: String,
    pub quoi: Quoi,
}

impl Reste {
    pub(super) fn json(&self) -> Value {
        let id = &self.conversation;
        match &self.quoi {
            Quoi::Tout => json!({ "conversation": id }),
            Quoi::Fichier(nom) => json!({ "conversation": id, "file": nom }),
            Quoi::AncienResultat(nom) => json!({ "conversation": id, "result": nom }),
            Quoi::Entre(depuis, jusqu_a) => json!({ "conversation": id, "since": depuis, "until": jusqu_a }),
        }
    }

    pub(super) fn lire(valeur: &Value) -> Option<Reste> {
        let texte = |cle: &str| valeur.get(cle).and_then(Value::as_str).map(str::to_owned);
        let conversation = texte("conversation").filter(|id| est_uuid(id))?;
        let dedans = |nom: Option<String>| nom.filter(|nom| reste_dedans(nom));
        let quoi = if valeur.get("file").is_some() {
            Quoi::Fichier(dedans(texte("file"))?)
        } else if valeur.get("result").is_some() {
            Quoi::AncienResultat(dedans(texte("result"))?)
        } else if let (Some(depuis), Some(jusqu_a)) = (texte("since"), texte("until")) {
            Quoi::Entre(depuis, jusqu_a)
        } else {
            Quoi::Tout
        };
        Some(Reste { conversation, quoi })
    }

    /// Faux : à reprendre plus tard.
    pub(super) fn effacer(&self, connexion: &Connection, historique: &Path) -> Result<bool, Probleme> {
        let id = &self.conversation;
        match &self.quoi {
            Quoi::Tout => {
                let revenue: bool = connexion
                    .query_row(
                        "SELECT EXISTS (SELECT 1 FROM conversations WHERE id = ?1)",
                        params![id],
                        |ligne| ligne.get(0),
                    )
                    .sql()?;
                if revenue {
                    return Ok(true);
                }
                let session = historique
                    .parent()
                    .is_none_or(|donnees| session_maj::oublier(donnees, id));
                Ok(conversations::effacer_dossier(historique, id) && session)
            }
            Quoi::Fichier(nom) => Ok(parti(&conversations::dossier(historique, id).join(nom))),
            Quoi::AncienResultat(nom) => {
                let donnees = historique.parent().unwrap_or(historique);
                Ok(parti(&conversations::anciens_resultats(donnees).join(nom)))
            }
            Quoi::Entre(depuis, jusqu_a) => {
                let entre = |instant: &str| depuis.as_str() <= instant && instant <= jusqu_a.as_str();
                let maquettes = apercus::oublier(historique, id, &entre)?;
                Ok(Carnet::de(historique, id)?.oublier(&entre)? && maquettes)
            }
        }
    }
}
