//! Axolithe, la fenêtre et son lanceur.
//!
//! - `lanceur` : trouver, reprendre, remplacer ou lancer le serveur d'Axolithe (`axolithe serve`, un processus à part),
//!   le conduire (`/api/lifecycle`), et `axolithe --navigateur`, `axolithe relancer`. Sans bibliothèque graphique.
//! - `fenetre` (trait `fenetre`) : la fenêtre du système, Tauri (WebView2 sous Windows, WebKitGTK sous Linux,
//!   WKWebView sous Mac) : la barre de titre, l'écran de démarrage, la page, l'icône près de l'horloge.

#[cfg(feature = "fenetre")]
pub mod fenetre;
pub mod lanceur;
