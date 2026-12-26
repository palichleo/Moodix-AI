//! Le relais que chaque version pose sous l'ancien nom du programme (`src/bin/relais.rs`) : un lanceur d'avant, qui ne
//! connaît que ce nom, lance par lui le vrai programme (`examples/faux-axolithe.rs`), le voit répondre et l'arrête.

#![cfg(windows)]
#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "un essai : ce qui manque le fait échouer"
)]

use std::fs;
use std::path::Path;
use std::process::{Child, Command};
use std::time::{Duration, Instant};

use axolithe_core::ancien_nom::avant;
use axolithe_setup::disposition::{lire_json, nom_programme};

/// Une version comme le paquet la pose : le relais sous l'ancien nom, le vrai programme à côté.
fn version(racine: &Path) -> std::path::PathBuf {
    let place = racine.join("versions/0.7.1");
    fs::create_dir_all(&place).unwrap();
    let relais = Path::new(env!("CARGO_BIN_EXE_axolithe-relais"));
    let faux = relais.with_file_name("examples").join("faux-axolithe.exe");
    fs::copy(faux, place.join(nom_programme())).expect("cargo test -p axolithe-setup le compile");
    fs::copy(relais, place.join(avant(nom_programme()))).unwrap();
    place.join(avant(nom_programme()))
}

fn jusqu_a<T>(quoi: &str, mut vu: impl FnMut() -> Option<T>) -> T {
    let debut = Instant::now();
    loop {
        if let Some(vu) = vu() {
            return vu;
        }
        assert!(debut.elapsed() < Duration::from_secs(20), "attendu en vain : {quoi}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn servir(relais: &Path, donnees: &Path, port: u16) -> Child {
    Command::new(relais)
        .args(["serve", "--port", &port.to_string(), "--data-dir"])
        .arg(donnees)
        .spawn()
        .unwrap()
}

#[test]
fn le_relais_tue_de_force_arrete_le_vrai_programme() {
    let ici = tempfile::tempdir().unwrap();
    let relais = version(ici.path());
    let port = axolithe_essais::port_libre();
    let mut lance = servir(&relais, ici.path(), port);
    let instance = ici.path().join("axolithe.instance");
    let dite: serde_json::Value = jusqu_a("le programme", || lire_json(&instance));
    assert_eq!(dite["port"], port);
    assert_ne!(dite["pid"], lance.id());
    jusqu_a("sa réponse", || std::net::TcpStream::connect(("127.0.0.1", port)).ok());
    lance.kill().unwrap();
    lance.wait().unwrap();
    jusqu_a("son arrêt", || std::net::TcpListener::bind(("127.0.0.1", port)).ok());
}

#[test]
fn le_relais_rend_le_code_du_vrai_programme() {
    let ici = tempfile::tempdir().unwrap();
    let relais = version(ici.path());
    fs::write(relais.with_file_name("casse"), b"").unwrap();
    let fin = servir(&relais, ici.path(), axolithe_essais::port_libre())
        .wait()
        .unwrap();
    assert_eq!(fin.code(), Some(7));
}
