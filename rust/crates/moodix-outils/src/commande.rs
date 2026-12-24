//! Lancer une commande (Agentix, `tools/shell.rs`) : sa sortie et ses erreurs mêlées dans l'ordre où le programme
//! les écrit, son code de sortie, un délai au bout duquel elle est arrêtée. Elle tourne liée à Moodix
//! (`moodix_machine::processus`) : arrêtée (délai, arrêt de l'utilisateur) ou finie, ce qu'elle a lancé s'arrête
//! avec elle, et rien ne lui survit si Moodix s'arrête. Une commande demande toujours l'accord, dans le Workspace
//! comme ailleurs.
//!
//! Avec un accès aux programmes (`programmes`), elle peut continuer : lancée pour durer
//! (`background`), ou d'elle-même au bout de son délai.

mod direct;
pub(crate) mod flux;
mod interprete;
mod lecture;
pub(crate) mod sortie;
mod suppression;

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::future::BoxFuture;
use moodix_machine::console;
use moodix_machine::processus;
use serde::Deserialize;
use serde_json::Value;

use crate::accord::{Contexte, Demande, Genre};
use crate::outil::{Echec, FinDeCommande, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::programmes::{Acces, Etat, Partie, Programme, Vu, textes};
use crate::taille::{Limites, borner_vers, coupure_avant};
use crate::workspace::{Lieu, Workspace};

use direct::Direct;
use flux::{Ecrit, Tampon};
pub use interprete::Interprete;
pub use lecture::ne_fait_que_lire;
pub use suppression::peut_effacer;

pub const NOM: &str = "shell";
pub const DELAI_MS: u64 = 120_000;
pub const DELAI_MAX_MS: u64 = 600_000;
/// Après la fin d'une commande, le temps laissé à la lecture de ses dernières lignes.
const DERNIERES_LIGNES: Duration = Duration::from_secs(2);

/// Les premières lignes d'un programme qui vient de partir, au plus.
const PREMIERES_LIGNES: usize = 4096;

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

/// Une commande qui annonce un site ouvert sur cet ordinateur, puis se tait aussi longtemps, ne finira pas d'elle-même : elle
/// continue comme au bout de son délai, sans le faire attendre.
const SITE_OUVERT: Duration = Duration::from_secs(10);

/// Pourquoi on n'attend plus la commande.
enum Fin {
    Finie(Option<i32>),
    Delai,
    /// Un site ouvert (`SITE_OUVERT`), et une place pour qu'il continue.
    Site,
    Arret,
}

/// Le silence d'une commande.
struct Silence {
    ecrits: usize,
    depuis: Instant,
    vu: bool,
}

impl Silence {
    fn new() -> Self {
        Silence {
            ecrits: 0,
            depuis: Instant::now(),
            vu: false,
        }
    }

    /// Vrai une fois par silence, quand il dure depuis `SITE_OUVERT` ; `ecrits` : tout ce qu'elle a écrit, en octets.
    fn dure(&mut self, ecrits: usize) -> bool {
        if ecrits != self.ecrits {
            (self.ecrits, self.depuis, self.vu) = (ecrits, Instant::now(), false);
        }
        let dure = !self.vu && self.depuis.elapsed() >= SITE_OUVERT;
        self.vu |= dure;
        dure
    }
}

/// Ce qui reste à regarder une fois la commande finie (`changements::Temoin::commande`).
type Finie = Option<Box<dyn FnOnce() + Send>>;

async fn regarder(finie: Finie) {
    if let Some(finie) = finie {
        let _ = tokio::task::spawn_blocking(finie).await;
    }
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
        "No console window is shown. A command still running when its timeout expires is not stopped: it goes on in the background as a numbered program, and you are told when it ends. For something meant to last, such as a development server, a watcher or a long conversion, set background to true: you get its number, its first output and the file that receives the rest, without waiting for its end. Never use & or start for that: when a command ends, everything it started ends with it. All programs end when Moodix is closed."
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
        // Sans place, rien n'est demandé.
        let pour_durer = match &self.programmes {
            Some(acces) if saisie.background => Some((acces, acces.place()?)),
            Some(_) | None => None,
        };
        let powershell = self.interprete.est_powershell();
        let lecture_seule =
            proche && self.interprete.se_lit() && ne_fait_que_lire(&saisie.command, powershell, &dossier);
        contexte
            .obtenir(Demande {
                outil: self.spec.nom.clone(),
                genre: Genre::Commande,
                detail: self.dite(&saisie.command, &dossier),
                lieu,
                chemin: dossier.clone(),
                lecture_seule,
                supprime: peut_effacer(&saisie.command, powershell),
                continue_: pour_durer.is_some(),
                ecrit: None,
                deplacements: None,
            })
            .await?;
        // Ce qu'elle fait de ce que la réponse avait déjà changé se regarde avant et après elle, hors du fil des demandes.
        let temoin = contexte.temoin.clone().filter(|_| !lecture_seule);
        let finie: Finie = match temoin {
            Some(temoin) => tokio::task::spawn_blocking(move || temoin.commande()).await.ok(),
            None => None,
        };
        let partie = self.partir(&saisie.command, &dossier).await?;
        match pour_durer {
            Some((acces, place)) => {
                let suivie = acces.suivre(place, &saisie.command, &dossier, partie, false).await;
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
                self.attendre(&saisie.command, &dossier, partie, delai, finie, contexte)
                    .await
            }
        }
    }

    /// La commande lancée, ce qu'elle écrit déjà pris.
    async fn partir(&self, ligne: &str, dossier: &Path) -> Result<Partie, Echec> {
        let mut commande = self
            .interprete
            .commande(ligne, dossier)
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

    /// Attend la fin de la commande, ou son délai : elle continue alors comme un programme si elle le peut, sinon elle est
    /// arrêtée. Un site ouvert n'attend pas son délai.
    async fn attendre(
        &self,
        ligne: &str,
        dossier: &Path,
        mut partie: Partie,
        delai: u64,
        finie: Finie,
        contexte: &Contexte<'_>,
    ) -> Result<Rendu, Echec> {
        let page = partie.page;
        let mut en_direct = Direct::new(page);
        let limite = tokio::time::Instant::now() + Duration::from_millis(delai);
        let mut silence = Silence::new();
        let mut sans_place = String::new();
        let fin = loop {
            let fin = {
                let attente = partie.enfant.attendre();
                let limite = tokio::time::sleep_until(limite);
                tokio::pin!(attente, limite);
                loop {
                    tokio::select! {
                        biased;
                        () = contexte.annulation.annulee() => break Fin::Arret,
                        fin = &mut attente => break Fin::Finie(fin.ok().and_then(|fin| fin.code())),
                        () = &mut limite => break Fin::Delai,
                        () = tokio::time::sleep(direct::PAS), if contexte.ecoute.is_some() || self.programmes.is_some() => {
                            let ecrit = partie.ecrit.lock().await;
                            if let Some(ecoute) = contexte.ecoute {
                                en_direct.dire(&ecrit.octets, false, ecoute);
                            }
                            if let Some(acces) = &self.programmes
                                && silence.dure(ecrit.octets.len() + ecrit.perdus)
                                && acces.annonce_un_site(&ecrit.octets, page)
                                && acces.place().is_ok()
                            {
                                break Fin::Site;
                            }
                        }
                    }
                }
            };
            let (Fin::Delai | Fin::Site, Some(acces)) = (&fin, &self.programmes) else {
                break fin;
            };
            let ecrits = partie.ecrit.lock().await.octets.clone();
            let passees = match fin {
                Fin::Delai => Duration::from_millis(delai),
                Fin::Site | Fin::Finie(_) | Fin::Arret => partie.debut.elapsed(),
            };
            match self.continuer(acces, ligne, dossier, partie, &ecrits, passees).await {
                Ok(rendu) => {
                    if let Some(ecoute) = contexte.ecoute {
                        en_direct.dire(&ecrits, true, ecoute);
                    }
                    regarder(finie).await;
                    return Ok(rendu);
                }
                Err(echec) => {
                    let raison;
                    (raison, partie) = *echec;
                    // La place d'un site vient d'être prise : il a encore tout son délai.
                    if matches!(fin, Fin::Delai) {
                        sans_place = textes::sans_place(&raison.0);
                        break fin;
                    }
                }
            }
        };
        let Partie {
            mut enfant,
            ecrit,
            lecteurs,
            debut,
            ..
        } = partie;
        let code = match fin {
            Fin::Finie(code) => code,
            // Elle et tout ce qu'elle a lancé.
            Fin::Delai | Fin::Site | Fin::Arret => enfant.tuer().await.ok().and_then(|fin| fin.code()),
        };
        for lecteur in lecteurs {
            let _ = tokio::time::timeout(DERNIERES_LIGNES, lecteur).await;
        }
        // Réussie, ratée, arrêtée ou au bout de son temps : elle ne touche plus à rien.
        if finie.is_some() {
            enfant.attendre_arbre(DERNIERES_LIGNES).await;
            regarder(finie).await;
        }
        if matches!(fin, Fin::Arret) {
            return Err(Echec::new("Command stopped by the user."));
        }
        let Tampon { octets, perdus, .. } = ecrit.lock().await.prendre();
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
            Fin::Delai | Fin::Site => format!(
                "{sortie}{ecart}[Command timed out after {} s and was stopped.{sans_place} It may have done part of its work. Do not run it again blindly: first check the current state (read the files it writes, list the folder), then do only what is still missing. Pass a larger timeout (max {DELAI_MAX_MS} ms) if it needs more time.]",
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
                Fin::Delai | Fin::Site => FinDeCommande::Delai,
                Fin::Finie(_) | Fin::Arret => FinDeCommande::Code(code),
            },
        })
    }

    /// Une commande au bout de son délai, ou qui a ouvert un site, devient un programme ; `ecrits` : ce qu'elle a déjà écrit, en
    /// `passees`.
    async fn continuer(
        &self,
        acces: &Acces,
        ligne: &str,
        dossier: &Path,
        partie: Partie,
        ecrits: &[u8],
        passees: Duration,
    ) -> Result<Rendu, Box<(Echec, Partie)>> {
        let page = partie.page;
        let place = match acces.place() {
            Ok(place) => place,
            Err(raison) => return Err(Box::new((raison, partie))),
        };
        let programme = acces.suivre(place, ligne, dossier, partie, true).await?;
        let sortie = sortie::texte(ecrits, page).replace("\r\n", "\n").trim_end().to_owned();
        let sortie = borner_vers(
            &sortie,
            &textes::ou_est_le_reste(&programme.fichier),
            self.limites.octets,
        );
        let ecart = if sortie.is_empty() { "" } else { "\n\n" };
        let dit = textes::continue_(&programme.vue(), &programme.fichier, passees.as_secs_f64().ceil());
        Ok(Rendu::Commande {
            texte: format!("{sortie}{ecart}{dit}"),
            fin: FinDeCommande::Continue(programme.numero),
        })
    }

    /// Un programme lancé pour durer : regardé un instant, puis laissé.
    async fn laisser_tourner(
        &self,
        acces: &Acces,
        programme: &Programme,
        contexte: &Contexte<'_>,
    ) -> Result<Rendu, Echec> {
        let vu = acces.observer(programme, contexte.annulation).await;
        if matches!(vu, Vu::Arrete) {
            return Err(Echec::new("Command stopped by the user."));
        }
        let ecrit = tokio::fs::read(&programme.fichier).await.unwrap_or_default();
        let ecrit = String::from_utf8_lossy(&ecrit).trim_end().to_owned();
        if let Some(ecoute) = contexte.ecoute
            && !ecrit.is_empty()
        {
            ecoute.sortie(&ecrit[..coupure_avant(&ecrit, direct::EN_DIRECT_MAX)]);
        }
        let borner = |max| borner_vers(&ecrit, &textes::ou_est_le_reste(&programme.fichier), max);
        let vue = programme.vue();
        Ok(match vu {
            Vu::Fini(etat) => {
                let sortie = borner(self.limites.octets);
                let ecart = if sortie.is_empty() { "" } else { "\n\n" };
                let code = match etat {
                    Etat::Fini(code) => code,
                    Etat::Arrete(_) | Etat::EnCours => None,
                };
                let dit = textes::deja_fini(&vue, programme.age().as_secs_f64());
                Rendu::Commande {
                    texte: format!("{sortie}{ecart}{dit}"),
                    fin: FinDeCommande::Code(code),
                }
            }
            Vu::Continue | Vu::Arrete => Rendu::Commande {
                texte: textes::lance(&vue, &programme.fichier, &borner(PREMIERES_LIGNES)),
                fin: FinDeCommande::Continue(programme.numero),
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
