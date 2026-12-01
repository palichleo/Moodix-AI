// Moodix en logiciel (branche claude/logiciel, 1/12) : une fenêtre du système, sans le cadre de Windows.
// - En haut, 36 px : la barre de titre de la maquette (dist/bar.html), seule à commander la fenêtre.
// - Dessous : la page de Moodix, servie par son serveur comme dans le navigateur. Sa hauteur est celle de sa vue :
//   rien ne change dans les pages (elles se mesurent à 100vh).
// - Le serveur : celui qui tourne déjà est repris tel quel (et laissé ouvert à la fermeture) ; sinon le lanceur de
//   Moodix (scripts/launch.mjs) est démarré, et arrêté proprement à la fermeture (/api/shutdown).
// - Fermer pendant une génération (maquette, écran 41) : la fenêtre demande, dans la page. « Arrêter et fermer »
//   arrête tout ; « Continuer en arrière-plan » cache la fenêtre, et l'icône près de l'horloge la rouvre.
//   MOODIX_ROOT : le dossier de Moodix (par défaut, celui qui contient desktop/). MOODIX_PORT : son port (8787).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, RunEvent, Url, WebviewBuilder, WebviewUrl, WindowBuilder,
    WindowEvent,
};

const BAR: f64 = 36.0;
const START: Duration = Duration::from_secs(90);
// La question de la fermeture, posée dans la page (dist/ask.js).
const ASK: &str = include_str!("../dist/ask.js");
// L'adresse par laquelle la page répond à cette question ; elle n'est jamais suivie.
const ANSWER: &str = "moodix-shell";

struct Server {
    port: u16,
    // Le lanceur démarré par cette fenêtre ; rien quand Moodix tournait déjà.
    child: Mutex<Option<Child>>,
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

/// La clé de l'instance de Moodix qui répond sur ce port, s'il y en a une.
fn token(port: u16) -> Option<String> {
    let boot = get(port, "/api/bootstrap?brief=1", None)?;
    if boot.get("application")?.as_str()? != "atelier-local" {
        return None;
    }
    Some(boot.get("token")?.as_str()?.to_string())
}

/// La création en cours, s'il y en a une : ce que la question en montre.
fn running(port: u16) -> Option<serde_json::Value> {
    let job = get(port, "/api/tools/job", Some(&token(port)?))?;
    let state = job.get("state")?.as_str()?;
    if ["done", "error", "cancelled"].contains(&state) || job.get("blocked").and_then(|held| held.as_bool()) == Some(true) {
        return None;
    }
    Some(serde_json::json!({
        "media": job.get("media").and_then(|value| value.as_str()).unwrap_or("image"),
        "name": job.get("workflowName").and_then(|value| value.as_str()).unwrap_or(""),
        "fraction": job.get("fraction").and_then(|value| value.as_f64()),
    }))
}

/// L'arrêt propre : le moteur, le modèle de chat et la dictée rendent la carte et la mémoire.
fn shutdown(port: u16) {
    if let Some(key) = token(port) {
        ask(
            port,
            &format!(
                "POST /api/shutdown HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {key}\r\n\
                 Content-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        );
    }
}

fn root() -> PathBuf {
    std::env::var_os("MOODIX_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().expect("racine").to_path_buf())
}

/// Le lanceur de Moodix, sans fenêtre de console et sans ouvrir de navigateur.
fn launch(port: u16) -> std::io::Result<Child> {
    let root = root();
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

/// La fenêtre revient devant, depuis l'icône près de l'horloge.
fn reopen(handle: &AppHandle) {
    if let Some(window) = handle.get_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn main() {
    let port = std::env::var("MOODIX_PORT").ok().and_then(|value| value.parse().ok()).unwrap_or(8787u16);
    let app = tauri::Builder::default()
        .manage(Server { port, child: Mutex::new(None) })
        .setup(move |app| {
            let window = WindowBuilder::new(app, "main")
                .title("Moodix")
                .inner_size(1280.0, 720.0)
                .min_inner_size(1168.0, 720.0)
                .decorations(false)
                .shadow(true)
                .build()?;
            let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
            window.add_child(
                WebviewBuilder::new("bar", WebviewUrl::App("bar.html".into())),
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(size.width, BAR),
            )?;
            // La page de Moodix ne commande rien : elle répond seulement à la question de la fermeture.
            let answers = app.handle().clone();
            let page = window.add_child(
                WebviewBuilder::new("page", WebviewUrl::App("index.html".into())).on_navigation(move |url| {
                    if url.scheme() != ANSWER {
                        return true;
                    }
                    match url.host_str() {
                        Some("quit") => answers.exit(0),
                        Some("background") => {
                            if let Some(window) = answers.get_window("main") {
                                let _ = window.hide();
                            }
                        }
                        _ => {}
                    }
                    false
                }),
                LogicalPosition::new(0.0, BAR),
                LogicalSize::new(size.width, (size.height - BAR).max(0.0)),
            )?;
            let follow = window.clone();
            window.on_window_event(move |event| match event {
                // Les deux vues suivent la fenêtre.
                WindowEvent::Resized(physical) => {
                    let Ok(scale) = follow.scale_factor() else { return };
                    let size = physical.to_logical::<f64>(scale);
                    if let Some(bar) = follow.get_webview("bar") {
                        let _ = bar.set_size(LogicalSize::new(size.width, BAR));
                    }
                    if let Some(page) = follow.get_webview("page") {
                        let _ = page.set_position(LogicalPosition::new(0.0, BAR));
                        let _ = page.set_size(LogicalSize::new(size.width, (size.height - BAR).max(0.0)));
                    }
                }
                // Fermer (la croix, Alt+F4) pendant une génération que cette fenêtre arrêterait : elle demande.
                WindowEvent::CloseRequested { api, .. } => {
                    let server = follow.state::<Server>();
                    if server.child.lock().unwrap().is_none() {
                        return;
                    }
                    let (Some(job), Some(page)) = (running(server.port), follow.get_webview("page")) else { return };
                    api.prevent_close();
                    let _ = page.eval(format!("{ASK}\nwindow.moodixShellAsk({job});"));
                    let _ = page.set_focus();
                }
                _ => {}
            });
            // L'icône près de l'horloge : un clic rouvre la fenêtre ; son menu, « Ouvrir Moodix » et « Arrêter et quitter ».
            let open = MenuItem::with_id(app, "open", "Ouvrir Moodix", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Arrêter et quitter", true, None::<&str>)?;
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
            // Le serveur, hors du fil de la fenêtre : repris s'il tourne, démarré sinon, puis sa page.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let fail = |reason: &str| {
                    let _ = page.eval(format!("window.moodixEchec?.({reason:?})"));
                };
                if token(port).is_none() {
                    match launch(port) {
                        Ok(child) => *handle.state::<Server>().child.lock().unwrap() = Some(child),
                        Err(error) => return fail(&format!("Moodix n’a pas pu démarrer : {error}.")),
                    }
                }
                let began = Instant::now();
                while token(port).is_none() {
                    if began.elapsed() > START {
                        return fail("Moodix ne répond pas. Fermez cette fenêtre et relancez-le.");
                    }
                    std::thread::sleep(Duration::from_millis(300));
                }
                let url: Url = format!("http://127.0.0.1:{port}/").parse().expect("adresse");
                let _ = page.navigate(url);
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
