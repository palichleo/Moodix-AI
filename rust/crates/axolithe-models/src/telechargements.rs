//! Les téléchargements des modèles (lib/model-downloads.mjs) : les fichiers qu'un workflow livré nomme et que cet
//! ordinateur n'a pas, pris aux sources de `runner/downloads.json` (par le nom de fichier que le workflow donne).
//! Chaque fichier va dans le dossier de sa sorte, sous le nom de sa source, puis il est enregistré pour le workflow.
//!
//! - La place est vérifiée avant, sur chaque disque, avec 2 Gio laissés libres.
//! - Un téléchargement reprend où il s'était arrêté (`.partie`, axolithe-net) ; coupé en route, il reprend de lui-même
//!   après une pause, tant que les essais apportent quelque chose (environ quatre minutes sans rien, puis il le
//!   dit). Une source trop sollicitée ou en panne un moment (429, 503…) s'attend de même. Pas de pause quand la source
//!   n'a jamais répondu : pas de réseau se dit tout de suite.
//! - Un fichier partiel de l'ancienne version (`.part`) est repris s'il est sûr (son empreinte SHA-256 est connue :
//!   elle le vérifie entier à la fin) ; sinon il est laissé tel quel, et dit (`kept` de l'état, le journal).
//! - Un dossier (un modèle diffusers, un tokenizer) se remplit sous `<nom>.download` et ne prend son nom qu'entier.
//! - Une licence à conditions se confirme avant (`accepted`), avec son nom ; le texte d'origine est celui de
//!   `downloads.json`, que la page montre (`licence_de`).
//! - Un fichier que deux composants nomment n'est pris qu'une fois ; arrêter garde ce qui est arrivé ; rien n'est
//!   jamais écrit sur un fichier de l'utilisateur.
//! - Le jeton Hugging Face est dans le coffre du système (`axolithe_core::coffre`), jamais dans un fichier lisible.
//!
//! Le moteur d'une installation neuve est préparé avec le premier modèle téléchargé (`PreparationDuMoteur`, `engine`),
//! compté dans la barre et dans la place du disque. Pas encore ici : la conversion d'un fichier que le moteur ne lit pas
//! tel quel (`convert`, refusée en le disant, comme l'ancien serveur sans moteur).

use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axolithe_core::coffre::{Coffre, NomDeCle};
use axolithe_core::disque::Place;
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_net::{Avancee, Demande};
use serde::Serialize;
use serde_json::{Value, json};

use crate::dossiers::meme_chemin;
use crate::sources::{Catalogue, Licence, Source, licence_de};
use crate::workflows::Workflow;

/// La source des modèles.
pub const HUGGING_FACE: &str = "https://huggingface.co";
/// La place laissée libre sur le disque après un téléchargement.
const MARGE: u64 = 2 * 1024 * 1024 * 1024;
/// Les pauses avant chaque nouvel essai d'un téléchargement coupé, tant que les essais à la suite n'apportent rien.
const PAUSES: [u64; 5] = [5, 15, 30, 60, 120];
/// Les essais du renommage d'un dossier qu'un antivirus lit encore (une minute).
const RENOMMAGE: u32 = 600;

/// Le registre des fichiers des workflows (lib/generation-assets.mjs) : ce que les téléchargements lui demandent.
pub trait RegistreFichiers: Send + Sync {
    /// Le fichier d'un composant de `workflow` ne se trouve nulle part (et non : trouvé mais qui ne convient pas).
    fn absent(&self, workflow: &Workflow, role: &str, asset: &str, fichier: &str) -> bool;
    /// Le fichier arrivé, enregistré pour le workflow sous l'identifiant de son composant.
    fn enregistrer(&self, id: &str, chemin: &Path, role: &str, famille: &str) -> Result<(), Probleme>;
}

/// Où va un composant d'une famille (`folderOf`).
pub type DossierDe = dyn Fn(&str, &str) -> Option<PathBuf> + Send + Sync;
/// Le dossier choisi qui manque là où un fichier serait écrit (`DossiersModeles::absent_pour`).
pub type AbsentPour = dyn Fn(&Path) -> Option<PathBuf> + Send + Sync;
/// La place d'un disque (axolithe_core::disque::place ; les essais donnent la leur).
pub type PlaceDe = dyn Fn(&Path) -> io::Result<Place> + Send + Sync;

/// Un futur gardé dans une boîte, pour un trait tenu derrière `dyn`.
pub type Futur<T> = std::pin::Pin<Box<dyn std::future::Future<Output = T> + Send>>;

/// Le moteur des créations d'une installation neuve, préparé par le « Télécharger » du premier modèle (`engine`) :
/// à la suite de ses fichiers, compté dans la barre et dans la place du disque.
pub trait PreparationDuMoteur: Send + Sync {
    /// Ce qu'il télécharge, à peu près (sa part de la barre).
    fn octets(&self) -> u64;
    /// Ce qu'il prend sur le disque une fois préparé, et où.
    fn place(&self) -> (PathBuf, u64);
    /// Il est à préparer : aucun Python de l'utilisateur, aucune préparation en cours ni menée à son terme ici.
    fn a_preparer(&self) -> bool;
    /// Préparé puis démarré ; l'annulation l'arrête (ce qu'uv a pris en entier reste dans son cache).
    fn preparer(&self, annulation: Annulation) -> Futur<Result<(), Probleme>>;
    /// Ce qu'il fait, à la place du nom d'un fichier.
    fn ce_qu_il_fait(&self) -> String;
}

/// Où en est le moteur que prépare un téléchargement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EtapeMoteur {
    Waiting,
    Preparing,
    Ready,
}

/// Un fichier d'un workflow qui n'est pas là.
#[derive(Debug, Clone)]
pub struct Manquant {
    pub role: String,
    pub file: String,
    pub asset: String,
    pub source: Option<Source>,
    pub license: Option<Licence>,
}

/// Un fichier à prendre.
#[derive(Debug, Clone)]
struct AFaire {
    adresse: String,
    chemin: PathBuf,
    taille: u64,
    sha256: Option<String>,
    protege: bool,
    /// Le dépôt, la révision et le chemin dans le dépôt (l'empreinte d'un fichier protégé).
    depot: Option<(String, String, String)>,
}

/// Ce qu'un fichier manquant demande : où il va, et ses fichiers à prendre (un, ou ceux d'un dossier).
#[derive(Debug, Clone)]
struct Etape {
    manquant: Manquant,
    cible: PathBuf,
    attente: Option<PathBuf>,
    conversion: Option<PathBuf>,
    fichiers: Vec<AFaire>,
}

/// L'état d'un téléchargement, tel que la page le lit (`status()`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EtatTache {
    Idle,
    Running,
    Done,
    Error,
    Cancelled,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Etat {
    pub state: EtatTache,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub received: u64,
    pub total: u64,
    pub current: String,
    pub error: String,
    /// Le moteur d'une installation neuve qu'il prépare à la suite de ses fichiers.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine: Option<EtapeMoteur>,
    /// Des fichiers partiels d'avant laissés tels quels (sans empreinte pour les vérifier).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub kept: Vec<String>,
}

impl Etat {
    /// Au repos : aucun téléchargement encore.
    pub fn repos() -> Self {
        Etat {
            state: EtatTache::Idle,
            workflow_id: None,
            name: None,
            received: 0,
            total: 0,
            current: String::new(),
            error: String::new(),
            engine: None,
            kept: Vec::new(),
        }
    }
}

struct Tache {
    etat: Etat,
    /// Un départ en préparation : rien ne tourne encore, et aucun autre ne peut commencer.
    commence: bool,
    annulation: Option<Annulation>,
    fin: Option<tokio::task::JoinHandle<()>>,
}

/// Les téléchargements des modèles : un à la fois.
pub struct Telechargements {
    catalogue: Catalogue,
    registre: Arc<dyn RegistreFichiers>,
    dossier_de: Arc<DossierDe>,
    coffre: Arc<dyn Coffre>,
    place: Arc<PlaceDe>,
    absent: Arc<AbsentPour>,
    /// L'adresse de Hugging Face (les essais donnent un serveur local).
    pub hub: String,
    pub pauses: Vec<Duration>,
    tache: Arc<Mutex<Tache>>,
    /// Dit une fois chaque fichier d'un téléchargement arrivé et enregistré (`onDone`) : un modèle dont les fichiers
    /// viennent d'arriver est à servir, son moteur démarre pour lui.
    fin: Option<Arc<dyn Fn() + Send + Sync>>,
    /// Le moteur d'une installation neuve, préparé avec le premier modèle (rien : jamais à préparer ici).
    moteur: Option<Arc<dyn PreparationDuMoteur>>,
}

/// `formatBytes` : « 43,7 Go », « 64 Mo », comme `toLocaleString('fr-FR')`.
pub fn octets_lisibles(octets: u64) -> String {
    const GIO: f64 = 1024.0 * 1024.0 * 1024.0;
    const MIO: f64 = 1024.0 * 1024.0;
    let valeur = octets as f64;
    if valeur >= GIO {
        let dixiemes = (valeur / GIO * 10.0).round() as u64;
        let entier = groupe(dixiemes / 10);
        match dixiemes % 10 {
            0 => format!("{entier} Go"),
            reste => format!("{entier},{reste} Go"),
        }
    } else {
        format!("{} Mo", groupe(((valeur / MIO).round() as u64).max(1)))
    }
}

/// Les milliers séparés comme en français (espace fine insécable).
fn groupe(nombre: u64) -> String {
    let chiffres = nombre.to_string();
    let mut texte = String::new();
    for (rang, chiffre) in chiffres.chars().enumerate() {
        if rang > 0 && (chiffres.len() - rang).is_multiple_of(3) {
            texte.push('\u{202f}');
        }
        texte.push(chiffre);
    }
    texte
}

/// `encodeURIComponent`, segment par segment.
fn encoder(segment: &str) -> String {
    let mut texte = String::new();
    for octet in segment.bytes() {
        if octet.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&octet) {
            texte.push(octet as char);
        } else {
            texte.push_str(&format!("%{octet:02X}"));
        }
    }
    texte
}

fn nom_de(chemin: &Path) -> String {
    chemin
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn taille(chemin: &Path) -> u64 {
    std::fs::metadata(chemin).map_or(0, |infos| infos.len())
}

fn avec_suffixe(chemin: &Path, suffixe: &str) -> PathBuf {
    let mut nom = chemin.as_os_str().to_owned();
    nom.push(suffixe);
    PathBuf::from(nom)
}

/// Le fichier partiel de l'ancienne version.
fn ancien_partiel(chemin: &Path) -> PathBuf {
    avec_suffixe(chemin, ".part")
}

/// Un fichier déjà entier (et vérifié) : il a son nom et sa taille, sans partiel à côté.
fn fini(fichier: &AFaire) -> bool {
    !axolithe_net::chemin_partiel(&fichier.chemin).exists()
        && std::fs::metadata(&fichier.chemin).is_ok_and(|infos| infos.is_file() && infos.len() == fichier.taille)
}

/// Un partiel d'avant qu'on peut reprendre : son empreinte attendue est connue.
fn ancien_sur(fichier: &AFaire) -> bool {
    fichier.sha256.is_some()
        && ancien_partiel(&fichier.chemin).is_file()
        && !axolithe_net::chemin_partiel(&fichier.chemin).exists()
}

/// Ce qui est déjà là d'un fichier : entier, ou ce que tient son partiel (celui d'avant, s'il sera repris).
fn deja_la(fichier: &AFaire) -> u64 {
    if fini(fichier) {
        return fichier.taille;
    }
    let partie = taille(&axolithe_net::chemin_partiel(&fichier.chemin));
    let partie = if partie == 0 && ancien_sur(fichier) {
        taille(&ancien_partiel(&fichier.chemin))
    } else {
        partie
    };
    partie.min(fichier.taille)
}

/// Le disque d'un dossier : `st_dev` sous Linux et Mac ; sous Windows, son lecteur (ou son partage).
#[cfg(unix)]
fn appareil(chemin: &Path) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata(chemin).ok().map(|infos| infos.dev().to_string())
}

#[cfg(not(unix))]
fn appareil(chemin: &Path) -> Option<String> {
    let complet = std::fs::canonicalize(chemin).ok()?;
    match complet.components().next()? {
        std::path::Component::Prefix(prefixe) => Some(prefixe.as_os_str().to_string_lossy().to_uppercase()),
        std::path::Component::RootDir
        | std::path::Component::CurDir
        | std::path::Component::ParentDir
        | std::path::Component::Normal(_) => None,
    }
}

impl Telechargements {
    pub fn new(
        catalogue: Catalogue,
        registre: Arc<dyn RegistreFichiers>,
        dossier_de: Arc<DossierDe>,
        coffre: Arc<dyn Coffre>,
    ) -> Self {
        Telechargements {
            catalogue,
            registre,
            dossier_de,
            coffre,
            place: Arc::new(axolithe_core::disque::place),
            absent: Arc::new(|_| None),
            hub: HUGGING_FACE.into(),
            pauses: PAUSES.iter().map(|secondes| Duration::from_secs(*secondes)).collect(),
            tache: Arc::new(Mutex::new(Tache {
                etat: Etat::repos(),
                commence: false,
                annulation: None,
                fin: None,
            })),
            fin: None,
            moteur: None,
        }
    }

    /// Ce qui est fait une fois les fichiers d'un téléchargement arrivés (`onDone`).
    pub fn avec_fin(mut self, fin: Arc<dyn Fn() + Send + Sync>) -> Self {
        self.fin = Some(fin);
        self
    }

    /// Les dossiers qu'un téléchargement d'avant a mis un niveau trop bas (`repairNested`), remis où leur composant
    /// les lit : le tokenizer de MOSS Image arrivait dans `qwen35_tokenizer/tokenizer/`, le registre le refusait et
    /// rien ne le proposait de nouveau. `proprietaires` : pour quoi les workflows livrés prennent chaque fichier (son
    /// nom en minuscules, « famille|rôle »). Rend ceux remis, et ceux qui ne l'ont pas pu être avec la raison.
    pub fn reparer_les_dossiers(
        &self,
        proprietaires: &std::collections::HashMap<String, std::collections::HashSet<String>>,
    ) -> (Vec<PathBuf>, Vec<(PathBuf, String)>) {
        let (mut remis, mut rates, mut vus) = (Vec::new(), Vec::new(), Vec::new());
        for (nom, source) in &self.catalogue {
            let Some(sous) = source
                .subfolder
                .as_deref()
                .filter(|_| source.folder && !source.files.is_empty())
            else {
                continue;
            };
            let mut pour: Vec<&String> = proprietaires.get(&nom.to_lowercase()).into_iter().flatten().collect();
            pour.sort();
            for proprietaire in pour {
                let (famille, role) = proprietaire.split_once('|').unwrap_or((proprietaire, ""));
                let Some(racine) = (self.dossier_de)(famille, role).map(|dossier| dossier.join(nom)) else {
                    continue;
                };
                if vus.contains(&racine) {
                    continue;
                }
                vus.push(racine.clone());
                match remonter(&racine, sous, source) {
                    Ok(true) => remis.push(racine),
                    Ok(false) => {}
                    Err(erreur) => rates.push((racine, erreur.texte())),
                }
            }
        }
        (remis, rates)
    }

    /// Rien ne se télécharge dans un dossier choisi qui manque (`DossiersModeles::absent_pour`).
    pub fn avec_dossiers_choisis(mut self, absent: Arc<AbsentPour>) -> Self {
        self.absent = absent;
        self
    }

    /// La place des disques telle que les essais la donnent.
    pub fn avec_place(mut self, place: Arc<PlaceDe>) -> Self {
        self.place = place;
        self
    }

    /// Le moteur d'une installation neuve que le « Télécharger » d'un modèle prépare aussi.
    pub fn avec_moteur(mut self, moteur: Arc<dyn PreparationDuMoteur>) -> Self {
        self.moteur = Some(moteur);
        self
    }

    /// Le moteur qu'un téléchargement prépare aussi, ou rien : préparé déjà, ou rien à demander. Préparé par le
    /// téléchargement en cours, il reste à venir jusqu'à son démarrage.
    fn moteur_a_preparer(&self) -> Option<Arc<dyn PreparationDuMoteur>> {
        let moteur = self.moteur.clone()?;
        let en_cours = {
            let tache = self.tache();
            tache.etat.state == EtatTache::Running && tache.etat.engine == Some(EtapeMoteur::Preparing)
        };
        (en_cours || moteur.a_preparer()).then_some(moteur)
    }

    pub fn catalogue(&self) -> &Catalogue {
        &self.catalogue
    }

    fn tache(&self) -> std::sync::MutexGuard<'_, Tache> {
        self.tache.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// L'état du téléchargement, pour `GET /api/downloads`.
    pub fn etat(&self) -> Etat {
        let mut etat = self.tache().etat.clone();
        // Le moteur d'une installation neuve qui se prépare : ce qu'il fait, à la place du nom d'un fichier.
        if etat.state == EtatTache::Running && etat.engine == Some(EtapeMoteur::Preparing) {
            etat.current = self
                .moteur
                .as_ref()
                .map_or_else(|| "Préparation du moteur".into(), |moteur| moteur.ce_qu_il_fait());
        }
        etat
    }

    /// Le jeton gardé, ou rien. Un coffre du système qui ne répond pas (un trousseau verrouillé, une invite refusée)
    /// compte comme sans jeton, comme l'ancien fichier illisible : la page Modèles et les téléchargements qui n'en
    /// demandent pas restent possibles.
    fn jeton_lu(&self) -> String {
        match self.coffre.lire(NomDeCle::HuggingFace) {
            Ok(jeton) => jeton.filter(|jeton| jeton_valide(jeton)).unwrap_or_default(),
            Err(probleme) => {
                tracing::warn!("coffre des clés : le jeton Hugging Face ne se lit pas ({probleme})");
                String::new()
            }
        }
    }

    /// Un jeton Hugging Face est gardé (jamais le jeton lui-même).
    pub fn a_un_jeton(&self) -> Result<bool, Probleme> {
        Ok(!self.jeton_lu().is_empty())
    }

    /// Garde le jeton Hugging Face dans le coffre ; vide, il est retiré. Rend s'il y en a un.
    pub fn garder_jeton(&self, valeur: &Value) -> Result<bool, Probleme> {
        let jeton = valeur.as_str().map(str::trim).unwrap_or_default();
        if jeton.is_empty() {
            self.coffre.effacer(NomDeCle::HuggingFace)?;
            return Ok(false);
        }
        if !jeton_valide(jeton) {
            return Err(Probleme::new(Code::JetonHuggingFaceInvalide));
        }
        self.coffre.ecrire(NomDeCle::HuggingFace, jeton)?;
        Ok(true)
    }

    /// Les composants d'un workflow dont le fichier n'est pas là, chacun avec sa source quand elle est connue, et sa
    /// licence ; puis ses LoRA, qui sont des fichiers du modèle comme ses composants.
    pub fn manquants(&self, workflow: &Workflow) -> Vec<Manquant> {
        let mut manquants = Vec::new();
        let mut voir = |role: &str, asset: &str, fichier: &str| {
            if self.registre.absent(workflow, role, asset, fichier) {
                let source = self.catalogue.get(fichier).cloned();
                manquants.push(Manquant {
                    role: role.into(),
                    file: fichier.into(),
                    asset: asset.into(),
                    license: licence_de(source.as_ref()),
                    source,
                });
            }
        };
        let texte = |objet: &Value, cle: &str| objet.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
        for (role, composant) in workflow.composants() {
            let (fichier, asset) = (texte(composant, "file"), texte(composant, "asset"));
            let fixe = composant.get("policy").and_then(Value::as_str) == Some("fixed");
            if fixe && !fichier.is_empty() && !asset.is_empty() {
                voir(role, &asset, &fichier);
            }
        }
        for lora in workflow.loras() {
            let (fichier, asset) = (texte(lora, "file"), texte(lora, "asset"));
            if !fichier.is_empty() && !asset.is_empty() {
                voir("lora", &asset, &fichier);
            }
        }
        manquants
    }

    /// Où va chaque fichier manquant, et les fichiers à prendre pour lui. Un même fichier n'est pris qu'une fois.
    fn plan(&self, workflow: &Workflow, manquants: &[Manquant]) -> Result<Vec<Etape>, Probleme> {
        let mut etapes: Vec<Etape> = Vec::new();
        for manquant in manquants {
            let Some(source) = &manquant.source else { continue };
            let dossier = (self.dossier_de)(workflow.pipeline(), &manquant.role)
                .ok_or_else(|| Probleme::new(Code::TelechargementSansDossier).avec("role", &manquant.role))?;
            let protege = source.gated;
            let etape = if source.folder {
                let cible = dossier.join(&manquant.file);
                let attente = avec_suffixe(&cible, ".download");
                let depot = source.repo.clone().unwrap_or_default();
                let revision = source.revision.clone().unwrap_or_default();
                let fichiers = source
                    .files
                    .iter()
                    .map(|fichier| {
                        // Le sous-dossier du dépôt situe le fichier sur le Hub ; il n'est pas dans le dossier d'ici.
                        let chemin = match &source.subfolder {
                            Some(sous) if !sous.is_empty() => format!("{sous}/{}", fichier.path),
                            Some(_) | None => fichier.path.clone(),
                        };
                        AFaire {
                            adresse: self.adresse_hub(&depot, &revision, &chemin),
                            chemin: fichier
                                .path
                                .split('/')
                                .fold(attente.clone(), |dossier, morceau| dossier.join(morceau)),
                            taille: fichier.size,
                            sha256: fichier.sha256.clone().filter(|empreinte| !empreinte.is_empty()),
                            protege,
                            depot: Some((depot.clone(), revision.clone(), chemin)),
                        }
                    })
                    .collect();
                Etape {
                    manquant: manquant.clone(),
                    cible,
                    attente: Some(attente),
                    conversion: None,
                    fichiers,
                }
            } else {
                let (adresse, depot) = match &source.url {
                    Some(adresse) if !adresse.is_empty() => (adresse.clone(), None),
                    Some(_) | None => {
                        let depot = source.repo.clone().unwrap_or_default();
                        let revision = source.revision.clone().unwrap_or_default();
                        let chemin = source.path.clone().unwrap_or_default();
                        (
                            self.adresse_hub(&depot, &revision, &chemin),
                            Some((depot, revision, chemin)),
                        )
                    }
                };
                let nom = match &source.path {
                    Some(chemin) if !chemin.is_empty() => chemin.rsplit('/').next().unwrap_or(chemin).to_string(),
                    Some(_) | None => reqwest_nom(&adresse),
                };
                let pris = dossier.join(&nom);
                // Un fichier à convertir garde le nom de sa source tant qu'il l'est ; le fichier converti prend celui
                // que le workflow demande.
                let cible = if source.convert.is_some() {
                    dossier.join(&manquant.file)
                } else {
                    pris.clone()
                };
                Etape {
                    manquant: manquant.clone(),
                    cible,
                    attente: None,
                    conversion: source.convert.as_ref().map(|_| pris.clone()),
                    fichiers: vec![AFaire {
                        adresse,
                        chemin: pris,
                        taille: source.size,
                        sha256: source.sha256.clone().filter(|empreinte| !empreinte.is_empty()),
                        protege,
                        depot,
                    }],
                }
            };
            etapes.push(etape);
        }
        // Le même fichier nommé deux fois (deux composants) : pris une fois, pour le premier.
        let mut vus: Vec<PathBuf> = Vec::new();
        for etape in &mut etapes {
            etape.fichiers.retain(|fichier| {
                let nouveau = !vus.iter().any(|vu| meme_chemin(vu, &fichier.chemin));
                vus.push(fichier.chemin.clone());
                nouveau
            });
        }
        Ok(etapes)
    }

    fn adresse_hub(&self, depot: &str, revision: &str, chemin: &str) -> String {
        let chemin: Vec<String> = chemin.split('/').map(encoder).collect();
        format!("{}/{depot}/resolve/{revision}/{}", self.hub, chemin.join("/"))
    }

    /// Pour chaque workflow livré à qui il manque des fichiers : lesquels, sous quelle licence, combien à prendre,
    /// s'il faut un jeton, et si une licence à conditions est à confirmer. `livres` : (workflow, livré par Axolithe,
    /// prêt selon le catalogue).
    pub fn offres(&self, workflows: &[(&Workflow, bool, bool)]) -> Result<serde_json::Map<String, Value>, Probleme> {
        let jeton = self.a_un_jeton()?;
        let mut offres = serde_json::Map::new();
        let moteur = self.moteur_a_preparer();
        for (workflow, livre, pret) in workflows {
            if !livre || workflow.import_draft().is_some() || *pret {
                continue;
            }
            let manquants = self.manquants(workflow);
            if manquants.is_empty() && moteur.is_none() {
                continue;
            }
            let connus: Vec<&Manquant> = manquants.iter().filter(|manquant| manquant.source.is_some()).collect();
            let source = |manquant: &&Manquant| manquant.source.clone();
            let protege = connus.iter().filter_map(source).any(|source| source.gated);
            let octets: u64 = connus.iter().filter_map(source).map(|source| source.size).sum();
            let connus_seuls: Vec<Manquant> = connus.iter().map(|manquant| (*manquant).clone()).collect();
            // Ce qu'un téléchargement arrêté tient déjà n'est pas pris de nouveau : ce qui reste est dit.
            let reste = match self.plan(workflow, &connus_seuls) {
                Ok(plan) => plan
                    .iter()
                    .flat_map(|etape| &etape.fichiers)
                    .map(|fichier| fichier.taille - deja_la(fichier))
                    .sum(),
                Err(_) => octets,
            };
            let a_convertir: u64 = connus
                .iter()
                .filter_map(source)
                .filter(|source| source.convert.is_some())
                .map(|source| source.size)
                .sum();
            let fichiers: Vec<Value> = manquants
                .iter()
                .map(|manquant| {
                    json!({
                        "role": manquant.role,
                        "file": manquant.file,
                        "size": manquant.source.as_ref().map(|source| source.size),
                        "license": manquant.license,
                    })
                })
                .collect();
            let page = connus
                .iter()
                .filter_map(source)
                .find_map(|source| source.page.filter(|page| !page.is_empty()))
                .unwrap_or_default();
            offres.insert(
                workflow.id().to_string(),
                json!({
                    "files": fichiers,
                    "bytes": octets,
                    "left": reste,
                    "complete": connus.len() == manquants.len(),
                    "convert": a_convertir > 0,
                    "room": reste + a_convertir,
                    "restricted": connus.iter().any(|manquant| manquant.license.as_ref().is_some_and(|licence| licence.restricted)),
                    "gated": protege,
                    "needsToken": protege && !jeton,
                    "page": page,
                }),
            );
            // Sur une installation neuve, le moteur que son clic prépare aussi (`bytes` et `left` restent ceux des
            // fichiers ; tous là, l'offre est celle du moteur seul).
            if let Some(moteur) = &moteur
                && let Some(Value::Object(offre)) = offres.get_mut(workflow.id())
            {
                offre.insert("engine".into(), json!({ "bytes": moteur.octets() }));
            }
        }
        Ok(offres)
    }

    /// Commence le téléchargement des fichiers qui manquent à `workflow` (`livre` : fourni avec Axolithe) ;
    /// `accepte` : l'utilisateur a lu les licences à conditions de ces fichiers, et confirmé. Rend l'état.
    pub async fn commencer(&self, workflow: &Workflow, livre: bool, accepte: bool) -> Result<Etat, Probleme> {
        {
            // Tenu dès le premier instant : deux départs demandés ensemble (un double clic, deux onglets) n'en font
            // qu'un.
            let mut tache = self.tache();
            if tache.etat.state == EtatTache::Running || tache.commence {
                return Err(Probleme::new(Code::TelechargementEnCours));
            }
            tache.commence = true;
        }
        let resultat = self.preparer(workflow, livre, accepte).await;
        self.tache().commence = false;
        resultat
    }

    async fn preparer(&self, workflow: &Workflow, livre: bool, accepte: bool) -> Result<Etat, Probleme> {
        if !livre {
            return Err(Probleme::new(Code::TelechargementSeulementFournis));
        }
        let manquants = self.manquants(workflow);
        let moteur = self.moteur_a_preparer();
        if manquants.is_empty() && moteur.is_none() {
            return Err(Probleme::new(Code::TelechargementRienAFaire));
        }
        let inconnus: Vec<&str> = manquants
            .iter()
            .filter(|manquant| manquant.source.is_none())
            .map(|manquant| manquant.file.as_str())
            .collect();
        if !inconnus.is_empty() {
            return Err(Probleme::new(Code::TelechargementSansSource).avec("fichiers", inconnus.join(", ")));
        }
        // Avant toute autre question : créer le dossier d'un disque débranché enverrait les fichiers ailleurs.
        let absent = manquants
            .iter()
            .filter_map(|manquant| (self.dossier_de)(workflow.pipeline(), &manquant.role))
            .find_map(|dossier| (self.absent)(&dossier));
        if let Some(dossier) = absent {
            return Err(Probleme::new(Code::DossierModelesIntrouvable).avec("dossier", dossier.display()));
        }
        // Une licence à conditions se lit et se confirme : jamais passée sous silence.
        let mut restreintes: Vec<&str> = Vec::new();
        for manquant in &manquants {
            if let Some(licence) = manquant.license.as_ref().filter(|licence| licence.restricted)
                && !restreintes.contains(&licence.name.as_str())
            {
                restreintes.push(&licence.name);
            }
        }
        if !restreintes.is_empty() && !accepte {
            let plusieurs = restreintes.len() > 1;
            return Err(Probleme::new(Code::TelechargementLicenceAConfirmer)
                .avec("licences", if plusieurs { "Licences" } else { "Licence" })
                .avec("noms", restreintes.join(", "))
                .avec("pronom", if plusieurs { "les" } else { "la" }));
        }
        let jeton = self.jeton_lu();
        let page = manquants
            .iter()
            .filter_map(|manquant| manquant.source.as_ref()?.page.clone())
            .find(|page| !page.is_empty())
            .unwrap_or_default();
        if manquants
            .iter()
            .any(|manquant| manquant.source.as_ref().is_some_and(|source| source.gated))
            && jeton.is_empty()
        {
            return Err(Probleme::new(Code::TelechargementCompteHuggingFace).avec("page", page));
        }
        let mut plan = self.plan(workflow, &manquants)?;
        if plan.iter().any(|etape| etape.conversion.is_some()) {
            return Err(Probleme::new(Code::TelechargementConversionIndisponible));
        }
        // Rien n'est écrit par-dessus : un fichier de ce nom qui n'est pas celui du workflow reste.
        for etape in &mut plan {
            let dossier = etape.cible.parent().map(Path::to_path_buf).unwrap_or_default();
            if etape.cible.exists() {
                let entier = etape.attente.is_none()
                    && etape
                        .fichiers
                        .first()
                        .is_none_or(|fichier| taille(&etape.cible) == fichier.taille);
                if !entier {
                    return Err(Probleme::new(Code::TelechargementFichierQuiNeConvientPas)
                        .avec("fichier", nom_de(&etape.cible))
                        .avec("dossier", dossier.display()));
                }
                etape.fichiers.clear();
            }
        }
        // La place de chaque disque pour ce qui reste à y prendre.
        let mut besoins: Vec<(PathBuf, u64)> = Vec::new();
        for etape in &plan {
            for fichier in &etape.fichiers {
                let dossier = (self.dossier_de)(workflow.pipeline(), &etape.manquant.role).unwrap_or_default();
                // Un disque débranché, un dossier sans droit d'écriture.
                std::fs::create_dir_all(&dossier).map_err(|erreur| {
                    Probleme::new(Code::DisqueEcriture)
                        .avec("nom", dossier.display())
                        .cause(erreur)
                })?;
                let reste = fichier.taille - deja_la(fichier);
                match besoins.iter_mut().find(|(sien, _)| *sien == dossier) {
                    Some((_, octets)) => *octets += reste,
                    None => besoins.push((dossier, reste)),
                }
            }
        }
        // (disque, dossier, octets des fichiers, octets du moteur)
        let mut disques: Vec<(String, PathBuf, u64, u64)> = Vec::new();
        let mut compter = |dossier: PathBuf, octets: u64, du_moteur: u64| {
            let disque = appareil(&dossier).unwrap_or_else(|| dossier.display().to_string());
            match disques.iter_mut().find(|(sien, _, _, _)| *sien == disque) {
                Some((_, _, total, moteur)) => {
                    *total += octets;
                    *moteur += du_moteur;
                }
                None => disques.push((disque, dossier, octets, du_moteur)),
            }
        };
        for (dossier, octets) in besoins {
            compter(dossier, octets, 0);
        }
        // Le moteur et son cache comptent avec les modèles quand ils sont sur le même disque.
        if let Some((dossier, place)) = moteur
            .as_ref()
            .map(|moteur| moteur.place())
            .filter(|(_, place)| *place > 0)
        {
            compter(existant(&dossier), 0, place);
        }
        for (_, dossier, octets, du_moteur) in &disques {
            let libre = (self.place)(dossier).map_err(Probleme::interne)?.libre;
            if octets + du_moteur + MARGE > libre {
                let fichiers = format!("{} à télécharger", octets_lisibles(*octets));
                let installe = format!("{} pour installer le moteur de génération", octets_lisibles(*du_moteur));
                let demande = match (*du_moteur, *octets) {
                    (0, _) => fichiers,
                    (_, 0) => installe,
                    _ => format!("{fichiers} et {installe}"),
                };
                return Err(Probleme::new(Code::TelechargementPlace)
                    .avec("dossier", dossier.display())
                    .avec("demande", demande)
                    .avec("libre", octets_lisibles(libre)));
            }
        }
        let fichiers: Vec<&AFaire> = plan.iter().flat_map(|etape| &etape.fichiers).collect();
        let total: u64 = fichiers.iter().map(|fichier| fichier.taille).sum::<u64>()
            + moteur.as_ref().map_or(0, |moteur| moteur.octets());
        let recus: u64 = fichiers.iter().map(|fichier| deja_la(fichier)).sum();
        let annulation = Annulation::new();
        let etat = {
            let mut tache = self.tache();
            tache.etat = Etat {
                state: EtatTache::Running,
                workflow_id: Some(workflow.id().to_string()),
                name: Some(workflow.nom().to_string()),
                received: recus,
                total,
                current: String::new(),
                error: String::new(),
                engine: moteur.as_ref().map(|_| EtapeMoteur::Waiting),
                kept: Vec::new(),
            };
            tache.annulation = Some(annulation.clone());
            tache.etat.clone()
        };
        let travail = Travail {
            tache: self.tache.clone(),
            registre: self.registre.clone(),
            hub: self.hub.clone(),
            pauses: self.pauses.clone(),
            jeton,
            annulation,
            famille: workflow.pipeline().to_string(),
            moteur,
        };
        let quand_fini = self.fin.clone();
        let fin = tokio::spawn(async move {
            let mut resultat = travail.executer(plan).await;
            if resultat.is_ok() {
                resultat = travail.preparer_le_moteur().await;
            }
            if resultat.is_ok()
                && let Some(quand_fini) = &quand_fini
            {
                quand_fini();
            }
            let mut tache = travail.tache.lock().unwrap_or_else(PoisonError::into_inner);
            tache.etat.current = String::new();
            match resultat {
                Ok(()) => tache.etat.state = EtatTache::Done,
                Err(_) if travail.annulation.est_annulee() => tache.etat.state = EtatTache::Cancelled,
                Err(erreur) => {
                    tache.etat.state = EtatTache::Error;
                    tache.etat.error = erreur.texte();
                }
            }
        });
        self.tache().fin = Some(fin);
        Ok(etat)
    }

    /// « Arrêter » : ce qui est arrivé reste pour la fois suivante.
    pub fn arreter(&self) {
        if let Some(annulation) = &self.tache().annulation {
            annulation.annuler();
        }
    }

    /// Attend la fin du téléchargement en cours (l'arrêt du serveur, les essais).
    pub async fn attendre(&self) {
        let fin = self.tache().fin.take();
        if let Some(fin) = fin {
            let _ = fin.await;
        }
    }
}

/// Remonte d'un niveau les fichiers d'un dossier téléchargé dans `sous` (`raise`) : seulement si le dossier ne tient
/// que ce sous-dossier, et lui exactement les fichiers de la source, à leur taille. Rien de l'utilisateur n'est jamais
/// écrit par-dessus : un fichier apparu entre-temps arrête tout, et ce qui a bougé revient.
fn remonter(racine: &Path, sous: &str, source: &Source) -> Result<bool, Probleme> {
    let tailles: Vec<(&str, u64)> = source.files.iter().map(|f| (f.path.as_str(), f.size)).collect();
    let simple = |nom: &str| !nom.is_empty() && !nom.contains(['/', '\\']);
    if tailles.iter().any(|(nom, _)| !simple(nom) || *nom == sous) || !simple(sous) {
        return Ok(false);
    }
    let niveau = racine.join(sous);
    let ordinaire = |chemin: &Path, dossier: bool| {
        std::fs::symlink_metadata(chemin)
            .ok()
            .filter(|i| !i.file_type().is_symlink() && if dossier { i.is_dir() } else { i.is_file() })
    };
    if ordinaire(racine, true).is_none() || ordinaire(&niveau, true).is_none() {
        return Ok(false);
    }
    let noms = |dossier: &Path| -> Vec<String> {
        std::fs::read_dir(dossier)
            .map(|e| {
                e.filter_map(Result::ok)
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default()
    };
    let (haut, dedans) = (noms(racine), noms(&niveau));
    if haut.len() != 1 || haut[0] != sous || dedans.len() != tailles.len() {
        return Ok(false);
    }
    for nom in &dedans {
        let taille = tailles.iter().find(|(sien, _)| sien == nom).map(|(_, t)| *t);
        let info = taille.and(ordinaire(&niveau.join(nom), false));
        if info.is_none_or(|i| Some(i.len()) != taille) {
            return Ok(false);
        }
    }
    let mut bouges: Vec<&String> = Vec::new();
    for nom in &dedans {
        let resultat = if racine.join(nom).exists() {
            Err(Probleme::new(Code::FichierApparu)
                .avec("nom", nom)
                .avec("dossier", racine.display()))
        } else {
            axolithe_core::fichiers::renommer_avec_reessai(&niveau.join(nom), &racine.join(nom), RENOMMAGE)
                .map_err(Probleme::interne)
        };
        if let Err(probleme) = resultat {
            for nom in bouges.iter().rev() {
                let _ = axolithe_core::fichiers::renommer_avec_reessai(&racine.join(nom), &niveau.join(nom), RENOMMAGE);
            }
            return Err(probleme);
        }
        bouges.push(nom);
    }
    let _ = std::fs::remove_dir(&niveau);
    Ok(true)
}

/// Une erreur qui passe d'elle-même : la connexion coupée, la source trop sollicitée ou en panne un moment.
fn passagere(erreur: &Probleme) -> bool {
    erreur.code == Code::TelechargementCoupe
        || erreur.code == Code::TelechargementSourceRepond
            && matches!(
                erreur.valeur("statut"),
                Some("408" | "429" | "500" | "502" | "503" | "504")
            )
}

fn jeton_valide(jeton: &str) -> bool {
    (8..=200).contains(&jeton.len()) && jeton.bytes().all(|octet| (0x21..=0x7e).contains(&octet))
}

/// Le nom du fichier d'une adresse (`new URL(url).pathname`).
fn reqwest_nom(adresse: &str) -> String {
    let sans_requete = adresse.split(['?', '#']).next().unwrap_or_default();
    sans_requete.rsplit('/').next().unwrap_or_default().to_string()
}

/// Ce que la tâche emporte : le téléchargement continue même si la demande qui l'a lancé est finie.
struct Travail {
    tache: Arc<Mutex<Tache>>,
    registre: Arc<dyn RegistreFichiers>,
    hub: String,
    pauses: Vec<Duration>,
    jeton: String,
    annulation: Annulation,
    famille: String,
    moteur: Option<Arc<dyn PreparationDuMoteur>>,
}

impl Travail {
    /// Le moteur d'une installation neuve, une fois les fichiers là : préparé puis démarré. Raté, les fichiers restent,
    /// enregistrés, et sa raison est dite ; « Télécharger » propose alors le moteur seul.
    async fn preparer_le_moteur(&self) -> Result<(), Probleme> {
        let Some(moteur) = &self.moteur else { return Ok(()) };
        if self.annulation.est_annulee() {
            return Err(Probleme::new(Code::OperationAnnulee));
        }
        self.dire(|etat| etat.engine = Some(EtapeMoteur::Preparing));
        if let Err(probleme) = moteur.preparer(self.annulation.clone()).await {
            if self.annulation.est_annulee() {
                return Err(probleme);
            }
            // (Ce qu'uv dit peut faire des pages : sa première ligne et sa dernière.)
            let texte = probleme.texte();
            let lignes: Vec<&str> = texte.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
            let raison = match lignes.as_slice() {
                [] => "raison inconnue".to_string(),
                [une] => (*une).to_string(),
                [premiere, .., derniere] => format!("{premiere} … {derniere}"),
            };
            return Err(Probleme::new(Code::TelechargementMoteurPasPrepare)
                .avec("raison", raison.chars().take(400).collect::<String>())
                .statut(502));
        }
        let octets = moteur.octets();
        self.dire(|etat| {
            etat.engine = Some(EtapeMoteur::Ready);
            etat.received = etat.total.min(etat.received + octets);
        });
        Ok(())
    }

    fn dire(&self, changer: impl FnOnce(&mut Etat)) {
        changer(&mut self.tache.lock().unwrap_or_else(PoisonError::into_inner).etat);
    }

    fn recus(&self) -> u64 {
        self.tache.lock().unwrap_or_else(PoisonError::into_inner).etat.received
    }

    async fn executer(&self, plan: Vec<Etape>) -> Result<(), Probleme> {
        let mut repondu = false;
        let mut nommes: Vec<PathBuf> = Vec::new();
        for etape in plan {
            for mut fichier in etape.fichiers {
                self.dire(|etat| etat.current = nom_de(&fichier.chemin));
                self.prendre(&mut fichier, &mut repondu).await?;
            }
            // Un dossier que deux composants nomment : nommé une fois, pour le premier.
            let deja_nomme = nommes.iter().any(|nomme| meme_chemin(nomme, &etape.cible));
            if let Some(attente) = etape.attente.as_ref().filter(|_| !deja_nomme) {
                if etape.cible.exists() {
                    return Err(Probleme::new(Code::TelechargementDejaLa).avec("fichier", nom_de(&etape.cible)));
                }
                // Un dossier qu'un antivirus lit encore prend son nom une fois rendu (une minute au plus).
                let (de, vers) = (attente.clone(), etape.cible.clone());
                tokio::task::spawn_blocking(move || {
                    axolithe_core::fichiers::renommer_avec_reessai(&de, &vers, RENOMMAGE)
                })
                .await
                .map_err(Probleme::interne)?
                .map_err(Probleme::interne)?;
                nommes.push(etape.cible.clone());
            }
            let (registre, manquant, cible, famille) =
                (self.registre.clone(), etape.manquant, etape.cible, self.famille.clone());
            tokio::task::spawn_blocking(move || {
                registre.enregistrer(&manquant.asset, &cible, &manquant.role, &famille)
            })
            .await
            .map_err(Probleme::interne)??;
        }
        Ok(())
    }

    /// Un fichier : repris où il en était, coupé il recommence après une pause, tant que les essais apportent.
    async fn prendre(&self, fichier: &mut AFaire, repondu: &mut bool) -> Result<(), Probleme> {
        if fini(fichier) {
            return Ok(());
        }
        let nom = nom_de(&fichier.chemin);
        let partie = axolithe_net::chemin_partiel(&fichier.chemin);
        // L'empreinte d'un fichier protégé, que Hugging Face ne donne qu'à un compte qui a accepté la licence.
        if fichier.sha256.is_none() && fichier.protege && !self.jeton.is_empty() {
            fichier.sha256 = self.empreinte_du_hub(fichier, &nom).await?;
            *repondu = true;
        }
        // Un partiel d'avant : repris s'il est sûr, sinon laissé et dit.
        let ancien = ancien_partiel(&fichier.chemin);
        // Avec son empreinte, un partiel sans marque se reprend : celui d'avant, aussi quand il a été pris une fois
        // puis que la source n'a jamais répondu (il n'a pas encore de marque, et partait de zéro la fois suivante).
        let reprendre_sans_marque = fichier.sha256.is_some();
        if ancien.is_file() && !partie.exists() {
            if fichier.sha256.is_some() {
                std::fs::rename(&ancien, &partie).map_err(Probleme::interne)?;
            } else {
                tracing::warn!(
                    "{} : fichier partiel d'avant laissé, sans empreinte pour le vérifier",
                    ancien.display()
                );
                self.dire(|etat| etat.kept.push(nom_de(&ancien)));
            }
        }
        let avant = self.recus().saturating_sub(taille(&partie).min(fichier.taille));
        let mut entetes = Vec::new();
        if fichier.adresse.starts_with(&format!("{}/", self.hub)) && !self.jeton.is_empty() {
            entetes.push(("Authorization".to_string(), format!("Bearer {}", self.jeton)));
        }
        let demande = Demande {
            adresse: fichier.adresse.clone(),
            vers: fichier.chemin.clone(),
            taille: Some(fichier.taille),
            taille_max: None,
            sha256: fichier.sha256.clone(),
            entetes,
            reprendre_sans_marque,
        };
        let mut rates = 0;
        loop {
            let deja = taille(&partie);
            let tache = self.tache.clone();
            let mut joint = false;
            let resultat = axolithe_net::telecharger(
                &demande,
                |avancee: Avancee| {
                    joint |= avancee.source_repondue;
                    tache.lock().unwrap_or_else(PoisonError::into_inner).etat.received = avant + avancee.recus;
                },
                &self.annulation,
            )
            .await;
            *repondu |= joint;
            let erreur = match resultat {
                Ok(_) => return Ok(()),
                Err(erreur) => erreur,
            };
            if !passagere(&erreur) || self.annulation.est_annulee() || !*repondu {
                return Err(erreur);
            }
            if taille(&partie) > deja {
                rates = 0;
            }
            let Some(pause) = self.pauses.get(rates).copied() else {
                return Err(erreur);
            };
            rates += 1;
            let secondes = pause.as_secs_f64().round().max(1.0) as u64;
            self.dire(|etat| etat.current = format!("{nom} : connexion coupée, nouvel essai dans {secondes} s"));
            tokio::select! {
                () = self.annulation.annulee() => return Err(Probleme::new(Code::TelechargementArrete)),
                () = tokio::time::sleep(pause) => {}
            }
            self.dire(|etat| etat.current = nom.clone());
        }
    }

    async fn empreinte_du_hub(&self, fichier: &AFaire, nom: &str) -> Result<Option<String>, Probleme> {
        let Some((depot, revision, chemin)) = &fichier.depot else {
            return Ok(None);
        };
        let coupe = || Probleme::new(Code::TelechargementCoupe).avec("nom", nom);
        let requete = axolithe_net::client()?
            .post(format!("{}/api/models/{depot}/paths-info/{revision}", self.hub))
            .bearer_auth(&self.jeton)
            .header("Content-Type", "application/json")
            .body(json!({ "paths": [chemin], "expand": false }).to_string());
        let reponse = tokio::select! {
            () = self.annulation.annulee() => return Err(Probleme::new(Code::TelechargementArrete)),
            reponse = requete.send() => reponse.map_err(|erreur| coupe().cause(erreur))?,
        };
        if !reponse.status().is_success() {
            return Ok(None);
        }
        let octets = reponse.bytes().await.map_err(|erreur| coupe().cause(erreur))?;
        let lu: Value = serde_json::from_slice(&octets).unwrap_or(Value::Null);
        let empreinte = lu
            .get(0)
            .and_then(|entree| entree.get("lfs"))
            .and_then(|lfs| lfs.get("oid"))
            .and_then(Value::as_str)
            .filter(|oid| {
                oid.len() == 64
                    && oid
                        .bytes()
                        .all(|octet| octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet))
            });
        Ok(empreinte.map(str::to_string))
    }
}

#[cfg(test)]
mod essais;

/// Le plus proche dossier qui existe de `chemin` (`nearest`) : celui d'un moteur pas encore préparé n'existe pas.
fn existant(chemin: &Path) -> PathBuf {
    let mut dossier = chemin.to_path_buf();
    while !dossier.exists() {
        match dossier.parent() {
            Some(parent) if parent != dossier => dossier = parent.to_path_buf(),
            Some(_) | None => break,
        }
    }
    dossier
}
