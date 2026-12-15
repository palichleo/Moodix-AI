//! Moodix, le programme. Un seul programme, deux processus : la fenêtre (à venir, `moodix`) lance le serveur
//! (`moodix serve`), qui vit à part : la fenêtre peut planter sans arrêter une création.

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use moodix_core::chemins::{self, Dossiers};
use moodix_core::{Code, Probleme};
use moodix_server::{ChoixCoffre, Options};
use tracing_appender::non_blocking::WorkerGuard;
use tracing_appender::rolling::{Builder, Rotation};
use tracing_subscriber::EnvFilter;
use tracing_subscriber::prelude::*;

#[derive(Parser)]
#[command(
    name = "moodix",
    version,
    about = "Moodix : créer des images et des vidéos sur cet ordinateur."
)]
struct Ligne {
    #[command(subcommand)]
    commande: Commande,
}

#[derive(Subcommand)]
enum Commande {
    /// Lance le serveur de Moodix (sur 127.0.0.1 seulement).
    Serve {
        /// Le port d'écoute ; 0 : un port libre.
        #[arg(long, default_value_t = 8787)]
        port: u16,
        /// Le dossier des données (sinon `MOODIX_DONNEES`, le choix de l'installeur, ou celui du système).
        #[arg(long = "data-dir")]
        donnees: Option<PathBuf>,
        /// Le dossier des modèles quand les réglages n'en nomment pas (sinon `models/` des données).
        #[arg(long = "models-dir")]
        modeles: Option<PathBuf>,
        /// Le dossier de la page (sinon `public/` à côté du programme ou au-dessus de lui).
        #[arg(long = "public-dir")]
        page: Option<PathBuf>,
    },
    /// Reprend l'ancien dossier de Moodix (celui de `history/`, `output/`, `data/`) dans un dossier de données
    /// sans base : il est lu, jamais modifié. Dit le rapport, des nombres seulement.
    Reprendre {
        /// L'ancien dossier.
        ancien: PathBuf,
        /// Le dossier des données (sinon `MOODIX_DONNEES`, le choix de l'installeur, ou celui du système).
        #[arg(long = "data-dir")]
        donnees: Option<PathBuf>,
    },
    /// Garde un programme lancé par le serveur (Linux, Mac) : le tue avec son groupe si le serveur `pid` disparaît.
    #[command(hide = true)]
    Garde {
        pid: u32,
        /// Le programme et ses arguments, après `--`.
        #[arg(last = true, required = true)]
        commande: Vec<OsString>,
    },
}

/// La reprise d'un ancien dossier, hors du serveur.
fn reprendre(ancien: PathBuf, donnees: Option<PathBuf>) -> ExitCode {
    let Some((donnees, modeles)) = chemins::resoudre(donnees, None) else {
        eprintln!("Aucun dossier des données par défaut sur ce système : donnez-le avec --data-dir.");
        return ExitCode::FAILURE;
    };
    let dossiers = Dossiers::depuis(donnees, modeles, PathBuf::new());
    // Les clés et les comptes de l'ancien dossier vont dans le coffre (`MOODIX_COFFRE`, comme `serve`).
    let coffre = ChoixCoffre::de_l_environnement().ouvrir(&dossiers.donnees);
    match moodix_store::reprise::reprendre(&ancien, &dossiers, coffre.as_ref()) {
        Ok(faite) => {
            println!("{}", faite.rapport.json());
            ExitCode::SUCCESS
        }
        Err(probleme) => {
            eprintln!("{probleme}");
            ExitCode::FAILURE
        }
    }
}

/// Le journal : à l'écran, et dans `journaux/` du dossier des données, un fichier par jour, les 14 derniers.
/// `RUST_LOG` en règle le détail (par défaut, `info`). Jamais le contenu des conversations ni des prompts.
fn journal(dossiers: &Dossiers) -> Option<WorkerGuard> {
    let filtre = || EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let fichier = Builder::new()
        .rotation(Rotation::DAILY)
        .filename_prefix("moodix")
        .filename_suffix("log")
        .max_log_files(14)
        .build(dossiers.journaux());
    let ecran = tracing_subscriber::fmt::layer().with_writer(std::io::stderr);
    match fichier {
        Ok(fichier) => {
            let (ecrivain, garde) = tracing_appender::non_blocking(fichier);
            let disque = tracing_subscriber::fmt::layer().with_ansi(false).with_writer(ecrivain);
            tracing_subscriber::registry()
                .with(filtre())
                .with(ecran)
                .with(disque)
                .init();
            Some(garde)
        }
        Err(erreur) => {
            tracing_subscriber::registry().with(filtre()).with(ecran).init();
            tracing::warn!(
                "journal sur le disque impossible ({}) : {erreur}",
                dossiers.journaux().display()
            );
            None
        }
    }
}

/// Attend Ctrl+C, ou l'arrêt demandé par le système.
async fn signal_d_arret() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let (Ok(mut terme), Ok(mut raccroche)) = (signal(SignalKind::terminate()), signal(SignalKind::hangup())) else {
            let _ = tokio::signal::ctrl_c().await;
            return;
        };
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {},
            _ = terme.recv() => {},
            _ = raccroche.recv() => {},
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

async fn servir(port: u16, dossiers: Dossiers) -> Result<(), Probleme> {
    // `MOODIX_COFFRE` : `memoire` (oublie tout à l'arrêt) ou `fichier` (le juge), jamais celui du système.
    let coffre = ChoixCoffre::de_l_environnement();
    let lance = moodix_server::lancer(Options { port, dossiers, coffre }).await?;
    eprintln!(
        "\nMoodix — http://{}\nLes conversations restent sur cet ordinateur. Ctrl+C pour arrêter.\n",
        lance.adresse
    );
    tokio::select! {
        () = signal_d_arret() => lance.etat.arret.annuler(),
        () = lance.etat.arret.annulee() => {},
    }
    lance.fini.await.map_err(Probleme::interne)
}

fn main() -> ExitCode {
    let Ligne { commande } = Ligne::parse();
    match commande {
        Commande::Serve {
            port,
            donnees,
            modeles,
            page,
        } => serve(port, donnees, modeles, page),
        Commande::Garde { pid, commande } => garde(pid, &commande),
        Commande::Reprendre { ancien, donnees } => reprendre(ancien, donnees),
    }
}

/// `moodix garde <pid> -- programme …` (moodix_machine::processus::garde).
fn garde(pid: u32, commande: &[OsString]) -> ExitCode {
    let Some((programme, arguments)) = commande.split_first() else {
        return ExitCode::FAILURE;
    };
    #[cfg(unix)]
    {
        let code = moodix_machine::processus::garde::garder(pid, programme, arguments);
        ExitCode::from(u8::try_from(code).unwrap_or(1))
    }
    #[cfg(not(unix))]
    {
        eprintln!("moodix garde ({pid}, {programme:?} {arguments:?}) ne sert que sous Linux et Mac.");
        ExitCode::FAILURE
    }
}

fn serve(port: u16, donnees: Option<PathBuf>, modeles: Option<PathBuf>, page: Option<PathBuf>) -> ExitCode {
    // Sous Linux et Mac, chaque programme lancé passe par `moodix garde` : ce programme-ci.
    if let Ok(programme) = std::env::current_exe() {
        moodix_machine::processus::definir_gardien(programme, vec!["garde".into()]);
    }
    let Some((donnees, modeles)) = chemins::resoudre(donnees, modeles) else {
        eprintln!("Aucun dossier des données par défaut sur ce système : donnez-le avec --data-dir.");
        return ExitCode::FAILURE;
    };
    let Some(page) = chemins::dossier_page(page) else {
        eprintln!(
            "{}",
            Probleme::new(Code::DossierPageIntrouvable)
                .avec("dossier", "public/")
                .texte()
        );
        return ExitCode::FAILURE;
    };
    let dossiers = Dossiers::depuis(donnees, modeles, page);
    if let Err(erreur) = std::fs::create_dir_all(dossiers.journaux()) {
        eprintln!("{} : {erreur}", dossiers.journaux().display());
    }
    let _garde = journal(&dossiers);
    let execution = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
        Ok(execution) => execution,
        Err(erreur) => {
            eprintln!("{}", Probleme::interne(erreur).texte());
            return ExitCode::FAILURE;
        }
    };
    match execution.block_on(servir(port, dossiers)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(probleme) => {
            tracing::error!("{probleme}");
            eprintln!("{}", probleme.texte());
            ExitCode::FAILURE
        }
    }
}
