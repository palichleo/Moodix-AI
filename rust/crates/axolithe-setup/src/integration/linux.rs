//! Linux : le fichier `.desktop` du menu des applications (et du Bureau si demandé), l'icône, WebKitGTK.

use std::fs;
use std::path::Path;

use axolithe_core::Probleme;

use super::{APoser, Fenetre};
use crate::disposition::Integration;

/// Une valeur d'un `.desktop` : le chemin entre guillemets, `\`, `"`, `` ` `` et `$` échappés (spécification Desktop
/// Entry, « Exec »).
fn exec(chemin: &Path) -> String {
    let mut texte = String::from("\"");
    for c in chemin.to_string_lossy().chars() {
        if matches!(c, '"' | '`' | '$' | '\\') {
            texte.push('\\');
        }
        texte.push(c);
    }
    texte.push('"');
    texte
}

fn entree(a_poser: &APoser<'_>, icone: &str) -> String {
    format!(
        "[Desktop Entry]\nType=Application\nName=Axolithe\nComment=Des images, des vidéos et des sons, créés sur votre ordinateur\n\
         Exec={}\nIcon={icone}\nTerminal=false\nCategories=Graphics;AudioVideo;\nStartupWMClass=axolithe\n",
        exec(&a_poser.disposition.lanceur())
    )
}

pub fn poser(a_poser: &APoser<'_>, faite: &mut Integration) -> Result<(), Probleme> {
    let ecrire = |chemin: &Path, octets: &[u8], executable: bool| -> Result<(), Probleme> {
        if let Some(dossier) = chemin.parent() {
            fs::create_dir_all(dossier).map_err(crate::paquet::ecriture)?;
        }
        axolithe_core::fichiers::ecrire_entier(chemin, octets).map_err(crate::paquet::ecriture)?;
        crate::paquet::rendre_executable(chemin, executable).map_err(crate::paquet::ecriture)
    };
    let mut nom_icone = "axolithe".to_string();
    if let Some(icones) = &a_poser.emplacements.icones {
        let source = a_poser
            .disposition
            .version(a_poser.version)
            .join("public")
            .join("icon-512.png");
        if let Ok(octets) = fs::read(&source) {
            let place = icones.join("axolithe.png");
            faite.icone = Some(place.clone());
            ecrire(&place, &octets, false)?;
            nom_icone = place.to_string_lossy().into_owned();
        }
    }
    let texte = entree(a_poser, &nom_icone);
    if let Some(menu) = &a_poser.emplacements.menu {
        let place = menu.join("axolithe.desktop");
        faite.menu = Some(place.clone());
        ecrire(&place, texte.as_bytes(), false)?;
    }
    if a_poser.bureau
        && let Some(bureau) = &a_poser.emplacements.bureau
    {
        let place = bureau.join("axolithe.desktop");
        faite.bureau = Some(place.clone());
        ecrire(&place, texte.as_bytes(), true)?;
    }
    Ok(())
}

/// La commande qui installe WebKitGTK 4.1, d'après `/etc/os-release` (`ID`, puis `ID_LIKE`).
pub fn commande_webkit(os_release: &str) -> String {
    let valeur = |cle: &str| {
        os_release
            .lines()
            .find_map(|ligne| ligne.strip_prefix(cle)?.strip_prefix('='))
            .map(|v| v.trim_matches('"').to_ascii_lowercase())
            .unwrap_or_default()
    };
    let noms = format!("{} {}", valeur("ID"), valeur("ID_LIKE"));
    let est = |nom: &str| noms.split_whitespace().any(|n| n == nom);
    if est("debian") || est("ubuntu") {
        "sudo apt install libwebkit2gtk-4.1-0".into()
    } else if est("fedora") || est("rhel") || est("centos") {
        "sudo dnf install webkit2gtk4.1".into()
    } else if est("arch") {
        "sudo pacman -S webkit2gtk-4.1".into()
    } else if est("suse") || est("opensuse") || noms.contains("opensuse") {
        "sudo zypper install libwebkit2gtk-4_1-0".into()
    } else {
        "Installez WebKitGTK 4.1 (libwebkit2gtk-4.1) avec le gestionnaire de paquets de votre distribution".into()
    }
}

const BIBLIOTHEQUE: &str = "libwebkit2gtk-4.1.so.0";

/// WebKitGTK 4.1 : la bibliothèque que la fenêtre d'Axolithe charge, cherchée par `ldconfig` puis dans les dossiers
/// ordinaires.
pub fn webkitgtk() -> Fenetre {
    let par_ldconfig = std::process::Command::new("ldconfig")
        .arg("-p")
        .output()
        .is_ok_and(|sortie| String::from_utf8_lossy(&sortie.stdout).contains(BIBLIOTHEQUE));
    let dans_un_dossier = || {
        [
            "/usr/lib",
            "/usr/lib64",
            "/usr/lib/x86_64-linux-gnu",
            "/usr/lib/aarch64-linux-gnu",
            "/usr/local/lib",
        ]
        .iter()
        .any(|dossier| Path::new(dossier).join(BIBLIOTHEQUE).exists())
    };
    let presente = par_ldconfig || dans_un_dossier();
    Fenetre {
        nom: "WebKitGTK",
        presente,
        version: None,
        commande: (!presente).then(|| commande_webkit(&fs::read_to_string("/etc/os-release").unwrap_or_default())),
    }
}
