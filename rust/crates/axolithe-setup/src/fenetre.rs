//! La fenêtre de l'installeur : la page `interface/installeur.html` (le dessin) dans une vue web (wry : WebView2,
//! WebKitGTK, WebKit), sans barre du système, au milieu de l'écran (`milieu`). La page dit ce que l'utilisateur fait
//! (`window.ipc.postMessage`, un `DeLaPage`) ; ce fichier fait le travail par la bibliothèque et lui répond
//! (`installeur.recevoir(...)`). Le dessin peut changer sans toucher à la logique, et l'inverse. `page` : ce que la vue
//! demande, servi par le programme ; `soin` : mettre à jour, réparer, désinstaller, ouvrir.

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

mod milieu;
mod page;
mod soin;

use axolithe_core::Probleme;
use axolithe_machine::systeme::{self, Genre};
use serde::Deserialize;
use serde_json::{Value, json};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Window, WindowBuilder};
use wry::http::Request;
use wry::{WebContext, WebView, WebViewBuilder};

use crate::assistant::{self, Options};
use crate::disposition::Disposition;
use crate::emplacements::{Choisis, Emplacements};
use crate::installation::{self, Travail};
use crate::machine::{self, Bilan};
use crate::parcours::{ModeleVoulu, Parcours};
use crate::verrou::{self, Installeur};
use crate::version::Version;
use crate::{entretien, integration, souvenirs, suite, taille_en_mots};

/// Ce que la page demande.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum DeLaPage {
    Pret,
    /// La fenêtre est prise : d'où elle part.
    Saisir,
    /// Où la souris est depuis, en pixels de l'écran.
    Deplacer {
        x: i32,
        y: i32,
    },
    Reduire,
    Fermer,
    /// Un dossier à changer : `donnees`, `modeles`, `ancien`.
    Dossier {
        quoi: Dossier,
    },
    /// La place, refaite avec ces choix.
    Place {
        dictee: bool,
    },
    Installer {
        bureau: bool,
        dictee: bool,
    },
    /// Un fichier à choisir : le modèle, son projecteur, un llama-server.
    Fichier {
        quoi: Fichier,
    },
    Modele {
        modele: ModeleVoulu,
    },
    EnLigne,
    Connecter {
        service: Service,
    },
    /// La page de connexion rouverte dans le navigateur.
    Rouvrir,
    AnnulerConnexion {
        service: Service,
    },
    Deconnecter {
        service: Service,
    },
    CleClaude {
        cle: String,
    },
    Autre {
        preset: String,
        adresse: String,
        modele: String,
        cle: String,
        vision: bool,
    },
    Reessayer {
        element: Travail,
    },
    Annuler,
    Ouvrir,
    Console,
    Reparer,
    Desinstaller {
        donnees: bool,
        modeles: bool,
    },
    Webkit,
    /// Finir une installation coupée : ce qui reste.
    Terminer,
    /// Fermer en gardant tout : l'installeur rouvert reprendra.
    Suspendre,
    /// Ne plus attendre qu'Axolithe se ferme.
    Renoncer,
    /// L'ancien dossier n'est plus à reprendre (Retour).
    OublierAncien,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Dossier {
    Programme,
    Donnees,
    Modeles,
    Ancien,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Fichier {
    Modele,
    Projecteur,
    Moteur,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Service {
    Chatgpt,
    Claude,
    Openrouter,
}

impl Service {
    fn nom(self) -> &'static str {
        match self {
            Service::Chatgpt => "chatgpt",
            Service::Claude => "claude",
            Service::Openrouter => "openrouter",
        }
    }
}

/// Un modèle du catalogue conseillé et sa version pour cette machine.
type Conseil = (Value, Value);

/// Ce qui passe par la boucle de la fenêtre.
enum Message {
    Page(String),
    Envoyer(Value),
    /// La fenêtre se montre : sa page est dessinée, ou tarde trop.
    Montrer,
    /// Un autre installeur vient d'être lancé : celui-ci revient devant.
    Devant,
    Quitter,
}

struct Etat {
    options: Options,
    emplacements: Mutex<Emplacements>,
    /// Les dossiers que l'utilisateur a choisis lui-même : ils ne suivent plus celui du programme.
    choisis: Mutex<Choisis>,
    bilan: Mutex<Option<Bilan>>,
    ancien: Mutex<Option<(PathBuf, u64)>>,
    /// Les dossiers d'avant la reprise d'une ancienne version, pour y revenir.
    sans_ancien: Mutex<Option<(Emplacements, Choisis)>>,
    /// Une mise à jour, une réparation ou une désinstallation demandée ; elle attend qu'Axolithe se ferme ; elle écrit.
    soin: AtomicBool,
    attend: AtomicBool,
    ecrit: AtomicBool,
    dictee: AtomicBool,
    parcours: Mutex<Option<Arc<Parcours>>>,
    proxy: EventLoopProxy<Message>,
    execution: tokio::runtime::Runtime,
    /// La dernière vue du parcours envoyée (dix fois par seconde au plus).
    dernier_envoi: Mutex<Option<Instant>>,
    /// La page de la connexion en cours (ChatGPT, OpenRouter), pour « Rouvrir la page ».
    page_de_connexion: Mutex<Option<String>>,
    /// Le modèle choisi avant que l'installation ait commencé (la machine encore lue).
    modele_en_attente: Mutex<Option<(ModeleVoulu, Option<Conseil>)>>,
    /// Où était la fenêtre quand la souris l'a prise.
    saisie: Mutex<Option<tao::dpi::PhysicalPosition<i32>>>,
}

fn garde<T>(verrou: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Etat {
    fn envoyer(&self, message: Value) {
        let _ = self.proxy.send_event(Message::Envoyer(message));
    }

    /// Un échec, avec ce qui se faisait : la page dit alors ce qui est gardé, et quoi faire.
    fn erreur(&self, pendant: &str, probleme: &Probleme) {
        tracing::warn!("{pendant} : {probleme}");
        self.envoyer(json!({ "type": "erreur", "pendant": pendant, "texte": probleme.texte() }));
    }

    fn parcours(&self) -> Option<Arc<Parcours>> {
        garde(&self.parcours).clone()
    }

    fn envoyer_le_parcours(&self, force: bool) {
        {
            let mut dernier = garde(&self.dernier_envoi);
            if !force && dernier.is_some_and(|quand| quand.elapsed() < Duration::from_millis(100)) {
                return;
            }
            *dernier = Some(Instant::now());
        }
        if let Some(parcours) = self.parcours() {
            let mut vue = json!(parcours.vue());
            if vue["fini"] == true {
                // Un raccourci refusé par le système : l'écran de fin dit où est Axolithe.
                let installation = Disposition::depuis_dossier(&parcours.choix.emplacements.programme).installation();
                vue["raccourci"] = json!(!cfg!(windows) || installation.is_some_and(|i| i.integration.menu.is_some()));
            }
            self.envoyer(json!({ "type": "parcours", "vue": vue }));
        }
    }
}

pub fn lancer(options: Options) -> ExitCode {
    match ouvrir(options) {
        Ok(()) => ExitCode::SUCCESS,
        Err(texte) => {
            eprintln!("{texte}");
            sans_fenetre();
            ExitCode::FAILURE
        }
    }
}

/// La vue web n'a pas pu s'ouvrir : il manque WebView2 (un Windows 10 ancien). Dit par le système, avec sa page.
fn sans_fenetre() {
    #[cfg(windows)]
    {
        const WEBVIEW2: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
        #[cfg(debug_assertions)]
        if voilee() {
            return;
        }
        let texte = Probleme::new(axolithe_core::Code::InstallationSansWebview).texte();
        axolithe_machine::ecran::annoncer("Axolithe", &texte);
        systeme::ouvrir_lien(WEBVIEW2);
    }
}

fn construire(
    fenetre: &Window,
    contexte: &mut WebContext,
    proxy: EventLoopProxy<Message>,
) -> Result<WebView, wry::Error> {
    let constructeur = WebViewBuilder::new_with_web_context(contexte)
        .with_custom_protocol("axolithe".into(), move |_, requete| page::servir(&requete))
        .with_url("axolithe://localhost/")
        .with_background_color((5, 5, 5, 255))
        .with_devtools(cfg!(debug_assertions))
        .with_ipc_handler(move |requete: Request<String>| {
            let _ = proxy.send_event(Message::Page(requete.into_body()));
        });
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        let boite = fenetre.default_vbox().ok_or_else(|| wry::Error::MessageSender)?;
        constructeur.build_gtk(boite)
    }
    #[cfg(not(all(unix, not(target_os = "macos"))))]
    {
        constructeur.build(fenetre)
    }
}

/// Une compilation de mise au point peut voiler sa fenêtre (`AXOLITHE_INSTALLEUR_VOILE=1`, Windows) : à sa place, composée
/// par le système, jamais montrée ni mise devant. Les essais la conduisent sans gêner l'utilisateur. (Une position hors de
/// l'écran est ignorée par Windows : la fenêtre apparaissait.)
#[cfg(all(windows, debug_assertions))]
fn voilee() -> bool {
    axolithe_core::ancien_nom::variable_texte("AXOLITHE_INSTALLEUR_VOILE").as_deref() == Some("1")
}

/// L'icône d'Axolithe dans la barre des tâches : celle que porte le programme (build.rs). Absente, rien ne change.
fn avec_icone(constructeur: WindowBuilder) -> WindowBuilder {
    #[cfg(windows)]
    {
        use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows};
        let icone = tao::window::Icon::from_resource(32512, None).ok();
        constructeur.with_window_icon(icone.clone()).with_taskbar_icon(icone)
    }
    #[cfg(not(windows))]
    constructeur
}

fn ouvrir(options: Options) -> Result<(), String> {
    let emplacements = options.emplacements().map_err(|p| p.texte())?;
    // Déjà ouvert : l'autre revient devant, celui-ci s'en va.
    let Installeur::Seul(verrou) = verrou::un_seul_installeur(&emplacements.temporaire) else {
        return Ok(());
    };
    let boucle = EventLoopBuilder::<Message>::with_user_event().build();
    let (constructeur, place) = milieu::au_milieu(WindowBuilder::new(), &boucle);
    let constructeur = avec_icone(
        constructeur
            .with_title("Installer Axolithe")
            .with_resizable(false)
            .with_decorations(false)
            // Montrée une fois à sa place et dessinée, jamais avant.
            .with_visible(false),
    );
    #[cfg(all(windows, debug_assertions))]
    let constructeur = if voilee() {
        use tao::platform::windows::WindowBuilderExtWindows;
        constructeur
            .with_focused(false)
            .with_focusable(false)
            .with_skip_taskbar(true)
    } else {
        constructeur
    };
    let fenetre = constructeur.build(&boucle).map_err(|e| e.to_string())?;
    if let Some(place) = &place {
        milieu::verifier(&fenetre, place);
    }
    #[cfg(all(windows, debug_assertions))]
    let montrable = {
        use tao::platform::windows::WindowExtWindows;
        !voilee() || axolithe_machine::ecran::voiler(fenetre.hwnd())
    };
    #[cfg(not(all(windows, debug_assertions)))]
    let montrable = true;
    let proxy = boucle.create_proxy();
    // Ce que la vue garde va dans les fichiers de passage : sinon un dossier « ….exe.WebView2 » apparaît à côté de
    // l'installeur, sur le Bureau ou dans les téléchargements de l'utilisateur.
    let mut contexte = WebContext::new(Some(emplacements.temporaire.join("axolithe-installeur")));
    let vue = construire(&fenetre, &mut contexte, proxy.clone()).map_err(|e| e.to_string())?;
    if let Some(place) = place.filter(|place| place.reduite < 1.0) {
        let _ = vue.zoom(place.reduite);
    }
    veiller(&proxy, emplacements.temporaire.clone());
    let execution = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    let etat = Arc::new(Etat {
        ancien: Mutex::new(None),
        sans_ancien: Mutex::new(None),
        soin: AtomicBool::new(false),
        attend: AtomicBool::new(false),
        ecrit: AtomicBool::new(false),
        options,
        emplacements: Mutex::new(emplacements),
        choisis: Mutex::new(Choisis::default()),
        bilan: Mutex::new(None),
        dictee: AtomicBool::new(true),
        parcours: Mutex::new(None),
        proxy,
        execution,
        dernier_envoi: Mutex::new(None),
        page_de_connexion: Mutex::new(None),
        modele_en_attente: Mutex::new(None),
        saisie: Mutex::new(None),
    });
    let mut reduite = false;
    boucle.run(move |evenement, _, controle| {
        // Tenu jusqu'à la fin : un seul installeur ouvert.
        let _ = &verrou;
        *controle = ControlFlow::Wait;
        #[allow(
            clippy::wildcard_enum_match_arm,
            reason = "tao a beaucoup d'événements, et en ajoute : quatre seulement servent ici"
        )]
        match evenement {
            Event::UserEvent(Message::Envoyer(valeur)) => {
                let _ = vue.evaluate_script(&format!("window.installeur && installeur.recevoir({valeur})"));
            }
            Event::UserEvent(Message::Montrer) => {
                if montrable && !fenetre.is_visible() {
                    fenetre.set_visible(true);
                    devant(&fenetre);
                }
            }
            Event::UserEvent(Message::Devant) => {
                fenetre.set_minimized(false);
                devant(&fenetre);
            }
            Event::UserEvent(Message::Quitter) => *controle = ControlFlow::Exit,
            Event::UserEvent(Message::Page(texte)) => match serde_json::from_str::<DeLaPage>(&texte) {
                Ok(message) => recevoir(&etat, &fenetre, message, controle),
                Err(erreur) => tracing::warn!("message de la page illisible : {erreur}"),
            },
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => fermer(&etat, controle),
            // La vue web ne sait pas que la fenêtre est réduite : cachée avec elle, sa page ne dessine plus rien.
            Event::WindowEvent {
                event: WindowEvent::Resized(_),
                ..
            } if reduite != fenetre.is_minimized() => {
                reduite = !reduite;
                let _ = vue.set_visible(!reduite);
            }
            _ => {}
        }
    })
}

/// Devant les autres, sauf voilée (les essais ne prennent jamais le clavier à l'utilisateur).
fn devant(fenetre: &Window) {
    #[cfg(all(windows, debug_assertions))]
    if voilee() {
        return;
    }
    fenetre.set_focus();
}

/// Montre la fenêtre même si sa page tarde, et la remet devant quand un second installeur est lancé.
fn veiller(proxy: &EventLoopProxy<Message>, passage: PathBuf) {
    let proxy = proxy.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        let mut suite = Message::Montrer;
        while proxy.send_event(suite).is_ok() {
            while !verrou::redemande(&passage) {
                std::thread::sleep(Duration::from_millis(400));
            }
            suite = Message::Devant;
        }
    });
}

/// Fermer : tout de suite quand rien ne se fait. Pendant une installation, la page demande (la garder pour plus tard, ou
/// la retirer) ; pendant qu'une mise à jour écrit, quelques secondes, la fenêtre reste.
fn fermer(etat: &Arc<Etat>, controle: &mut ControlFlow) {
    if etat.ecrit.load(Ordering::SeqCst) {
        return;
    }
    if etat.parcours().is_some_and(|parcours| !parcours.vue().fini) {
        return etat.envoyer(json!({ "type": "quitter" }));
    }
    *controle = ControlFlow::Exit;
}

fn recevoir(etat: &Arc<Etat>, fenetre: &Window, message: DeLaPage, controle: &mut ControlFlow) {
    match message {
        DeLaPage::Pret => {
            let _ = etat.proxy.send_event(Message::Montrer);
            // Hors du fil de la fenêtre : lire des dizaines de milliers de fichiers la gelait à l'ouverture.
            let pour = etat.clone();
            etat.execution.spawn_blocking(move || depart(&pour));
        }
        // La page suit la souris, la fenêtre la suit. (`drag_window` de tao ne se rouvre qu'à la fin d'un vrai
        // déplacement : un simple clic sur la barre la bloquait pour de bon.)
        DeLaPage::Saisir => {
            *garde(&etat.saisie) = fenetre.outer_position().ok();
        }
        DeLaPage::Deplacer { x, y } => {
            if let Some(depart) = *garde(&etat.saisie) {
                fenetre.set_outer_position(tao::dpi::PhysicalPosition::new(depart.x + x, depart.y + y));
            }
        }
        DeLaPage::Reduire => fenetre.set_minimized(true),
        DeLaPage::Fermer => fermer(etat, controle),
        DeLaPage::Dossier { quoi } => choisir_dossier(etat, quoi),
        DeLaPage::Place { dictee } => {
            etat.dictee.store(dictee, Ordering::Relaxed);
            envoyer_emplacements(etat);
        }
        DeLaPage::Installer { bureau, dictee } => installer(etat, bureau, dictee),
        DeLaPage::Fichier { quoi } => choisir_fichier(etat, quoi),
        DeLaPage::Modele { modele } => choisir_modele(etat, modele),
        DeLaPage::EnLigne => avec_axolithe(etat, |_, _| Box::pin(async { Ok(()) })),
        DeLaPage::Connecter { service } => connecter(etat, service),
        DeLaPage::Rouvrir => {
            let faux = axolithe_distants::adresses::Adresses::du_lancement()
                != axolithe_distants::adresses::Adresses::officielles();
            if let Some(page) = garde(&etat.page_de_connexion).clone()
                && !faux
            {
                systeme::ouvrir_lien(&page);
            }
        }
        DeLaPage::AnnulerConnexion { service } => avec_axolithe(etat, move |axolithe, _| {
            Box::pin(async move {
                let distants = axolithe.distants().await;
                match service {
                    Service::Chatgpt => distants.modele.chatgpt.annuler_la_connexion(),
                    Service::Openrouter => distants.openrouter.annuler(),
                    Service::Claude => {}
                }
                Ok(())
            })
        }),
        DeLaPage::Deconnecter { service } => avec_axolithe(etat, move |axolithe, _| {
            Box::pin(async move {
                let distants = axolithe.distants().await;
                if let Some(gardee) = distants.connexions.du_fournisseur(service.nom()).await? {
                    distants.connexions.retirer(gardee.connexion.id).await?;
                    distants.modele.oubliee(gardee.connexion.id);
                }
                if service == Service::Chatgpt {
                    distants.modele.chatgpt.se_deconnecter().await?;
                }
                Ok(())
            })
        }),
        DeLaPage::CleClaude { cle } => avec_axolithe(etat, move |axolithe, etat| {
            Box::pin(async move {
                match axolithe.distants().await.associer("claude", Some(&cle)).await {
                    Ok(_) => etat.envoyer(json!({ "type": "cle-claude", "ok": true })),
                    Err(probleme) => etat.envoyer(json!({
                        "type": "cle-claude", "ok": false, "texte": probleme.texte(),
                        "refusee": matches!(probleme.code, axolithe_core::Code::ClaudeCleRefusee | axolithe_core::Code::DistantCleRefusee),
                    })),
                }
                Ok(())
            })
        }),
        DeLaPage::Autre {
            preset,
            adresse,
            modele,
            cle,
            vision,
        } => avec_axolithe(etat, move |axolithe, etat| {
            Box::pin(async move {
                let distants = axolithe.distants().await;
                let nom = axolithe_distants::connexions::preset_de(&preset)
                    .filter(|p| p.id != "custom")
                    .map_or_else(
                        || axolithe_distants::connexions::hote_de(&adresse),
                        |p| p.nom.to_string(),
                    );
                let mut saisie = json!({
                    "preset": preset, "name": nom, "baseUrl": adresse, "model": modele, "vision": vision,
                });
                if !cle.is_empty() {
                    saisie["key"] = json!(cle);
                }
                let fait = async {
                    let gardee = distants.connexions.garder(&saisie).await?;
                    let id = axolithe_distants::connexions::id_donne(gardee.get("id"))?;
                    distants.modele.changee(id).await?;
                    distants.modele.utiliser(Some(id)).await?;
                    Ok::<(), Probleme>(())
                }
                .await;
                match fait {
                    Ok(()) => etat.envoyer(json!({ "type": "autre", "ok": true })),
                    Err(probleme) => etat.envoyer(json!({ "type": "autre", "ok": false, "texte": probleme.texte() })),
                }
                Ok(())
            })
        }),
        DeLaPage::Reessayer { element } => {
            if let Some(parcours) = etat.parcours() {
                let _entre = etat.execution.enter();
                parcours.reessayer(element);
            }
        }
        DeLaPage::Annuler => {
            if let Some(parcours) = etat.parcours() {
                let pour = etat.clone();
                etat.execution.spawn(async move {
                    let restes = parcours.annuler().await;
                    *garde(&pour.parcours) = None;
                    pour.envoyer(json!({ "type": "annulee", "restes": restes }));
                });
            }
        }
        DeLaPage::Ouvrir => soin::ouvrir(etat),
        DeLaPage::Terminer => terminer(etat),
        DeLaPage::Suspendre => {
            if let Some(parcours) = etat.parcours() {
                let pour = etat.clone();
                etat.execution.spawn(async move {
                    parcours.suspendre(Duration::from_secs(15)).await;
                    let _ = pour.proxy.send_event(Message::Quitter);
                });
            } else {
                *controle = ControlFlow::Exit;
            }
        }
        DeLaPage::Renoncer => etat.attend.store(false, Ordering::SeqCst),
        DeLaPage::Console => systeme::ouvrir_lien("https://console.anthropic.com/settings/keys"),
        DeLaPage::Reparer => soin::reparer(etat),
        DeLaPage::Desinstaller { donnees, modeles } => soin::desinstaller(etat, donnees, modeles),
        DeLaPage::Webkit => {
            let fenetre = integration::fenetre();
            etat.envoyer(json!({ "type": "webkit", "presente": fenetre.presente, "commande": fenetre.commande }));
        }
        DeLaPage::OublierAncien => {
            *garde(&etat.ancien) = None;
            if let Some((emplacements, choisis)) = garde(&etat.sans_ancien).take() {
                *garde(&etat.emplacements) = emplacements;
                *garde(&etat.choisis) = choisis;
            }
            envoyer_emplacements(etat);
        }
    }
}

/// Ce que la page montre en ouvrant : le mode, la version en place, le système ; puis la machine.
fn depart(etat: &Arc<Etat>) {
    let emplacements = garde(&etat.emplacements).clone();
    let disposition = Disposition::depuis_dossier(&emplacements.programme);
    let installee = disposition
        .installation()
        .and(disposition.actuelle())
        .map(|a| a.version);
    // Une mise à jour coupée laisse son journal dans une installation qui est là : elle s'ouvre sur l'installation
    // existante (« Réparer » la finit), jamais sur une première installation. Une première installation coupée se
    // reprend par « Installer ».
    let a_finir = entretien::mise_a_jour_a_finir(&disposition).is_some();
    let interrompue = !a_finir && installation::interrompue(&emplacements.programme).is_some();
    let mode = match (&installee, etat.options.desinstaller, interrompue) {
        (_, _, true) | (None, _, false) => "installer",
        (Some(_), true, false) => "desinstaller",
        (Some(_), false, false) => "entretien",
    };
    let gardees = souvenirs::gardees(&emplacements.donnees);
    if mode == "installer" && !interrompue && !gardees && !etat.options.dossiers_donnes() {
        choisir_le_disque(etat);
    }
    let porte = crate::source::locale(&etat.options.installeur(), etat.options.paquet.as_deref())
        .and_then(|locale| crate::source::manifeste(&locale).ok())
        .map(|manifeste| manifeste.version);
    let nouvelle = installee
        .as_deref()
        .and_then(|posee| assistant::plus_recent(&etat.options, posee))
        .map(|(_, version)| version);
    let ancienne = |porte: &String| {
        let lues = installee.as_deref().and_then(Version::lire).zip(Version::lire(porte));
        lues.is_some_and(|(installee, porte)| installee.plus_recente_que(&porte))
    };
    let installation = disposition.installation();
    let fenetre = integration::fenetre();
    etat.envoyer(json!({
        "type": "depart",
        "mode": mode,
        "installee": installee,
        "porte": porte,
        "nouvelle": nouvelle,
        "plusAncien": porte.as_ref().is_some_and(ancienne),
        "aFinir": a_finir,
        "interrompue": interrompue,
        "reste": suite::lire(&disposition).map(|s| s.restants),
        "gardees": gardees,
        "bureau": emplacements.bureau.is_some(),
        "webkit": { "presente": fenetre.presente || cfg!(windows), "commande": fenetre.commande },
        "desinstaller": installation.map(|i| json!({
            "donnees": i.donnees, "modeles": i.modeles, "modelesAVous": !i.modeles_crees,
        })),
    }));
    envoyer_emplacements(etat);
    if mode == "installer" && !interrompue && etat.options.ancien.is_none() {
        let pour = etat.clone();
        etat.execution
            .spawn(async move { chercher_l_ancien(&pour, &emplacements).await });
    }
    // Les tailles ensuite : elles demandent de lire tous les fichiers.
    if let Ok(avant) = entretien::avant_desinstaller(&disposition) {
        etat.envoyer(json!({
            "type": "tailles",
            "tailleDonnees": taille_en_mots(avant.taille_donnees),
            "tailleModeles": taille_en_mots(avant.taille_modeles),
            "octetsDonnees": avant.taille_donnees,
            "octetsModeles": avant.taille_modeles,
        }));
    }
    let pour = etat.clone();
    etat.execution.spawn(async move {
        let bilan = machine::reconnaitre().await;
        let carte = memoire_carte(&bilan);
        let conseils = conseils(carte, bilan.memoire as f64);
        pour.envoyer(json!({
            "type": "machine",
            "creation": bilan.creation,
            "carte": carte.map(|octets| taille_en_mots(octets as u64)),
            "conseils": conseils.iter().map(a_l_ecran).collect::<Vec<_>>(),
        }));
        *garde(&pour.bilan) = Some(bilan);
        envoyer_emplacements(&pour);
    });
}

/// Le disque proposé, quand celui du système est presque plein et qu'un autre a la place.
fn choisir_le_disque(etat: &Etat) {
    let mut e = garde(&etat.emplacements);
    let choix = etat.options.choix(e.clone(), true);
    let besoin = crate::parcours::place(&choix, crate::parcours::POIDS_PROGRAMME, 0)
        .iter()
        .map(|disque| disque.1)
        .sum();
    let places: Vec<(PathBuf, u64)> = axolithe_machine::disques::fixes()
        .into_iter()
        .filter_map(|racine| Some((racine.clone(), machine::place_libre(&racine)?.0)))
        .collect();
    e.choisir_le_disque(besoin, &places);
}

/// L'ancienne version (en Node) de cet ordinateur, trouvée par ses raccourcis : ce qu'elle contient est montré,
/// l'utilisateur garde le choix de ne pas la reprendre.
async fn chercher_l_ancien(etat: &Arc<Etat>, emplacements: &Emplacements) {
    let raccourcis: Vec<PathBuf> = [&emplacements.bureau, &emplacements.menu]
        .into_iter()
        .flatten()
        .cloned()
        .collect();
    let trouve = tokio::task::spawn_blocking(move || crate::reprise::trouver(&raccourcis)).await;
    if let Ok(Some(ancien)) = trouve
        && etat.parcours().is_none()
        && garde(&etat.ancien).is_none()
    {
        apercu(etat, ancien).await;
        envoyer_emplacements(etat);
    }
}

/// Le sélecteur du système ; une compilation de mise au point lit la réponse dans le fichier que nomme
/// `AXOLITHE_INSTALLEUR_CHOIX` (les essais ne doivent ouvrir aucune fenêtre) : vide, rien n'est choisi.
async fn choisir(genre: Genre, initial: &str, plateforme: &str) -> Result<Option<String>, Probleme> {
    #[cfg(debug_assertions)]
    if let Some(fichier) = axolithe_core::ancien_nom::variable("AXOLITHE_INSTALLEUR_CHOIX") {
        let lu = std::fs::read_to_string(fichier).unwrap_or_default();
        return Ok(Some(lu.trim().to_string()).filter(|chemin| !chemin.is_empty()));
    }
    systeme::choisir_fichier(genre, initial, plateforme).await
}

/// La mémoire de la plus grande carte NVIDIA, en octets.
fn memoire_carte(bilan: &Bilan) -> Option<f64> {
    bilan
        .cartes
        .iter()
        .filter_map(|carte| {
            carte
                .detail
                .split(" · ")
                .next()?
                .strip_suffix(" Go")?
                .parse::<f64>()
                .ok()
        })
        .map(|go| go * f64::from(1u32 << 30))
        .reduce(f64::max)
}

/// Les modèles du catalogue conseillé qui ont une version pour cette machine, avec elle.
fn conseils(carte: Option<f64>, ram: f64) -> Vec<(Value, Value)> {
    // Un seul modèle proposé : celui qui convient à cette machine, ou aucun.
    let machine = axolithe_models::conseil::Machine { carte, ram };
    let table = axolithe_models::conseil::table();
    axolithe_models::conseil::choix(&table, machine)
        .map(|(modele, version)| (modele.clone(), version.clone()))
        .into_iter()
        .collect()
}

/// Ce que la page de l'installeur montre d'un modèle proposé, avant tout téléchargement.
fn a_l_ecran((modele, version): &Conseil) -> Value {
    let fichiers = axolithe_models::conseil::fichiers_de(version);
    let taille: f64 = fichiers
        .iter()
        .map(|(_, source)| source["size"].as_f64().unwrap_or(0.0))
        .sum();
    json!({
        "id": modele["id"],
        "nom": modele["name"],
        "vision": fichiers.iter().any(|(role, _)| *role == "projector"),
        "detail": modele["publisher"],
        "licence": modele["license"]["name"],
        "taille": taille_en_mots(taille as u64),
        "lenteur": axolithe_models::conseil::lenteur(version),
    })
}

fn envoyer_emplacements(etat: &Etat) {
    let e = garde(&etat.emplacements).clone();
    // La machine pas encore lue : Python compté, pour ne jamais annoncer trop peu.
    let creation = garde(&etat.bilan).as_ref().is_none_or(|b| b.creation.oui);
    let ancien = garde(&etat.ancien).clone();
    let mut choix = etat.options.choix(e.clone(), creation);
    choix.dictee = etat.dictee.load(Ordering::Relaxed);
    let manifeste = crate::source::locale(&etat.options.installeur(), etat.options.paquet.as_deref())
        .and_then(|s| crate::source::manifeste(&s).ok());
    // Une première installation au chemin trop long : dit tout de suite, avant « Installer ».
    let profond = Disposition::depuis_dossier(&e.programme)
        .installation()
        .is_none()
        .then(|| crate::chemins_longs::trop_profond(&e, creation, manifeste.as_ref()))
        .flatten();
    let programme = manifeste.map_or(crate::parcours::POIDS_PROGRAMME, |m| m.taille());
    let disques = crate::parcours::place(&choix, programme, ancien.as_ref().map_or(0, |(_, octets)| *octets));
    let besoin: u64 = disques.iter().map(|d| d.1).sum();
    // Le disque montré : celui qui manque de place, sinon celui des données.
    let disque_donnees = installation::disque_de(&e.donnees);
    let montre = disques
        .iter()
        .find(|d| d.1 > d.2)
        .or_else(|| disques.iter().find(|d| d.0 == disque_donnees))
        .cloned();
    let refuse = [&e.programme, &e.donnees, &e.modeles]
        .into_iter()
        .find(|dossier| !crate::sur::inscriptible(dossier));
    etat.envoyer(json!({
        "type": "emplacements",
        "programme": e.programme,
        "donnees": e.donnees,
        "modeles": e.modeles,
        "besoin": taille_en_mots(besoin),
        "dictee": taille_en_mots(crate::parcours::POIDS_DICTEE),
        "refuse": refuse,
        "profond": profond,
        "tropProfond": profond.as_ref().map(|_| Probleme::new(axolithe_core::Code::InstallationCheminTropLong).texte()),
        "disque": montre.map(|(disque, besoin_ici, libre, total)| json!({
            "nom": disque,
            "libre": taille_en_mots(libre),
            "total": taille_en_mots(total),
            "pris": 1.0 - libre as f64 / total.max(1) as f64,
            "axolithe": besoin_ici as f64 / total.max(1) as f64,
            "manque": (besoin_ici > libre).then(|| taille_en_mots(besoin_ici - libre)),
        })),
    }));
}

fn choisir_dossier(etat: &Arc<Etat>, quoi: Dossier) {
    let pour = etat.clone();
    etat.execution.spawn(async move {
        let initial = {
            let e = garde(&pour.emplacements);
            match quoi {
                Dossier::Programme => e.programme.clone(),
                Dossier::Donnees => e.donnees.clone(),
                Dossier::Modeles => e.modeles.clone(),
                Dossier::Ancien => garde(&pour.ancien).as_ref().map(|(d, _)| d.clone()).unwrap_or_default(),
            }
        };
        let choisi = choisir(
            Genre::Dossier,
            &initial.to_string_lossy(),
            axolithe_machine::detection::systeme(),
        )
        .await;
        let Ok(Some(choisi)) = choisi else {
            if quoi == Dossier::Ancien {
                pour.envoyer(json!({ "type": "apercu", "annule": true }));
            }
            return;
        };
        let choisi = PathBuf::from(choisi);
        match quoi {
            Dossier::Programme => {
                let choisis = *garde(&pour.choisis);
                garde(&pour.emplacements).choisir_programme(&choisi, choisis);
            }
            Dossier::Donnees => {
                let mut choisis = garde(&pour.choisis);
                choisis.donnees = true;
                garde(&pour.emplacements).choisir_donnees(&choisi, *choisis);
            }
            Dossier::Modeles => {
                garde(&pour.choisis).modeles = true;
                garde(&pour.emplacements).choisir_modeles(&choisi);
            }
            Dossier::Ancien => apercu(&pour, choisi).await,
        }
        envoyer_emplacements(&pour);
    });
}

/// L'ancien dossier lu à blanc : ce que la reprise prendra, avant d'installer.
async fn apercu(etat: &Arc<Etat>, ancien: PathBuf) {
    let donnees = garde(&etat.emplacements).donnees.clone();
    let lu = ancien.clone();
    let vu = tokio::task::spawn_blocking(move || {
        let cible = axolithe_core::chemins::Dossiers::depuis(donnees, None, PathBuf::new());
        axolithe_store::reprise::apercu(&lu, &cible)
    })
    .await
    .map_err(Probleme::interne)
    .and_then(|r| r);
    match vu {
        Ok(vu) => {
            let rapport = vu.rapport.json();
            let compte = |partie: &str| {
                ["reprises", "creations", "repris", "lues"]
                    .iter()
                    .find_map(|quoi| rapport["comptes"][partie][quoi].as_u64())
                    .unwrap_or(0)
            };
            let ecartes: Vec<Value> = rapport["ecartes"]
                .as_object()
                .into_iter()
                .flatten()
                .flat_map(|(partie, raisons)| {
                    raisons
                        .as_object()
                        .into_iter()
                        .flatten()
                        .map(move |(raison, n)| json!({ "partie": partie, "raison": raison, "nombre": n }))
                })
                .collect();
            {
                let mut e = garde(&etat.emplacements);
                garde(&etat.sans_ancien).get_or_insert_with(|| (e.clone(), *garde(&etat.choisis)));
                if let Some(siens) = crate::reprise::modeles_de_l_ancien(&ancien) {
                    e.modeles = siens;
                    garde(&etat.choisis).modeles = true;
                }
            }
            *garde(&etat.ancien) = Some((ancien.clone(), vu.octets));
            etat.envoyer(json!({
                "type": "apercu",
                "dossier": ancien,
                "conversations": compte("conversations"),
                "prises": compte("prises"),
                "bobines": compte("bobines"),
                "reglages": rapport["comptes"].get("reglages").is_some(),
                "ecartes": ecartes,
                "modeleConnu": vu.modele_connu,
            }));
        }
        Err(probleme) => etat.envoyer(json!({ "type": "apercu", "dossier": ancien, "erreur": probleme.texte() })),
    }
}

fn installer(etat: &Arc<Etat>, bureau: bool, dictee: bool) {
    if etat.parcours().is_some() {
        return;
    }
    let mut options = etat.options.clone();
    options.bureau = bureau;
    options.ancien = garde(&etat.ancien).as_ref().map(|(d, _)| d.clone());
    let emplacements = garde(&etat.emplacements).clone();
    let pour = etat.clone();
    etat.execution.spawn(async move {
        // La machine reconnue d'abord : sans elle, on ne sait pas si Python sert ici.
        for _ in 0..120 {
            if garde(&pour.bilan).is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        let creation = garde(&pour.bilan).as_ref().is_some_and(|b| b.creation.oui);
        // Une installation coupée se reprend avec les choix montrés à l'écran, ceux d'alors tant qu'ils n'ont pas changé.
        let mut choix = options.choix(emplacements, creation);
        if let Some(journal) = installation::interrompue(&choix.emplacements.programme) {
            choix.ancien = choix.ancien.or(journal.choix.ancien);
        }
        choix.dictee = dictee && !options.sans_moteurs;
        let provenance = match assistant::provenance(&options).await {
            Ok(provenance) => provenance,
            Err(probleme) => return pour.erreur("installer", &probleme),
        };
        let parcours = Parcours::new(choix, provenance, avis_de(&pour));
        *garde(&pour.parcours) = Some(parcours.clone());
        parcours.lancer();
        if let Some((modele, conseil)) = garde(&pour.modele_en_attente).take() {
            parcours.choisir_modele(modele, conseil);
        }
        suivre_le_parcours(&pour).await;
    });
}

fn avis_de(etat: &Arc<Etat>) -> Box<dyn Fn() + Send + Sync> {
    let pour = etat.clone();
    Box::new(move || pour.envoyer_le_parcours(false))
}

/// La dernière vue toujours dite, même entre deux envois rapprochés.
async fn suivre_le_parcours(etat: &Etat) {
    loop {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let Some(parcours) = etat.parcours() else { return };
        etat.envoyer_le_parcours(true);
        if parcours.vue().fini {
            return;
        }
    }
}

/// Ce qui restait d'une installation coupée : seulement cela, avec les choix d'alors.
fn terminer(etat: &Arc<Etat>) {
    if etat.parcours().is_some() {
        return;
    }
    let disposition = Disposition::depuis_dossier(&garde(&etat.emplacements).programme);
    let Some(suite) = suite::lire(&disposition) else {
        return etat.envoyer(json!({ "type": "rien-ne-reste" }));
    };
    let coffre = axolithe_core::coffre::ChoixCoffre::de_l_environnement();
    let Some(parcours) = Parcours::reprendre(&disposition, suite, avis_de(etat), coffre) else {
        return;
    };
    *garde(&etat.parcours) = Some(parcours.clone());
    let pour = etat.clone();
    etat.execution.spawn(async move {
        parcours.lancer();
        suivre_le_parcours(&pour).await;
    });
}

fn choisir_fichier(etat: &Arc<Etat>, quoi: Fichier) {
    let pour = etat.clone();
    etat.execution.spawn(async move {
        let genre = match quoi {
            Fichier::Modele => Genre::Modele,
            Fichier::Projecteur => Genre::Projecteur,
            Fichier::Moteur => Genre::Moteur,
        };
        let choisi = choisir(genre, "", axolithe_machine::detection::systeme()).await;
        let Ok(Some(choisi)) = choisi else { return };
        let chemin = PathBuf::from(choisi);
        if quoi == Fichier::Moteur {
            if let Some(parcours) = pour.parcours()
                && let Err(probleme) = parcours.localiser_le_moteur(chemin).await
            {
                pour.erreur("moteur", &probleme);
            }
            pour.envoyer_le_parcours(true);
            return;
        }
        let taille = std::fs::metadata(&chemin).map(|m| m.len()).unwrap_or(0);
        pour.envoyer(json!({
            "type": "fichier",
            "quoi": match quoi { Fichier::Modele => "modele", Fichier::Projecteur | Fichier::Moteur => "projecteur" },
            "chemin": chemin,
            "nom": chemin.file_name().map(|n| n.to_string_lossy().into_owned()),
            "dossier": chemin.parent().map(Path::to_path_buf),
            "taille": taille_en_mots(taille),
        }));
    });
}

fn choisir_modele(etat: &Arc<Etat>, modele: ModeleVoulu) {
    let conseil = match &modele {
        ModeleVoulu::Conseille { id } => {
            let bilan = garde(&etat.bilan);
            bilan.as_ref().and_then(|bilan| {
                conseils(memoire_carte(bilan), bilan.memoire as f64)
                    .into_iter()
                    .find(|(m, _)| m["id"].as_str() == Some(id.as_str()))
            })
        }
        ModeleVoulu::Fichier { .. } | ModeleVoulu::EnLigne | ModeleVoulu::PlusTard => None,
    };
    match etat.parcours() {
        Some(parcours) => {
            let _entre = etat.execution.enter();
            parcours.choisir_modele(modele, conseil);
        }
        None => *garde(&etat.modele_en_attente) = Some((modele, conseil)),
    }
}

type Tache = std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), Probleme>> + Send>>;

/// Une action sur l'Axolithe installé (ses modèles en ligne), puis l'état des comptes redit à la page.
fn avec_axolithe(
    etat: &Arc<Etat>,
    faire: impl FnOnce(Arc<crate::configuration::Axolithe>, Arc<Etat>) -> Tache + Send + 'static,
) {
    let pour = etat.clone();
    etat.execution.spawn(async move {
        let mut parcours = pour.parcours();
        for _ in 0..120 {
            if parcours.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
            parcours = pour.parcours();
        }
        let Some(parcours) = parcours else { return };
        let axolithe = match parcours.axolithe().await {
            Ok(axolithe) => axolithe,
            Err(probleme) => return pour.erreur("en-ligne", &probleme),
        };
        if let Err(probleme) = faire(axolithe.clone(), pour.clone()).await {
            pour.erreur("en-ligne", &probleme);
        }
        envoyer_en_ligne(&pour, &axolithe).await;
    });
}

async fn envoyer_en_ligne(etat: &Etat, axolithe: &crate::configuration::Axolithe) {
    let distants = axolithe.distants().await;
    let chatgpt = distants.modele.chatgpt.statut().await.unwrap_or(Value::Null);
    let openrouter = distants.openrouter.statut();
    let a_une_cle = |nom: &'static str| async move {
        distants
            .connexions
            .du_fournisseur(nom)
            .await
            .ok()
            .flatten()
            .is_some_and(|c| !c.cle.is_empty())
    };
    let actif = distants.modele.connexion().map(|c| c.connexion.champs.preset.clone());
    etat.envoyer(json!({
        "type": "en-ligne",
        "chatgpt": chatgpt,
        "openrouter": { "connected": a_une_cle("openrouter").await, "pending": openrouter["pending"], "error": openrouter["error"] },
        "claude": { "connected": a_une_cle("claude").await },
        "actif": actif,
        "presets": axolithe_distants::connexions::presets_json(),
    }));
}

/// Une connexion dans le navigateur (ChatGPT, OpenRouter), suivie jusqu'au bout ; le compte associé au chat alors.
fn connecter(etat: &Arc<Etat>, service: Service) {
    avec_axolithe(etat, move |axolithe, etat| {
        Box::pin(async move {
            let distants = axolithe.distants().await;
            let page = match service {
                Service::Chatgpt => distants.modele.chatgpt.se_connecter().await?,
                Service::Openrouter => distants.openrouter.commencer().await?,
                Service::Claude => return Ok(()),
            };
            let adresse = page["url"].as_str().map(str::to_string);
            *garde(&etat.page_de_connexion) = adresse.clone();
            etat.envoyer(json!({ "type": "connexion", "service": service.nom(), "url": adresse }));
            envoyer_en_ligne(&etat, &axolithe).await;
            loop {
                tokio::time::sleep(Duration::from_millis(800)).await;
                let attend = match service {
                    Service::Chatgpt => distants.modele.chatgpt.statut().await?["pending"] == true,
                    Service::Openrouter => distants.openrouter.statut()["pending"] == true,
                    Service::Claude => false,
                };
                if !attend {
                    break;
                }
            }
            let associe = distants.associer(service.nom(), None).await;
            if let Err(probleme) = associe {
                tracing::info!("compte {} non associé : {probleme}", service.nom());
            }
            Ok(())
        })
    });
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn sans_carte_l_installeur_dit_la_lenteur_avec_le_modele_propose() {
        let montre = |carte: Option<f64>| {
            conseils(carte, 32.0 * f64::from(1u32 << 30))
                .iter()
                .map(a_l_ecran)
                .next()
                .unwrap()
        };
        assert_eq!(montre(Some(24.0 * f64::from(1u32 << 30)))["lenteur"], Value::Null);
        assert_eq!(
            montre(None)["lenteur"],
            json!("Sans carte graphique adaptée, la première réponse peut prendre plusieurs minutes.")
        );
    }
}
