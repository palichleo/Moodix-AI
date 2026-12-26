//! Le messager (`axolithe prier <pid>`), sous Windows : demande à un programme sans fenêtre de s'arrêter de lui-même.
//!
//! Windows n'a pas de `SIGTERM`. Un programme de console ne peut recevoir que Ctrl+Pause, et seulement de quelqu'un qui est dans
//! sa console : chaque programme lancé par Axolithe a la sienne, invisible. S'y rattacher ferait recevoir ce signal à Axolithe
//! lui-même : un petit processus du même programme s'en charge, puis finit. (Ctrl+C, lui, est ignoré par tout ce que lance un
//! serveur parti dans son propre groupe, `lancer_detache`.)
//!
//! Il est dans le Job du programme : il ne lui survit pas, ni à Axolithe. Et c'est par ce Job qu'il vérifie, avant d'envoyer
//! le signal, que personne d'autre n'est dans cette console : un programme de l'utilisateur ne le reçoit jamais.

use std::io;
use std::ptr;
use std::thread;
use std::time::Duration;

use windows_sys::Win32::System::Console::{
    AttachConsole, CTRL_BREAK_EVENT, FreeConsole, GenerateConsoleCtrlEvent, GetConsoleProcessList,
    SetConsoleCtrlHandler,
};
use windows_sys::core::BOOL;

use super::windows::processus_du_job;

/// Le temps que le signal parte vers tous ceux de la console, celui-ci compris.
const DISTRIBUE_EN: Duration = Duration::from_millis(50);

/// Le messager reçoit aussi le signal qu'il envoie : il ne lui fait rien.
unsafe extern "system" fn ignorer(_: u32) -> BOOL {
    1
}

/// Demande aux programmes de la console de `pid` de s'arrêter. Le code de sortie du messager : 0, c'est demandé.
pub fn prier(pid: u32) -> i32 {
    match demander(pid) {
        Ok(()) => 0,
        Err(_) => 1,
    }
}

fn demander(pid: u32) -> io::Result<()> {
    let fait = |rendu: BOOL| {
        if rendu == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    };
    // SAFETY: des appels qui ne changent que la console de ce processus-ci ; quitter la sienne échoue sans effet s'il n'en a pas.
    unsafe {
        FreeConsole();
        fait(AttachConsole(pid))?;
        fait(SetConsoleCtrlHandler(Some(ignorer), 1))?;
    }
    let les_siens = processus_du_job(ptr::null_mut())?;
    if !console()?.iter().all(|pid| les_siens.contains(&(*pid as usize))) {
        return Err(io::Error::other("un autre programme est dans cette console"));
    }
    // SAFETY: le signal ne va qu'aux programmes de la console où ce processus vient d'entrer.
    fait(unsafe { GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT, 0) })?;
    thread::sleep(DISTRIBUE_EN);
    Ok(())
}

/// Les processus de cette console, celui-ci compris.
fn console() -> io::Result<Vec<u32>> {
    let mut place = 64;
    loop {
        let mut pids = vec![0u32; place];
        let taille = u32::try_from(place).map_err(io::Error::other)?;
        // SAFETY: le tampon est à nous et donné avec sa taille exacte ; trop petit, le système n'y écrit rien et dit laquelle
        // il faut.
        let nombre = unsafe { GetConsoleProcessList(pids.as_mut_ptr(), taille) } as usize;
        if nombre == 0 {
            return Err(io::Error::last_os_error());
        }
        if nombre <= place {
            pids.truncate(nombre);
            return Ok(pids);
        }
        place = nombre * 2;
    }
}
