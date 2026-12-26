//! Les programmes qu'Axolithe lance sans les lier à lui : le serveur lancé par la fenêtre, le relanceur lancé par le
//! serveur. Ils doivent survivre à qui les a lancés (la fenêtre peut planter sans arrêter une création), à l'inverse
//! de ceux de `lancer`.

use std::ffi::OsString;
use std::fs::File;
use std::io;
use std::path::Path;
use std::process::{Child, Command, Stdio};

/// Lance `programme` à part : sans console ni entrée, dans un groupe à lui (un Ctrl+C ou la fermeture du terminal
/// de qui l'a lancé ne l'atteint pas), hors du Job de son parent quand le système le permet. Sa sortie et ses
/// erreurs vont dans `sortie` s'il est donné (réécrit), sinon nulle part.
pub fn lancer_detache(programme: &Path, arguments: &[OsString], sortie: Option<&Path>) -> io::Result<Child> {
    let commande = || -> io::Result<Command> {
        let mut commande = Command::new(programme);
        commande.args(arguments).stdin(Stdio::null());
        match sortie {
            Some(chemin) => {
                let fichier = File::create(chemin)?;
                commande.stdout(fichier.try_clone()?).stderr(fichier);
            }
            None => {
                commande.stdout(Stdio::null()).stderr(Stdio::null());
            }
        }
        Ok(commande)
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::{
            CREATE_BREAKAWAY_FROM_JOB, CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW,
        };
        let a_part = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;
        // Hors du Job du parent : sinon, un Job « tuer à la fermeture » (un terminal, un outil de développement)
        // l'arrêterait avec lui. Un Job qui l'interdit refuse le lancement : il est alors lancé dedans.
        match commande()?.creation_flags(a_part | CREATE_BREAKAWAY_FROM_JOB).spawn() {
            Ok(enfant) => Ok(enfant),
            Err(erreur) if erreur.kind() == io::ErrorKind::PermissionDenied => {
                commande()?.creation_flags(a_part).spawn()
            }
            Err(erreur) => Err(erreur),
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        commande()?.process_group(0).spawn()
    }
}

/// Sous Windows, le programme livré n'a pas de console (il s'ouvre en fenêtre) : lancé depuis un terminal
/// (`axolithe serve`, `axolithe --navigateur`), il prend celle du terminal pour y écrire, si rien d'autre ne reçoit déjà
/// ses sorties. Ailleurs, rien à faire.
pub fn attacher_la_console() {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Console::{
            ATTACH_PARENT_PROCESS, AttachConsole, GetStdHandle, STD_ERROR_HANDLE,
        };
        // SAFETY: lit la poignée des erreurs de ce processus ; rien n'est écrit.
        let erreurs = unsafe { GetStdHandle(STD_ERROR_HANDLE) };
        if erreurs.is_null() || erreurs == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
            // SAFETY: rattache ce processus à la console de son parent, s'il en a une ; un refus est sans effet.
            unsafe { AttachConsole(ATTACH_PARENT_PROCESS) };
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_programme_detache_tourne_et_ecrit_sa_sortie() {
        let dossier = tempfile::tempdir().unwrap();
        let sortie = dossier.path().join("sortie.txt");
        let (programme, arguments): (&Path, Vec<OsString>) = if cfg!(windows) {
            (
                Path::new("cmd.exe"),
                vec!["/d".into(), "/c".into(), "echo bonjour".into()],
            )
        } else {
            (Path::new("/bin/sh"), vec!["-c".into(), "echo bonjour".into()])
        };
        let mut enfant = lancer_detache(programme, &arguments, Some(&sortie)).unwrap();
        assert!(enfant.wait().unwrap().success());
        assert!(std::fs::read_to_string(&sortie).unwrap().contains("bonjour"));
    }
}
