//! Les programmes qu'Axolithe lance (llama-server, le moteur Python, FFmpeg…), liés à lui : s'il meurt, même
//! d'un plantage, le système les arrête avec tout ce qu'ils ont lancé, et la carte graphique est rendue.
//!
//! - Windows : chaque programme entre dans un Job Object à lui, « tuer à la fermeture ». Il est créé suspendu et
//!   n'est relâché qu'une fois dans le Job : il ne peut rien lancer avant d'y être. Le serveur mort, le système
//!   ferme la poignée du Job et tue l'arbre entier. Aucune fenêtre de console ne s'ouvre.
//! - Linux et Mac : le programme est lancé par `axolithe garde <pid> -- programme …` (`garde`), un petit processus
//!   d'Axolithe, chef d'un groupe neuf, qui surveille le serveur et tue le groupe entier s'il disparaît (rien ne
//!   dépend du fil qui a lancé, à l'inverse de `PR_SET_PDEATHSIG`). Essayé sous Linux ; sous Mac, seule la
//!   surveillance du serveur diffère (`kqueue`), jamais essayée.
//!
//! Partout, quand le programme (ou son gardien) finit, ce qu'il a lancé et qui tourne encore est tué : le serveur
//! le voit dans `attendre`, `est_fini`, ou en le lâchant.
//!
//! Une commande que le modèle a écrite (`Commande::de_l_agent`) est en plus reconnue au bout d'une connexion locale
//! (`agent`) : le serveur ne lui répond pas.
//!
//! Le seul code `unsafe` d'Axolithe vit ici et dans les fichiers de ce dossier : des appels du système, chacun
//! commenté.

pub mod agent;
mod detache;
mod force;
#[cfg(unix)]
pub mod garde;
mod lignes;
#[cfg(windows)]
pub mod messager;
mod relais;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

use std::ffi::{OsStr, OsString};
use std::io;
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
#[cfg(windows)]
use std::sync::Arc;
use std::sync::OnceLock;
use std::time::Duration;

use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout};

pub use detache::{attacher_la_console, lancer_detache};
pub use force::arreter_de_force;
pub use lignes::{LIGNE_MAX, Lignes};
pub use relais::relayer;

/// Ce qu'il faut pour lancer un programme.
#[derive(Debug, Clone)]
pub struct Commande {
    programme: OsString,
    arguments: Vec<OsString>,
    dossier: Option<PathBuf>,
    variables: Vec<(OsString, Option<OsString>)>,
    entree: bool,
    sorties: bool,
    priorite_basse: bool,
    agent: bool,
}

impl Commande {
    /// Le programme, sans arguments ; ses sorties lues, rien sur son entrée.
    pub fn new(programme: impl AsRef<OsStr>) -> Self {
        Commande {
            programme: programme.as_ref().to_owned(),
            arguments: Vec::new(),
            dossier: None,
            variables: Vec::new(),
            entree: false,
            sorties: true,
            priorite_basse: false,
            agent: false,
        }
    }

    /// Un argument, passé tel quel (espaces et accents compris, sans passer par un shell).
    pub fn argument(mut self, argument: impl AsRef<OsStr>) -> Self {
        self.arguments.push(argument.as_ref().to_owned());
        self
    }

    pub fn arguments<I, A>(mut self, arguments: I) -> Self
    where
        I: IntoIterator<Item = A>,
        A: AsRef<OsStr>,
    {
        self.arguments
            .extend(arguments.into_iter().map(|argument| argument.as_ref().to_owned()));
        self
    }

    /// Le dossier où il tourne.
    pub fn dossier(mut self, dossier: impl Into<PathBuf>) -> Self {
        self.dossier = Some(dossier.into());
        self
    }

    /// Une variable d'environnement donnée en plus de celles du serveur.
    pub fn variable(mut self, nom: impl AsRef<OsStr>, valeur: impl AsRef<OsStr>) -> Self {
        self.variables
            .push((nom.as_ref().to_owned(), Some(valeur.as_ref().to_owned())));
        self
    }

    /// Une variable du serveur que le programme ne reçoit pas.
    pub fn sans_variable(mut self, nom: impl AsRef<OsStr>) -> Self {
        self.variables.push((nom.as_ref().to_owned(), None));
        self
    }

    /// Son entrée est un tuyau qu'Axolithe écrit (le protocole du moteur Python).
    pub fn avec_entree(mut self) -> Self {
        self.entree = true;
        self
    }

    /// Il tourne à la plus basse priorité du processeur, ce qu'il lance aussi : il prend le temps qu'aucun autre
    /// programme ne veut (l'écriture des fichiers d'une bobine pendant que l'utilisateur travaille). Windows :
    /// `IDLE_PRIORITY_CLASS`, héritée par ses enfants ; Linux et Mac : lancé par `nice -n 19`.
    pub fn priorite_basse(mut self) -> Self {
        self.priorite_basse = true;
        self
    }

    /// Une commande que le modèle a écrite : elle, et tout ce qu'elle lance, se reconnaît au bout d'une connexion
    /// (`agent::au_bout_de`).
    pub fn de_l_agent(mut self) -> Self {
        self.agent = true;
        self
    }

    /// La commande pour tokio, telle que ce système la lance (sans ce qui le lie à Axolithe).
    fn pour_tokio(&self, programme: &OsStr, avant: &[OsString]) -> tokio::process::Command {
        let mut commande = tokio::process::Command::new(programme);
        commande.args(avant).args(&self.arguments);
        if let Some(dossier) = &self.dossier {
            commande.current_dir(dossier);
        }
        for (nom, valeur) in &self.variables {
            match valeur {
                Some(valeur) => commande.env(nom, valeur),
                None => commande.env_remove(nom),
            };
        }
        commande.stdin(if self.entree { Stdio::piped() } else { Stdio::null() });
        let sortie = || if self.sorties { Stdio::piped() } else { Stdio::null() };
        commande.stdout(sortie()).stderr(sortie());
        // Lâché par erreur, l'enfant est tué ; `Enfant` le fait de toute façon pour l'arbre entier.
        commande.kill_on_drop(true);
        commande
    }
}

/// Le programme d'Axolithe, et ce qui le fait garder les programmes sous Linux et Mac (`["garde"]`), ou leur demander de
/// s'arrêter sous Windows (`["prier"]`).
static GARDIEN: OnceLock<(PathBuf, Vec<OsString>)> = OnceLock::new();

/// Dit quel programme garde les enfants sous Linux et Mac : `programme avant… <pid> -- …` ; sous Windows, lequel leur
/// demande de s'arrêter : `programme avant… <pid>`. Le programme `axolithe` se donne lui-même au lancement. Sans lui : sous
/// Linux et Mac, un enfant survit à un plantage du serveur (l'arrêt ordinaire le tue toujours) ; sous Windows, un arrêt doux
/// (`Enfant::arreter_doucement`) est net.
pub fn definir_gardien(programme: PathBuf, avant: Vec<OsString>) {
    // Déjà donné : le premier reste.
    let _ = GARDIEN.set((programme, avant));
}

/// Un programme lancé, lié à Axolithe. Lâché, il est tué avec tout ce qu'il a lancé.
#[derive(Debug)]
pub struct Enfant {
    enfant: Child,
    pid: u32,
    #[cfg(windows)]
    travail: Arc<windows::Travail>,
    fin: Option<ExitStatus>,
    /// Une commande de l'agent, suivie tant qu'elle peut tourner.
    #[cfg_attr(
        windows,
        expect(
            dead_code,
            reason = "tenu, jamais lu : la commande est suivie jusqu'à ce qu'il parte"
        )
    )]
    agent: Option<agent::Suivie>,
}

/// Lance `commande`, liée à Axolithe (voir l'en-tête du module).
pub async fn lancer(commande: Commande) -> io::Result<Enfant> {
    #[cfg(windows)]
    let enfant = windows::lancer(&commande);
    #[cfg(unix)]
    let enfant = unix::lancer_garde(&unix::avec_priorite(commande.clone()), GARDIEN.get());
    match &enfant {
        Ok(enfant) => tracing::debug!("lancé : {:?} ({})", commande.programme, enfant.pid),
        Err(erreur) => tracing::debug!("pas lancé : {:?} ({erreur})", commande.programme),
    }
    enfant
}

impl Enfant {
    /// Son numéro de processus (sous Linux et Mac, celui de son gardien, qui porte son groupe).
    pub fn pid(&self) -> u32 {
        self.pid
    }

    /// Son entrée, si la commande la demandait : la lâcher la ferme (beaucoup de programmes s'arrêtent alors).
    pub fn entree(&mut self) -> Option<ChildStdin> {
        self.enfant.stdin.take()
    }

    pub fn sortie(&mut self) -> Option<ChildStdout> {
        self.enfant.stdout.take()
    }

    pub fn erreurs(&mut self) -> Option<ChildStderr> {
        self.enfant.stderr.take()
    }

    /// Attend qu'il s'arrête de lui-même.
    pub async fn attendre(&mut self) -> io::Result<ExitStatus> {
        if let Some(fin) = self.fin {
            return Ok(fin);
        }
        let fin = self.enfant.wait().await?;
        self.finir(fin);
        Ok(fin)
    }

    /// Sa fin s'il est arrêté, sans attendre.
    pub fn est_fini(&mut self) -> io::Result<Option<ExitStatus>> {
        if self.fin.is_none()
            && let Some(fin) = self.enfant.try_wait()?
        {
            self.finir(fin);
        }
        Ok(self.fin)
    }

    /// L'arrête proprement, puis de force après `delai` : son entrée est fermée, il reçoit `SIGTERM` sous Linux
    /// et Mac (Windows n'a pas de signal doux pour un programme sans fenêtre : le protocole du moteur, dit avant
    /// par l'appelant, en tient lieu). Ce qu'il a lancé est arrêté avec lui dans tous les cas.
    pub async fn arreter(&mut self, delai: Duration) -> io::Result<ExitStatus> {
        drop(self.enfant.stdin.take());
        if let Some(fin) = self.est_fini()? {
            return Ok(fin);
        }
        #[cfg(unix)]
        unix::signaler_groupe(self.pid, unix::Signal::Terme);
        if let Ok(fin) = tokio::time::timeout(delai, self.attendre()).await {
            return fin;
        }
        self.tuer_arbre();
        self.attendre().await
    }

    /// Lui demande de s'arrêter, à lui et à tout ce qu'il a lancé, puis de force après `delai` en tout. Windows : chacun a ce
    /// temps pour finir, même si le premier est déjà parti (un shell finit avant le programme qu'il attendait) ; rien n'a pu
    /// être demandé (un programme sans console, le messager bloqué) : de force aussitôt. Linux et Mac : `arreter`.
    pub async fn arreter_doucement(&mut self, delai: Duration) -> io::Result<ExitStatus> {
        #[cfg(unix)]
        {
            self.arreter(delai).await
        }
        #[cfg(windows)]
        {
            let debut = tokio::time::Instant::now();
            if self.est_fini()?.is_none() && windows::prevenir(&self.travail, self.pid, delai).await {
                self.attendre_arbre(delai.saturating_sub(debut.elapsed())).await;
            }
            self.tuer().await
        }
    }

    /// Attend que tout ce qu'il a lancé soit fini (au plus `delai`), lui compris : un programme tué rend la carte
    /// graphique une fois vraiment fini, ses enfants aussi. Vrai si plus rien ne tourne.
    pub async fn attendre_arbre(&mut self, delai: Duration) -> bool {
        let fin = tokio::time::Instant::now() + delai;
        loop {
            let reste = {
                #[cfg(windows)]
                {
                    self.travail.actifs().is_ok_and(|actifs| actifs > 0)
                }
                #[cfg(unix)]
                {
                    unix::groupe_vivant(self.pid)
                }
            };
            if !reste {
                return true;
            }
            if tokio::time::Instant::now() >= fin {
                return false;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    /// Le tue aussitôt, avec tout ce qu'il a lancé.
    pub async fn tuer(&mut self) -> io::Result<ExitStatus> {
        self.tuer_arbre();
        self.attendre().await
    }

    /// Le programme est fini : ce qu'il a lancé ne lui survit pas.
    fn finir(&mut self, fin: ExitStatus) {
        self.fin = Some(fin);
        self.tuer_arbre();
    }

    fn tuer_arbre(&mut self) {
        #[cfg(windows)]
        {
            if let Err(erreur) = self.travail.terminer() {
                tracing::warn!("arbre du processus {} pas arrêté : {erreur}", self.pid);
                // Au moins lui.
                let _ = self.enfant.start_kill();
            }
        }
        #[cfg(unix)]
        {
            // Ce qu'une commande de l'agent a détaché n'est plus de son groupe : son gardien l'a adopté.
            if self.agent.is_some() {
                agent::tuer_les_descendants(self.pid);
            }
            unix::signaler_groupe(self.pid, unix::Signal::Tuer);
        }
    }
}

impl Drop for Enfant {
    fn drop(&mut self) {
        // Même fini, ce qu'il a lancé peut tourner encore. Sous Windows, la poignée du Job fermée le ferait aussi.
        self.tuer_arbre();
    }
}

/// Borne la mémoire de ce programme-ci, en octets, jusqu'à sa fin : en demander plus échoue, et l'arrête. Pour un programme
/// d'Axolithe qui ouvre un fichier venu d'ailleurs. Windows : la mémoire engagée ; Linux : l'espace d'adresses ; Mac : le
/// système accepte la borne sans toujours la tenir (jamais essayé).
pub fn borner_ma_memoire(octets: u64) -> io::Result<()> {
    #[cfg(windows)]
    {
        windows::borner_ma_memoire(octets)
    }
    #[cfg(unix)]
    {
        unix::borner_ma_memoire(octets)
    }
}

/// Ce que le processus `pid` a lu depuis son départ, en octets ; rien quand il ne tourne plus.
pub fn lus(pid: u32) -> Option<u64> {
    let pid = sysinfo::Pid::from_u32(pid);
    let mut systeme = sysinfo::System::new();
    systeme.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[pid]),
        true,
        sysinfo::ProcessRefreshKind::nothing().with_disk_usage(),
    );
    systeme
        .process(pid)
        .map(|programme| programme.disk_usage().total_read_bytes)
}

/// La mémoire vive que prend le processus `pid`, en octets ; rien quand il ne tourne plus.
pub fn memoire(pid: u32) -> Option<u64> {
    let pid = sysinfo::Pid::from_u32(pid);
    let mut systeme = sysinfo::System::new();
    systeme.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[pid]),
        true,
        sysinfo::ProcessRefreshKind::nothing().with_memory(),
    );
    systeme.process(pid).map(sysinfo::Process::memory)
}

/// Le processus `pid` tourne-t-il encore ? (Un processus fini que personne n'a encore relevé ne tourne plus.)
pub fn vivant(pid: u32) -> bool {
    #[cfg(windows)]
    {
        windows::vivant(pid)
    }
    #[cfg(unix)]
    {
        unix::vivant(pid)
    }
}
