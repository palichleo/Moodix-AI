//! Lancer une commande (Agentix, `tools/shell.rs`) : sa sortie et ses erreurs mêlées dans l'ordre où le programme
//! les écrit, son code de sortie, un délai au bout duquel elle est arrêtée. Elle tourne liée à Axolithe
//! (`axolithe_machine::processus`) : arrêtée (délai, arrêt de l'utilisateur) ou finie, ce qu'elle a lancé s'arrête
//! avec elle, et rien ne lui survit si Axolithe s'arrête. Une commande demande toujours l'accord, dans le Workspace
//! comme ailleurs.
//!
//! Avec un accès aux programmes (`programmes`), elle peut continuer : lancée pour durer
//! (`background`), ou d'elle-même au bout de son délai.

mod attendre;
mod direct;
pub(crate) mod flux;
mod interprete;
mod lecture;
pub(crate) mod sortie;
mod suppression;

use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use axolithe_machine::console;
use axolithe_machine::processus;
use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::Value;

use axolithe_core::ancien_nom::commence_par;

use crate::accord::{Contexte, Demande, Genre};
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::programmes::{Acces, Partie};
use crate::taille::Limites;
use crate::workspace::{Chemin, Workspace};

use attendre::{Finie, regarder};
use flux::Ecrit;
pub use interprete::Interprete;
pub use lecture::ne_fait_que_lire;
pub use suppression::peut_effacer;

pub const NOM: &str = "shell";
pub const DELAI_MS: u64 = 120_000;
pub const DELAI_MAX_MS: u64 = 600_000;

pub struct Lancer {
    spec: Spec,
    workspace: Arc<Workspace>,
    interprete: Interprete,
    limites: Limites,
    /// Où une commande continue ; rien : elle s'arrête au bout de son délai.
    programmes: Option<Acces>,
}

#[derive(Deserialize)]
struct Saisie {
    command: String,
    workdir: Option<String>,
    timeout: Option<u64>,
    #[serde(default)]
    background: bool,
}

/// Ce que le modèle sait de l'outil. `continue_` : une commande peut continuer après sa réponse.
fn description(interprete: &Interprete, continue_: bool) -> Spec {
    let systeme = if cfg!(windows) {
        "Windows"
    } else if cfg!(target_os = "macos") {
        "macOS"
    } else {
        "Linux"
    };
    let duree = if continue_ {
        "No console window is shown. A command still running when its timeout expires is not stopped: it goes on in the background as a numbered program, and you are told when it ends. For something meant to last, such as a development server, a watcher or a long conversion, set background to true: you get its number, its first output and the file that receives the rest, without waiting for its end. Never use & or start for that: when a command ends, everything it started ends with it. All programs end when Axolithe is closed."
    } else {
        "No console window is shown, and every process a command starts is ended when the command ends: nothing keeps running in the background."
    };
    let delai = if continue_ {
        "Timeout in milliseconds (default 120000, max 600000). The command goes on in the background when it expires."
    } else {
        "Timeout in milliseconds (default 120000, max 600000). The command is stopped when it expires."
    };
    let mut parametres = vec![
        ("command", "string", "Shell command to execute", true),
        (
            "workdir",
            "string",
            "Directory to run the command in. Defaults to the working directory.",
            false,
        ),
        ("timeout", "integer", delai, false),
    ];
    if continue_ {
        parametres.push((
            "background",
            "boolean",
            "Leave the command running in the background and return after a few seconds. No timeout applies.",
            false,
        ));
    }
    spec(
        NOM,
        format!(
            "Execute a shell command and return its combined output and exit code. Commands run on {systeme} using {}, in the working directory unless workdir is given. {duree} Quote file paths containing spaces. Prefer the dedicated tools for reading, searching and editing files; use the shell to run programs, tests and builds. When output is large, a truncated preview is returned and the full output is saved to a file.",
            interprete.nom
        ),
        &parametres,
    )
}

impl Lancer {
    pub(crate) fn new(workspace: Arc<Workspace>, interprete: Interprete, limites: Limites) -> Self {
        Self {
            spec: description(&interprete, false),
            workspace,
            interprete,
            limites,
            programmes: None,
        }
    }

    /// Ce que la demande montre, et ce que « Toujours autoriser » retient : la commande exacte, avec le dossier où elle se
    /// lance quand ce n'est pas celui du projet. « npm test » ici n'est pas « npm test » dans un autre dossier.
    fn dite(&self, commande: &str, chemin: &Chemin) -> String {
        if chemin.reel == self.workspace.depart() {
            return commande.to_owned();
        }
        let dossier = self.workspace.dit(&self.workspace.afficher(&chemin.absolu), chemin);
        if self.interprete.est_powershell() {
            format!("cd '{}'; {commande}", dossier.replace('\'', "''"))
        } else {
            format!("cd '{}' && {commande}", dossier.replace('\'', r"'\''"))
        }
    }

    async fn lancer(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        if saisie.command.trim().is_empty() {
            return Err(Echec::new("command must not be empty"));
        }
        let chemin = match &saisie.workdir {
            Some(chemin) => self.workspace.resoudre(chemin)?,
            None => self.workspace.a_lire(self.workspace.depart().to_owned()),
        };
        let dossier = &chemin.absolu;
        // Un serveur du réseau n'est pas joint avant l'accord : le lancement dira si son dossier n'existe pas.
        if chemin.proche && !dossier.is_dir() {
            return Err(Echec(format!(
                "workdir is not a directory: {}",
                saisie.workdir.unwrap_or_default()
            )));
        }
        let delai = match saisie.timeout {
            Some(0) => return Err(Echec::new("timeout must be a positive number of milliseconds")),
            Some(ms) => ms.min(DELAI_MAX_MS),
            None => DELAI_MS,
        };
        // Sans place, rien n'est demandé.
        let pour_durer = match &self.programmes {
            Some(acces) if saisie.background => Some((acces, acces.place()?)),
            Some(_) | None => None,
        };
        let powershell = self.interprete.est_powershell();
        let mut lecture_seule = false;
        let demande = |chemin: &Chemin| {
            lecture_seule =
                chemin.proche && self.interprete.se_lit() && ne_fait_que_lire(&saisie.command, powershell, dossier);
            Demande {
                outil: self.spec.nom.clone(),
                genre: Genre::Commande,
                detail: self.dite(&saisie.command, chemin),
                lieu: chemin.lieu,
                chemin: dossier.clone(),
                lecture_seule,
                supprime: peut_effacer(&saisie.command, powershell),
                continue_: pour_durer.is_some(),
                ecrit: None,
                deplacements: None,
            }
        };
        drop(contexte.obtenir_a(&self.workspace, &chemin, demande).await?);
        // Ce qu'elle fait de ce que la réponse avait déjà changé se regarde avant et après elle, hors du fil des demandes.
        let temoin = contexte.temoin.clone().filter(|_| !lecture_seule);
        let finie: Finie = match temoin {
            Some(temoin) => tokio::task::spawn_blocking(move || temoin.commande()).await.ok(),
            None => None,
        };
        let partie = self.partir(&saisie.command, dossier).await?;
        match pour_durer {
            Some((acces, place)) => {
                let suivie = acces.suivre(place, &saisie.command, dossier, partie, false).await;
                let programme = match suivie {
                    Ok(programme) => programme,
                    Err(echec) => {
                        let (raison, mut partie) = *echec;
                        let _ = partie.enfant.tuer().await;
                        return Err(raison);
                    }
                };
                let rendu = self.laisser_tourner(acces, &programme, contexte).await;
                // Il tourne peut-être encore : ce qu'il changera plus tard n'est plus regardé.
                regarder(finie).await;
                rendu
            }
            None => {
                self.attendre(&saisie.command, dossier, partie, delai, finie, contexte)
                    .await
            }
        }
    }

    /// La commande lancée, ce qu'elle écrit déjà pris.
    async fn partir(&self, ligne: &str, dossier: &Path) -> Result<Partie, Echec> {
        let mut commande = self
            .interprete
            .commande(ligne, dossier)
            // Ni elle ni ce qu'elle lance ne parle au serveur d'Axolithe.
            .de_l_agent();
        // Les réglages d'Axolithe ne regardent pas une commande que le modèle a écrite.
        for (nom, _) in std::env::vars_os() {
            if commence_par(&nom.to_string_lossy(), "AXOLITHE_") {
                commande = commande.sans_variable(nom);
            }
        }
        let debut = Instant::now();
        let mut enfant = processus::lancer(commande)
            .await
            .map_err(|erreur| Echec(format!("Unable to start {}: {erreur}", self.interprete.nom)))?;
        // Les deux flux dans un même tampon, dans l'ordre où le programme les a écrits.
        let ecrit = Ecrit::default();
        let lecteurs = [
            tokio::spawn(flux::lire(enfant.sortie(), ecrit.clone())),
            tokio::spawn(flux::lire(enfant.erreurs(), ecrit.clone())),
        ];
        Ok(Partie {
            enfant,
            ecrit,
            lecteurs,
            debut,
            page: console::page(),
        })
    }
}

impl Outil for Lancer {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "command")
    }
    fn qui_dure(&self, acces: &Acces) -> Option<Box<dyn Outil>> {
        Some(Box::new(Self {
            spec: description(&self.interprete, true),
            workspace: self.workspace.clone(),
            interprete: self.interprete.clone(),
            limites: self.limites.clone(),
            programmes: Some(acces.clone()),
        }))
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.lancer(lire_arguments(arguments)?, contexte).await })
    }
}
