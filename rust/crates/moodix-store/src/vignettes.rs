//! Ce que les fiches lisent des vignettes faites par la page (lib/thumbnails.mjs) : leur fichier reste un fichier
//! (`thumbnails/<conversation>.<création>.<n>.jpg` du dossier des données), leur version et leurs couleurs sont
//! dans la table `vignettes`. Les écrire est l'affaire des médias (étape 7) ; ici, les lire, et les oublier avec
//! leur prise.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use moodix_core::Probleme;
use rusqlite::{Connection, params};
use serde_json::Value;

use crate::Sql;

/// Le dossier des vignettes, sous le dossier des données.
pub const DOSSIER: &str = "thumbnails";
/// Le film d'une prise (son et images) et sa bande, à côté de sa vignette.
const FILM: &str = ".wave.json";
const BANDE: &str = ".strip.jpg";

/// Le nom d'une vignette : sa conversation, sa création et le rang de la sortie.
pub fn cle(conversation: &str, creation: &str, rang: usize) -> String {
    format!("{conversation}.{creation}.{rang}")
}

pub fn chemin(donnees: &Path, cle: &str) -> PathBuf {
    donnees.join(DOSSIER).join(format!("{cle}.jpg"))
}

/// Une vignette connue : sa version (l'instant où elle a été écrite) et ses couleurs.
#[derive(Debug, Clone, PartialEq)]
pub struct Connue {
    pub version: i64,
    pub couleurs: Option<Value>,
}

/// Toutes les vignettes connues, par leur nom.
pub fn connues(connexion: &Connection) -> Result<HashMap<String, Connue>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT cle, version, couleurs FROM vignettes")
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| {
            let couleurs: Option<String> = ligne.get(2)?;
            Ok((
                ligne.get::<_, String>(0)?,
                Connue {
                    version: ligne.get(1)?,
                    couleurs: couleurs.and_then(|texte| serde_json::from_str(&texte).ok()),
                },
            ))
        })
        .sql()?;
    lignes.collect::<rusqlite::Result<HashMap<_, _>>>().sql()
}

/// Oublie les vignettes, films et couleurs d'une conversation, d'une création ou d'une sortie.
pub fn oublier(
    connexion: &Connection,
    donnees: &Path,
    conversation: &str,
    creation: Option<&str>,
    rang: Option<usize>,
) -> Result<(), Probleme> {
    let debut = match creation {
        Some(creation) => format!("{conversation}.{creation}."),
        None => format!("{conversation}."),
    };
    let cles: Vec<String> = {
        let mut requete = connexion
            .prepare_cached("SELECT cle FROM vignettes WHERE substr(cle, 1, length(?1)) = ?1")
            .sql()?;
        let lignes = requete.query_map(params![debut], |ligne| ligne.get(0)).sql()?;
        lignes.collect::<rusqlite::Result<Vec<String>>>().sql()?
    };
    let voulue = |cle: &str| rang.is_none_or(|rang| cle == format!("{debut}{rang}"));
    for cle in cles.iter().filter(|cle| voulue(cle)) {
        connexion
            .execute("DELETE FROM vignettes WHERE cle = ?1", params![cle])
            .sql()?;
    }
    // Les fichiers : la vignette, et le film et la bande lus de la prise (sans ligne dans la table).
    let dossier = donnees.join(DOSSIER);
    let Ok(entrees) = fs::read_dir(&dossier) else {
        return Ok(());
    };
    for entree in entrees.flatten() {
        let nom = entree.file_name().to_string_lossy().into_owned();
        let cle = nom
            .strip_suffix(BANDE)
            .or_else(|| nom.strip_suffix(FILM))
            .or_else(|| nom.strip_suffix(".jpg"));
        if let Some(cle) = cle
            && cle.starts_with(&debut)
            && voulue(cle)
        {
            match fs::remove_file(entree.path()) {
                Ok(()) => {}
                Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {}
                Err(erreur) => tracing::warn!("vignette gardée : {erreur}"),
            }
        }
    }
    Ok(())
}
