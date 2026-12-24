//! La fenêtre de Moodix : une fenêtre du système, sans son cadre.
//!
//! - Au fond, toute la fenêtre : la barre de titre (dist/bar.html). Son haut, 40 px, n'a que Réduire · Agrandir ·
//!   Fermer et se voit pendant le démarrage et la panne ; le reste est le cadre de 5 px à gauche, à droite et en bas,
//!   où l'on attrape le bord. Agrandie, la fenêtre n'a plus de cadre.
//! - Dans le cadre, depuis le haut de la fenêtre : la page de Moodix, servie par son serveur comme dans le navigateur.
//!   Elle dessine elle-même la barre de 40 px (les onglets, Réduire · Agrandir · Fermer, la zone qui déplace la
//!   fenêtre) : elle a pour cela cinq droits sur la fenêtre, et rien d'autre (`droits_de_la_page`). Sa hauteur est
//!   celle de sa vue : rien ne change dans les pages (elles se mesurent à 100vh). Ses coins arrondis et son liseré,
//!   sous la barre, sont dessinés dans la page (public/moodix.css, `html[data-fenetre='cadre']`), car une vue ne
//!   s'arrondit pas. Le cadre a la couleur du fond de la page, celle de la salle choisie : seul le liseré se voit.
//! - Devant elle, l'écran de démarrage (dist/index.html) : la scène du démarrage (dist/scene.js), réglée sur l'horloge
//!   du lancement de ce programme. La page pose aussi la scène dès sa première image (scene.js, dansLaPage), et quand
//!   elle l'a dessinée, l'écran de démarrage se ferme sans que rien ne change (`relayer`). La page montre ensuite ses
//!   morceaux quand ils sont prêts, puis l'Éclipse s'efface sur place. Une page qui ne pose pas la scène
//!   garde l'écran jusqu'à ce qu'elle se dise prête. Les temps de chaque lancement sont notés (demarrage.json des
//!   données) : la scène prévoit sur ceux de cet ordinateur.
//! - Le serveur : un processus à part (`moodix serve --controle`), lancé avant même la fenêtre si rien n'écoute sur
//!   son port. Celui qui tourne déjà est repris (le lanceur). La fenêtre le conduit (`/api/lifecycle`) quand il a été
//!   lancé pour une fenêtre : elle l'arrête en se fermant ; si elle plante, il finit ce qu'il fait et s'arrête seul,
//!   ou elle le retrouve en se rouvrant. Lancé à la main (`moodix serve`), il reste ouvert après elle. S'il s'arrête
//!   sans qu'on le lui demande (un plantage), une vue le dit avec la fin de son journal et propose de le relancer
//!   (dist/panne.html) ; une relance ou une mise à jour (« restarting ») est attendue sans rien dire.
//! - Une seule fenêtre de Moodix (`lanceur::une_fenetre`) : relancée alors qu'elle tourne, elle demande à celle qui
//!   tourne de remettre sa fenêtre devant, puis s'arrête. Jamais deux serveurs sur le même dossier.
//! - Fermer (la croix, Alt+F4, la barre des tâches) arrête Moodix proprement, comme « Fermer Moodix » : la carte et la
//!   mémoire sont rendues. Une question seulement si un programme lancé par l'agent tourne encore (`fermeture`). Pendant
//!   une création, faite ou qui attend son tour, la fenêtre se range près de l'horloge, une petite fenêtre en bas à droite
//!   le dit, et Moodix se ferme à sa fin, en le disant de même. Un clic sur l'icône rouvre la fenêtre ; son clic droit,
//!   « Fermer Moodix », arrête tout, même une création.
//!
//! - Sous Windows, la fenêtre regarde ce qu'elle montre vraiment (`affichage`) : une page prête dont l'image n'arrive
//!   pas à l'écran, ou dont les processus sont partis, est remise sans rien demander.
//!
//! Windows (WebView2), Linux (WebKitGTK) et Mac (WKWebView) : le même code. Ce qui ne vaut que pour un système est dit
//! là où il est (le port de pilotage, le dossier des vues, le glisser-déposer).

#[cfg(windows)]
mod affichage;
mod fermeture;
mod salle;

use std::net::TcpListener;
use std::process::Child;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use moodix_core::{Code, Probleme};
use serde_json::{Value, json};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::window::Color;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Rect, RunEvent, Url, Webview, WebviewBuilder, WebviewUrl,
    WebviewWindowBuilder, Window, WindowBuilder, WindowEvent,
};

use crate::lanceur::controle::{Conduite, Fin};
use crate::lanceur::http::ecoute;
use crate::lanceur::une_fenetre::{self, Ouverture, Verrou};
use crate::lanceur::{
    self, Bref, Cible, Echec, Identite, Present, RELANCE, Trouve, attendre, lancer_et_attendre, present,
    trouver_ou_lancer,
};

pub use salle::{SALLES, en_css, lire_css, salle_enregistree};

/// La barre de titre, puis le cadre à gauche, à droite et en bas.
const BARRE: f64 = 40.0;
const BORD: f64 = 5.0;
/// Les vues qui prennent la couleur de la salle : la barre (et le cadre), la page, l'écran de démarrage, la panne.
const TEINTEES: [&str; 4] = ["bar", "page", "splash", "panne"];
/// Les vues posées dans le cadre : la page depuis le haut de la fenêtre, les deux autres sous la barre.
const DESSOUS: [&str; 3] = ["page", "splash", "panne"];
/// Ce que la page peut faire de la fenêtre, et rien d'autre : la barre qu'elle dessine (public/fenetre/fenetre.mjs).
const DROITS_DE_LA_PAGE: [&str; 5] = [
    "core:window:allow-minimize",
    "core:window:allow-toggle-maximize",
    "core:window:allow-close",
    "core:window:allow-start-dragging",
    "core:window:allow-is-maximized",
];
/// Ce que le serveur peut mettre à répondre ; puis ce que la page peut mettre à se dire prête.
const ATTENTE_SERVEUR: Duration = Duration::from_secs(90);
const PRETE_EN: Duration = Duration::from_secs(25);
/// L'Éclipse de l'écran de démarrage s'efface sur place devant une page qui ne pose pas la scène (dist/scene.js,
/// EFFACE), puis il se ferme.
const EFFACEMENT: Duration = Duration::from_millis(470);
/// La scène du démarrage, posée dans la page et lue par l'écran de démarrage et la barre.
const SCENE: &str = include_str!("../../dist/scene.js");
/// Ce que la page dit à la fenêtre par son titre, et le cadre qu'elle sait (voir ces deux fichiers).
const VEILLE: &str = include_str!("veille.js");
const CADRE: &str = include_str!("cadre.js");
/// Les temps des derniers lancements, gardés pour les prévoir : la scène en prend les médianes.
const LANCEMENTS: &str = "demarrage.json";
const GARDES: usize = 40;
/// La petite fenêtre de la fermeture : sa taille, son écart aux bords, le temps qu'elle reste.
const NOTICE: (f64, f64) = (340.0, 76.0);
const NOTICE_ECART: f64 = 16.0;
const NOTICE_DUREE: Duration = Duration::from_secs(6);
/// Fermée : ce que rien ne doit se créer pour que Moodix s'arrête (entre deux créations d'une file, rien ne se fait
/// une seconde) ; après une création, avant de dire qu'il se ferme. Et ce que la page peut mettre à répondre.
const AU_REPOS: Duration = Duration::from_millis(1500);
const APAISE: Duration = Duration::from_secs(3);
const DEMANDE_EN: Duration = Duration::from_millis(1500);
/// Posé dans la petite fenêtre de la fermeture quand la création est finie et que Moodix se ferme (dist/notice.html).
const NOTICE_FIN: &str = "window.moodixFin = true;";
/// Les mots que la page dit par son titre (veille.js) : « Moodix », puis ses mots séparés par « · ».
const PRET: &str = "prêt";
const MONTREE: &str = "scène";
const UTILISABLE: &str = "utilisable";
/// « Fermer l'application » (Paramètres) : le serveur est arrêté, la fenêtre se ferme aussi.
const FERME: &str = "Moodix · fermé";
/// Le serveur parti proprement sans dire « restarting » (un serveur lancé à la main, relancé) : le temps laissé au
/// suivant avant de dire la panne.
const SUIVANT_EN: Duration = Duration::from_secs(20);
/// Fermée par la croix ou « Fermer Moodix » : ce que le serveur conduit a pour finir proprement.
const FIN_DU_SERVEUR: Duration = Duration::from_secs(10);

/// Ce que la fenêtre reçoit du programme.
pub struct Options {
    pub cible: Cible,
    /// L'empreinte du dossier des données : sa fenêtre s'y reconnaît (`lanceur::une_fenetre`).
    pub dossier: String,
    /// Ce que serait un serveur de ce dossier lancé maintenant (le programme le calcule : il lit la page).
    pub identite: Arc<dyn Fn() -> Result<Identite, Probleme> + Send + Sync>,
    /// La compilation d'essai seulement : le port de pilotage des vues (WebView2).
    pub pilotage: Option<u16>,
}

/// Ce que la fenêtre voit du démarrage : les temps (ms depuis le lancement de ce programme), notés pour la prochaine
/// fois, et ce que l'écran de démarrage doit savoir s'il se charge après.
#[derive(Default)]
struct Demarrage {
    serveur: Option<u64>,
    page: Option<u64>,
    utilisable: Option<u64>,
    pret: Option<u64>,
    /// L'échec, à dire à l'écran de démarrage : redit quand il a fini de se charger, car un échec très tôt arrive
    /// avant lui.
    echec: Option<String>,
    /// L'écran de démarrage a laissé la place à la page.
    relaye: bool,
    /// Ce lancement est noté.
    note: bool,
}

/// Le serveur de la fenêtre.
#[derive(Default)]
struct Serveur {
    jeton: Option<String>,
    /// Lancé pour une fenêtre : elle le conduit et l'arrête en se fermant.
    conduit: bool,
    /// Lancé par cette fenêtre : relevé à la fin (rien n'est tué : il finit seul).
    enfant: Option<Child>,
}

struct Etat {
    /// Ce qui est lancé ; son port, celui choisi à l'ouverture, est ensuite celui du serveur (`changer_de_port`).
    cible: Cible,
    port: AtomicU16,
    dossier: String,
    identite: Arc<dyn Fn() -> Result<Identite, Probleme> + Send + Sync>,
    /// L'horloge de la scène (ms depuis 1970, et le même instant ici), la sorte de ce lancement (« froid »,
    /// « ouvert » : le serveur tournait déjà, « maj » : le premier après une mise à jour), la version.
    debut: Instant,
    depart: f64,
    sorte: &'static str,
    demarrage: Mutex<Demarrage>,
    serveur: Mutex<Serveur>,
    conduite: Conduite,
    /// La panne dite : « Relancer » arrive par ici.
    relance: Mutex<Option<Sender<()>>>,
    /// La fenêtre est rangée près de l'horloge.
    cachee: AtomicBool,
    /// Le numéro de la dernière petite fenêtre de fermeture montrée.
    notices: AtomicU64,
    /// Le numéro de la dernière fermeture (la croix) : celle d'avant, rouverte entre-temps, n'attend plus rien.
    fermetures: AtomicU64,
    /// La dernière demande de fermer, tenue le temps d'y répondre (`fermeture`).
    demande: Mutex<Option<Instant>>,
    /// Moodix s'arrête : une fenêtre lancée maintenant attend qu'il soit parti.
    quitte: AtomicBool,
    /// La fenêtre est agrandie : plus de cadre autour de la page.
    pleine: AtomicBool,
    /// Le fond de la salle, celui des vues.
    fond: Mutex<Color>,
    /// Ce que la barre et la page reçoivent à leur création (`Scripts`), pour les refaire telles quelles.
    scripts: Scripts,
    /// L'affichage regardé ou réparé (`affichage`) : un regard à la fois, un déjà demandé, une réfection à la fois, et
    /// combien.
    #[cfg(windows)]
    regard: Mutex<()>,
    #[cfg(windows)]
    regard_demande: AtomicBool,
    #[cfg(windows)]
    refaites_en_cours: AtomicBool,
    #[cfg(windows)]
    refaites: std::sync::atomic::AtomicU32,
    /// La dernière fois qu'une vue a été remise à sa place (`placer`) : le journal de l'affichage le dit.
    #[cfg(windows)]
    vues_placees: Mutex<Option<Instant>>,
    /// La compilation d'essai seulement : le port de pilotage des vues.
    #[cfg_attr(
        not(all(windows, feature = "pilotage")),
        allow(dead_code, reason = "lu par le pilotage de WebView2 seulement")
    )]
    pilotage: Option<u16>,
}

/// Les scripts posés dans les vues dès leur création : l'horloge et la scène du démarrage.
struct Scripts {
    vues: String,
    scene: String,
}

impl Etat {
    fn demarrage(&self) -> MutexGuard<'_, Demarrage> {
        self.demarrage.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn serveur(&self) -> MutexGuard<'_, Serveur> {
        self.serveur.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn jeton(&self) -> Option<String> {
        self.serveur().jeton.clone()
    }

    fn port(&self) -> u16 {
        self.port.load(Ordering::SeqCst)
    }

    fn cible(&self) -> Cible {
        Cible {
            port: self.port(),
            ..self.cible.clone()
        }
    }
}

fn etat(handle: &AppHandle) -> tauri::State<'_, Etat> {
    handle.state::<Etat>()
}

/// La place des vues sous la barre, en pixels de l'écran, pour l'intérieur de la fenêtre (`interieur`, en pixels) à
/// l'échelle `echelle` : dans le cadre, ou jusqu'aux bords de la fenêtre agrandie.
fn dessous(interieur: PhysicalSize<u32>, echelle: f64, pleine: bool) -> Place {
    let pixels = |logique: f64| (logique * echelle).round() as u32;
    let (bord, barre) = (if pleine { 0 } else { pixels(BORD) }, pixels(BARRE));
    Place {
        position: PhysicalPosition::new(bord as i32, barre as i32),
        taille: PhysicalSize::new(
            interieur.width.saturating_sub(2 * bord),
            interieur.height.saturating_sub(barre + bord),
        ),
    }
}

/// La place de la page : depuis le haut de la fenêtre (elle dessine la barre), dans le cadre à gauche, à droite et en
/// bas, ou jusqu'aux bords de la fenêtre agrandie.
fn sur_la_page(interieur: PhysicalSize<u32>, echelle: f64, pleine: bool) -> Place {
    let bord = if pleine { 0 } else { (BORD * echelle).round() as u32 };
    Place {
        position: PhysicalPosition::new(bord as i32, 0),
        taille: PhysicalSize::new(
            interieur.width.saturating_sub(2 * bord),
            interieur.height.saturating_sub(bord),
        ),
    }
}

/// La règle qui donne à la page ses droits sur la fenêtre (`DROITS_DE_LA_PAGE`) : sa vue seulement, servie par le
/// serveur de Moodix sur ce port seulement, jamais une page des fichiers du programme.
fn droits_de_la_page(port: u16) -> tauri::ipc::CapabilityBuilder {
    DROITS_DE_LA_PAGE.iter().fold(
        tauri::ipc::CapabilityBuilder::new("page")
            .remote(format!("http://127.0.0.1:{port}/*"))
            .local(false)
            .webview("page"),
        |regle, droit| regle.permission(*droit),
    )
}

/// La place d'une vue dans la fenêtre, en pixels de l'écran.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Place {
    position: PhysicalPosition<i32>,
    taille: PhysicalSize<u32>,
}

impl Place {
    /// La barre : toute la fenêtre.
    fn toute(interieur: PhysicalSize<u32>) -> Self {
        Place {
            position: PhysicalPosition::new(0, 0),
            taille: interieur,
        }
    }

    fn rect(self) -> Rect {
        Rect {
            position: self.position.into(),
            size: self.taille.into(),
        }
    }
}

/// La place qu'a une vue maintenant, lue du système ; rien si elle ne se lit pas.
fn place_de(vue: &Webview) -> Option<Place> {
    Some(Place {
        position: vue.position().ok()?,
        taille: vue.size().ok()?,
    })
}

/// Remet `vue` à `voulue` si elle n'y est pas (une place lue qui diffère, ou illisible).
fn placer(vue: &Webview, voulue: Place) {
    if place_de(vue) != Some(voulue) {
        let _ = vue.set_bounds(voulue.rect());
        #[cfg(windows)]
        {
            *etat(vue.app_handle())
                .vues_placees
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = Some(Instant::now());
        }
    }
}

/// Dit à une vue sous la barre si elle a un cadre (ses coins arrondis, son liseré) ou si elle va jusqu'aux bords.
fn cadrer(vue: &Webview, pleine: bool) {
    let _ = vue.eval(format!("window.moodixCadre?.({pleine})"));
}

/// L'heure, en ms depuis 1970 : celle que les pages lisent (performance.timeOrigin + performance.now()).
fn epoque_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|depuis| depuis.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Le temps depuis le lancement de ce programme, en ms.
fn ecoule(handle: &AppHandle) -> u64 {
    u64::try_from(etat(handle).debut.elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// Les lancements notés sur cet ordinateur (demarrage.json des données), les plus récents à la fin ; aucun sans
/// fichier, ou s'il est illisible.
pub fn lancements(donnees: &std::path::Path) -> Vec<Value> {
    std::fs::read_to_string(donnees.join(LANCEMENTS))
        .ok()
        .and_then(|texte| serde_json::from_str::<Value>(&texte).ok())
        .and_then(|garde| garde["lancements"].as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(Value::is_object)
        .collect()
}

/// Ajoute `fiche` aux lancements notés ; les `GARDES` derniers sont gardés, le fichier écrit à côté puis renommé.
pub fn noter_lancement(donnees: &std::path::Path, fiche: Value) {
    let mut gardes = lancements(donnees);
    gardes.push(fiche);
    let gardes = gardes.split_off(gardes.len().saturating_sub(GARDES));
    let Ok(texte) = serde_json::to_string_pretty(&json!({ "lancements": gardes })) else {
        return;
    };
    let ecrit = donnees.join(format!("{LANCEMENTS}.{}", std::process::id()));
    if std::fs::write(&ecrit, texte).is_ok() && std::fs::rename(&ecrit, donnees.join(LANCEMENTS)).is_err() {
        let _ = std::fs::remove_file(&ecrit);
    }
}

/// Ce lancement noté, une fois, quand la page se dit prête : ses temps, sa sorte et la version.
fn noter(handle: &AppHandle) {
    let etat = etat(handle);
    let fiche = {
        let mut demarrage = etat.demarrage();
        if demarrage.note {
            return;
        }
        demarrage.note = true;
        let mut fiche = json!({
            "depart": etat.depart.round() as u64,
            "version": moodix_core::VERSION,
            "sorte": etat.sorte,
        });
        let moments = [
            ("serveur", demarrage.serveur),
            ("page", demarrage.page),
            ("utilisable", demarrage.utilisable),
            ("pret", demarrage.pret),
        ];
        for (nom, moment) in moments {
            if let Some(ms) = moment {
                fiche[nom] = json!(ms);
            }
        }
        fiche
    };
    let donnees = etat.cible.donnees.clone();
    std::thread::spawn(move || noter_lancement(&donnees, fiche));
}

/// Ce que l'écran de démarrage dit d'un échec : la raison, en texte JavaScript sûr (guillemets, retours).
pub fn echec_dit(raison: &str) -> String {
    format!(
        "window.moodixEchec?.({})",
        serde_json::to_string(raison).unwrap_or_else(|_| "''".into())
    )
}

/// La salle change : la fenêtre, ses vues et la barre de titre (son `--bg`, dist/bar.html) prennent son fond.
fn teinter(handle: &AppHandle, couleur: Color) {
    *etat(handle).fond.lock().unwrap_or_else(PoisonError::into_inner) = couleur;
    if let Some(fenetre) = handle.get_window("main") {
        let _ = fenetre.set_background_color(Some(couleur));
    }
    for nom in TEINTEES {
        if let Some(vue) = handle.get_webview(nom) {
            let _ = vue.set_background_color(Some(couleur));
        }
    }
    let script = format!("window.moodixFond?.('{}')", en_css(couleur));
    for nom in ["bar", "splash", "panne"] {
        if let Some(vue) = handle.get_webview(nom) {
            let _ = vue.eval(&script);
        }
    }
}

/// Les vues suivent la fenêtre : la barre est toute la fenêtre (le cadre), les autres dans le cadre. La taille de la
/// fenêtre et celle de chaque vue sont relues à chaque fois, et seule une vue qui n'est pas à sa place est remise : on
/// l'appelle sans compter (après la création des vues, au chargement de la page, à chaque changement de taille, de
/// place, d'écran, d'échelle, et quand la fenêtre revient devant). Un changement de taille arrivé pendant la création
/// des vues n'est jamais vu par `on_window_event` (son écoute s'inscrit par la file de la boucle, après lui) : sans
/// ces relectures, la page gardait la taille d'avant.
fn disposer(fenetre: &Window) {
    // Réduite, elle n'a plus de taille : rien ne bouge jusqu'à son retour.
    if fenetre.is_minimized().unwrap_or(false) {
        return;
    }
    let (Ok(interieur), Ok(echelle)) = (fenetre.inner_size(), fenetre.scale_factor()) else {
        return;
    };
    let pleine = fenetre.is_maximized().unwrap_or(false);
    let changee = fenetre.state::<Etat>().pleine.swap(pleine, Ordering::SeqCst) != pleine;
    if let Some(barre) = fenetre.get_webview("bar") {
        placer(&barre, Place::toute(interieur));
    }
    for nom in DESSOUS {
        if let Some(vue) = fenetre.get_webview(nom) {
            let place = if nom == "page" {
                sur_la_page(interieur, echelle, pleine)
            } else {
                dessous(interieur, echelle, pleine)
            };
            placer(&vue, place);
            if changee {
                cadrer(&vue, pleine);
            }
        }
    }
}

/// `disposer` depuis le fil de la fenêtre, après ce qu'elle a déjà à faire.
fn disposer_bientot(handle: &AppHandle) {
    let encore = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        if let Some(fenetre) = encore.get_window("main") {
            disposer(&fenetre);
        }
    });
}

/// « Relancer Moodix », de la vue de la panne seulement.
#[tauri::command]
fn relancer(webview: Webview) {
    if webview.label() != "panne" {
        return;
    }
    let relance = etat(webview.app_handle())
        .relance
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    if let Some(relance) = relance {
        let _ = relance.send(());
    }
}

/// Une création est en cours ou attend son tour : le serveur en fait une (toolJob, jusqu'à ce que la carte soit
/// rendue), ou la page en a d'autres à faire, qui partiront seules (la file du Studio, une série de la Bobine, son
/// film exporté : public/app.js, moodixCreations). Ni une réponse du chat, ni ce qui attend l'utilisateur.
fn en_creation(handle: &AppHandle) -> bool {
    let etat = etat(handle);
    let statut = etat.jeton().and_then(|jeton| {
        lanceur::http::get(etat.port(), "/api/status", Some(&jeton), Duration::from_secs(5))
            .ok()
            .and_then(|reponse| serde_json::from_str::<Value>(&reponse.corps).ok())
    });
    let finie = |travail: &Value| matches!(travail["state"].as_str(), Some("done" | "error" | "cancelled"));
    if statut.is_some_and(|statut| statut["toolJob"].is_object() && !finie(&statut["toolJob"])) {
        return true;
    }
    demander_a_la_page(handle, "Boolean(window.moodixCreations?.())").is_some_and(|resultat| resultat.trim() == "true")
}

/// Ce que la page répond à `script`, en JSON ; rien si elle n'est pas là ou ne répond pas à temps (`DEMANDE_EN`).
fn demander_a_la_page(handle: &AppHandle, script: &str) -> Option<String> {
    let (dire, dit) = channel();
    handle
        .get_webview("page")?
        .eval_with_callback(script, move |resultat| {
            let _ = dire.send(resultat);
        })
        .ok()?;
    dit.recv_timeout(DEMANDE_EN).ok()
}

/// Moodix s'arrête, comme par « Fermer Moodix » (RunEvent::Exit) ; une fenêtre lancée entre-temps l'attend. `raison` :
/// ce que le journal en dit (la croix, l'icône, la page, le serveur parti).
fn finir(handle: &AppHandle, raison: &str) {
    tracing::info!("la fenêtre se ferme : {raison}");
    etat(handle).quitte.store(true, Ordering::SeqCst);
    handle.exit(0);
}

/// Le relais : la page a dessiné la scène de l'écran de démarrage, à la même horloge ; l'écran de démarrage se
/// ferme, et rien ne change à l'écran. La page le redit à chaque mot de son titre : seul le premier compte.
///
/// (20/12, Léo : « un petit raté […] la fenêtre à l'intérieur, en plus petit, moins d'une seconde ») Sous Windows,
/// la surface où WebView2 dessine la page est parfois encore ailleurs à cet instant (son journal du 20/12 : posée
/// au coin de l'écran, la page se voyait décalée dans un rectangle plus petit, jusqu'à sa remise 240 ms plus tard).
/// L'écran de démarrage reste donc devant elle jusqu'à ce qu'elle soit à sa place (`affichage`).
fn relayer(handle: &AppHandle) {
    {
        let etat = etat(handle);
        let instant = ecoule(handle);
        let mut demarrage = etat.demarrage();
        let premier = demarrage.page.is_none();
        demarrage.page.get_or_insert(instant);
        demarrage.relaye = true;
        if !premier {
            return;
        }
    }
    #[cfg(windows)]
    {
        affichage::veiller_sur_les_surfaces(handle, "au premier dessin de la page");
        affichage::relayer_quand_la_page_se_voit(handle, fermer_l_ecran_de_demarrage);
    }
    #[cfg(not(windows))]
    fermer_l_ecran_de_demarrage(handle);
}

/// L'écran de démarrage laisse la place à la page.
fn fermer_l_ecran_de_demarrage(handle: &AppHandle) {
    if let Some(ecran) = handle.get_webview("splash") {
        let _ = ecran.close();
    }
}

/// Une page qui ne pose pas la scène est prête, ou une page a trop tardé : l'Éclipse de l'écran de démarrage
/// s'efface sur place, puis il laisse la place. Rien après le relais.
fn devoiler(handle: &AppHandle) {
    {
        let etat = etat(handle);
        let mut demarrage = etat.demarrage();
        if demarrage.relaye {
            return;
        }
        demarrage.relaye = true;
    }
    let Some(ecran) = handle.get_webview("splash") else {
        return;
    };
    let _ = ecran.eval("window.moodixEffacer?.()");
    std::thread::spawn(move || {
        std::thread::sleep(EFFACEMENT);
        let _ = ecran.close();
    });
}

/// La petite fenêtre de la fermeture, fermée si elle est encore là.
fn retirer_notice(handle: &AppHandle) {
    let tour = etat(handle).notices.fetch_add(1, Ordering::SeqCst);
    if let Some(notice) = handle.get_webview_window(&format!("notice-{tour}")) {
        let _ = notice.close();
    }
}

/// La fenêtre revient devant, depuis l'icône près de l'horloge, la petite fenêtre de la fermeture ou Moodix lancé de
/// nouveau : rangée par la croix, elle ne se ferme plus à la fin de la création (`fermer`).
fn rouvrir(handle: &AppHandle) {
    etat(handle).cachee.store(false, Ordering::SeqCst);
    retirer_notice(handle);
    if let Some(fenetre) = handle.get_window("main") {
        let _ = fenetre.show();
        let _ = fenetre.unminimize();
        #[cfg(all(windows, feature = "pilotage"))]
        if voilee() {
            return;
        }
        let _ = fenetre.set_focus();
    }
}

/// Les réglages communs à toutes les vues : le dossier de leurs données (celui de ce dossier de Moodix : deux
/// dossiers ouverts à la fois ne se gênent pas) et, dans la compilation d'essai, le port de pilotage.
fn vue(builder: WebviewBuilder<tauri::Wry>, etat: &Etat) -> WebviewBuilder<tauri::Wry> {
    let builder = builder.data_directory(etat.cible.donnees.join("fenetre"));
    pilotage(builder, etat)
}

/// Le port de pilotage de WebView2, pour les essais : jamais dans le programme livré (trait `pilotage`). Les mêmes
/// arguments pour toutes les vues : WebView2 refuse deux vues d'un même dossier lancées autrement.
#[cfg(all(windows, feature = "pilotage"))]
fn pilotage(builder: WebviewBuilder<tauri::Wry>, etat: &Etat) -> WebviewBuilder<tauri::Wry> {
    let Some(port) = etat.pilotage else {
        return builder;
    };
    // Ceux que Tauri passe de lui-même, et le port.
    builder.additional_browser_args(&format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
    ))
}

/// Sans le trait `pilotage`, ou hors de Windows (WebKitGTK et WKWebView n'ont pas ce port) : rien.
#[cfg(not(all(windows, feature = "pilotage")))]
fn pilotage(builder: WebviewBuilder<tauri::Wry>, _etat: &Etat) -> WebviewBuilder<tauri::Wry> {
    builder
}

/// La compilation d'essai peut voiler sa fenêtre (`MOODIX_FENETRE_VOILEE=1`, Windows) : à sa vraie place, composée par le
/// système, mais jamais montrée ni mise devant. Elle naît invisible et ne se montre que voilée. Les essais la conduisent
/// sans gêner l'utilisateur.
#[cfg(all(windows, feature = "pilotage"))]
fn voilee() -> bool {
    std::env::var("MOODIX_FENETRE_VOILEE").as_deref() == Ok("1")
}

/// La petite fenêtre de la fermeture, en bas à droite de l'écran où était la fenêtre, au-dessus de la barre des
/// tâches : Moodix reste ouvert le temps d'une création, ou (`fin`) elle est finie et il se ferme. Un clic dessus
/// (elle prend alors le focus) rouvre Moodix.
fn notice(handle: &AppHandle, fin: bool) {
    retirer_notice(handle);
    let etat = etat(handle);
    let tour = etat.notices.load(Ordering::SeqCst);
    let Some(principale) = handle.get_window("main") else {
        return;
    };
    let Some(ecran) = principale
        .current_monitor()
        .ok()
        .flatten()
        .or(principale.primary_monitor().ok().flatten())
    else {
        return;
    };
    let (echelle, zone) = (ecran.scale_factor(), ecran.work_area());
    let droite = (f64::from(zone.position.x) + f64::from(zone.size.width)) / echelle;
    let bas = (f64::from(zone.position.y) + f64::from(zone.size.height)) / echelle;
    let mut builder =
        WebviewWindowBuilder::new(handle, format!("notice-{tour}"), WebviewUrl::App("notice.html".into()))
            .title("Moodix")
            .inner_size(NOTICE.0, NOTICE.1)
            .position(droite - NOTICE.0 - NOTICE_ECART, bas - NOTICE.1 - NOTICE_ECART)
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .shadow(true)
            .data_directory(etat.cible.donnees.join("fenetre"));
    #[cfg(all(windows, feature = "pilotage"))]
    if let Some(port) = etat.pilotage {
        builder = builder.additional_browser_args(&format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
        ));
    }
    if fin {
        builder = builder.initialization_script(NOTICE_FIN);
    }
    if let Ok(notice) = builder.build() {
        let encore = handle.clone();
        notice.on_window_event(move |evenement| {
            if let WindowEvent::Focused(true) = evenement {
                rouvrir(&encore);
            }
        });
    }
}

/// Fermer (la croix, Alt+F4) : la fenêtre part aussitôt. Rien ne se crée : Moodix s'arrête proprement, comme par
/// « Fermer Moodix ». Une création est en cours ou attend son tour : il reste près de l'horloge, le dit en bas à
/// droite, et à sa fin (rien de plus pendant trois secondes) dit qu'il se ferme, puis se ferme ; un clic sur la
/// petite fenêtre, sur l'icône ou Moodix relancé l'en empêche (`rouvrir`). Hors du fil de la fenêtre : une fenêtre ne
/// se crée pas depuis l'événement d'une autre, et le serveur est attendu.
fn fermer(handle: AppHandle) {
    let etat = etat(&handle);
    let tour = etat.fermetures.fetch_add(1, Ordering::SeqCst) + 1;
    etat.cachee.store(true, Ordering::SeqCst);
    if let Some(principale) = handle.get_window("main") {
        let _ = principale.hide();
    }
    let encore = || etat.cachee.load(Ordering::SeqCst) && etat.fermetures.load(Ordering::SeqCst) == tour;
    // Depuis quand rien ne se crée ; si une création a été vue ; ce qui a été dit, et quand (`true` : la fin).
    let (mut libre, mut vue, mut dit) = (None::<Instant>, false, None::<(bool, Instant)>);
    while encore() {
        if en_creation(&handle) {
            libre = None;
            // Dit au début ; et de nouveau si une autre création part après celle dite finie.
            if !vue || matches!(dit, Some((true, _))) {
                tracing::info!("la fenêtre est rangée pendant une création : Moodix se fermera à sa fin");
                notice(&handle, false);
                dit = Some((false, Instant::now()));
            }
            vue = true;
        } else {
            libre.get_or_insert_with(Instant::now);
        }
        let calme = libre.map_or(Duration::ZERO, |depuis| depuis.elapsed());
        if !encore() {
            return;
        }
        if !vue && calme >= AU_REPOS {
            return partir(&handle);
        }
        if vue && calme >= APAISE {
            match dit {
                Some((true, quand)) if quand.elapsed() >= NOTICE_DUREE => return partir(&handle),
                Some((true, _)) => {}
                Some((false, _)) | None => {
                    notice(&handle, true);
                    dit = Some((true, Instant::now()));
                }
            }
        }
        // « Moodix reste ouvert » part seul.
        if let Some((false, quand)) = dit
            && quand.elapsed() > NOTICE_DUREE
        {
            retirer_notice(&handle);
            dit = None;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

/// Moodix s'arrête par la croix : sur un serveur qu'elle ne conduit pas, le modèle de chat local est rendu d'abord.
fn partir(handle: &AppHandle) {
    let etat = etat(handle);
    let (conduit, jeton) = {
        let serveur = etat.serveur();
        (serveur.conduit, serveur.jeton.clone())
    };
    if !conduit && let Some(jeton) = jeton {
        lanceur::liberer(etat.port(), &jeton);
    }
    finir(handle, "fermée par l'utilisateur (la croix)");
}

/// Le serveur, hors du fil de la fenêtre : repris s'il tourne, lancé sinon (déjà fait avant la fenêtre quand rien
/// n'écoutait), attendu ; puis sa page sous l'écran de démarrage, et la veille jusqu'à la fin.
fn veiller(handle: AppHandle, lance_avant: Option<Child>) {
    let etat = etat(&handle);
    let abandon = || etat.quitte.load(Ordering::SeqCst);
    let obtenu = match lance_avant {
        Some(enfant) => lancer_et_attendre(&etat.cible(), Some(enfant), true, ATTENTE_SERVEUR, &abandon)
            .map(|(bref, enfant)| (bref, Some(enfant))),
        None => trouver_ou_lancer(&etat.cible(), &*etat.identite, true, &abandon).map(|trouve| match trouve {
            Trouve::Ouvert(bref) => (bref, None),
            Trouve::Lance(bref, enfant) => (bref, Some(enfant)),
        }),
    };
    let (bref, enfant) = match obtenu {
        Ok(obtenu) => obtenu,
        Err(_) if abandon() => return,
        Err(echec) => return echouer(&handle, &echec),
    };
    adopter(&handle, &bref, enfant);
    // Le serveur répond : noté, et dit à l'écran de démarrage (sa ligne, si elle était là).
    let repondu = ecoule(&handle);
    etat.demarrage().serveur = Some(repondu);
    if let Some(ecran) = handle.get_webview("splash") {
        let _ = ecran.eval(format!("window.moodixEtape?.('serveur', {repondu})"));
    }
    aller_a_la_page(&handle);
    // Une page qui ne pose pas la scène et ne se dit jamais prête : montrée quand même.
    let encore = handle.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PRETE_EN);
        devoiler(&encore);
    });
    suivre(&handle);
}

/// Le serveur de la fenêtre : `bref`, conduit s'il a été lancé pour une fenêtre.
fn adopter(handle: &AppHandle, bref: &Bref, enfant: Option<Child>) {
    changer_de_port(handle, bref.port);
    let etat = etat(handle);
    let conduit = enfant.is_some()
        || lanceur::instance(&etat.cible.donnees)
            .is_some_and(|instance| instance.controle && Some(instance.pid) == bref.pid);
    let mut serveur = etat.serveur();
    serveur.jeton = Some(bref.jeton.clone());
    serveur.conduit = conduit;
    if enfant.is_some() {
        serveur.enfant = enfant;
    }
}

/// Le port choisi a été pris avant que le serveur y écoute, et il en a un autre : la page y reçoit ses droits, et les
/// fenêtres lancées ensuite y trouvent celle-ci.
fn changer_de_port(handle: &AppHandle, port: u16) {
    let etat = etat(handle);
    if etat.port.swap(port, Ordering::SeqCst) == port {
        return;
    }
    if let Err(erreur) = handle.add_capability(droits_de_la_page(port)) {
        tracing::error!("la page n'a pas reçu ses droits sur la fenêtre : {erreur}");
    }
    if let Verrou::Tenu(ecoute) = une_fenetre::reclamer(port, &etat.dossier, Duration::ZERO) {
        let (handle, dossier) = (handle.clone(), etat.dossier.clone());
        std::thread::spawn(move || repondre_aux_suivantes(ecoute, &dossier, &|| Some(&handle)));
    }
}

/// Les fenêtres lancées après celle-ci. `fenetre` : rien tant qu'elle n'existe pas, et elle arrive d'elle-même devant.
fn repondre_aux_suivantes<'a>(ecoute: TcpListener, dossier: &str, fenetre: &dyn Fn() -> Option<&'a AppHandle>) {
    une_fenetre::repondre(
        ecoute,
        dossier,
        &|| fenetre().is_some_and(|handle| etat(handle).quitte.load(Ordering::SeqCst)),
        &|| {
            if let Some(handle) = fenetre() {
                rouvrir(handle);
            }
        },
    );
}

fn aller_a_la_page(handle: &AppHandle) {
    let Some(page) = handle.get_webview("page") else {
        return;
    };
    if let Ok(adresse) = etat(handle).cible().adresse().parse::<Url>() {
        let _ = page.navigate(adresse);
    }
}

/// L'échec du lancement, dit par l'écran de démarrage (gardé pour lui s'il se charge après).
fn echouer(handle: &AppHandle, echec: &Echec) {
    tracing::error!("la fenêtre n'a pas pu ouvrir Moodix : {}", echec.texte());
    let script = echec_dit(&echec.texte());
    etat(handle).demarrage().echec = Some(script.clone());
    if let Some(ecran) = handle.get_webview("splash") {
        let _ = ecran.eval(&script);
    }
}

/// Ce que la fenêtre voit du serveur qu'elle ne conduit pas : il répond (même jeton), un autre le remplace (relancé),
/// ou plus rien.
fn surveiller(handle: &AppHandle, jeton: &str) -> Fin {
    let etat = etat(handle);
    loop {
        std::thread::sleep(Duration::from_secs(1));
        if etat.quitte.load(Ordering::SeqCst) {
            return Fin::Arrete;
        }
        match present(etat.port(), Duration::from_secs(5)) {
            Ok(Present::Moodix(bref)) if bref.jeton == jeton => {}
            Ok(Present::Muet) => {}
            Ok(Present::Moodix(_)) => return Fin::Relance,
            // Le serveur conduit par un autre (le terminal de `moodix --navigateur`) puis repris : le même jeton.
            Ok(Present::Personne) | Err(_) => return Fin::Perdu,
        }
    }
}

/// Jusqu'à la fin de la fenêtre : le serveur conduit (ou surveillé) ; relancé, il est attendu ; planté, la panne.
fn suivre(handle: &AppHandle) {
    let etat = etat(handle);
    let abandon = || etat.quitte.load(Ordering::SeqCst);
    loop {
        let (Some(jeton), conduit) = ({
            let serveur = etat.serveur();
            (serveur.jeton.clone(), serveur.conduit)
        }) else {
            return;
        };
        let fin = if conduit {
            match etat.conduite.conduire(etat.port(), &jeton, &mut || {}) {
                // Un autre le conduit (une autre fenêtre ne peut pas : le terminal de `moodix --navigateur`).
                Fin::DejaTenu => {
                    etat.serveur().conduit = false;
                    continue;
                }
                autre @ (Fin::Arrete | Fin::Relance | Fin::Perdu | Fin::Refuse) => autre,
            }
        } else {
            surveiller(handle, &jeton)
        };
        if abandon() {
            return;
        }
        let suivant = match fin {
            // Arrêté proprement sans que la fenêtre le demande (« Fermer l'application », un arrêt d'ailleurs).
            Fin::Arrete => return finir(handle, "le serveur s'est arrêté sans relance"),
            Fin::Relance => attendre(&etat.cible(), Some(&jeton), RELANCE, None, &abandon).ok(),
            Fin::Perdu | Fin::Refuse => match present(etat.port(), Duration::from_millis(1500)) {
                // Lent à répondre, ou le même : le flux est redemandé.
                Ok(Present::Muet) => continue,
                Ok(Present::Moodix(bref)) if bref.jeton == jeton => continue,
                Ok(Present::Moodix(bref)) => Some(*bref),
                // Parti proprement sans le dire (un serveur lancé à la main, relancé) : le suivant est attendu un
                // peu. Planté (moodix.instance laissé) : la panne.
                Ok(Present::Personne) | Err(_) if !lanceur::instance_laissee(&etat.cible.donnees) => {
                    attendre(&etat.cible(), Some(&jeton), SUIVANT_EN, None, &abandon).ok()
                }
                Ok(Present::Personne) | Err(_) => None,
            },
            Fin::DejaTenu => continue,
        };
        if abandon() {
            return;
        }
        match suivant {
            // La page se recharge seule sur un nouveau jeton (public/app.js, serverRestarted).
            Some(bref) => adopter(handle, &bref, None),
            None => {
                if !panne(handle) {
                    return;
                }
            }
        }
    }
}

/// Le serveur s'est arrêté sans qu'on le lui demande : la vue de la panne le dit, avec la fin de son journal, et
/// attend « Relancer ». Relancé, la page le reprend. Faux si la fenêtre se ferme entre-temps.
fn panne(handle: &AppHandle) -> bool {
    let etat = etat(handle);
    let mut raison = String::new();
    loop {
        let (relance, demandee): (Sender<()>, Receiver<()>) = channel();
        *etat.relance.lock().unwrap_or_else(PoisonError::into_inner) = Some(relance);
        montrer_panne(handle, &raison);
        // Attendue sans fin : la fenêtre qui se ferme coupe tout (le programme finit).
        while demandee.recv_timeout(Duration::from_millis(500)).is_err() {
            if etat.quitte.load(Ordering::SeqCst) {
                return false;
            }
        }
        let avant = etat.port();
        let relance = lancer_et_attendre(&etat.cible(), None, true, ATTENTE_SERVEUR, &|| {
            etat.quitte.load(Ordering::SeqCst)
        });
        match relance {
            Ok((bref, enfant)) => {
                adopter(handle, &bref, Some(enfant));
                if let Some(vue) = handle.get_webview("panne") {
                    let _ = vue.close();
                }
                // La page déjà ouverte reprend seule le serveur suivant (public/app.js, serverRestarted) : rechargée,
                // elle perdait le message en train d'être écrit. Sur un autre port, elle ne le trouverait pas.
                if etat.demarrage().pret.is_none() || etat.port() != avant {
                    aller_a_la_page(handle);
                }
                return true;
            }
            Err(echec) => raison = echec.texte(),
        }
    }
}

/// La vue de la panne, posée sur la page (recréée à chaque fois, avec sa raison et la fin du journal).
fn montrer_panne(handle: &AppHandle, raison: &str) {
    if raison.is_empty() {
        tracing::error!("la fenêtre dit la panne : le serveur s'est arrêté sans qu'on le lui demande");
    } else {
        tracing::error!("la fenêtre dit la panne : la relance a échoué ({raison})");
    }
    let etat = etat(handle);
    if let Some(ancienne) = handle.get_webview("panne") {
        let _ = ancienne.close();
    }
    let Some(fenetre) = handle.get_window("main") else {
        return;
    };
    let (Ok(interieur), Ok(echelle)) = (fenetre.inner_size(), fenetre.scale_factor()) else {
        return;
    };
    let pleine = etat.pleine.load(Ordering::SeqCst);
    let place = dessous(interieur, echelle, pleine);
    let journal = lanceur::fin_du_journal(&etat.cible.donnees, 40);
    let titre = Probleme::new(Code::ServeurArrete).texte();
    let dit = json!({ "titre": titre, "raison": raison, "journal": journal });
    let fond = *etat.fond.lock().unwrap_or_else(PoisonError::into_inner);
    let debut = format!(
        "window.moodixFondDepart = '{}';\nwindow.moodixPanne = {dit};\ndocument.documentElement.dataset.fenetre = '{}';",
        en_css(fond),
        if pleine { "plein" } else { "cadre" }
    );
    let builder = vue(
        WebviewBuilder::new("panne", WebviewUrl::App("panne.html".into()))
            .background_color(fond)
            .initialization_script(&debut),
        &etat,
    );
    let _ = fenetre.add_child(builder, place.position, place.taille);
}

/// La barre au fond, toute la fenêtre : son haut est la barre de titre, le reste le cadre des vues.
fn poser_la_barre(fenetre: &Window, interieur: PhysicalSize<u32>) -> tauri::Result<()> {
    let etat = fenetre.state::<Etat>();
    let fond = *etat.fond.lock().unwrap_or_else(PoisonError::into_inner);
    let barre = fenetre.add_child(
        vue(
            WebviewBuilder::new("bar", WebviewUrl::App("bar.html".into()))
                .background_color(fond)
                .initialization_script(&etat.scripts.vues),
            &etat,
        ),
        Place::toute(interieur).position,
        interieur,
    )?;
    ecouter_les_pannes(&barre);
    Ok(())
}

/// La page de Moodix ne commande rien de la fenêtre : elle lui parle par son titre (veille.js). Elle attend le serveur
/// sur la page vide du navigateur, dans la couleur de la salle : la page de Moodix prend sa place dans l'historique au
/// lieu de s'y ajouter (sinon Retour, le bouton de la souris ou Alt+←, menait à un écran vide et Avancer rechargeait
/// Moodix).
fn poser_la_page(fenetre: &Window, place: Place) -> tauri::Result<()> {
    let etat = fenetre.state::<Etat>();
    let fond = *etat.fond.lock().unwrap_or_else(PoisonError::into_inner);
    let vide: Url = "about:blank".parse().map_err(tauri::Error::InvalidUrl)?;
    let page = fenetre.add_child(
        vue(
            WebviewBuilder::new("page", WebviewUrl::External(vide))
                // Sans cela, sous Windows, Tauri prend pour lui tout ce qu'on dépose dans la vue et la page ne reçoit
                // rien : aucune prise ne se glissait de la Sortie vers une case, aucun fichier ne se déposait. La page
                // garde son glisser-déposer (sous Linux et Mac, la page le garde déjà).
                .disable_drag_drop_handler()
                .background_color(fond)
                .initialization_script(VEILLE)
                .initialization_script(CADRE)
                .initialization_script(&etat.scripts.scene)
                .on_document_title_changed(titre_de_la_page)
                // Une page (re)chargée apprend si la fenêtre est agrandie, et sa vue est remise à sa place.
                .on_page_load(|vue, chargement| {
                    if let PageLoadEvent::Finished = chargement.event() {
                        cadrer(&vue, self::etat(vue.app_handle()).pleine.load(Ordering::SeqCst));
                        disposer_bientot(vue.app_handle());
                    }
                }),
            &etat,
        ),
        place.position,
        place.taille,
    )?;
    ecouter_les_pannes(&page);
    Ok(())
}

#[cfg(windows)]
fn ecouter_les_pannes(vue: &Webview) {
    affichage::ecouter(vue);
}

/// WebKitGTK et WKWebView relancent eux-mêmes la page dont le processus s'arrête.
#[cfg(not(windows))]
fn ecouter_les_pannes(_vue: &Webview) {}

/// La barre et la page refaites à leur place, l'écran de démarrage avec elles parties : le navigateur qui les portait
/// s'est arrêté, ou leur image n'arrive plus à l'écran (`affichage`). Le serveur continue ; la page se recharge.
#[cfg(windows)]
fn refaire_les_vues(handle: &AppHandle) {
    let Some(fenetre) = handle.get_window("main") else {
        return;
    };
    for nom in ["splash", "page", "bar"] {
        if let Some(ancienne) = handle.get_webview(nom) {
            let _ = ancienne.close();
        }
    }
    let (Ok(interieur), Ok(echelle)) = (fenetre.inner_size(), fenetre.scale_factor()) else {
        return;
    };
    let place = sur_la_page(interieur, echelle, etat(handle).pleine.load(Ordering::SeqCst));
    if let Err(erreur) = poser_la_barre(&fenetre, interieur).and_then(|()| poser_la_page(&fenetre, place)) {
        tracing::error!("les vues de la fenêtre n'ont pas pu être refaites : {erreur}");
        return;
    }
    // Le serveur répondait : la page y va. Sinon, son attente l'y mènera (`veiller`).
    if etat(handle).jeton().is_some() {
        aller_a_la_page(handle);
    }
}

/// La fenêtre de Moodix : ne rend la main qu'à sa fermeture.
pub fn ouvrir(options: Options) -> Result<(), Echec> {
    // L'horloge de la scène du démarrage : le lancement de ce programme (dist/scene.js).
    let debut = Instant::now();
    let depart = epoque_ms();
    let dossier = options.dossier;
    // Une seule fenêtre de Moodix : décidé avant tout le reste, avec le port ; une autre qui tourne a remis la sienne
    // devant.
    let (cible, verrou, ouvert) = match une_fenetre::placer(&options.cible, &dossier) {
        Ouverture::Montree => return Ok(()),
        Ouverture::Ici { cible, verrou, ouvert } => (cible, verrou, ouvert),
    };
    // Celles lancées après elle ont leur réponse aussitôt, même avant qu'elle existe.
    let existe: Arc<OnceLock<AppHandle>> = Arc::default();
    if let Some(ecoute) = verrou {
        let (existe, dossier) = (existe.clone(), dossier.clone());
        std::thread::spawn(move || repondre_aux_suivantes(ecoute, &dossier, &|| existe.get()));
    }
    // Le serveur d'abord, avant la fenêtre et ses vues. Rien n'écoute sur le port : il est lancé. Quelque chose
    // écoute : c'est vérifié plus bas, hors du fil de la fenêtre. Un échec est dit par l'écran de démarrage.
    let (mut enfant, mut echec) = (None, None);
    if !ouvert {
        match cible.lancer(true) {
            Ok(lance) => enfant = Some(lance),
            Err(probleme) => {
                let texte = probleme.texte();
                tracing::error!("la fenêtre n'a pas pu lancer le serveur : {texte}");
                echec = Some(echec_dit(&texte));
            }
        }
    }
    // Ce que cet ordinateur a mis aux derniers lancements, et la sorte de celui-ci : le serveur tournait déjà, ou
    // c'est le premier depuis une mise à jour (la version a changé), ou un lancement à froid.
    let historique = lancements(&cible.donnees);
    let avant = historique
        .last()
        .and_then(|dernier| dernier["version"].as_str())
        .unwrap_or_default()
        .to_string();
    let sorte = if ouvert {
        "ouvert"
    } else if !avant.is_empty() && avant != moodix_core::VERSION {
        "maj"
    } else {
        "froid"
    };
    let (salle, fond) = salle_enregistree(&cible.donnees);
    // Ce que la scène du démarrage doit savoir, la même partout (dist/scene.js) : l'horloge, la sorte de ce
    // lancement et les précédents (ses durées prévues), la salle, et la barre au-dessus de la page.
    let reglages = json!({
        "depart": depart,
        "sorte": sorte,
        "historique": historique,
        "fond": en_css(fond),
        "salle": salle,
        "bord": BORD,
        "barre": BARRE,
    });
    let vues = format!(
        "window.moodixFondDepart = '{}';\nwindow.moodixDepart = {reglages};",
        en_css(fond)
    );
    // La scène dans la page, posée dès sa création (dist/scene.js, dansLaPage) : avant sa première image.
    let scene = format!("{SCENE}\n;window.moodixScene?.dansLaPage({reglages});");
    let partage = Etat {
        port: AtomicU16::new(cible.port),
        cible,
        dossier,
        identite: options.identite,
        debut,
        depart,
        sorte,
        demarrage: Mutex::new(Demarrage {
            echec,
            ..Demarrage::default()
        }),
        serveur: Mutex::new(Serveur::default()),
        conduite: Conduite::default(),
        relance: Mutex::new(None),
        cachee: AtomicBool::new(false),
        notices: AtomicU64::new(0),
        fermetures: AtomicU64::new(0),
        demande: Mutex::new(None),
        quitte: AtomicBool::new(false),
        pleine: AtomicBool::new(false),
        fond: Mutex::new(fond),
        scripts: Scripts { vues, scene },
        #[cfg(windows)]
        regard: Mutex::new(()),
        #[cfg(windows)]
        regard_demande: AtomicBool::new(false),
        #[cfg(windows)]
        refaites_en_cours: AtomicBool::new(false),
        #[cfg(windows)]
        refaites: std::sync::atomic::AtomicU32::new(0),
        #[cfg(windows)]
        vues_placees: Mutex::new(None),
        pilotage: options.pilotage,
    };
    let construite = tauri::Builder::default()
        .manage(partage)
        .invoke_handler(tauri::generate_handler![relancer])
        .setup(move |app| {
            let ici = app.state::<Etat>();
            // À l'ouverture, la fenêtre prend la plus grande part de l'écran, au milieu : 78 % de sa largeur, 81,5 %
            // de sa hauteur (1498 × 880 sur 1920 × 1080). Jamais sous 1280 × 720.
            let (large, haute) = app
                .primary_monitor()
                .ok()
                .flatten()
                .map(|ecran| {
                    let taille = ecran.size().to_logical::<f64>(ecran.scale_factor());
                    (
                        (taille.width * 0.78).round().max(1280.0),
                        (taille.height * 0.815).round().max(720.0),
                    )
                })
                .unwrap_or((1280.0, 720.0));
            let builder = WindowBuilder::new(app, "main")
                .title("Moodix")
                .inner_size(large, haute)
                .center()
                .min_inner_size(1168.0, 720.0)
                .decorations(false)
                .shadow(true)
                .background_color(fond);
            #[cfg(all(windows, feature = "pilotage"))]
            let builder = if voilee() {
                builder
                    .visible(false)
                    .focused(false)
                    .focusable(false)
                    .skip_taskbar(true)
            } else {
                builder
            };
            let fenetre = builder.build()?;
            #[cfg(all(windows, feature = "pilotage"))]
            if voilee()
                && fenetre
                    .hwnd()
                    .is_ok_and(|systeme| moodix_machine::ecran::voiler(systeme.0 as isize))
            {
                fenetre.show()?;
            }
            // Elle existe : celles lancées après elle la remettent devant (encore en démarrage aussi).
            let _ = existe.set(app.handle().clone());
            let suivie = fenetre.clone();
            // (Les autres événements de la fenêtre, une liste ouverte, ne la regardent pas.)
            fenetre.on_window_event(move |evenement| {
                // Les vues suivent la fenêtre : sa taille, sa place (un autre écran), son échelle, son retour devant.
                if let WindowEvent::Resized(_)
                | WindowEvent::Moved(_)
                | WindowEvent::ScaleFactorChanged { .. }
                | WindowEvent::Focused(true) = evenement
                {
                    disposer(&suivie);
                }
                #[cfg(windows)]
                if let WindowEvent::Focused(true) = evenement {
                    affichage::regarder(suivie.app_handle());
                }
                // Fermer (la croix, Alt+F4, la barre des tâches) : Moodix s'arrête, sauf pendant une création.
                if let WindowEvent::CloseRequested { api, .. } = evenement {
                    api.prevent_close();
                    let handle = suivie.app_handle().clone();
                    std::thread::spawn(move || {
                        if fermeture::permise(&handle) {
                            fermer(handle);
                        }
                    });
                }
            });
            let (interieur, echelle) = (fenetre.inner_size()?, fenetre.scale_factor()?);
            let place = dessous(interieur, echelle, false);
            // La page, servie par le serveur de ce port, reçoit ses droits sur la fenêtre avant d'exister.
            app.add_capability(droits_de_la_page(ici.port()))?;
            poser_la_barre(&fenetre, interieur)?;
            poser_la_page(&fenetre, sur_la_page(interieur, echelle, false))?;
            // Devant elle, l'écran de démarrage.
            fenetre.add_child(
                vue(
                    WebviewBuilder::new("splash", WebviewUrl::App("index.html".into()))
                        .background_color(fond)
                        .initialization_script(&ici.scripts.vues)
                        // Ce qui est arrivé avant qu'il ait fini de se charger, dit de nouveau : un échec très tôt,
                        // ou le serveur qui répond déjà.
                        .on_page_load(|vue, chargement| {
                            if let PageLoadEvent::Finished = chargement.event() {
                                let (echec, repondu) = {
                                    let etat = etat(vue.app_handle());
                                    let demarrage = etat.demarrage();
                                    (demarrage.echec.clone(), demarrage.serveur)
                                };
                                if let Some(script) = echec {
                                    let _ = vue.eval(&script);
                                } else if let Some(ms) = repondu {
                                    let _ = vue.eval(format!("window.moodixEtape?.('serveur', {ms})"));
                                }
                            }
                        }),
                    &ici,
                ),
                place.position,
                place.taille,
            )?;
            // Les vues créées : remises à la taille qu'a la fenêtre maintenant, une fois traité ce qui est arrivé
            // pendant leur création (dont l'inscription de l'écoute plus haut).
            disposer_bientot(app.handle());
            // L'icône près de l'horloge : un clic rouvre la fenêtre ; son clic droit, « Ouvrir Moodix » et « Fermer
            // Moodix », qui arrête tout, même pendant une création.
            let ouvrir = MenuItem::with_id(app, "open", "Ouvrir Moodix", true, None::<&str>)?;
            let quitter = MenuItem::with_id(app, "quit", "Fermer Moodix", true, None::<&str>)?;
            let mut icone = TrayIconBuilder::with_id("moodix")
                .tooltip("Moodix")
                .menu(&Menu::with_items(app, &[&ouvrir, &quitter])?)
                .show_menu_on_left_click(false)
                .on_menu_event(|handle, evenement| match evenement.id().as_ref() {
                    "open" => rouvrir(handle),
                    "quit" => finir(handle, "« Fermer Moodix » de l'icône près de l'horloge"),
                    _ => {}
                })
                .on_tray_icon_event(|icone, evenement| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = evenement
                    {
                        rouvrir(icone.app_handle());
                    }
                });
            if let Some(image) = app.default_window_icon() {
                icone = icone.icon(image.clone());
            }
            icone.build(app)?;
            // Le serveur, hors du fil de la fenêtre.
            let handle = app.handle().clone();
            let lance = enfant.take();
            let deja = ici.demarrage().echec.clone();
            std::thread::spawn(move || match deja {
                Some(script) => {
                    if let Some(ecran) = handle.get_webview("splash") {
                        let _ = ecran.eval(&script);
                    }
                }
                None => veiller(handle, lance),
            });
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match construite {
        Ok(app) => app,
        Err(erreur) => {
            // Sans fenêtre, le serveur lancé plus haut s'arrête seul : personne ne le prend dans ses quinze
            // premières secondes (`--controle`).
            tracing::error!("la fenêtre de Moodix n'a pas pu s'ouvrir : {erreur}");
            return Err(Probleme::new(Code::MoodixNaPasPuDemarrer).avec("erreur", erreur).into());
        }
    };
    app.run(|handle, evenement| {
        if let RunEvent::Exit = evenement {
            fin_du_programme(handle);
        }
    });
    Ok(())
}

/// Le programme finit : le serveur conduit par la fenêtre est arrêté proprement et attendu un peu (jamais tué : il
/// finit seul s'il tarde). Un serveur lancé à la main reste ouvert.
fn fin_du_programme(handle: &AppHandle) {
    let etat = etat(handle);
    etat.quitte.store(true, Ordering::SeqCst);
    let (conduit, jeton) = {
        let serveur = etat.serveur();
        (serveur.conduit, serveur.jeton.clone())
    };
    if !conduit {
        tracing::info!("la fenêtre est fermée ; le serveur qu'elle ne conduisait pas reste ouvert");
        etat.conduite.couper();
        return;
    }
    tracing::info!("la fenêtre est fermée : elle arrête son serveur");
    let port = etat.port();
    let debut = Instant::now();
    // Un serveur qui démarrait encore (fermé dès l'écran de démarrage) est arrêté dès qu'il répond.
    let mut demande = jeton.as_deref().is_some_and(|jeton| lanceur::arreter(port, jeton));
    while debut.elapsed() < FIN_DU_SERVEUR {
        if !demande {
            demande = match present(port, Duration::from_secs(1)) {
                Ok(Present::Moodix(bref)) => lanceur::arreter(port, &bref.jeton),
                Ok(Present::Personne) => break,
                Ok(Present::Muet) | Err(_) => false,
            };
        } else if !ecoute(port) {
            break;
        }
        if let Some(enfant) = etat.serveur().enfant.as_mut()
            && matches!(enfant.try_wait(), Ok(Some(_)))
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    etat.conduite.couper();
}

/// Ce que la page dit par son titre (veille.js) : la scène dessinée, utilisable, prête dans sa salle, ou
/// « Fermer l'application ».
fn titre_de_la_page(vue: Webview, titre: String) {
    let handle = vue.app_handle();
    // « Fermer l'application » : le serveur s'est arrêté ; la fenêtre part, Moodix se ferme.
    if titre == FERME {
        if let Some(principale) = handle.get_window("main") {
            let _ = principale.hide();
        }
        return finir(handle, "« Fermer l'application » de la page");
    }
    let Some(reste) = titre.strip_prefix("Moodix · ") else {
        return;
    };
    let mots: Vec<&str> = reste.split(" · ").collect();
    // La scène est dessinée dans la page : l'écran de démarrage se ferme (le relais).
    if mots.contains(&MONTREE) {
        relayer(handle);
    }
    if mots.contains(&UTILISABLE) {
        let instant = ecoule(handle);
        etat(handle).demarrage().utilisable.get_or_insert(instant);
    }
    let Some(ou) = mots.iter().position(|mot| *mot == PRET) else {
        return;
    };
    let instant = ecoule(handle);
    #[cfg(windows)]
    let premiere = etat(handle).demarrage().pret.is_none();
    etat(handle).demarrage().pret.get_or_insert(instant);
    devoiler(handle);
    noter(handle);
    #[cfg(windows)]
    if premiere {
        affichage::regarder_le_depart(handle);
    } else {
        affichage::regarder(handle);
    }
    if let Some(couleur) = mots.get(ou + 1).and_then(|mot| lire_css(mot)) {
        teinter(handle, couleur);
    }
}

#[cfg(test)]
mod essais;
