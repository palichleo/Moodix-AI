//! Les programmes que Moodix lance (llama-server, le moteur Python, FFmpeg…), liés à lui : s'il meurt, même
//! d'un plantage, le système les arrête avec tout ce qu'ils ont lancé, et la carte graphique est rendue.
//!
//! - Windows : chaque programme entre dans un Job Object à lui, « tuer à la fermeture ». Il est créé suspendu et
//!   n'est relâché qu'une fois dans le Job : il ne peut rien lancer avant d'y être. Le serveur mort, le système
//!   ferme la poignée du Job et tue l'arbre entier. Aucune fenêtre de console ne s'ouvre.
//! - Linux : le programme a son groupe de processus, et `PR_SET_PDEATHSIG` lui envoie `SIGKILL` à la mort du
//!   serveur. Ce signal suit la mort du FIL qui a lancé l'enfant, pas celle du processus : tout lancement passe
//!   donc par un fil à part qui vit autant que le programme. Limite : ce qu'il a lancé lui-même survit à un
//!   plantage du serveur (l'arrêt ordinaire, lui, tue le groupe entier).
//! - Mac (pas de `PDEATHSIG`) : le programme est lancé par `moodix garde <pid> -- programme …` (`garde`), un petit
//!   processus de Moodix qui surveille le serveur et tue le groupe s'il disparaît. Écrit, jamais essayé sur un Mac.
//!
//! Le seul code `unsafe` de Moodix vit ici et dans les fichiers de ce dossier : des appels du système, chacun
//! commenté.

#[cfg(unix)]
pub mod garde;
mod lignes;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

use std::ffi::{OsStr, OsString};
use std::io;
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::sync::OnceLock;
use std::time::Duration;

use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout};

pub use lignes::{LIGNE_MAX, Lignes};

/// Ce qu'il faut pour lancer un programme.
#[derive(Debug, Clone)]
pub struct Commande {
    programme: OsString,
    arguments: Vec<OsString>,
    dossier: Option<PathBuf>,
    variables: Vec<(OsString, Option<OsString>)>,
    entree: bool,
    sorties: bool,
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

    /// Son entrée est un tuyau que Moodix écrit (le protocole du moteur Python).
    pub fn avec_entree(mut self) -> Self {
        self.entree = true;
        self
    }

    /// Ses sorties ne sont pas lues (un programme qui écrirait sans fin dans un tuyau plein s'arrêterait).
    pub fn sans_sorties(mut self) -> Self {
        self.sorties = false;
        self
    }

    pub fn programme(&self) -> &OsStr {
        &self.programme
    }

    /// La commande pour tokio, telle que ce système la lance (sans ce qui le lie à Moodix).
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

/// Le gardien des programmes sous Mac : le programme de Moodix et ce qui le fait garder (`["garde"]`).
static GARDIEN: OnceLock<(PathBuf, Vec<OsString>)> = OnceLock::new();

/// Dit quel programme garde les enfants là où le système ne le fait pas (Mac) : `programme avant… <pid> -- …`.
/// Le programme `moodix` se donne lui-même au lancement ; sans gardien, un enfant lancé sous Mac survit à un
/// plantage du serveur (l'arrêt ordinaire le tue toujours).
pub fn definir_gardien(programme: PathBuf, avant: Vec<OsString>) {
    // Déjà donné : le premier reste.
    let _ = GARDIEN.set((programme, avant));
}

/// Un programme lancé, lié à Moodix. Lâché, il est tué avec tout ce qu'il a lancé.
#[derive(Debug)]
pub struct Enfant {
    enfant: Child,
    pid: u32,
    #[cfg(windows)]
    travail: windows::Travail,
    fin: Option<ExitStatus>,
}

/// Lance `commande`, liée à Moodix (voir l'en-tête du module).
pub async fn lancer(commande: Commande) -> io::Result<Enfant> {
    #[cfg(windows)]
    let enfant = windows::lancer(&commande);
    #[cfg(target_os = "linux")]
    let enfant = unix::lancer_linux(&commande).await;
    #[cfg(all(unix, not(target_os = "linux")))]
    let enfant = unix::lancer_garde(&commande, GARDIEN.get());
    match &enfant {
        Ok(enfant) => tracing::debug!("lancé : {:?} ({})", commande.programme, enfant.pid),
        Err(erreur) => tracing::debug!("pas lancé : {:?} ({erreur})", commande.programme),
    }
    enfant
}

impl Enfant {
    /// Son numéro de processus (sous Mac, celui de son gardien, qui porte son groupe).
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
        self.fin = Some(fin);
        Ok(fin)
    }

    /// Sa fin s'il est arrêté, sans attendre.
    pub fn est_fini(&mut self) -> io::Result<Option<ExitStatus>> {
        if self.fin.is_none() {
            self.fin = self.enfant.try_wait()?;
        }
        Ok(self.fin)
    }

    /// L'arrête proprement, puis de force après `delai` : son entrée est fermée, il reçoit `SIGTERM` sous Linux
    /// et Mac (Windows n'a pas de signal doux pour un programme sans fenêtre : le protocole du moteur, dit avant
    /// par l'appelant, en tient lieu). Ce qu'il a lancé est arrêté avec lui dans tous les cas.
    pub async fn arreter(&mut self, delai: Duration) -> io::Result<ExitStatus> {
        drop(self.enfant.stdin.take());
        if let Some(fin) = self.est_fini()? {
            self.tuer_arbre();
            return Ok(fin);
        }
        #[cfg(unix)]
        unix::signaler_groupe(self.pid, unix::Signal::Terme);
        if let Ok(fin) = tokio::time::timeout(delai, self.attendre()).await {
            self.tuer_arbre();
            return fin;
        }
        self.tuer_arbre();
        self.attendre().await
    }

    /// Le tue aussitôt, avec tout ce qu'il a lancé.
    pub async fn tuer(&mut self) -> io::Result<ExitStatus> {
        self.tuer_arbre();
        self.attendre().await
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
