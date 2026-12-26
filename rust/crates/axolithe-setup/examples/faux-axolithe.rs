//! Un faux Axolithe pour les essais du lanceur (`tests/lanceur.rs`) : rien ne s'ouvre à l'écran.
//!
//! - `serve --port P --data-dir D` : 0.7.1 et la suite changent le format de la base ; une version plus ancienne refuse une
//!   base changée, comme le vrai. Un fichier `casse` à côté de lui : il s'arrête une fois la base changée, sans répondre.
//!   Un fichier `bloque` : un Axolithe resté pris en s'arrêtant (les données tenues, `axolithe.instance` écrit, son port fermé).
//! - Sans argument (la fenêtre) : il note sa version et ce que tient la base, à côté du lanceur.

use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::ExitCode;

use axolithe_core::ancien_nom::{dans, variable_texte};

const CHANGE: &str = "format suivant : ";

/// Il s'arrête seul au bout d'une minute : un essai coupé n'en laisse aucun.
fn rester_pris(donnees: &Path, port: &str) -> ExitCode {
    let Ok(verrou) = fs::File::create(donnees.join("axolithe.verrou")) else {
        return ExitCode::FAILURE;
    };
    let pid = std::process::id();
    let dit = format!(r#"{{"pid":{pid},"port":{port}}}"#);
    if verrou.try_lock().is_err() || fs::write(donnees.join("axolithe.instance"), dit).is_err() {
        return ExitCode::FAILURE;
    }
    std::thread::sleep(std::time::Duration::from_secs(60));
    ExitCode::SUCCESS
}

fn main() -> ExitCode {
    let lui = std::env::current_exe().unwrap_or_default();
    let ici = lui.parent().unwrap_or(Path::new("."));
    let version = ici
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let [_, _, port, _, donnees, ..] = arguments.as_slice() else {
        let racine = ici.parent().and_then(Path::parent).unwrap_or(ici);
        let base = fs::read_to_string(dans(&racine.join("Conversations"), "axolithe.sqlite")).unwrap_or_default();
        let dit = fs::write(racine.join("fenetre.txt"), format!("{version} · {base}"));
        return if dit.is_ok() {
            ExitCode::SUCCESS
        } else {
            ExitCode::FAILURE
        };
    };
    let donnees = Path::new(donnees);
    if ici.join("bloque").is_file() {
        return rester_pris(donnees, port);
    }
    let base = dans(donnees, "axolithe.sqlite");
    let tenue = fs::read_to_string(&base).unwrap_or_default();
    let change = tenue.starts_with(CHANGE);
    if version == "0.7.0" && change {
        return ExitCode::from(9);
    }
    if version != "0.7.0" && !change && fs::write(&base, format!("{CHANGE}{tenue}")).is_err() {
        return ExitCode::FAILURE;
    }
    if ici.join("casse").is_file() {
        return ExitCode::from(7);
    }
    let Ok(ecoute) = TcpListener::bind(format!("127.0.0.1:{port}")) else {
        return ExitCode::from(3);
    };
    // Il s'arrête seul : un essai coupé n'en laisse aucun.
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(60));
        std::process::exit(0);
    });
    let pid = std::process::id();
    let jeton = variable_texte("AXOLITHE_MAJ_JETON").unwrap_or_default();
    let _ = fs::write(
        dans(donnees, "axolithe.instance"),
        format!(r#"{{"pid":{pid},"port":{port}}}"#),
    );
    for flux in ecoute.incoming().flatten() {
        let mut flux = flux;
        let _ = flux.read(&mut [0u8; 2048]);
        let corps = format!(r#"{{"version":"{version}","updateNonce":"{jeton}","pid":{pid}}}"#);
        let _ = write!(
            flux,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{corps}",
            corps.len()
        );
    }
    ExitCode::SUCCESS
}
