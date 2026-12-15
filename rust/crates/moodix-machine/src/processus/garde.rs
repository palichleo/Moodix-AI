//! Le gardien (`moodix garde <pid> -- programme …`) : là où le système ne tue pas un enfant à la mort de son
//! parent (Mac), un petit processus de Moodix lance le programme dans son propre groupe, surveille le serveur et
//! tue le groupe entier s'il disparaît. Le programme fini, le gardien finit avec son code.
//!
//! Le serveur l'a lancé comme chef d'un groupe neuf ; le programme en hérite, et ce qu'il lance aussi. `SIGTERM`
//! envoyé au groupe (l'arrêt propre) est pour le programme : le gardien l'ignore et attend sa fin.
//!
//! Sous Mac, le serveur est surveillé par `kqueue` (`NOTE_EXIT`) : écrit, jamais essayé sur un Mac. Ailleurs (les
//! essais sous Linux), il est regardé toutes les 200 ms.

use std::ffi::{OsStr, OsString};
use std::process::Command;
use std::thread;

/// Le code de sortie quand le programme n'a pas pu être lancé, comme un shell.
const INTROUVABLE: i32 = 127;

/// Ne fait rien : `SIGTERM` ne tue pas le gardien, et le programme lancé retrouve le comportement ordinaire (un
/// gestionnaire est remis à zéro par `exec`, un signal ignoré ne le serait pas).
extern "C" fn ignorer(_signal: libc::c_int) {}

/// Garde `programme` lancé avec `arguments` tant que le processus `serveur` vit ; le code de sortie du
/// programme. Ne revient pas si le serveur disparaît avant : le groupe entier est tué, le gardien compris.
pub fn garder(serveur: u32, programme: &OsStr, arguments: &[OsString]) -> i32 {
    let gestionnaire: extern "C" fn(libc::c_int) = ignorer;
    // SAFETY: un gestionnaire qui ne fait rien est toujours sûr.
    unsafe {
        libc::signal(libc::SIGTERM, gestionnaire as libc::sighandler_t);
    }
    let mut enfant = match Command::new(programme).args(arguments).spawn() {
        Ok(enfant) => enfant,
        Err(erreur) => {
            eprintln!("moodix garde : {} : {erreur}", programme.to_string_lossy());
            return INTROUVABLE;
        }
    };
    let surveillance = thread::Builder::new().name("moodix-garde".into()).spawn(move || {
        attendre_la_fin_de(serveur);
        // SAFETY: `kill(0, …)` vise le groupe du gardien : lui-même, le programme et ce qu'il a lancé.
        unsafe {
            libc::kill(0, libc::SIGKILL);
        }
    });
    if let Err(erreur) = surveillance {
        eprintln!("moodix garde : surveillance impossible : {erreur}");
        let _ = enfant.kill();
        let _ = enfant.wait();
        return INTROUVABLE;
    }
    match enfant.wait() {
        Ok(fin) => code_de(fin),
        Err(erreur) => {
            eprintln!("moodix garde : {erreur}");
            1
        }
    }
}

fn code_de(fin: std::process::ExitStatus) -> i32 {
    use std::os::unix::process::ExitStatusExt;
    fin.code()
        .or_else(|| fin.signal().map(|signal| 128 + signal))
        .unwrap_or(1)
}

/// Rend la main quand le processus `pid` n'existe plus (aussitôt s'il n'existe déjà plus).
#[cfg(target_os = "macos")]
fn attendre_la_fin_de(pid: u32) {
    use std::{io, mem, ptr};
    let Ok(identifiant) = usize::try_from(pid) else {
        return;
    };
    // SAFETY: une file d'événements du noyau, à nous ; fermée à la sortie du processus.
    let file = unsafe { libc::kqueue() };
    if file == -1 {
        return attendre_en_regardant(pid);
    }
    // SAFETY: une structure de nombres, valide toute à zéro.
    let mut demande: libc::kevent = unsafe { mem::zeroed() };
    demande.ident = identifiant;
    demande.filter = libc::EVFILT_PROC;
    demande.flags = libc::EV_ADD | libc::EV_ONESHOT;
    demande.fflags = libc::NOTE_EXIT;
    // SAFETY: une demande valide, aucune réponse attendue.
    if unsafe { libc::kevent(file, &raw const demande, 1, ptr::null_mut(), 0, ptr::null()) } == -1 {
        // ESRCH : il n'existe déjà plus. Autre chose : regarder à la main.
        if io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) {
            return;
        }
        return attendre_en_regardant(pid);
    }
    loop {
        // SAFETY: une structure de nombres, valide toute à zéro.
        let mut recu: libc::kevent = unsafe { mem::zeroed() };
        // SAFETY: attend un événement dans `recu`, sans limite de temps.
        let n = unsafe { libc::kevent(file, ptr::null(), 0, &raw mut recu, 1, ptr::null()) };
        if n > 0 {
            return;
        }
        if n == -1 && io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
            return attendre_en_regardant(pid);
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn attendre_la_fin_de(pid: u32) {
    attendre_en_regardant(pid);
}

fn attendre_en_regardant(pid: u32) {
    while super::vivant(pid) {
        thread::sleep(std::time::Duration::from_millis(200));
    }
}
