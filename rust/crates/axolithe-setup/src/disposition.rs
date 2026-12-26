//! Axolithe installé, sur le disque. Le dossier du programme (sa « racine ») tient :
//!
//! - `versions/<version>/` : chaque version entière (le programme `axolithe`, sa page `public/`, le moteur `runner/`,
//!   `outils/` et `manifeste.json`), installée à côté de celle en place ;
//! - `actuelle.json` : la version lancée, et celle d'avant. Le réécrire (d'un seul renommage) est la bascule ;
//! - le lanceur (`Axolithe.exe`, `axolithe`, `Contents/MacOS/Axolithe`) : il lit `actuelle.json` et lance la version ;
//! - l'installeur (`Installer Axolithe.exe`…), pour réparer et désinstaller, et `installation.json` : où sont les
//!   données et les modèles, ce que l'installeur a créé, et ce qu'il a posé dans le système.
//!
//! Mac : le dossier vu est `Axolithe.app`, la racine `Axolithe.app/Contents/Resources`, le lanceur `Contents/MacOS/Axolithe`.

use std::fs;
use std::path::{Path, PathBuf};

use axolithe_core::ancien_nom::{avant, en_place};
use axolithe_core::{Code, Probleme};
use serde::{Deserialize, Serialize};

pub const ACTUELLE: &str = "actuelle.json";
pub const INSTALLATION: &str = "installation.json";
pub const VERSIONS: &str = "versions";
pub const JOURNAL: &str = "installation-en-cours.json";

/// Le nom du programme Axolithe dans une version.
pub fn nom_programme() -> &'static str {
    if cfg!(windows) { "axolithe.exe" } else { "axolithe" }
}

/// Le lanceur et l'installeur dans `outils/` d'une version, tels que le paquet les porte.
pub fn outil_lanceur() -> &'static str {
    if cfg!(windows) {
        "outils/axolithe-lanceur.exe"
    } else {
        "outils/axolithe-lanceur"
    }
}

pub fn outil_installeur() -> &'static str {
    if cfg!(windows) {
        "outils/installer-axolithe.exe"
    } else {
        "outils/installer-axolithe"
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
    /// Le dossier vu par l'utilisateur (`Axolithe.app` sur Mac).
    pub programme: PathBuf,
    pub donnees: PathBuf,
    pub modeles: PathBuf,
    /// Le dossier de configuration d'Axolithe (`dossiers.json`), quand ce n'est pas celui du système : les essais
    /// redirigent tout ; le lanceur le passe alors au programme (`AXOLITHE_CONFIGURATION`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub configuration: Option<PathBuf>,
    /// Les dossiers que l'installeur a créés : seuls ceux-là peuvent être retirés en entier.
    pub donnees_creees: bool,
    pub modeles_crees: bool,
    pub integration: Integration,
    /// Ce qu'une version d'avant le changement de nom avait posé, et qui n'est pas encore tout parti (`passage`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ancienne: Option<Integration>,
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

    /// La version d'avant est d'avant le changement de nom : elle ne lirait pas des données qui l'ont pris.
    pub fn precedente_d_avant(&self) -> bool {
        self.actuelle()
            .and_then(|actuelle| actuelle.precedente)
            .is_some_and(|version| d_avant(&self.version(&version)))
    }

    /// L'installation du programme qui tourne (`versions/<v>/axolithe` sous la racine), s'il est installé.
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
            .find(|racine| [ACTUELLE, INSTALLATION].iter().any(|nom| racine.join(nom).is_file()))
            .map(|racine| Disposition { racine })
    }

    /// La place que prend le programme lui-même : les créations et les modèles peuvent être à côté de lui.
    pub fn taille(&self) -> u64 {
        let outils = self.outils();
        [self.versions()]
            .iter()
            .chain(&outils)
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

    /// Le programme de `version` : une version d'avant porte l'ancien nom.
    pub fn programme_de(&self, version: &str) -> PathBuf {
        let dossier = self.version(version);
        if d_avant(&dossier) {
            dossier.join(avant(nom_programme()))
        } else {
            dossier.join(nom_programme())
        }
    }

    /// Le programme de la version en place.
    pub fn programme_actuel(&self) -> Option<PathBuf> {
        Some(self.programme_de(&self.actuelle()?.version))
    }

    /// Le lanceur posé à la racine : ce que les raccourcis visent. Sous l'ancien nom tant que l'installation l'a encore.
    pub fn lanceur(&self) -> PathBuf {
        let (dossier, nom) = self.place_du_lanceur();
        en_place(&dossier, nom)
    }

    fn place_du_lanceur(&self) -> (PathBuf, &'static str) {
        if cfg!(target_os = "macos") {
            (self.racine.join("..").join("MacOS"), "Axolithe")
        } else if cfg!(windows) {
            (self.racine.clone(), "Axolithe.exe")
        } else {
            (self.racine.clone(), "axolithe")
        }
    }

    /// L'installeur posé à la racine : réparer, désinstaller.
    pub fn installeur(&self) -> PathBuf {
        en_place(&self.racine, NOM_INSTALLEUR)
    }

    /// Les places du lanceur et de l'installeur sous le nom d'aujourd'hui.
    pub fn places(&self) -> [PathBuf; 2] {
        let (dossier, nom) = self.place_du_lanceur();
        [dossier.join(nom), self.racine.join(NOM_INSTALLEUR)]
    }

    /// Les mêmes sous l'ancien nom.
    pub fn anciennes_places(&self) -> [PathBuf; 2] {
        let (dossier, nom) = self.place_du_lanceur();
        [dossier.join(avant(nom)), self.racine.join(avant(NOM_INSTALLEUR))]
    }

    /// Tout ce qui peut être posé à la racine, sous les deux noms.
    pub fn outils(&self) -> [PathBuf; 4] {
        let ([lanceur, installeur], [ancien, ancien_installeur]) = (self.places(), self.anciennes_places());
        [lanceur, installeur, ancien, ancien_installeur]
    }
}

const NOM_INSTALLEUR: &str = if cfg!(windows) {
    "Installer Axolithe.exe"
} else {
    "installer-axolithe"
};

/// Le dossier d'une version d'avant le changement de nom : son lanceur le porte encore. (Un programme à l'ancien nom ne dit
/// rien : chaque version en a un, pour celles d'avant qui la lancent.)
fn d_avant(version: &Path) -> bool {
    !version.join(outil_lanceur()).is_file() && version.join(avant(outil_lanceur())).is_file()
}

/// `nom` donné à `commande`, qui lance `programme` : sous le nom qu'il connaît.
pub fn donner(commande: &mut std::process::Command, programme: &Path, nom: &str, valeur: impl AsRef<std::ffi::OsStr>) {
    if programme.parent().is_some_and(d_avant) {
        commande.env(avant(nom), valeur);
    } else {
        commande.env(nom, valeur);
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
    axolithe_core::fichiers::ecrire_entier(chemin, &octets).map_err(crate::paquet::ecriture)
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
        let racine = ici.path().join("Axolithe");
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
        assert_eq!(
            Disposition::du_programme(&ici.path().join("target/debug/axolithe")),
            None
        );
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
            Disposition::de_l_outil(&ici.path().join("Axolithe.exe")),
            Some(disposition.clone())
        );
        // `actuelle.json` perdu : l'installation se reconnaît encore, et son lanceur ouvre l'installeur pour réparer.
        fs::write(ici.path().join(INSTALLATION), "{}").unwrap();
        fs::remove_file(ici.path().join(ACTUELLE)).unwrap();
        assert_eq!(
            Disposition::de_l_outil(&ici.path().join("Axolithe.exe")),
            Some(disposition)
        );
    }
}
