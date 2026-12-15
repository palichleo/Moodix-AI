//! Linux et Mac : un groupe de processus par programme lancé, tué en entier ; `PR_SET_PDEATHSIG` sous Linux, le
//! gardien sous Mac.

#[cfg(not(target_os = "linux"))]
use std::ffi::OsString;
use std::io;
#[cfg(not(target_os = "linux"))]
use std::path::PathBuf;

use super::{Commande, Enfant};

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

/// Linux : lancé depuis le fil qui ne meurt jamais (`lanceur`), avec `PR_SET_PDEATHSIG`.
#[cfg(target_os = "linux")]
pub(super) async fn lancer_linux(commande: &Commande) -> io::Result<Enfant> {
    let mut tokio = commande.pour_tokio(&commande.programme, &[]);
    tokio.process_group(0);
    let parent = libc::pid_t::try_from(std::process::id()).map_err(io::Error::other)?;
    // SAFETY: la fermeture tourne dans l'enfant entre `fork` et `exec` : elle n'appelle que `prctl` et `getppid`,
    // sûrs à ce moment-là, et n'alloue rien (les erreurs viennent d'un numéro du système).
    unsafe {
        tokio.pre_exec(move || {
            if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL as libc::c_ulong, 0, 0, 0) == -1 {
                return Err(io::Error::last_os_error());
            }
            // Le serveur mort entre `fork` et `prctl` : le signal ne viendrait jamais.
            if libc::getppid() != parent {
                return Err(io::Error::from_raw_os_error(libc::ESRCH));
            }
            Ok(())
        });
    }
    let enfant = lanceur::lancer(tokio).await?;
    let pid = enfant.id().unwrap_or_default();
    Ok(Enfant { enfant, pid, fin: None })
}

/// Le fil d'où partent tous les lancements sous Linux. `PR_SET_PDEATHSIG` suit la mort du fil qui a fait
/// `fork` : un fil de tokio peut finir (ceux des tâches bloquantes s'arrêtent après un temps sans travail), et
/// l'enfant serait tué avec lui. Ce fil-là ne finit qu'avec le programme.
#[cfg(target_os = "linux")]
mod lanceur {
    use std::io;
    use std::sync::OnceLock;
    use std::sync::mpsc;
    use std::thread;

    use tokio::process::{Child, Command};
    use tokio::runtime::Handle;
    use tokio::sync::oneshot;

    type Demande = (Command, Handle, oneshot::Sender<io::Result<Child>>);

    fn fil() -> io::Result<&'static mpsc::Sender<Demande>> {
        static FIL: OnceLock<mpsc::Sender<Demande>> = OnceLock::new();
        if let Some(envoi) = FIL.get() {
            return Ok(envoi);
        }
        let (envoi, reception) = mpsc::channel::<Demande>();
        thread::Builder::new().name("moodix-lanceur".into()).spawn(move || {
            for (mut commande, execution, reponse) in reception {
                // Le lancement s'inscrit auprès de l'exécution qui attend l'enfant.
                let _dans = execution.enter();
                // Celui qui attendait est peut-être parti : l'enfant lâché est alors tué.
                let _ = reponse.send(commande.spawn());
            }
        })?;
        // Deux premiers lancements en même temps : un seul fil est gardé, l'autre s'arrête (son entrée fermée).
        Ok(FIL.get_or_init(|| envoi))
    }

    pub(super) async fn lancer(commande: Command) -> io::Result<Child> {
        let (reponse, attente) = oneshot::channel();
        fil()?
            .send((commande, Handle::current(), reponse))
            .map_err(|_| io::Error::other("le fil des lancements est arrêté"))?;
        attente
            .await
            .map_err(|_| io::Error::other("le fil des lancements est arrêté"))?
    }
}

/// Mac (et tout Unix sans `PR_SET_PDEATHSIG`) : lancé par le gardien, qui porte le groupe.
#[cfg(not(target_os = "linux"))]
pub(super) fn lancer_garde(commande: &Commande, gardien: Option<&(PathBuf, Vec<OsString>)>) -> io::Result<Enfant> {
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
    let enfant = tokio.spawn()?;
    let pid = enfant.id().unwrap_or_default();
    Ok(Enfant { enfant, pid, fin: None })
}
