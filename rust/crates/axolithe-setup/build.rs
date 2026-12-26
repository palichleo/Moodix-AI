//! Sous Windows, l'installeur et le lanceur (celui que visent les raccourcis) portent l'icône d'Axolithe, leur nom et
//! leur version. Ailleurs, rien.

fn main() {
    println!("cargo:rerun-if-changed=../axolithe-app/icons/icon.ico");
    #[cfg(windows)]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        for (programme, nom) in [
            ("installer-axolithe", "Installer Axolithe"),
            ("axolithe-lanceur", "Axolithe"),
            ("axolithe-relais", "Axolithe"),
        ] {
            if let Err(erreur) = ressources(programme, nom) {
                println!("cargo:warning=les informations de {programme} n'ont pas pu être écrites : {erreur}");
                std::process::exit(1);
            }
        }
    }
}

#[cfg(windows)]
fn ressources(programme: &str, nom: &str) -> std::io::Result<()> {
    use tauri_winres::{VersionInfo, WindowsResource};
    let nombre = |variable: &str| {
        std::env::var(variable)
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
        .set_version_info(VersionInfo::FILEVERSION, version)
        .set_version_info(VersionInfo::PRODUCTVERSION, version)
        .set("FileVersion", &texte)
        .set("ProductVersion", &texte)
        .set("ProductName", "Axolithe")
        .set("FileDescription", nom)
        .set("CompanyName", "Axolithe")
        .set("InternalName", programme)
        // Le même identifiant qu'Axolithe : Windows le prend pour l'icône du programme.
        .set_icon_with_id("../axolithe-app/icons/icon.ico", "32512");
    // Un fichier au nom de chaque programme : `compile_for` de tauri-winres écrit toujours le même, et le second
    // prendrait la place du premier.
    let fichier = std::path::Path::new(&std::env::var("OUT_DIR").unwrap_or_default()).join(format!("{programme}.rc"));
    ressource.write_resource_file(&fichier)?;
    embed_resource::compile_for(&fichier, [programme], embed_resource::NONE)
        .manifest_required()
        .map_err(|erreur| std::io::Error::other(erreur.to_string()))
}
