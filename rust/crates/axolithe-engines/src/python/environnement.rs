//! L'environnement Python privé du moteur (lib/python-environment.mjs) : uv, son Python, les bibliothèques de
//! runner/uv.lock, dans un dossier à lui (`runtime/` des données), sans rien prendre ni rien laisser au système.
//!
//! La préparation : uv téléchargé une fois (vérifié par son empreinte), son Python installé, `uv sync --locked`,
//! puis une vérification qui importe toutes les bibliothèques dans un processus à part. Passée, elle est gardée à
//! côté (`verified.json`, avec l'empreinte de ce qu'elle a vérifié) : tant que rien ne change, et que le moteur
//! importe lui-même ses bibliothèques en démarrant, elle n'est pas refaite (sept secondes de chaque démarrage).
//! Interrompue (une coupure, l'utilisateur, l'heure passée), elle reprend où elle en était : uv garde en entier
//! dans son cache chaque bibliothèque qu'il a reçue.
//!
//! Un environnement contient des chemins absolus (`pyvenv.cfg`, les scripts) : il sert là où il a été fait. Celui
//! d'une ancienne version d'Axolithe est pris tel quel, à sa place, s'il a été vérifié pour les mêmes bibliothèques
//! (`environnement_verifie`) : jamais déplacé ni lié.

use std::ffi::OsString;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_machine::processus::{self, Commande};
use axolithe_models::visual_cpp::{Pas, VisualCpp};
use futures_util::FutureExt;
use futures_util::future::{BoxFuture, Shared};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio::io::AsyncReadExt;

pub const VERSION_UV: &str = "0.13.7";
pub const VERSION_PYTHON: &str = "3.13.14";
/// Ce qu'un démarrage vérifie en important tout dans un processus à part : les bibliothèques sont là et
/// s'ouvrent, PyTorch est celui de CUDA, et les importer ne prend rien à la carte.
pub const VERIFICATION: &str = "import torch,torchvision,diffusers,transformers,accelerate,safetensors,PIL,numpy,triton,comfy_kitchen,av,imageio,imageio_ffmpeg;from transformers import Gemma4UnifiedTextModel;from diffusers import LTX2Pipeline,LTX2ConditionPipeline;assert torch.version.cuda;assert not torch.cuda.is_initialized()";
/// La vérification passée, gardée à côté de l'environnement : ce sur quoi elle a passé.
const VERIFIEE: &str = "verified.json";
/// Le temps donné à toute une préparation.
pub const HEURE: Duration = Duration::from_secs(3600);
/// `uv sync` refusé un instant par Windows (un antivirus, l'indexation qui tient un fichier de l'environnement) : redemandé
/// deux fois, après une pause.
pub const REFUS_REESSAYES: u32 = 2;
pub const PAUSE_REFUS: Duration = Duration::from_secs(3);

/// Un refus passager du système, dit par uv : l'accès refusé (5), le fichier qu'un autre programme tient (32, 33). Le numéro
/// seul est le même dans toutes les langues de Windows.
fn refus_passager(probleme: &Probleme) -> bool {
    let texte = probleme.texte();
    ["os error 5)", "os error 32)", "os error 33)"]
        .iter()
        .any(|refus| texte.contains(refus))
}

/// Ce qu'uv et Python disent dans leurs mots d'une panne de l'ordinateur, dit avec quoi faire ; `quoi` : ce qui se
/// téléchargeait. Le reste tel quel : leurs mots sont tout ce qu'on en sait.
fn en_clair(probleme: Probleme, quoi: &str) -> Probleme {
    const PLEIN: [&str; 2] = ["os error 112)", "os error 28)"];
    const RESEAU: [&str; 5] = [
        "error sending request",
        "error decoding response body",
        "operation timed out",
        "dns error",
        "tcp connect error",
    ];
    let texte = probleme.texte();
    let dit = |mots: &[&str]| mots.iter().any(|mot| texte.contains(mot));
    let clair = if dit(&PLEIN) {
        Probleme::new(Code::DisquePlein).avec("nom", "Python")
    } else if dit(&RESEAU) {
        Probleme::new(Code::TelechargementCoupe).avec("nom", quoi)
    } else {
        return probleme;
    };
    clair.cause(texte)
}

/// La plus grande taille permise d'uv (archive ou programme).
const UV_MAX: u64 = 100 * 1024 * 1024;
const BINAIRE_MAX: u64 = 200 * 1024 * 1024;
/// Ce qu'une commande garde de ses sorties, et ce qu'elle dit de son erreur.
const SORTIE_GARDEE: usize = 12000;
const ERREUR_DITE: usize = 3000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Windows,
    Linux,
    Mac,
    Autre,
}

/// Le système et le processeur, ce qui décide si l'environnement se prépare ici.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Systeme {
    pub os: Os,
    pub x64: bool,
}

impl Systeme {
    pub fn courant() -> Self {
        Systeme {
            os: match std::env::consts::OS {
                "windows" => Os::Windows,
                "linux" => Os::Linux,
                "macos" => Os::Mac,
                _ => Os::Autre,
            },
            x64: std::env::consts::ARCH == "x86_64",
        }
    }
}

/// Ce qu'une première préparation télécharge (`roues` : les bibliothèques de PyPI, tailles de runner/uv.lock ;
/// `estimation` : PyTorch, uv et son Python, que le verrou ne chiffre pas) et ce qu'elle prend sur le disque une
/// fois faite (`place`, cache d'uv compris). Mesuré sous Windows le 27/11 ; Linux pas mesuré, son estimation reste.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Preparation {
    pub roues: u64,
    pub estimation: f64,
    pub place: Option<f64>,
}

const GIO: f64 = 1024.0 * 1024.0 * 1024.0;

pub fn preparation(os: Os) -> Option<Preparation> {
    match os {
        Os::Windows => Some(Preparation {
            roues: 260_567_004,
            estimation: 1.9 * GIO,
            place: Some(3.9 * GIO),
        }),
        Os::Linux => Some(Preparation {
            roues: 2_653_545_830,
            estimation: GIO,
            place: None,
        }),
        Os::Mac | Os::Autre => None,
    }
}

/// Environ ce qu'une première préparation télécharge ; 0 où le moteur ne tourne pas.
pub fn octets_a_telecharger(os: Os) -> u64 {
    preparation(os).map_or(0, |preparation| {
        (preparation.roues as f64 + preparation.estimation).round() as u64
    })
}

/// Ce qu'une première préparation prend sur le disque : mesuré, sinon au moins ce qu'elle télécharge.
pub fn place_prise(os: Os) -> u64 {
    preparation(os).map_or(0, |preparation| match preparation.place {
        Some(place) => place.round() as u64,
        None => octets_a_telecharger(os),
    })
}

/// uv pour ce système : son archive, son numéro chez GitHub, son empreinte, son programme.
struct Publication {
    archive: &'static str,
    actif: u64,
    sha256: &'static str,
    binaire: &'static str,
}

fn publication(os: Os) -> Option<Publication> {
    match os {
        Os::Windows => Some(Publication {
            archive: "uv-x86_64-pc-windows-msvc.zip",
            actif: 704_009_796,
            sha256: "0cdc5b38fe5a8168ed6a25814f5ba43c21d313dd3187314fccb37b7cec46e021",
            binaire: "uv.exe",
        }),
        Os::Linux => Some(Publication {
            archive: "uv-x86_64-unknown-linux-gnu.tar.gz",
            actif: 704_009_823,
            sha256: "c5221ff41b7892bfc223543883600125f6a47fe845093e0f5bdff4f359196d83",
            binaire: "uv",
        }),
        Os::Mac | Os::Autre => None,
    }
}

/// Les variables qui tiennent Python, uv et les caches des bibliothèques dans `dossier`, en plus de celles du
/// serveur.
pub fn variables(dossier: &Path) -> Vec<(String, OsString)> {
    let sous = |parties: &[&str]| -> OsString {
        let mut chemin = dossier.to_path_buf();
        for partie in parties {
            chemin.push(partie);
        }
        chemin.into_os_string()
    };
    let mut variables: Vec<(String, OsString)> = [
        ("PYTHONPATH", ""),
        ("PYTHONHOME", ""),
        ("PYTHONNOUSERSITE", "1"),
        ("PYTHONIOENCODING", "utf-8"),
        ("UV_NO_CONFIG", "1"),
        ("UV_NO_PROGRESS", "1"),
        ("UV_PYTHON_INSTALL_BIN", "0"),
        ("UV_PYTHON_INSTALL_REGISTRY", "0"),
    ]
    .into_iter()
    .map(|(nom, valeur)| (nom.to_owned(), OsString::from(valeur)))
    .collect();
    for (nom, parties) in [
        ("UV_CACHE_DIR", &["cache", "uv"][..]),
        ("UV_PYTHON_INSTALL_DIR", &["python"]),
        ("UV_PYTHON_BIN_DIR", &["bin"]),
        ("UV_PYTHON_CACHE_DIR", &["cache", "python"]),
        ("UV_PROJECT_ENVIRONMENT", &["venv"]),
        ("XDG_CACHE_HOME", &["cache"]),
        ("HF_HOME", &["cache", "huggingface"]),
        ("HF_HUB_CACHE", &["cache", "huggingface", "hub"]),
        ("HUGGINGFACE_HUB_CACHE", &["cache", "huggingface", "hub"]),
        ("TRANSFORMERS_CACHE", &["cache", "huggingface", "transformers"]),
        ("TORCH_HOME", &["cache", "torch"]),
        ("TORCH_EXTENSIONS_DIR", &["cache", "torch-extensions"]),
        ("TORCHINDUCTOR_CACHE_DIR", &["cache", "inductor"]),
        ("TRITON_CACHE_DIR", &["cache", "triton"]),
        ("PYTHONPYCACHEPREFIX", &["cache", "pycache"]),
        ("TMP", &["tmp"]),
        ("TEMP", &["tmp"]),
        ("TMPDIR", &["tmp"]),
    ] {
        variables.push((nom.to_owned(), sous(parties)));
    }
    variables
}

/// Le Python d'un environnement, là où il est une fois préparé.
pub fn interprete(dossier: &Path, os: Os) -> PathBuf {
    match os {
        Os::Windows => dossier.join("venv").join("Scripts").join("python.exe"),
        Os::Linux | Os::Mac | Os::Autre => dossier.join("venv").join("bin").join("python"),
    }
}

/// Ce sur quoi une vérification a passé : la vérification elle-même, les versions de Python et d'uv, le chemin du
/// Python, et les bibliothèques demandées (runner/uv.lock, runner/pyproject.toml). Rien sans verrou à lire.
///
/// Les fins de ligne des deux fichiers sont lues en `\n` : un dépôt extrait sous Windows en `\r\n` demande les
/// mêmes bibliothèques, et ne doit pas faire refaire la vérification.
pub fn empreinte(projet: &Path, python: &Path) -> Option<String> {
    let mut empreinte = Sha256::new();
    empreinte.update(
        [VERIFICATION, VERSION_PYTHON, VERSION_UV, &python.to_string_lossy()]
            .join("\n")
            .as_bytes(),
    );
    for nom in ["uv.lock", "pyproject.toml"] {
        let octets = std::fs::read(projet.join(nom)).ok()?;
        let mut lus = Vec::with_capacity(octets.len());
        let mut suite = octets.iter().copied().peekable();
        while let Some(octet) = suite.next() {
            if octet != b'\r' || suite.peek() != Some(&b'\n') {
                lus.push(octet);
            }
        }
        empreinte.update(&lus);
    }
    Some(hex::encode(empreinte.finalize()))
}

/// L'empreinte gardée par la dernière vérification passée dans `dossier`.
fn verifiee(dossier: &Path) -> Option<String> {
    let texte = std::fs::read_to_string(dossier.join(VERIFIEE)).ok()?;
    let valeur: serde_json::Value = serde_json::from_str(&texte).ok()?;
    valeur.get("fingerprint")?.as_str().map(str::to_owned)
}

/// Le premier de `dossiers` qui tient un environnement préparé et vérifié pour les bibliothèques de `projet`
/// (son empreinte est la bonne) : il sert tel quel, à sa place. Rien n'y est écrit.
pub fn environnement_verifie(dossiers: &[PathBuf], projet: &Path, os: Os) -> Option<PathBuf> {
    dossiers
        .iter()
        .find(|dossier| {
            let python = interprete(dossier, os);
            python.is_file()
                && fichier_sur(&dossier.join("venv").join("pyvenv.cfg"), 16384).is_ok()
                && verifiee(dossier).is_some_and(|gardee| Some(gardee) == empreinte(projet, &python))
        })
        .cloned()
}

/// Ce qu'uv dit quand il a trouvé toutes les bibliothèques comme le verrou le dit, sans rien installer ni retirer :
/// « Resolved 72 packages in 1ms » et « Checked 52 packages in 2ms », et rien d'autre. Toute autre ligne (un
/// changement, des mots qu'uv dirait un jour) vaut changement : l'environnement est alors vérifié.
pub fn rien_installe(sortie: &str, erreurs: &str) -> bool {
    let lignes: Vec<&str> = sortie
        .lines()
        .chain(erreurs.lines())
        .map(str::trim)
        .filter(|ligne| !ligne.is_empty())
        .collect();
    let dit = |ligne: &str, mot: &str| {
        ligne
            .strip_prefix(mot)
            .and_then(|reste| reste.strip_prefix(' '))
            .and_then(|reste| reste.split_once(' '))
            .is_some_and(|(nombre, reste)| {
                !nombre.is_empty()
                    && nombre.bytes().all(|octet| octet.is_ascii_digit())
                    && (reste.starts_with("packages in ") || reste.starts_with("package in "))
            })
    };
    lignes.iter().any(|ligne| dit(ligne, "Checked"))
        && lignes
            .iter()
            .all(|ligne| dit(ligne, "Resolved") || dit(ligne, "Checked"))
}

#[derive(Debug)]
enum NonSur {
    Absent,
    Refuse,
    Erreur(io::Error),
}

/// Un fichier ordinaire, ni lien ni lié ailleurs (sous Linux et Mac : un seul nom), d'au plus `max` octets.
fn fichier_sur(chemin: &Path, max: u64) -> Result<std::fs::Metadata, NonSur> {
    let info = std::fs::symlink_metadata(chemin).map_err(|erreur| {
        if erreur.kind() == io::ErrorKind::NotFound {
            NonSur::Absent
        } else {
            NonSur::Erreur(erreur)
        }
    })?;
    #[cfg(unix)]
    let un_seul_nom = {
        use std::os::unix::fs::MetadataExt;
        info.nlink() == 1
    };
    // La bibliothèque standard ne lit pas le nombre de noms sous Windows.
    #[cfg(not(unix))]
    let un_seul_nom = true;
    if !info.is_file() || info.file_type().is_symlink() || !un_seul_nom || info.len() > max {
        return Err(NonSur::Refuse);
    }
    Ok(info)
}

fn non_sur(erreur: NonSur) -> Probleme {
    match erreur {
        NonSur::Absent | NonSur::Refuse => Probleme::new(Code::FichierEnvironnementNonSur),
        NonSur::Erreur(erreur) => Probleme::interne(erreur),
    }
}

/// Chaque dossier du chemin, du haut vers le bas : un vrai dossier, ni lien ni jonction ; créé s'il manque et que
/// `creer` le demande (lib/update-files.mjs `plainFolder`).
pub fn dossier_ordinaire(chemin: &Path, creer: bool) -> Result<(), Probleme> {
    let mut courant = PathBuf::new();
    for partie in chemin.components() {
        courant.push(partie);
        if matches!(partie, std::path::Component::Prefix(_) | std::path::Component::RootDir) {
            continue;
        }
        if creer {
            #[cfg(unix)]
            let constructeur = {
                use std::os::unix::fs::DirBuilderExt;
                let mut constructeur = std::fs::DirBuilder::new();
                constructeur.mode(0o700);
                constructeur
            };
            #[cfg(not(unix))]
            let constructeur = std::fs::DirBuilder::new();
            match constructeur.create(&courant) {
                Ok(()) => {}
                Err(erreur) if erreur.kind() == io::ErrorKind::AlreadyExists => {}
                Err(erreur) => return Err(Probleme::interne(erreur)),
            }
        }
        let info = std::fs::symlink_metadata(&courant).map_err(Probleme::interne)?;
        if !info.is_dir() || info.file_type().is_symlink() {
            return Err(Probleme::new(Code::DossierNonSur));
        }
    }
    Ok(())
}

/// Un programme lancé pour la préparation.
#[derive(Debug, Clone)]
pub struct Appel {
    pub programme: PathBuf,
    pub arguments: Vec<OsString>,
    pub dossier: PathBuf,
    pub variables: Vec<(String, OsString)>,
    pub annulation: Annulation,
}

/// Ce qu'il a dit (la fin de chaque sortie).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Sortie {
    pub sortie: String,
    pub erreurs: String,
}

/// Comment les programmes de la préparation sont lancés (par défaut `executer` ; les essais en donnent un autre).
pub type Executeur = Arc<dyn Fn(Appel) -> BoxFuture<'static, Result<Sortie, Probleme>> + Send + Sync>;

/// Lance un programme de la préparation, attend sa fin et garde la fin de ses sorties ; arrêté (avec ce qu'il a
/// lancé) si on l'annule. Un code autre que 0 : la fin de sa sortie d'erreur, sinon son code.
pub async fn executer(appel: Appel) -> Result<Sortie, Probleme> {
    if appel.annulation.est_annulee() {
        return Err(Probleme::new(Code::OperationAnnulee));
    }
    let mut commande = Commande::new(&appel.programme)
        .arguments(&appel.arguments)
        .dossier(&appel.dossier);
    for (nom, valeur) in &appel.variables {
        commande = commande.variable(nom, valeur);
    }
    let mut enfant = processus::lancer(commande)
        .await
        .map_err(|erreur| Probleme::new(Code::PythonDit).avec("message", erreur))?;
    let sortie = enfant.sortie().map(|flux| tokio::spawn(garder_la_fin(flux)));
    let erreurs = enfant.erreurs().map(|flux| tokio::spawn(garder_la_fin(flux)));
    let fin = tokio::select! {
        fin = enfant.attendre() => fin.map_err(Probleme::interne)?,
        () = appel.annulation.annulee() => {
            let _ = super::moteur::arreter_vite(&mut enfant, Duration::from_secs(3)).await;
            return Err(Probleme::new(Code::OperationAnnulee));
        }
    };
    let lu = |tache: Option<tokio::task::JoinHandle<String>>| async move {
        match tache {
            Some(tache) => tokio::time::timeout(Duration::from_secs(2), tache)
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default(),
            None => String::new(),
        }
    };
    let (sortie, erreurs) = (lu(sortie).await, lu(erreurs).await);
    if fin.success() {
        return Ok(Sortie { sortie, erreurs });
    }
    let code = fin.code().map_or_else(|| "null".to_owned(), |code| code.to_string());
    // Ce qu'il a écrit à côté de sa phrase (le détail d'une conversion ratée) ne se montre pas : il reste au journal.
    if !sortie.trim().is_empty() {
        let programme = appel.programme.display();
        tracing::error!("{programme} s’est arrêté (code {code}). Sa sortie :\n{}", sortie.trim());
    }
    let dit = derniers(erreurs.trim(), ERREUR_DITE);
    if dit.is_empty() {
        return Err(Probleme::new(Code::PreparationPythonInterrompue).avec("code", code));
    }
    Err(Probleme::new(Code::PythonDit).avec("message", dit))
}

/// Les `nombre` derniers caractères de `texte`.
fn derniers(texte: &str, nombre: usize) -> &str {
    let debut = texte
        .char_indices()
        .rev()
        .nth(nombre.saturating_sub(1))
        .map_or(0, |(debut, _)| debut);
    if texte.chars().count() <= nombre {
        texte
    } else {
        &texte[debut..]
    }
}

async fn garder_la_fin<R: tokio::io::AsyncRead + Unpin>(mut flux: R) -> String {
    let mut octets = Vec::new();
    let mut tampon = vec![0u8; 8192];
    while let Ok(lus) = flux.read(&mut tampon).await {
        if lus == 0 {
            break;
        }
        octets.extend_from_slice(&tampon[..lus]);
        // Assez gardé pour les derniers caractères, même de quatre octets.
        if octets.len() > SORTIE_GARDEE * 8 {
            octets.drain(..octets.len() - SORTIE_GARDEE * 4);
        }
    }
    let texte = String::from_utf8_lossy(&octets);
    derniers(&texte, SORTIE_GARDEE).to_owned()
}

/// Où en est la préparation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EtatPreparation {
    Idle,
    Installing,
    Ready,
    Error,
}

/// Ce que la page lit de la préparation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StatutEnvironnement {
    pub state: EtatPreparation,
    pub progress: String,
    pub error: String,
}

/// D'où vient uv : ses publications chez GitHub, et l'adresse d'un fichier par son numéro quand la première refuse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourcesUv {
    pub publications: String,
    pub actifs: String,
}

impl Default for SourcesUv {
    fn default() -> Self {
        SourcesUv {
            publications: "https://github.com/astral-sh/uv/releases/download".into(),
            actifs: "https://api.github.com/repos/astral-sh/uv/releases/assets".into(),
        }
    }
}

#[derive(Clone)]
pub struct OptionsEnvironnement {
    /// Le dossier du programme (où les commandes tournent).
    pub racine: PathBuf,
    /// Le dossier de l'environnement (`runtime/` des données).
    pub dossier: PathBuf,
    /// Le projet Python (`runner/`, avec `uv.lock` et `pyproject.toml`).
    pub projet: PathBuf,
    pub systeme: Systeme,
    pub executeur: Executeur,
    pub sources: SourcesUv,
    /// Le temps donné à toute une préparation.
    pub heure: Duration,
    /// La pause avant de redemander `uv sync` refusé un instant par Windows (« Access is denied »).
    pub pause_refus: Duration,
    /// Ce que PyTorch demande à Windows, posé s'il manque.
    pub visual_cpp: VisualCpp,
}

impl OptionsEnvironnement {
    pub fn new(racine: PathBuf, dossier: PathBuf) -> Self {
        OptionsEnvironnement {
            projet: racine.join("runner"),
            racine,
            dossier,
            systeme: Systeme::courant(),
            executeur: Arc::new(|appel| Box::pin(executer(appel))),
            sources: SourcesUv::default(),
            heure: HEURE,
            pause_refus: PAUSE_REFUS,
            visual_cpp: VisualCpp::du_systeme(),
        }
    }
}

type Partagee = Shared<BoxFuture<'static, Result<PathBuf, Probleme>>>;

struct Interieur {
    options: OptionsEnvironnement,
    etat: Mutex<Etat>,
}

struct Etat {
    statut: StatutEnvironnement,
    fermee: bool,
    /// Le dernier démarrage a pris l'environnement pour vérifié sans le vérifier de nouveau.
    confiance: bool,
    en_cours: Option<(u64, Partagee, Annulation)>,
    suivante: u64,
}

/// L'environnement privé du moteur. Se clone : toutes les copies parlent du même.
#[derive(Clone)]
pub struct Environnement(Arc<Interieur>);

impl Environnement {
    pub fn new(options: OptionsEnvironnement) -> Self {
        Environnement(Arc::new(Interieur {
            options,
            etat: Mutex::new(Etat {
                statut: StatutEnvironnement {
                    state: EtatPreparation::Idle,
                    progress: String::new(),
                    error: String::new(),
                },
                fermee: false,
                confiance: false,
                en_cours: None,
                suivante: 1,
            }),
        }))
    }

    fn etat(&self) -> MutexGuard<'_, Etat> {
        self.0.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn options(&self) -> &OptionsEnvironnement {
        &self.0.options
    }

    pub fn dossier(&self) -> &Path {
        &self.0.options.dossier
    }

    pub fn statut(&self) -> StatutEnvironnement {
        self.etat().statut.clone()
    }

    /// Le dernier démarrage l'a-t-il pris pour vérifié sans le vérifier ?
    pub fn en_confiance(&self) -> bool {
        self.etat().confiance
    }

    fn avancer(&self, progression: &str) {
        progression.clone_into(&mut self.etat().statut.progress);
    }

    /// L'environnement existe (uv l'a fait), préparé jusqu'au bout ou non.
    pub fn existe(&self) -> Result<bool, Probleme> {
        match fichier_sur(&self.dossier().join("venv").join("pyvenv.cfg"), 16384) {
            Ok(_) => Ok(true),
            Err(NonSur::Absent) => Ok(false),
            Err(erreur) => Err(non_sur(erreur)),
        }
    }

    /// Une préparation est allée à son terme ici (sa vérification passée et gardée) : une installation neuve n'en a
    /// pas, ni une préparation arrêtée en chemin.
    pub fn prepare(&self) -> bool {
        self.statut().state == EtatPreparation::Ready
            || (self.existe().unwrap_or(false) && self.dossier().join(VERIFIEE).exists())
    }

    pub fn interprete(&self) -> PathBuf {
        interprete(self.dossier(), self.0.options.systeme.os)
    }

    /// Prépare l'environnement s'il le faut, et donne son Python. `lecture_moteur` : le moteur importe lui-même ses
    /// bibliothèques en démarrant ; la vérification dans un processus à part est alors sautée tant que rien n'a
    /// changé depuis qu'elle a passé. Deux appels pendant une préparation partagent la même.
    pub fn assurer(&self, lecture_moteur: bool) -> impl Future<Output = Result<PathBuf, Probleme>> + use<> {
        {
            let mut etat = self.etat();
            if etat.fermee {
                return futures_util::future::ready(Err(Probleme::new(Code::EnvironnementFerme)))
                    .boxed()
                    .shared();
            }
            if let Some((_, partagee, _)) = &etat.en_cours {
                return partagee.clone();
            }
            let numero = etat.suivante;
            etat.suivante += 1;
            let arret = Annulation::new();
            let environnement = self.clone();
            let tache = tokio::spawn({
                let arret = arret.clone();
                async move {
                    let resultat = environnement.preparer(lecture_moteur, arret).await;
                    let mut etat = environnement.etat();
                    if etat.en_cours.as_ref().is_some_and(|(sien, _, _)| *sien == numero) {
                        etat.en_cours = None;
                    }
                    resultat
                }
            });
            let partagee: Partagee = async move { tache.await.unwrap_or_else(|erreur| Err(Probleme::interne(erreur))) }
                .boxed()
                .shared();
            etat.en_cours = Some((numero, partagee.clone(), arret));
            partagee
        }
    }

    async fn preparer(&self, lecture_moteur: bool, arret: Annulation) -> Result<PathBuf, Probleme> {
        {
            let mut etat = self.etat();
            etat.statut.state = EtatPreparation::Installing;
            etat.statut.error.clear();
            // Redit plus bas, une fois qu'uv a répondu : un démarrage qui échoue avant n'a rien sauté.
            etat.confiance = false;
        }
        // L'heure passée arrête tout comme l'utilisateur, mais se dit autrement.
        let tout = Annulation::new();
        let heure_passee = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let surveillance = tokio::spawn({
            let (tout, arret, heure_passee, heure) =
                (tout.clone(), arret.clone(), heure_passee.clone(), self.0.options.heure);
            async move {
                tokio::select! {
                    () = arret.annulee() => {}
                    () = tokio::time::sleep(heure) => heure_passee.store(true, std::sync::atomic::Ordering::SeqCst),
                }
                tout.annuler();
            }
        });
        let resultat = self.etapes(lecture_moteur, &tout).await;
        surveillance.abort();
        let mut etat = self.etat();
        match resultat {
            Ok(python) => {
                etat.statut.state = EtatPreparation::Ready;
                "Environnement d’Axolithe prêt.".clone_into(&mut etat.statut.progress);
                Ok(python)
            }
            Err(probleme) if arret.est_annulee() => {
                etat.statut.state = EtatPreparation::Idle;
                etat.statut.error.clear();
                Err(probleme)
            }
            Err(probleme) => {
                let probleme = if heure_passee.load(std::sync::atomic::Ordering::SeqCst) {
                    Probleme::new(Code::EnvironnementHeureDepassee)
                } else {
                    probleme
                };
                etat.statut.state = EtatPreparation::Error;
                etat.statut.error = probleme.texte();
                Err(probleme)
            }
        }
    }

    fn appel(&self, programme: &Path, arguments: &[&str], annulation: &Annulation) -> Appel {
        Appel {
            programme: programme.to_path_buf(),
            arguments: arguments.iter().map(OsString::from).collect(),
            dossier: self.0.options.racine.clone(),
            variables: variables(self.dossier()),
            annulation: annulation.clone(),
        }
    }

    async fn lancer(&self, appel: Appel) -> Result<Sortie, Probleme> {
        (self.0.options.executeur)(appel).await
    }

    async fn etapes(&self, lecture_moteur: bool, annulation: &Annulation) -> Result<PathBuf, Probleme> {
        let dossier = self.dossier().to_path_buf();
        dossier_ordinaire(&dossier, true)?;
        dossier_ordinaire(&dossier.join("tmp"), true)?;
        dossier_ordinaire(&dossier.join("venv"), true)?;
        let uv = self.preparer_uv(annulation).await?;
        self.relier().map_err(Probleme::interne)?;
        self.avancer("Préparation du Python privé d’Axolithe…");
        self.lancer(self.appel(
            &uv,
            &["python", "install", VERSION_PYTHON, "--no-bin", "--no-registry"],
            annulation,
        ))
        .await
        .map_err(|probleme| en_clair(probleme, "Python"))?;
        self.avancer("Vérification et mise à jour des bibliothèques de génération…");
        let projet = self.0.options.projet.to_string_lossy().into_owned();
        let arguments = [
            "sync",
            "--project",
            &projet,
            "--locked",
            "--no-install-project",
            "--python",
            VERSION_PYTHON,
            "--managed-python",
            "--no-python-downloads",
        ];
        let mut essais = 0;
        let synchronise = loop {
            match self.lancer(self.appel(&uv, &arguments, annulation)).await {
                Err(probleme) if essais < REFUS_REESSAYES && refus_passager(&probleme) && !annulation.est_annulee() => {
                    essais += 1;
                    tracing::warn!("uv sync refusé par le système, nouvel essai ({essais}) : {probleme}");
                    tokio::select! {
                        () = tokio::time::sleep(self.0.options.pause_refus) => {}
                        () = annulation.annulee() => return Err(Probleme::new(Code::OperationAnnulee)),
                    }
                }
                fait => break fait.map_err(|probleme| en_clair(probleme, "PyTorch"))?,
            }
        };
        // PyTorch a besoin de Visual C++ pour s'ouvrir ; Python et uv apportent ce qu'il leur faut.
        if self.0.options.systeme.os == Os::Windows {
            let dire = |pas: Pas| self.avancer(&pas.texte());
            self.0.options.visual_cpp.assurer(annulation, &dire).await?;
        }
        let python = self.interprete();
        let tampon = dossier.join(VERIFIEE);
        let empreinte = empreinte(&self.0.options.projet, &python);
        let confiance = lecture_moteur
            && empreinte.is_some()
            && rien_installe(&synchronise.sortie, &synchronise.erreurs)
            && verifiee(&dossier) == empreinte;
        self.etat().confiance = confiance;
        if !confiance {
            self.avancer("Vérification de l’environnement…");
            // La marque d'une vérification d'avant part d'abord : une vérification qui échoue n'en laisse pas.
            let _ = std::fs::remove_file(&tampon);
            let mut appel = self.appel(&python, &["-s", "-c", VERIFICATION], annulation);
            appel.variables.push(("HF_HUB_OFFLINE".into(), "1".into()));
            appel.variables.push(("TRANSFORMERS_OFFLINE".into(), "1".into()));
            self.lancer(appel)
                .await
                .map_err(|probleme| en_clair(probleme, "PyTorch"))?;
            if annulation.est_annulee() {
                return Err(Probleme::new(Code::OperationAnnulee));
            }
            if let Some(empreinte) = &empreinte {
                let texte = format!("{}\n", serde_json::json!({ "fingerprint": empreinte }));
                if let Err(erreur) = axolithe_core::fichiers::ecrire_entier(&tampon, texte.as_bytes()) {
                    tracing::warn!("{} : {erreur}", tampon.display());
                }
            }
        }
        if annulation.est_annulee() {
            return Err(Probleme::new(Code::OperationAnnulee));
        }
        Ok(python)
    }

    /// Le moteur n'a pas pu importer une bibliothèque : la marque de la vérification part, le démarrage suivant
    /// vérifie de nouveau. Dit si ce démarrage avait sauté la vérification : seulement alors il y a de quoi relancer.
    pub fn mefiance(&self) -> bool {
        let confiance = std::mem::replace(&mut self.etat().confiance, false);
        let _ = std::fs::remove_file(self.dossier().join(VERIFIEE));
        confiance
    }

    /// Un environnement dont le dossier a été déplacé nomme encore son ancien Python dans `pyvenv.cfg` : uv le
    /// referait en entier. Il est pointé sur le même Python, dans ce dossier. Rien n'est écrit si le Python nommé est
    /// là.
    pub fn relier(&self) -> io::Result<bool> {
        let fichier = self.dossier().join("venv").join("pyvenv.cfg");
        let texte = match std::fs::read_to_string(&fichier) {
            Ok(texte) => texte,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(erreur) => return Err(erreur),
        };
        let maison = texte.lines().find_map(|ligne| {
            let (cle, valeur) = ligne.split_once('=')?;
            (cle.trim() == "home").then(|| valeur.trim().to_owned())
        });
        let Some(maison) = maison.filter(|maison| !maison.is_empty() && !Path::new(maison).exists()) else {
            return Ok(false);
        };
        let parties: Vec<&str> = maison.split(['\\', '/']).filter(|partie| !partie.is_empty()).collect();
        let Some(depuis) = parties.iter().rposition(|partie| *partie == "python") else {
            return Ok(false);
        };
        let deplace = parties[depuis..]
            .iter()
            .fold(self.dossier().to_path_buf(), |chemin, partie| chemin.join(partie));
        if !deplace.exists() {
            return Ok(false);
        }
        std::fs::write(&fichier, texte.replace(&maison, &deplace.to_string_lossy()))?;
        Ok(true)
    }

    /// uv, téléchargé une fois et vérifié par son empreinte, dans `uv/<version>/`.
    pub async fn preparer_uv(&self, annulation: &Annulation) -> Result<PathBuf, Probleme> {
        let systeme = self.0.options.systeme;
        let publication = publication(systeme.os)
            .filter(|_| systeme.x64)
            .ok_or_else(|| Probleme::new(Code::GenerationNativePlateforme))?;
        let destination = self.dossier().join("uv").join(VERSION_UV).join(publication.binaire);
        if let Some(parent) = destination.parent() {
            dossier_ordinaire(parent, true)?;
        }
        match fichier_sur(&destination, BINAIRE_MAX) {
            Ok(_) => return Ok(destination),
            Err(NonSur::Absent) => {}
            Err(erreur) => return Err(non_sur(erreur)),
        }
        let temporaire = tempfile::Builder::new()
            .prefix("uv-")
            .tempdir_in(self.dossier().join("tmp"))
            .map_err(Probleme::interne)?;
        self.avancer("Téléchargement de l’installateur privé…");
        let archive = temporaire.path().join(publication.archive);
        self.telecharger_uv(&publication, &archive, annulation).await?;
        let extrait = temporaire.path().join("extracted");
        dossier_ordinaire(&extrait, true)?;
        let mut appel = match systeme.os {
            Os::Windows => self.appel(
                Path::new("powershell.exe"),
                &[
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "Expand-Archive -LiteralPath $env:ATELIER_UV_ARCHIVE -DestinationPath $env:ATELIER_UV_TARGET",
                ],
                annulation,
            ),
            Os::Linux | Os::Mac | Os::Autre => {
                let (archive, extrait) = (archive.to_string_lossy(), extrait.to_string_lossy());
                self.appel(
                    Path::new("tar"),
                    &["-xzf", &archive, "-C", &extrait, "--strip-components=1"],
                    annulation,
                )
            }
        };
        appel
            .variables
            .push(("ATELIER_UV_ARCHIVE".into(), archive.clone().into_os_string()));
        appel
            .variables
            .push(("ATELIER_UV_TARGET".into(), extrait.clone().into_os_string()));
        self.lancer(appel).await?;
        let binaire = extrait.join(publication.binaire);
        fichier_sur(&binaire, BINAIRE_MAX).map_err(non_sur)?;
        if annulation.est_annulee() {
            return Err(Probleme::new(Code::OperationAnnulee));
        }
        copier_sans_remplacer(&binaire, &destination)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&destination, std::fs::Permissions::from_mode(0o700))
                .map_err(Probleme::interne)?;
        }
        Ok(destination)
    }

    async fn telecharger_uv(
        &self,
        publication: &Publication,
        archive: &Path,
        annulation: &Annulation,
    ) -> Result<(), Probleme> {
        let sources = &self.0.options.sources;
        let demande = |adresse: String, entetes: Vec<(String, String)>| axolithe_net::Demande {
            adresse,
            vers: archive.to_path_buf(),
            taille: None,
            taille_max: Some(UV_MAX),
            sha256: Some(publication.sha256.into()),
            entetes,
            ..axolithe_net::Demande::default()
        };
        let refuse = |probleme: &Probleme| {
            matches!(
                probleme.code,
                Code::TelechargementSourceRepond | Code::TelechargementAccesRefuse
            )
        };
        let premiere = demande(
            format!("{}/{VERSION_UV}/{}", sources.publications, publication.archive),
            Vec::new(),
        );
        let mut resultat = axolithe_net::telecharger(&premiere, |_| {}, annulation).await;
        if resultat.as_ref().is_err_and(refuse) {
            let seconde = demande(
                format!("{}/{}", sources.actifs, publication.actif),
                vec![("Accept".into(), "application/octet-stream".into())],
            );
            resultat = axolithe_net::telecharger(&seconde, |_| {}, annulation).await;
        }
        match resultat {
            Ok(_) => Ok(()),
            // Les refus de l'installateur, dans les mots de l'ancien serveur ; le reste (coupé, arrêté) tel quel.
            Err(probleme) if probleme.code == Code::TelechargementEmpreinte => {
                Err(Probleme::new(Code::InstallateurPythonEmpreinte))
            }
            Err(probleme) if probleme.code == Code::TelechargementTropGros => {
                Err(Probleme::new(Code::InstallateurPythonTropVolumineux))
            }
            Err(probleme) if refuse(&probleme) => {
                let statut = probleme.valeur("statut").unwrap_or("403").to_owned();
                Err(Probleme::new(Code::EnvironnementTelechargementRefuse).avec("statut", statut))
            }
            Err(probleme) => Err(probleme),
        }
    }

    /// Arrête la préparation en cours (uv et ce qu'il a lancé) et attend sa fin.
    pub async fn annuler(&self) {
        let en_cours = self
            .etat()
            .en_cours
            .as_ref()
            .map(|(_, partagee, arret)| (partagee.clone(), arret.clone()));
        if let Some((partagee, arret)) = en_cours {
            arret.annuler();
            let _ = partagee.await;
        }
    }

    /// Plus rien ne se prépare ; ce qui tournait est arrêté.
    pub async fn fermer(&self) {
        self.etat().fermee = true;
        self.annuler().await;
    }
}

/// Copie `de` en `vers` sans jamais remplacer un fichier ; s'il est déjà là, il doit être le même.
fn copier_sans_remplacer(de: &Path, vers: &Path) -> Result<(), Probleme> {
    let mut source = std::fs::File::open(de).map_err(Probleme::interne)?;
    match std::fs::OpenOptions::new().write(true).create_new(true).open(vers) {
        Ok(mut cible) => {
            io::copy(&mut source, &mut cible).map_err(Probleme::interne)?;
            cible.sync_all().map_err(Probleme::interne)
        }
        Err(erreur) if erreur.kind() == io::ErrorKind::AlreadyExists => {
            fichier_sur(vers, BINAIRE_MAX).map_err(non_sur)?;
            let somme = |chemin: &Path| -> Result<Vec<u8>, Probleme> {
                let mut octets = Vec::new();
                std::fs::File::open(chemin)
                    .and_then(|mut fichier| fichier.read_to_end(&mut octets))
                    .map_err(Probleme::interne)?;
                Ok(Sha256::digest(&octets).to_vec())
            };
            if somme(de)? != somme(vers)? {
                return Err(Probleme::new(Code::InstallateurPythonIncoherent));
            }
            Ok(())
        }
        Err(erreur) => Err(Probleme::interne(erreur)),
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn uv_n_a_rien_change_que_s_il_ne_dit_rien_d_autre() {
        assert!(rien_installe(
            "",
            "Resolved 72 packages in 0.77ms\r\nChecked 52 packages in 2ms\r\n"
        ));
        assert!(rien_installe("Checked 1 package in 2ms\n", ""));
        assert!(!rien_installe(
            "",
            "Resolved 72 packages in 1ms\nUninstalled 1 package in 4ms\n"
        ));
        assert!(!rien_installe(
            "",
            "Resolved 72 packages in 1ms\nAudited 52 packages in 2ms\n"
        ));
        assert!(!rien_installe("", ""));
    }

    #[test]
    fn les_fins_de_ligne_du_depot_ne_changent_pas_l_empreinte() {
        let projet = tempfile::tempdir().unwrap();
        let python = PathBuf::from("venv").join("python");
        let ecrire = |verrou: &str, projet_toml: &str| {
            std::fs::write(projet.path().join("uv.lock"), verrou).unwrap();
            std::fs::write(projet.path().join("pyproject.toml"), projet_toml).unwrap();
            empreinte(projet.path(), &python).unwrap()
        };
        let unix = ecrire("version = 1\n[[package]]\n", "[project]\n");
        assert_eq!(ecrire("version = 1\r\n[[package]]\r\n", "[project]\r\n"), unix);
        assert_ne!(ecrire("version = 2\n[[package]]\n", "[project]\n"), unix);
        // Un `\r` seul reste ce qu'il est.
        assert_ne!(ecrire("version = 1\r[[package]]\n", "[project]\n"), unix);
    }

    #[test]
    fn la_premiere_preparation_se_dit_comme_mesuree() {
        assert_eq!(octets_a_telecharger(Os::Windows), 2_300_676_470);
        assert_eq!(place_prise(Os::Windows), (3.9 * GIO).round() as u64);
        assert_eq!(
            preparation(Os::Linux).map(|preparation| preparation.estimation),
            Some(GIO)
        );
        assert_eq!(place_prise(Os::Linux), octets_a_telecharger(Os::Linux));
        assert_eq!(place_prise(Os::Mac), 0);
        assert_eq!(octets_a_telecharger(Os::Mac), 0);
    }

    #[test]
    fn les_variables_tiennent_tout_dans_le_dossier() {
        let dossier = PathBuf::from("prive").join("runtime");
        let variables = variables(&dossier);
        let valeur = |nom: &str| {
            variables
                .iter()
                .find(|(sien, _)| sien == nom)
                .map(|(_, valeur)| valeur.clone())
        };
        assert_eq!(valeur("PYTHONPATH"), Some(OsString::new()));
        assert_eq!(valeur("UV_PYTHON_INSTALL_BIN"), Some("0".into()));
        for nom in [
            "UV_CACHE_DIR",
            "UV_PYTHON_INSTALL_DIR",
            "HF_HOME",
            "TORCH_HOME",
            "TMP",
            "TEMP",
            "TMPDIR",
        ] {
            assert!(PathBuf::from(valeur(nom).unwrap()).starts_with(&dossier), "{nom}");
        }
    }
}
