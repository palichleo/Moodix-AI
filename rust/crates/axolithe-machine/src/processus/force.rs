//! Arrêter de force un programme qu'Axolithe n'a pas lancé lui-même (un serveur d'avant, bloqué) : ce processus-là seulement,
//! et seulement si son programme est dans le dossier attendu. Un numéro redonné à un autre programme n'est jamais visé.
//! Ce qu'il avait lancé le suit (ses Jobs se ferment avec lui ; sous Linux et Mac, leurs gardiens).
//!
//! Windows : le programme se lit et l'arrêt se fait par la même poignée. Linux et Mac (compilé, jamais essayé) : le
//! programme est lu juste avant.

use std::path::Path;

/// Arrête le processus `pid` si son programme est dans `dossier`, et attend qu'il soit parti. Vrai s'il l'a arrêté.
pub fn arreter_de_force(pid: u32, dossier: &Path) -> bool {
    let Ok(dossier) = dossier.canonicalize() else {
        return false;
    };
    let dedans = |programme: &Path| programme.canonicalize().is_ok_and(|reel| reel.starts_with(&dossier));
    #[cfg(windows)]
    {
        super::windows::arreter_si(pid, dedans)
    }
    #[cfg(unix)]
    {
        super::unix::arreter_si(pid, dedans)
    }
}
