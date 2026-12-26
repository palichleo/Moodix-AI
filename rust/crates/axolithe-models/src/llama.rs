//! Les builds officiels de llama.cpp (github.com/ggml-org/llama.cpp, licence MIT), pour tout ordinateur : celui qui
//! convient est choisi d'après son système, son processeur et sa carte, téléchargé, vérifié par l'empreinte
//! SHA-256 que GitHub donne, décompressé dans un dossier à lui et essayé (`llama-server --list-devices`) avant
//! d'être utilisé. Un build qui ne voit pas la carte laisse la place au suivant : CUDA (le plus récent que le
//! pilote prend), puis Vulkan, puis le processeur seul.
//!
//! Les versions stables de llama.cpp n'ont pas de fichiers, seulement `nightly-tag.txt`, le nom de la version de
//! nuit qui les a : il est suivi. Une version de nuit plus récente, l'expérimentale, est offerte à côté (`offres`) : un
//! modèle tout neuf en a besoin avant la stable suivante. Les noms des fichiers sont lus par leur forme (`llama-b12110-bin-win-cuda-13.4-
//! x64.zip`) ; s'ils changent, c'est `fichier_de_version` qu'il faut revoir.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_machine::commande::{self, SANS_BIBLIOTHEQUE};
use axolithe_machine::detection::Appareil;
use axolithe_machine::processus::Commande;
use serde_json::{Map, Value, json};

use crate::telechargements::octets_lisibles;
use crate::visual_cpp::{Pas, VisualCpp};

pub const VERSIONS: &str = "https://api.github.com/repos/ggml-org/llama.cpp/releases";
/// Les builds installés gardés : celui en usage et celui d'avant, pour y revenir.
const GARDES: usize = 2;

/// Ce qu'est un fichier d'une version : un build ou les bibliothèques CUDA qui vont avec, pour quel système,
/// processeur et moteur graphique.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Forme {
    /// `llama` ou `cudart`.
    pub genre: &'static str,
    pub build: String,
    pub systeme: &'static str,
    pub moteur: &'static str,
    pub version: String,
    pub variante: String,
    pub arch: String,
}

fn systeme_de(nom: &str) -> Option<&'static str> {
    match nom {
        "win" => Some("win32"),
        "ubuntu" => Some("linux"),
        "macos" => Some("darwin"),
        _ => None,
    }
}

fn sans_archive(nom: &str) -> Option<&str> {
    nom.strip_suffix(".zip").or_else(|| nom.strip_suffix(".tar.gz"))
}

fn arch_finale(reste: &str) -> Option<(&str, &str)> {
    ["x64", "arm64"].into_iter().find_map(|arch| {
        reste
            .strip_suffix(arch)
            .map(|debut| (debut.strip_suffix('-').unwrap_or(debut), arch))
    })
}

fn version_numerotee(texte: &str) -> bool {
    !texte.is_empty()
        && texte
            .split('.')
            .all(|morceau| !morceau.is_empty() && morceau.bytes().all(|o| o.is_ascii_digit()))
}

/// La forme d'un fichier d'une version, ou rien (sources, Android, iOS, autres processeurs).
pub fn fichier_de_version(nom: &str) -> Option<Forme> {
    let base = sans_archive(nom)?;
    // cudart-llama-(b\d+-)?bin-(win|ubuntu)-cuda-(\d+(\.\d+)*)-(x64|arm64)
    if let Some(reste) = base.strip_prefix("cudart-llama-") {
        let reste = match reste.split_once('-') {
            Some((build, suite))
                if build.starts_with('b') && build[1..].bytes().all(|o| o.is_ascii_digit()) && build.len() > 1 =>
            {
                suite
            }
            Some(_) | None => reste,
        };
        let reste = reste.strip_prefix("bin-")?;
        let (systeme, reste) = reste.split_once('-')?;
        let systeme = systeme_de(systeme).filter(|s| *s != "darwin")?;
        let reste = reste.strip_prefix("cuda-")?;
        let (version, arch) = arch_finale(reste)?;
        if !version_numerotee(version) {
            return None;
        }
        return Some(Forme {
            genre: "cudart",
            build: String::new(),
            systeme,
            moteur: "cuda",
            version: version.into(),
            variante: String::new(),
            arch: arch.into(),
        });
    }
    // llama-(b\d+)-bin-(win|ubuntu|macos)-(.*?)-?(x64|arm64)
    let reste = base.strip_prefix("llama-")?;
    let (build, reste) = reste.split_once('-')?;
    if build.len() < 2 || !build.starts_with('b') || !build[1..].bytes().all(|o| o.is_ascii_digit()) {
        return None;
    }
    let reste = reste.strip_prefix("bin-")?;
    let (systeme, reste) = reste.split_once('-').unwrap_or((reste, ""));
    let systeme = systeme_de(systeme)?;
    let (milieu, arch) = arch_finale(reste)?;
    let parties: Vec<&str> = milieu.split('-').filter(|p| !p.is_empty()).collect();
    let premiere = parties.first().copied().unwrap_or("cpu");
    // `ubuntu-x64` et `win-cpu-x64` : le processeur seul ; une version d'Ubuntu est un autre build.
    if premiere.starts_with(|c: char| c.is_ascii_digit()) {
        return None;
    }
    let moteur = match premiere {
        "cpu" => "cpu",
        "cuda" => "cuda",
        "vulkan" => "vulkan",
        "rocm" | "hip" => "rocm",
        "sycl" => "sycl",
        _ => return None,
    };
    let seconde = parties.get(1).copied().unwrap_or_default();
    Some(Forme {
        genre: "llama",
        build: build.into(),
        systeme,
        moteur,
        version: if matches!(moteur, "cuda" | "rocm") {
            seconde.into()
        } else {
            String::new()
        },
        variante: if moteur == "sycl" {
            seconde.into()
        } else {
            String::new()
        },
        arch: arch.into(),
    })
}

/// Un fichier d'une version tel que l'installation en a besoin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fichier {
    pub nom: String,
    pub taille: u64,
    pub adresse: String,
    pub sha256: String,
}

/// Un build à essayer : `attendu`, ce que `--list-devices` doit montrer pour qu'il compte (rien : le processeur).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidat {
    pub id: String,
    pub label: String,
    pub fichiers: Vec<Fichier>,
    pub attendu: Option<&'static str>,
}

impl Candidat {
    fn taille(&self) -> u64 {
        self.fichiers.iter().map(|f| f.taille).sum()
    }
}

fn cle_version(valeur: &str) -> Vec<u64> {
    let valeur = if valeur.is_empty() { "0" } else { valeur };
    valeur.split('.').map(|m| m.parse().unwrap_or(0)).collect()
}

/// Les builds à essayer sur cet ordinateur, le meilleur d'abord. Une carte NVIDIA prend le CUDA le plus récent
/// que son pilote accepte (CUDA 13 ne sert plus les cartes d'avant Turing, 7.5), avec ses bibliothèques ; toute
/// carte prend Vulkan ensuite ; le processeur vient en dernier partout. Un Mac a un seul build.
pub fn candidats(appareil: &Appareil, fichiers: &[Fichier]) -> Vec<Candidat> {
    let formes: Vec<(Forme, &Fichier)> = fichiers
        .iter()
        .filter_map(|f| fichier_de_version(&f.nom).map(|forme| (forme, f)))
        .filter(|(forme, _)| forme.systeme == appareil.platform && forme.arch == appareil.arch)
        .collect();
    let builds: Vec<&(Forme, &Fichier)> = formes.iter().filter(|(f, _)| f.genre == "llama").collect();
    let bibliotheques: Vec<&(Forme, &Fichier)> = formes.iter().filter(|(f, _)| f.genre == "cudart").collect();
    let processeur = builds.iter().find(|(f, _)| f.moteur == "cpu");
    let mut choisis = Vec::new();
    if appareil.platform == "darwin" {
        if let Some((_, fichier)) = processeur {
            let silicium = appareil.arch == "arm64";
            choisis.push(Candidat {
                id: if silicium { "metal" } else { "cpu" }.into(),
                label: if silicium { "Metal" } else { "processeur" }.into(),
                fichiers: vec![(*fichier).clone()],
                attendu: silicium.then_some("Metal"),
            });
        }
        return choisis;
    }
    let nvidias: Vec<_> = appareil
        .gpus
        .iter()
        .filter(|carte| carte.vendor == axolithe_machine::detection::Fabricant::Nvidia)
        .collect();
    // Plusieurs cartes partagent un pilote : la plus ancienne décide.
    let plus_ancienne = nvidias
        .iter()
        .map(|carte| {
            carte
                .compute_cap
                .flatten()
                .filter(|c| *c != 0.0)
                .unwrap_or(f64::INFINITY)
        })
        .fold(f64::INFINITY, f64::min);
    if let Some(nvidia) = nvidias.first() {
        let mut cuda: Vec<&&(Forme, &Fichier)> = builds.iter().filter(|(f, _)| f.moteur == "cuda").collect();
        cuda.sort_by_key(|(forme, _)| std::cmp::Reverse(cle_version(&forme.version)));
        for (forme, fichier) in cuda.into_iter().copied() {
            let majeur = cle_version(&forme.version).first().copied().unwrap_or(0);
            if nvidia
                .cuda
                .flatten()
                .is_some_and(|[pilote, _]| u64::from(pilote) < majeur)
            {
                continue;
            }
            if majeur >= 13 && plus_ancienne < 7.5 {
                continue;
            }
            let mut fichiers = vec![(*fichier).clone()];
            if let Some((_, bibliotheque)) = bibliotheques.iter().find(|(f, _)| f.version == forme.version) {
                fichiers.push((*bibliotheque).clone());
            }
            choisis.push(Candidat {
                id: format!("cuda-{}", forme.version),
                label: format!("CUDA {}", forme.version),
                fichiers,
                attendu: Some("CUDA"),
            });
        }
    }
    if !appareil.gpus.is_empty()
        && let Some((_, vulkan)) = builds.iter().find(|(f, _)| f.moteur == "vulkan")
    {
        choisis.push(Candidat {
            id: "vulkan".into(),
            label: "Vulkan".into(),
            fichiers: vec![(*vulkan).clone()],
            attendu: Some("Vulkan"),
        });
    }
    if let Some((_, fichier)) = processeur {
        choisis.push(Candidat {
            id: "cpu".into(),
            label: "processeur".into(),
            fichiers: vec![(*fichier).clone()],
            attendu: None,
        });
    }
    choisis
}

fn fichier_de_github(valeur: &Value) -> Fichier {
    let texte = |cle: &str| valeur.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
    let empreinte = texte("digest");
    let sha256 = empreinte
        .get(..7)
        .filter(|prefixe| prefixe.eq_ignore_ascii_case("sha256:"))
        .map(|_| &empreinte[7..])
        .filter(|hex| hex.len() == 64 && hex.bytes().all(|o| o.is_ascii_hexdigit()))
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    Fichier {
        nom: texte("name"),
        taille: valeur.get("size").and_then(Value::as_u64).unwrap_or(0),
        adresse: texte("browser_download_url"),
        sha256,
    }
}

/// GitHub qui ne répond pas : l'ordinateur n'est pas connecté, ou la liaison s'est coupée.
fn injoignable(erreur: impl std::fmt::Display) -> Probleme {
    Probleme::new(Code::DistantLent).avec("hote", "GitHub").cause(erreur)
}

/// Une page des versions de GitHub.
async fn demander(adresse: &str) -> Result<Value, Probleme> {
    let reponse = axolithe_net::client()?
        .get(adresse)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(injoignable)?;
    if !reponse.status().is_success() {
        return Err(Probleme::new(Code::LlamaGithubRepond).avec("statut", reponse.status().as_u16()));
    }
    let octets = reponse.bytes().await.map_err(injoignable)?;
    serde_json::from_slice(&octets).map_err(Probleme::interne)
}

fn fichiers_publies(version: &Value) -> Vec<Fichier> {
    version
        .get("assets")
        .and_then(Value::as_array)
        .map(|fichiers| fichiers.iter().map(fichier_de_github).collect())
        .unwrap_or_default()
}

/// Le numéro d'une version de nuit (« b13689 »), rien pour tout autre nom : ce nom fait une adresse et un dossier.
pub fn numero(tag: &str) -> Option<u32> {
    let chiffres = tag.strip_prefix('b')?;
    if chiffres.is_empty() || !chiffres.bytes().all(|o| o.is_ascii_digit()) {
        return None;
    }
    chiffres.parse().ok()
}

/// La dernière version stable qui a des fichiers : elle-même si elle en a, sinon celle de nuit qu'elle nomme.
pub async fn derniere_version(base: &str) -> Result<(String, Vec<Fichier>), Probleme> {
    let mut version = demander(&format!("{base}/latest")).await?;
    let mut fichiers = fichiers_publies(&version);
    if !fichiers.iter().any(|f| fichier_de_version(&f.nom).is_some()) {
        let pointeur = fichiers
            .iter()
            .find(|f| f.nom == "nightly-tag.txt")
            .ok_or_else(|| Probleme::new(Code::LlamaSansFichier))?;
        let nom = axolithe_net::client()?
            .get(&pointeur.adresse)
            .send()
            .await
            .map_err(injoignable)?
            .text()
            .await
            .map_err(injoignable)?;
        let nom = nom.trim();
        if numero(nom).is_none() {
            return Err(Probleme::new(Code::LlamaNuitIllisible));
        }
        version = demander(&format!("{base}/tags/{nom}")).await?;
        fichiers = fichiers_publies(&version);
    }
    let tag = version
        .get("tag_name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    Ok((tag, fichiers))
}

/// Les dernières versions de nuit, la plus récente d'abord. Plusieurs : la toute dernière se publie fichier après
/// fichier, et n'a pas toujours encore ceux de cet ordinateur.
async fn versions_de_nuit(base: &str) -> Result<Vec<(u32, String, Vec<Fichier>)>, Probleme> {
    let page = demander(&format!("{base}?per_page=5")).await?;
    let mut versions: Vec<_> = page
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|version| {
            let tag = version.get("tag_name")?.as_str()?;
            Some((numero(tag)?, tag.to_string(), fichiers_publies(version)))
        })
        .collect();
    versions.sort_by_key(|(numero, _, _)| std::cmp::Reverse(*numero));
    Ok(versions)
}

/// Les fichiers publiés avec une version (`tags/<tag>` de la page des versions).
pub async fn publication(base: &str, tag: &str) -> Result<Vec<Fichier>, Probleme> {
    Ok(fichiers_publies(&demander(&format!("{base}/tags/{tag}")).await?))
}

pub use axolithe_machine::affectation::bibliotheques_cuda as bibliotheques_presentes;

/// Le programme d'un build, où que son archive l'ait mis (en haut, ou sous build/bin).
pub fn serveur_dans(dossier: &Path, nom: &str, profondeur: u32) -> Option<PathBuf> {
    let entrees: Vec<_> = std::fs::read_dir(dossier).ok()?.flatten().collect();
    if let Some(entree) = entrees
        .iter()
        .find(|e| e.file_type().is_ok_and(|t| t.is_file()) && e.file_name() == nom)
    {
        return Some(entree.path());
    }
    if profondeur == 0 {
        return None;
    }
    entrees
        .iter()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .find_map(|e| serveur_dans(&e.path(), nom, profondeur - 1))
}

/// Ce que l'installation fait au système (remplacé dans les essais).
pub trait Outils: Send + Sync {
    /// Ce que `--list-devices` dit : code de sortie et sortie ; rien s'il ne démarre pas.
    fn essayer(
        &self,
        serveur: &Path,
        variables: Vec<(String, String)>,
    ) -> futures_util::future::BoxFuture<'static, Option<(Option<i32>, String)>>;
    /// Décompresse une archive (.zip ou .tar.gz).
    fn decompresser(
        &self,
        archive: &Path,
        vers: &Path,
    ) -> futures_util::future::BoxFuture<'static, Result<(), Probleme>>;
    /// Cet ordinateur.
    fn appareil(&self) -> futures_util::future::BoxFuture<'static, Appareil>;
    /// La place libre du disque de `dossier`, en octets ; rien : elle ne se lit pas.
    fn libre(&self, dossier: &Path) -> Option<u64> {
        axolithe_core::disque::place(dossier).ok().map(|place| place.libre)
    }
}

/// Le `tar` du système.
fn tar() -> PathBuf {
    if cfg!(windows) {
        let racine = std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from("C:\\Windows"), PathBuf::from);
        racine.join("System32").join("tar.exe")
    } else {
        PathBuf::from("tar")
    }
}

/// `cible` vue depuis `dossier` (« ../downloads/x.zip ») ; telle quelle sur un autre disque.
fn vue_depuis(cible: &Path, dossier: &Path) -> PathBuf {
    let (voulue, ici) = (cible.components(), dossier.components());
    let communes = voulue.clone().zip(ici.clone()).take_while(|(a, b)| a == b).count();
    if communes == 0 {
        return cible.to_path_buf();
    }
    let remonter = ici.skip(communes).map(|_| std::path::Component::ParentDir);
    remonter.chain(voulue.skip(communes)).collect()
}

/// Les vrais outils : le `tar` du système, le programme lancé lié à Axolithe.
pub struct Systeme;

impl Outils for Systeme {
    fn essayer(
        &self,
        serveur: &Path,
        variables: Vec<(String, String)>,
    ) -> futures_util::future::BoxFuture<'static, Option<(Option<i32>, String)>> {
        let serveur = serveur.to_path_buf();
        Box::pin(async move {
            axolithe_machine::commande::executer(&serveur, &["--list-devices"], &variables, Duration::from_secs(60))
                .await
                .map(|r| (r.code, r.sortie))
        })
    }

    fn decompresser(
        &self,
        archive: &Path,
        vers: &Path,
    ) -> futures_util::future::BoxFuture<'static, Result<(), Probleme>> {
        let (archive, vers) = (archive.to_path_buf(), vers.to_path_buf());
        Box::pin(async move {
            let option = if archive.extension().is_some_and(|e| e == "zip") {
                "-xf"
            } else {
                "-xzf"
            };
            // Aucun chemin entier : celui de Windows lit ses arguments dans la page de code du système, qui n'a pas toutes
            // les lettres d'un nom d'utilisateur (« Dvořák », « 李明 »).
            let commande = Commande::new(tar())
                .argument(option)
                .argument(vue_depuis(&archive, &vers))
                .dossier(vers);
            let reponse = commande::repondre(commande, Duration::from_secs(600), commande::GARDE).await;
            if reponse.is_some_and(|r| r.code == Some(0)) {
                Ok(())
            } else {
                Err(Probleme::new(Code::LlamaDecompression).avec(
                    "archive",
                    archive
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default(),
                ))
            }
        })
    }

    fn appareil(&self) -> futures_util::future::BoxFuture<'static, Appareil> {
        Box::pin(async {
            axolithe_machine::detection::detecter(
                &axolithe_machine::detection::Reel,
                axolithe_machine::detection::systeme(),
                axolithe_machine::detection::processeur(),
            )
            .await
        })
    }
}

/// Une erreur qui dit que ce build ne marche pas sur cet ordinateur : seule elle laisse la place au suivant.
struct Inapte(Probleme);

/// Le build gardé : `{ enginePath, tag, id, label, devices }`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Installe {
    pub chemin: PathBuf,
    pub tag: String,
    pub id: String,
    pub label: String,
    pub appareils: Vec<String>,
}

impl Installe {
    pub fn en_json(&self) -> Value {
        json!({
            "enginePath": self.chemin.to_string_lossy(),
            "tag": self.tag,
            "id": self.id,
            "label": self.label,
            "devices": self.appareils,
        })
    }
}

struct Verifie {
    a: Instant,
    valeur: Value,
    tag: String,
    offerts: Vec<Candidat>,
    appareil: Appareil,
    /// L'expérimentale, une fois cherchée (`offres`) : il peut ne pas y en avoir.
    experimentale: Option<Option<(String, Candidat)>>,
}

/// Installe sous `racine` le build qui convient (un dossier par build : `b12110-cuda-13.4`). `etat()` dit où il en
/// est, pour que les réglages le montrent.
pub struct Builds {
    racine: PathBuf,
    github: String,
    outils: Arc<dyn Outils>,
    travail: Mutex<Map<String, Value>>,
    annulation: Mutex<Option<Annulation>>,
    verifie: tokio::sync::Mutex<Option<Verifie>>,
    /// Un build complété à la fois (`completer`).
    completion: tokio::sync::Mutex<()>,
    /// Les moteurs dont un modèle a besoin (`garder`).
    utiles: Mutex<Vec<String>>,
    /// Les moteurs qui tournent à l'instant ailleurs que dans le chat (`demander_qui_tourne`).
    qui_tourne: OnceLock<QuiTourne>,
    /// Ce qu'il faut à Windows pour les ouvrir ; non dit : celui de cet ordinateur.
    visual_cpp: OnceLock<VisualCpp>,
}

/// Les llama-server en marche, demandés au moment d'effacer.
pub type QuiTourne = Arc<dyn Fn() -> Vec<String> + Send + Sync>;

const PROGRAMME: &str = if cfg!(windows) {
    "llama-server.exe"
} else {
    "llama-server"
};

impl Builds {
    pub fn new(racine: PathBuf, github: String, outils: Arc<dyn Outils>) -> Arc<Self> {
        let mut travail = Map::new();
        travail.insert("state".into(), json!("idle"));
        Arc::new(Builds {
            racine,
            github,
            outils,
            travail: Mutex::new(travail),
            annulation: Mutex::new(None),
            verifie: tokio::sync::Mutex::new(None),
            completion: tokio::sync::Mutex::new(()),
            utiles: Mutex::default(),
            qui_tourne: OnceLock::new(),
            visual_cpp: OnceLock::new(),
        })
    }

    fn travail(&self) -> std::sync::MutexGuard<'_, Map<String, Value>> {
        self.travail.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn dire(&self, champs: &[(&str, Value)]) {
        let mut travail = self.travail();
        for (cle, valeur) in champs {
            travail.insert((*cle).into(), valeur.clone());
        }
    }

    /// Où en est l'installation.
    pub fn etat(&self) -> Value {
        Value::Object(self.travail().clone())
    }

    /// Le dossier des builds (un par build : `b12110-cuda-13.4`).
    pub fn racine(&self) -> &std::path::Path {
        &self.racine
    }

    /// Un état posé par le serveur (la mise en service, `switching`).
    pub fn poser(&self, champs: &[(&str, Value)]) {
        self.dire(champs);
    }

    /// Un llama-server est-il l'un des builds installés ici ?
    pub fn possede(&self, chemin: &str) -> bool {
        let racine = self.racine.to_string_lossy().to_lowercase().replace('\\', "/");
        !chemin.is_empty()
            && chemin
                .to_lowercase()
                .replace('\\', "/")
                .starts_with(&format!("{racine}/"))
    }

    fn dossier_en_usage(&self, chemin: &str) -> String {
        if !self.possede(chemin) {
            return String::new();
        }
        let racine = self.racine.to_string_lossy().len();
        chemin.replace('\\', "/")[racine + 1..]
            .split('/')
            .next()
            .unwrap_or_default()
            .to_lowercase()
    }

    /// La dernière version stable et les builds qu'elle offre à cet ordinateur, le meilleur d'abord ; redemandé
    /// après une heure (GitHub permet soixante questions par heure sans compte).
    pub async fn verifier(&self, encore: bool) -> Result<Value, Probleme> {
        let mut garde = self.verifie.lock().await;
        if !encore
            && let Some(verifie) = garde.as_ref()
            && verifie.a.elapsed() < Duration::from_secs(3600)
        {
            return Ok(verifie.valeur.clone());
        }
        let (version, appareil) = tokio::join!(derniere_version(&self.github), self.outils.appareil());
        let (tag, fichiers) = version?;
        let offerts = candidats(&appareil, &fichiers);
        let valeur = json!({
            "tag": tag,
            "device": appareil,
            "candidates": offerts.iter().map(|c| json!({
                "id": c.id, "label": c.label, "size": c.taille()
            })).collect::<Vec<_>>(),
        });
        *garde = Some(Verifie {
            a: Instant::now(),
            valeur: valeur.clone(),
            tag,
            offerts,
            appareil,
            experimentale: None,
        });
        Ok(valeur)
    }

    /// Ce que cet ordinateur peut prendre : `stable`, la dernière, et `experimental`, une version de nuit plus récente
    /// (`plus_recente`). `here` : déjà sur le disque. Redemandées après une heure ; un refus de GitHub est dit dans
    /// `error`, et n'est pas gardé.
    pub async fn offres(&self) -> Value {
        let mut offres = json!({ "stable": null, "experimental": null, "error": "" });
        if let Err(probleme) = self.verifier(false).await {
            offres["error"] = json!(probleme.texte());
            return offres;
        }
        let mut garde = self.verifie.lock().await;
        let Some(verifie) = garde.as_mut() else { return offres };
        let offre = |tag: &str, candidat: &Candidat| {
            let dossier = self.racine.join(format!("{tag}-{}", candidat.id));
            let ici = serveur_dans(&dossier, PROGRAMME, 3).is_some();
            json!({ "tag": tag, "label": candidat.label, "size": candidat.taille(), "here": ici })
        };
        if let Some(meilleur) = verifie.offerts.first() {
            offres["stable"] = offre(&verifie.tag, meilleur);
        }
        if verifie.experimentale.is_none() {
            match self.plus_recente(verifie).await {
                Ok(trouvee) => verifie.experimentale = Some(trouvee),
                Err(probleme) => offres["error"] = json!(probleme.texte()),
            }
        }
        if let Some(Some((tag, candidat))) = &verifie.experimentale {
            offres["experimental"] = offre(tag, candidat);
        }
        offres
    }

    /// La plus récente des dernières versions de nuit qui offre à cet ordinateur un build aussi complet que la stable.
    async fn plus_recente(&self, verifie: &Verifie) -> Result<Option<(String, Candidat)>, Probleme> {
        let genre = |candidat: &Candidat| (candidat.attendu, candidat.fichiers.len());
        let (Some(stable), Some(offert)) = (numero(&verifie.tag), verifie.offerts.first()) else {
            return Ok(None);
        };
        let versions = versions_de_nuit(&self.github).await?;
        Ok(versions
            .into_iter()
            .take_while(|(numero, _, _)| *numero > stable)
            .find_map(|(_, tag, fichiers)| {
                let meilleur = candidats(&verifie.appareil, &fichiers).into_iter().next()?;
                (genre(&meilleur) == genre(offert)).then_some((tag, meilleur))
            }))
    }

    /// Un build d'Axolithe fait pour CUDA à qui manquent les bibliothèques que sa version publie à côté de lui
    /// (cudart, cuBLAS) : son numéro et sa version de CUDA. Rien pour un autre : complet, d'un autre genre, ou qui
    /// n'est pas à Axolithe.
    pub fn incomplet(&self, serveur: &Path) -> Option<(String, String)> {
        let chemin = serveur.to_string_lossy();
        if !self.possede(&chemin) || bibliotheques_presentes(serveur) {
            return None;
        }
        let dossier = self.dossier_en_usage(&chemin);
        let (numero, genre) = dossier.strip_prefix('b')?.split_once('-')?;
        let version = genre.strip_prefix("cuda-")?;
        (!numero.is_empty() && numero.bytes().all(|o| o.is_ascii_digit()) && version_numerotee(version))
            .then(|| (format!("b{numero}"), version.to_string()))
    }

    /// Complète un build incomplet (`incomplet`) par le chemin des installations : les bibliothèques CUDA que la page
    /// officielle de sa version publie, téléchargées, vérifiées par l'empreinte que GitHub donne, posées à côté de son
    /// programme, puis le build essayé sur la carte. `etat()` dit où il en est ; fini, `en_usage` (le moteur du
    /// chat, inchangé) est rendu comme celui à utiliser. Un build déjà complet n'est pas touché.
    pub async fn completer(&self, serveur: &Path, en_usage: &str) -> Result<(), Probleme> {
        let _seul = self.completion.lock().await;
        let Some((tag, version)) = self.incomplet(serveur) else {
            return Ok(());
        };
        if matches!(
            self.travail().get("state").and_then(Value::as_str),
            Some("checking" | "downloading" | "unpacking" | "trying")
        ) {
            return Err(Probleme::new(Code::LlamaInstallationEnCours));
        }
        let annulation = Annulation::new();
        *self.annulation.lock().unwrap_or_else(PoisonError::into_inner) = Some(annulation.clone());
        let resultat = self.completer_un(serveur, en_usage, &tag, &version, &annulation).await;
        *self.annulation.lock().unwrap_or_else(PoisonError::into_inner) = None;
        if let Err(probleme) = &resultat {
            let erreur = if annulation.est_annulee() {
                Probleme::new(Code::LlamaAnnulee).texte()
            } else {
                probleme.texte()
            };
            self.dire(&[("state", json!("error")), ("step", json!("")), ("error", json!(erreur))]);
        }
        resultat
    }

    async fn completer_un(
        &self,
        serveur: &Path,
        en_usage: &str,
        tag: &str,
        version: &str,
        annulation: &Annulation,
    ) -> Result<(), Probleme> {
        let label = format!("CUDA {version}");
        {
            let mut travail = self.travail();
            travail.clear();
            travail.insert("state".into(), json!("checking"));
            travail.insert(
                "step".into(),
                json!(
                    Probleme::new(Code::LlamaRechercheBibliotheques)
                        .avec("version", version)
                        .avec("tag", tag)
                        .texte()
                ),
            );
            travail.insert("tried".into(), json!([]));
        }
        let (fichiers, appareil) = tokio::join!(publication(&self.github, tag), self.outils.appareil());
        let bibliotheque = fichiers?
            .into_iter()
            .find(|fichier| {
                fichier_de_version(&fichier.nom).is_some_and(|forme| {
                    forme.genre == "cudart"
                        && forme.systeme == appareil.platform
                        && forme.arch == appareil.arch
                        && forme.version == version
                })
            })
            .ok_or_else(|| {
                Probleme::new(Code::LlamaBibliothequesIntrouvables)
                    .avec("tag", tag)
                    .avec("version", version)
            })?;
        let bibliotheques = std::slice::from_ref(&bibliotheque);
        self.telecharger(
            bibliotheques,
            &label,
            Probleme::new(Code::LlamaTelechargementBibliotheques)
                .avec("version", version)
                .avec("tag", tag)
                .texte(),
            annulation,
        )
        .await?;
        self.dire(&[
            ("state", json!("unpacking")),
            ("step", json!(format!("Décompression ({label})…"))),
        ]);
        let a_cote = serveur.parent().map(Path::to_path_buf).unwrap_or_default();
        let passage = avec_suffixe(
            &self.racine.join(self.dossier_en_usage(&serveur.to_string_lossy())),
            ".libraries",
        );
        self.poser_a_cote(bibliotheques, &passage, &a_cote, annulation).await?;
        self.dire(&[
            ("state", json!("trying")),
            ("step", json!(format!("Essai de llama.cpp {tag} ({label})…"))),
        ]);
        let Some((Some(0), sortie)) = self.essayer_le_serveur(serveur).await else {
            return Err(Probleme::new(Code::LlamaNeDemarrePas));
        };
        if !voit(&sortie, "CUDA") {
            return Err(Probleme::new(Code::LlamaNeVoitPasLaCarte).avec("genre", "CUDA"));
        }
        let fait = Installe {
            chemin: PathBuf::from(en_usage),
            tag: tag.into(),
            id: format!("cuda-{version}"),
            label,
            appareils: appareils(&sortie),
        };
        self.dire(&[
            ("state", json!("done")),
            ("step", json!("")),
            ("result", fait.en_json()),
        ]);
        Ok(())
    }

    pub fn annuler(&self) {
        if let Some(annulation) = self.annulation.lock().unwrap_or_else(PoisonError::into_inner).as_ref() {
            annulation.annuler();
        }
    }

    /// La dernière version stable (`installer_version`).
    pub async fn installer(&self, en_usage: &str) -> Result<Installe, Probleme> {
        self.installer_version(en_usage, None).await
    }

    /// Télécharge, décompresse et essaie les builds dans l'ordre jusqu'à un qui marche ; `en_usage` : le
    /// llama-server du chat, jamais effacé (c'est celui où revenir) ; `voulue` : la version de nuit que l'utilisateur a
    /// choisie, sinon la dernière stable.
    pub async fn installer_version(&self, en_usage: &str, voulue: Option<&str>) -> Result<Installe, Probleme> {
        let etat = self
            .travail()
            .get("state")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if matches!(etat.as_str(), "checking" | "downloading" | "unpacking" | "trying") {
            return Err(Probleme::new(Code::LlamaInstallationEnCours));
        }
        let annulation = Annulation::new();
        *self.annulation.lock().unwrap_or_else(PoisonError::into_inner) = Some(annulation.clone());
        {
            let mut travail = self.travail();
            travail.clear();
            travail.insert("state".into(), json!("checking"));
            travail.insert("step".into(), json!("Recherche de la dernière version de llama.cpp…"));
            travail.insert("tried".into(), json!([]));
            // « Relancez-la » reprend cette version-là.
            if let Some(tag) = voulue {
                travail.insert("tag".into(), json!(tag));
            }
        }
        let resultat = self.installer_tout(en_usage, voulue, &annulation).await;
        *self.annulation.lock().unwrap_or_else(PoisonError::into_inner) = None;
        if let Err(probleme) = &resultat {
            let erreur = if annulation.est_annulee() {
                Probleme::new(Code::LlamaAnnulee).texte()
            } else {
                probleme.texte()
            };
            self.dire(&[("state", json!("error")), ("step", json!("")), ("error", json!(erreur))]);
        }
        resultat
    }

    async fn installer_tout(
        &self,
        en_usage: &str,
        voulue: Option<&str>,
        annulation: &Annulation,
    ) -> Result<Installe, Probleme> {
        let (tag, offerts) = if let Some(tag) = voulue {
            if numero(tag).is_none() {
                return Err(Probleme::new(Code::LlamaNuitIllisible));
            }
            let (fichiers, appareil) = tokio::join!(publication(&self.github, tag), self.outils.appareil());
            (tag.to_string(), candidats(&appareil, &fichiers?))
        } else {
            self.verifier(true).await?;
            let garde = self.verifie.lock().await;
            let verifie = garde.as_ref().ok_or_else(|| Probleme::interne("vérification perdue"))?;
            (verifie.tag.clone(), verifie.offerts.clone())
        };
        if offerts.is_empty() {
            return Err(Probleme::new(Code::LlamaAucunePublication)
                .avec("systeme", axolithe_machine::detection::systeme())
                .avec("arch", axolithe_machine::detection::processeur()));
        }
        let mut essais: Vec<(String, String)> = Vec::new();
        for candidat in &offerts {
            let nom = format!("{tag}-{}", candidat.id);
            let ici_en_usage = self.dossier_en_usage(en_usage) == nom.to_lowercase();
            match self.installer_un(&tag, candidat, annulation, ici_en_usage).await {
                Ok(installe) => {
                    self.elaguer(&nom, en_usage);
                    self.dire(&[
                        ("state", json!("done")),
                        ("step", json!("")),
                        ("result", installe.en_json()),
                    ]);
                    return Ok(installe);
                }
                Err(erreur) => {
                    if annulation.est_annulee() {
                        return Err(Probleme::new(Code::LlamaAnnulee));
                    }
                    let dossier = self.racine.join(&nom);
                    // Ce qu'une décompression coupée a laissé n'est pas un build : la prochaine fois décompresse de nouveau.
                    for reste in [".unpack", ".libraries"] {
                        let _ = std::fs::remove_dir_all(avec_suffixe(&dossier, reste));
                    }
                    // Seul un build qui ne marche pas ici laisse la place au suivant ; le reste arrête l'installation,
                    // ce qui est arrivé gardé pour reprendre.
                    let Inapte(probleme) = match erreur {
                        Ok(arret) => return Err(arret),
                        Err(inapte) => inapte,
                    };
                    essais.push((candidat.label.clone(), probleme.texte()));
                    self.dire(&[(
                        "tried",
                        json!(
                            essais
                                .iter()
                                .map(|(label, raison)| json!({ "label": label, "reason": raison }))
                                .collect::<Vec<_>>()
                        ),
                    )]);
                    // Un build qui a échoué ne prend pas de place, sauf s'il sert encore au moteur.
                    if !ici_en_usage && !self.tournent().contains(&nom.to_lowercase()) {
                        effacer_un_build(&dossier);
                    }
                }
            }
        }
        Err(Probleme::new(Code::LlamaAucuneNeFonctionne).avec(
            "essais",
            essais
                .iter()
                .map(|(label, raison)| format!("{label} ({raison})"))
                .collect::<Vec<_>>()
                .join(" ; "),
        ))
    }

    /// Un build : `Err(Ok(probleme))` arrête l'installation (une coupure, GitHub en erreur, un fichier altéré, un
    /// disque qui refuse) ; `Err(Err(Inapte))` laisse la place au suivant.
    async fn installer_un(
        &self,
        tag: &str,
        candidat: &Candidat,
        annulation: &Annulation,
        en_usage: bool,
    ) -> Result<Installe, Result<Probleme, Inapte>> {
        let arretee = |probleme: Probleme| {
            let raison = probleme.texte();
            let raison = if raison.ends_with(['.', '!', '?', '…']) {
                raison
            } else {
                format!("{raison}.")
            };
            Ok(Probleme::new(Code::LlamaArretee)
                .avec("raison", raison)
                .avec("tag", tag)
                .avec("label", &candidat.label)
                .cause(probleme))
        };
        let dossier = self.racine.join(format!("{tag}-{}", candidat.id));
        let mut serveur = serveur_dans(&dossier, PROGRAMME, 3);
        // Déjà là, d'une installation d'avant (ou coupée après la décompression) : essayé de nouveau.
        if serveur.is_none() {
            if en_usage {
                return Err(Err(Inapte(Probleme::new(Code::LlamaEnUtilisation))));
            }
            let telechargements = self.racine.join("downloads");
            self.telecharger(
                &candidat.fichiers,
                &candidat.label,
                format!("Téléchargement de llama.cpp {tag} ({})…", candidat.label),
                annulation,
            )
            .await
            .map_err(arretee)?;
            self.dire(&[
                ("state", json!("unpacking")),
                ("step", json!(format!("Décompression ({})…", candidat.label))),
            ]);
            let decompresse = avec_suffixe(&dossier, ".unpack");
            let bibliotheques = avec_suffixe(&dossier, ".libraries");
            let _ = std::fs::remove_dir_all(&decompresse);
            std::fs::create_dir_all(&decompresse).map_err(|e| arretee(Probleme::interne(e)))?;
            let (build, autres) = candidat
                .fichiers
                .split_first()
                .ok_or_else(|| arretee(Probleme::interne("build sans fichier")))?;
            self.outils
                .decompresser(&telechargements.join(&build.nom), &decompresse)
                .await
                .map_err(arretee)?;
            let dedans = serveur_dans(&decompresse, PROGRAMME, 3).ok_or_else(|| {
                Err(Inapte(
                    Probleme::new(Code::LlamaArchiveSansProgramme)
                        .avec("archive", &build.nom)
                        .avec("programme", PROGRAMME),
                ))
            })?;
            let a_cote = dedans.parent().map(Path::to_path_buf).unwrap_or_default();
            self.poser_a_cote(autres, &bibliotheques, &a_cote, annulation)
                .await
                .map_err(arretee)?;
            let _ = std::fs::remove_dir_all(&dossier);
            self.deplacer(&decompresse, &dossier, annulation)
                .await
                .map_err(arretee)?;
            serveur = serveur_dans(&dossier, PROGRAMME, 3);
            // Une archive encore tenue (un antivirus qui la lit) n'arrête rien : le build est en place.
            for fichier in &candidat.fichiers {
                let _ = std::fs::remove_file(telechargements.join(&fichier.nom));
            }
        } else if let Some(deja) = serveur.as_deref()
            && candidat.fichiers.len() > 1
            && !bibliotheques_presentes(deja)
        {
            // Un build déjà là sans les bibliothèques que sa version publie (posé à la main, ou coupé avant elles) :
            // elles sont téléchargées et posées à côté de lui, jamais le build pris pour complet.
            let autres = &candidat.fichiers[1..];
            self.telecharger(
                autres,
                &candidat.label,
                format!(
                    "Téléchargement des bibliothèques de llama.cpp {tag} ({})…",
                    candidat.label
                ),
                annulation,
            )
            .await
            .map_err(arretee)?;
            let a_cote = deja.parent().map(Path::to_path_buf).unwrap_or_default();
            self.poser_a_cote(autres, &avec_suffixe(&dossier, ".libraries"), &a_cote, annulation)
                .await
                .map_err(arretee)?;
        }
        let serveur = serveur.ok_or_else(|| {
            Err(Inapte(
                Probleme::new(Code::LlamaArchiveSansProgramme)
                    .avec(
                        "archive",
                        candidat.fichiers.first().map(|f| f.nom.clone()).unwrap_or_default(),
                    )
                    .avec("programme", PROGRAMME),
            ))
        })?;
        self.dire(&[
            ("state", json!("trying")),
            ("step", json!(format!("Essai de llama.cpp {tag} ({})…", candidat.label))),
        ]);
        let mut essai = self.essayer_le_serveur(&serveur).await;
        // Une bibliothèque lui manque, et Visual C++ avec : un Windows neuf, où aucun des autres ne démarrerait non plus.
        // Il est posé, puis le même build essayé ; sans lui, l'installation s'arrête là.
        if matches!(essai, Some((Some(SANS_BIBLIOTHEQUE), _))) && self.visual_cpp().manque() {
            self.assurer_visual_cpp(annulation).await.map_err(Ok)?;
            essai = self.essayer_le_serveur(&serveur).await;
        }
        let sortie = match essai {
            Some((Some(0), sortie)) => sortie,
            Some(_) | None => return Err(Err(Inapte(Probleme::new(Code::LlamaNeDemarrePas)))),
        };
        if let Some(attendu) = candidat.attendu
            && !voit(&sortie, attendu)
        {
            return Err(Err(Inapte(
                Probleme::new(Code::LlamaNeVoitPasLaCarte).avec("genre", attendu),
            )));
        }
        Ok(Installe {
            chemin: serveur,
            tag: tag.into(),
            id: candidat.id.clone(),
            label: candidat.label.clone(),
            appareils: appareils(&sortie),
        })
    }

    /// Ce que `llama-server --list-devices` répond, son dossier en tête des chemins des bibliothèques.
    async fn essayer_le_serveur(&self, serveur: &Path) -> Option<(Option<i32>, String)> {
        let dossier_serveur = serveur.parent().map(Path::to_path_buf).unwrap_or_default();
        let mut variables = Vec::new();
        let (nom_chemin, chemin) = std::env::vars_os()
            .find(|(nom, _)| nom.to_string_lossy().eq_ignore_ascii_case("path"))
            .map(|(n, v)| (n.to_string_lossy().into_owned(), v))
            .unwrap_or_else(|| ("PATH".into(), Default::default()));
        let avec_dossier = |existant: Option<std::ffi::OsString>| {
            let mut chemins = vec![dossier_serveur.clone()];
            chemins.extend(existant.iter().flat_map(std::env::split_paths));
            std::env::join_paths(chemins)
                .map(|c| c.to_string_lossy().into_owned())
                .unwrap_or_default()
        };
        variables.push((nom_chemin, avec_dossier(Some(chemin))));
        if cfg!(target_os = "linux") {
            variables.push((
                "LD_LIBRARY_PATH".into(),
                avec_dossier(std::env::var_os("LD_LIBRARY_PATH")),
            ));
        }
        self.outils.essayer(serveur, variables).await
    }

    /// L'archive et ce qui s'en décompresse tiennent-ils ensemble sur le disque ? Mesuré pour CUDA : 578 Mo, puis 805 de plus.
    fn verifier_la_place(&self, telechargements: &Path, fichiers: &[Fichier], total: u64) -> Result<(), Probleme> {
        const MARGE: u64 = 64 << 20;
        let deja: u64 = fichiers
            .iter()
            .map(|fichier| telechargements.join(&fichier.nom))
            .flat_map(|entier| [axolithe_net::chemin_partiel(&entier), entier])
            .filter_map(|chemin| std::fs::metadata(chemin).ok())
            .map(|infos| infos.len())
            .sum();
        let voulu = (total.saturating_mul(5) / 2 + MARGE).saturating_sub(deja);
        match self.outils.libre(telechargements) {
            Some(libre) if libre < voulu => Err(Probleme::new(Code::TelechargementPlace)
                .avec("dossier", self.racine.display())
                .avec(
                    "demande",
                    format!("{} pour installer llama.cpp", octets_lisibles(voulu)),
                )
                .avec("libre", octets_lisibles(libre))),
            Some(_) | None => Ok(()),
        }
    }

    /// Télécharge `fichiers` dans `downloads` (l'empreinte vérifiée, une coupure reprise une fois d'où elle s'est
    /// arrêtée), en disant ce qui arrive.
    async fn telecharger(
        &self,
        fichiers: &[Fichier],
        label: &str,
        etape: String,
        annulation: &Annulation,
    ) -> Result<(), Probleme> {
        let telechargements = self.racine.join("downloads");
        std::fs::create_dir_all(&telechargements).map_err(|erreur| axolithe_net::disque(erreur, "llama.cpp"))?;
        let total: u64 = fichiers.iter().map(|f| f.taille).sum();
        self.verifier_la_place(&telechargements, fichiers, total)?;
        self.dire(&[
            ("state", json!("downloading")),
            ("label", json!(label)),
            ("received", json!(0)),
            ("total", json!(total)),
            ("step", json!(etape)),
        ]);
        let mut avant = 0u64;
        for fichier in fichiers {
            let demande = axolithe_net::Demande {
                adresse: fichier.adresse.clone(),
                vers: telechargements.join(&fichier.nom),
                taille: (fichier.taille > 0).then_some(fichier.taille),
                sha256: (!fichier.sha256.is_empty()).then(|| fichier.sha256.clone()),
                ..axolithe_net::Demande::default()
            };
            let base = avant;
            let progression = |avancee: axolithe_net::Avancee| self.dire(&[("received", json!(base + avancee.recus))]);
            let mut fait = axolithe_net::telecharger(&demande, progression, annulation).await;
            // Une coupure en route : redemandé une fois, d'où il s'est arrêté.
            if fait.as_ref().is_err_and(|p| p.code == Code::TelechargementCoupe) && !annulation.est_annulee() {
                let progression =
                    |avancee: axolithe_net::Avancee| self.dire(&[("received", json!(base + avancee.recus))]);
                fait = axolithe_net::telecharger(&demande, progression, annulation).await;
            }
            avant += fait?.octets;
        }
        Ok(())
    }

    /// Les bibliothèques (CUDA) téléchargées vont à côté du programme, où il les cherche, quels que soient les
    /// dossiers de leur archive ; `passage` : où elles sont décompressées d'abord.
    async fn poser_a_cote(
        &self,
        bibliotheques: &[Fichier],
        passage: &Path,
        a_cote: &Path,
        annulation: &Annulation,
    ) -> Result<(), Probleme> {
        let telechargements = self.racine.join("downloads");
        for bibliotheque in bibliotheques {
            let _ = std::fs::remove_dir_all(passage);
            std::fs::create_dir_all(passage).map_err(Probleme::interne)?;
            self.outils
                .decompresser(&telechargements.join(&bibliotheque.nom), passage)
                .await?;
            for fichier in fichiers_dans(passage) {
                let nom = fichier.file_name().map(|n| n.to_os_string()).unwrap_or_default();
                self.deplacer(&fichier, &a_cote.join(nom), annulation).await?;
            }
            let _ = std::fs::remove_dir_all(passage);
            let _ = std::fs::remove_file(telechargements.join(&bibliotheque.nom));
        }
        Ok(())
    }

    /// Met à sa place ce qui vient d'être décompressé ; attendu si Windows le tient (un antivirus le lit), et dit.
    async fn deplacer(&self, de: &Path, vers: &Path, annulation: &Annulation) -> Result<(), Probleme> {
        let avant = self.travail().get("step").cloned();
        let mut attendu = false;
        for essai in 0..=axolithe_core::fichiers::ESSAIS_LONGS {
            match std::fs::rename(de, vers) {
                Ok(()) => break,
                Err(erreur)
                    if essai < axolithe_core::fichiers::ESSAIS_LONGS
                        && axolithe_core::fichiers::refus_passager(&erreur)
                        && !annulation.est_annulee() =>
                {
                    if !attendu {
                        attendu = true;
                        self.dire(&[(
                            "step",
                            json!("Installation de llama.cpp : en attente que Windows libère ses fichiers…"),
                        )]);
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
                Err(erreur) => return Err(Probleme::interne(erreur)),
            }
        }
        if attendu && let Some(avant) = avant {
            self.dire(&[("step", avant)]);
        }
        Ok(())
    }

    /// Les moteurs dont un modèle a besoin : une mise à jour ne les efface pas.
    pub fn garder(&self, moteurs: Vec<String>) {
        *self.utiles.lock().unwrap_or_else(PoisonError::into_inner) = moteurs;
    }

    /// La dictée et la voix prennent aussi ces builds : celui qui les fait tourner ne s'efface pas sous elles.
    pub fn demander_qui_tourne(&self, qui: QuiTourne) {
        let _ = self.qui_tourne.set(qui);
    }

    /// Un autre Visual C++ que celui de cet ordinateur : celui de l'installateur, qui a sa propre ligne, ou d'un essai.
    pub fn poser_visual_cpp(&self, visual_cpp: VisualCpp) {
        let _ = self.visual_cpp.set(visual_cpp);
    }

    fn visual_cpp(&self) -> &VisualCpp {
        self.visual_cpp.get_or_init(VisualCpp::du_systeme)
    }

    /// Visual C++ posé, en disant où il en est.
    async fn assurer_visual_cpp(&self, annulation: &Annulation) -> Result<(), Probleme> {
        let dire = |pas: Pas| {
            let mut champs = vec![("step", json!(pas.texte()))];
            match pas {
                Pas::Telechargement { recus, total } => champs.extend([
                    ("state", json!("downloading")),
                    ("received", json!(recus)),
                    ("total", json!(total)),
                ]),
                Pas::Accord => champs.push(("state", json!("trying"))),
            }
            self.dire(&champs);
        };
        self.visual_cpp().assurer(annulation, &dire).await
    }

    fn tournent(&self) -> Vec<String> {
        self.qui_tourne
            .get()
            .map(|qui| qui().iter().map(|moteur| self.dossier_en_usage(moteur)).collect())
            .unwrap_or_default()
    }

    /// Les builds d'avant s'en vont, sauf le plus récent, celui que le moteur fait tourner (c'est celui où revenir),
    /// ceux dont un modèle a besoin (`garder`) et ceux de la dictée et de la voix en marche. Un dossier qui ne s'efface pas (un programme encore ouvert) reste pour la
    /// prochaine fois. Les
    /// téléchargements partent aussi.
    fn elaguer(&self, actuel: &str, en_usage: &str) {
        let utiles = self.utiles.lock().unwrap_or_else(PoisonError::into_inner).clone();
        let Ok(entrees) = std::fs::read_dir(&self.racine) else {
            return;
        };
        let utilise = self.dossier_en_usage(en_usage);
        let mut gardes: Vec<String> = vec![actuel.to_lowercase()];
        for garde in std::iter::once(utilise)
            .chain(utiles.iter().map(|moteur| self.dossier_en_usage(moteur)))
            .chain(self.tournent())
        {
            if !garde.is_empty() && !gardes.contains(&garde) {
                gardes.push(garde);
            }
        }
        let mut builds: Vec<(String, std::time::SystemTime)> = Vec::new();
        for entree in entrees.flatten() {
            let nom = entree.file_name().to_string_lossy().into_owned();
            let build = nom.len() > 2
                && nom.starts_with('b')
                && nom[1..]
                    .split_once('-')
                    .is_some_and(|(chiffres, _)| !chiffres.is_empty() && chiffres.bytes().all(|o| o.is_ascii_digit()));
            if !entree.file_type().is_ok_and(|t| t.is_dir()) || !build || gardes.contains(&nom.to_lowercase()) {
                continue;
            }
            let bas = nom.to_lowercase();
            if bas.ends_with(".unpack") || bas.ends_with(".libraries") || bas.ends_with(PARTI) {
                let _ = std::fs::remove_dir_all(entree.path());
            } else {
                let date = entree
                    .metadata()
                    .and_then(|m| m.modified())
                    .unwrap_or(std::time::UNIX_EPOCH);
                builds.push((nom, date));
            }
        }
        builds.sort_by_key(|(_, date)| std::cmp::Reverse(*date));
        for (nom, _) in builds.iter().skip(GARDES.saturating_sub(gardes.len())) {
            effacer_un_build(&self.racine.join(nom));
        }
        for entree in std::fs::read_dir(self.racine.join("downloads"))
            .into_iter()
            .flatten()
            .flatten()
        {
            let chemin = entree.path();
            let _ = if chemin.is_dir() {
                std::fs::remove_dir_all(&chemin)
            } else {
                std::fs::remove_file(&chemin)
            };
        }
    }
}

/// Un build qui s'efface change d'abord de nom.
const PARTI: &str = ".parti";

/// Efface un build en entier ou pas du tout : son dossier change de nom d'abord, ce que Windows refuse tant qu'un
/// programme y tourne. Effacé fichier par fichier, il restait à moitié, et le moteur qui y tournait ne repartait plus.
pub fn effacer_un_build(dossier: &Path) -> bool {
    let parti = avec_suffixe(dossier, PARTI);
    let _ = std::fs::remove_dir_all(&parti);
    if std::fs::rename(dossier, &parti).is_err() {
        return false;
    }
    let _ = std::fs::remove_dir_all(&parti);
    true
}

fn avec_suffixe(chemin: &Path, suffixe: &str) -> PathBuf {
    let mut nom = chemin.as_os_str().to_owned();
    nom.push(suffixe);
    PathBuf::from(nom)
}

fn fichiers_dans(dossier: &Path) -> Vec<PathBuf> {
    let mut trouves = Vec::new();
    for entree in std::fs::read_dir(dossier).into_iter().flatten().flatten() {
        let chemin = entree.path();
        if entree.file_type().is_ok_and(|t| t.is_dir()) {
            trouves.extend(fichiers_dans(&chemin));
        } else if entree.file_type().is_ok_and(|t| t.is_file()) {
            trouves.push(chemin);
        }
    }
    trouves
}

/// `--list-devices` montre-t-il le genre de carte attendu (une ligne `CUDA0: …`, `Vulkan0: …`, `Metal: …`) ?
pub fn voit(sortie: &str, attendu: &str) -> bool {
    let noms: &[&str] = match attendu {
        "Metal" => &["metal", "mtl"],
        "CUDA" => &["cuda"],
        _ => &["vulkan"],
    };
    sortie.lines().any(|ligne| {
        let bas = ligne.trim_start().to_ascii_lowercase();
        noms.iter().any(|nom| {
            bas.strip_prefix(nom).is_some_and(|reste| {
                let reste = reste.trim_start_matches(|c: char| c.is_ascii_digit());
                reste.trim_start().starts_with(':')
            })
        })
    })
}

/// Ce que llama.cpp liste : les lignes en retrait sous « Available devices: » (sa sortie mêle ce qu'il écrit dans
/// son journal, avant la liste ou entre ses lignes).
pub fn appareils(sortie: &str) -> Vec<String> {
    let lignes: Vec<&str> = sortie.lines().collect();
    let Some(debut) = lignes.iter().position(|ligne| {
        ligne
            .trim_start()
            .to_ascii_lowercase()
            .strip_prefix("available devices")
            .is_some_and(|r| r.trim_start().starts_with(':'))
    }) else {
        return Vec::new();
    };
    lignes[debut + 1..]
        .iter()
        .filter(|ligne| {
            let retrait = ligne.len() - ligne.trim_start().len();
            let reste = ligne.trim_start();
            let nom = reste
                .bytes()
                .take_while(|o| o.is_ascii_alphanumeric() || *o == b'_')
                .count();
            retrait > 0
                && nom > 0
                && reste[nom..]
                    .trim_start()
                    .strip_prefix(':')
                    .is_some_and(|apres| !apres.trim().is_empty())
        })
        .map(|ligne| ligne.trim().to_string())
        .collect()
}

#[cfg(test)]
mod essais;
