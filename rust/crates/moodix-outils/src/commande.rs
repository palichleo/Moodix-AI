//! Lancer une commande (Agentix, `tools/shell.rs`) : sa sortie et ses erreurs mêlées dans l'ordre où le programme
//! les écrit, son code de sortie, un délai au bout duquel elle est arrêtée. Elle tourne liée à Moodix
//! (`moodix_machine::processus`) : arrêtée (délai, arrêt de l'utilisateur) ou finie, ce qu'elle a lancé s'arrête
//! avec elle, et rien ne lui survit si Moodix s'arrête. Une commande demande toujours l'accord, dans le Workspace
//! comme ailleurs.

mod direct;
mod interprete;
mod lecture;
mod sortie;
mod suppression;

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::future::BoxFuture;
use moodix_machine::console;
use moodix_machine::processus;
use serde::Deserialize;
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::sync::Mutex;

use crate::accord::{Contexte, Demande, Genre};
use crate::outil::{Echec, FinDeCommande, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::taille::Limites;
use crate::workspace::{Lieu, Workspace};

use direct::Direct;
pub use interprete::Interprete;
pub use lecture::ne_fait_que_lire;
pub use suppression::peut_effacer;

pub const DELAI_MS: u64 = 120_000;
pub const DELAI_MAX_MS: u64 = 600_000;
/// Ce qui est gardé de ce qu'une commande écrit ; le reste est compté.
const MAX_GARDE: usize = 8 * 1024 * 1024;
/// Après la fin d'une commande, le temps laissé à la lecture de ses dernières lignes.
const DERNIERES_LIGNES: Duration = Duration::from_secs(2);

pub struct Lancer {
    spec: Spec,
    workspace: Arc<Workspace>,
    interprete: Interprete,
    limites: Limites,
}

#[derive(Deserialize)]
struct Saisie {
    command: String,
    workdir: Option<String>,
    timeout: Option<u64>,
}

/// Comment la commande s'est arrêtée.
enum Fin {
    Finie(Option<i32>),
    Delai,
    Arret,
}

/// Ce qu'une commande écrit : gardé jusqu'à `MAX_GARDE`, le reste compté.
type Ecrit = Arc<Mutex<(Vec<u8>, usize)>>;

async fn lire_flux(flux: Option<impl AsyncRead + Unpin>, ecrit: Ecrit) {
    let Some(mut flux) = flux else {
        return;
    };
    let mut morceau = [0u8; 8192];
    // Un caractère coupé entre deux lectures attend sa suite : l'autre flux écrirait au milieu.
    let mut lus = Vec::new();
    loop {
        let n = flux.read(&mut morceau).await.unwrap_or(0);
        lus.extend_from_slice(&morceau[..n]);
        let pris = if n == 0 { lus.len() } else { sortie::entiers(&lus) };
        let mut garde = ecrit.lock().await;
        if garde.0.len() + pris > MAX_GARDE {
            garde.1 += pris;
        } else {
            garde.0.extend_from_slice(&lus[..pris]);
        }
        drop(garde);
        lus.drain(..pris);
        if n == 0 {
            break;
        }
    }
}

impl Lancer {
    pub(crate) fn new(workspace: Arc<Workspace>, interprete: Interprete, limites: Limites) -> Self {
        let systeme = if cfg!(windows) {
            "Windows"
        } else if cfg!(target_os = "macos") {
            "macOS"
        } else {
            "Linux"
        };
        Self {
            spec: spec(
                "shell",
                format!(
                    "Execute a shell command and return its combined output and exit code. Commands run on {systeme} using {}, in the working directory unless workdir is given. No console window is shown, and every process a command starts is ended when the command ends: nothing keeps running in the background. Quote file paths containing spaces. Prefer the dedicated tools for reading, searching and editing files; use the shell to run programs, tests and builds. When output is large, a truncated preview is returned and the full output is saved to a file.",
                    interprete.nom
                ),
                &[
                    ("command", "string", "Shell command to execute", true),
                    (
                        "workdir",
                        "string",
                        "Directory to run the command in. Defaults to the working directory.",
                        false,
                    ),
                    (
                        "timeout",
                        "integer",
                        "Timeout in milliseconds (default 120000, max 600000). The command is stopped when it expires.",
                        false,
                    ),
                ],
            ),
            workspace,
            interprete,
            limites,
        }
    }

    /// Ce que la demande montre, et ce que « Toujours autoriser » retient : la commande exacte, avec le dossier où elle se
    /// lance quand ce n'est pas celui du projet. « npm test » ici n'est pas « npm test » dans un autre dossier.
    fn dite(&self, commande: &str, dossier: &Path) -> String {
        if dossier == self.workspace.depart() {
            return commande.to_owned();
        }
        let dossier = self.workspace.afficher(dossier);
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
        let dossier = match &saisie.workdir {
            Some(chemin) => self.workspace.resoudre(chemin)?.absolu,
            None => self.workspace.depart().to_owned(),
        };
        let lieu = self.workspace.lieu(&dossier);
        // Un serveur du réseau n'est pas joint avant l'accord : le lancement dira si son dossier n'existe pas.
        let proche = lieu != Lieu::Reseau;
        if proche && !dossier.is_dir() {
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
        let powershell = self.interprete.est_powershell();
        contexte
            .obtenir(Demande {
                outil: self.spec.nom.clone(),
                genre: Genre::Commande,
                detail: self.dite(&saisie.command, &dossier),
                lieu,
                chemin: dossier.clone(),
                lecture_seule: proche
                    && self.interprete.se_lit()
                    && ne_fait_que_lire(&saisie.command, powershell, &dossier),
                supprime: peut_effacer(&saisie.command, powershell),
                ecrit: None,
            })
            .await?;
        let mut commande = self
            .interprete
            .commande(&saisie.command, &dossier)
            // Ni elle ni ce qu'elle lance ne parle au serveur de Moodix.
            .de_l_agent();
        // Les réglages de Moodix ne regardent pas une commande que le modèle a écrite.
        for (nom, _) in std::env::vars_os() {
            if nom.to_string_lossy().starts_with("MOODIX_") {
                commande = commande.sans_variable(nom);
            }
        }
        let debut = Instant::now();
        let mut enfant = processus::lancer(commande)
            .await
            .map_err(|erreur| Echec(format!("Unable to start {}: {erreur}", self.interprete.nom)))?;
        // Les deux flux dans un même tampon, dans l'ordre où le programme les a écrits.
        let ecrit: Ecrit = Arc::new(Mutex::new((Vec::new(), 0)));
        let lecteurs = [
            tokio::spawn(lire_flux(enfant.sortie(), ecrit.clone())),
            tokio::spawn(lire_flux(enfant.erreurs(), ecrit.clone())),
        ];
        let page = console::page();
        let mut en_direct = Direct::new(page);
        let fin = {
            let attente = enfant.attendre();
            let limite = tokio::time::sleep(Duration::from_millis(delai));
            tokio::pin!(attente, limite);
            loop {
                tokio::select! {
                    biased;
                    () = contexte.annulation.annulee() => break Fin::Arret,
                    fin = &mut attente => break Fin::Finie(fin.ok().and_then(|fin| fin.code())),
                    () = &mut limite => break Fin::Delai,
                    () = tokio::time::sleep(direct::PAS), if contexte.ecoute.is_some() => {
                        if let Some(ecoute) = contexte.ecoute {
                            en_direct.dire(&ecrit.lock().await.0, false, ecoute);
                        }
                    }
                }
            }
        };
        let code = match fin {
            Fin::Finie(code) => code,
            // Elle et tout ce qu'elle a lancé.
            Fin::Delai | Fin::Arret => enfant.tuer().await.ok().and_then(|fin| fin.code()),
        };
        for lecteur in lecteurs {
            let _ = tokio::time::timeout(DERNIERES_LIGNES, lecteur).await;
        }
        if matches!(fin, Fin::Arret) {
            return Err(Echec::new("Command stopped by the user."));
        }
        let (octets, perdus) = std::mem::take(&mut *ecrit.lock().await);
        if let Some(ecoute) = contexte.ecoute {
            en_direct.dire(&octets, true, ecoute);
        }
        let mut sortie = sortie::texte(&octets, page).replace("\r\n", "\n").trim_end().to_owned();
        if perdus > 0 {
            sortie.push_str(&format!("\n[{perdus} more bytes of output were not captured]"));
        }
        let ecart = if sortie.is_empty() { "" } else { "\n\n" };
        let secondes = debut.elapsed().as_secs_f64();
        let resultat = match fin {
            Fin::Delai => format!(
                "{sortie}{ecart}[Command timed out after {} s and was stopped. It may have done part of its work. Do not run it again blindly: first check the current state (read the files it writes, list the folder), then do only what is still missing. Pass a larger timeout (max {DELAI_MAX_MS} ms) if it needs more time.]",
                delai.div_ceil(1000)
            ),
            Fin::Finie(Some(0)) if sortie.is_empty() => format!("(no output, exit code 0, {secondes:.1} s)"),
            Fin::Finie(Some(0)) => sortie,
            Fin::Finie(_) | Fin::Arret => {
                let code = code.map_or("unknown".into(), |code| code.to_string());
                format!("{sortie}{ecart}[exit code {code}, {secondes:.1} s]")
            }
        };
        Ok(Rendu::Commande {
            texte: self.limites.borner(&resultat),
            fin: match fin {
                Fin::Delai => FinDeCommande::Delai,
                Fin::Finie(_) | Fin::Arret => FinDeCommande::Code(code),
            },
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
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.lancer(lire_arguments(arguments)?, contexte).await })
    }
}

#[cfg(test)]
mod essais {
    use tokio::io::AsyncWriteExt as _;

    use super::*;

    #[tokio::test]
    async fn un_caractere_coupe_entre_deux_lectures_reste_entier_quand_l_autre_flux_ecrit() {
        let ecrit: Ecrit = Arc::default();
        let (mut sortie, lue) = tokio::io::duplex(64);
        let lecteur = tokio::spawn(lire_flux(Some(lue), ecrit.clone()));
        sortie.write_all(b"caf\xc3").await.unwrap();
        while ecrit.lock().await.0.is_empty() {
            tokio::task::yield_now().await;
        }
        lire_flux(Some(&b" erreur "[..]), ecrit.clone()).await;
        sortie.write_all(b"\xa9 fin\xc3").await.unwrap();
        drop(sortie);
        lecteur.await.unwrap();
        assert_eq!(ecrit.lock().await.0, b"caf erreur \xc3\xa9 fin\xc3");
    }
}
