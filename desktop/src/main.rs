// Moodix en logiciel (branche claude/logiciel, 1/12) : une fenêtre du système, sans le cadre de Windows.
// - En haut, 36 px : la barre de titre de la maquette (dist/bar.html), seule à commander la fenêtre.
// - Dessous : la page de Moodix, servie par son serveur comme dans le navigateur. Sa hauteur est celle de sa vue :
//   rien ne change dans les pages (elles se mesurent à 100vh).
// - Le serveur : celui qui tourne déjà est repris tel quel (et laissé ouvert à la fermeture) ; sinon le lanceur de
//   Moodix (scripts/launch.mjs) est démarré, et arrêté proprement à la fermeture (/api/shutdown).
//   MOODIX_ROOT : le dossier de Moodix (par défaut, celui qui contient desktop/). MOODIX_PORT : son port (8787).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{
    LogicalPosition, LogicalSize, Manager, RunEvent, Url, WebviewBuilder, WebviewUrl, WindowBuilder, WindowEvent,
};

const BAR: f64 = 36.0;
const START: Duration = Duration::from_secs(90);

struct Server {
    port: u16,
    // Le lanceur démarré par cette fenêtre ; rien quand Moodix tournait déjà.
    child: Mutex<Option<Child>>,
}

/// Une demande au serveur de Moodix, sur cet ordinateur seulement ; sa réponse entière.
fn ask(port: u16, request: &str) -> Option<String> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(800)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    stream.write_all(request.as_bytes()).ok()?;
    let mut answer = String::new();
    let _ = stream.read_to_string(&mut answer);
    Some(answer)
}

/// La clé de l'instance de Moodix qui répond sur ce port, s'il y en a une.
fn token(port: u16) -> Option<String> {
    let answer = ask(
        port,
        &format!("GET /api/bootstrap?brief=1 HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"),
    )?;
    if !answer.contains("atelier-local") {
        return None;
    }
    let from = answer.find("\"token\":\"")? + 9;
    let length = answer[from..].find('"')?;
    Some(answer[from..from + length].to_string())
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
            let page = window.add_child(
                WebviewBuilder::new("page", WebviewUrl::App("index.html".into())),
                LogicalPosition::new(0.0, BAR),
                LogicalSize::new(size.width, (size.height - BAR).max(0.0)),
            )?;
            // Les deux vues suivent la fenêtre.
            let follow = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Resized(physical) = event {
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
            });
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
