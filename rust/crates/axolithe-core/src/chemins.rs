//! Où vivent les données, les modèles et la page. Le programme et les données sont séparés : les données
//! vont dans le dossier de l'utilisateur propre à chaque système, sauf s'il en a choisi un autre.
//!
//! Ordre de décision du dossier des données : l'option `--data-dir`, puis la variable `AXOLITHE_DONNEES`, puis celui
//! que l'installeur a écrit dans `installation.json` de l'installation de ce programme (chacune a le sien), puis
//! `dossiers.json` du dossier de configuration du système (commun à la machine, gardé pour les installations d'avant
//! et pour l'installeur), puis le dossier par défaut du système.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::ancien_nom;

/// Les dossiers d'une instance d'Axolithe, comme `createApplication` les recevait.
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
        ancien_nom::dans(&self.donnees, "axolithe.sqlite")
    }

    /// Ce que le serveur de ce dossier dit de lui tant qu'il tourne : `{pid, port, version, controle}`.
    pub fn instance(&self) -> PathBuf {
        ancien_nom::dans(&self.donnees, "axolithe.instance")
    }

    /// Le journal, un fichier par jour.
    pub fn journaux(&self) -> PathBuf {
        self.donnees.join("journaux")
    }

    /// Le secret des adresses des médias (`?key=`), gardé d'un lancement à l'autre.
    pub fn secret_medias(&self) -> PathBuf {
        self.donnees.join("media-secret")
    }

    /// Ce que les outils du modèle ne lisent ni n'écrivent, quelle que soit l'autorisation : les clés des services (sans
    /// coffre du système) et le secret des médias.
    pub fn secrets(&self) -> [PathBuf; 2] {
        [self.donnees.join(crate::coffre::FICHIER), self.secret_medias()]
    }

    /// Ce que les outils du modèle n'écrivent jamais sans demander : le programme d'Axolithe, s'il est installé, ses moteurs,
    /// et la base, qui tient les accords donnés. (Les travaux du modèle sont dans les données, eux aussi.)
    pub fn d_axolithe(&self) -> Vec<PathBuf> {
        let programme = env::current_exe().ok();
        self.d_axolithe_avec(programme.as_deref().and_then(installation_du_programme).as_deref())
    }

    /// `installation` : `installation.json` de ce programme.
    fn d_axolithe_avec(&self, installation: Option<&Path>) -> Vec<PathBuf> {
        let siens = [
            "runtime",
            "engines",
            "runner-config.json",
            "mises-a-jour",
            "axolithe.sqlite",
            "axolithe.sqlite-wal",
        ];
        let siens = siens.iter().map(|nom| ancien_nom::dans(&self.donnees, nom));
        let du_programme = ["versions", "actuelle.json", "installation.json"];
        let racine = installation.and_then(Path::parent);
        siens
            .chain(
                racine
                    .into_iter()
                    .flat_map(|racine| du_programme.map(|nom| racine.join(nom))),
            )
            .collect()
    }
}

/// Ce que l'installeur écrit du choix de l'utilisateur (`installation.json`, `dossiers.json` : les mêmes champs).
#[derive(Debug, Default, Deserialize)]
struct Choix {
    donnees: Option<PathBuf>,
    modeles: Option<PathBuf>,
}

/// `installation.json` de l'installation de `programme` (`<racine>/versions/<version>/axolithe`, axolithe-setup,
/// `Disposition::du_programme`), s'il y est. Rien pour un programme de travail.
pub fn installation_du_programme(programme: &Path) -> Option<PathBuf> {
    let versions = programme.parent()?.parent()?;
    if versions.file_name()? != "versions" {
        return None;
    }
    let fichier = versions.parent()?.join("installation.json");
    fichier.is_file().then_some(fichier)
}

/// Le dossier de configuration d'Axolithe, où l'installeur écrit `dossiers.json` : celui que dit
/// `AXOLITHE_CONFIGURATION` (une installation d'essai, dont le lanceur le donne), sinon celui du système.
pub fn dossier_configuration() -> Option<PathBuf> {
    ancien_nom::variable("AXOLITHE_CONFIGURATION")
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_absolute())
        .or_else(dossier_configuration_du_systeme)
}

/// Le dossier de configuration d'Axolithe propre à ce système.
pub fn dossier_configuration_du_systeme() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        env::var_os("APPDATA").map(|dossier| PathBuf::from(dossier).join("Axolithe"))
    }
    #[cfg(target_os = "macos")]
    {
        maison().map(|maison| maison.join("Library").join("Application Support").join("Axolithe"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|dossier| dossier.is_absolute())
            .or_else(|| maison().map(|maison| maison.join(".config")))
            .map(|dossier| dossier.join("axolithe"))
    }
}

/// Le dossier des données par défaut : `%LOCALAPPDATA%\Axolithe`, `~/Library/Application Support/Axolithe/donnees`,
/// `$XDG_DATA_HOME/axolithe` (ou `~/.local/share/axolithe`). Celui d'avant, s'il tient déjà des conversations.
pub fn dossier_donnees_par_defaut() -> Option<PathBuf> {
    let neuf = dossier_donnees_neuf()?;
    let ancien = PathBuf::from(ancien_nom::avant(neuf.to_str().unwrap_or_default()));
    Some(
        if !ancien_nom::tient_une_base(&neuf) && ancien_nom::tient_une_base(&ancien) {
            ancien
        } else {
            neuf
        },
    )
}

fn dossier_donnees_neuf() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        env::var_os("LOCALAPPDATA").map(|dossier| PathBuf::from(dossier).join("Axolithe"))
    }
    #[cfg(target_os = "macos")]
    {
        maison().map(|maison| {
            maison
                .join("Library")
                .join("Application Support")
                .join("Axolithe")
                .join("donnees")
        })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|dossier| dossier.is_absolute())
            .or_else(|| maison().map(|maison| maison.join(".local").join("share")))
            .map(|dossier| dossier.join("axolithe"))
    }
}

#[cfg(unix)]
fn maison() -> Option<PathBuf> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_absolute())
}

fn choix_installeur(fichier: Option<&Path>) -> Choix {
    let Some(fichier) = fichier else {
        return Choix::default();
    };
    match fs::read_to_string(fichier) {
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
        ancien_nom::variable("AXOLITHE_DONNEES").map(PathBuf::from),
        env::current_exe()
            .ok()
            .and_then(|programme| installation_du_programme(&programme)),
        dossier_configuration(),
    )
}

/// `installation` : `installation.json` de ce programme ; `configuration` : le dossier où est `dossiers.json`.
fn resoudre_avec(
    donnees: Option<PathBuf>,
    modeles: Option<PathBuf>,
    variable: Option<PathBuf>,
    installation: Option<PathBuf>,
    configuration: Option<PathBuf>,
) -> Option<(PathBuf, Option<PathBuf>)> {
    // Celui de l'installation d'abord : `dossiers.json`, commun à la machine, a pu être réécrit par une autre.
    let choix = Some(choix_installeur(installation.as_deref()))
        .filter(|choix| choix.donnees.is_some())
        .unwrap_or_else(|| {
            let commun = configuration.map(|dossier| ancien_nom::retrouve(&dossier, "dossiers.json"));
            choix_installeur(commun.as_deref())
        });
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

/// Les fichiers et dossiers qu'Axolithe écrit dans son dossier des données (ARCHITECTURE.md § 9) : ce que la
/// désinstallation efface quand l'utilisateur l'a coché, et rien d'autre. Un essai la compare au code : une entrée
/// neuve s'ajoute ici. (Les copies `axolithe.sqlite.*` sont reconnues à part, et `models/` a sa propre case.)
pub const ENTREES_DES_DONNEES: &[&str] = &[
    "axolithe.sqlite",
    "axolithe.sqlite-wal",
    "axolithe.sqlite-shm",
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
    "axolithe.verrou",
    "axolithe.instance",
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
    "moteur-constats.json",
    "moteur-cartes.json",
    "moteur-reponses.json",
    "reel-exports.json",
    "conversion.json",
    "conversation-gardee",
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
        assert_eq!(dossiers.base(), PathBuf::from("/d").join("axolithe.sqlite"));
    }

    #[test]
    fn ce_qui_est_d_axolithe_tient_ses_moteurs_sa_base_et_son_programme_jamais_les_travaux() {
        let dossiers = Dossiers::depuis(PathBuf::from("/m/Conversations"), None, PathBuf::from("/p"));
        let siens = dossiers.d_axolithe_avec(Some(Path::new("/m/installation.json")));
        let tient = |chemin: &str| siens.iter().any(|sien| Path::new(chemin).starts_with(sien));
        for sien in [
            "/m/versions/1/runner/a.py",
            "/m/actuelle.json",
            "/m/Conversations/runtime/a.py",
            "/m/Conversations/engines/llama.cpp",
            "/m/Conversations/axolithe.sqlite",
        ] {
            assert!(tient(sien), "{sien}");
        }
        for libre in ["/m/Conversations/travaux/a.py", "/m/Conversations/output/a.png"] {
            assert!(!tient(libre), "{libre}");
        }
        assert_eq!(dossiers.d_axolithe_avec(None).len(), 6);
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
        let option = resoudre_avec(
            Some("/option".into()),
            None,
            Some("/variable".into()),
            None,
            config.clone(),
        );
        assert_eq!(
            option,
            Some((PathBuf::from("/option"), Some(PathBuf::from("/modeles"))))
        );
        let variable = resoudre_avec(None, None, Some("/variable".into()), None, config.clone());
        assert_eq!(variable.map(|(donnees, _)| donnees), Some(PathBuf::from("/variable")));
        let choisi = resoudre_avec(None, Some("/m".into()), None, None, config);
        assert_eq!(choisi, Some((PathBuf::from("/choisi"), Some(PathBuf::from("/m")))));
    }

    #[test]
    fn un_choix_illisible_laisse_le_dossier_par_defaut() {
        let configuration = tempfile::tempdir().unwrap();
        fs::write(configuration.path().join("dossiers.json"), "pas du json").unwrap();
        let resolu = resoudre_avec(None, None, None, None, Some(configuration.path().to_path_buf()));
        assert_eq!(resolu.map(|(donnees, _)| donnees), dossier_donnees_par_defaut());
    }

    /// Deux installations sur la machine : `dossiers.json`, commun, dit les dossiers de la dernière installée ; chacune
    /// garde les siens par son `installation.json`. Sans lui (une installation d'avant), `dossiers.json` sert encore.
    #[test]
    fn chaque_installation_trouve_ses_dossiers_par_son_installation() {
        let ici = tempfile::tempdir().unwrap();
        let racine = ici.path().join("Axolithe");
        let programme = racine.join("versions").join("0.7.6").join("axolithe.exe");
        fs::create_dir_all(programme.parent().unwrap()).unwrap();
        // Un programme de travail, ou une installation sans `installation.json` : rien.
        assert_eq!(installation_du_programme(&programme), None);
        assert_eq!(
            installation_du_programme(&ici.path().join("target").join("axolithe")),
            None
        );
        fs::write(
            racine.join("installation.json"),
            r#"{"format":1,"canal":"stable","programme":"F:\\Axolithe","donnees":"/siennes","modeles":"/ses-modeles",
               "donnees_creees":true,"modeles_crees":true,"integration":{}}"#,
        )
        .unwrap();
        let installation = installation_du_programme(&programme);
        assert_eq!(installation, Some(racine.join("installation.json")));
        let configuration = ici.path().join("Configuration");
        fs::create_dir_all(&configuration).unwrap();
        fs::write(
            configuration.join("dossiers.json"),
            r#"{"donnees":"/autre-installation","modeles":"/autres-modeles"}"#,
        )
        .unwrap();
        let resolu = resoudre_avec(None, None, None, installation.clone(), Some(configuration.clone()));
        assert_eq!(
            resolu,
            Some((PathBuf::from("/siennes"), Some(PathBuf::from("/ses-modeles"))))
        );
        // L'option et la variable passent toujours avant.
        let variable = resoudre_avec(
            None,
            None,
            Some("/variable".into()),
            installation,
            Some(configuration.clone()),
        );
        assert_eq!(variable.map(|(donnees, _)| donnees), Some(PathBuf::from("/variable")));
        // Une installation d'avant (sans ses dossiers dans le fichier) : `dossiers.json`.
        fs::write(racine.join("installation.json"), r#"{"format":1}"#).unwrap();
        let ancienne = resoudre_avec(
            None,
            None,
            None,
            installation_du_programme(&programme),
            Some(configuration),
        );
        assert_eq!(
            ancienne.map(|(donnees, _)| donnees),
            Some(PathBuf::from("/autre-installation"))
        );
    }

    /// Chaque `donnees.join("…")` du programme est dans `ENTREES_DES_DONNEES` : sinon la désinstallation le laisserait.
    #[test]
    fn tout_ce_qu_axolithe_ecrit_dans_ses_donnees_est_connu_de_la_desinstallation() {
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
