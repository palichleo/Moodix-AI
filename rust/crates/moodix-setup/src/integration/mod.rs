//! Ce que l'installeur pose dans le système, et retire à la désinstallation : le raccourci du menu (et du Bureau
//! si demandé), l'entrée de « Applications installées » (Windows), le fichier `.desktop` et l'icône (Linux),
//! `Info.plist` (Mac), `dossiers.json` (le choix des dossiers, lu par le programme). Et ce dont la fenêtre de
//! Moodix a besoin : WebView2, WebKitGTK ou WebKit.

use std::fs;
use std::path::{Path, PathBuf};

use moodix_core::Probleme;
use serde::Serialize;

use crate::disposition::{Disposition, Integration};
use crate::emplacements::Emplacements;

#[cfg(all(unix, not(target_os = "macos")))]
mod linux;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::{SANS_FENETRE, vise};

/// Ce qu'il faut poser.
pub struct APoser<'a> {
    pub emplacements: &'a Emplacements,
    pub disposition: &'a Disposition,
    pub version: &'a str,
    pub bureau: bool,
    /// La place prise par le programme, en octets (« Applications installées » la montre).
    pub taille: u64,
}

/// Pose tout ; ce qui est posé est dit dans `faite` au fur et à mesure (une erreur laisse ce qui l'a été, à retirer).
pub fn poser(a_poser: &APoser<'_>, faite: &mut Integration) -> Result<(), Probleme> {
    let dossiers = a_poser.emplacements.configuration.join("dossiers.json");
    crate::disposition::ecrire_json(
        &dossiers,
        &serde_json::json!({
            // Où retrouver le programme quand il n'est pas à l'endroit habituel (réparer, désinstaller).
            "programme": a_poser.emplacements.programme,
            "donnees": a_poser.emplacements.donnees,
            "modeles": a_poser.emplacements.modeles,
        }),
    )?;
    faite.dossiers = Some(dossiers);
    #[cfg(windows)]
    windows::poser(a_poser, faite)?;
    #[cfg(target_os = "macos")]
    mac::poser(a_poser, faite)?;
    #[cfg(all(unix, not(target_os = "macos")))]
    linux::poser(a_poser, faite)?;
    Ok(())
}

/// Retire ce qui a été posé, et seulement cela. Rend ce qui n'a pas pu l'être (une phrase par chose). `programme` :
/// le dossier de cette installation ; `dossiers.json`, commun à la machine, n'est retiré que s'il la désigne (une
/// autre installation a pu le réécrire depuis, et le lit encore si elle est d'avant).
pub fn retirer(posee: &Integration, programme: &Path) -> Vec<String> {
    let mut restes = Vec::new();
    let dossiers = posee.dossiers.as_ref().filter(|fichier| designe(fichier, programme));
    for fichier in [&posee.menu, &posee.bureau, &posee.icone, &dossiers.cloned()]
        .into_iter()
        .flatten()
    {
        if let Err(erreur) = retirer_fichier(fichier) {
            restes.push(format!("{} : {erreur}", fichier.display()));
        }
    }
    if let Some(dossier) = dossiers.and_then(|fichier| fichier.parent()) {
        // Le dossier de configuration, s'il ne tient plus rien.
        let _ = fs::remove_dir(dossier);
    }
    #[cfg(windows)]
    if let Some(cle) = &posee.registre
        && let Err(erreur) = windows::retirer_cle(cle)
    {
        restes.push(format!("{cle} : {erreur}"));
    }
    restes
}

/// `dossiers.json` désigne l'installation de `programme` (ou il est déjà parti, ou illisible : rien à garder).
fn designe(fichier: &Path, programme: &Path) -> bool {
    let Ok(texte) = fs::read_to_string(fichier) else {
        return true;
    };
    match serde_json::from_str::<serde_json::Value>(&texte) {
        Ok(dit) => dit["programme"]
            .as_str()
            .is_none_or(|sien| Path::new(sien) == programme),
        Err(_) => true,
    }
}

fn retirer_fichier(chemin: &Path) -> std::io::Result<()> {
    match fs::symlink_metadata(chemin) {
        Ok(info) if info.is_file() || crate::sur::est_un_lien(&info) => fs::remove_file(chemin),
        Ok(_) => Ok(()),
        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(erreur) => Err(erreur),
    }
}

/// La vue web dont la fenêtre de Moodix a besoin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Fenetre {
    /// « WebView2 », « WebKitGTK », « WebKit ».
    pub nom: &'static str,
    pub presente: bool,
    /// Sa version, quand le système la dit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// La commande qui l'installe, selon la distribution (Linux).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commande: Option<String>,
}

pub fn fenetre() -> Fenetre {
    #[cfg(windows)]
    {
        windows::webview2()
    }
    #[cfg(target_os = "macos")]
    {
        Fenetre {
            nom: "WebKit",
            presente: true,
            version: None,
            commande: None,
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        linux::webkitgtk()
    }
}

/// Le chemin du lanceur tel qu'un raccourci le donne.
pub fn cible(disposition: &Disposition) -> PathBuf {
    disposition.lanceur()
}

#[cfg(all(test, all(unix, not(target_os = "macos"))))]
mod essais_linux {
    #[test]
    fn la_commande_suit_la_distribution() {
        use super::linux::commande_webkit;
        assert_eq!(
            commande_webkit("ID=ubuntu\nID_LIKE=debian\n"),
            "sudo apt install libwebkit2gtk-4.1-0"
        );
        assert_eq!(commande_webkit("ID=fedora\n"), "sudo dnf install webkit2gtk4.1");
        assert_eq!(
            commande_webkit("ID=\"manjaro\"\nID_LIKE=arch\n"),
            "sudo pacman -S webkit2gtk-4.1"
        );
        assert_eq!(
            commande_webkit("ID=opensuse-tumbleweed\nID_LIKE=\"suse opensuse\"\n"),
            "sudo zypper install libwebkit2gtk-4_1-0"
        );
        assert!(commande_webkit("ID=autre\n").contains("WebKitGTK 4.1"));
    }
}
