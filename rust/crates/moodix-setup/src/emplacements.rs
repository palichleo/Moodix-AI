//! Où l'installeur écrit, pour l'utilisateur seul, sans droits d'administrateur :
//!
//! | | Windows | Mac | Linux |
//! |---|---|---|---|
//! | Programme | `%LOCALAPPDATA%\Programs\Moodix` | `/Applications/Moodix.app` (sinon `~/Applications`) | `~/.local/opt/moodix` |
//! | Données | `%LOCALAPPDATA%\Moodix` | `~/Library/Application Support/Moodix/donnees` | `$XDG_DATA_HOME/moodix` |
//! | Menu | menu Démarrer de l'utilisateur | — (Applications) | `$XDG_DATA_HOME/applications` |
//! | Système | « Applications installées » (HKCU) | — | — |
//!
//! `rediriger(racine)` met TOUT sous un dossier d'essai, la clé du registre comprise (une clé à part, jamais celle
//! de « Applications installées ») : les essais n'écrivent rien chez l'utilisateur.

use std::path::{Path, PathBuf};

use moodix_core::chemins;

/// La clé de « Applications installées », sous HKEY_CURRENT_USER.
pub const CLE_DESINSTALLATION: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Moodix";

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Emplacements {
    /// Le dossier vu par l'utilisateur (`Moodix.app` sur Mac).
    pub programme: PathBuf,
    pub donnees: PathBuf,
    pub modeles: PathBuf,
    /// Où `dossiers.json` est écrit (le programme le lit : moodix_core::chemins).
    pub configuration: PathBuf,
    /// Le dossier de configuration n'est pas celui du système : à dire au programme.
    pub configuration_redirigee: bool,
    /// Le dossier des raccourcis du menu (menu Démarrer, `applications/` de Linux).
    pub menu: Option<PathBuf>,
    /// Le Bureau, pour le raccourci qu'on peut demander.
    pub bureau: Option<PathBuf>,
    /// Le dossier des icônes (Linux).
    pub icones: Option<PathBuf>,
    /// La clé de « Applications installées » (Windows).
    pub registre: Option<String>,
    /// Les fichiers de passage de l'installeur (une copie de lui-même pour se désinstaller).
    pub temporaire: PathBuf,
}

impl Emplacements {
    /// Les emplacements du système ; `None` sans dossier de l'utilisateur (ni `LOCALAPPDATA` ni `HOME`).
    pub fn du_systeme() -> Option<Emplacements> {
        let donnees = chemins::dossier_donnees_par_defaut()?;
        let configuration = chemins::dossier_configuration()?;
        Some(Emplacements {
            programme: programme_par_defaut()?,
            modeles: donnees.join("models"),
            donnees,
            configuration,
            configuration_redirigee: false,
            menu: menu_du_systeme(),
            bureau: bureau_du_systeme(),
            icones: icones_du_systeme(),
            registre: cfg!(windows).then(|| CLE_DESINSTALLATION.to_string()),
            temporaire: std::env::temp_dir(),
        })
    }

    /// Tout sous `racine` : programme, données, modèles, configuration, menu, Bureau, icônes, temporaires, et une
    /// clé de registre d'essai propre à cette racine.
    pub fn rediriger(racine: &Path) -> Emplacements {
        let programme = if cfg!(target_os = "macos") {
            racine.join("Applications").join("Moodix.app")
        } else {
            racine.join("Programmes").join("Moodix")
        };
        let donnees = racine.join("Donnees");
        let empreinte = {
            use sha2::{Digest, Sha256};
            hex::encode(&Sha256::digest(racine.to_string_lossy().as_bytes())[..6])
        };
        Emplacements {
            programme,
            modeles: donnees.join("models"),
            donnees,
            configuration: racine.join("Configuration"),
            configuration_redirigee: true,
            menu: Some(racine.join("Menu")),
            bureau: Some(racine.join("Bureau")),
            icones: (!cfg!(windows) && !cfg!(target_os = "macos")).then(|| racine.join("Icones")),
            registre: cfg!(windows).then(|| format!(r"Software\Moodix-Essais\{empreinte}\Uninstall\Moodix")),
            temporaire: racine.join("Temp"),
        }
    }
}

fn programme_par_defaut() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs").join("Moodix"))
    }
    #[cfg(target_os = "macos")]
    {
        // /Applications s'il est inscriptible par l'utilisateur (le cas d'un compte administrateur), sinon le
        // sien : jamais de mot de passe demandé.
        let general = PathBuf::from("/Applications");
        let inscriptible = tempfile::tempfile_in(&general).is_ok();
        if inscriptible {
            Some(general.join("Moodix.app"))
        } else {
            maison().map(|m| m.join("Applications").join("Moodix.app"))
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        maison().map(|m| m.join(".local").join("opt").join("moodix"))
    }
}

#[cfg(unix)]
fn maison() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from).filter(|d| d.is_absolute())
}

fn menu_du_systeme() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("APPDATA").map(|d| {
            PathBuf::from(d)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
        })
    }
    #[cfg(target_os = "macos")]
    {
        None
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        donnees_xdg().map(|d| d.join("applications"))
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn donnees_xdg() -> Option<PathBuf> {
    std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|d| d.is_absolute())
        .or_else(|| maison().map(|m| m.join(".local").join("share")))
}

fn icones_du_systeme() -> Option<PathBuf> {
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        donnees_xdg().map(|d| d.join("icons").join("hicolor").join("512x512").join("apps"))
    }
    #[cfg(any(windows, target_os = "macos"))]
    {
        None
    }
}

/// Le Bureau de l'utilisateur : celui que Windows connaît (déplacé dans OneDrive, renommé), celui de
/// `xdg-user-dir` sous Linux ; aucun raccourci de Bureau sur Mac (le Dock et Applications en tiennent lieu).
fn bureau_du_systeme() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let sortie = std::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[Environment]::GetFolderPath('Desktop')",
            ])
            .output()
            .ok()?;
        let texte = String::from_utf8_lossy(&sortie.stdout).trim().to_string();
        (!texte.is_empty()).then(|| PathBuf::from(texte))
    }
    #[cfg(target_os = "macos")]
    {
        None
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let sortie = std::process::Command::new("xdg-user-dir")
            .arg("DESKTOP")
            .output()
            .ok()?;
        let texte = String::from_utf8_lossy(&sortie.stdout).trim().to_string();
        (!texte.is_empty() && Path::new(&texte).is_dir()).then(|| PathBuf::from(texte))
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_redirection_met_tout_sous_la_racine() {
        let racine = Path::new("/essai/racine");
        let e = Emplacements::rediriger(racine);
        for chemin in [&e.programme, &e.donnees, &e.modeles, &e.configuration, &e.temporaire] {
            assert!(chemin.starts_with(racine), "{}", chemin.display());
        }
        for chemin in [&e.menu, &e.bureau, &e.icones].into_iter().flatten() {
            assert!(chemin.starts_with(racine));
        }
        assert!(e.configuration_redirigee);
        if let Some(cle) = &e.registre {
            assert!(cle.starts_with(r"Software\Moodix-Essais\"));
            assert_ne!(cle, CLE_DESINSTALLATION);
        }
    }
}
