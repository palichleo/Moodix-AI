// Moodix dans une fenêtre (maquette technique du 1/12) : la page du serveur de Moodix, donnée par MOODIX_URL,
// dans une fenêtre du système. Rien d'autre encore : ni lancement du serveur, ni barre de titre à nous.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{WebviewUrl, WebviewWindowBuilder};

fn main() {
    let url = std::env::var("MOODIX_URL").unwrap_or_else(|_| "http://127.0.0.1:8795/".into());
    tauri::Builder::default()
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse().expect("MOODIX_URL")))
                .title("Moodix")
                .inner_size(1280.0, 720.0)
                .min_inner_size(1168.0, 720.0)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("la fenêtre de Moodix n'a pas pu s'ouvrir");
}
