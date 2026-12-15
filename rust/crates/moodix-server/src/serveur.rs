//! Le lancement et l'arrêt du serveur : une seule instance par dossier de données, l'écoute sur 127.0.0.1, les
//! connexions HTTP/1.1 (15 s pour recevoir les en-têtes d'une demande), et l'arrêt propre.

use std::fs::{self, OpenOptions, TryLockError};
use std::io;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::server::graceful::GracefulShutdown;
use hyper_util::service::TowerToHyperService;
use moodix_core::chemins::Dossiers;
use moodix_core::evenements::{Fil, GARDES};
use moodix_core::fichiers::ecrire_entier;
use moodix_core::file::{Acces, Demande, File, Genre, Lieu, Politique};
use moodix_core::{Annulation, Code, Probleme};
use moodix_store::Base;
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

use crate::controle::{Controle, ReglesControle};
use crate::etat::{Etat, Interieur};
use crate::page::Page;
use crate::routes;

/// Ce que `moodix serve` reçoit : les mêmes dossiers que `createApplication`.
#[derive(Debug, Clone)]
pub struct Options {
    /// 0 : un port libre, choisi par le système.
    pub port: u16,
    pub dossiers: Dossiers,
    pub coffre: ChoixCoffre,
    /// Qui conduit ce serveur (la fenêtre), et ce qui le relance.
    pub controle: ReglesControle,
}

/// Où les clés sont gardées (moodix_core::coffre).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChoixCoffre {
    /// Le coffre du système, ou cles.json sans lui.
    Systeme,
    /// Un coffre qui oublie tout à l'arrêt : les essais, jamais le coffre réel de l'utilisateur.
    Memoire,
    /// `cles.json` du dossier des données (le repli sans coffre du système) : le juge, dont la reprise et le
    /// serveur sont deux processus qui partagent les clés d'un dossier de travail.
    Fichier,
}

impl ChoixCoffre {
    /// `MOODIX_COFFRE` : `memoire`, `fichier`, sinon le coffre du système.
    pub fn de_l_environnement() -> Self {
        match std::env::var("MOODIX_COFFRE").as_deref() {
            Ok("memoire") => ChoixCoffre::Memoire,
            Ok("fichier") => ChoixCoffre::Fichier,
            Ok(_) | Err(_) => ChoixCoffre::Systeme,
        }
    }

    /// Le coffre choisi, pour le dossier des données `donnees` (appel bloquant : le coffre du système).
    pub fn ouvrir(self, donnees: &std::path::Path) -> std::sync::Arc<dyn moodix_core::coffre::Coffre> {
        match self {
            ChoixCoffre::Systeme => moodix_core::coffre::ouvrir(donnees),
            ChoixCoffre::Memoire => std::sync::Arc::new(moodix_core::coffre::CoffreEnMemoire::default()),
            ChoixCoffre::Fichier => {
                std::sync::Arc::new(moodix_core::coffre::CoffreFichier::new(donnees.join("cles.json")))
            }
        }
    }
}

/// Un serveur lancé.
pub struct Lance {
    pub adresse: SocketAddr,
    pub etat: Etat,
    /// Fini quand le serveur s'est arrêté proprement.
    pub fini: JoinHandle<()>,
}

/// Le temps laissé à ce qui tourne pour finir, à l'arrêt ; puis aux connexions ouvertes.
const FIN_DU_TRAVAIL: Duration = Duration::from_secs(30);
const FIN_DES_CONNEXIONS: Duration = Duration::from_secs(10);
/// Le temps qu'une demande a pour envoyer ses en-têtes.
const EN_TETES: Duration = Duration::from_secs(15);

/// Le verrou du dossier des données : tenu tant que le serveur vit, le système le rend s'il plante.
fn prendre_verrou(dossiers: &Dossiers) -> Result<fs::File, Probleme> {
    let fichier = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dossiers.verrou())
        .map_err(Probleme::interne)?;
    match fichier.try_lock() {
        Ok(()) => Ok(fichier),
        Err(TryLockError::WouldBlock) => {
            Err(Probleme::new(Code::InstanceDejaOuverte).avec("dossier", dossiers.donnees.display()))
        }
        Err(TryLockError::Error(erreur)) => Err(Probleme::interne(erreur)),
    }
}

/// Le secret des adresses des médias : tiré la première fois, relu ensuite (une page ouverte pendant un
/// redémarrage garde ses adresses).
fn secret_medias(chemin: &Path) -> Result<[u8; 32], Probleme> {
    match fs::read(chemin) {
        Ok(octets) => {
            if let Ok(secret) = <[u8; 32]>::try_from(octets.as_slice()) {
                return Ok(secret);
            }
        }
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {}
        Err(erreur) => return Err(Probleme::interne(erreur)),
    }
    let secret: [u8; 32] = rand::random();
    ecrire_entier(chemin, &secret).map_err(Probleme::interne)?;
    Ok(secret)
}

/// Qui répond sur ce port : l'empreinte du dossier des données (sans casse sous Windows, comme ses chemins).
fn installation(dossiers: &Dossiers) -> String {
    let dossier = fs::canonicalize(&dossiers.donnees).unwrap_or_else(|_| dossiers.donnees.clone());
    let texte = dossier.to_string_lossy();
    let texte = if cfg!(windows) {
        texte.to_lowercase()
    } else {
        texte.into_owned()
    };
    hex::encode(Sha256::digest(texte.as_bytes()))
}

/// Ce qui tourne : la version du programme et l'empreinte de sa page.
pub(crate) fn revision(page: &Page) -> String {
    hex::encode(Sha256::digest(
        format!("{}\0{}", moodix_core::VERSION, page.empreinte).as_bytes(),
    ))
}

/// Ce que dirait un serveur de ces dossiers lancé maintenant (`installationId`, `sourceRevision`) : la fenêtre et le
/// relanceur reconnaissent ainsi un serveur du même dossier, et un serveur dont la page a changé depuis son lancement.
pub fn identite(dossiers: &Dossiers) -> Result<(String, String), Probleme> {
    fs::create_dir_all(&dossiers.donnees).map_err(Probleme::interne)?;
    Ok((installation(dossiers), revision(&Page::lire(&dossiers.page)?)))
}

/// Lance le serveur et rend la main une fois qu'il écoute.
pub async fn lancer(options: Options) -> Result<Lance, Probleme> {
    let dossiers = options.dossiers;
    fs::create_dir_all(&dossiers.donnees).map_err(Probleme::interne)?;
    let verrou = prendre_verrou(&dossiers)?;
    let page = Page::lire(&dossiers.page)?;
    let chemin_base = dossiers.base();
    let base = tokio::task::spawn_blocking(move || Base::ouvrir(&chemin_base))
        .await
        .map_err(Probleme::interne)??;
    let secret_medias = secret_medias(&dossiers.secret_medias())?;
    let ecoute = TcpListener::bind(("127.0.0.1", options.port)).await.map_err(|erreur| {
        if erreur.kind() == io::ErrorKind::AddrInUse {
            Probleme::new(Code::PortOccupe).avec("port", options.port)
        } else {
            Probleme::interne(erreur)
        }
    })?;
    let adresse = ecoute.local_addr().map_err(Probleme::interne)?;
    let donnees = dossiers.donnees.clone();
    let choix = options.coffre;
    let coffre = tokio::task::spawn_blocking(move || choix.ouvrir(&donnees))
        .await
        .map_err(Probleme::interne)?;
    let distants = Arc::new(routes::distants::Distants::new(base.clone(), coffre.clone()).await);
    let fil = Fil::new(GARDES);
    let file = File::new(Some(fil.clone()));
    let session: std::sync::Arc<moodix_store::prises::Session> = std::sync::Arc::default();
    let distant = moodix_create::distant::Distant::new(
        base.clone(),
        session.clone(),
        coffre.clone(),
        file.clone(),
        dossiers.sorties.clone(),
        moodix_create::distant::Options {
            adresses: moodix_create::distant::Adresses::du_lancement(),
            ..moodix_create::distant::Options::default()
        },
    );
    let moteur_python = routes::moteur_python::construire(&dossiers, &base, file.clone()).await;
    let catalogue = routes::catalogue::CatalogueServeur::construire(&dossiers, &base).await;
    let modeles = std::sync::Arc::new(routes::modeles::Modeles::new(
        &catalogue,
        coffre.clone(),
        &moteur_python,
    ));
    let moteurs = Arc::new(routes::moteurs::Moteurs::new(&dossiers, file.clone()));
    let (createur, monde) = routes::creation::construire(&dossiers, &base, session.clone(), file.clone());
    let qui = {
        let (moteurs, file) = (moteurs.clone(), file.clone());
        Box::new(move || moteurs.qui(&file).to_string())
    };
    let bobines = routes::exports::construire(&dossiers, file.clone());
    let arret = Annulation::new();
    let controle = Controle::new(options.controle, arret.clone(), file.clone());
    let etat = Etat::new(Interieur {
        installation: installation(&dossiers),
        revision: revision(&page),
        jeton: hex::encode(rand::random::<[u8; 32]>()),
        secret_medias,
        port: adresse.port(),
        films: std::sync::Arc::new(moodix_media::film::gardes::Gardes::new(
            moodix_store::vignettes::dossier(&dossiers.donnees),
            file.clone(),
        )),
        file,
        zips: moodix_media::zip::Archives::default(),
        bobines,
        moteur_python,
        fil,
        controle,
        arret,
        ffmpeg: std::sync::Arc::new(moodix_media::ffmpeg::Outil::new(
            dossiers.donnees.join("engines").join("ffmpeg"),
        )),
        machine: routes::machine::Machine::new(qui),
        llama: routes::llama::Llama::new(&dossiers.donnees, coffre.clone()),
        catalogue,
        moteurs,
        createur,
        mises_a_jour: routes::installation::Installation::new(),
        session,
        distant,
        distants,
        coffre,
        boucle: std::sync::OnceLock::new(),
        lectures: std::sync::Mutex::default(),
        essais_de_nom: std::sync::Mutex::default(),
        dossiers,
        base,
        page,
        modeles,
    });
    routes::distants::suivre_les_cles(&etat);
    routes::donnees::au_lancement(&etat).await;
    routes::moteurs::au_lancement(&etat).await;
    routes::creation::au_lancement(&etat, &monde).await;
    routes::tours::au_lancement(&etat).await;
    tokio::spawn(routes::donnees::corbeilles_en_continu(etat.clone()));
    let instance = etat.dossiers.donnees.join("moodix.instance");
    // `controle` : lancé pour une fenêtre ; elle le reprend en se rouvrant, et l'arrête en se fermant.
    let dit = json!({
        "pid": std::process::id(),
        "port": adresse.port(),
        "version": moodix_core::VERSION,
        "controle": etat.controle.regles().pour_une_fenetre,
    });
    ecrire_entier(&instance, dit.to_string().as_bytes()).map_err(Probleme::interne)?;
    routes::systeme::dire_statut(&etat);
    routes::medias::au_lancement(&etat);
    routes::exports::au_lancement(&etat);
    routes::moteur_python::suivre(&etat);
    routes::catalogue::au_lancement(&etat);
    routes::installation::au_lancement(&etat).await;
    routes::systeme::au_lancement(&etat);
    let routeur = routes::routeur(etat.clone());
    let fini = tokio::spawn(servir(ecoute, routeur, etat.clone(), verrou));
    tracing::info!("Moodix — http://{adresse}");
    Ok(Lance { adresse, etat, fini })
}

async fn servir(ecoute: TcpListener, routeur: Router, etat: Etat, verrou: fs::File) {
    let gracieux = GracefulShutdown::new();
    let mut constructeur = http1::Builder::new();
    constructeur.timer(TokioTimer::new()).header_read_timeout(EN_TETES);
    loop {
        tokio::select! {
            accepte = ecoute.accept() => match accepte {
                Ok((flux, _)) => {
                    let service = TowerToHyperService::new(routeur.clone());
                    let connexion = gracieux.watch(constructeur.serve_connection(TokioIo::new(flux), service));
                    tokio::spawn(async move {
                        if let Err(erreur) = connexion.await {
                            tracing::debug!("connexion fermée : {erreur}");
                        }
                    });
                }
                Err(erreur) => {
                    // Trop de connexions ouvertes, un refus passager du système : on réessaie un peu plus tard.
                    tracing::warn!("connexion refusée : {erreur}");
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            },
            () = etat.arret.annulee() => break,
        }
    }
    drop(ecoute);
    arreter_le_travail(&etat).await;
    // Tout est fermé : qui conduisait le serveur l'apprend (« stopped », ou « restarting » pour une relance), avant
    // que les connexions ne se ferment.
    etat.controle.finir();
    if tokio::time::timeout(FIN_DES_CONNEXIONS, gracieux.shutdown())
        .await
        .is_err()
    {
        tracing::warn!("des connexions étaient encore ouvertes à l'arrêt");
    }
    if let Err(erreur) = fs::remove_file(etat.dossiers.donnees.join("moodix.instance")) {
        tracing::debug!("moodix.instance : {erreur}");
    }
    drop(verrou);
    tracing::info!("Moodix est arrêté.");
}

/// L'arrêt propre : ce qui peut s'arrêter reçoit son signal, ce qui tourne est attendu (au plus `FIN_DU_TRAVAIL`),
/// puis plus rien ne commence. Les moteurs et la base se ferment après (leurs étapes ajoutent leur fermeture ici).
async fn arreter_le_travail(etat: &Etat) {
    etat.file.annuler_tout();
    // Une connexion par le navigateur qui attend : sa page n'écoute plus.
    etat.distants.fermer();
    // Un téléchargement s'arrête : ce qui est arrivé reste pour la fois suivante.
    etat.modeles.telechargements.arreter();
    etat.modeles.telechargements.attendre().await;
    etat.llama.fermer().await;
    let arret = Demande::new(Genre::Arret, &[(Lieu::Application, Acces::Seul)], false);
    let place = tokio::time::timeout(FIN_DU_TRAVAIL, etat.file.prendre(arret, Politique::Attendre)).await;
    if place.is_err() {
        tracing::warn!("arrêt sans attendre la fin de : {:?}", etat.file.en_cours());
    }
    etat.file.fermer();
    // Les moteurs rendent la carte et la mémoire avant que le serveur ne dise qu'il a fini : le moteur Python
    // (`shutdown` s'il ne fait rien, sinon arrêté avec ce qu'il a lancé), le modèle de chat, la dictée et la voix.
    etat.bobines.fermer().await;
    etat.createur.fermer().await;
    tokio::join!(etat.moteur_python.fermer(), etat.moteurs.fermer());
    if let Err(erreur) = etat
        .base
        .avec(|connexion| connexion.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);"))
        .await
    {
        tracing::warn!("base : {erreur}");
    }
}
