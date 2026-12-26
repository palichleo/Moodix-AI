//! Sous Windows, le programme porte son icône, sa version et son manifeste (les contrôles communs v6 que la fenêtre
//! demande ; sans eux, le programme ne démarre pas). Ailleurs, rien.

fn main() {
    println!("cargo:rerun-if-changed=../axolithe-app/icons/icon.ico");
    #[cfg(windows)]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        ressources();
    }
}

#[cfg(windows)]
fn ressources() {
    use tauri_winres::{VersionInfo, WindowsResource};
    let nombre = |nom: &str| {
        std::env::var(nom)
            .ok()
            .and_then(|valeur| valeur.parse::<u64>().ok())
            .unwrap_or(0)
    };
    let version = (nombre("CARGO_PKG_VERSION_MAJOR") << 48)
        | (nombre("CARGO_PKG_VERSION_MINOR") << 32)
        | (nombre("CARGO_PKG_VERSION_PATCH") << 16);
    let texte = std::env::var("CARGO_PKG_VERSION").unwrap_or_default();
    let mut ressource = WindowsResource::new();
    ressource
        .set_manifest(include_str!("windows-manifeste.xml"))
        .set_version_info(VersionInfo::FILEVERSION, version)
        .set_version_info(VersionInfo::PRODUCTVERSION, version)
        .set("FileVersion", &texte)
        .set("ProductVersion", &texte)
        .set("ProductName", "Axolithe")
        .set("FileDescription", "Axolithe")
        .set("CompanyName", "Axolithe")
        .set("InternalName", "axolithe")
        .set("OriginalFilename", "axolithe.exe")
        // L'identifiant que Windows prend pour l'icône d'un programme (celui de Tauri).
        .set_icon_with_id("../axolithe-app/icons/icon.ico", "32512");
    // Pour tout ce qui se lie ici, essais compris : un essai qui lie la fenêtre a besoin du manifeste lui aussi.
    if let Err(erreur) = ressource.compile_for_everything() {
        println!("cargo:warning=les informations du programme n'ont pas pu être écrites : {erreur}");
        std::process::exit(1);
    }
}
