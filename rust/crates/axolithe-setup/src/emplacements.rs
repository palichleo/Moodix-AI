//! Où l'installeur écrit, pour l'utilisateur seul, sans droits d'administrateur :
//!
//! | | Windows | Mac | Linux |
//! |---|---|---|---|
//! | Programme | `%LOCALAPPDATA%\Programs\Axolithe` | `/Applications/Axolithe.app` (sinon `~/Applications`) | `~/.local/opt/axolithe` |
//! | Données | `%LOCALAPPDATA%\Axolithe` | `~/Library/Application Support/Axolithe/donnees` | `$XDG_DATA_HOME/axolithe` |
//! | Menu | menu Démarrer de l'utilisateur | — (Applications) | `$XDG_DATA_HOME/applications` |
//! | Système | « Applications installées » (HKCU) | — | — |
//!
//! `rediriger(racine)` met TOUT sous un dossier d'essai, la clé du registre comprise (une clé à part, jamais celle
//! de « Applications installées ») : les essais n'écrivent rien chez l'utilisateur.

use std::path::{Path, PathBuf};

use axolithe_core::ancien_nom::{avant, retrouve, tient_une_base};
use axolithe_core::chemins;

/// La clé de « Applications installées », sous HKEY_CURRENT_USER.
pub const CLE_DESINSTALLATION: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Axolithe";

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Emplacements {
    /// Le dossier vu par l'utilisateur (`Axolithe.app` sur Mac).
    pub programme: PathBuf,
    pub donnees: PathBuf,
    pub modeles: PathBuf,
    /// Où `dossiers.json` est écrit (le programme le lit : axolithe_core::chemins).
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
        let mut e = Emplacements {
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
        };
        e.retrouver();
        Some(e)
    }

    /// Ce que cet ordinateur sait déjà : où Axolithe est installé, où une installation a été coupée, où ses créations ont
    /// été gardées.
    fn retrouver(&mut self) {
        let Some(installee) = installee(&self.configuration, &self.programme, self.registre.as_deref()) else {
            return crate::souvenirs::appliquer(self);
        };
        // Ses dossiers aussi : c'est là qu'Axolithe ouvert se voit, et que ses créations sont.
        self.programme = installee.programme;
        self.donnees = installee.donnees;
        self.modeles = installee.modeles;
    }

    /// Le disque du système n'a pas la place d'Axolithe et de quelques modèles, un autre l'a : tout y va, dans un seul
    /// dossier « Axolithe ». `places` : chaque disque fixe et sa place libre. Un choix déjà fait n'est jamais changé.
    pub fn choisir_le_disque(&mut self, besoin: u64, places: &[(PathBuf, u64)]) {
        let disque = |chemin: &Path| crate::installation::disque_de(chemin).to_uppercase();
        let ici = disque(&self.donnees);
        let Some((_, libre)) = places.iter().find(|(racine, _)| disque(racine) == ici) else {
            return;
        };
        let voulu = besoin.saturating_add(PLACE_DES_MODELES);
        if *libre >= voulu {
            return;
        }
        if let Some((racine, autre)) = places.iter().max_by_key(|(_, libre)| *libre)
            && *autre >= libre.saturating_mul(2)
            && *autre >= besoin
        {
            self.choisir_programme(racine, Choisis::default());
        }
    }

    /// Tout sous `racine` : programme, données, modèles, configuration, menu, Bureau, icônes, temporaires, et une
    /// clé de registre d'essai propre à cette racine.
    pub fn rediriger(racine: &Path) -> Emplacements {
        let programme = if cfg!(target_os = "macos") {
            racine.join("Applications").join("Axolithe.app")
        } else {
            racine.join("Programmes").join("Axolithe")
        };
        let donnees = racine.join("Donnees");
        let empreinte = {
            use sha2::{Digest, Sha256};
            hex::encode(&Sha256::digest(racine.to_string_lossy().as_bytes())[..6])
        };
        let configuration = racine.join("Configuration");
        let mut e = Emplacements {
            programme,
            modeles: donnees.join("models"),
            donnees,
            configuration,
            configuration_redirigee: true,
            menu: Some(racine.join("Menu")),
            bureau: Some(racine.join("Bureau")),
            icones: (!cfg!(windows) && !cfg!(target_os = "macos")).then(|| racine.join("Icones")),
            registre: cfg!(windows).then(|| format!(r"Software\Axolithe-Essais\{empreinte}\Uninstall\Axolithe")),
            temporaire: racine.join("Temp"),
        };
        e.retrouver();
        e
    }
}

/// La place laissée aux modèles que l'utilisateur ajoutera : ils pèsent de 5 à 60 Go chacun.
const PLACE_DES_MODELES: u64 = 60 << 30;

/// L'Axolithe déjà installé, sous l'un ou l'autre nom : là où `dossiers.json` le dit, sinon à l'endroit habituel, sinon là où
/// « Applications installées » le dit.
fn installee(
    configuration: &Path,
    habituel: &Path,
    registre: Option<&str>,
) -> Option<crate::disposition::Installation> {
    let dit = crate::disposition::lire_json::<serde_json::Value>(&retrouve(configuration, "dossiers.json"))
        .and_then(|dit| dit["programme"].as_str().map(PathBuf::from));
    let nom = habituel.file_name().and_then(|nom| nom.to_str()).unwrap_or_default();
    let du_registre = |cle: &str| crate::integration::installee_selon(cle);
    [
        dit,
        Some(habituel.to_path_buf()),
        Some(habituel.with_file_name(avant(nom))),
        registre.and_then(du_registre),
        registre.and_then(|cle| du_registre(&avant(cle))),
    ]
    .into_iter()
    .flatten()
    .find_map(|programme| crate::disposition::Disposition::depuis_dossier(&programme).installation())
}

/// Le dossier des créations et celui des modèles, ajoutés au dossier choisi.
const CONVERSATIONS: &str = "Conversations";
const MODELES: &str = "Modeles";

/// Ce que l'utilisateur a choisi lui-même : le reste suit le dernier dossier choisi.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Choisis {
    pub donnees: bool,
    pub modeles: bool,
}

fn nomme(dossier: &Path, noms: &[&str]) -> bool {
    dossier
        .file_name()
        .map(|nom| nom.to_string_lossy().to_lowercase())
        .is_some_and(|nom| noms.contains(&nom.as_str()))
}

/// Le dossier « Axolithe » du dossier choisi : lui-même s'il porte déjà ce nom (ou l'ancien), sinon un dossier « Axolithe »
/// dedans.
fn maison_d_axolithe(choisi: &Path) -> PathBuf {
    if nomme(choisi, &["axolithe", &avant("axolithe")]) {
        choisi.to_path_buf()
    } else {
        choisi.join("Axolithe")
    }
}

/// Un dossier de modèles que l'utilisateur a déjà : pris tel quel, rien n'y est ajouté.
fn deja_des_modeles(dossier: &Path) -> bool {
    const SORTES: [&str; 8] = [
        "llms",
        "diffusion_models",
        "checkpoints",
        "loras",
        "vae",
        "text_encoders",
        "dictation",
        "diffusers",
    ];
    nomme(dossier, &["modeles", "modèles", "models"])
        || std::fs::read_dir(dossier).is_ok_and(|entrees| {
            entrees.flatten().any(|entree| {
                let nom = entree.file_name().to_string_lossy().to_lowercase();
                SORTES.contains(&nom.as_str()) || nom.ends_with(".gguf") || nom.ends_with(".safetensors")
            })
        })
}

impl Emplacements {
    /// Un dossier choisi pour le programme : les créations et les modèles se rangent dedans, chacun dans le sien, sauf
    /// ceux que l'utilisateur a choisis lui-même. (Sur Mac, le programme est une application : elle ne contient rien.)
    pub fn choisir_programme(&mut self, choisi: &Path, choisis: Choisis) {
        if cfg!(target_os = "macos") {
            self.programme = choisi.join("Axolithe.app");
            return;
        }
        let maison = maison_d_axolithe(choisi);
        if !choisis.donnees {
            self.donnees = maison.join(CONVERSATIONS);
        }
        if !choisis.modeles {
            self.modeles = maison.join(MODELES);
        }
        self.programme = maison;
    }

    /// Un dossier choisi pour les créations : « Conversations » s'y ajoute, sauf s'il l'est déjà (ou contient déjà
    /// celles d'un Axolithe). Les modèles le suivent tant qu'ils n'ont pas été choisis.
    pub fn choisir_donnees(&mut self, choisi: &Path, choisis: Choisis) {
        if nomme(choisi, &["conversations"]) || tient_une_base(choisi) {
            self.donnees = choisi.to_path_buf();
            return;
        }
        let maison = maison_d_axolithe(choisi);
        if !choisis.modeles {
            self.modeles = maison.join(MODELES);
        }
        self.donnees = maison.join(CONVERSATIONS);
    }

    /// Un dossier choisi pour les modèles : « Modeles » s'y ajoute, sauf si c'est déjà un dossier de modèles.
    pub fn choisir_modeles(&mut self, choisi: &Path) {
        self.modeles = if deja_des_modeles(choisi) {
            choisi.to_path_buf()
        } else {
            maison_d_axolithe(choisi).join(MODELES)
        };
    }
}

fn programme_par_defaut() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs").join("Axolithe"))
    }
    #[cfg(target_os = "macos")]
    {
        // /Applications s'il est inscriptible par l'utilisateur (le cas d'un compte administrateur), sinon le
        // sien : jamais de mot de passe demandé.
        let general = PathBuf::from("/Applications");
        let inscriptible = tempfile::tempfile_in(&general).is_ok();
        if inscriptible {
            Some(general.join("Axolithe.app"))
        } else {
            maison().map(|m| m.join("Applications").join("Axolithe.app"))
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        maison().map(|m| m.join(".local").join("opt").join("axolithe"))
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
        use std::os::windows::process::CommandExt as _;
        let sortie = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command"])
            .arg(axolithe_machine::systeme::script_lu(
                "[Environment]::GetFolderPath('Desktop')",
            ))
            .creation_flags(crate::integration::SANS_FENETRE)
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

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn un_dossier_choisi_range_tout_dedans_et_le_montre() {
        let ici = tempfile::tempdir().unwrap();
        let axolithe = ici.path().join("Axolithe");
        let mut e = Emplacements::rediriger(&ici.path().join("racine"));
        // Le programme dans F:\Axolithe : le reste suit, chacun dans son dossier.
        e.choisir_programme(&axolithe, Choisis::default());
        assert_eq!(e.programme, axolithe);
        assert_eq!(e.donnees, axolithe.join("Conversations"));
        assert_eq!(e.modeles, axolithe.join("Modeles"));
        // F:\ : un dossier Axolithe s'ajoute, jamais rien en vrac à la racine d'un disque.
        e.choisir_programme(ici.path(), Choisis::default());
        assert_eq!(e.programme, axolithe);
        // Ce que l'utilisateur a choisi lui-même ne bouge plus.
        let siens = ici.path().join("ComfyUI").join("models");
        e.choisir_modeles(&siens);
        assert_eq!(e.modeles, siens);
        let choisis = Choisis {
            modeles: true,
            ..Choisis::default()
        };
        e.choisir_programme(&ici.path().join("Ailleurs"), choisis);
        assert_eq!(e.modeles, siens);
        assert_eq!(
            e.donnees,
            ici.path().join("Ailleurs").join("Axolithe").join("Conversations")
        );
        // Les créations seules, puis leur dossier lui-même : jamais « Conversations\Conversations ».
        e.choisir_donnees(&axolithe, choisis);
        assert_eq!(e.donnees, axolithe.join("Conversations"));
        e.choisir_donnees(&axolithe.join("Conversations"), choisis);
        assert_eq!(e.donnees, axolithe.join("Conversations"));
        // Un dossier qui a déjà des modèles, quel que soit son nom, est pris tel quel ; un autre reçoit « Modeles ».
        let mien = ici.path().join("IA");
        std::fs::create_dir_all(mien.join("loras")).unwrap();
        e.choisir_modeles(&mien);
        assert_eq!(e.modeles, mien);
        e.choisir_modeles(&axolithe);
        assert_eq!(e.modeles, axolithe.join("Modeles"));
    }

    #[test]
    fn un_disque_du_systeme_presque_plein_laisse_la_place_a_un_autre() {
        const GO: u64 = 1 << 30;
        let ici = tempfile::tempdir().unwrap();
        let depart = Emplacements::rediriger(ici.path());
        let sien = PathBuf::from(format!("{}\\", crate::installation::disque_de(ici.path())));
        let autre = PathBuf::from(if sien.starts_with("Q:") { "R:\\" } else { "Q:\\" });
        let propose = |libre: u64, ailleurs: u64| {
            let mut e = depart.clone();
            e.choisir_le_disque(10 * GO, &[(sien.clone(), libre * GO), (autre.clone(), ailleurs * GO)]);
            e
        };
        // De la place chez lui : rien ne bouge, même si l'autre en a bien plus.
        assert_eq!(propose(200, 4000), depart);
        // L'autre n'est pas mieux, ou ne suffit pas.
        assert_eq!(propose(30, 40), depart);
        assert_eq!(propose(1, 9), depart);
        if cfg!(windows) {
            let e = propose(20, 900);
            assert_eq!(e.programme, autre.join("Axolithe"));
            assert_eq!(e.donnees, autre.join("Axolithe").join("Conversations"));
            assert_eq!(e.modeles, autre.join("Axolithe").join("Modeles"));
        }
    }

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
            assert!(cle.starts_with(r"Software\Axolithe-Essais\"));
            assert_ne!(cle, CLE_DESINSTALLATION);
        }
    }
}
