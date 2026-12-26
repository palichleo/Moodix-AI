//! Les copies de la base : celle d'avant un changement de format, à côté d'elle, et celles d'avant chaque mise à jour, dans
//! `sauvegardes/`. Elles tiennent la base entière d'alors : elles partent avec tout ce qui s'efface pour de bon, et d'elles-mêmes
//! après le temps de la corbeille.
//!
//! Une seule attend : celle que la version en cours d'essai rendrait si elle ne démarrait pas. Confirmée, elle part aussi.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rusqlite::Connection;
use serde_json::Value;

use crate::conversations::CORBEILLE_MS;

/// Où en est la mise à jour, dans le dossier des données (`moodix-setup` l'écrit).
pub const STATUT: &str = "update-status.json";
const SAUVEGARDES: &str = "sauvegardes";
const AVANT: &str = "avant-";

/// Le dossier des copies d'avant une mise à jour, et celle d'avant `version`.
pub fn sauvegardes(donnees: &Path) -> PathBuf {
    donnees.join(SAUVEGARDES)
}

pub fn avant(donnees: &Path, version: &str) -> PathBuf {
    sauvegardes(donnees).join(format!("{AVANT}{version}"))
}

/// La copie faite avant de passer la base `chemin` du format `format` au suivant.
pub(crate) fn avant_le_format(chemin: &Path, format: i64) -> PathBuf {
    let mut nom = chemin.as_os_str().to_owned();
    nom.push(format!(".format-{format}.sauvegarde"));
    PathBuf::from(nom)
}

/// Cette version n'a pas encore été vue marcher : l'ancienne peut revenir, avec sa base.
pub fn a_l_essai(donnees: &Path) -> bool {
    en_essai(donnees).is_some()
}

/// La copie que l'essai de cette version demande encore ; rien quand elle a répondu, ou qu'aucune mise à jour ne se fait.
fn en_essai(donnees: &Path) -> Option<PathBuf> {
    let statut = moodix_core::json::lire(&fs::read(donnees.join(STATUT)).ok()?).ok()?;
    let dit = |cle: &str| statut.get(cle).and_then(Value::as_str).unwrap_or_default().to_owned();
    let finie = matches!(dit("state").as_str(), "done" | "rolled-back");
    (!finie && dit("version") == moodix_core::VERSION).then(|| avant(donnees, moodix_core::VERSION))
}

/// Chaque copie de la base de `connexion`.
fn toutes(connexion: &Connection) -> Vec<PathBuf> {
    let base = connexion.path().map(Path::new);
    let (Some(donnees), Some(nom)) = (super::donnees(connexion), base.and_then(Path::file_name)) else {
        return Vec::new();
    };
    let dedans = |dossier: &Path, debut: &str| -> Vec<PathBuf> {
        let entrees = fs::read_dir(dossier).into_iter().flatten().flatten();
        entrees
            .filter(|entree| entree.file_name().to_string_lossy().starts_with(debut))
            .map(|entree| entree.path())
            .collect()
    };
    let mut toutes = dedans(&donnees, &format!("{}.format-", nom.to_string_lossy()));
    toutes.extend(dedans(&sauvegardes(&donnees), AVANT));
    toutes
}

fn partie(copie: &Path) -> bool {
    let faite = match fs::symlink_metadata(copie) {
        Ok(infos) if infos.is_dir() => fs::remove_dir_all(copie),
        Ok(_) => fs::remove_file(copie),
        Err(erreur) => Err(erreur),
    };
    match faite {
        Ok(()) => true,
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => true,
        Err(erreur) => {
            tracing::warn!("copie de la base pas encore effacée : {erreur}");
            false
        }
    }
}

/// Efface celles que `vise` désigne, sauf celle d'une version à l'essai. Faux : il en reste une à effacer plus tard.
fn effacer(connexion: &Connection, vise: impl Fn(&Path) -> bool) -> bool {
    let attend = super::donnees(connexion).and_then(|donnees| en_essai(&donnees));
    let mut fait = true;
    for copie in toutes(connexion).iter().filter(|copie| vise(copie)) {
        fait &= attend.as_ref() != Some(copie) && partie(copie);
    }
    fait
}

/// Toutes ; faux : il en reste une à effacer plus tard.
pub(super) fn effacer_toutes(connexion: &Connection) -> bool {
    effacer(connexion, |_| true)
}

/// Celles qui ont passé le temps de la corbeille.
pub(crate) fn effacer_les_vieilles(connexion: &Connection, maintenant_ms: i64) {
    let vieille = |copie: &Path| {
        let faite = fs::metadata(copie).and_then(|infos| infos.modified()).ok();
        let faite = faite.and_then(|date| i64::try_from(date.duration_since(UNIX_EPOCH).ok()?.as_millis()).ok());
        faite.is_some_and(|faite| maintenant_ms - faite > CORBEILLE_MS)
    };
    effacer(connexion, vieille);
}

#[cfg(test)]
mod essais;
