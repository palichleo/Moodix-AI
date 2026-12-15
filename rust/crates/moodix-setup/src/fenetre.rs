//! La fenêtre de l'installeur : la page `interface/installeur.html` (le dessin de la maquette) dans une vue web
//! (wry : WebView2, WebKitGTK, WebKit), sans barre du système. La page dit ce que l'utilisateur fait
//! (`window.ipc.postMessage`) ; ce fichier fait le travail par la bibliothèque et lui répond
//! (`installeur.recevoir(...)`). Le dessin peut changer sans toucher à la logique, et l'inverse.

use std::borrow::Cow;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use moodix_core::{Code, Probleme};
use serde_json::{Value, json};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Window, WindowBuilder};
use wry::http::{Request, Response};
use wry::{WebView, WebViewBuilder};

use crate::assistant::{self, Options};
use crate::disposition::Disposition;
use crate::emplacements::Emplacements;
use crate::installation::{self, EtatTravail, Suivi, Travail};
use crate::machine::{self, Bilan};
use crate::source;
use crate::{entretien, taille_en_mots};

const PAGE: &str = include_str!("../interface/installeur.html");
const JOST: &[u8] = include_bytes!("../../../../public/fonts/Jost-latin.woff2");
const JOST_EXT: &[u8] = include_bytes!("../../../../public/fonts/Jost-latin-ext.woff2");
const MONO: &[u8] = include_bytes!("../../../../public/fonts/JetBrainsMono-Variable.ttf");

/// Ce qui passe par la boucle de la fenêtre.
enum Message {
    /// Un message de la page.
    Page(String),
    /// Une réponse pour la page.
    Envoyer(Value),
}

/// Ce que la fenêtre garde entre deux messages.
struct Etat {
    options: Options,
    emplacements: Mutex<Emplacements>,
    bilan: Mutex<Option<Bilan>>,
    ancien: Mutex<Option<PathBuf>>,
    arret: Arc<AtomicBool>,
    proxy: EventLoopProxy<Message>,
    execution: tokio::runtime::Runtime,
    occupe: AtomicBool,
}

fn garde<T>(verrou: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Etat {
    fn envoyer(&self, message: Value) {
        let _ = self.proxy.send_event(Message::Envoyer(message));
    }
}

/// Le suivi de l'installation, dit à la page (dix fois par seconde au plus pour un même travail).
struct SuiviFenetre {
    etat: Arc<Etat>,
    dernier: Mutex<Option<(Travail, Instant)>>,
}

impl Suivi for SuiviFenetre {
    fn dire(&self, travail: Travail, etat: EtatTravail) {
        if matches!(etat, EtatTravail::EnCours { .. }) {
            let mut dernier = garde(&self.dernier);
            if dernier.is_some_and(|(t, quand)| t == travail && quand.elapsed() < Duration::from_millis(100)) {
                return;
            }
            *dernier = Some((travail, Instant::now()));
        }
        self.etat
            .envoyer(json!({ "type": "travail", "travail": travail, "etat": etat }));
    }

    fn arrete(&self) -> bool {
        self.etat.arret.load(Ordering::Relaxed)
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
        "/fonts/Jost-latin.woff2" => reponse(Cow::Borrowed(JOST), "font/woff2"),
        "/fonts/Jost-latin-ext.woff2" => reponse(Cow::Borrowed(JOST_EXT), "font/woff2"),
        "/fonts/JetBrainsMono-Variable.ttf" => reponse(Cow::Borrowed(MONO), "font/ttf"),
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

fn construire(fenetre: &Window, proxy: EventLoopProxy<Message>) -> Result<WebView, wry::Error> {
    let constructeur = WebViewBuilder::new()
        .with_custom_protocol("moodix".into(), move |_, requete| servir(&requete))
        .with_url("moodix://localhost/")
        .with_background_color((12, 11, 14, 255))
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

fn ouvrir(options: Options) -> Result<(), String> {
    let emplacements = options.emplacements().map_err(|p| p.texte())?;
    let boucle = EventLoopBuilder::<Message>::with_user_event().build();
    let fenetre = WindowBuilder::new()
        .with_title("Installer Moodix")
        .with_inner_size(LogicalSize::new(880.0, 580.0))
        .with_resizable(false)
        .with_decorations(false)
        .build(&boucle)
        .map_err(|e| e.to_string())?;
    let proxy = boucle.create_proxy();
    let vue = construire(&fenetre, proxy.clone()).map_err(|e| e.to_string())?;
    let execution = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    let etat = Arc::new(Etat {
        ancien: Mutex::new(options.ancien.clone()),
        options,
        emplacements: Mutex::new(emplacements),
        bilan: Mutex::new(None),
        arret: Arc::new(AtomicBool::new(false)),
        proxy,
        execution,
        occupe: AtomicBool::new(false),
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
            Event::UserEvent(Message::Page(texte)) => recevoir(&etat, &fenetre, &texte, controle),
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                etat.arret.store(true, Ordering::Relaxed);
                *controle = ControlFlow::Exit;
            }
            _ => {}
        }
    })
}

/// Un message de la page.
fn recevoir(etat: &Arc<Etat>, fenetre: &Window, texte: &str, controle: &mut ControlFlow) {
    let Ok(message) = serde_json::from_str::<Value>(texte) else {
        return;
    };
    let genre = message["type"].as_str().unwrap_or_default();
    match genre {
        "deplacer" => {
            let _ = fenetre.drag_window();
        }
        "reduire" => fenetre.set_minimized(true),
        "fermer" => {
            etat.arret.store(true, Ordering::Relaxed);
            *controle = ControlFlow::Exit;
        }
        "pret" => depart(etat),
        "choisir" => choisir(etat, message["quoi"].as_str().unwrap_or_default().to_string()),
        "installer" => installer(etat, &message, None),
        "mettre-a-jour" => {
            let installation = Disposition::depuis_dossier(&garde(&etat.emplacements).programme).installation();
            installer(etat, &message, installation.map(|i| entretien::choix_de(&i)));
        }
        "annuler" => etat.arret.store(true, Ordering::Relaxed),
        "annuler-interrompue" => {
            let programme = garde(&etat.emplacements).programme.clone();
            let restes = installation::annuler_interrompue(&programme);
            etat.envoyer(json!({ "type": "annulee", "restes": restes }));
        }
        "reparer" => reparer(etat),
        "desinstaller" => desinstaller(etat, message["donnees"] == true, message["modeles"] == true),
        "ouvrir" => {
            let lanceur = Disposition::depuis_dossier(&garde(&etat.emplacements).programme).lanceur();
            let _ = std::process::Command::new(lanceur).spawn();
            *controle = ControlFlow::Exit;
        }
        _ => {}
    }
}

/// Ce que la page montre en ouvrant : le mode, le paquet, les emplacements ; puis la machine, quand elle est lue.
fn depart(etat: &Arc<Etat>) {
    let emplacements = garde(&etat.emplacements).clone();
    let disposition = Disposition::depuis_dossier(&emplacements.programme);
    let paquet = source::locale(&etat.options.installeur(), etat.options.paquet.as_deref())
        .and_then(|s| source::manifeste(&s).ok());
    let installee = disposition.actuelle().map(|a| a.version);
    let interrompue = installation::interrompue(&emplacements.programme).is_some();
    let mode = if interrompue {
        "interrompue"
    } else if installee.is_some() && disposition.installation().is_some() {
        if etat.options.desinstaller {
            "desinstaller"
        } else {
            "entretien"
        }
    } else {
        "installer"
    };
    let plus_recent = match (&paquet, &installee) {
        (Some(p), Some(i)) => p
            .version()
            .zip(crate::version::Version::lire(i))
            .is_some_and(|(p, i)| p.plus_recente_que(&i)),
        (Some(_) | None, None) | (None, Some(_)) => false,
    };
    let avant = entretien::avant_desinstaller(&disposition).ok();
    etat.envoyer(json!({
        "type": "depart",
        "mode": mode,
        "systeme": std::env::consts::OS,
        "paquet": paquet.as_ref().map(|p| json!({ "version": p.version, "taille": taille_en_mots(p.taille()) })),
        "installee": installee,
        "moteurs": !etat.options.sans_moteurs,
        "plusRecent": plus_recent,
        "desinstaller": avant.map(|a| json!({
            "programme": a.programme, "tailleProgramme": taille_en_mots(a.taille_programme),
            "donnees": a.donnees, "tailleDonnees": taille_en_mots(a.taille_donnees),
            "modeles": a.modeles, "tailleModeles": taille_en_mots(a.taille_modeles),
            "modelesAVous": a.modeles_a_vous,
        })),
    }));
    envoyer_emplacements(etat);
    let pour_la_machine = etat.clone();
    etat.execution.spawn(async move {
        let bilan = machine::reconnaitre().await;
        let vue = json!({
            "type": "machine",
            "systeme": bilan.systeme,
            // La mémoire comme on la nomme : « 32 Go ».
            "memoire": format!("{} Go", (bilan.memoire as f64 / f64::from(1u32 << 30)).round()),
            "cartes": bilan.cartes,
            "chat": bilan.chat,
            "creation": bilan.creation,
            "fenetre": bilan.fenetre,
            "python": taille_en_mots(bilan.python_place),
        });
        *garde(&pour_la_machine.bilan) = Some(bilan);
        pour_la_machine.envoyer(vue);
    });
}

fn envoyer_emplacements(etat: &Etat) {
    let e = garde(&etat.emplacements).clone();
    let ancien = garde(&etat.ancien).clone();
    let disque = |chemin: &std::path::Path| {
        machine::place_libre(chemin).map(|(libre, total)| {
            json!({
                "disque": installation::disque_de(chemin),
                "libre": taille_en_mots(libre),
                "total": taille_en_mots(total),
                "part": 1.0 - libre as f64 / total.max(1) as f64,
            })
        })
    };
    etat.envoyer(json!({
        "type": "emplacements",
        "programme": e.programme,
        "donnees": e.donnees,
        "modeles": e.modeles,
        "disqueModeles": disque(&e.modeles),
        "disqueProgramme": disque(&e.programme),
        "bureau": e.bureau.is_some(),
        "ancien": ancien,
    }));
}

fn choisir(etat: &Arc<Etat>, quoi: String) {
    let pour = etat.clone();
    etat.execution.spawn(async move {
        let initial = {
            let e = garde(&pour.emplacements);
            match quoi.as_str() {
                "donnees" => e.donnees.clone(),
                "modeles" => e.modeles.clone(),
                "programme" => e.programme.clone(),
                _ => PathBuf::new(),
            }
        };
        let choisi = moodix_machine::systeme::choisir_fichier(
            moodix_machine::systeme::Genre::Dossier,
            &initial.to_string_lossy(),
            moodix_machine::detection::systeme(),
        )
        .await;
        let Ok(Some(choisi)) = choisi else { return };
        let choisi = PathBuf::from(choisi);
        {
            let mut e = garde(&pour.emplacements);
            match quoi.as_str() {
                "donnees" => {
                    let modeles_suivent = e.modeles == e.donnees.join("models");
                    e.donnees = choisi.join("Moodix");
                    if modeles_suivent {
                        e.modeles = e.donnees.join("models");
                    }
                }
                "modeles" => e.modeles = choisi,
                "programme" => e.programme = choisi.join("Moodix"),
                "ancien" => {
                    if !crate::reprise::ressemble_a_un_ancien(&choisi) {
                        pour.envoyer(json!({ "type": "avis", "texte": "Ce dossier n’est pas un ancien Moodix (ni history, ni output, ni data)." }));
                        return;
                    }
                    if let Some(siens) = crate::reprise::modeles_de_l_ancien(&choisi) {
                        e.modeles = siens;
                    }
                    *garde(&pour.ancien) = Some(choisi);
                }
                _ => return,
            }
        }
        envoyer_emplacements(&pour);
    });
}

/// La sorte d'une erreur, pour son écran.
fn sorte(probleme: &Probleme) -> &'static str {
    if [
        Code::InstallationPlaceManquante,
        Code::InstallationDisquePlein,
        Code::DisquePlein,
    ]
    .contains(&probleme.code)
    {
        "disque"
    } else if installation::reseau(probleme) {
        "reseau"
    } else {
        "autre"
    }
}

fn installer(etat: &Arc<Etat>, message: &Value, deja: Option<installation::Choix>) {
    if etat.occupe.swap(true, Ordering::SeqCst) {
        return;
    }
    etat.arret.store(false, Ordering::Relaxed);
    let pour = etat.clone();
    let mut options = etat.options.clone();
    options.bureau = message["bureau"] == true;
    options.python = message["python"].as_str().unwrap_or("plus-tard").to_string();
    options.ancien = garde(&etat.ancien).clone();
    let emplacements = garde(&etat.emplacements).clone();
    let creation = garde(&etat.bilan).as_ref().is_some_and(|b| b.creation.oui);
    let choix = installation::interrompue(&emplacements.programme)
        .map(|journal| journal.choix)
        .or(deja.map(|mut c| {
            c.moteurs = !options.sans_moteurs;
            c
        }))
        .unwrap_or_else(|| options.choix(emplacements, creation));
    etat.execution.spawn(async move {
        let suivi = SuiviFenetre {
            etat: pour.clone(),
            dernier: Mutex::new(None),
        };
        let fait = match assistant::provenance(&options).await {
            Ok(provenance) => assistant::installer(&choix, &provenance, &suivi).await,
            Err(probleme) => Err(probleme),
        };
        pour.occupe.store(false, Ordering::SeqCst);
        match fait {
            Ok(faite) => pour.envoyer(json!({ "type": "fini", "faite": faite })),
            Err(probleme) => pour.envoyer(json!({
                "type": "erreur",
                "sorte": sorte(&probleme),
                "texte": probleme.texte(),
                "arretee": probleme.code == Code::InstallationArretee,
            })),
        }
    });
}

fn reparer(etat: &Arc<Etat>) {
    let pour = etat.clone();
    etat.execution.spawn(async move {
        let (disposition, temporaire) = {
            let e = garde(&pour.emplacements);
            (Disposition::depuis_dossier(&e.programme), e.temporaire.clone())
        };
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
            Ok(fait) => pour.envoyer(json!({ "type": "repare", "verifies": fait.verifies, "remis": fait.remis })),
            Err(probleme) => {
                pour.envoyer(json!({ "type": "erreur", "sorte": sorte(&probleme), "texte": probleme.texte() }))
            }
        }
    });
}

fn desinstaller(etat: &Arc<Etat>, donnees: bool, modeles: bool) {
    let pour = etat.clone();
    etat.execution.spawn_blocking(move || {
        let disposition = Disposition::depuis_dossier(&garde(&pour.emplacements).programme);
        match entretien::desinstaller(&disposition, donnees, modeles) {
            Ok(fait) => {
                if let Some(original) = &pour.options.depuis_copie {
                    entretien::effacer_l_installeur(original);
                }
                pour.envoyer(json!({ "type": "desinstalle", "restes": fait.restes }));
            }
            Err(probleme) => {
                pour.envoyer(json!({ "type": "erreur", "sorte": sorte(&probleme), "texte": probleme.texte() }))
            }
        }
    });
}
