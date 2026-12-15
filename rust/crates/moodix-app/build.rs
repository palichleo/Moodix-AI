//! La fenêtre : tauri-build lit `tauri.conf.json` et `capabilities/` (les droits de la barre), et prépare les pages
//! de `dist/`. Sans la fenêtre, rien à préparer.

fn main() {
    #[cfg(feature = "fenetre")]
    tauri_build::build();
}
