//! Axolithe, le programme. Un seul programme, deux processus : la fenêtre (`axolithe`, sans argument) lance le serveur
//! (`axolithe serve`), qui vit à part : la fenêtre peut planter sans arrêter une création. `axolithe --navigateur` : sans
//! fenêtre, dans le navigateur du système, conduit depuis le terminal.

// Le programme livré sous Windows n'ouvre pas de console : c'est une fenêtre. Lancé depuis un terminal (`axolithe
// serve`), il prend celle du terminal (`attacher_la_console`).
#![cfg_attr(
    all(windows, feature = "fenetre", not(debug_assertions)),
    windows_subsystem = "windows"
)]

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use axolithe_app::lanceur::controle::Conduite;
use axolithe_app::lanceur::port::{self, PORT_PRIS, PORTS};
use axolithe_app::lanceur::{self, Cible, Echec, Identite, Present};
use axolithe_core::ancien_nom::variable_texte;
use axolithe_core::chemins::{self, Dossiers};
use axolithe_core::{Code, Probleme};
use axolithe_server::{ChoixCoffre, Options, ReglesControle};
use clap::{Args, Parser, Subcommand};
use tracing_appender::rolling::{Builder, Rotation};
use tracing_subscriber::EnvFilter;
use tracing_subscriber::prelude::*;

/// La commande du messager (`Commande::Prier`).
const PRIER: &str = "prier";
/// Le temps laissé, le serveur arrêté, à ce qui s'écrit encore.
const FIN_DES_ECRITURES: std::time::Duration = std::time::Duration::from_secs(5);

#[derive(Parser)]
#[command(
    name = "axolithe",
    version,
    about = "Axolithe : créer des images et des vidéos sur cet ordinateur.",
    args_conflicts_with_subcommands = true
)]
struct Ligne {
    #[command(subcommand)]
    commande: Option<Commande>,
    #[command(flatten)]
    ouverture: Ouverture,
}

/// Ce que la fenêtre et `--navigateur` reçoivent, et transmettent au serveur qu'ils lancent.
#[derive(Args)]
struct Ouverture {
    /// Ouvrir Axolithe dans le navigateur du système, sans sa fenêtre ; le terminal reste ouvert (Ctrl+C l'arrête).
    #[arg(long)]
    navigateur: bool,
    #[command(flatten)]
    lieux: Lieux,
}

/// Le port et les dossiers.
#[derive(Args, Clone)]
struct Lieux {
    /// Le port (sinon celui du serveur de ce dossier s'il tourne, puis `AXOLITHE_PORT`, puis 8787 ou un autre s'il est pris).
    #[arg(long)]
    port: Option<u16>,
    /// Le dossier des données (sinon `AXOLITHE_DONNEES`, le choix de l'installeur, ou celui du système).
    #[arg(long = "data-dir")]
    donnees: Option<PathBuf>,
    /// Le dossier des modèles quand les réglages n'en nomment pas (sinon `models/` des données).
    #[arg(long = "models-dir")]
    modeles: Option<PathBuf>,
    /// Le dossier de la page (sinon `public/` à côté du programme ou au-dessus de lui).
    #[arg(long = "public-dir")]
    page: Option<PathBuf>,
}

#[derive(Subcommand)]
enum Commande {
    /// Lance le serveur d'Axolithe (sur 127.0.0.1 seulement), sans fenêtre.
    Serve {
        /// Le port d'écoute ; 0 : un port libre.
        #[arg(long, default_value_t = PORTS[0])]
        port: u16,
        /// Le dossier des données (sinon `AXOLITHE_DONNEES`, le choix de l'installeur, ou celui du système).
        #[arg(long = "data-dir")]
        donnees: Option<PathBuf>,
        /// Le dossier des modèles quand les réglages n'en nomment pas (sinon `models/` des données).
        #[arg(long = "models-dir")]
        modeles: Option<PathBuf>,
        /// Le dossier de la page (sinon `public/` à côté du programme ou au-dessus de lui).
        #[arg(long = "public-dir")]
        page: Option<PathBuf>,
        /// Lancé pour une fenêtre : il s'arrête si aucune ne le conduit, et démarre le modèle de chat enregistré.
        #[arg(long, hide = true)]
        controle: bool,
    },
    /// Remplace le serveur de ce port quand il ne fait plus rien (lancé par le serveur lui-même : `/api/relaunch`).
    #[command(hide = true)]
    Relancer {
        #[command(flatten)]
        lieux: Lieux,
        /// Même si les fichiers n'ont pas changé.
        #[arg(long)]
        redemarrer: bool,
        /// Le suivant est lancé pour une fenêtre.
        #[arg(long)]
        controle: bool,
    },
    /// Reprend l'ancien dossier d'Axolithe (celui de `history/`, `output/`, `data/`) dans un dossier de données
    /// sans base : il est lu, jamais modifié. Dit le rapport, des nombres seulement.
    Reprendre {
        /// L'ancien dossier.
        ancien: PathBuf,
        /// Le dossier des données (sinon `AXOLITHE_DONNEES`, le choix de l'installeur, ou celui du système).
        #[arg(long = "data-dir")]
        donnees: Option<PathBuf>,
    },
    /// Demande à un programme lancé par le serveur, et à ceux de sa console, de s'arrêter (Windows).
    #[command(hide = true)]
    Prier { pid: u32 },
    /// Écrit le texte d'un PDF, mémoire bornée (lancé par le serveur : un PDF piégé ne le touche pas).
    #[command(name = axolithe_server::LIRE_PDF, hide = true)]
    LirePdf { fichier: PathBuf },
    /// Garde un programme lancé par le serveur (Linux, Mac) : le tue avec son groupe si le serveur `pid` disparaît.
    #[command(hide = true)]
    Garde {
        pid: u32,
        /// Le programme et ses arguments, après `--`.
        #[arg(last = true, required = true)]
        commande: Vec<OsString>,
    },
}

fn main() -> ExitCode {
    // Lancé avec des arguments, c'est depuis un terminal (ou un autre programme) : ce qu'il dit doit s'y lire, aide
    // et version comprises. Sans argument, c'est la fenêtre.
    // Le messager, lui, n'entre dans aucune autre console que celle du programme qu'il prie.
    if std::env::args_os().nth(1).is_some_and(|premier| premier != PRIER) {
        axolithe_machine::processus::attacher_la_console();
    }
    let Ligne { commande, ouverture } = Ligne::parse();
    match commande {
        Some(Commande::Serve {
            port,
            donnees,
            modeles,
            page,
            controle,
        }) => serve(port, donnees, modeles, page, controle),
        Some(Commande::Relancer {
            lieux,
            redemarrer,
            controle,
        }) => relancer(lieux, redemarrer, controle),
        Some(Commande::Garde { pid, commande }) => garde(pid, &commande),
        Some(Commande::Prier { pid }) => prier(pid),
        Some(Commande::LirePdf { fichier }) => {
            axolithe_server::lire_un_pdf(&fichier);
            ExitCode::SUCCESS
        }
        Some(Commande::Reprendre { ancien, donnees }) => reprendre(ancien, donnees),
        None if ouverture.navigateur => navigateur(ouverture.lieux),
        None => fenetre(ouverture.lieux),
    }
}

/// Ce que le lanceur doit savoir : ce programme, le port (`lanceur::port`) et les dossiers.
fn cible(lieux: Lieux) -> Result<Cible, Echec> {
    let Some((donnees, modeles)) = chemins::resoudre(lieux.donnees, lieux.modeles) else {
        return Err(Echec::Serveur(
            "Aucun dossier des données par défaut sur ce système : donnez-le avec --data-dir.".into(),
        ));
    };
    let programme = std::env::current_exe().map_err(Probleme::interne)?;
    let environnement = variable_texte("AXOLITHE_PORT").and_then(|port| port.parse().ok());
    let (port, ports) = port::decider(lieux.port, environnement, &donnees);
    Ok(Cible {
        programme,
        port,
        ports,
        donnees,
        modeles,
        page: lieux.page,
    })
}

/// Ce que serait un serveur de ce dossier lancé maintenant : la fenêtre reconnaît ainsi le sien, et celui dont la
/// page a changé.
fn identite(cible: &Cible) -> impl Fn() -> Result<Identite, Probleme> + Send + Sync + 'static {
    let (donnees, modeles, page) = (cible.donnees.clone(), cible.modeles.clone(), cible.page.clone());
    move || {
        let page = chemins::dossier_page(page.clone())
            .ok_or_else(|| Probleme::new(Code::DossierPageIntrouvable).avec("dossier", "public/"))?;
        let dossiers = Dossiers::depuis(donnees.clone(), modeles.clone(), page);
        let (installation, revision) = axolithe_server::identite(&dossiers)?;
        Ok(Identite {
            installation,
            revision,
            version: axolithe_core::VERSION.to_string(),
        })
    }
}

fn echec(echec: &Echec) -> ExitCode {
    let texte = echec.texte();
    tracing::error!("{texte}");
    eprintln!("{texte}");
    ExitCode::FAILURE
}

/// La fenêtre d'Axolithe.
#[cfg(feature = "fenetre")]
fn fenetre(lieux: Lieux) -> ExitCode {
    let cible = match cible(lieux) {
        Ok(cible) => cible,
        Err(erreur) => return echec(&erreur),
    };
    journal(&cible.donnees, false);
    noter_les_plantages("de la fenêtre");
    let identite = Arc::new(identite(&cible));
    // La compilation d'essai seulement : le port de pilotage des vues.
    #[cfg(feature = "pilotage")]
    let pilotage = variable_texte("AXOLITHE_PILOTAGE_PORT").and_then(|port| port.parse().ok());
    #[cfg(not(feature = "pilotage"))]
    let pilotage = None;
    let mut dossier = axolithe_server::installation(&cible.donnees);
    dossier.truncate(32);
    match axolithe_app::fenetre::ouvrir(axolithe_app::fenetre::Options {
        cible,
        dossier,
        identite,
        pilotage,
    }) {
        Ok(()) => ExitCode::SUCCESS,
        Err(erreur) => echec(&erreur),
    }
}

/// Compilé sans la fenêtre : la dire absente.
#[cfg(not(feature = "fenetre"))]
fn fenetre(_lieux: Lieux) -> ExitCode {
    eprintln!("{}", Probleme::new(Code::SansFenetre).texte());
    ExitCode::FAILURE
}

/// `axolithe --navigateur` : le serveur trouvé ou lancé, conduit depuis ce terminal, la page dans le navigateur.
fn navigateur(lieux: Lieux) -> ExitCode {
    let cible = match cible(lieux) {
        Ok(cible) => port::choisir(&cible),
        Err(erreur) => return echec(&erreur),
    };
    let arret = Arc::new(AtomicBool::new(false));
    // Ctrl+C (et l'arrêt demandé par le système) : l'arrêt est demandé au serveur, qui le dit sur le flux.
    {
        let (arret, port, donnees) = (arret.clone(), cible.port, cible.donnees.clone());
        std::thread::spawn(move || {
            let Ok(execution) = tokio::runtime::Builder::new_current_thread().enable_all().build() else {
                return;
            };
            execution.block_on(signal_d_arret());
            arret.store(true, Ordering::SeqCst);
            let port = lanceur::instance(&donnees).map_or(port, |instance| instance.port);
            if let Ok(Present::Axolithe(bref)) = lanceur::present(port, std::time::Duration::from_secs(5)) {
                lanceur::arreter(port, &bref.jeton);
            }
        });
    }
    let conduite = Conduite::default();
    let ouvrir = |adresse: &str| axolithe_machine::systeme::ouvrir_lien(adresse);
    match lanceur::navigateur::mener(&cible, &identite(&cible), &ouvrir, &arret, &conduite) {
        Ok(()) => ExitCode::SUCCESS,
        Err(erreur) => echec(&erreur),
    }
}

/// `axolithe relancer` : sans console, ce qu'il dit va au journal des données.
fn relancer(lieux: Lieux, redemarrer: bool, controle: bool) -> ExitCode {
    let cible = match cible(lieux) {
        Ok(cible) => cible,
        Err(erreur) => return echec(&erreur),
    };
    journal(&cible.donnees, false);
    noter_les_plantages("du relanceur");
    tracing::info!("relance du serveur du port {}", cible.port);
    match lanceur::relance::relancer(
        &cible,
        &identite(&cible),
        redemarrer,
        controle,
        lanceur::relance::ATTENTE_LIBRE,
    ) {
        Ok(()) => ExitCode::SUCCESS,
        Err(erreur) => echec(&erreur),
    }
}

/// La reprise d'un ancien dossier, hors du serveur.
fn reprendre(ancien: PathBuf, donnees: Option<PathBuf>) -> ExitCode {
    let Some((donnees, modeles)) = chemins::resoudre(donnees, None) else {
        eprintln!("Aucun dossier des données par défaut sur ce système : donnez-le avec --data-dir.");
        return ExitCode::FAILURE;
    };
    let dossiers = Dossiers::depuis(donnees, modeles, PathBuf::new());
    // Les clés et les comptes de l'ancien dossier vont dans le coffre (`AXOLITHE_COFFRE`, comme `serve`).
    let coffre = ChoixCoffre::de_l_environnement().ouvrir(&dossiers.donnees);
    match axolithe_store::reprise::reprendre(&ancien, &dossiers, coffre.as_ref()) {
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

/// Le journal : à l'écran (`ecran`), et dans `journaux/` du dossier des données, un fichier par jour, les 14
/// derniers. `RUST_LOG` en règle le détail (par défaut, `info`). Jamais le contenu des conversations ni des prompts.
/// Écrit sur le disque aussitôt, sans fil à part : la fenêtre finit par `exit` (rien n'attendrait un fil d'écriture),
/// et la ligne d'un plantage doit y être avant que le processus ne parte.
fn journal(donnees: &std::path::Path, ecran: bool) {
    let dossier = donnees.join("journaux");
    if let Err(erreur) = std::fs::create_dir_all(&dossier) {
        eprintln!("{} : {erreur}", dossier.display());
    }
    let filtre = || EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let fichier = Builder::new()
        .rotation(Rotation::DAILY)
        .filename_prefix("axolithe")
        .filename_suffix("log")
        .max_log_files(14)
        .build(&dossier);
    // Sans couleurs quand la sortie n'est pas un terminal : la fenêtre la garde dans un fichier.
    let couleurs = std::io::IsTerminal::is_terminal(&std::io::stderr());
    let ecran = ecran.then(|| {
        tracing_subscriber::fmt::layer()
            .with_ansi(couleurs)
            .with_writer(std::io::stderr)
    });
    match fichier {
        Ok(fichier) => {
            let disque = tracing_subscriber::fmt::layer().with_ansi(false).with_writer(fichier);
            tracing_subscriber::registry()
                .with(filtre())
                .with(ecran)
                .with(disque)
                .init();
        }
        Err(erreur) => {
            tracing_subscriber::registry().with(filtre()).with(ecran).init();
            tracing::warn!("journal sur le disque impossible ({}) : {erreur}", dossier.display());
        }
    }
}

/// Un plantage de `qui` (« du serveur », « de la fenêtre ») va au journal, puis comme d'habitude : la fenêtre n'a pas
/// de console, et sans cela son plantage ne laissait aucune trace.
fn noter_les_plantages(qui: &'static str) {
    let avant = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |plantage| {
        tracing::error!("plantage {qui} : {plantage}");
        avant(plantage);
    }));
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

/// Le serveur, jusqu'à son arrêt ; rend le verrou du dossier des données, à lâcher une fois l'exécuteur fermé.
async fn servir(port: u16, dossiers: Dossiers, controle: bool) -> Result<axolithe_core::verrous::Verrous, Probleme> {
    // `AXOLITHE_COFFRE` : `memoire` (oublie tout à l'arrêt) ou `fichier` (le juge), jamais celui du système.
    let coffre = ChoixCoffre::de_l_environnement();
    let controle = ReglesControle {
        pour_une_fenetre: controle,
        ..ReglesControle::default()
    };
    let lance = axolithe_server::lancer(Options {
        port,
        dossiers,
        coffre,
        controle,
    })
    .await?;
    eprintln!(
        "\nAxolithe — http://{}\nLes conversations restent sur cet ordinateur. Ctrl+C pour arrêter.\n",
        lance.adresse
    );
    tokio::select! {
        () = signal_d_arret() => lance.etat.arret.annuler(),
        () = lance.etat.arret.annulee() => {},
    }
    lance.fini.await.map_err(Probleme::interne)?;
    Ok(lance.verrou)
}

/// `axolithe prier <pid>` (axolithe_machine::processus::messager).
fn prier(pid: u32) -> ExitCode {
    #[cfg(windows)]
    {
        ExitCode::from(u8::try_from(axolithe_machine::processus::messager::prier(pid)).unwrap_or(1))
    }
    #[cfg(not(windows))]
    {
        eprintln!("axolithe prier ({pid}) ne sert que sous Windows.");
        ExitCode::FAILURE
    }
}

/// `axolithe garde <pid> -- programme …` (axolithe_machine::processus::garde).
fn garde(pid: u32, commande: &[OsString]) -> ExitCode {
    let Some((programme, arguments)) = commande.split_first() else {
        return ExitCode::FAILURE;
    };
    #[cfg(unix)]
    {
        let code = axolithe_machine::processus::garde::garder(pid, programme, arguments);
        ExitCode::from(u8::try_from(code).unwrap_or(1))
    }
    #[cfg(not(unix))]
    {
        eprintln!("axolithe garde ({pid}, {programme:?} {arguments:?}) ne sert que sous Linux et Mac.");
        ExitCode::FAILURE
    }
}

fn serve(
    port: u16,
    donnees: Option<PathBuf>,
    modeles: Option<PathBuf>,
    page: Option<PathBuf>,
    controle: bool,
) -> ExitCode {
    // Sous Linux et Mac, chaque programme lancé passe par `axolithe garde` : ce programme-ci. Sous Windows, `axolithe prier`
    // demande à ceux de l'agent de s'arrêter.
    if let Ok(programme) = std::env::current_exe() {
        let role = if cfg!(windows) { PRIER } else { "garde" };
        axolithe_machine::processus::definir_gardien(programme, vec![role.into()]);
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
    journal(&dossiers.donnees, true);
    // Un plantage va au journal : la fenêtre en montre la fin (la sortie du serveur l'a aussi).
    noter_les_plantages("du serveur");
    let execution = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
        Ok(execution) => execution,
        Err(erreur) => {
            eprintln!("{}", Probleme::interne(erreur).texte());
            return ExitCode::FAILURE;
        }
    };
    let servi = execution.block_on(servir(port, dossiers, controle));
    // Ce qui s'écrivait encore finit de s'écrire, puis le dossier des données est rendu. Un travail coincé (un disque
    // du réseau qui ne répond plus) ne le retient pas.
    execution.shutdown_timeout(FIN_DES_ECRITURES);
    match servi {
        Ok(verrou) => {
            drop(verrou);
            ExitCode::SUCCESS
        }
        Err(probleme) => {
            tracing::error!("{probleme}");
            eprintln!("{}", probleme.texte());
            if probleme.code == Code::PortOccupe {
                ExitCode::from(PORT_PRIS)
            } else {
                ExitCode::FAILURE
            }
        }
    }
}
