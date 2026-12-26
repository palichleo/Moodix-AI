//! Une prise partie pour de bon : ses sorties retirées, son numéro gardé seul, et les fichiers encore nommés par une
//! autre, qu'un effacement ne touche jamais.

use std::collections::HashSet;

use axolithe_core::{Code, Probleme};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

use super::jetees::entree;
use super::lecture::{Lue, lire_creations, lire_une};
use super::numeros::noter_effaces;
use super::session::Session;
use super::{refus, retiree};
use crate::Sql;
use crate::medias::Source;
use crate::projets::INBOX;

/// Une sortie partie pour de bon : son numéro, son fichier, et si son fichier est un fichier du moteur.
#[derive(Debug, Clone)]
pub struct Partie {
    pub creation: String,
    pub rang: usize,
    pub prise: Option<i64>,
    pub source: Option<Source>,
    pub native: bool,
}

/// Les sorties d'une création pas encore retirées (vivantes ou à la corbeille), à effacer avec elle.
fn parties_de(lue: &Lue, rangs: Option<&[usize]>) -> Vec<Partie> {
    let native = lue.tete.get("provider").and_then(Value::as_str) == Some("native");
    lue.sorties
        .iter()
        .filter(|ligne| !retiree(&ligne.sortie) && rangs.is_none_or(|rangs| rangs.contains(&ligne.rang)))
        .map(|ligne| Partie {
            creation: lue.tete["id"].as_str().unwrap_or_default().to_string(),
            rang: ligne.rang,
            prise: ligne.sortie.get("take").and_then(Value::as_i64),
            source: ligne.sortie.get("source").and_then(Source::depuis),
            native,
        })
        .collect()
}

/// Une prise de la corbeille effacée pour de bon (`dropTake`), dans `connexion` (une transaction) : ses sorties
/// retirées (leur rang n'est jamais redonné), son numéro gardé seul. Ce qui est parti, ou rien.
pub fn effacer_entree(
    connexion: &Connection,
    conversation: &str,
    lot: &str,
) -> Result<Option<(String, Vec<Partie>)>, Probleme> {
    let entree = match entree(connexion, Some(&json!(conversation)), Some(&json!(lot))) {
        Ok(entree) => entree,
        Err(probleme) if probleme.code == Code::PrisePlusDansCorbeille => return Ok(None),
        Err(probleme) => return Err(probleme),
    };
    let creation = entree["runId"].as_str().unwrap_or_default().to_string();
    let projet = entree["project"].as_str().unwrap_or(INBOX).to_string();
    let rangs: Vec<usize> = entree["indices"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_u64)
        .map(|rang| rang as usize)
        .collect();
    let lue = lire_une(connexion, conversation, &creation)?.ok_or_else(|| refus(Code::PrisePlusDansCorbeille))?;
    let parties = parties_de(&lue, Some(&rangs));
    retirer_parties(connexion, &creation, &rangs)?;
    noter_effaces(
        connexion,
        &projet,
        &parties.iter().filter_map(|partie| partie.prise).collect::<Vec<_>>(),
    )?;
    Ok(Some((projet, parties)))
}

fn retirer_parties(connexion: &Connection, creation: &str, rangs: &[usize]) -> Result<(), Probleme> {
    for rang in rangs {
        connexion
            .execute(
                "UPDATE sorties SET retiree = 1, source_dossier = NULL, source_nom = NULL, prise = NULL, largeur = NULL,
                    hauteur = NULL, favori = 0, avis = NULL, corbeille_le = NULL, corbeille_lot = NULL,
                    corbeille_projet = NULL
                 WHERE creation = ?1 AND rang = ?2",
                params![creation, *rang as i64],
            )
            .sql()?;
    }
    // Une création dont plus aucune sortie n'est là ni à la corbeille n'a plus rien à garder.
    connexion
        .execute(
            "DELETE FROM creations WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM sorties WHERE creation = ?1 AND retiree = 0)",
            params![creation],
        )
        .sql()?;
    Ok(())
}

/// Les prises d'une conversation effacée pour de bon, dans `connexion` (une transaction) : toutes ses créations
/// partent, leurs numéros gardés seuls dans `projet` (celui d'une prise déjà à la corbeille : dans le projet où elle l'a
/// reçu, sa conversation a pu en changer depuis). Ce qui est parti.
pub fn effacer_conversation(connexion: &Connection, conversation: &str, projet: &str) -> Result<Vec<Partie>, Probleme> {
    let lues = lire_creations(connexion, "c.conversation = ?1", &[&conversation])?;
    let parties: Vec<Partie> = lues.iter().flat_map(|lue| parties_de(lue, None)).collect();
    connexion
        .execute("DELETE FROM creations WHERE conversation = ?1", params![conversation])
        .sql()?;
    for ligne in lues.iter().flat_map(|lue| &lue.sorties) {
        if let Some(prise) = ligne.sortie.get("take").and_then(Value::as_i64) {
            let la = ligne.corbeille.as_ref().map_or(projet, |(_, _, la)| la.as_str());
            noter_effaces(connexion, la, &[prise])?;
        }
    }
    Ok(parties)
}

/// Chaque fichier que nomme encore une prise (vivante, à la corbeille, d'une conversation à la corbeille, ou de
/// la session) : ce qu'un effacement ne touche jamais (`citedSources`).
pub fn sources_citees(connexion: &Connection, session: &Session) -> Result<HashSet<String>, Probleme> {
    let mut cles = HashSet::new();
    let mut requete = connexion
        .prepare("SELECT source_dossier, source_nom FROM sorties WHERE retiree = 0 AND source_nom IS NOT NULL")
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| {
            Ok(Source {
                dossier: ligne.get::<_, Option<String>>(0)?.unwrap_or_default(),
                nom: ligne.get(1)?,
            })
        })
        .sql()?;
    for source in lignes {
        cles.insert(source.sql()?.cle());
    }
    for creation in session.creations(None) {
        for sortie in creation.get("outputs").and_then(Value::as_array).into_iter().flatten() {
            if let Some(source) = sortie
                .get("source")
                .and_then(Source::depuis)
                .filter(|_| !retiree(sortie))
            {
                cles.insert(source.cle());
            }
        }
    }
    Ok(cles)
}
