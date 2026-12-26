//! Le lancement et l'arrêt du serveur : une seule instance par dossier de données, l'écoute sur 127.0.0.1, les
//! connexions HTTP/1.1 (15 s pour recevoir les en-têtes d'une demande), et l'arrêt propre.

use std::fs;
use std::io;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use axolithe_core::ancien_nom::peut_passer;
use axolithe_core::chemins::Dossiers;
use axolithe_core::evenements::{Fil, GARDES};
use axolithe_core::fichiers::ecrire_entier;
use axolithe_core::file::{Acces, Demande, File, Genre, Lieu, Politique};
use axolithe_core::verrous::{self, Verrous};
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_setup::disposition::Disposition;
use axolithe_store::Base;
use axum::Router;
use axum::http::Request;
use axum::response::IntoResponse;
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::server::graceful::GracefulShutdown;
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tokio_util::task::TaskTracker;

use crate::client::Client;
use crate::controle::{Controle, ReglesControle};
use crate::etat::{Etat, Interieur};
use crate::page::Page;
use crate::routes;

/// Ce qu'`axolithe serve` reçoit : les mêmes dossiers que `createApplication`.
#[derive(Debug, Clone)]
pub struct Options {
    /// 0 : un port libre, choisi par le système.
    pub port: u16,
    pub dossiers: Dossiers,
    pub coffre: ChoixCoffre,
    /// Qui conduit ce serveur (la fenêtre), et ce qui le relance.
    pub controle: ReglesControle,
}

pub use axolithe_core::coffre::ChoixCoffre;

/// Un serveur lancé.
pub struct Lance {
    pub adresse: SocketAddr,
    pub etat: Etat,
    /// Fini quand le serveur s'est arrêté proprement.
    pub fini: JoinHandle<()>,
    /// Le dossier des données est à lui. À rendre une fois l'exécuteur fermé, pas avant : une réponse de l'agent que
    /// l'arrêt n'attend pas (une commande, des sous-agents) écrit encore jusque-là, et l'Axolithe rouvert l'a déjà
    /// reprise.
    pub verrou: Verrous,
}

/// Le temps laissé à ce qui tourne pour finir, à l'arrêt ; puis aux connexions ouvertes.
const FIN_DU_TRAVAIL: Duration = Duration::from_secs(30);
const FIN_DES_CONNEXIONS: Duration = Duration::from_secs(10);
/// Le temps qu'une demande a pour envoyer ses en-têtes.
const EN_TETES: Duration = Duration::from_secs(15);

/// Le dossier des données ne s'ouvre pas ou ne s'écrit pas : un disque débranché, plein, un dossier protégé.
fn donnees_inaccessibles(dossiers: &Dossiers) -> impl Fn(io::Error) -> Probleme {
    let dossier = dossiers.donnees.display().to_string();
    move |erreur| {
        Probleme::new(Code::DossierDonneesInaccessible)
            .avec("dossier", &dossier)
            .avec("raison", &erreur)
            .cause(erreur)
    }
}

/// Le verrou du dossier des données : tenu tant que le serveur vit, le système le rend s'il plante.
fn prendre_verrou(dossiers: &Dossiers) -> Result<Verrous, Probleme> {
    verrous::prendre(&dossiers.donnees)
        .map_err(donnees_inaccessibles(dossiers))?
        .ok_or_else(|| Probleme::new(Code::InstanceDejaOuverte).avec("dossier", dossiers.donnees.display()))
}

/// Le temps laissé au serveur d'avant pour rendre le dossier des données quand son port est déjà fermé : fermé puis
/// rouvert aussitôt, Axolithe trouvait le précédent en train de ranger ses moteurs (il ferme son port d'abord et rend
/// le verrou en dernier) et disait « déjà ouvert ».
const VERROU_RENDU_EN: Duration = Duration::from_secs(10);

/// Le verrou du dossier des données, attendu au plus `delai` tant que le serveur qui le tient ne répond plus sur son
/// port (il s'arrête). Un Axolithe qui répond, ou qui le tient encore au bout du délai : « déjà ouvert ».
async fn prendre_verrou_a_temps(dossiers: &Dossiers, delai: Duration) -> Result<Verrous, Probleme> {
    let fin = tokio::time::Instant::now() + delai;
    loop {
        match prendre_verrou(dossiers) {
            Err(probleme)
                if probleme.code == Code::InstanceDejaOuverte
                    && tokio::time::Instant::now() < fin
                    && !instance_repond(dossiers).await =>
            {
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            autre => return autre,
        }
    }
}

/// Le serveur qu'`axolithe.instance` nomme répond sur son port : un Axolithe tourne vraiment sur ce dossier.
async fn instance_repond(dossiers: &Dossiers) -> bool {
    let port = fs::read(dossiers.instance())
        .ok()
        .and_then(|octets| serde_json::from_slice::<serde_json::Value>(&octets).ok())
        .and_then(|instance| instance["port"].as_u64())
        .and_then(|port| u16::try_from(port).ok());
    let Some(port) = port else { return false };
    let connexion = tokio::net::TcpStream::connect(SocketAddr::from(([127, 0, 0, 1], port)));
    matches!(
        tokio::time::timeout(Duration::from_millis(300), connexion).await,
        Ok(Ok(_))
    )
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
pub fn installation(donnees: &Path) -> String {
    let dossier = fs::canonicalize(donnees).unwrap_or_else(|_| donnees.to_path_buf());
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
        format!("{}\0{}", axolithe_core::VERSION, page.empreinte).as_bytes(),
    ))
}

/// Ce que dirait un serveur de ces dossiers lancé maintenant (`installationId`, `sourceRevision`) : la fenêtre et le
/// relanceur reconnaissent ainsi un serveur du même dossier, et un serveur dont la page a changé depuis son lancement.
pub fn identite(dossiers: &Dossiers) -> Result<(String, String), Probleme> {
    fs::create_dir_all(&dossiers.donnees).map_err(Probleme::interne)?;
    Ok((installation(&dossiers.donnees), revision(&Page::lire(&dossiers.page)?)))
}

/// Des données d'avant le changement de nom (`axolithe_core::ancien_nom`) le prennent, si c'est le moment. La version d'avant ne
/// les lirait plus : d'abord, plus rien n'y ramène.
fn passer_les_donnees(dossiers: &Dossiers) {
    let installee = std::env::current_exe().ok().and_then(|p| Disposition::du_programme(&p));
    if let Some(disposition) = installee.filter(|_| peut_passer(&dossiers.donnees))
        && let Err(probleme) = axolithe_setup::passage::couper_le_retour(&disposition)
    {
        tracing::warn!("les données gardent leur ancien nom jusqu'au prochain démarrage : {probleme}");
        return;
    }
    axolithe_store::passage::passer(dossiers);
}

/// Lance le serveur et rend la main une fois qu'il écoute.
pub async fn lancer(options: Options) -> Result<Lance, Probleme> {
    let dossiers = options.dossiers;
    fs::create_dir_all(&dossiers.donnees).map_err(donnees_inaccessibles(&dossiers))?;
    let verrou = prendre_verrou_a_temps(&dossiers, VERROU_RENDU_EN).await?;
    let page = Page::lire(&dossiers.page)?;
    let a_ouvrir = dossiers.clone();
    let base = tokio::task::spawn_blocking(move || {
        passer_les_donnees(&a_ouvrir);
        Base::ouvrir(&a_ouvrir.base())
    })
    .await
    .map_err(Probleme::interne)??;
    let secret_medias = secret_medias(&dossiers.secret_medias())?;
    let ecoute = TcpListener::bind(("127.0.0.1", options.port)).await.map_err(|erreur| {
        // Windows refuse aussi un port qu'il réserve (Hyper-V, WSL, Docker), sans dire qu'il est pris.
        if matches!(
            erreur.kind(),
            io::ErrorKind::AddrInUse | io::ErrorKind::PermissionDenied
        ) {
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
    let distants = Arc::new(
        routes::distants::Distants::new(base.clone(), coffre.clone(), axolithe_machine::systeme::ouvrir_lien).await,
    );
    let fil = Fil::new(GARDES);
    let file = File::new();
    let session: std::sync::Arc<axolithe_store::prises::Session> = std::sync::Arc::default();
    let eveil = axolithe_machine::eveil::Eveil::du_systeme();
    let distant = axolithe_create::distant::Distant::new(
        base.clone(),
        session.clone(),
        coffre.clone(),
        file.clone(),
        dossiers.sorties.clone(),
        axolithe_create::distant::Options {
            adresses: axolithe_create::distant::Adresses::du_lancement(),
            eveil: eveil.clone(),
            ..axolithe_create::distant::Options::default()
        },
    );
    let cartes = routes::cartes::Affectation::new();
    let moteur_python = routes::moteur_python::construire(&dossiers, &base, file.clone(), cartes.clone()).await;
    let catalogue = routes::catalogue::CatalogueServeur::construire(&dossiers, &base).await;
    let modeles = std::sync::Arc::new(routes::modeles::Modeles::new(
        &catalogue,
        coffre.clone(),
        &moteur_python,
    ));
    // Les builds de llama.cpp du chat : installés par la page, complétés au lancement d'un modèle.
    let builds = axolithe_models::llama::Builds::new(
        dossiers.donnees.join("engines").join("llama.cpp"),
        axolithe_models::llama::VERSIONS.into(),
        Arc::new(axolithe_models::llama::Systeme),
    );
    let moteurs = Arc::new(routes::moteurs::Moteurs::new(
        &dossiers,
        file.clone(),
        cartes.clone(),
        builds.clone(),
    ));
    let (createur, monde) =
        routes::creation::construire(&dossiers, &base, session.clone(), file.clone(), eveil.clone());
    let qui = {
        let (moteurs, file) = (moteurs.clone(), file.clone());
        Box::new(move || moteurs.qui(&file).to_string())
    };
    let bobines = routes::exports::construire(&dossiers, file.clone());
    let carnet = Arc::new(routes::programmes::CarnetDuServeur::new(
        base.clone(),
        fil.clone(),
        dossiers.historique.clone(),
    ));
    let programmes = axolithe_outils::programmes::Programmes::new(carnet.clone());
    programmes.port_d_axolithe(adresse.port());
    let arret = Annulation::new();
    let controle = Controle::new(options.controle, arret.clone());
    let etat = Etat::new(Interieur {
        installation: installation(&dossiers.donnees),
        revision: revision(&page),
        jeton: hex::encode(rand::random::<[u8; 32]>()),
        secret_medias,
        port: adresse.port(),
        films: std::sync::Arc::new(axolithe_media::film::gardes::Gardes::new(
            axolithe_store::vignettes::dossier(&dossiers.donnees),
            file.clone(),
        )),
        file,
        eveil,
        zips: axolithe_media::zip::Archives::default(),
        bobines,
        conversions: routes::conversion::construire(&dossiers.donnees, &moteur_python, fil.clone()),
        moteur_python,
        fil,
        controle,
        arret,
        ffmpeg: std::sync::Arc::new(axolithe_media::ffmpeg::Outil::new(
            dossiers.donnees.join("engines").join("ffmpeg"),
        )),
        machine: routes::machine::Machine::new(qui, cartes.clone()),
        llama: routes::llama::Llama::new(builds, coffre.clone()),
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
        dossier_modeles: routes::dossier_modeles::Veille::default(),
        essais_de_nom: std::sync::Mutex::default(),
        derniere_creation: std::sync::Mutex::default(),
        a_creer: routes::file::billets::ACreer::default(),
        empreintes: axolithe_outils::empreintes::Registre::default(),
        dessins: routes::apercus::dessins::Dessins::default(),
        programmes,
        lectures_en_fond: routes::lectures::Suivies::default(),
        a_retenir: routes::memoire::Reveil::default(),
        arrives: std::sync::Arc::default(),
        dossiers,
        base,
        page,
        modeles,
    });
    routes::distants::suivre_les_cles(&etat);
    routes::medias::ranger_les_sons(&etat).await;
    routes::donnees::au_lancement(&etat).await;
    routes::programmes::au_lancement(&etat).await;
    routes::lectures::mettre_en_pause(&etat, None).await;
    carnet.lier(&etat);
    etat.controle.lier(&etat);
    cartes.lier(&etat);
    // Le premier compte, pour ce qui le lit sans attendre (la carte d'une création dans la file).
    tokio::spawn(async move {
        let _ = cartes.plan().await;
    });
    routes::moteurs::au_lancement(&etat).await;
    routes::creation::au_lancement(&etat, &monde).await;
    routes::tours::au_lancement(&etat).await;
    routes::memoire::au_lancement(&etat);
    tokio::spawn(routes::donnees::corbeilles_en_continu(etat.clone()));
    tokio::spawn(routes::recherche::remplir_en_fond(etat.clone()));
    let instance = etat.dossiers.instance();
    // `controle` : lancé pour une fenêtre ; elle le reprend en se rouvrant, et l'arrête en se fermant.
    let dit = json!({
        "pid": std::process::id(),
        "port": adresse.port(),
        "version": axolithe_core::VERSION,
        "controle": etat.controle.regles().pour_une_fenetre,
    });
    ecrire_entier(&instance, dit.to_string().as_bytes()).map_err(Probleme::interne)?;
    routes::systeme::dire_statut(&etat);
    routes::medias::au_lancement(&etat);
    routes::exports::au_lancement(&etat);
    routes::moteur_python::suivre(&etat);
    routes::catalogue::au_lancement(&etat);
    routes::dossier_modeles::au_lancement(&etat);
    etat.conversions.nettoyer();
    routes::installation::au_lancement(&etat).await;
    routes::systeme::au_lancement(&etat);
    let routeur = routes::routeur(etat.clone());
    let fini = tokio::spawn(servir(ecoute, adresse, routeur, etat.clone()));
    tracing::info!("Axolithe — http://{adresse}");
    Ok(Lance {
        adresse,
        etat,
        fini,
        verrou,
    })
}

/// Les demandes que leur page arrête en partant, comme l'ancien serveur (`res.once('close', …)`) : la fenêtre de choix
/// d'un fichier, la dictée et son aperçu, le guide d'une maquette, et ce que le modèle de chat fait pour la page seule (la réponse,
/// le compte du contexte, la baguette, les mots ou le plan d'une bobine, « Animer »). Les autres vont au bout.
const LACHEES_AVEC_LEUR_PAGE: [&str; 10] = [
    "/api/files/choose",
    "/api/dictation/transcribe",
    "/api/dictation/live",
    "/api/studio/guide",
    "/api/chat",
    "/api/context",
    "/api/studio/enrich",
    "/api/montages/describe",
    "/api/montages/arrange",
    "/api/tools/animate",
];

/// Arrête la demande d'une route de `LACHEES_AVEC_LEUR_PAGE` si la connexion l'abandonne avant sa réponse.
struct AbandonDeLaPage(Option<tokio::task::AbortHandle>);

impl AbandonDeLaPage {
    /// La réponse est là : plus rien à arrêter.
    fn desarmer(mut self) -> Self {
        self.0 = None;
        self
    }
}

impl Drop for AbandonDeLaPage {
    fn drop(&mut self) {
        if let Some(tache) = self.0.take() {
            tache.abort();
        }
    }
}

/// Le service d'une connexion : chaque demande reçue est traitée dans sa propre tâche, que la connexion attend.
/// Fermée avant la réponse (la page rechargée, fermée), la connexion abandonne son attente, pas la demande : elle va au
/// bout, comme avec Node (hyper, lui, abandonnerait la future de la demande, à n'importe quel `.await`). Une réponse en
/// flux (`/api/events`, `/api/chat`, un média) rend la main dès ses en-têtes : son corps s'arrête avec la connexion.
fn service_jusqu_au_bout(
    routeur: Router,
    taches: TaskTracker,
    client: Arc<Client>,
) -> impl hyper::service::Service<
    Request<hyper::body::Incoming>,
    Response = axum::response::Response,
    Error = std::convert::Infallible,
    Future = impl Future<Output = Result<axum::response::Response, std::convert::Infallible>> + Send,
> + Clone {
    hyper::service::service_fn(move |mut demande: Request<hyper::body::Incoming>| {
        demande.extensions_mut().insert(client.clone());
        let routeur = routeur.clone();
        let lachee = LACHEES_AVEC_LEUR_PAGE.contains(&demande.uri().path());
        let (methode, chemin) = (demande.method().clone(), demande.uri().path().to_string());
        let tache = taches.spawn(async move { tower::ServiceExt::oneshot(routeur, demande).await });
        let abandon = AbandonDeLaPage(lachee.then(|| tache.abort_handle()));
        async move {
            let rendue = tache.await;
            drop(abandon.desarmer());
            match rendue {
                Ok(Ok(reponse)) => {
                    crate::reponse::noter_l_erreur_dite(&methode, &chemin, &reponse);
                    Ok(reponse)
                }
                Ok(Err(jamais)) => match jamais {},
                Err(erreur) => {
                    tracing::error!("une demande s'est arrêtée net : {erreur}");
                    Ok(crate::reponse::Erreur(Probleme::interne(erreur)).into_response())
                }
            }
        }
    })
}

async fn servir(ecoute: TcpListener, adresse: SocketAddr, routeur: Router, etat: Etat) {
    let gracieux = GracefulShutdown::new();
    let mut constructeur = http1::Builder::new();
    constructeur.timer(TokioTimer::new()).header_read_timeout(EN_TETES);
    let taches = TaskTracker::new();
    loop {
        tokio::select! {
            accepte = ecoute.accept() => match accepte {
                Ok((flux, lui)) => {
                    let client = Arc::new(Client::new(lui, adresse));
                    let connexion = gracieux.watch(constructeur.serve_connection(
                        TokioIo::new(flux),
                        service_jusqu_au_bout(routeur.clone(), taches.clone(), client),
                    ));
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
    arreter_le_travail(&etat, &taches).await;
    // Tout est fermé : qui conduisait le serveur l'apprend (« stopped », ou « restarting » pour une relance), avant
    // que les connexions ne se ferment.
    etat.controle.finir();
    if tokio::time::timeout(FIN_DES_CONNEXIONS, gracieux.shutdown())
        .await
        .is_err()
    {
        tracing::warn!("des connexions étaient encore ouvertes à l'arrêt");
    }
    if let Err(erreur) = fs::remove_file(etat.dossiers.instance()) {
        tracing::debug!("axolithe.instance : {erreur}");
    }
    tracing::info!("Axolithe est arrêté.");
}

/// L'arrêt propre : ce qui peut s'arrêter reçoit son signal, ce qui tourne est attendu (au plus `FIN_DU_TRAVAIL`),
/// puis plus rien ne commence. Les moteurs et la base se ferment après (leurs étapes ajoutent leur fermeture ici).
async fn arreter_le_travail(etat: &Etat, demandes: &TaskTracker) {
    // Les réponses d'abord : arrêté sous elles, le modèle qui s'ouvrait en faisait des échecs, dits au retour. Et les
    // programmes de l'agent : aucun ne tourne encore quand un autre serveur, qui ne le reconnaîtrait pas, prend la place.
    let boucle = etat.boucle();
    // Une lecture s'arrête où elle en est : ses réponses sont gardées, et un clic la reprendra.
    etat.lectures_en_fond.arreter(|_| true);
    tokio::join!(boucle.fermer(), etat.programmes.fermer());
    etat.file.annuler_tout();
    // Une connexion par le navigateur qui attend : sa page n'écoute plus.
    etat.distants.fermer();
    // Un téléchargement s'arrête : ce qui est arrivé reste pour la fois suivante.
    etat.modeles.telechargements.arreter();
    etat.modeles.telechargements.attendre().await;
    // Une conversion ne reprend pas : elle ne laisse rien.
    etat.conversions.arreter();
    etat.conversions.attendre().await;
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
    etat.a_creer.fermer().await;
    tokio::join!(etat.moteur_python.fermer(), etat.moteurs.fermer());
    // Les demandes reçues vont au bout, même lâchées par leur page : attendues (au plus `FIN_DU_TRAVAIL`), ce qu'elles
    // ont à écrire passe avant la fermeture de la base. Leur travail est arrêté ou fini, elles n'en ont plus pour long.
    demandes.close();
    if tokio::time::timeout(FIN_DU_TRAVAIL, demandes.wait()).await.is_err() {
        tracing::warn!("arrêt sans attendre la fin de {} demandes", demandes.len());
    }
    if let Err(erreur) = etat
        .base
        .avec(|connexion| connexion.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);"))
        .await
    {
        tracing::warn!("base : {erreur}");
    }
}

#[cfg(test)]
mod essais {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    use axolithe_essais::{AU_PLUS, attendre_que};
    use axum::routing::post;
    use tokio::io::AsyncWriteExt;
    use tokio::sync::Notify;

    use super::*;

    /// Une demande lente, lâchée par sa page, va au bout comme avec Node ; une route que sa page arrête en partant (la
    /// fenêtre de choix d'un fichier, ici jamais fermée) s'arrête ; l'arrêt attend les demandes en cours.
    #[tokio::test]
    async fn une_demande_lachee_va_au_bout_sauf_celles_que_leur_page_arrete() {
        let (recues, finie) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicBool::new(false)));
        let suite = Arc::new(Notify::new());
        let (r, f, s) = (recues.clone(), finie.clone(), suite.clone());
        let choix = recues.clone();
        let routeur = Router::new()
            .route(
                "/lente",
                post(move || async move {
                    r.fetch_add(1, Ordering::SeqCst);
                    s.notified().await;
                    f.store(true, Ordering::SeqCst);
                    "ok"
                }),
            )
            .route(
                "/api/files/choose",
                post(move || async move {
                    choix.fetch_add(1, Ordering::SeqCst);
                    std::future::pending::<&str>().await
                }),
            );
        let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = ecoute.local_addr().unwrap();
        let taches = TaskTracker::new();
        let servies = taches.clone();
        tokio::spawn(async move {
            loop {
                let (flux, lui) = ecoute.accept().await.unwrap();
                let connexion = http1::Builder::new().serve_connection(
                    TokioIo::new(flux),
                    service_jusqu_au_bout(routeur.clone(), servies.clone(), Arc::new(Client::new(lui, adresse))),
                );
                tokio::spawn(connexion);
            }
        });
        for (rang, chemin) in ["/lente", "/api/files/choose"].iter().enumerate() {
            let mut client = tokio::net::TcpStream::connect(adresse).await.unwrap();
            client
                .write_all(format!("POST {chemin} HTTP/1.1\r\nHost: a\r\nContent-Length: 0\r\n\r\n").as_bytes())
                .await
                .unwrap();
            attendre_que("la demande reçue", async || {
                let recues = recues.load(Ordering::SeqCst);
                if recues > rang { Ok(()) } else { Err(recues) }
            })
            .await;
            drop(client);
        }
        attendre_que("la fenêtre de choix arrêtée avec sa page", async || {
            let restent = taches.len();
            if restent == 1 {
                Ok(())
            } else {
                Err(format!("{restent} demandes"))
            }
        })
        .await;
        suite.notify_one();
        taches.close();
        tokio::time::timeout(AU_PLUS, taches.wait()).await.unwrap();
        assert!(finie.load(Ordering::SeqCst), "la demande lâchée va au bout");
    }

    /// Le verrou du dossier tenu par un autre (un serveur qui s'arrête) : rendu un peu après, il est pris ; tenu par
    /// un serveur qui répond, ou tenu jusqu'au bout du délai : « déjà ouvert ».
    #[tokio::test]
    async fn un_dossier_de_donnees_qui_ne_s_ouvre_pas_est_nomme() {
        let ici = tempfile::tempdir().unwrap();
        let fichier = ici.path().join("pas-un-dossier");
        std::fs::write(&fichier, "x").unwrap();
        let options = super::Options {
            port: 0,
            dossiers: super::Dossiers::depuis(fichier.clone(), None, ici.path().to_path_buf()),
            coffre: super::ChoixCoffre::Memoire,
            controle: super::ReglesControle::default(),
        };
        let probleme = super::lancer(options).await.err().unwrap();
        assert_eq!(probleme.code, super::Code::DossierDonneesInaccessible);
        assert!(probleme.texte().contains(&fichier.display().to_string()));
    }

    #[tokio::test]
    async fn le_verrou_d_un_serveur_qui_s_arrete_est_attendu() {
        let donnees = tempfile::tempdir().unwrap();
        let dossiers = Dossiers::depuis(donnees.path().to_path_buf(), None, std::path::PathBuf::new());
        let tenir = || verrous::prendre(&dossiers.donnees).unwrap().unwrap();
        // Son port est fermé (aucun axolithe.instance qui réponde) : il range ses moteurs, puis rend le verrou.
        let tenu = tenir();
        let debut = std::time::Instant::now();
        let rendu = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(600));
            drop(tenu);
        });
        let pris = prendre_verrou_a_temps(&dossiers, AU_PLUS).await;
        assert!(pris.is_ok(), "{:?}", pris.err());
        assert!(debut.elapsed() >= Duration::from_millis(600));
        rendu.join().unwrap();
        drop(pris);
        // Tenu jusqu'au bout du délai : la phrase vient, après lui.
        let tenu = tenir();
        let debut = std::time::Instant::now();
        let refuse = prendre_verrou_a_temps(&dossiers, Duration::from_millis(700)).await;
        assert_eq!(refuse.err().map(|p| p.code), Some(Code::InstanceDejaOuverte));
        assert!(debut.elapsed() >= Duration::from_millis(700));
        // Un Axolithe qui répond sur son port tient le dossier : dit aussitôt, sans attendre.
        let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = ecoute.local_addr().unwrap().port();
        fs::write(
            donnees.path().join("axolithe.instance"),
            json!({ "port": port }).to_string(),
        )
        .unwrap();
        let debut = std::time::Instant::now();
        let refuse = prendre_verrou_a_temps(&dossiers, AU_PLUS).await;
        assert_eq!(refuse.err().map(|p| p.code), Some(Code::InstanceDejaOuverte));
        assert!(debut.elapsed() < AU_PLUS / 2);
        drop(tenu);
    }
}
