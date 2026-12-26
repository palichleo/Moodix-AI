//! Ce qui garde l'installeur de tout écrire ou effacer hors de chez lui : un nom de fichier d'un paquet n'est
//! jamais un chemin où écrire (lib/update-archive.mjs `safePath`), et rien ne passe à travers un lien symbolique
//! ou une jonction (lib/update-files.mjs `plainFolder`, `plainTree`).

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

/// Un chemin relatif d'un paquet, `a/b/c`, sûr sur les trois systèmes : ni absolu, ni `..`, ni `.`, ni partie
/// vide, ni caractère de contrôle, ni `\` ou `:`, ni nom réservé de Windows, ni partie finie par un point ou une
/// espace (Windows les retire en silence : deux noms différents donneraient le même fichier).
pub fn chemin_relatif(nom: &str) -> Option<Vec<&str>> {
    if nom.is_empty() || nom.len() > 1000 || nom.starts_with('/') {
        return None;
    }
    if nom.chars().any(|c| c == '\\' || c == ':' || c.is_control()) {
        return None;
    }
    let parties: Vec<&str> = nom.split('/').collect();
    let reserve = |partie: &str| {
        let base = partie.split('.').next().unwrap_or_default().to_ascii_lowercase();
        matches!(base.as_str(), "con" | "prn" | "aux" | "nul")
            || ((base.starts_with("com") || base.starts_with("lpt"))
                && base.len() == 4
                && base.as_bytes().get(3).is_some_and(|o| (b'1'..=b'9').contains(o)))
    };
    let mauvaise = |partie: &&str| {
        partie.is_empty()
            || *partie == "."
            || *partie == ".."
            || partie.ends_with('.')
            || partie.ends_with(' ')
            || reserve(partie)
    };
    if parties.iter().any(mauvaise) {
        return None;
    }
    Some(parties)
}

/// `racine` suivie du chemin relatif sûr `nom`.
pub fn sous(racine: &Path, nom: &str) -> Option<PathBuf> {
    let parties = chemin_relatif(nom)?;
    let mut chemin = racine.to_path_buf();
    for partie in parties {
        chemin.push(partie);
    }
    Some(chemin)
}

/// Un lien symbolique, une jonction ou tout autre point d'analyse de Windows (OneDrive, un montage) : jamais
/// traversé.
pub fn est_un_lien(info: &fs::Metadata) -> bool {
    #[cfg(windows)]
    let point_d_analyse = {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    };
    #[cfg(not(windows))]
    let point_d_analyse = false;
    info.file_type().is_symlink() || point_d_analyse
}

fn refus(chemin: &Path) -> io::Error {
    io::Error::new(
        io::ErrorKind::PermissionDenied,
        format!("{} : un lien, jamais traversé", chemin.display()),
    )
}

/// `chemin` et chacun de ses dossiers à partir de `depuis` (exclu) ne sont pas des liens. Ce qui n'existe pas
/// encore est sûr.
pub fn sans_lien_depuis(depuis: &Path, chemin: &Path) -> io::Result<()> {
    let reste = chemin.strip_prefix(depuis).map_err(|_| refus(chemin))?;
    let mut ici = depuis.to_path_buf();
    for partie in reste.components() {
        match partie {
            Component::Normal(nom) => ici.push(nom),
            Component::CurDir => continue,
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return Err(refus(chemin)),
        }
        match fs::symlink_metadata(&ici) {
            Ok(info) if est_un_lien(&info) => return Err(refus(&ici)),
            Ok(_) => {}
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(erreur) => return Err(erreur),
        }
    }
    Ok(())
}

/// Le dossier lui-même n'est pas un lien (son contenu est vu par `effacer_dossier`).
pub fn dossier_ordinaire(chemin: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(chemin) {
        Ok(info) if est_un_lien(&info) => Err(refus(chemin)),
        Ok(info) => Ok(info.is_dir()),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(erreur) => Err(erreur),
    }
}

/// Si un dossier (ou le plus proche qui existe au-dessus de lui) se laisse écrire : `C:\\Program Files` ne s'écrit pas
/// sans droits d'administrateur, et l'installeur n'en demande jamais.
pub fn inscriptible(dossier: &Path) -> bool {
    let Some(existant) = dossier.ancestors().find(|d| d.is_dir()) else {
        return false;
    };
    let essai = existant.join(format!(".axolithe-essai-{}", std::process::id()));
    let ecrit = fs::write(&essai, b"").is_ok();
    let _ = fs::remove_file(&essai);
    ecrit
}

/// Efface `dossier` et ce qu'il contient, sans jamais suivre un lien : un lien trouvé dedans est retiré lui-même,
/// ce qu'il vise reste. `dossier` lui-même ne doit pas être un lien. Rend le nombre d'octets libérés.
pub fn effacer_dossier(dossier: &Path) -> io::Result<u64> {
    if !dossier_ordinaire(dossier)? {
        return Ok(0);
    }
    effacer_dedans(dossier)
}

fn effacer_dedans(dossier: &Path) -> io::Result<u64> {
    let mut octets = 0;
    for entree in fs::read_dir(dossier)? {
        let entree = entree?;
        let chemin = entree.path();
        let info = fs::symlink_metadata(&chemin)?;
        if est_un_lien(&info) {
            retirer_le_lien(&chemin, &info)?;
        } else if info.is_dir() {
            octets += effacer_dedans(&chemin)?;
        } else {
            octets += info.len();
            retirer_fichier(&chemin)?;
        }
    }
    retirer_dossier_vide(dossier)?;
    Ok(octets)
}

/// Un lien vers un dossier se retire comme un dossier sous Windows (une jonction aussi), comme un fichier ailleurs :
/// dans les deux cas, seul le lien part.
fn retirer_le_lien(chemin: &Path, info: &fs::Metadata) -> io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
        if info.file_attributes() & FILE_ATTRIBUTE_DIRECTORY != 0 {
            return fs::remove_dir(chemin);
        }
        fs::remove_file(chemin)
    }
    #[cfg(not(windows))]
    {
        let _ = info;
        fs::remove_file(chemin)
    }
}

/// Un fichier en lecture seule (Windows refuse alors de l'effacer) est d'abord rendu inscriptible.
pub fn retirer_fichier(chemin: &Path) -> io::Result<()> {
    match fs::remove_file(chemin) {
        Ok(()) => Ok(()),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(erreur) if erreur.kind() == io::ErrorKind::PermissionDenied => {
            let mut droits = fs::metadata(chemin)?.permissions();
            if !droits.readonly() {
                return Err(erreur);
            }
            #[allow(
                clippy::permissions_set_readonly_false,
                reason = "un fichier qu'on efface : le rendre inscriptible ne l'ouvre à personne"
            )]
            droits.set_readonly(false);
            fs::set_permissions(chemin, droits)?;
            fs::remove_file(chemin)
        }
        Err(erreur) => Err(erreur),
    }
}

fn retirer_dossier_vide(dossier: &Path) -> io::Result<()> {
    match fs::remove_dir(dossier) {
        Ok(()) => Ok(()),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(erreur) => Err(erreur),
    }
}

/// La taille de ce que tient `dossier`, sans suivre de lien.
pub fn taille(dossier: &Path) -> u64 {
    let Ok(info) = fs::symlink_metadata(dossier) else {
        return 0;
    };
    if est_un_lien(&info) {
        return 0;
    }
    if !info.is_dir() {
        return info.len();
    }
    fs::read_dir(dossier)
        .map(|entrees| entrees.flatten().map(|entree| taille(&entree.path())).sum())
        .unwrap_or(0)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_nom_de_paquet_reste_dans_son_dossier() {
        assert_eq!(chemin_relatif("public/index.html"), Some(vec!["public", "index.html"]));
        for nom in [
            "",
            "/etc/passwd",
            "../x",
            "a/../b",
            "a/./b",
            "a//b",
            "a\\b",
            "C:x",
            "a/b.",
            "a/b ",
            "con",
            "aux.txt",
            "dossier/COM1.log",
            "lpt9",
            "a\u{1}b",
        ] {
            assert_eq!(chemin_relatif(nom), None, "{nom:?}");
        }
        assert!(chemin_relatif("com10").is_some());
        assert!(chemin_relatif("console.txt").is_some());
    }

    #[test]
    fn effacer_ne_suit_jamais_un_lien() {
        let ici = tempfile::tempdir().unwrap();
        let garde = ici.path().join("garde");
        fs::create_dir_all(&garde).unwrap();
        fs::write(garde.join("precieux.txt"), b"x").unwrap();
        let cible = ici.path().join("axolithe");
        fs::create_dir_all(cible.join("a/b")).unwrap();
        fs::write(cible.join("a/b/f.txt"), b"abc").unwrap();
        let lien = cible.join("a/vers-garde");
        let lie = lier_dossier(&garde, &lien);
        assert_eq!(effacer_dossier(&cible).unwrap(), 3);
        assert!(!cible.exists());
        assert!(garde.join("precieux.txt").exists(), "le lien ({lie}) a été suivi");
        // Le dossier visé lui-même ne doit pas être un lien.
        if lier_dossier(&garde, &cible) {
            assert!(effacer_dossier(&cible).is_err());
            assert!(sans_lien_depuis(ici.path(), &cible.join("x")).is_err());
            assert!(garde.join("precieux.txt").exists());
        }
    }

    /// Un lien vers un dossier : symbolique sous Linux et Mac, une jonction sous Windows (sans droits particuliers).
    fn lier_dossier(cible: &Path, lien: &Path) -> bool {
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(cible, lien).is_ok()
        }
        #[cfg(windows)]
        {
            std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(lien)
                .arg(cible)
                .output()
                .is_ok_and(|sortie| sortie.status.success())
        }
    }
}
