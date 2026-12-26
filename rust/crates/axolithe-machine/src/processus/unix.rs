//! Linux et Mac : un groupe de processus par programme lancé, porté par son gardien, tué en entier.

use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::{Commande, Enfant, agent, garde};

/// La borne de l'espace d'adresses de ce programme.
pub(super) fn borner_ma_memoire(octets: u64) -> io::Result<()> {
    let borne = libc::rlimit {
        rlim_cur: octets,
        rlim_max: octets,
    };
    // SAFETY: une structure à nous, valide pendant l'appel ; seul ce programme est borné.
    if unsafe { libc::setrlimit(libc::RLIMIT_AS, &raw const borne) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[derive(Debug, Clone, Copy)]
pub(super) enum Signal {
    /// Demande de s'arrêter (`SIGTERM`).
    Terme,
    /// Arrêt immédiat (`SIGKILL`).
    Tuer,
}

/// Envoie `signal` au groupe `groupe` (celui que le programme lancé porte). Le groupe déjà vide : rien à faire.
pub(super) fn signaler_groupe(groupe: u32, signal: Signal) {
    let Ok(groupe) = libc::pid_t::try_from(groupe) else {
        return;
    };
    if groupe <= 1 {
        return;
    }
    let signal = match signal {
        Signal::Terme => libc::SIGTERM,
        Signal::Tuer => libc::SIGKILL,
    };
    // SAFETY: `kill` ne touche à aucune mémoire ; un numéro négatif vise le groupe entier.
    unsafe {
        libc::kill(-groupe, signal);
    }
}

/// Le processus `pid` tourne-t-il ? Sous Linux, un processus fini pas encore relevé (« zombie ») ne tourne plus.
/// Un processus du groupe `groupe` existe-t-il encore ?
pub(super) fn groupe_vivant(groupe: u32) -> bool {
    let Ok(groupe) = libc::pid_t::try_from(groupe) else {
        return false;
    };
    if groupe <= 1 {
        return false;
    }
    // SAFETY: le signal 0 ne fait que vérifier qu'un processus du groupe existe.
    let fait = unsafe { libc::kill(-groupe, 0) };
    fait == 0 || io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

/// Arrête le processus `pid` si `voulu` accepte le chemin de son programme ; attendu dix secondes.
pub(super) fn arreter_si(pid: u32, voulu: impl FnOnce(&Path) -> bool) -> bool {
    let Ok(numero) = libc::pid_t::try_from(pid) else {
        return false;
    };
    let cible = sysinfo::Pid::from_u32(pid);
    let mut systeme = sysinfo::System::new();
    systeme.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[cible]),
        true,
        sysinfo::ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::Always),
    );
    let programme = systeme.process(cible).and_then(sysinfo::Process::exe);
    // (Ni soi, ni un numéro qui viserait un groupe.)
    if numero <= 1 || pid == std::process::id() || !programme.is_some_and(voulu) {
        return false;
    }
    // SAFETY: `kill` ne touche à aucune mémoire ; un numéro positif vise ce seul processus.
    if unsafe { libc::kill(numero, libc::SIGKILL) } != 0 {
        return false;
    }
    let fin = Instant::now() + Duration::from_secs(10);
    while vivant(pid) && Instant::now() < fin {
        std::thread::sleep(Duration::from_millis(50));
    }
    !vivant(pid)
}

pub(super) fn vivant(pid: u32) -> bool {
    let Ok(numero) = libc::pid_t::try_from(pid) else {
        return false;
    };
    if numero <= 0 {
        return false;
    }
    // SAFETY: le signal 0 ne fait que vérifier que le processus existe.
    let existe =
        unsafe { libc::kill(numero, 0) } == 0 || io::Error::last_os_error().raw_os_error() == Some(libc::EPERM);
    #[cfg(target_os = "linux")]
    {
        existe && !zombie(pid)
    }
    #[cfg(not(target_os = "linux"))]
    {
        existe
    }
}

#[cfg(target_os = "linux")]
fn zombie(pid: u32) -> bool {
    let Ok(etat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else {
        return false;
    };
    // « pid (nom) E … » : le nom peut contenir des parenthèses, l'état suit la dernière.
    etat.rsplit_once(')')
        .and_then(|(_, reste)| reste.trim_start().chars().next())
        .is_some_and(|lettre| matches!(lettre, 'Z' | 'X'))
}

/// La commande telle qu'elle se lance : à la plus basse priorité, par `nice -n 19` (POSIX, sur tout Linux et Mac).
pub(super) fn avec_priorite(commande: Commande) -> Commande {
    if !commande.priorite_basse {
        return commande;
    }
    let mut arguments = vec![OsString::from("-n"), OsString::from("19"), commande.programme.clone()];
    arguments.extend(commande.arguments.iter().cloned());
    Commande {
        programme: OsString::from("nice"),
        arguments,
        priorite_basse: false,
        ..commande
    }
}

/// Lancé par le gardien (`garde`), chef de son groupe. Sans gardien donné, lancé seul dans son groupe : il
/// survivrait à un plantage du serveur (l'arrêt ordinaire le tue toujours).
pub(super) fn lancer_garde(commande: &Commande, gardien: Option<&(PathBuf, Vec<OsString>)>) -> io::Result<Enfant> {
    // Le gardien lancé, un programme introuvable ne se saurait qu'à sa fin : il est cherché avant.
    if gardien.is_some() && !trouve(commande) {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("{} introuvable", commande.programme.to_string_lossy()),
        ));
    }
    let mut tokio = match gardien {
        Some((programme, avant)) => {
            let mut avant = avant.clone();
            avant.push(std::process::id().to_string().into());
            avant.push("--".into());
            avant.push(commande.programme.clone());
            commande.pour_tokio(programme.as_os_str(), &avant)
        }
        None => {
            tracing::warn!(
                "aucun gardien : {:?} survivrait à un plantage du serveur",
                commande.programme
            );
            commande.pour_tokio(&commande.programme, &[])
        }
    };
    tokio.process_group(0);
    if commande.agent {
        tokio.env(garde::ADOPTER, "1");
    }
    let mut lancer = || {
        let enfant = tokio.spawn()?;
        let pid = enfant.id().unwrap_or_default();
        Ok((enfant, pid))
    };
    let (enfant, pid, agent) = if commande.agent {
        let (enfant, pid, suivie) = agent::suivre_au_lancement(lancer)?;
        (enfant, pid, Some(suivie))
    } else {
        let (enfant, pid) = lancer()?;
        (enfant, pid, None)
    };
    Ok(Enfant {
        enfant,
        pid,
        fin: None,
        agent,
    })
}

/// Le programme existe-t-il, cherché comme `execvp` le cherchera : un chemin (depuis le dossier de la commande),
/// ou un nom dans `PATH` (celui que la commande donne, sinon celui du serveur).
fn trouve(commande: &Commande) -> bool {
    let programme = std::path::Path::new(&commande.programme);
    if programme.components().count() > 1 {
        let chemin = match &commande.dossier {
            Some(dossier) if programme.is_relative() => dossier.join(programme),
            _ => programme.to_path_buf(),
        };
        return chemin.is_file();
    }
    let donne = commande
        .variables
        .iter()
        .rev()
        .find(|(nom, _)| nom == "PATH")
        .map(|(_, valeur)| valeur.clone());
    let chemins = match donne {
        Some(valeur) => valeur,
        None => std::env::var_os("PATH"),
    };
    chemins.is_some_and(|chemins| std::env::split_paths(&chemins).any(|dossier| dossier.join(programme).is_file()))
}
