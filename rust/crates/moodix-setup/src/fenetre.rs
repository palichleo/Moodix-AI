//! La fenêtre de l'installeur : la page `interface/installeur.html` (le dessin) dans une vue web (wry : WebView2,
//! WebKitGTK, WebKit), 900 × 600, sans barre du système. La page dit ce que l'utilisateur fait
//! (`window.ipc.postMessage`, un `DeLaPage`) ; ce fichier fait le travail par la bibliothèque et lui répond
//! (`installeur.recevoir(...)`). Le dessin peut changer sans toucher à la logique, et l'inverse.

use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use moodix_core::Probleme;
use moodix_machine::systeme::{self, Genre};
use serde::Deserialize;
use serde_json::{Value, json};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Window, WindowBuilder};
use wry::http::{Request, Response};
use wry::{WebContext, WebView, WebViewBuilder};

use crate::assistant::{self, Options};
use crate::disposition::Disposition;
use crate::emplacements::{Choisis, Emplacements};
use crate::installation::{self, Travail};
use crate::machine::{self, Bilan};
use crate::parcours::{ModeleVoulu, Parcours};
use crate::{entretien, integration, taille_en_mots};

const PAGE: &str = include_str!("../interface/installeur.html");
const INTER: &[u8] = include_bytes!("../interface/polices/inter-latin-wght-normal.woff2");
const INTER_EXT: &[u8] = include_bytes!("../interface/polices/inter-latin-ext-wght-normal.woff2");
const MONO: &[u8] = include_bytes!("../../../../public/fonts/JetBrainsMono-Variable.ttf");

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
    /// Attendre que Moodix soit fermé, puis le dire.
    AttendreFermeture,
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
}

struct Etat {
    options: Options,
    emplacements: Mutex<Emplacements>,
    /// Les dossiers que l'utilisateur a choisis lui-même : ils ne suivent plus celui du programme.
    choisis: Mutex<Choisis>,
    bilan: Mutex<Option<Bilan>>,
    ancien: Mutex<Option<(PathBuf, u64)>>,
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

    fn erreur(&self, probleme: &Probleme) {
        self.envoyer(json!({ "type": "erreur", "texte": probleme.texte() }));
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
            self.envoyer(json!({ "type": "parcours", "vue": parcours.vue() }));
        }
    }
}

fn reponse(octets: Cow<'static, [u8]>, genre: &str) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .header("Content-Type", genre)
        .body(octets.clone())
        .unwrap_or_else(|_| Response::new(octets))
}

/// La page et ses polices, servies par la fenêtre elle-même (rien du réseau).
fn servir(requete: &Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    match requete.uri().path() {
        "/polices/inter-latin.woff2" => reponse(Cow::Borrowed(INTER), "font/woff2"),
        "/polices/inter-latin-ext.woff2" => reponse(Cow::Borrowed(INTER_EXT), "font/woff2"),
        "/polices/jetbrains-mono.ttf" => reponse(Cow::Borrowed(MONO), "font/ttf"),
        _ => reponse(Cow::Borrowed(PAGE.as_bytes()), "text/html; charset=utf-8"),
    }
}

pub fn lancer(options: Options) -> ExitCode {
    match ouvrir(options) {
        Ok(()) => ExitCode::SUCCESS,
        Err(texte) => {
            eprintln!("{texte}");
            ExitCode::FAILURE
        }
    }
}

fn construire(
    fenetre: &Window,
    contexte: &mut WebContext,
    proxy: EventLoopProxy<Message>,
) -> Result<WebView, wry::Error> {
    let constructeur = WebViewBuilder::new_with_web_context(contexte)
        .with_custom_protocol("moodix".into(), move |_, requete| servir(&requete))
        .with_url("moodix://localhost/")
        .with_background_color((14, 14, 16, 255))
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

/// Une compilation de mise au point peut voiler sa fenêtre (`MOODIX_INSTALLEUR_VOILE=1`, Windows) : à sa place, composée
/// par le système, jamais montrée ni mise devant. Les essais la conduisent sans gêner l'utilisateur. (Une position hors de
/// l'écran est ignorée par Windows : la fenêtre apparaissait.)
#[cfg(all(windows, debug_assertions))]
fn voilee() -> bool {
    std::env::var("MOODIX_INSTALLEUR_VOILE").as_deref() == Ok("1")
}

/// L'icône de Moodix dans la barre des tâches : celle que porte le programme (build.rs). Absente, rien ne change.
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
    let boucle = EventLoopBuilder::<Message>::with_user_event().build();
    let constructeur = avec_icone(
        WindowBuilder::new()
            .with_title("Installer Moodix")
            .with_inner_size(LogicalSize::new(900.0, 600.0))
            .with_resizable(false)
            .with_decorations(false),
    );
    #[cfg(all(windows, debug_assertions))]
    let constructeur = if voilee() {
        use tao::platform::windows::WindowBuilderExtWindows;
        constructeur
            .with_visible(false)
            .with_focused(false)
            .with_focusable(false)
            .with_skip_taskbar(true)
    } else {
        constructeur
    };
    let fenetre = constructeur.build(&boucle).map_err(|e| e.to_string())?;
    #[cfg(all(windows, debug_assertions))]
    if voilee() {
        use tao::platform::windows::WindowExtWindows;
        if moodix_machine::ecran::voiler(fenetre.hwnd()) {
            fenetre.set_visible(true);
        }
    }
    let proxy = boucle.create_proxy();
    // Ce que la vue garde va dans les fichiers de passage : sinon un dossier « ….exe.WebView2 » apparaît à côté de
    // l'installeur, sur le Bureau ou dans les téléchargements de l'utilisateur.
    let mut contexte = WebContext::new(Some(emplacements.temporaire.join("moodix-installeur")));
    let vue = construire(&fenetre, &mut contexte, proxy.clone()).map_err(|e| e.to_string())?;
    let execution = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    let etat = Arc::new(Etat {
        ancien: Mutex::new(None),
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
    boucle.run(move |evenement, _, controle| {
        *controle = ControlFlow::Wait;
        #[allow(
            clippy::wildcard_enum_match_arm,
            reason = "tao a beaucoup d'événements, et en ajoute : trois seulement servent ici"
        )]
        match evenement {
            Event::UserEvent(Message::Envoyer(valeur)) => {
                let _ = vue.evaluate_script(&format!("window.installeur && installeur.recevoir({valeur})"));
            }
            Event::UserEvent(Message::Page(texte)) => match serde_json::from_str::<DeLaPage>(&texte) {
                Ok(message) => recevoir(&etat, &fenetre, message, controle),
                Err(erreur) => tracing::warn!("message de la page illisible : {erreur}"),
            },
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => fermer(&etat, controle),
            _ => {}
        }
    })
}

/// Fermer la fenêtre pendant une installation l'annule : rien n'est laissé à moitié.
fn fermer(etat: &Arc<Etat>, controle: &mut ControlFlow) {
    if let Some(parcours) = etat.parcours()
        && !parcours.vue().fini
    {
        etat.execution.block_on(parcours.annuler());
    }
    *controle = ControlFlow::Exit;
}

fn recevoir(etat: &Arc<Etat>, fenetre: &Window, message: DeLaPage, controle: &mut ControlFlow) {
    match message {
        DeLaPage::Pret => {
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
        DeLaPage::EnLigne => avec_moodix(etat, |_, _| Box::pin(async { Ok(()) })),
        DeLaPage::Connecter { service } => connecter(etat, service),
        DeLaPage::Rouvrir => {
            let faux = moodix_distants::adresses::Adresses::du_lancement()
                != moodix_distants::adresses::Adresses::officielles();
            if let Some(page) = garde(&etat.page_de_connexion).clone()
                && !faux
            {
                systeme::ouvrir_lien(&page);
            }
        }
        DeLaPage::AnnulerConnexion { service } => avec_moodix(etat, move |moodix, _| {
            Box::pin(async move {
                let distants = moodix.distants().await;
                match service {
                    Service::Chatgpt => distants.modele.chatgpt.annuler_la_connexion(),
                    Service::Openrouter => distants.openrouter.annuler(),
                    Service::Claude => {}
                }
                Ok(())
            })
        }),
        DeLaPage::Deconnecter { service } => avec_moodix(etat, move |moodix, _| {
            Box::pin(async move {
                let distants = moodix.distants().await;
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
        DeLaPage::CleClaude { cle } => avec_moodix(etat, move |moodix, etat| {
            Box::pin(async move {
                match moodix.distants().await.associer("claude", Some(&cle)).await {
                    Ok(_) => etat.envoyer(json!({ "type": "cle-claude", "ok": true })),
                    Err(probleme) => etat.envoyer(json!({
                        "type": "cle-claude", "ok": false, "texte": probleme.texte(),
                        "refusee": matches!(probleme.code, moodix_core::Code::ClaudeCleRefusee | moodix_core::Code::DistantCleRefusee),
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
        } => avec_moodix(etat, move |moodix, etat| {
            Box::pin(async move {
                let distants = moodix.distants().await;
                let nom = moodix_distants::connexions::preset_de(&preset)
                    .filter(|p| p.id != "custom")
                    .map_or_else(|| moodix_distants::connexions::hote_de(&adresse), |p| p.nom.to_string());
                let mut saisie = json!({
                    "preset": preset, "name": nom, "baseUrl": adresse, "model": modele, "vision": vision,
                });
                if !cle.is_empty() {
                    saisie["key"] = json!(cle);
                }
                let fait = async {
                    let gardee = distants.connexions.garder(&saisie).await?;
                    let id = moodix_distants::connexions::id_donne(gardee.get("id"))?;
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
        DeLaPage::Ouvrir => {
            let lanceur = Disposition::depuis_dossier(&garde(&etat.emplacements).programme).lanceur();
            if let Some(parcours) = etat.parcours() {
                // La base relâchée avant que Moodix ne l'ouvre.
                etat.execution.block_on(async { drop(parcours) });
                *garde(&etat.parcours) = None;
            }
            let _ = std::process::Command::new(lanceur).spawn();
            *controle = ControlFlow::Exit;
        }
        DeLaPage::Console => systeme::ouvrir_lien("https://console.anthropic.com/settings/keys"),
        DeLaPage::Reparer => reparer(etat),
        DeLaPage::Desinstaller { donnees, modeles } => desinstaller(etat, donnees, modeles),
        DeLaPage::Webkit => {
            let fenetre = integration::fenetre();
            etat.envoyer(json!({ "type": "webkit", "presente": fenetre.presente, "commande": fenetre.commande }));
        }
        DeLaPage::AttendreFermeture => attendre_fermeture(etat),
        DeLaPage::OublierAncien => {
            *garde(&etat.ancien) = None;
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
    let installation = disposition.installation();
    let nouvelle = installee
        .as_deref()
        .and_then(|posee| assistant::plus_recent(&etat.options, posee))
        .map(|(_, version)| version);
    let fenetre = integration::fenetre();
    etat.envoyer(json!({
        "type": "depart",
        "mode": mode,
        "systeme": std::env::consts::OS,
        "installee": installee,
        "aFinir": a_finir,
        "ouvert": entretien::moodix_ouvert(&emplacements.donnees),
        "bureau": emplacements.bureau.is_some(),
        "webkit": { "presente": fenetre.presente, "commande": fenetre.commande },
        "nouvelle": nouvelle,
        "desinstaller": installation.map(|i| json!({
            "donnees": i.donnees, "modeles": i.modeles, "modelesAVous": !i.modeles_crees,
        })),
    }));
    envoyer_emplacements(etat);
    // Les tailles ensuite : elles demandent de lire tous les fichiers.
    if let Ok(avant) = entretien::avant_desinstaller(&disposition) {
        etat.envoyer(json!({
            "type": "tailles",
            "tailleDonnees": taille_en_mots(avant.taille_donnees),
            "tailleModeles": taille_en_mots(avant.taille_modeles),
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
            "conseils": conseils.iter().map(|(modele, version)| {
                let taille: f64 = moodix_models::conseil::fichiers_de(version)
                    .iter()
                    .map(|(_, source)| source["size"].as_f64().unwrap_or(0.0))
                    .sum();
                json!({
                    "id": modele["id"],
                    "nom": modele["name"],
                    "vision": moodix_models::conseil::fichiers_de(version).iter().any(|(role, _)| *role == "projector"),
                    "detail": modele["publisher"],
                    "taille": taille_en_mots(taille as u64),
                })
            }).collect::<Vec<_>>(),
        }));
        *garde(&pour.bilan) = Some(bilan);
        envoyer_emplacements(&pour);
    });
}

/// Le sélecteur du système ; une compilation de mise au point lit la réponse dans le fichier que nomme
/// `MOODIX_INSTALLEUR_CHOIX` (les essais ne doivent ouvrir aucune fenêtre) : vide, rien n'est choisi.
async fn choisir(genre: Genre, initial: &str, plateforme: &str) -> Result<Option<String>, Probleme> {
    #[cfg(debug_assertions)]
    if let Some(fichier) = std::env::var_os("MOODIX_INSTALLEUR_CHOIX") {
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
    let machine = moodix_models::conseil::Machine { carte, ram };
    moodix_models::conseil::table()
        .into_iter()
        .filter_map(|modele| {
            let version = moodix_models::conseil::choisir_version(&modele, machine)?.clone();
            Some((modele, version))
        })
        .collect()
}

fn envoyer_emplacements(etat: &Etat) {
    let e = garde(&etat.emplacements).clone();
    // La machine pas encore lue : Python compté, pour ne jamais annoncer trop peu.
    let creation = garde(&etat.bilan).as_ref().is_none_or(|b| b.creation.oui);
    let ancien = garde(&etat.ancien).clone();
    let mut choix = etat.options.choix(e.clone(), creation);
    choix.dictee = etat.dictee.load(Ordering::Relaxed);
    let programme = crate::source::locale(&etat.options.installeur(), etat.options.paquet.as_deref())
        .and_then(|s| crate::source::manifeste(&s).ok())
        .map_or(crate::parcours::POIDS_PROGRAMME, |m| m.taille());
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
        "refuse": refuse,
        "disque": montre.map(|(disque, besoin_ici, libre, total)| json!({
            "nom": disque,
            "libre": taille_en_mots(libre),
            "total": taille_en_mots(total),
            "pris": 1.0 - libre as f64 / total.max(1) as f64,
            "moodix": besoin_ici as f64 / total.max(1) as f64,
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
            moodix_machine::detection::systeme(),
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
        let cible = moodix_core::chemins::Dossiers::depuis(donnees, None, PathBuf::new());
        moodix_store::reprise::apercu(&lu, &cible)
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
        let mut choix = installation::interrompue(&emplacements.programme)
            .map(|journal| journal.choix)
            .unwrap_or_else(|| options.choix(emplacements, creation));
        choix.dictee = dictee && !options.sans_moteurs;
        let provenance = match assistant::provenance(&options).await {
            Ok(provenance) => provenance,
            Err(probleme) => return pour.erreur(&probleme),
        };
        let avis = {
            let pour = pour.clone();
            Box::new(move || pour.envoyer_le_parcours(false)) as Box<dyn Fn() + Send + Sync>
        };
        let parcours = Parcours::new(choix, provenance, avis);
        *garde(&pour.parcours) = Some(parcours.clone());
        parcours.lancer();
        if let Some((modele, conseil)) = garde(&pour.modele_en_attente).take() {
            parcours.choisir_modele(modele, conseil);
        }
        // La dernière vue toujours dite, même entre deux envois rapprochés.
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let Some(parcours) = pour.parcours() else { return };
            pour.envoyer_le_parcours(true);
            if parcours.vue().fini {
                return;
            }
        }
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
        let choisi = choisir(genre, "", moodix_machine::detection::systeme()).await;
        let Ok(Some(choisi)) = choisi else { return };
        let chemin = PathBuf::from(choisi);
        if quoi == Fichier::Moteur {
            if let Some(parcours) = pour.parcours()
                && let Err(probleme) = parcours.localiser_le_moteur(chemin).await
            {
                pour.erreur(&probleme);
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

/// Une action sur le Moodix installé (ses modèles en ligne), puis l'état des comptes redit à la page.
fn avec_moodix(
    etat: &Arc<Etat>,
    faire: impl FnOnce(Arc<crate::configuration::Moodix>, Arc<Etat>) -> Tache + Send + 'static,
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
        let moodix = match parcours.moodix().await {
            Ok(moodix) => moodix,
            Err(probleme) => return pour.erreur(&probleme),
        };
        if let Err(probleme) = faire(moodix.clone(), pour.clone()).await {
            pour.erreur(&probleme);
        }
        envoyer_en_ligne(&pour, &moodix).await;
    });
}

async fn envoyer_en_ligne(etat: &Etat, moodix: &crate::configuration::Moodix) {
    let distants = moodix.distants().await;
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
        "presets": moodix_distants::connexions::presets_json(),
    }));
}

/// Une connexion dans le navigateur (ChatGPT, OpenRouter), suivie jusqu'au bout ; le compte associé au chat alors.
fn connecter(etat: &Arc<Etat>, service: Service) {
    avec_moodix(etat, move |moodix, etat| {
        Box::pin(async move {
            let distants = moodix.distants().await;
            let page = match service {
                Service::Chatgpt => distants.modele.chatgpt.se_connecter().await?,
                Service::Openrouter => distants.openrouter.commencer().await?,
                Service::Claude => return Ok(()),
            };
            let adresse = page["url"].as_str().map(str::to_string);
            *garde(&etat.page_de_connexion) = adresse.clone();
            etat.envoyer(json!({ "type": "connexion", "service": service.nom(), "url": adresse }));
            envoyer_en_ligne(&etat, &moodix).await;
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

/// Moodix encore ouvert : redit chaque seconde, jusqu'à sa fermeture.
fn attendre_fermeture(etat: &Arc<Etat>) {
    let pour = etat.clone();
    etat.execution.spawn(async move {
        let donnees = garde(&pour.emplacements).donnees.clone();
        while entretien::moodix_ouvert(&donnees) {
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        pour.envoyer(json!({ "type": "ferme" }));
    });
}

/// Moodix tourne sur ces données au moment du clic : l'écran « Fermez Moodix pour continuer » le dit, et `action` se
/// refera d'elle-même à sa fermeture (la page). Vrai s'il tourne.
async fn moodix_ouvert(etat: &Arc<Etat>, action: &str) -> bool {
    let donnees = garde(&etat.emplacements).donnees.clone();
    let ouvert = tokio::task::spawn_blocking(move || entretien::moodix_ouvert(&donnees))
        .await
        .unwrap_or(false);
    if ouvert {
        etat.envoyer(json!({ "type": "ouvert", "action": action }));
    }
    ouvert
}

fn reparer(etat: &Arc<Etat>) {
    let pour = etat.clone();
    etat.execution.spawn(async move {
        if moodix_ouvert(&pour, "reparer").await {
            return;
        }
        let (disposition, temporaire) = {
            let e = garde(&pour.emplacements);
            (Disposition::depuis_dossier(&e.programme), e.temporaire.clone())
        };
        let version = disposition.actuelle().map(|a| a.version).unwrap_or_default();
        // Une mise à jour coupée : finie par le paquet de sa version s'il est là, sinon défaite avant de réparer.
        let a_finir = entretien::mise_a_jour_a_finir(&disposition);
        let a_poser = assistant::plus_recent(&pour.options, &version)
            .map(|(paquet, _)| paquet)
            .or_else(|| {
                let journal = a_finir.as_ref()?;
                let locale = crate::source::locale(&pour.options.installeur(), pour.options.paquet.as_deref());
                entretien::paquet_pour_finir(journal, locale)
            });
        if let Some(paquet) = a_poser {
            match entretien::mettre_a_jour(&disposition, paquet).await {
                Ok(version) => pour.envoyer(json!({ "type": "mis-a-jour", "version": version })),
                Err(probleme) => pour.erreur(&probleme),
            }
            return;
        }
        if let Some(journal) = &a_finir {
            let restes = entretien::abandonner_la_mise_a_jour(&disposition, journal);
            if !restes.is_empty() {
                tracing::warn!("mise à jour coupée défaite, des restes : {restes:?}");
            }
        }
        let version = disposition.actuelle().map(|a| a.version).unwrap_or_default();
        let locale = assistant::source_pour_reparer(&pour.options, &version, &temporaire).await;
        let fait = tokio::task::spawn_blocking(move || {
            let fait = entretien::reparer(&disposition, locale.as_ref(), |_, _| {});
            assistant::oublier_le_telechargement(locale.as_ref(), &temporaire);
            fait
        })
        .await
        .map_err(Probleme::interne)
        .and_then(|r| r);
        match fait {
            Ok(fait) => pour.envoyer(json!({ "type": "repare", "verifies": fait.verifies, "remis": fait.remis.len() })),
            Err(probleme) => pour.erreur(&probleme),
        }
    });
}

fn desinstaller(etat: &Arc<Etat>, donnees: bool, modeles: bool) {
    let pour = etat.clone();
    etat.execution.spawn_blocking(move || {
        let donnees_de_moodix = garde(&pour.emplacements).donnees.clone();
        if entretien::moodix_ouvert(&donnees_de_moodix) {
            pour.envoyer(json!({ "type": "ouvert", "action": "desinstaller" }));
            return;
        }
        let disposition = Disposition::depuis_dossier(&garde(&pour.emplacements).programme);
        match entretien::desinstaller(&disposition, donnees, modeles) {
            Ok(fait) => {
                if let Some(original) = &pour.options.depuis_copie {
                    entretien::effacer_l_installeur(original);
                }
                pour.envoyer(json!({ "type": "desinstalle", "restes": fait.restes }));
            }
            Err(probleme) => pour.erreur(&probleme),
        }
    });
}
