//! Linux : les descendants du gardien d'une commande, et la connexion que l'un d'eux tient. Écrit et compilé, jamais
//! essayé.

use std::collections::HashSet;
use std::fs;
use std::io;
use std::net::SocketAddrV4;
use std::thread;
use std::time::Duration;

use super::{Programme, proc};

pub(super) fn au_bout_de(gardiens: &[u32], client: SocketAddrV4, serveur: SocketAddrV4) -> Programme {
    let connexion = ["/proc/net/tcp", "/proc/net/tcp6"]
        .iter()
        .filter_map(|table| fs::read_to_string(table).ok())
        .find_map(|texte| proc::connexion(&texte, client, serveur));
    let Some(inode) = connexion else {
        return Programme::Inconnu;
    };
    let processus = processus();
    let arbre = arbre(&processus, gardiens);
    let mut cache = false;
    for pid in &arbre {
        match tient(*pid, inode) {
            Some(true) => return Programme::DeLAgent,
            Some(false) => {}
            None => cache = true,
        }
    }
    // L'un d'eux ne se laisse pas lire (`ping`, `sudo`, ou un programme qui se cache) : la connexion n'est à un autre que
    // si cet autre se trouve.
    let ailleurs = || {
        processus
            .iter()
            .any(|un| !arbre.contains(&un.pid) && tient(un.pid, inode) == Some(true))
    };
    if cache && !ailleurs() {
        Programme::Inconnu
    } else {
        Programme::Autre
    }
}

pub(super) fn tuer_les_descendants(gardien: u32) {
    // Un programme tué laisse ses enfants au gardien : on recommence jusqu'à ce qu'il n'en ait plus.
    for _ in 0..100 {
        let processus = processus();
        let arbre = arbre(&processus, &[gardien]);
        let restent: Vec<libc::pid_t> = processus
            .iter()
            .filter(|un| un.vivant && un.pid != gardien && arbre.contains(&un.pid))
            .filter_map(|un| libc::pid_t::try_from(un.pid).ok())
            .filter(|pid| *pid > 1)
            .collect();
        if restent.is_empty() {
            return;
        }
        for pid in restent {
            // SAFETY: `kill` ne touche à aucune mémoire ; le numéro vise un seul processus.
            unsafe {
                libc::kill(pid, libc::SIGKILL);
            }
        }
        thread::sleep(Duration::from_millis(2));
    }
    tracing::warn!("ce que la commande {gardien} a lancé ne s'arrête pas");
}

struct Processus {
    pid: u32,
    parent: u32,
    vivant: bool,
}

fn processus() -> Vec<Processus> {
    let Ok(entrees) = fs::read_dir("/proc") else {
        return Vec::new();
    };
    entrees
        .flatten()
        .filter_map(|entree| {
            let pid = entree.file_name().to_str()?.parse().ok()?;
            let (parent, vivant) = proc::parent(&fs::read_to_string(entree.path().join("stat")).ok()?)?;
            Some(Processus { pid, parent, vivant })
        })
        .collect()
}

/// Les `gardiens` et tous leurs descendants.
fn arbre(processus: &[Processus], gardiens: &[u32]) -> HashSet<u32> {
    let mut arbre: HashSet<u32> = gardiens.iter().copied().collect();
    loop {
        let avant = arbre.len();
        for un in processus {
            if arbre.contains(&un.parent) {
                arbre.insert(un.pid);
            }
        }
        if arbre.len() == avant {
            return arbre;
        }
    }
}

/// Le processus `pid` tient-il la connexion `inode` ? Rien quand le système refuse de le dire ; un processus fini n'en
/// tient aucune.
fn tient(pid: u32, inode: u64) -> Option<bool> {
    let voulu = format!("socket:[{inode}]");
    match fs::read_dir(format!("/proc/{pid}/fd")) {
        Ok(ouverts) => Some(
            ouverts
                .flatten()
                .any(|ouvert| fs::read_link(ouvert.path()).is_ok_and(|vers| vers.as_os_str() == voulu.as_str())),
        ),
        Err(erreur) if erreur.kind() == io::ErrorKind::PermissionDenied => None,
        Err(_) => Some(false),
    }
}
