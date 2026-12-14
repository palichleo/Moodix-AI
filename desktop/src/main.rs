// Moodix en logiciel (1/12) : une fenêtre du système, sans le cadre de Windows.
// - En haut, 40 px : la barre de titre de la maquette (dist/bar.html), seule à commander la fenêtre. (0.6.584) Elle
//   fait le tour de la fenêtre : sa vue est au fond, toute la fenêtre, et continue sur 5 px à gauche, à droite et en
//   bas (le cadre, où l'on attrape le bord). Agrandie, la fenêtre n'a plus que la barre du haut.
// - Dans le cadre : la page de Moodix, servie par son serveur comme dans le navigateur. Sa hauteur est celle de sa
//   vue : rien ne change dans les pages (elles se mesurent à 100vh). Ses coins arrondis et son liseré sont dessinés
//   dans la page (public/moodix.css, `html[data-fenetre='cadre']`), car une vue ne s'arrondit pas. (0.6.592) La barre
//   et le cadre ont la couleur du fond de la page, celle de la salle choisie (tint) : seul le liseré se voit.
// - Devant elle, l'écran de démarrage (dist/index.html). (0.6.601) La scène du démarrage (dist/scene.js), réglée sur
//   l'horloge du lancement de ce programme : l'écran de démarrage la montre dès sa première image ; la page la pose
//   aussi dès la sienne (scene.js, dansLaPage), et quand elle l'a dessinée, l'écran de démarrage se ferme sans que
//   rien ne change (relay). La page montre ensuite ses morceaux quand ils sont prêts, puis l'Éclipse rejoint la
//   barre (fly). Une page d'avant la 0.6.601 garde le comportement d'avant : l'écran reste jusqu'à ce qu'elle se
//   dise prête.
//   Les temps de chaque lancement sont notés (data/demarrage.json) : la scène prévoit sur ceux de cet ordinateur.
// - Le serveur : celui qui tourne déjà est repris tel quel (et laissé ouvert à la fin) ; sinon le lanceur de Moodix
//   (scripts/launch.mjs) est démarré, (0.6.601) avant même la fenêtre, et arrêté proprement à la fin (/api/shutdown).
// - Une seule fenêtre de Moodix (0.6.588) : Moodix.exe relancé alors qu'il tourne (rangé près de l'horloge, ou encore
//   en train de démarrer) ne démarre rien ; il demande à celui qui tourne de remettre sa fenêtre devant, puis s'arrête
//   (claim). Jamais deux serveurs sur le même dossier.
// - Fermer (la croix, Alt+F4 ; sa demande du 2/12) arrête Moodix proprement, comme « Fermer Moodix » : la carte et la
//   mémoire sont rendues. Jamais de question (sa décision du 1/12). Seule exception, une création faite ou qui attend
//   son tour : la fenêtre se range près de l'horloge, une petite fenêtre en bas à droite le dit, et Moodix se ferme à
//   sa fin, en le disant de même (close).
//   Un clic sur l'icône rouvre la fenêtre ; son clic droit, « Fermer Moodix », arrête tout, même une génération.
//   MOODIX_ROOT : le dossier de Moodix (par défaut, celui où se trouve ce programme). MOODIX_PORT : son port (8787).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::window::Color;
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, RunEvent, Url, Webview, WebviewBuilder, WebviewUrl,
    WebviewWindowBuilder, Window, WindowBuilder, WindowEvent,
};

const BAR: f64 = 40.0;
// Le cadre, à gauche, à droite et en bas (0.6.592 : 5 px, sa demande ; 10 px avant).
const EDGE: f64 = 5.0;
// (0.6.592, piste C) La barre et le cadre ont exactement la couleur du fond de la page : le `--room-bg` de la salle
// choisie (public/moodix.css). Au démarrage, celle de la salle enregistrée (data/preferences.json, saved_room) ; puis
// celle que la page dit (WATCH, tint). Salle inconnue : la Salle.
const ROOMS: [(&str, Color); 6] = [
    ("salle", Color(0x0c, 0x0b, 0x0e, 255)),
    ("ecran", Color(0x16, 0x15, 0x1a, 255)),
    ("nuit", Color(0x0a, 0x0d, 0x14, 255)),
    ("velours", Color(0x13, 0x0b, 0x10, 255)),
    ("tirage", Color(0x0f, 0x0d, 0x0b, 255)),
    ("lavande", Color(0x11, 0x0f, 0x18, 255)),
];
// Les vues qui prennent la couleur de la salle : la barre (et le cadre), la page, l'écran de démarrage.
const TINTED: [&str; 3] = ["bar", "page", "splash"];
// Les vues posées dans le cadre, sous la barre.
const UNDER: [&str; 2] = ["page", "splash"];
// Ce que le serveur peut mettre à répondre ; puis ce que la page peut mettre à se dire prête.
const START: Duration = Duration::from_secs(90);
const READY_WITHIN: Duration = Duration::from_secs(25);
// (0.6.601) Le serveur est demandé tous les dixièmes de seconde (trois avant). Un serveur de cet ordinateur accepte une
// connexion aussitôt : au lancement, s'il n'a rien accepté en 150 ms, rien n'écoute. L'Éclipse de l'écran de
// démarrage s'efface sur place devant une page d'avant la 0.6.601 (dist/scene.js, EFFACE), puis il se ferme.
const POLL: Duration = Duration::from_millis(100);
const PROBE: Duration = Duration::from_millis(150);
const FADE: Duration = Duration::from_millis(470);
// (0.6.601) La scène du démarrage, posée dans la page (dansLaPage) et lue par l'écran de démarrage et la barre.
const SCENE: &str = include_str!("../dist/scene.js");
// L'Éclipse de la barre (dist/bar.html : la barre de 40 px, son bouton de 40 px à 3 px du bord, l'icône de 18 px),
// dans la fenêtre : son centre et sa taille, la cible du vol de l'Éclipse de la page.
const ECLIPSE: (f64, f64, f64) = (23.0, 20.0, 18.0);
// Les temps des derniers lancements, gardés pour les prévoir (data/demarrage.json) : la scène en prend les médianes.
const LAUNCHES: &str = "demarrage.json";
const KEPT: usize = 40;
const MISPLACED: &str = "Moodix.exe doit rester dans le dossier de Moodix : remettez-le à sa place.";
// La petite fenêtre de la fermeture : sa taille, son écart aux bords, le temps qu'elle reste.
const NOTICE: (f64, f64) = (340.0, 76.0);
const NOTICE_GAP: f64 = 16.0;
const NOTICE_FOR: Duration = Duration::from_secs(6);
// Fermée : ce que rien ne doit se créer pour que Moodix s'arrête (entre deux créations d'une file, rien ne se fait
// une seconde) ; après une création, avant de dire qu'il se ferme. Et ce que la page peut mettre à répondre.
const IDLE: Duration = Duration::from_millis(1500);
const SETTLE: Duration = Duration::from_secs(3);
const ASKED_WITHIN: Duration = Duration::from_millis(1500);
// Une seule fenêtre : ce qu'une fenêtre lancée demande à celle qui tourne, ce qu'elle répond, et le temps laissé à
// celle-ci pour répondre ou pour finir de se fermer.
const ASK: &str = "moodix ouvrir";
const OPENED: &str = "moodix ouvert";
const CLOSING: &str = "moodix ferme";
const CLAIM_WITHIN: Duration = Duration::from_secs(30);
// Posé dans la petite fenêtre de la fermeture quand la création est finie et que Moodix se ferme (dist/notice.html).
const NOTICE_END: &str = "window.moodixFin = true;";
// Ce que la page dit à la fenêtre, par son titre (WATCH) : la fenêtre le lit, personne ne le voit. Un seul titre dit
// tout, car deux titres posés l'un après l'autre peuvent n'être lus qu'une fois : « Moodix », puis ses mots séparés
// par « · ». (0.6.592) « prêt » et le fond de sa salle, de nouveau à chaque salle choisie : « Moodix · prêt ·
// #0c0b0e ». (0.6.601) Avant, ce que dit la scène du démarrage (dist/scene.js) : « scène » (dessinée dans la page),
// « utilisable », « vol » et le départ du vol (ou « vol place », l'Éclipse effacée sur place) :
// « Moodix · scène · utilisable · vol 1764972000123.4 640 351 104 23 20 18 · prêt · #0c0b0e ».
const READY: &str = "prêt";
const SHOWN: &str = "scène";
const USABLE: &str = "utilisable";
const FLIGHT: &str = "vol ";
// (0.6.592) Le titre de « Fermer l'application » (Paramètres) : le serveur est arrêté, la fenêtre se ferme aussi.
const CLOSED: &str = "Moodix · fermé";
// Posé dans la page de Moodix à sa création : elle n'a aucun droit sur la fenêtre, elle dit seulement « prête »
// quand son démarrage est fini (public/app.js, firstScreens : `data-ready` sur <html>), le fond de sa salle
// (`data-room`, public/room.mjs), et qu'elle a arrêté Moodix (`window.moodixFermer`, public/app.js). (0.6.601) La
// scène y ajoute ses mots (`window.moodixDire`), tous gardés dans le titre.
const WATCH: &str = r#"(() => {
  if (location.hostname !== '127.0.0.1') return;
  const words = { scene: '', utilisable: '', vol: '', pret: '' };
  let closed = false;
  const title = () => {
    if (!closed) document.title = ['Moodix', ...Object.values(words).filter(Boolean)].join(' · ');
  };
  window.moodixDire = (key, said) => {
    if (!(key in words)) return;
    words[key] = String(said);
    title();
  };
  const ready = () => {
    const fond = getComputedStyle(document.documentElement).getPropertyValue('--room-bg').trim().toLowerCase();
    words.pret = 'prêt' + (/^#[0-9a-f]{6}$/.test(fond) ? ' · ' + fond : '');
    title();
  };
  window.moodixFermer = () => {
    closed = true;
    document.title = 'Moodix · fermé';
  };
  const watch = () => {
    const root = document.documentElement;
    const look = () => root.dataset.ready && ready();
    new MutationObserver(look).observe(root, { attributes: true, attributeFilter: ['data-ready', 'data-room'] });
    look();
  };
  if (document.documentElement) watch();
  else addEventListener('DOMContentLoaded', watch, { once: true });
})();"#;
// Posé aussi dans la page : elle tourne dans la fenêtre (`data-fenetre` sur <html>, « cadre » ou « plein » quand la
// fenêtre est agrandie), ce que ses styles lisent. Gardé pour la session de la vue : une page rechargée le sait
// avant de se dessiner. `window.moodixCadre` est appelé par la fenêtre (frame) quand cela change.
const FRAMED: &str = r#"(() => {
  if (location.hostname !== '127.0.0.1') return;
  let plein = false;
  try { plein = sessionStorage.getItem('moodix-cadre') === 'plein'; } catch {}
  const put = () => { document.documentElement.dataset.fenetre = plein ? 'plein' : 'cadre'; };
  window.moodixCadre = value => {
    plein = !!value;
    try { sessionStorage.setItem('moodix-cadre', plein ? 'plein' : 'cadre'); } catch {}
    if (document.documentElement) put();
  };
  if (document.documentElement) put();
  else new MutationObserver((list, observer) => {
    if (!document.documentElement) return;
    observer.disconnect();
    put();
  }).observe(document, { childList: true });
})();"#;

/// (0.6.601) Ce que la fenêtre voit du démarrage : les temps (ms depuis le lancement de ce programme), notés pour la
/// prochaine fois (data/demarrage.json), et ce que l'écran de démarrage doit savoir s'il se charge après.
#[derive(Default)]
struct Boot {
    server: Option<u64>,
    page: Option<u64>,
    usable: Option<u64>,
    ready: Option<u64>,
    // L'échec, à dire à l'écran de démarrage (moodixEchec) : redit quand il a fini de se charger, car un échec très
    // tôt (Node.js absent, Moodix.exe déplacé) arrive avant lui.
    failure: Option<String>,
    // L'écran de démarrage a laissé la place à la page.
    relayed: bool,
    // Le dernier vol transmis à la barre (le titre le redit à chaque changement).
    flight: String,
    // Ce lancement est noté.
    noted: bool,
}

struct Server {
    port: u16,
    // (0.6.601) Le lancement de ce programme : l'horloge de la scène (ms depuis 1970, et le même instant ici), sa
    // sorte (« froid », « ouvert » : le serveur tournait déjà, « maj » : le premier après une mise à jour), la version.
    began: Instant,
    depart: f64,
    sorte: &'static str,
    version: String,
    boot: Mutex<Boot>,
    // Le lanceur démarré par cette fenêtre ; rien quand Moodix tournait déjà. (0.6.601) Démarré avant la fenêtre.
    child: Arc<Mutex<Option<Child>>>,
    // La fenêtre est rangée près de l'horloge.
    hidden: AtomicBool,
    // Le numéro de la dernière petite fenêtre de fermeture montrée.
    notices: AtomicU64,
    // Le numéro de la dernière fermeture (la croix) : celle d'avant, rouverte entre-temps, n'attend plus rien.
    closes: AtomicU64,
    // Moodix s'arrête : une fenêtre lancée maintenant attend qu'il soit parti.
    quitting: AtomicBool,
    // La fenêtre est agrandie : plus de cadre autour de la page.
    full: AtomicBool,
}

/// La place des vues sous la barre : dans le cadre, ou jusqu'aux bords de la fenêtre agrandie.
fn under(size: LogicalSize<f64>, full: bool) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    let edge = if full { 0.0 } else { EDGE };
    (
        LogicalPosition::new(edge, BAR),
        LogicalSize::new((size.width - 2.0 * edge).max(0.0), (size.height - BAR - edge).max(0.0)),
    )
}

/// Dit à une vue sous la barre si elle a un cadre (ses coins arrondis, son liseré) ou si elle va jusqu'aux bords.
fn frame(view: &Webview, full: bool) {
    let _ = view.eval(format!("window.moodixCadre?.({full})"));
}

/// La salle enregistrée (Paramètres › Interface), avant que la page soit là : rien ne change de couleur à son
/// arrivée. Sans dossier, sans fichier ou salle inconnue : la Salle. (0.6.601) Son nom aussi, que la scène pose dans
/// la page dès sa première image (le fond et les coins du cadre).
fn saved_room() -> (&'static str, Color) {
    let room = root()
        .and_then(|folder| std::fs::read_to_string(folder.join("data").join("preferences.json")).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|saved| saved["room"]["room"].as_str().map(String::from));
    *ROOMS.iter().find(|(name, _)| Some(*name) == room.as_deref()).unwrap_or(&ROOMS[0])
}

/// (0.6.601) L'heure, en ms depuis 1970 : celle que les pages lisent (performance.timeOrigin + performance.now()).
fn epoch_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|since| since.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

/// (0.6.601) Le temps depuis le lancement de ce programme, en ms.
fn elapsed(handle: &AppHandle) -> u64 {
    handle.state::<Server>().began.elapsed().as_millis() as u64
}

/// (0.6.601) Quelque chose écoute sur ce port : une connexion, rien de plus. Un serveur de cet ordinateur l'accepte
/// aussitôt ; s'il ne l'a pas fait en 150 ms, rien n'écoute (Windows peut, lui, mettre une seconde à le dire).
fn listening(port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), PROBE).is_ok()
}

/// (0.6.601) La version de Moodix dans son dossier (package.json).
fn version_of(folder: &std::path::Path) -> Option<String> {
    let text = std::fs::read_to_string(folder.join("package.json")).ok()?;
    Some(serde_json::from_str::<Value>(&text).ok()?["version"].as_str()?.to_string())
}

/// (0.6.601) Les lancements notés sur cet ordinateur (data/demarrage.json), les plus récents à la fin ; aucun sans
/// fichier, ou s'il est illisible.
fn launches(folder: &std::path::Path) -> Vec<Value> {
    std::fs::read_to_string(folder.join("data").join(LAUNCHES))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|saved| saved["lancements"].as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(Value::is_object)
        .collect()
}

/// (0.6.601) Ce lancement noté, une fois, quand la page se dit prête : ses temps (ms depuis le lancement), sa sorte
/// et la version. Les KEPT derniers sont gardés ; le fichier est écrit à côté puis renommé (jamais à moitié).
fn note(handle: &AppHandle) {
    let server = handle.state::<Server>();
    let record = {
        let mut boot = server.boot.lock().unwrap();
        if boot.noted {
            return;
        }
        boot.noted = true;
        let mut record = json!({
            "depart": server.depart.round() as u64,
            "version": server.version,
            "sorte": server.sorte,
        });
        let moments =
            [("serveur", boot.server), ("page", boot.page), ("utilisable", boot.usable), ("pret", boot.ready)];
        for (name, moment) in moments {
            if let Some(ms) = moment {
                record[name] = json!(ms);
            }
        }
        record
    };
    let Some(folder) = root() else { return };
    std::thread::spawn(move || {
        let data = folder.join("data");
        let mut kept = launches(&folder);
        kept.push(record);
        let kept = kept.split_off(kept.len().saturating_sub(KEPT));
        let Ok(text) = serde_json::to_string_pretty(&json!({ "lancements": kept })) else { return };
        let written = data.join(format!("{LAUNCHES}.{}", std::process::id()));
        if std::fs::write(&written, text).is_ok() && std::fs::rename(&written, data.join(LAUNCHES)).is_err() {
            let _ = std::fs::remove_file(&written);
        }
    });
}

/// (0.6.601) Ce que l'écran de démarrage dit d'un échec : la raison, en texte JavaScript sûr (guillemets, retours).
fn failing(reason: &str) -> String {
    format!("window.moodixEchec?.({})", serde_json::to_string(reason).unwrap_or_else(|_| "''".into()))
}

/// (0.6.601) Le lanceur n'a pas pu démarrer : dit en clair (Node.js absent de cet ordinateur : le lanceur .cmd le
/// disait).
fn launch_failure(error: &std::io::Error) -> String {
    if error.kind() == std::io::ErrorKind::NotFound {
        return "Moodix a besoin de Node.js 22 ou plus récent : installez-le (nodejs.org), puis relancez Moodix.".into();
    }
    format!("Moodix n’a pas pu démarrer : {error}.")
}

/// « #rrggbb », comme la page et les feuilles de style l'écrivent.
fn css(color: Color) -> String {
    format!("#{:02x}{:02x}{:02x}", color.0, color.1, color.2)
}

/// Une couleur dite par la page : « #rrggbb » seulement.
fn parse_css(text: &str) -> Option<Color> {
    let hex = text.strip_prefix('#').filter(|hex| hex.len() == 6 && hex.is_ascii())?;
    let part = |at: usize| u8::from_str_radix(&hex[at..at + 2], 16).ok();
    Some(Color(part(0)?, part(2)?, part(4)?, 255))
}

/// La salle change : la fenêtre, ses vues et la barre de titre (son `--bg`, dist/bar.html) prennent son fond.
fn tint(handle: &AppHandle, color: Color) {
    if let Some(window) = handle.get_window("main") {
        let _ = window.set_background_color(Some(color));
    }
    for label in TINTED {
        if let Some(view) = handle.get_webview(label) {
            let _ = view.set_background_color(Some(color));
        }
    }
    let script = format!("window.moodixFond?.('{}')", css(color));
    for label in ["bar", "splash"] {
        if let Some(view) = handle.get_webview(label) {
            let _ = view.eval(&script);
        }
    }
}

/// Les vues suivent la fenêtre : la barre est toute la fenêtre (le cadre), les autres dans le cadre.
fn lay_out(window: &Window) {
    // Réduite, elle n'a plus de taille : rien ne bouge jusqu'à son retour.
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let (Ok(physical), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = physical.to_logical::<f64>(scale);
    let full = window.is_maximized().unwrap_or(false);
    let changed = window.state::<Server>().full.swap(full, Ordering::SeqCst) != full;
    if let Some(bar) = window.get_webview("bar") {
        let _ = bar.set_size(size);
    }
    let (position, room) = under(size, full);
    for label in UNDER {
        if let Some(view) = window.get_webview(label) {
            let _ = view.set_position(position);
            let _ = view.set_size(room);
            if changed {
                frame(&view, full);
            }
        }
    }
}

/// L'Éclipse de la barre : l'accueil de la page, comme son logo dans le navigateur (public/app.js, moodixAccueil).
/// La barre ne commande pas la page : elle le demande ici, et rien d'autre ne le peut.
#[tauri::command]
fn accueil(webview: Webview) {
    if webview.label() != "bar" {
        return;
    }
    let Some(page) = webview.app_handle().get_webview("page") else { return };
    let _ = page.set_focus();
    let _ = page.eval("window.moodixAccueil?.()");
}

/// Une demande au serveur de Moodix, sur cet ordinateur seulement ; le corps de sa réponse.
fn ask(port: u16, request: &str) -> Option<String> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(800)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    stream.write_all(request.as_bytes()).ok()?;
    let mut answer = String::new();
    let _ = stream.read_to_string(&mut answer);
    let (head, body) = answer.split_once("\r\n\r\n")?;
    if !head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        return Some(body.to_string());
    }
    // Une réponse envoyée par morceaux : leur taille en hexadécimal, puis leur contenu.
    let (mut rest, mut whole) = (body, String::new());
    while let Some((size, after)) = rest.split_once("\r\n") {
        let length = usize::from_str_radix(size.trim(), 16).ok()?;
        if length == 0 || after.len() < length {
            break;
        }
        whole.push_str(&after[..length]);
        rest = after[length..].trim_start_matches("\r\n");
    }
    Some(whole)
}

fn get(port: u16, path: &str, key: Option<&str>) -> Option<serde_json::Value> {
    let authorization = key.map(|key| format!("Authorization: Bearer {key}\r\n")).unwrap_or_default();
    let body = ask(
        port,
        &format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{authorization}Connection: close\r\n\r\n"),
    )?;
    serde_json::from_str(&body).ok()
}

fn post(port: u16, path: &str, key: &str) -> Option<String> {
    ask(
        port,
        &format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {key}\r\n\
             Content-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
        ),
    )
}

/// La clé de l'instance de Moodix qui répond sur ce port, s'il y en a une.
fn token(port: u16) -> Option<String> {
    let boot = get(port, "/api/bootstrap?brief=1", None)?;
    if boot.get("application")?.as_str()? != "atelier-local" {
        return None;
    }
    Some(boot.get("token")?.as_str()?.to_string())
}

/// L'arrêt propre : le moteur, le modèle de chat et la dictée rendent la carte et la mémoire. Faux si le serveur ne
/// répond pas (pas encore là).
fn shutdown(port: u16) -> bool {
    let Some(key) = token(port) else { return false };
    post(port, "/api/shutdown", &key);
    true
}

/// Fenêtre fermée sur un Moodix qu'elle n'a pas démarré (il tournait déjà, il reste ouvert) : le modèle de chat local
/// est rendu tout de même (comme par son bouton d'arrêt : la dictée, la voix et les modèles gardés entre deux créations
/// avec lui). Rien si une création ou une réponse est en cours, ou s'il n'y a rien à rendre (un modèle en ligne).
fn release(port: u16) {
    let Some(key) = token(port) else { return };
    let Some(status) = get(port, "/api/status", Some(&key)) else { return };
    if !status["remote"].is_null() || !matches!(status["state"].as_str(), Some("ready" | "loading")) {
        return;
    }
    if !status["toolJob"].is_null() || status["busy"].as_bool() == Some(true) {
        return;
    }
    post(port, "/api/stop", &key);
}

/// Ce que la fenêtre qui démarre fait du port posé à côté de celui du serveur (claim).
enum Lock {
    // Le sien : elle est la seule, et répond à celles lancées après elle (answer).
    Held(TcpListener),
    // Celle qui tourne a remis sa fenêtre devant : celle-ci ne démarre rien.
    Shown,
    // Rien de Moodix n'y répond (un autre programme tient ce port, ou Windows le refuse) : elle démarre comme avant.
    Without,
}

/// Une seule fenêtre de Moodix : un port de cet ordinateur seulement, celui du serveur moins un (8786), pris dès le
/// lancement, avant tout le reste. Déjà pris, Moodix tourne : il lui est demandé de remettre sa fenêtre devant, même
/// encore en train de démarrer (il répond dès que sa fenêtre existe). Il se ferme (il rend la carte) : il est attendu,
/// puis sa place est reprise. Sans réponse au bout de trente secondes, la fenêtre démarre comme avant : le serveur qui
/// tourne est alors repris tel quel (token), jamais un second démarré à côté.
fn claim(port: u16) -> Lock {
    let address = SocketAddr::from(([127, 0, 0, 1], port.wrapping_sub(1)));
    let began = Instant::now();
    loop {
        match TcpListener::bind(address) {
            Ok(listener) => return Lock::Held(listener),
            Err(error) if error.kind() != std::io::ErrorKind::AddrInUse => return Lock::Without,
            Err(_) => {}
        }
        match knock(address).as_deref() {
            Some(OPENED) => return Lock::Shown,
            // Il se ferme, ou ne répond pas encore : demandé de nouveau.
            Some(CLOSING) | None => {}
            Some(_) => return Lock::Without,
        }
        if began.elapsed() > CLAIM_WITHIN {
            return Lock::Without;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}

/// Demandé à la fenêtre qui tient le port : sa réponse, ou rien si personne ne répond.
fn knock(address: SocketAddr) -> Option<String> {
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(800)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    stream.write_all(format!("{ASK}\n").as_bytes()).ok()?;
    // (Fermé d'ici en premier : l'attente de Windows qui suit une connexion reste de ce côté, et le port de la
    // fenêtre qui se ferme est libre dès qu'elle part.)
    let line = read_line(&mut stream);
    (!line.is_empty()).then_some(line)
}

/// Une ligne, de 64 octets au plus, sans son retour ; vide à la fin de la connexion ou au bout de son attente.
fn read_line(stream: &mut TcpStream) -> String {
    let (mut line, mut byte) = (Vec::new(), [0u8; 1]);
    while line.len() < 64 && matches!(stream.read(&mut byte), Ok(1)) && byte[0] != b'\n' {
        line.push(byte[0]);
    }
    String::from_utf8_lossy(&line).into_owned()
}

/// Les fenêtres lancées après celle-ci : la sienne revient devant, et elles s'arrêtent ; Moodix se fermant, elles
/// attendent qu'il soit parti.
fn answer(listener: TcpListener, handle: AppHandle) {
    for stream in listener.incoming() {
        let Ok(mut stream) = stream else { continue };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        if read_line(&mut stream) != ASK {
            continue;
        }
        let quitting = handle.state::<Server>().quitting.load(Ordering::SeqCst);
        let _ = stream.write_all(format!("{}\n", if quitting { CLOSING } else { OPENED }).as_bytes());
        if !quitting {
            reopen(&handle);
        }
        // Jusqu'à ce que l'autre ferme.
        let _ = stream.read(&mut [0u8; 1]);
    }
}

/// Une création est en cours ou attend son tour : le serveur en fait une (toolJob, jusqu'à ce que la carte soit
/// rendue), ou la page en a d'autres à faire, qui partiront seules (la file du Studio, une série de la Bobine, son
/// film exporté : public/app.js, moodixCreations). Ni une réponse du chat, ni ce qui attend l'utilisateur (une
/// proposition, une file en pause). `key` : la clé du serveur, demandée une fois, et de nouveau s'il a redémarré.
fn making(handle: &AppHandle, key: &mut Option<String>) -> bool {
    let port = handle.state::<Server>().port;
    let ask = |key: &Option<String>| key.as_deref().and_then(|given| get(port, "/api/status", Some(given)));
    let mut status = ask(key).filter(|status| status.get("state").is_some());
    if status.is_none() {
        *key = token(port);
        status = ask(key);
    }
    let over = |job: &serde_json::Value| matches!(job["state"].as_str(), Some("done" | "error" | "cancelled"));
    if status.as_ref().is_some_and(|status| status["toolJob"].is_object() && !over(&status["toolJob"])) {
        return true;
    }
    // La page, elle, le dit à son évaluation ; rien si elle ne répond pas (pas encore là, ou une version d'avant).
    let Some(page) = handle.get_webview("page") else { return false };
    let (tell, told) = std::sync::mpsc::channel();
    let asked = page.eval_with_callback("Boolean(window.moodixCreations?.())", move |result| {
        let _ = tell.send(result);
    });
    asked.is_ok() && told.recv_timeout(ASKED_WITHIN).is_ok_and(|result| result.trim() == "true")
}

/// Moodix s'arrête, comme par « Fermer Moodix » (RunEvent::Exit) ; une fenêtre lancée entre-temps l'attend.
fn finish(handle: &AppHandle) {
    handle.state::<Server>().quitting.store(true, Ordering::SeqCst);
    handle.exit(0);
}

/// Le dossier de Moodix. MOODIX_ROOT le dit ; sinon c'est le dossier où se trouve ce programme (« Moodix.exe » à la
/// racine de Moodix, sa demande du 2/12 : son icône visible dans le dossier), reconnu à son lanceur. Une version de
/// travail, lancée depuis son dossier de compilation, prend celui qui contient desktop/ ; le programme distribué,
/// lui, ne garde aucun chemin de l'ordinateur qui l'a compilé (0.6.571) : sorti de son dossier, il le dit.
fn root() -> Option<PathBuf> {
    if let Some(given) = std::env::var_os("MOODIX_ROOT") {
        return Some(PathBuf::from(given));
    }
    let beside = std::env::current_exe().ok().and_then(|program| program.parent().map(PathBuf::from));
    if let Some(folder) = beside.filter(|folder| folder.join("scripts").join("launch.mjs").is_file()) {
        return Some(folder);
    }
    #[cfg(debug_assertions)]
    return PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().map(PathBuf::from);
    #[cfg(not(debug_assertions))]
    None
}

/// Le lanceur de Moodix, sans fenêtre de console et sans ouvrir de navigateur.
fn launch(port: u16, root: PathBuf) -> std::io::Result<Child> {
    let mut command = Command::new("node");
    command
        .arg(root.join("scripts").join("launch.mjs"))
        .arg(format!("--port={port}"))
        .current_dir(&root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command.spawn()
}

/// (0.6.601) Le relais : la page a dessiné la scène de l'écran de démarrage, à la même horloge (dist/scene.js) ;
/// l'écran de démarrage se ferme, et rien ne change à l'écran.
fn relay(handle: &AppHandle) {
    {
        let server = handle.state::<Server>();
        let mut boot = server.boot.lock().unwrap();
        boot.page.get_or_insert(server.began.elapsed().as_millis() as u64);
        boot.relayed = true;
    }
    if let Some(splash) = handle.get_webview("splash") {
        let _ = splash.close();
    }
}

/// Une page qui ne pose pas la scène (d'avant la 0.6.601) est prête, ou une page a trop tardé : l'Éclipse de l'écran
/// de démarrage s'efface sur place, puis il laisse la place ; l'icône de la barre revient. Rien après le relais.
fn reveal(handle: &AppHandle) {
    {
        let server = handle.state::<Server>();
        let mut boot = server.boot.lock().unwrap();
        if boot.relayed {
            return;
        }
        boot.relayed = true;
    }
    show_icon(handle);
    let Some(splash) = handle.get_webview("splash") else { return };
    let _ = splash.eval("window.moodixEffacer?.()");
    std::thread::spawn(move || {
        std::thread::sleep(FADE);
        let _ = splash.close();
    });
}

/// (0.6.601) L'icône de l'Éclipse revient dans la barre, sans vol (dist/bar.html).
fn show_icon(handle: &AppHandle) {
    if let Some(bar) = handle.get_webview("bar") {
        let _ = bar.eval("window.moodixIcone?.()");
    }
}

/// (0.6.601) Le vol de l'Éclipse, tel que la page le dit (« vol » et sept nombres : son départ en ms depuis 1970,
/// son centre et sa taille au départ, puis à l'arrivée, dans la fenêtre) : transmis à la barre, qui en dessine la fin
/// au même instant (dist/bar.html, moodixVol). « vol place » : effacée sur place, l'icône revient.
fn fly(handle: &AppHandle, words: &str) {
    {
        let server = handle.state::<Server>();
        let mut boot = server.boot.lock().unwrap();
        if boot.flight == words {
            return;
        }
        boot.flight = words.to_string();
    }
    let Some(bar) = handle.get_webview("bar") else { return };
    let numbers: Vec<f64> = words.split(' ').filter_map(|word| word.parse::<f64>().ok()).collect();
    let &[depart, x0, y0, s0, x1, y1, s1] = numbers.as_slice() else {
        let _ = bar.eval("window.moodixIcone?.()");
        return;
    };
    if numbers.iter().any(|number| !number.is_finite()) {
        let _ = bar.eval("window.moodixIcone?.()");
        return;
    }
    let _ = bar.eval(format!(
        "window.moodixVol?.({{ depart: {depart}, x0: {x0}, y0: {y0}, s0: {s0}, x1: {x1}, y1: {y1}, s1: {s1} }})"
    ));
}

/// La petite fenêtre de la fermeture, fermée si elle est encore là.
fn drop_notice(handle: &AppHandle) {
    let turn = handle.state::<Server>().notices.fetch_add(1, Ordering::SeqCst);
    if let Some(notice) = handle.get_webview_window(&format!("notice-{turn}")) {
        let _ = notice.close();
    }
}

/// La fenêtre revient devant, depuis l'icône près de l'horloge, la petite fenêtre de la fermeture ou Moodix.exe lancé
/// de nouveau (answer) : rangée par la croix, elle ne se ferme plus à la fin de la création (close).
fn reopen(handle: &AppHandle) {
    handle.state::<Server>().hidden.store(false, Ordering::SeqCst);
    drop_notice(handle);
    if let Some(window) = handle.get_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// La petite fenêtre de la fermeture, en bas à droite de l'écran où était la fenêtre, au-dessus de la barre des
/// tâches : Moodix reste ouvert le temps d'une création, ou (`end`) elle est finie et il se ferme. Un clic dessus (elle
/// prend alors le focus) rouvre Moodix.
fn notice(handle: &AppHandle, end: bool) {
    drop_notice(handle);
    let turn = handle.state::<Server>().notices.load(Ordering::SeqCst);
    let Some(main) = handle.get_window("main") else { return };
    let Some(monitor) = main.current_monitor().ok().flatten().or(main.primary_monitor().ok().flatten()) else {
        return;
    };
    let (scale, area) = (monitor.scale_factor(), monitor.work_area());
    let right = (area.position.x as f64 + area.size.width as f64) / scale;
    let bottom = (area.position.y as f64 + area.size.height as f64) / scale;
    let mut builder = WebviewWindowBuilder::new(handle, format!("notice-{turn}"), WebviewUrl::App("notice.html".into()))
        .title("Moodix")
        .inner_size(NOTICE.0, NOTICE.1)
        .position(right - NOTICE.0 - NOTICE_GAP, bottom - NOTICE.1 - NOTICE_GAP)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .shadow(true);
    if end {
        builder = builder.initialization_script(NOTICE_END);
    }
    if let Ok(notice) = builder.build() {
        let again = handle.clone();
        notice.on_window_event(move |event| {
            if let WindowEvent::Focused(true) = event {
                reopen(&again);
            }
        });
    }
}

/// Fermer (la croix, Alt+F4) : la fenêtre part aussitôt. Rien ne se crée : Moodix s'arrête proprement, comme par
/// « Fermer Moodix ». Une création est en cours ou attend son tour (making) : il reste près de l'horloge, le dit en
/// bas à droite, et à sa fin (rien de plus pendant trois secondes) dit qu'il se ferme, puis se ferme ; un clic sur la
/// petite fenêtre, sur l'icône ou un Moodix.exe relancé l'en empêche (reopen). Hors du fil de la fenêtre : une
/// fenêtre ne se crée pas depuis l'événement d'une autre, et le serveur est attendu.
fn close(handle: AppHandle) {
    let server = handle.state::<Server>();
    let turn = server.closes.fetch_add(1, Ordering::SeqCst) + 1;
    server.hidden.store(true, Ordering::SeqCst);
    if let Some(main) = handle.get_window("main") {
        let _ = main.hide();
    }
    let still = || {
        let server = handle.state::<Server>();
        server.hidden.load(Ordering::SeqCst) && server.closes.load(Ordering::SeqCst) == turn
    };
    // La clé du serveur ; depuis quand rien ne se crée ; si une création a été vue ; ce qui a été dit, et quand
    // (`true` : la fin).
    let (mut key, mut free, mut made, mut said) = (None, None::<Instant>, false, None::<(bool, Instant)>);
    while still() {
        if making(&handle, &mut key) {
            free = None;
            // Dit au début ; et de nouveau si une autre création part après celle dite finie.
            if !made || matches!(said, Some((true, _))) {
                notice(&handle, false);
                said = Some((false, Instant::now()));
            }
            made = true;
        } else {
            free.get_or_insert_with(Instant::now);
        }
        let quiet = free.map_or(Duration::ZERO, |at| at.elapsed());
        if !still() {
            return;
        }
        if !made && quiet >= IDLE {
            return leave(&handle);
        }
        if made && quiet >= SETTLE {
            match said {
                Some((true, at)) if at.elapsed() >= NOTICE_FOR => return leave(&handle),
                Some((true, _)) => {}
                _ => {
                    notice(&handle, true);
                    said = Some((true, Instant::now()));
                }
            }
        }
        // « Moodix reste ouvert » part seul.
        if let Some((false, at)) = said {
            if at.elapsed() > NOTICE_FOR {
                drop_notice(&handle);
                said = None;
            }
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

/// Moodix s'arrête par la croix : sur un serveur qu'elle n'a pas démarré, le modèle de chat local est rendu d'abord.
fn leave(handle: &AppHandle) {
    let server = handle.state::<Server>();
    if server.child.lock().unwrap().is_none() {
        release(server.port);
    }
    finish(handle);
}

fn main() {
    // (0.6.601) L'horloge de la scène du démarrage : le lancement de ce programme (dist/scene.js).
    let began = Instant::now();
    let depart = epoch_ms();
    let port = std::env::var("MOODIX_PORT").ok().and_then(|value| value.parse().ok()).unwrap_or(8787u16);
    // Une seule fenêtre de Moodix : décidé avant tout le reste ; une autre qui tourne a remis la sienne devant.
    let lock = match claim(port) {
        Lock::Shown => return,
        Lock::Held(listener) => Some(listener),
        Lock::Without => None,
    };
    // (0.6.601) Le lanceur d'abord, avant la fenêtre et ses vues : il les attendait (démarré à 1,2 s chez lui, le
    // 4/12, pour une fenêtre là à 0,2 s). Rien n'écoute sur le port : il est démarré. Quelque chose écoute : c'est
    // vérifié plus bas, hors du fil de la fenêtre (token). Un échec est dit par l'écran de démarrage, une fois chargé.
    let folder = root();
    let running = listening(port);
    let (mut child, mut failure) = (None, None);
    if !running {
        match folder.clone() {
            None => failure = Some(failing(MISPLACED)),
            Some(at) => match launch(port, at) {
                Ok(started) => child = Some(started),
                Err(error) => failure = Some(failing(&launch_failure(&error))),
            },
        }
    }
    let child = Arc::new(Mutex::new(child));
    // (0.6.601) Ce que cet ordinateur a mis aux derniers lancements, et la sorte de celui-ci : le serveur tournait
    // déjà, ou c'est le premier depuis une mise à jour (la version a changé), ou un lancement à froid.
    let version = folder.as_deref().and_then(version_of).unwrap_or_default();
    let history = folder.as_deref().map(launches).unwrap_or_default();
    let before = history.last().and_then(|last| last["version"].as_str()).unwrap_or_default().to_string();
    let sorte = if running {
        "ouvert"
    } else if !before.is_empty() && before != version {
        "maj"
    } else {
        "froid"
    };
    let built = tauri::Builder::default()
        .manage(Server {
            port,
            began,
            depart,
            sorte,
            version,
            boot: Mutex::new(Boot { failure, ..Boot::default() }),
            child: child.clone(),
            hidden: AtomicBool::new(false),
            notices: AtomicU64::new(0),
            closes: AtomicU64::new(0),
            quitting: AtomicBool::new(false),
            full: AtomicBool::new(false),
        })
        .invoke_handler(tauri::generate_handler![accueil])
        .setup(move |app| {
            // (0.6.592) La couleur de la salle enregistrée, dès la fenêtre ; ses deux vues locales la prennent avant
            // de se dessiner (dist/bar.html et dist/index.html, moodixFond).
            let (salle, fond) = saved_room();
            // (0.6.601) Ce que la scène du démarrage doit savoir, la même partout (dist/scene.js) : l'horloge, la
            // sorte de ce lancement et les précédents (ses durées prévues), la salle, et la cible du vol de
            // l'Éclipse (l'icône de la barre, la page posée dans le cadre sous la barre).
            let options = json!({
                "depart": depart,
                "sorte": sorte,
                "historique": history,
                "fond": css(fond),
                "salle": salle,
                "bord": EDGE,
                "barre": BAR,
                "cible": [ECLIPSE.0, ECLIPSE.1, ECLIPSE.2],
            });
            let start = format!("window.moodixFondDepart = '{}';\nwindow.moodixDepart = {options};", css(fond));
            // La scène dans la page, posée dès sa création (dist/scene.js, dansLaPage) : avant sa première image.
            let scene = format!("{SCENE}\n;window.moodixScene?.dansLaPage({options});");
            // (0.6.893, Léo le 13/12 : « un petit peu trop petite dans l'écran ») À l'ouverture, la fenêtre prend la plus
            // grande part de l'écran, au milieu : 78 % de sa largeur, 81,5 % de sa hauteur (1498 × 880 sur 1920 × 1080).
            // Jamais sous 1280 × 720, sa taille d'avant, qui reste celle d'un écran qu'on ne sait pas lire.
            let (wide, tall) = app
                .primary_monitor()
                .ok()
                .flatten()
                .map(|monitor| {
                    let screen = monitor.size().to_logical::<f64>(monitor.scale_factor());
                    ((screen.width * 0.78).round().max(1280.0), (screen.height * 0.815).round().max(720.0))
                })
                .unwrap_or((1280.0, 720.0));
            let window = WindowBuilder::new(app, "main")
                .title("Moodix")
                .inner_size(wide, tall)
                .center()
                .min_inner_size(1168.0, 720.0)
                .decorations(false)
                .shadow(true)
                .background_color(fond)
                .build()?;
            // Les fenêtres lancées après elle, dès qu'elle existe : elle revient devant (encore en démarrage aussi).
            if let Some(listener) = lock {
                let handle = app.handle().clone();
                std::thread::spawn(move || answer(listener, handle));
            }
            let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
            let (position, room) = under(size, false);
            // La barre au fond, toute la fenêtre : son haut est la barre de titre, le reste le cadre des vues.
            window.add_child(
                WebviewBuilder::new("bar", WebviewUrl::App("bar.html".into()))
                    .background_color(fond)
                    .initialization_script(&start),
                LogicalPosition::new(0.0, 0.0),
                size,
            )?;
            // La page de Moodix ne commande rien de la fenêtre : elle lui parle par son titre (WATCH).
            // (0.6.922) La vue attend le serveur sur la page vide du navigateur, dans la couleur de la salle
            // (background_color) : la page de Moodix prend sa place dans l'historique au lieu de s'y ajouter. Une page
            // à nous (dist/vide.html) restait derrière elle : le bouton Retour de la souris (ou Alt+←) y revenait, un
            // écran vide, et Avancer rechargeait Moodix.
            let page = window.add_child(
                WebviewBuilder::new("page", WebviewUrl::External("about:blank".parse().expect("adresse")))
                    // (0.6.572) Sans cela, sous Windows, Tauri prend pour lui tout ce qu'on dépose dans la vue et la
                    // page ne reçoit rien : aucune prise ne se glissait de la Sortie vers une case, aucun fichier
                    // ne se déposait (constaté le 2/12 sur la page Objet 3D). La page garde son glisser-déposer.
                    .disable_drag_drop_handler()
                    .background_color(fond)
                    .initialization_script(WATCH)
                    .initialization_script(FRAMED)
                    .initialization_script(&scene)
                    .on_document_title_changed(|webview, title| {
                        let handle = webview.app_handle();
                        // « Fermer l'application » : le serveur s'est arrêté ; la fenêtre part, Moodix se ferme.
                        if title == CLOSED {
                            if let Some(main) = handle.get_window("main") {
                                let _ = main.hide();
                            }
                            return finish(handle);
                        }
                        let Some(rest) = title.strip_prefix("Moodix · ") else { return };
                        let words: Vec<&str> = rest.split(" · ").collect();
                        // (0.6.601) La scène est dessinée dans la page : l'écran de démarrage se ferme (le relais).
                        if words.contains(&SHOWN) {
                            relay(handle);
                        }
                        if words.contains(&USABLE) {
                            let at = elapsed(handle);
                            handle.state::<Server>().boot.lock().unwrap().usable.get_or_insert(at);
                        }
                        if let Some(flight) = words.iter().find_map(|word| word.strip_prefix(FLIGHT)) {
                            fly(handle, flight);
                        }
                        let Some(at) = words.iter().position(|word| *word == READY) else { return };
                        let moment = elapsed(handle);
                        handle.state::<Server>().boot.lock().unwrap().ready.get_or_insert(moment);
                        reveal(handle);
                        note(handle);
                        if let Some(color) = words.get(at + 1).and_then(|word| parse_css(word)) {
                            tint(handle, color);
                        }
                    })
                    // Une page (re)chargée apprend si la fenêtre est agrandie.
                    .on_page_load(|webview, payload| {
                        if let PageLoadEvent::Finished = payload.event() {
                            frame(&webview, webview.app_handle().state::<Server>().full.load(Ordering::SeqCst));
                        }
                    }),
                position,
                room,
            )?;
            // Devant elle, l'écran de démarrage.
            let splash = window.add_child(
                WebviewBuilder::new("splash", WebviewUrl::App("index.html".into()))
                    .background_color(fond)
                    .initialization_script(&start)
                    // (0.6.601) Ce qui est arrivé avant qu'il ait fini de se charger, dit de nouveau : un échec très
                    // tôt (Node.js absent, Moodix.exe déplacé), ou le serveur qui répond déjà.
                    .on_page_load(|view, payload| {
                        if let PageLoadEvent::Finished = payload.event() {
                            let server = view.app_handle().state::<Server>();
                            let (failure, answered) = {
                                let boot = server.boot.lock().unwrap();
                                (boot.failure.clone(), boot.server)
                            };
                            if let Some(script) = failure {
                                let _ = view.eval(&script);
                            } else if let Some(ms) = answered {
                                let _ = view.eval(format!("window.moodixEtape?.('serveur', {ms})"));
                            }
                        }
                    }),
                position,
                room,
            )?;
            let follow = window.clone();
            window.on_window_event(move |event| match event {
                // Les vues suivent la fenêtre.
                WindowEvent::Resized(_) => lay_out(&follow),
                // Fermer (la croix, Alt+F4) : jamais de question ; Moodix s'arrête, sauf pendant une création.
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let handle = follow.app_handle().clone();
                    std::thread::spawn(move || close(handle));
                }
                _ => {}
            });
            // L'icône près de l'horloge : un clic rouvre la fenêtre ; son clic droit, « Ouvrir Moodix » et « Fermer
            // Moodix », qui arrête tout, même pendant une génération.
            let open = MenuItem::with_id(app, "open", "Ouvrir Moodix", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Fermer Moodix", true, None::<&str>)?;
            let mut tray = TrayIconBuilder::with_id("moodix")
                .tooltip("Moodix")
                .menu(&Menu::with_items(app, &[&open, &quit])?)
                .show_menu_on_left_click(false)
                .on_menu_event(|handle, event| match event.id().as_ref() {
                    "open" => reopen(handle),
                    "quit" => finish(handle),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        reopen(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            // Le serveur, hors du fil de la fenêtre : repris s'il tourne, attendu sinon, puis sa page sous l'écran de
            // démarrage, qui reste jusqu'à ce qu'elle ait posé la scène (ou, d'avant la 0.6.601, qu'elle soit prête).
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                // (0.6.601) La raison en texte JavaScript sûr, gardée pour l'écran de démarrage qui se chargerait
                // après (on_page_load) ; l'icône de la barre revient, aucun vol ne viendra.
                let fail = |script: String| {
                    handle.state::<Server>().boot.lock().unwrap().failure = Some(script.clone());
                    show_icon(&handle);
                    let _ = splash.eval(&script);
                };
                let early = handle.state::<Server>().boot.lock().unwrap().failure.clone();
                if let Some(script) = early {
                    return fail(script);
                }
                // Ce qui écoute sur le port n'est pas Moodix, ou n'a pas répondu : le lanceur est démarré comme
                // avant, qui dit ce qui tient le port. (Fermé pendant ce temps : rien n'est démarré, que personne
                // n'arrêterait.)
                if running && token(port).is_none() {
                    if handle.state::<Server>().quitting.load(Ordering::SeqCst) {
                        return;
                    }
                    let Some(root) = root() else { return fail(failing(MISPLACED)) };
                    match launch(port, root) {
                        Ok(child) => *handle.state::<Server>().child.lock().unwrap() = Some(child),
                        Err(error) => return fail(failing(&launch_failure(&error))),
                    }
                }
                // (0.6.601) Demandé seulement quand il écoute : sans lui, Windows refait sa demande de connexion
                // toutes les 500 ms avant d'abandonner, et le serveur était vu jusqu'à une demi-seconde après.
                let waited = Instant::now();
                while !(listening(port) && token(port).is_some()) {
                    if waited.elapsed() > START {
                        return fail(failing(
                            "Moodix ne répond pas. Fermez-le par son icône près de l’horloge, puis relancez-le.",
                        ));
                    }
                    std::thread::sleep(POLL);
                }
                // (0.6.601) Le serveur répond : noté, et dit à l'écran de démarrage (sa ligne, si elle était là).
                let answered = elapsed(&handle);
                handle.state::<Server>().boot.lock().unwrap().server = Some(answered);
                let _ = splash.eval(format!("window.moodixEtape?.('serveur', {answered})"));
                let url: Url = format!("http://127.0.0.1:{port}/").parse().expect("adresse");
                let _ = page.navigate(url);
                // Une page qui ne pose pas la scène et ne se dit jamais prête (une version d'avant) : montrée quand
                // même.
                std::thread::sleep(READY_WITHIN);
                reveal(&handle);
            });
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match built {
        Ok(app) => app,
        Err(error) => {
            // (0.6.601) Sans fenêtre, le lanceur démarré plus haut ne reste pas seul : son serveur s'arrête avec lui.
            if let Some(mut started) = child.lock().unwrap().take() {
                let _ = started.kill();
            }
            panic!("la fenêtre de Moodix n'a pas pu s'ouvrir : {error}");
        }
    };
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            let server = handle.state::<Server>();
            server.quitting.store(true, Ordering::SeqCst);
            let Some(mut child) = server.child.lock().unwrap().take() else { return };
            // Le lanceur finit avec son serveur ; au-delà de dix secondes, il est arrêté. (0.6.588) Un serveur qui
            // démarrait encore (fermé par la croix dès l'écran de démarrage) est arrêté dès qu'il répond.
            let (began, mut asked, mut tried) = (Instant::now(), false, None::<Instant>);
            while began.elapsed() < Duration::from_secs(10) {
                if matches!(child.try_wait(), Ok(Some(_))) {
                    return;
                }
                if !asked && tried.map_or(true, |at| at.elapsed() > Duration::from_millis(500)) {
                    asked = shutdown(server.port);
                    tried = Some(Instant::now());
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            let _ = child.kill();
        }
    });
}
