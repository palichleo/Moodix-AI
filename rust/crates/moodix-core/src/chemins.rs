//! Où vivent les données, les modèles et la page. Le programme et les données sont séparés : les données
//! vont dans le dossier de l'utilisateur propre à chaque système, sauf s'il en a choisi un autre.
//!
//! Ordre de décision du dossier des données : l'option `--data-dir`, puis la variable `MOODIX_DONNEES`, puis le
//! dossier écrit par l'installeur dans `dossiers.json` (dossier de configuration du système), puis le dossier
//! par défaut du système.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;

/// Les dossiers d'une instance de Moodix, comme `createApplication` les recevait.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Dossiers {
    /// Les données : la base, les conversations, les secrets, le journal.
    pub donnees: PathBuf,
    /// Les modèles quand aucun dossier n'est choisi dans les réglages de la génération.
    pub modeles: PathBuf,
    /// La page servie (index.html, scripts, styles).
    pub page: PathBuf,
    /// Les fichiers des conversations (pièces jointes, comme `history/` aujourd'hui).
    pub historique: PathBuf,
    /// Les créations : images, vidéos, sons, objets.
    pub sorties: PathBuf,
    /// Les workflows de l'utilisateur.
    pub workflows: PathBuf,
}

impl Dossiers {
    /// Les dossiers d'un dossier de données, comme l'ancien serveur les dérivait d'un `dataDir` donné.
    pub fn depuis(donnees: PathBuf, modeles: Option<PathBuf>, page: PathBuf) -> Self {
        Dossiers {
            modeles: modeles.unwrap_or_else(|| donnees.join("models")),
            historique: donnees.join("history"),
            sorties: donnees.join("output"),
            workflows: donnees.join("workflow"),
            donnees,
            page,
        }
    }

    /// La base des fiches (SQLite).
    pub fn base(&self) -> PathBuf {
        self.donnees.join("moodix.sqlite")
    }

    /// Le verrou qui garde une seule instance par dossier de données.
    pub fn verrou(&self) -> PathBuf {
        self.donnees.join("moodix.verrou")
    }

    /// Le journal, un fichier par jour.
    pub fn journaux(&self) -> PathBuf {
        self.donnees.join("journaux")
    }

    /// Le secret des adresses des médias (`?key=`), gardé d'un lancement à l'autre.
    pub fn secret_medias(&self) -> PathBuf {
        self.donnees.join("media-secret")
    }
}

/// Ce que l'installeur écrit du choix de l'utilisateur (`dossiers.json`).
#[derive(Debug, Default, Deserialize)]
struct Choix {
    donnees: Option<PathBuf>,
    modeles: Option<PathBuf>,
}

/// Le dossier de configuration de Moodix, où l'installeur écrit `dossiers.json` : celui que dit
/// `MOODIX_CONFIGURATION` (une installation d'essai, dont le lanceur le donne), sinon celui du système.
pub fn dossier_configuration() -> Option<PathBuf> {
    env::var_os("MOODIX_CONFIGURATION")
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_absolute())
        .or_else(dossier_configuration_du_systeme)
}

/// Le dossier de configuration de Moodix propre à ce système.
pub fn dossier_configuration_du_systeme() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        env::var_os("APPDATA").map(|dossier| PathBuf::from(dossier).join("Moodix"))
    }
    #[cfg(target_os = "macos")]
    {
        maison().map(|maison| maison.join("Library").join("Application Support").join("Moodix"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|dossier| dossier.is_absolute())
            .or_else(|| maison().map(|maison| maison.join(".config")))
            .map(|dossier| dossier.join("moodix"))
    }
}

/// Le dossier des données par défaut : `%LOCALAPPDATA%\Moodix`, `~/Library/Application Support/Moodix/donnees`,
/// `$XDG_DATA_HOME/moodix` (ou `~/.local/share/moodix`).
pub fn dossier_donnees_par_defaut() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        env::var_os("LOCALAPPDATA").map(|dossier| PathBuf::from(dossier).join("Moodix"))
    }
    #[cfg(target_os = "macos")]
    {
        maison().map(|maison| {
            maison
                .join("Library")
                .join("Application Support")
                .join("Moodix")
                .join("donnees")
        })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|dossier| dossier.is_absolute())
            .or_else(|| maison().map(|maison| maison.join(".local").join("share")))
            .map(|dossier| dossier.join("moodix"))
    }
}

#[cfg(unix)]
fn maison() -> Option<PathBuf> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_absolute())
}

fn choix_installeur(configuration: Option<&Path>) -> Choix {
    let Some(fichier) = configuration.map(|dossier| dossier.join("dossiers.json")) else {
        return Choix::default();
    };
    match fs::read_to_string(&fichier) {
        Ok(texte) => serde_json::from_str(&texte).unwrap_or_else(|erreur| {
            tracing::warn!("{} illisible, dossiers par défaut : {erreur}", fichier.display());
            Choix::default()
        }),
        Err(_) => Choix::default(),
    }
}

/// Le dossier des données et celui des modèles, décidés dans l'ordre dit en tête de ce fichier. `None` : aucun
/// dossier par défaut sur ce système (ni `LOCALAPPDATA` ni `HOME`), il faut le donner.
pub fn resoudre(donnees: Option<PathBuf>, modeles: Option<PathBuf>) -> Option<(PathBuf, Option<PathBuf>)> {
    resoudre_avec(
        donnees,
        modeles,
        env::var_os("MOODIX_DONNEES").map(PathBuf::from),
        dossier_configuration(),
    )
}

fn resoudre_avec(
    donnees: Option<PathBuf>,
    modeles: Option<PathBuf>,
    variable: Option<PathBuf>,
    configuration: Option<PathBuf>,
) -> Option<(PathBuf, Option<PathBuf>)> {
    let choix = choix_installeur(configuration.as_deref());
    let donnees = donnees
        .or(variable)
        .or(choix.donnees)
        .or_else(dossier_donnees_par_defaut)?;
    Some((donnees, modeles.or(choix.modeles)))
}

/// Le dossier de la page : celui donné, sinon le premier `public/` qui contient `index.html` à côté du programme
/// ou au-dessus de lui (le programme installé a sa page à côté ; celui en cours de travail, à la racine du dépôt).
pub fn dossier_page(donne: Option<PathBuf>) -> Option<PathBuf> {
    if donne.is_some() {
        return donne;
    }
    let programme = env::current_exe().ok()?;
    programme
        .ancestors()
        .skip(1)
        .take(6)
        .map(|dossier| dossier.join("public"))
        .find(|page| page.join("index.html").is_file())
}

/// Les fichiers et dossiers que Moodix écrit dans son dossier des données (ARCHITECTURE.md § 9) : ce que la
/// désinstallation efface quand l'utilisateur l'a coché, et rien d'autre. Un essai la compare au code : une entrée
/// neuve s'ajoute ici. (`moodix.sqlite.format-<n>.sauvegarde` est reconnu à part, et `models/` a sa propre case.)
pub const ENTREES_DES_DONNEES: &[&str] = &[
    "moodix.sqlite",
    "moodix.sqlite-wal",
    "moodix.sqlite-shm",
    "history",
    "output",
    "output-manifests",
    "thumbnails",
    "montages",
    "engines",
    "runtime",
    "tmp",
    "workflow",
    "journaux",
    "sauvegardes",
    "mises-a-jour",
    "media-secret",
    "moodix.verrou",
    "moodix.instance",
    "cles.json",
    "update-status.json",
    "update-session.json",
    "update-session.rejected.json",
    "resources",
    "voices",
    "fenetre",
    "demarrage.json",
    "generation-cache",
    "generation-journal.jsonl",
    "generation-timing.json",
    "runner-config.json",
    "runner-input",
    "runner-errors.log",
    "model-cache",
    "reel-exports.json",
];

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_dossiers_suivent_celui_des_donnees() {
        let dossiers = Dossiers::depuis(PathBuf::from("/d"), None, PathBuf::from("/p"));
        assert_eq!(dossiers.historique, PathBuf::from("/d").join("history"));
        assert_eq!(dossiers.sorties, PathBuf::from("/d").join("output"));
        assert_eq!(dossiers.modeles, PathBuf::from("/d").join("models"));
        assert_eq!(dossiers.base(), PathBuf::from("/d").join("moodix.sqlite"));
    }

    #[test]
    fn l_option_passe_avant_la_variable_et_le_choix_de_l_installeur() {
        let configuration = tempfile::tempdir().unwrap();
        fs::write(
            configuration.path().join("dossiers.json"),
            r#"{"donnees":"/choisi","modeles":"/modeles"}"#,
        )
        .unwrap();
        let config = Some(configuration.path().to_path_buf());
        let option = resoudre_avec(Some("/option".into()), None, Some("/variable".into()), config.clone());
        assert_eq!(
            option,
            Some((PathBuf::from("/option"), Some(PathBuf::from("/modeles"))))
        );
        let variable = resoudre_avec(None, None, Some("/variable".into()), config.clone());
        assert_eq!(variable.map(|(donnees, _)| donnees), Some(PathBuf::from("/variable")));
        let choisi = resoudre_avec(None, Some("/m".into()), None, config);
        assert_eq!(choisi, Some((PathBuf::from("/choisi"), Some(PathBuf::from("/m")))));
    }

    #[test]
    fn un_choix_illisible_laisse_le_dossier_par_defaut() {
        let configuration = tempfile::tempdir().unwrap();
        fs::write(configuration.path().join("dossiers.json"), "pas du json").unwrap();
        let resolu = resoudre_avec(None, None, None, Some(configuration.path().to_path_buf()));
        assert_eq!(resolu.map(|(donnees, _)| donnees), dossier_donnees_par_defaut());
    }

    /// Chaque `donnees.join("…")` du programme est dans `ENTREES_DES_DONNEES` : sinon la désinstallation le laisserait.
    #[test]
    fn tout_ce_que_moodix_ecrit_dans_ses_donnees_est_connu_de_la_desinstallation() {
        fn sources(dossier: &Path, trouvees: &mut Vec<PathBuf>) {
            for entree in fs::read_dir(dossier).unwrap().flatten() {
                let (chemin, nom) = (entree.path(), entree.file_name().to_string_lossy().into_owned());
                if chemin.is_dir() {
                    if !["tests", "examples", "essais", "target"].contains(&nom.as_str()) {
                        sources(&chemin, trouvees);
                    }
                } else if nom.ends_with(".rs") && !nom.starts_with("essais") {
                    trouvees.push(chemin);
                }
            }
        }
        let mut fichiers = Vec::new();
        sources(Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/..")), &mut fichiers);
        let mut inconnues = std::collections::BTreeSet::new();
        for fichier in fichiers {
            let texte = fs::read_to_string(&fichier).unwrap();
            // Le code seul : les essais d'un fichier sont à sa fin.
            let code = texte.split("#[cfg(test)]").next().unwrap_or_default();
            for appel in code.split("donnees.join(\"").skip(1) {
                let nom = appel.split(['"', '/']).next().unwrap_or_default();
                if !ENTREES_DES_DONNEES.contains(&nom) && nom != "models" {
                    inconnues.insert(format!("{nom} ({})", fichier.display()));
                }
            }
        }
        assert!(inconnues.is_empty(), "à ajouter à ENTREES_DES_DONNEES : {inconnues:#?}");
    }
}
