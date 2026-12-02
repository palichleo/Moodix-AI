// Moodix en logiciel (1/12) : une fenêtre du système, sans le cadre de Windows.
// - En haut, 36 px : la barre de titre de la maquette (dist/bar.html), seule à commander la fenêtre. (0.6.584) Elle
//   fait le tour de la fenêtre : sa vue est au fond, toute la fenêtre, et continue sur 10 px à gauche, à droite et en
//   bas (le cadre, où l'on attrape le bord). Agrandie, la fenêtre n'a plus que la barre du haut.
// - Dans le cadre : la page de Moodix, servie par son serveur comme dans le navigateur. Sa hauteur est celle de sa
//   vue : rien ne change dans les pages (elles se mesurent à 100vh). Ses coins arrondis et son liseré sont dessinés
//   dans la page (public/moodix.css, `html[data-fenetre='cadre']`), car une vue ne s'arrondit pas.
// - Devant elle, l'écran de démarrage (dist/index.html), jusqu'à ce que la page se dise prête : ses polices, le
//   Studio et ses images sont alors chargés, et rien ne se dessine en deux fois (sa demande du 1/12).
// - Le serveur : celui qui tourne déjà est repris tel quel (et laissé ouvert à la fin) ; sinon le lanceur de Moodix
//   (scripts/launch.mjs) est démarré, et arrêté proprement à la fin (/api/shutdown).
// - Fermer (sa décision du 1/12 : « cette question, elle doit jamais s'afficher ») ne ferme pas et ne demande rien :
//   la fenêtre se range près de l'horloge, une petite fenêtre en bas à droite le dit, et ce qui tourne continue.
//   Le modèle de chat local, lui, est rendu : fenêtre fermée, il ne doit pas garder la mémoire sans qu'on le sache.
//   Un clic sur l'icône rouvre la fenêtre ; son clic droit, « Fermer Moodix », arrête tout, même une génération.
//   MOODIX_ROOT : le dossier de Moodix (par défaut, celui où se trouve ce programme). MOODIX_PORT : son port (8787).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::window::Color;
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, RunEvent, Url, Webview, WebviewBuilder, WebviewUrl,
    WebviewWindowBuilder, Window, WindowBuilder, WindowEvent,
};

const BAR: f64 = 36.0;
// Le cadre, à gauche, à droite et en bas ; dans la couleur de la barre (#070609, la page étant en #0c0b0e).
const EDGE: f64 = 10.0;
const FRAME: Color = Color(7, 6, 9, 255);
// Les vues posées dans le cadre, sous la barre.
const UNDER: [&str; 2] = ["page", "splash"];
// Ce que le serveur peut mettre à répondre ; puis ce que la page peut mettre à se dire prête.
const START: Duration = Duration::from_secs(90);
const READY_WITHIN: Duration = Duration::from_secs(25);
// La petite fenêtre de la fermeture : sa taille, son écart aux bords, le temps qu'elle reste.
const NOTICE: (f64, f64) = (340.0, 76.0);
const NOTICE_GAP: f64 = 16.0;
const NOTICE_FOR: Duration = Duration::from_secs(6);
// Le titre que la page prend quand elle est prête (WATCH) : la fenêtre le lit, personne ne le voit.
const READY: &str = "Moodix · prêt";
// Posé dans la page de Moodix à sa création : elle n'a aucun droit sur la fenêtre, elle dit seulement « prête »
// quand son démarrage est fini (public/app.js, firstScreens : `data-ready` sur <html>).
const WATCH: &str = r#"(() => {
  if (location.hostname !== '127.0.0.1') return;
  const said = () => { document.title = 'Moodix · prêt'; };
  const watch = () => {
    const root = document.documentElement;
    if (root.dataset.ready) return said();
    new MutationObserver((list, observer) => {
      if (!root.dataset.ready) return;
      observer.disconnect();
      said();
    }).observe(root, { attributes: true, attributeFilter: ['data-ready'] });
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

struct Server {
    port: u16,
    // Le lanceur démarré par cette fenêtre ; rien quand Moodix tournait déjà.
    child: Mutex<Option<Child>>,
    // La fenêtre est rangée près de l'horloge.
    hidden: AtomicBool,
    // Le numéro de la dernière petite fenêtre de fermeture montrée.
    notices: AtomicU64,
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

/// L'arrêt propre : le moteur, le modèle de chat et la dictée rendent la carte et la mémoire.
fn shutdown(port: u16) {
    if let Some(key) = token(port) {
        post(port, "/api/shutdown", &key);
    }
}

/// Fenêtre fermée : le modèle de chat local est rendu (comme par son bouton d'arrêt : la dictée, la voix et les
/// modèles gardés entre deux créations avec lui). Faux tant qu'il faut attendre : une création ou une réponse est en
/// cours, et rien ne les arrête. Vrai quand il n'y a plus rien à rendre (un modèle en ligne, rien de chargé).
fn release(port: u16) -> bool {
    let Some(key) = token(port) else { return true };
    let Some(status) = get(port, "/api/status", Some(&key)) else { return true };
    if !status["remote"].is_null() || !matches!(status["state"].as_str(), Some("ready" | "loading")) {
        return true;
    }
    if !status["toolJob"].is_null() || status["busy"].as_bool() == Some(true) {
        return false;
    }
    post(port, "/api/stop", &key);
    true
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

/// La page est prête (ou a trop tardé) : la barre va au bout, puis l'écran de démarrage laisse la place.
fn reveal(handle: &AppHandle) {
    let Some(splash) = handle.get_webview("splash") else { return };
    let _ = splash.eval("window.moodixAvance?.(1)");
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(260));
        let _ = splash.close();
    });
}

/// La petite fenêtre de la fermeture, fermée si elle est encore là.
fn drop_notice(handle: &AppHandle) {
    let turn = handle.state::<Server>().notices.fetch_add(1, Ordering::SeqCst);
    if let Some(notice) = handle.get_webview_window(&format!("notice-{turn}")) {
        let _ = notice.close();
    }
}

/// La fenêtre revient devant, depuis l'icône près de l'horloge ou la petite fenêtre de la fermeture.
fn reopen(handle: &AppHandle) {
    handle.state::<Server>().hidden.store(false, Ordering::SeqCst);
    drop_notice(handle);
    if let Some(window) = handle.get_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Fermer : la fenêtre rangée, dit en bas à droite de l'écran, et le modèle de chat local rendu dès que rien ne
/// tourne. Hors du fil de la fenêtre : une fenêtre ne se crée pas depuis l'événement d'une autre.
fn put_away(handle: AppHandle) {
    let server = handle.state::<Server>();
    server.hidden.store(true, Ordering::SeqCst);
    let port = server.port;
    let Some(main) = handle.get_window("main") else { return };
    let _ = main.hide();
    drop_notice(&handle);
    let turn = server.notices.load(Ordering::SeqCst);
    // En bas à droite de l'écran où était la fenêtre, au-dessus de la barre des tâches.
    if let Some(monitor) = main.current_monitor().ok().flatten().or(main.primary_monitor().ok().flatten()) {
        let (scale, area) = (monitor.scale_factor(), monitor.work_area());
        let right = (area.position.x as f64 + area.size.width as f64) / scale;
        let bottom = (area.position.y as f64 + area.size.height as f64) / scale;
        let built = WebviewWindowBuilder::new(&handle, format!("notice-{turn}"), WebviewUrl::App("notice.html".into()))
            .title("Moodix")
            .inner_size(NOTICE.0, NOTICE.1)
            .position(right - NOTICE.0 - NOTICE_GAP, bottom - NOTICE.1 - NOTICE_GAP)
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .shadow(true)
            .build();
        if let Ok(notice) = built {
            // Un clic dessus (elle prend alors le focus) rouvre Moodix.
            let again = handle.clone();
            notice.on_window_event(move |event| {
                if let WindowEvent::Focused(true) = event {
                    reopen(&again);
                }
            });
        }
    }
    // Elle part seule ; et le modèle local est rendu, tout de suite ou à la fin de ce qui tourne.
    let (began, mut released, mut asked) = (Instant::now(), false, None::<Instant>);
    while handle.state::<Server>().hidden.load(Ordering::SeqCst) {
        // Demandé tout de suite, puis toutes les trois secondes tant qu'une création ou une réponse est en cours.
        if !released && asked.map_or(true, |at| at.elapsed() > Duration::from_secs(3)) {
            released = release(port);
            asked = Some(Instant::now());
        }
        let shown = handle.state::<Server>().notices.load(Ordering::SeqCst) == turn;
        if shown && began.elapsed() > NOTICE_FOR {
            drop_notice(&handle);
        }
        if released && (!shown || began.elapsed() > NOTICE_FOR) {
            break;
        }
        std::thread::sleep(Duration::from_millis(400));
    }
}

fn main() {
    let port = std::env::var("MOODIX_PORT").ok().and_then(|value| value.parse().ok()).unwrap_or(8787u16);
    let app = tauri::Builder::default()
        .manage(Server {
            port,
            child: Mutex::new(None),
            hidden: AtomicBool::new(false),
            notices: AtomicU64::new(0),
            full: AtomicBool::new(false),
        })
        .invoke_handler(tauri::generate_handler![accueil])
        .setup(move |app| {
            let window = WindowBuilder::new(app, "main")
                .title("Moodix")
                .inner_size(1280.0, 720.0)
                .min_inner_size(1168.0, 720.0)
                .decorations(false)
                .shadow(true)
                .background_color(FRAME)
                .build()?;
            let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
            let (position, room) = under(size, false);
            // La barre au fond, toute la fenêtre : son haut est la barre de titre, le reste le cadre des vues.
            window.add_child(
                WebviewBuilder::new("bar", WebviewUrl::App("bar.html".into())).background_color(FRAME),
                LogicalPosition::new(0.0, 0.0),
                size,
            )?;
            // La page de Moodix ne commande rien de la fenêtre : elle dit seulement qu'elle est prête, par son titre.
            let page = window.add_child(
                WebviewBuilder::new("page", WebviewUrl::App("vide.html".into()))
                    // (0.6.572) Sans cela, sous Windows, Tauri prend pour lui tout ce qu'on dépose dans la vue et la
                    // page ne reçoit rien : aucune prise ne se glissait de la Sortie vers une case, aucun fichier
                    // ne se déposait (constaté le 2/12 sur la page Objet 3D). La page garde son glisser-déposer.
                    .disable_drag_drop_handler()
                    .initialization_script(WATCH)
                    .initialization_script(FRAMED)
                    .on_document_title_changed(|webview, title| {
                        if title == READY {
                            reveal(webview.app_handle());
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
                WebviewBuilder::new("splash", WebviewUrl::App("index.html".into())),
                position,
                room,
            )?;
            let follow = window.clone();
            window.on_window_event(move |event| match event {
                // Les vues suivent la fenêtre.
                WindowEvent::Resized(_) => lay_out(&follow),
                // Fermer (la croix, Alt+F4) : jamais de question, rien ne s'arrête ; la fenêtre se range.
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let handle = follow.app_handle().clone();
                    std::thread::spawn(move || put_away(handle));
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
                    "quit" => handle.exit(0),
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
            // Le serveur, hors du fil de la fenêtre : repris s'il tourne, démarré sinon, puis sa page sous l'écran de
            // démarrage, qui reste jusqu'à ce qu'elle soit prête.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let fail = |reason: &str| {
                    let _ = splash.eval(format!("window.moodixEchec?.({reason:?})"));
                };
                if token(port).is_none() {
                    let Some(root) = root() else {
                        return fail("Moodix.exe doit rester dans le dossier de Moodix : remettez-le à sa place.");
                    };
                    match launch(port, root) {
                        Ok(child) => *handle.state::<Server>().child.lock().unwrap() = Some(child),
                        // Node.js absent de cet ordinateur : dit en clair (le lanceur .cmd le disait).
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                            return fail("Moodix a besoin de Node.js 22 ou plus récent : installez-le (nodejs.org), puis relancez Moodix.")
                        }
                        Err(error) => return fail(&format!("Moodix n’a pas pu démarrer : {error}.")),
                    }
                }
                let began = Instant::now();
                while token(port).is_none() {
                    if began.elapsed() > START {
                        return fail("Moodix ne répond pas. Fermez-le par son icône près de l’horloge, puis relancez-le.");
                    }
                    std::thread::sleep(Duration::from_millis(300));
                }
                let _ = splash.eval("window.moodixAvance?.(0.6)");
                let url: Url = format!("http://127.0.0.1:{port}/").parse().expect("adresse");
                let _ = page.navigate(url);
                // Une page qui ne se dit jamais prête (une version d'avant) : montrée quand même.
                std::thread::sleep(READY_WITHIN);
                reveal(&handle);
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("la fenêtre de Moodix n'a pas pu s'ouvrir");
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            let server = handle.state::<Server>();
            let Some(mut child) = server.child.lock().unwrap().take() else { return };
            shutdown(server.port);
            // Le lanceur finit avec son serveur ; au-delà de dix secondes, il est arrêté.
            let began = Instant::now();
            while began.elapsed() < Duration::from_secs(10) {
                if matches!(child.try_wait(), Ok(Some(_))) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            let _ = child.kill();
        }
    });
}
