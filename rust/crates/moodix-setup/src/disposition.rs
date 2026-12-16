//! Moodix installé, sur le disque. Le dossier du programme (sa « racine ») tient :
//!
//! - `versions/<version>/` : chaque version entière (le programme `moodix`, sa page `public/`, le moteur `runner/`,
//!   `outils/` et `manifeste.json`), installée à côté de celle en place ;
//! - `actuelle.json` : la version lancée, et celle d'avant. Le réécrire (d'un seul renommage) est la bascule ;
//! - le lanceur (`Moodix.exe`, `moodix`, `Contents/MacOS/Moodix`) : il lit `actuelle.json` et lance la version ;
//! - l'installeur (`Installer Moodix.exe`…), pour réparer et désinstaller, et `installation.json` : où sont les
//!   données et les modèles, ce que l'installeur a créé, et ce qu'il a posé dans le système.
//!
//! Mac : le dossier vu est `Moodix.app`, la racine `Moodix.app/Contents/Resources`, le lanceur `Contents/MacOS/Moodix`.

use std::fs;
use std::path::{Path, PathBuf};

use moodix_core::{Code, Probleme};
use serde::{Deserialize, Serialize};

use crate::version::Version;

pub const ACTUELLE: &str = "actuelle.json";
pub const INSTALLATION: &str = "installation.json";
pub const VERSIONS: &str = "versions";
pub const JOURNAL: &str = "installation-en-cours.json";

/// Le nom du programme Moodix dans une version.
pub fn nom_programme() -> &'static str {
    if cfg!(windows) { "moodix.exe" } else { "moodix" }
}

/// Le lanceur et l'installeur dans `outils/` d'une version, tels que le paquet les porte.
pub fn outil_lanceur() -> &'static str {
    if cfg!(windows) {
        "outils/moodix-lanceur.exe"
    } else {
        "outils/moodix-lanceur"
    }
}

pub fn outil_installeur() -> &'static str {
    if cfg!(windows) {
        "outils/installer-moodix.exe"
    } else {
        "outils/installer-moodix"
    }
}

/// `actuelle.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Actuelle {
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub precedente: Option<String>,
}

/// Ce que l'installeur a posé dans le système, pour le retirer à la désinstallation, et rien d'autre.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Integration {
    /// Le raccourci du menu Démarrer (Windows) ou le fichier `.desktop` (Linux).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub menu: Option<PathBuf>,
    /// Le raccourci du Bureau, s'il a été demandé.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bureau: Option<PathBuf>,
    /// L'icône posée pour le menu (Linux).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icone: Option<PathBuf>,
    /// La clé de « Applications installées » (Windows), sous HKEY_CURRENT_USER.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub registre: Option<String>,
    /// `dossiers.json` écrit dans le dossier de configuration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dossiers: Option<PathBuf>,
}

/// `installation.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Installation {
    pub format: u32,
    pub canal: String,
    /// Le dossier vu par l'utilisateur (`Moodix.app` sur Mac).
    pub programme: PathBuf,
    pub donnees: PathBuf,
    pub modeles: PathBuf,
    /// Le dossier de configuration de Moodix (`dossiers.json`), quand ce n'est pas celui du système : les essais
    /// redirigent tout ; le lanceur le passe alors au programme (`MOODIX_CONFIGURATION`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub configuration: Option<PathBuf>,
    /// Les dossiers que l'installeur a créés : seuls ceux-là peuvent être retirés en entier.
    pub donnees_creees: bool,
    pub modeles_crees: bool,
    pub integration: Integration,
}

/// La racine d'une installation (là où est `actuelle.json`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Disposition {
    pub racine: PathBuf,
}

impl Disposition {
    /// La racine pour le dossier vu par l'utilisateur.
    pub fn depuis_dossier(programme: &Path) -> Disposition {
        if cfg!(target_os = "macos") {
            Disposition {
                racine: programme.join("Contents").join("Resources"),
            }
        } else {
            Disposition {
                racine: programme.to_path_buf(),
            }
        }
    }

    /// L'installation du programme qui tourne (`versions/<v>/moodix` sous la racine), s'il est installé.
    pub fn du_programme(programme: &Path) -> Option<Disposition> {
        let version = programme.parent()?;
        let versions = version.parent()?;
        if versions.file_name()? != VERSIONS {
            return None;
        }
        let racine = versions.parent()?;
        racine.join(INSTALLATION).is_file().then(|| Disposition {
            racine: racine.to_path_buf(),
        })
    }

    /// L'installation du lanceur ou de l'installeur posés à la racine (Mac : dans `Contents/MacOS`).
    pub fn de_l_outil(outil: &Path) -> Option<Disposition> {
        let dossier = outil.parent()?;
        [dossier.to_path_buf(), dossier.join("..").join("Resources")]
            .into_iter()
            .find(|racine| racine.join(ACTUELLE).is_file())
            .map(|racine| Disposition { racine })
    }

    /// La place que prend le programme lui-même : les créations et les modèles peuvent être à côté de lui.
    pub fn taille(&self) -> u64 {
        [self.versions(), self.lanceur(), self.installeur()]
            .iter()
            .map(|chemin| crate::sur::taille(chemin))
            .sum()
    }

    pub fn versions(&self) -> PathBuf {
        self.racine.join(VERSIONS)
    }

    pub fn version(&self, version: &str) -> PathBuf {
        self.versions().join(version)
    }

    pub fn actuelle(&self) -> Option<Actuelle> {
        lire_json(&self.racine.join(ACTUELLE))
    }

    pub fn installation(&self) -> Option<Installation> {
        lire_json(&self.racine.join(INSTALLATION))
    }

    /// Bascule d'un coup : `actuelle.json` remplacé entier, ou pas du tout.
    pub fn basculer(&self, actuelle: &Actuelle) -> Result<(), Probleme> {
        ecrire_json(&self.racine.join(ACTUELLE), actuelle)
    }

    pub fn ecrire_installation(&self, installation: &Installation) -> Result<(), Probleme> {
        ecrire_json(&self.racine.join(INSTALLATION), installation)
    }

    /// Le programme de la version en place.
    pub fn programme_actuel(&self) -> Option<PathBuf> {
        let actuelle = self.actuelle()?;
        Some(self.version(&actuelle.version).join(nom_programme()))
    }

    /// Le lanceur posé à la racine : ce que les raccourcis visent.
    pub fn lanceur(&self) -> PathBuf {
        if cfg!(target_os = "macos") {
            self.racine.join("..").join("MacOS").join("Moodix")
        } else if cfg!(windows) {
            self.racine.join("Moodix.exe")
        } else {
            self.racine.join("moodix")
        }
    }

    /// L'installeur posé à la racine : réparer, désinstaller.
    pub fn installeur(&self) -> PathBuf {
        if cfg!(windows) {
            self.racine.join("Installer Moodix.exe")
        } else {
            self.racine.join("installer-moodix")
        }
    }

    /// Les versions présentes, des plus récentes aux plus anciennes (les dossiers dont le nom est une version).
    pub fn versions_presentes(&self) -> Vec<Version> {
        let mut versions: Vec<Version> = fs::read_dir(self.versions())
            .map(|entrees| {
                entrees
                    .flatten()
                    .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                    .filter_map(|e| Version::lire(&e.file_name().to_string_lossy()))
                    .collect()
            })
            .unwrap_or_default();
        versions.sort();
        versions.reverse();
        versions
    }
}

pub fn lire_json<T: for<'a> Deserialize<'a>>(chemin: &Path) -> Option<T> {
    let octets = fs::read(chemin).ok()?;
    serde_json::from_slice(&octets).ok()
}

pub fn ecrire_json<T: Serialize>(chemin: &Path, valeur: &T) -> Result<(), Probleme> {
    let octets = serde_json::to_vec_pretty(valeur).map_err(Probleme::interne)?;
    if let Some(parent) = chemin.parent() {
        fs::create_dir_all(parent).map_err(crate::paquet::ecriture)?;
    }
    moodix_core::fichiers::ecrire_entier(chemin, &octets).map_err(crate::paquet::ecriture)
}

/// Une installation absente : dite en clair.
pub fn non_installe(dossier: &Path) -> Probleme {
    Probleme::new(Code::InstallationAbsente).avec("dossier", dossier.display())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_programme_d_une_version_retrouve_son_installation() {
        let ici = tempfile::tempdir().unwrap();
        let racine = ici.path().join("Moodix");
        let version = racine.join(VERSIONS).join("0.7.0");
        fs::create_dir_all(&version).unwrap();
        let programme = version.join(nom_programme());
        assert_eq!(Disposition::du_programme(&programme), None);
        fs::write(racine.join(INSTALLATION), "{}").unwrap();
        assert_eq!(
            Disposition::du_programme(&programme),
            Some(Disposition { racine: racine.clone() })
        );
        // Un programme de travail (dans le dépôt) n'est pas installé.
        assert_eq!(Disposition::du_programme(&ici.path().join("target/debug/moodix")), None);
    }

    #[test]
    fn la_bascule_remplace_actuelle_entier() {
        let ici = tempfile::tempdir().unwrap();
        let disposition = Disposition {
            racine: ici.path().to_path_buf(),
        };
        let a = Actuelle {
            version: "0.7.1".into(),
            precedente: Some("0.7.0".into()),
        };
        disposition.basculer(&a).unwrap();
        assert_eq!(disposition.actuelle(), Some(a));
        assert_eq!(
            Disposition::de_l_outil(&ici.path().join("Moodix.exe")),
            Some(disposition)
        );
    }
}
