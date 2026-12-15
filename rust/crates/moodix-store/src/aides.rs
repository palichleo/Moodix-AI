//! Les petites aides des fiches des références, des bobines, de la Distribution et des vignettes : un travail sur
//! la base qui peut refuser en mots, et les dossiers où l'on n'écrit jamais à travers un lien.

use std::fs;
use std::io;
use std::path::Path;

use moodix_core::Probleme;
use rusqlite::Connection;

use crate::Base;

/// Une erreur de SQLite : une erreur inattendue (sa cause va au journal).
pub(crate) fn sql(erreur: rusqlite::Error) -> Probleme {
    Probleme::interne(erreur)
}

/// `travail` sur la connexion, hors du fil des demandes, qui peut refuser en mots (`Probleme`).
pub(crate) async fn dans<T, F>(base: &Base, travail: F) -> Result<T, Probleme>
where
    T: Send + 'static,
    F: FnOnce(&mut Connection) -> Result<T, Probleme> + Send + 'static,
{
    base.avec(move |connexion| Ok(travail(connexion))).await?
}

/// Un dossier ordinaire : ni un lien ni un point de jonction, créé s'il manque et que `creer` le demande.
pub(crate) fn dossier_simple(chemin: &Path, creer: bool) -> io::Result<()> {
    if creer {
        match fs::create_dir_all(chemin) {
            Ok(()) => {}
            Err(erreur) if erreur.kind() == io::ErrorKind::AlreadyExists => {}
            Err(erreur) => return Err(erreur),
        }
    }
    let infos = fs::symlink_metadata(chemin)?;
    if infos.file_type().is_symlink() || !infos.is_dir() || jonction(&infos) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{} n'est pas un dossier ordinaire", chemin.display()),
        ));
    }
    Ok(())
}

/// Un point de jonction de Windows (un lien que `is_symlink` ne voit pas).
#[cfg(windows)]
fn jonction(infos: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    // FILE_ATTRIBUTE_REPARSE_POINT
    infos.file_attributes() & 0x400 != 0
}

#[cfg(not(windows))]
fn jonction(_infos: &fs::Metadata) -> bool {
    false
}

/// Un fichier ordinaire, ni lien ni fichier à plusieurs noms (sous Linux et Mac), d'au plus `max` octets.
pub(crate) fn fichier_sur(chemin: &Path, max: u64) -> io::Result<fs::Metadata> {
    let infos = fs::symlink_metadata(chemin)?;
    if !infos.is_file() || infos.file_type().is_symlink() || infos.len() > max || plusieurs_noms(&infos) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "fichier non sûr"));
    }
    Ok(infos)
}

#[cfg(unix)]
fn plusieurs_noms(infos: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    infos.nlink() != 1
}

/// Sous Windows, la bibliothèque standard ne dit pas le nombre de noms d'un fichier (voir `moodix_core::fichiers`).
#[cfg(not(unix))]
fn plusieurs_noms(_infos: &fs::Metadata) -> bool {
    false
}

/// Un dossier retiré en entier, réessayé un instant si Windows le tient (`rm` avec `maxRetries`).
pub(crate) fn retirer_dossier(chemin: &Path) -> io::Result<()> {
    let mut essai: u32 = 0;
    loop {
        match fs::remove_dir_all(chemin) {
            Ok(()) => return Ok(()),
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(erreur) if essai < 5 && moodix_core::fichiers::refus_passager(&erreur) => {
                essai += 1;
                std::thread::sleep(std::time::Duration::from_millis(50 * u64::from(essai)));
            }
            Err(erreur) => return Err(erreur),
        }
    }
}
