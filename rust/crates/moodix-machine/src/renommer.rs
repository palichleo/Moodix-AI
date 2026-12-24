//! Donner un autre nom ou une autre place à un fichier ou à un dossier **sans jamais écraser** ce qui s'y trouve. C'est le
//! système qui le garantit, dans l'opération elle-même : regarder d'abord si la place est libre laisserait passer ce qu'un
//! autre programme y met entre-temps. `std::fs::rename`, lui, remplace partout un fichier en place.
//!
//! - Windows : `MoveFileExW` sans `MOVEFILE_REPLACE_EXISTING` ni `MOVEFILE_COPY_ALLOWED`.
//! - Linux : `renameat2(RENAME_NOREPLACE)` ; Mac : `renamex_np(RENAME_EXCL)`.
//! - Un disque qui ne connaît pas ces options (certains disques du réseau) : un fichier reçoit un second nom, ce que le
//!   système refuse si la place est prise, puis perd le premier ; un dossier est renommé, ce que le système refuse sur un
//!   fichier ou un dossier qui contient quelque chose.
//!
//! Une place prise donne `AlreadyExists`, un autre disque `CrossesDevices`. Un lien est déplacé lui-même, jamais ce qu'il
//! désigne.
//!
//! D'un disque à l'autre, il faut copier (`copier`) : aussi long que le fichier est gros, donc arrêtable en route.

use std::io;
use std::path::Path;

/// `de` devient `vers`, dont le dossier existe. Ce qui se trouve à `vers` n'est jamais touché ; changer la seule casse d'un
/// nom est permis.
pub fn sans_ecraser(de: &Path, vers: &Path) -> io::Result<()> {
    systeme::sans_ecraser(de, vers)
}

/// `de`, un fichier, copié dans `vers`, qu'il remplace, avec ce que `std::fs::copy` en garde. `continuer`, demandé tout au long,
/// rend faux pour arrêter : l'erreur est alors `Interrupted`, et ce qui reste à `vers` ne vaut rien. (Sur Mac, il n'est pas
/// demandé : la copie va au bout.)
pub fn copier(de: &Path, vers: &Path, continuer: &dyn Fn() -> bool) -> io::Result<()> {
    systeme::copier(de, vers, continuer)
}

#[cfg(windows)]
mod systeme {
    use std::ffi::{OsString, c_void};
    use std::io;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::path::Path;

    use windows_sys::Win32::Foundation::{ERROR_REQUEST_ABORTED, HANDLE};
    use windows_sys::Win32::Storage::FileSystem::{CopyFileExW, MoveFileExW, PROGRESS_CANCEL, PROGRESS_CONTINUE};

    /// `chemin` tel que Windows le prend au-delà de 260 signes (`\\?\`), fini par zéro. Il n'est plus relu ensuite : ses
    /// points et ses espaces de fin, qu'aucun autre programme n'ouvrirait, sont ôtés d'abord.
    fn long(chemin: &Path) -> io::Result<Vec<u16>> {
        const BARRE: u16 = b'\\' as u16;
        let large = |texte: &str| texte.encode_utf16().collect::<Vec<u16>>();
        let entier: Vec<u16> = std::path::absolute(chemin)?.as_os_str().encode_wide().collect();
        if entier.contains(&0) {
            return Err(io::Error::from(io::ErrorKind::InvalidInput));
        }
        let mut signes = if entier.starts_with(&large(r"\\?\")) {
            entier
        } else if entier.starts_with(&large(r"\\.\")) {
            // Un nom que Windows garde pour ses appareils (`con`, `aux`).
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{} is a reserved name", OsString::from_wide(&entier).to_string_lossy()),
            ));
        } else if entier.starts_with(&[BARRE, BARRE]) {
            [large(r"\\?\UNC\"), entier[2..].to_vec()].concat()
        } else {
            [large(r"\\?\"), entier].concat()
        };
        signes.push(0);
        Ok(signes)
    }

    pub fn sans_ecraser(de: &Path, vers: &Path) -> io::Result<()> {
        let (de, vers) = (long(de)?, long(vers)?);
        // SAFETY: deux textes finis par zéro, vivants le temps de l'appel ; aucune option : ni remplacer, ni copier.
        if unsafe { MoveFileExW(de.as_ptr(), vers.as_ptr(), 0) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// Windows l'appelle à chaque morceau copié ; `donnee` est le `continuer` de `copier`.
    unsafe extern "system" fn morceau(
        _: i64,
        _: i64,
        _: i64,
        _: i64,
        _: u32,
        _: u32,
        _: HANDLE,
        _: HANDLE,
        donnee: *const c_void,
    ) -> u32 {
        // SAFETY: `copier` donne l'adresse d'un `&dyn Fn() -> bool` à lui, vivant jusqu'au retour de `CopyFileExW`.
        let continuer = unsafe { *donnee.cast::<&dyn Fn() -> bool>() };
        if continuer() {
            PROGRESS_CONTINUE
        } else {
            PROGRESS_CANCEL
        }
    }

    pub fn copier(de: &Path, vers: &Path, continuer: &dyn Fn() -> bool) -> io::Result<()> {
        let (de, vers) = (long(de)?, long(vers)?);
        let donnee = std::ptr::from_ref(&continuer).cast();
        // SAFETY: deux textes finis par zéro et `donnee`, vivants le temps de l'appel ; ni signal d'arrêt, ni option.
        let fait = unsafe {
            CopyFileExW(
                de.as_ptr(),
                vers.as_ptr(),
                Some(morceau),
                donnee,
                std::ptr::null_mut(),
                0,
            )
        };
        if fait != 0 {
            return Ok(());
        }
        let erreur = io::Error::last_os_error();
        if erreur.raw_os_error() == Some(ERROR_REQUEST_ABORTED.cast_signed()) {
            return Err(io::Error::from(io::ErrorKind::Interrupted));
        }
        Err(erreur)
    }
}

#[cfg(unix)]
mod systeme {
    use std::ffi::CString;
    use std::fs;
    use std::io;
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::MetadataExt;
    use std::path::Path;

    fn texte(chemin: &Path) -> io::Result<CString> {
        CString::new(chemin.as_os_str().as_bytes()).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))
    }

    /// Le renommage qui refuse une place prise, tel que ce système le nomme.
    #[cfg(target_os = "linux")]
    fn exclusif(de: &CString, vers: &CString) -> io::Result<()> {
        // SAFETY: deux textes finis par zéro, vivants le temps de l'appel ; le reste est des nombres.
        let rendu = unsafe {
            libc::syscall(
                libc::SYS_renameat2,
                libc::AT_FDCWD,
                de.as_ptr(),
                libc::AT_FDCWD,
                vers.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        if rendu == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }

    #[cfg(target_os = "macos")]
    fn exclusif(de: &CString, vers: &CString) -> io::Result<()> {
        // SAFETY: deux textes finis par zéro, vivants le temps de l'appel.
        let rendu = unsafe { libc::renamex_np(de.as_ptr(), vers.as_ptr(), libc::RENAME_EXCL) };
        if rendu == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    fn exclusif(_: &CString, _: &CString) -> io::Result<()> {
        Err(io::Error::from(io::ErrorKind::Unsupported))
    }

    /// Le système, ou ce disque, ne connaît pas l'option.
    fn inconnue(erreur: &io::Error) -> bool {
        erreur.kind() == io::ErrorKind::Unsupported
            || matches!(erreur.raw_os_error(), Some(libc::ENOSYS | libc::EINVAL | libc::ENOTSUP))
    }

    /// Le même fichier sous un nom qui ne change que de casse, sur un disque qui ne les distingue pas.
    fn seule_la_casse(de: &Path, vers: &Path) -> bool {
        let identite = |chemin: &Path| fs::symlink_metadata(chemin).map(|infos| (infos.dev(), infos.ino()));
        let nom = |chemin: &Path| chemin.file_name().map(|nom| nom.to_string_lossy().to_lowercase());
        de.parent() == vers.parent()
            && nom(de) == nom(vers)
            && matches!((identite(de), identite(vers)), (Ok(un), Ok(autre)) if un == autre)
    }

    pub fn sans_ecraser(de: &Path, vers: &Path) -> io::Result<()> {
        let Err(erreur) = exclusif(&texte(de)?, &texte(vers)?) else {
            return Ok(());
        };
        if erreur.kind() == io::ErrorKind::AlreadyExists && seule_la_casse(de, vers) {
            return fs::rename(de, vers);
        }
        if !inconnue(&erreur) {
            return Err(erreur);
        }
        let genre = fs::symlink_metadata(de)?.file_type();
        if genre.is_dir() {
            if fs::symlink_metadata(vers).is_ok() {
                return Err(io::Error::from(io::ErrorKind::AlreadyExists));
            }
            return fs::rename(de, vers);
        }
        fs::hard_link(de, vers)?;
        fs::remove_file(de)
    }

    #[cfg(target_os = "macos")]
    pub fn copier(de: &Path, vers: &Path, _: &dyn Fn() -> bool) -> io::Result<()> {
        fs::copy(de, vers).map(|_| ())
    }

    /// Entre deux regards sur `continuer`.
    #[cfg(not(target_os = "macos"))]
    const MORCEAU: u64 = 64 * 1024 * 1024;

    #[cfg(not(target_os = "macos"))]
    pub fn copier(de: &Path, vers: &Path, continuer: &dyn Fn() -> bool) -> io::Result<()> {
        use std::io::Read;

        let mut source = fs::File::open(de)?;
        let mut copie = fs::File::create(vers)?;
        copie.set_permissions(source.metadata()?.permissions())?;
        while io::copy(&mut source.by_ref().take(MORCEAU), &mut copie)? > 0 {
            if !continuer() {
                return Err(io::Error::from(io::ErrorKind::Interrupted));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod essais {
    use std::fs;

    use super::*;

    #[test]
    fn une_place_prise_n_est_jamais_ecrasee() {
        let temp = tempfile::tempdir().unwrap();
        let ici = |nom: &str| temp.path().join(nom);
        fs::write(ici("a"), "a").unwrap();
        fs::write(ici("b"), "b").unwrap();
        fs::create_dir(ici("plein")).unwrap();
        fs::write(ici("plein").join("x"), "x").unwrap();
        fs::create_dir(ici("vide")).unwrap();
        for (de, vers) in [
            ("a", "b"),
            ("a", "vide"),
            ("vide", "b"),
            ("plein", "vide"),
            ("vide", "plein"),
        ] {
            let erreur = sans_ecraser(&ici(de), &ici(vers)).unwrap_err();
            // (Windows répond « refusé » quand un dossier est en jeu.)
            assert!(
                matches!(
                    erreur.kind(),
                    io::ErrorKind::AlreadyExists | io::ErrorKind::PermissionDenied
                ),
                "{de} → {vers} : {erreur:?}"
            );
        }
        assert_eq!(fs::read_to_string(ici("a")).unwrap(), "a");
        assert_eq!(fs::read_to_string(ici("b")).unwrap(), "b");
        assert_eq!(fs::read_to_string(ici("plein").join("x")).unwrap(), "x");
        assert!(ici("vide").is_dir());
        sans_ecraser(&ici("a"), &ici("c")).unwrap();
        sans_ecraser(&ici("plein"), &ici("vide").join("dedans")).unwrap();
        assert!(!ici("a").exists() && !ici("plein").exists());
        assert_eq!(fs::read_to_string(ici("c")).unwrap(), "a");
        assert_eq!(fs::read_to_string(ici("vide").join("dedans").join("x")).unwrap(), "x");
        assert_eq!(
            sans_ecraser(&ici("a"), &ici("d")).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
    }

    #[test]
    fn une_copie_s_arrete_en_route_ou_va_au_bout() {
        let temp = tempfile::tempdir().unwrap();
        let ici = |nom: &str| temp.path().join(nom);
        fs::write(ici("a"), "a").unwrap();
        fs::write(ici("b"), "à moitié").unwrap();
        copier(&ici("a"), &ici("b"), &|| true).unwrap();
        assert_eq!(fs::read_to_string(ici("b")).unwrap(), "a");
        let absent = copier(&ici("absent"), &ici("c"), &|| true).unwrap_err();
        assert_eq!(absent.kind(), io::ErrorKind::NotFound);
        if !cfg!(target_os = "macos") {
            let arretee = copier(&ici("a"), &ici("c"), &|| false).unwrap_err();
            assert_eq!(arretee.kind(), io::ErrorKind::Interrupted);
        }
        assert_eq!(fs::read_to_string(ici("a")).unwrap(), "a");
    }

    #[test]
    fn la_seule_casse_d_un_nom_se_change_meme_un_chemin_tres_long() {
        let temp = tempfile::tempdir().unwrap();
        let mut long = temp.path().to_owned();
        for _ in 0..6 {
            long.push("un dossier au nom très long, avec des accents é à ü".repeat(2));
        }
        fs::create_dir_all(&long).unwrap();
        assert!(long.as_os_str().len() > 400);
        fs::write(long.join("Été.TXT"), "x").unwrap();
        sans_ecraser(&long.join("Été.TXT"), &long.join("été.txt")).unwrap();
        fs::create_dir(long.join("Dossier")).unwrap();
        sans_ecraser(&long.join("Dossier"), &long.join("dossier")).unwrap();
        let mut noms: Vec<String> = fs::read_dir(&long)
            .unwrap()
            .map(|entree| entree.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        noms.sort();
        assert_eq!(noms, ["dossier", "été.txt"]);
    }

    #[cfg(windows)]
    #[test]
    fn un_nom_reserve_par_windows_est_refuse() {
        let temp = tempfile::tempdir().unwrap();
        fs::write(temp.path().join("a"), "a").unwrap();
        assert!(sans_ecraser(&temp.path().join("a"), Path::new(r"\\.\con")).is_err());
        assert!(temp.path().join("a").exists());
    }
}
