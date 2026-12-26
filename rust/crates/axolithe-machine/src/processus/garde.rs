//! Le gardien (`axolithe garde <pid> -- programme …`), sous Linux et Mac : un petit processus d'Axolithe, lancé par
//! le serveur comme chef d'un groupe neuf, lance le programme dans ce groupe (ce que le programme lance en hérite),
//! surveille le serveur et tue le groupe entier s'il disparaît. Le programme fini, le gardien finit avec son code.
//!
//! `SIGTERM` envoyé au groupe (l'arrêt propre) est pour le programme : le gardien l'ignore et attend sa fin.
//!
//! Pour une commande de l'agent (`ADOPTER`), sous Linux, il adopte aussi ce qu'elle détache (`setsid`) : cela reste son
//! descendant, donc reconnaissable (`agent`), et s'arrête avec elle, ou avec le serveur.
//!
//! Le serveur est son parent : il est surveillé par `pidfd_open` et `poll` sous Linux, `kqueue` (`NOTE_EXIT`) sous
//! Mac (écrit, jamais essayé sur un Mac) ; à défaut, le parent est regardé toutes les 200 ms (le gardien change de
//! parent quand le serveur meurt).

use std::ffi::{OsStr, OsString};
use std::process::Command;
use std::thread;
use std::time::Duration;

/// Le code de sortie quand le programme n'a pas pu être lancé, comme un shell.
const INTROUVABLE: i32 = 127;

/// La variable qui dit au gardien d'adopter ce que le programme détache ; le programme ne la reçoit pas.
pub(super) const ADOPTER: &str = "AXOLITHE_GARDE_ADOPTE";

/// Ne fait rien : `SIGTERM` ne tue pas le gardien, et le programme lancé retrouve le comportement ordinaire (un
/// gestionnaire est remis à zéro par `exec`, un signal ignoré ne le serait pas).
extern "C" fn ignorer(_signal: libc::c_int) {}

/// Garde `programme` lancé avec `arguments` tant que le processus `serveur` (son parent) vit ; le code de sortie
/// du programme. Ne revient pas si le serveur disparaît avant : le groupe entier est tué, le gardien compris.
pub fn garder(serveur: u32, programme: &OsStr, arguments: &[OsString]) -> i32 {
    let Ok(serveur) = libc::pid_t::try_from(serveur) else {
        return INTROUVABLE;
    };
    let gestionnaire: extern "C" fn(libc::c_int) = ignorer;
    // SAFETY: un gestionnaire qui ne fait rien est toujours sûr.
    unsafe {
        libc::signal(libc::SIGTERM, gestionnaire as libc::sighandler_t);
    }
    let adopte = std::env::var_os(ADOPTER).is_some();
    if adopte {
        adopter();
    }
    let mut enfant = match Command::new(programme).args(arguments).env_remove(ADOPTER).spawn() {
        Ok(enfant) => enfant,
        Err(erreur) => {
            eprintln!("axolithe garde : {} : {erreur}", programme.to_string_lossy());
            return INTROUVABLE;
        }
    };
    let surveillance = thread::Builder::new().name("axolithe-garde".into()).spawn(move || {
        attendre_la_fin_de(serveur);
        // Ce que la commande a détaché n'est plus du groupe : il survivrait à un plantage du serveur.
        if adopte {
            super::agent::tuer_les_descendants(std::process::id());
        }
        // SAFETY: `kill(0, …)` vise le groupe du gardien : lui-même, le programme et ce qu'il a lancé.
        unsafe {
            libc::kill(0, libc::SIGKILL);
        }
    });
    if let Err(erreur) = surveillance {
        eprintln!("axolithe garde : surveillance impossible : {erreur}");
        let _ = enfant.kill();
        let _ = enfant.wait();
        return INTROUVABLE;
    }
    let fin = enfant.wait();
    if adopte {
        super::agent::tuer_les_descendants(std::process::id());
    }
    match fin {
        Ok(fin) => code_de(fin),
        Err(erreur) => {
            eprintln!("axolithe garde : {erreur}");
            1
        }
    }
}

/// Ce processus devient le parent de tout descendant dont le parent finit (Linux).
fn adopter() {
    #[cfg(target_os = "linux")]
    // SAFETY: un réglage de ce processus, qui ne touche à aucune mémoire.
    if unsafe { libc::prctl(libc::PR_SET_CHILD_SUBREAPER, 1) } != 0 {
        eprintln!(
            "axolithe garde : ce que la commande détache ne sera pas adopté : {}",
            std::io::Error::last_os_error()
        );
    }
}

fn code_de(fin: std::process::ExitStatus) -> i32 {
    use std::os::unix::process::ExitStatusExt;
    fin.code()
        .or_else(|| fin.signal().map(|signal| 128 + signal))
        .unwrap_or(1)
}

/// Le serveur est-il encore le parent du gardien ? (Mort, le gardien est rattaché à un autre processus.)
fn parent_vivant(serveur: libc::pid_t) -> bool {
    // SAFETY: `getppid` ne touche à aucune mémoire.
    unsafe { libc::getppid() == serveur }
}

/// Rend la main quand le serveur n'existe plus (aussitôt s'il n'existe déjà plus).
#[cfg(target_os = "linux")]
fn attendre_la_fin_de(serveur: libc::pid_t) {
    use std::io;
    if !parent_vivant(serveur) {
        return;
    }
    // SAFETY: l'appel du système `pidfd_open` rend un descripteur à nous, ou -1.
    let descripteur = unsafe { libc::syscall(libc::SYS_pidfd_open, serveur, 0) };
    let Ok(descripteur) = libc::c_int::try_from(descripteur) else {
        return attendre_en_regardant(serveur);
    };
    if descripteur < 0 {
        // Un noyau plus ancien que 5.3 : regarder le parent.
        return attendre_en_regardant(serveur);
    }
    // Ouvert après coup : si le serveur était déjà mort (et son numéro repris), le parent a changé entre-temps.
    if parent_vivant(serveur) {
        let mut attente = libc::pollfd {
            fd: descripteur,
            events: libc::POLLIN,
            revents: 0,
        };
        loop {
            // SAFETY: une structure à nous, valide pendant l'appel ; attente sans limite.
            let n = unsafe { libc::poll(&raw mut attente, 1, -1) };
            if n > 0 {
                break;
            }
            if n == -1 && io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
                // SAFETY: le descripteur est à nous.
                unsafe {
                    libc::close(descripteur);
                }
                return attendre_en_regardant(serveur);
            }
        }
    }
    // SAFETY: le descripteur est à nous.
    unsafe {
        libc::close(descripteur);
    }
}

/// Rend la main quand le serveur n'existe plus (aussitôt s'il n'existe déjà plus).
#[cfg(target_os = "macos")]
fn attendre_la_fin_de(serveur: libc::pid_t) {
    use std::{io, mem, ptr};
    if !parent_vivant(serveur) {
        return;
    }
    let Ok(identifiant) = usize::try_from(serveur) else {
        return;
    };
    // SAFETY: une file d'événements du noyau, à nous ; fermée à la sortie du processus.
    let file = unsafe { libc::kqueue() };
    if file == -1 {
        return attendre_en_regardant(serveur);
    }
    // SAFETY: une structure de nombres, valide toute à zéro.
    let mut demande: libc::kevent = unsafe { mem::zeroed() };
    demande.ident = identifiant;
    demande.filter = libc::EVFILT_PROC;
    demande.flags = libc::EV_ADD | libc::EV_ONESHOT;
    demande.fflags = libc::NOTE_EXIT;
    // SAFETY: une demande valide, aucune réponse attendue.
    if unsafe { libc::kevent(file, &raw const demande, 1, ptr::null_mut(), 0, ptr::null()) } == -1 {
        // ESRCH : il n'existe déjà plus. Autre chose : regarder le parent.
        if io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) {
            return;
        }
        return attendre_en_regardant(serveur);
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
            return attendre_en_regardant(serveur);
        }
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn attendre_la_fin_de(serveur: libc::pid_t) {
    attendre_en_regardant(serveur);
}

fn attendre_en_regardant(serveur: libc::pid_t) {
    while parent_vivant(serveur) {
        thread::sleep(Duration::from_millis(200));
    }
}
