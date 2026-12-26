//! Windows : un Job Object par programme lancé, « tuer à la fermeture ».
//!
//! Le programme est créé suspendu et sans fenêtre, mis dans son Job, puis relâché : ce qu'il lance ensuite naît
//! dans le même Job. La poignée du Job n'est tenue que par le serveur (jamais héritée) : le serveur mort, même
//! tué de force, le système la ferme et tue l'arbre entier.
//!
//! Les poignées des tuyaux ne fuient pas d'un enfant à l'autre : la bibliothèque standard les crée non
//! héritables et ne rend héritables, sous son verrou de création, que celles de l'enfant qu'elle lance (un essai
//! le vérifie). Axolithe ne crée aucune poignée héritable.

use std::ffi::{OsString, c_void};
use std::io;
use std::mem;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Stdio;
use std::ptr;
use std::sync::{Arc, Once};
use std::time::Duration;

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_MORE_DATA, FILETIME, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
    WAIT_TIMEOUT,
};
use windows_sys::Win32::System::Diagnostics::Debug::{GetErrorMode, SEM_FAILCRITICALERRORS, SetErrorMode};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, TH32CS_SNAPTHREAD, THREADENTRY32, Thread32First, Thread32Next,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PROCESS_MEMORY, JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK,
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_BASIC_PROCESS_ID_LIST, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectBasicAccountingInformation, JobObjectBasicProcessIdList, JobObjectExtendedLimitInformation,
    QueryInformationJobObject, SetInformationJobObject, TerminateJobObject,
};
use windows_sys::Win32::System::Threading::{
    CREATE_NO_WINDOW, CREATE_SUSPENDED, DETACHED_PROCESS, GetCurrentProcess, GetProcessTimes, IDLE_PRIORITY_CLASS,
    OpenProcess, OpenThread, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    QueryFullProcessImageNameW, ResumeThread, THREAD_SUSPEND_RESUME, TerminateProcess, WaitForSingleObject,
};

use super::{Commande, Enfant, GARDIEN, agent};

/// Une poignée du système, fermée quand elle est lâchée.
#[derive(Debug)]
struct Poignee(HANDLE);

impl Poignee {
    /// `None` pour une poignée nulle ou invalide (l'échec des fonctions qui en rendent une).
    fn de(poignee: HANDLE) -> Option<Poignee> {
        if poignee.is_null() || poignee == INVALID_HANDLE_VALUE {
            None
        } else {
            Some(Poignee(poignee))
        }
    }
}

impl Drop for Poignee {
    fn drop(&mut self) {
        // SAFETY: la poignée est valide (vérifiée par `de`) et n'appartient qu'à cette valeur.
        unsafe {
            CloseHandle(self.0);
        }
    }
}

// SAFETY: une poignée de Job ou de processus s'utilise depuis n'importe quel fil ; les appels faits ici sont sûrs
// en même temps (le système les sérialise).
unsafe impl Send for Poignee {}
// SAFETY: idem.
unsafe impl Sync for Poignee {}

/// Le Job d'un programme lancé.
#[derive(Debug)]
pub(super) struct Travail(Poignee);

impl Travail {
    fn new() -> io::Result<Travail> {
        // SAFETY: une structure de nombres, valide toute à zéro.
        let mut limites: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { mem::zeroed() };
        // Tuer l'arbre quand la dernière poignée se ferme ; et un programme qui plante s'arrête au lieu d'attendre
        // devant la fenêtre de rapport d'erreur de Windows, que personne ne voit.
        limites.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
        Travail::avec(&limites)
    }

    fn avec(limites: &JOBOBJECT_EXTENDED_LIMIT_INFORMATION) -> io::Result<Travail> {
        // SAFETY: ni attributs de sécurité (donc jamais héritée) ni nom : un Job à nous seul.
        let poignee =
            Poignee::de(unsafe { CreateJobObjectW(ptr::null(), ptr::null()) }).ok_or_else(io::Error::last_os_error)?;
        let taille = u32::try_from(mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>()).map_err(io::Error::other)?;
        // SAFETY: la structure et sa taille correspondent à la classe demandée ; elle vit pendant l'appel.
        let fait = unsafe {
            SetInformationJobObject(
                poignee.0,
                JobObjectExtendedLimitInformation,
                ptr::from_ref(limites).cast::<c_void>(),
                taille,
            )
        };
        if fait == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Travail(poignee))
    }

    fn prendre(&self, processus: HANDLE) -> io::Result<()> {
        // SAFETY: deux poignées valides : celle du Job, et celle du processus que tokio tient.
        if unsafe { AssignProcessToJobObject(self.0.0, processus) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// Les processus du Job qui tournent encore (un processus tué n'en sort qu'une fois vraiment fini).
    pub(super) fn actifs(&self) -> io::Result<u32> {
        // SAFETY: la poignée du Job est valide tant que `self` vit ; la structure est écrite par le système, de sa
        // taille exacte.
        let mut compte: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { mem::zeroed() };
        let fait = unsafe {
            QueryInformationJobObject(
                self.0.0,
                JobObjectBasicAccountingInformation,
                (&raw mut compte).cast(),
                mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                ptr::null_mut(),
            )
        };
        if fait == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(compte.ActiveProcesses)
    }

    /// Le processus `pid` est-il dans le Job, ou dans un Job ouvert depuis celui-ci ? La liste vient du Job : rien n'est
    /// demandé au processus, qui pourrait s'y refuser.
    pub(super) fn contient(&self, pid: u32) -> io::Result<bool> {
        Ok(processus_du_job(self.0.0)?.contains(&(pid as usize)))
    }

    /// Tue tout ce qui est dans le Job (rien à faire si tout est déjà fini).
    pub(super) fn terminer(&self) -> io::Result<()> {
        // SAFETY: la poignée du Job est valide tant que `self` vit.
        if unsafe { TerminateJobObject(self.0.0, 1) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

/// Les processus de ce Job ; d'une poignée nulle, ceux du Job où tourne ce programme-ci.
pub(super) fn processus_du_job(job: HANDLE) -> io::Result<Vec<usize>> {
    // La liste suit deux compteurs de 32 bits ; le tampon est fait de mots de la taille d'un numéro.
    const DEBUT: usize = mem::offset_of!(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList) / mem::size_of::<usize>();
    let mut place = 64;
    loop {
        let mut mots = vec![0usize; DEBUT + place];
        let taille = u32::try_from(mem::size_of_val(mots.as_slice())).map_err(io::Error::other)?;
        // SAFETY: la poignée est nulle ou celle d'un Job que l'appelant tient ; le tampon, aligné pour la structure, est donné
        // avec sa taille exacte, que le système ne dépasse pas.
        let fait = unsafe {
            QueryInformationJobObject(
                job,
                JobObjectBasicProcessIdList,
                mots.as_mut_ptr().cast(),
                taille,
                ptr::null_mut(),
            )
        };
        if fait != 0 {
            // SAFETY: le tampon commence par la structure, que le système vient d'écrire.
            let nombre = unsafe { (*mots.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>()).NumberOfProcessIdsInList };
            mots.drain(..DEBUT);
            mots.truncate(nombre as usize);
            return Ok(mots);
        }
        let erreur = io::Error::last_os_error();
        if erreur.raw_os_error() != Some(ERROR_MORE_DATA as i32) {
            return Err(erreur);
        }
        place *= 4;
    }
}

/// Relâche le fil d'un processus créé suspendu (il n'en a qu'un).
fn relacher(pid: u32) -> io::Result<()> {
    // SAFETY: un instantané des fils du système, fermé par `Poignee`.
    let instantane =
        Poignee::de(unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) }).ok_or_else(io::Error::last_os_error)?;
    // SAFETY: une structure de nombres, valide toute à zéro ; sa taille est donnée comme l'exige l'appel.
    let mut fil: THREADENTRY32 = unsafe { mem::zeroed() };
    fil.dwSize = u32::try_from(mem::size_of::<THREADENTRY32>()).map_err(io::Error::other)?;
    let mut relaches = 0;
    // SAFETY: l'instantané est valide et `fil` est une structure à nous, de la bonne taille.
    let mut encore = unsafe { Thread32First(instantane.0, &raw mut fil) } != 0;
    while encore {
        if fil.th32OwnerProcessID == pid {
            // SAFETY: ouvrir un fil par son numéro ; la poignée rendue est fermée par `Poignee`.
            let poignee = Poignee::de(unsafe { OpenThread(THREAD_SUSPEND_RESUME, 0, fil.th32ThreadID) })
                .ok_or_else(io::Error::last_os_error)?;
            // SAFETY: une poignée de fil valide, ouverte avec le droit de le relâcher.
            if unsafe { ResumeThread(poignee.0) } == u32::MAX {
                return Err(io::Error::last_os_error());
            }
            relaches += 1;
        }
        // SAFETY: comme `Thread32First`.
        encore = unsafe { Thread32Next(instantane.0, &raw mut fil) } != 0;
    }
    if relaches == 0 {
        return Err(io::Error::other(format!("aucun fil trouvé pour le processus {pid}")));
    }
    Ok(())
}

/// Un programme à qui il manque une bibliothèque rend son code (`SANS_BIBLIOTHEQUE`) au lieu d'attendre derrière une fenêtre
/// de Windows : ce réglage d'Axolithe passe à ce qu'il lance.
fn sans_fenetre_d_erreur() {
    static UNE_FOIS: Once = Once::new();
    UNE_FOIS.call_once(|| {
        // SAFETY: deux nombres propres à ce programme, sans mémoire partagée.
        unsafe {
            SetErrorMode(GetErrorMode() | SEM_FAILCRITICALERRORS);
        }
    });
}

pub(super) fn lancer(commande: &Commande) -> io::Result<Enfant> {
    sans_fenetre_d_erreur();
    let travail = Arc::new(Travail::new()?);
    // Suivie avant d'être relâchée : elle ne peut rien demander à Axolithe sans être reconnue.
    let suivie = commande.agent.then(|| agent::suivre(Arc::downgrade(&travail)));
    let mut tokio = commande.pour_tokio(&commande.programme, &[]);
    let priorite = if commande.priorite_basse {
        IDLE_PRIORITY_CLASS
    } else {
        0
    };
    tokio.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED | priorite);
    let mut enfant = tokio.spawn()?;
    let pid = enfant.id().unwrap_or_default();
    let lie = match enfant.raw_handle() {
        Some(poignee) => travail.prendre(poignee).and_then(|()| relacher(pid)),
        None => Err(io::Error::other("processus sans poignée")),
    };
    if let Err(erreur) = lie {
        // Jamais relâché : il n'a rien pu lancer. `kill_on_drop` le tue s'il n'est pas déjà parti.
        let _ = enfant.start_kill();
        return Err(erreur);
    }
    Ok(Enfant {
        enfant,
        pid,
        travail,
        fin: None,
        agent: suivie,
    })
}

/// Lance `commande` et rend son code de sortie ; elle meurt avec ce programme-ci, même tué de force. Ce qu'elle lance n'est
/// lié qu'à elle : un programme qu'elle détache lui survit, comme lancée seule.
pub(super) fn relayer(mut commande: std::process::Command) -> io::Result<u32> {
    // SAFETY: une structure de nombres, valide toute à zéro.
    let mut limites: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { mem::zeroed() };
    limites.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
    let travail = Travail::avec(&limites)?;
    let mut enfant = commande.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED).spawn()?;
    if let Err(erreur) = travail
        .prendre(enfant.as_raw_handle())
        .and_then(|()| relacher(enfant.id()))
    {
        let _ = enfant.kill();
        return Err(erreur);
    }
    Ok(enfant.wait()?.code().unwrap_or(1).cast_unsigned())
}

/// Fait demander à `pid` et à ceux de sa console de s'arrêter (`messager`) ; vrai si c'est demandé, avant `delai`. `pid` : le
/// programme de ce Job, dont la poignée est encore tenue, pour que son numéro ne serve à personne d'autre.
pub(super) async fn prevenir(travail: &Travail, pid: u32, delai: Duration) -> bool {
    let Some((programme, avant)) = GARDIEN.get() else {
        return false;
    };
    let mut commande = tokio::process::Command::new(programme);
    commande.args(avant).arg(pid.to_string());
    commande
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    // Sans console : celle où il entrera est celle du programme. Lâché, il est tué.
    commande
        .creation_flags(DETACHED_PROCESS | CREATE_SUSPENDED)
        .kill_on_drop(true);
    let parti = commande.spawn().and_then(|messager| {
        let poignee = messager.raw_handle();
        travail.prendre(poignee.ok_or_else(|| io::Error::other("processus sans poignée"))?)?;
        relacher(messager.id().unwrap_or_default())?;
        Ok(messager)
    });
    let mut messager = match parti {
        Ok(messager) => messager,
        Err(erreur) => {
            tracing::warn!("arrêt doux de {pid} impossible : {erreur}");
            return false;
        }
    };
    match tokio::time::timeout(delai, messager.wait()).await {
        Ok(Ok(fin)) => fin.success(),
        Ok(Err(_)) | Err(_) => false,
    }
}

/// Quand un processus est né.
pub(super) enum Naissance {
    /// À cette heure du système (`FILETIME`) ; il vit.
    Le(i64),
    /// Il n'y a plus de processus de ce numéro.
    Fini,
    /// Il existe, et le système ne laisse rien en lire (un service).
    Cachee,
}

pub(super) fn naissance(pid: u32) -> Naissance {
    // SAFETY: ouvrir un processus par son numéro, pour lire seulement ; fermé par `Poignee`.
    let ouvert = Poignee::de(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid) });
    let Some(processus) = ouvert else {
        let refuse = io::Error::last_os_error().raw_os_error() == Some(ERROR_ACCESS_DENIED as i32);
        return if refuse { Naissance::Cachee } else { Naissance::Fini };
    };
    // SAFETY: une poignée valide, ouverte avec SYNCHRONIZE ; attente nulle. Fini, un processus garde son numéro tant que
    // quelqu'un en tient une poignée.
    if unsafe { WaitForSingleObject(processus.0, 0) } != WAIT_TIMEOUT {
        return Naissance::Fini;
    }
    let vide = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };
    let (mut nee, mut finie, mut noyau, mut sienne) = (vide, vide, vide, vide);
    // SAFETY: une poignée valide, ouverte pour lire ; quatre structures à nous, que le système écrit.
    let fait = unsafe {
        GetProcessTimes(
            processus.0,
            &raw mut nee,
            &raw mut finie,
            &raw mut noyau,
            &raw mut sienne,
        )
    };
    if fait == 0 {
        return Naissance::Cachee;
    }
    Naissance::Le((i64::from(nee.dwHighDateTime) << 32) | i64::from(nee.dwLowDateTime))
}

/// Ce programme entre dans un Job de plus, dans celui où il est né : sa poignée lâchée, la borne reste tant qu'il tourne.
pub(super) fn borner_ma_memoire(octets: u64) -> io::Result<()> {
    // SAFETY: une structure de nombres, valide toute à zéro.
    let mut limites: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { mem::zeroed() };
    limites.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_PROCESS_MEMORY | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
    limites.ProcessMemoryLimit = usize::try_from(octets).map_err(io::Error::other)?;
    // SAFETY: la poignée de ce processus lui-même, toujours valide, jamais à fermer.
    Travail::avec(&limites)?.prendre(unsafe { GetCurrentProcess() })
}

/// Arrête le processus `pid` si `voulu` accepte le chemin de son programme ; attendu dix secondes. La poignée tenue, son
/// numéro ne peut pas passer à un autre entre la question et l'arrêt.
pub(super) fn arreter_si(pid: u32, voulu: impl FnOnce(&Path) -> bool) -> bool {
    let droits = PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE | PROCESS_TERMINATE;
    // SAFETY: ouvrir un processus par son numéro ; la poignée est fermée par `Poignee`.
    let Some(processus) = Poignee::de(unsafe { OpenProcess(droits, 0, pid) }) else {
        return false;
    };
    // Le plus long chemin que Windows donne.
    let mut chemin = vec![0u16; 32_768];
    let mut longueur = chemin.len() as u32;
    // SAFETY: une poignée valide, ouverte pour lire ; le tampon est donné avec sa taille, que le système ne dépasse pas.
    if unsafe { QueryFullProcessImageNameW(processus.0, 0, chemin.as_mut_ptr(), &raw mut longueur) } == 0 {
        return false;
    }
    chemin.truncate(longueur as usize);
    if !voulu(Path::new(&OsString::from_wide(&chemin))) {
        return false;
    }
    // SAFETY: la même poignée, ouverte avec le droit d'arrêter et d'attendre.
    unsafe { TerminateProcess(processus.0, 1) != 0 && WaitForSingleObject(processus.0, 10_000) == WAIT_OBJECT_0 }
}

pub(super) fn vivant(pid: u32) -> bool {
    // SAFETY: ouvrir un processus par son numéro, pour lire seulement ; fermé par `Poignee`.
    let Some(processus) =
        Poignee::de(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid) })
    else {
        // Refusé : il existe, sous un autre compte. Sinon, introuvable.
        return io::Error::last_os_error().raw_os_error() == Some(ERROR_ACCESS_DENIED as i32);
    };
    // SAFETY: une poignée valide, ouverte avec SYNCHRONIZE ; attente nulle.
    unsafe { WaitForSingleObject(processus.0, 0) == WAIT_TIMEOUT }
}
