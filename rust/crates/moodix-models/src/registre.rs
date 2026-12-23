//! Le registre des fichiers des modèles d'une création (lib/generation-assets.mjs) : chaque fichier choisi par
//! l'utilisateur, sous un identifiant stable que ses workflows nomment, vérifié par son en-tête (rien n'est chargé).
//!
//! Un fichier choisi n'est jamais remplacé en silence par un autre de même rôle : un LoRA est trouvé par son
//! identifiant ou par son nom, sinon il manque (et se propose au téléchargement) ; un composant que le workflow ne fixe
//! pas, ou dont le fichier a quitté sa place, est pris dans le dossier des réglages pour sa sorte, et le registre dit
//! qu'il l'a été (`automatique`), jamais un fichier que Moodix livre pour un autre composant.
//!
//! Les entrées sont gardées par l'appelant (une ligne `generation-assets` de la base) : le registre les lit à sa
//! création et donne la nouvelle valeur à écrire après chaque enregistrement. Une entrée illisible est laissée de côté,
//! dite une fois, et gardée telle quelle.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::UNIX_EPOCH;

use moodix_core::json::{self, ENTIER_SUR, longueur, sans_espaces_autour};
use moodix_core::{Code, Probleme};
use regex::Regex;
use serde_json::{Map, Value, json};

use crate::familles::Familles;
use crate::workflows::travail::{DemandeFichier, EchecFichier, Fichiers, Trouve, chemin_reel};
use crate::workflows::{Workflow, identifiant_valide};

/// Un en-tête de safetensors pèse 64 Mio au plus ; un fichier JSON d'un tokenizer aussi.
const ENTETE_MAX: u64 = 64 * 1024 * 1024;
/// Ce qui se garde de ce qui a été lu d'un fichier, tant qu'il reste le même.
const CONNUS_MAX: usize = 512;
/// Les fichiers trouvés par leur nom, gardés tant qu'ils restent là.
const TROUVES_MAX: usize = 1000;
/// Les jetons spéciaux qu'un tokenizer peut laisser hors de son compte ; au-delà, il est d'un autre modèle.
const MARGE_VOCABULAIRE: i64 = 1024;
const FICHIERS_TOKENIZER: [&str; 3] = ["tokenizer.json", "tokenizer_config.json", "vocab.json"];

fn refus(raison: impl Into<String>) -> Probleme {
    Probleme::new(Code::FichierModeleInvalide).avec("raison", raison.into())
}

fn absent(probleme: Probleme) -> EchecFichier {
    EchecFichier::Absent(probleme)
}

fn refuse(probleme: Probleme) -> EchecFichier {
    EchecFichier::Refuse(probleme)
}

/// Une erreur du système de fichiers : un fichier absent (`ENOENT`) ou autre chose.
fn du_systeme(erreur: std::io::Error) -> EchecFichier {
    if erreur.kind() == std::io::ErrorKind::NotFound {
        absent(Probleme::interne(erreur))
    } else {
        refuse(refus(erreur.to_string()))
    }
}

/// La taille de chaque élément d'un tenseur, par son type.
fn octets_par_element(genre: &str) -> Option<u128> {
    Some(match genre {
        "BOOL" | "U8" | "I8" | "F8_E4M3" | "F8_E5M2" | "F8_E4M3FN" | "F8_E4M3FNUZ" | "F8_E5M2FNUZ" => 1,
        "I16" | "U16" | "F16" | "BF16" => 2,
        "I32" | "U32" | "F32" => 4,
        "I64" | "U64" | "F64" => 8,
        _ => return None,
    })
}

/// Une sorte de fichier telle que sa famille la déclare : un rôle de composant, ou ses LoRA.
fn declaration<'a>(familles: &'a Familles, famille: &str, sorte: &str) -> Option<&'a Map<String, Value>> {
    let manifeste = familles.manifestes.get(famille)?;
    if sorte == "lora" {
        manifeste.get("loras")?.as_object()
    } else {
        manifeste.get("components")?.get(sorte)?.as_object()
    }
}

/// Une sorte de fichier est-elle un LoRA (`isLora`) : les LoRA d'un workflow, et les composants rangés dans leur
/// dossier. Un LoRA est un poids à lui, jamais une version d'un autre (vu le 26/11 : un style de Krea 2 pris pour les
/// sujets de LTX 2.5, le workflow tenu pour prêt, le bon fichier jamais proposé au téléchargement).
pub fn est_un_lora(familles: &Familles, famille: &str, sorte: &str) -> bool {
    sorte == "lora"
        || declaration(familles, famille, sorte)
            .and_then(|spec| spec.get("folder"))
            .and_then(Value::as_str)
            == Some("loras")
}

/// Un fichier du registre, ou trouvé pour un composant.
#[derive(Debug, Clone, PartialEq)]
pub struct Fichier {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
    pub kind: String,
    pub family: String,
    pub inspection: Option<Value>,
    /// Pris dans les dossiers des réglages, et non celui nommé.
    pub automatique: bool,
}

impl Fichier {
    /// Ce que la page lit (`{ id, name, path, kind, family, inspection }`).
    pub fn en_valeur(&self) -> Value {
        let mut objet = Map::new();
        objet.insert("id".into(), json!(self.id));
        objet.insert("name".into(), json!(self.name));
        objet.insert("path".into(), json!(self.path.to_string_lossy()));
        objet.insert("kind".into(), json!(self.kind));
        objet.insert("family".into(), json!(self.family));
        if let Some(inspection) = &self.inspection {
            objet.insert("inspection".into(), inspection.clone());
        }
        if self.automatique {
            objet.insert("automatic".into(), json!(true));
        }
        Value::Object(objet)
    }

    fn trouve(&self) -> Trouve {
        Trouve {
            chemin: self.path.clone(),
            automatique: self.automatique,
            vocabulaire: self
                .inspection
                .as_ref()
                .and_then(|inspection| inspection.get("vocabulary"))
                .and_then(|v| json::entier(Some(v))),
        }
    }
}

/// Ce que l'appelant demande d'enregistrer (`register(input)`).
#[derive(Debug, Clone, Default)]
pub struct AEnregistrer {
    pub id: Option<String>,
    pub name: Option<String>,
    pub path: String,
    pub kind: String,
    pub family: String,
}

/// Le dernier élément d'un chemin (`basename`), ses séparateurs `/` et `\` compris.
fn nom_de(chemin: &str) -> &str {
    let sans_fin = chemin.trim_end_matches(['/', '\\']);
    sans_fin.rsplit(['/', '\\']).next().unwrap_or(sans_fin)
}

/// `texte.slice(0, n)` en unités UTF-16.
fn tronquer(texte: &str, n: usize) -> String {
    let mut sortie = String::new();
    let mut compte = 0;
    for c in texte.chars() {
        compte += c.len_utf16();
        if compte > n {
            break;
        }
        sortie.push(c);
    }
    sortie
}

/// `path.resolve` d'un chemin absolu : `.` et `..` retirés, séparateurs du système.
fn chemin_net(chemin: &Path) -> PathBuf {
    let mut net = PathBuf::new();
    for partie in chemin.components() {
        match partie {
            Component::ParentDir => {
                net.pop();
            }
            Component::CurDir => {}
            Component::Prefix(_) | Component::RootDir | Component::Normal(_) => net.push(partie.as_os_str()),
        }
    }
    net
}

/// Vérifie une entrée (`record`) : un identifiant (un neuf sinon), une sorte que sa famille déclare, un chemin absolu.
fn fiche(familles: &Familles, entree: &Value) -> Result<Fichier, Probleme> {
    let Some(objet) = entree.as_object().filter(|objet| {
        objet
            .keys()
            .all(|cle| ["id", "name", "path", "kind", "family", "inspection"].contains(&cle.as_str()))
    }) else {
        return Err(refus("Invalid asset registry entry"));
    };
    let id = match objet.get("id").filter(|id| !id.is_null()) {
        None => uuid::Uuid::new_v4().to_string(),
        Some(id) => id
            .as_str()
            .filter(|id| identifiant_valide(id))
            .ok_or_else(|| refus("Invalid asset id"))?
            .to_string(),
    };
    let sorte = objet.get("kind").and_then(Value::as_str);
    let famille = objet.get("family").and_then(Value::as_str).unwrap_or_default();
    if sorte.is_none_or(|sorte| declaration(familles, famille, sorte).is_none()) {
        return Err(refus("Unsupported asset kind or family"));
    }
    let chemin = objet
        .get("path")
        .and_then(Value::as_str)
        .filter(|chemin| Path::new(chemin).is_absolute() && !chemin.contains('\0'))
        .ok_or_else(|| refus("Asset path must be an absolute local path"))?;
    let nom = match objet.get("name") {
        None => None,
        Some(nom) => Some(
            nom.as_str()
                .filter(|nom| !sans_espaces_autour(nom).is_empty() && longueur(nom) <= 120)
                .ok_or_else(|| refus("Asset name must contain 1 to 120 characters"))?,
        ),
    };
    Ok(Fichier {
        id,
        name: nom.map_or_else(
            || tronquer(nom_de(chemin), 120),
            |nom| sans_espaces_autour(nom).to_string(),
        ),
        path: chemin_net(Path::new(chemin)),
        kind: sorte.unwrap_or_default().to_string(),
        family: famille.to_string(),
        inspection: None,
        automatique: false,
    })
}

fn motif(cle: &str) -> Option<Regex> {
    static MOTIFS: std::sync::LazyLock<Mutex<HashMap<String, Option<Regex>>>> =
        std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));
    let mut motifs = MOTIFS.lock().unwrap_or_else(PoisonError::into_inner);
    motifs
        .entry(cle.to_string())
        .or_insert_with(|| Regex::new(cle).ok())
        .clone()
}

/// Les noms et formes des tenseurs vont-ils avec une signature de famille (`matches`) : `[{ key, shape?, absent? }]`,
/// chacune remplie par un tenseur, ou par aucun quand elle est `absent`. Une signature vide va avec tout.
pub fn correspond(entete: &Map<String, Value>, signature: Option<&Value>) -> bool {
    let cles: Vec<(&String, &Value)> = entete
        .iter()
        .filter(|(cle, _)| cle.as_str() != "__metadata__")
        .collect();
    crate::workflows::liste_de(signature).iter().all(|entree| {
        let cle = entree.get("key").and_then(Value::as_str).unwrap_or("undefined");
        let forme = entree
            .get("shape")
            .filter(|f| json::vrai(Some(f)))
            .and_then(Value::as_array);
        let rempli = motif(cle).is_some_and(|motif| {
            cles.iter().any(|(nom, tenseur)| {
                motif.is_match(nom)
                    && forme.is_none_or(|forme| {
                        let sienne = crate::workflows::liste_de(tenseur.get("shape"));
                        sienne.len() == forme.len()
                            && forme
                                .iter()
                                .zip(sienne)
                                .all(|(taille, la_sienne)| taille.is_null() || taille.as_f64() == la_sienne.as_f64())
                    })
            })
        });
        if json::vrai(entree.get("absent")) {
            !rempli
        } else {
            rempli
        }
    })
}

/// Le vocabulaire d'un tokenizer ne va pas avec l'encodeur de texte (`tokenizerMismatch`) : la phrase, ou rien.
pub fn ecart_tokenizer(vocabulaire: i64, lignes: Option<i64>) -> Option<Probleme> {
    let lignes = lignes?;
    if vocabulaire <= lignes && lignes - vocabulaire <= MARGE_VOCABULAIRE {
        return None;
    }
    Some(
        Probleme::new(Code::TokenizerIncompatible)
            .avec("vocabulaire", vocabulaire)
            .avec("lignes", lignes),
    )
}

/// L'état d'un fichier, pour reconnaître qu'il n'a pas changé : sa taille et sa date, ou `-` s'il manque.
fn empreinte_de(chemins: &[PathBuf]) -> String {
    chemins
        .iter()
        .map(|chemin| match fs::metadata(chemin) {
            Ok(infos) => {
                let date = infos
                    .modified()
                    .ok()
                    .and_then(|date| date.duration_since(UNIX_EPOCH).ok())
                    .map_or(0, |duree| duree.as_nanos());
                format!("{}:{date}", infos.len())
            }
            Err(_) => "-".into(),
        })
        .collect::<Vec<_>>()
        .join("|")
}

fn est_fichier(chemin: &Path) -> bool {
    fs::metadata(chemin).is_ok_and(|infos| infos.is_file())
}

fn fichier_json(chemin: &Path) -> Result<Value, EchecFichier> {
    let infos = fs::metadata(chemin).map_err(du_systeme)?;
    let nom = nom_de(&chemin.to_string_lossy()).to_string();
    if !infos.is_file() || infos.len() > ENTETE_MAX {
        return Err(refuse(refus(format!("{nom} must be a JSON file below 64 MiB"))));
    }
    let texte = fs::read(chemin).map_err(du_systeme)?;
    json::lire(String::from_utf8_lossy(&texte).as_bytes())
        .map(json::normaliser)
        .map_err(|_| refuse(refus(format!("{nom} is not valid JSON"))))
}

/// L'identifiant le plus haut + 1 (`highest`).
fn plus_haut(ids: impl Iterator<Item = Option<f64>>) -> i64 {
    let mut haut = -1_i64;
    for id in ids.flatten() {
        if id.fract() == 0.0 && id.abs() <= ENTIER_SUR && (id as i64) > haut {
            haut = id as i64;
        }
    }
    haut + 1
}

/// Ce qui a été lu d'un fichier ou d'un dossier, gardé tant qu'il reste le même (`known`).
#[derive(Default)]
struct Connus {
    valeurs: HashMap<String, Value>,
    ordre: Vec<String>,
}

impl Connus {
    fn lire(&self, cle: &str) -> Option<Value> {
        self.valeurs.get(cle).cloned()
    }

    fn garder(&mut self, cle: String, valeur: Value) -> Value {
        self.ordre.retain(|autre| *autre != cle);
        self.ordre.push(cle.clone());
        self.valeurs.insert(cle, valeur.clone());
        if self.ordre.len() > CONNUS_MAX {
            let vieux = self.ordre.remove(0);
            self.valeurs.remove(&vieux);
        }
        valeur
    }
}

/// Où chercher les fichiers (`roots`, `folder`) : les réglages de la génération le disent.
pub trait Lieux: Send + Sync {
    /// Les dossiers où chercher le fichier d'un workflow partagé par son nom (`roots()`).
    fn racines(&self) -> Vec<PathBuf>;
    /// Les dossiers des réglages pour une sorte de fichier d'une famille, celui attendu d'abord (`folder()`).
    fn dossiers(&self, famille: &str, sorte: &str) -> Vec<PathBuf>;
}

/// Ce qui écrit les entrées du registre (une ligne de la base).
pub type Ecrivain = Box<dyn Fn(&Value) -> Result<(), Probleme> + Send + Sync>;

/// Les fichiers que Moodix livre (`shippedFiles`) : par nom en minuscules, les composants pour lesquels il les livre
/// (« famille|rôle »).
pub type Livres = HashMap<String, HashSet<String>>;

struct Entrees {
    liste: Vec<Fichier>,
    /// Les entrées laissées de côté, gardées telles quelles.
    ecartees: Vec<Value>,
    /// Un registre entier illisible : chaque opération le dit, rien n'est écrit par-dessus.
    illisible: bool,
}

/// Le registre des fichiers.
pub struct Registre {
    familles: Arc<Familles>,
    lieux: Box<dyn Lieux>,
    livres: Box<dyn Fn() -> Option<Livres> + Send + Sync>,
    livres_lus: Mutex<Option<Option<Arc<Livres>>>>,
    ecrire: Ecrivain,
    entrees: Mutex<Entrees>,
    avertissements: Vec<String>,
    connus: Mutex<Connus>,
    convient: Mutex<HashMap<String, Option<Fichier>>>,
    trouves: Mutex<Vec<(String, PathBuf)>>,
}

fn verrou<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Les sous-dossiers d'un dossier (ComfyUI y range ses modèles), liens compris, ou aucun.
fn sous_dossiers(dossier: &Path) -> Vec<PathBuf> {
    let Ok(entrees) = fs::read_dir(dossier) else {
        return Vec::new();
    };
    entrees
        .filter_map(Result::ok)
        .filter(|entree| {
            entree
                .file_type()
                .is_ok_and(|genre| genre.is_dir() || genre.is_symlink())
        })
        .map(|entree| entree.path())
        .collect()
}

/// Les fichiers d'un dossier et de ses sous-dossiers, un niveau plus bas.
fn fichiers_de(dossier: &Path) -> Vec<PathBuf> {
    let mut fichiers = Vec::new();
    for ici in std::iter::once(dossier.to_path_buf()).chain(sous_dossiers(dossier)) {
        let Ok(entrees) = fs::read_dir(&ici) else {
            continue;
        };
        fichiers.extend(
            entrees
                .filter_map(Result::ok)
                .filter(|entree| {
                    entree
                        .file_type()
                        .is_ok_and(|genre| genre.is_file() || genre.is_symlink())
                })
                .map(|entree| entree.path()),
        );
    }
    fichiers
}

fn mots(nom: &str) -> HashSet<String> {
    nom_de(nom)
        .to_lowercase()
        .split(|c: char| !c.is_ascii_lowercase() && !c.is_ascii_digit())
        .filter(|mot| !mot.is_empty())
        .map(str::to_string)
        .collect()
}

/// `localeCompare(b, 'en', { numeric: true })`, à peu près : les nombres par leur valeur, les lettres sans casse.
pub fn ordre_naturel(a: &str, b: &str) -> std::cmp::Ordering {
    fn morceaux(texte: &str) -> Vec<(bool, String)> {
        let mut liste: Vec<(bool, String)> = Vec::new();
        for c in texte.chars() {
            let chiffre = c.is_ascii_digit();
            match liste.last_mut() {
                Some((sien, morceau)) if *sien == chiffre => morceau.push(c),
                Some(_) | None => liste.push((chiffre, c.to_string())),
            }
        }
        liste
    }
    let (x, y) = (morceaux(a), morceaux(b));
    for ((chiffre_x, mx), (chiffre_y, my)) in x.iter().zip(&y) {
        let ordre = if *chiffre_x && *chiffre_y {
            let (nx, ny) = (mx.trim_start_matches('0'), my.trim_start_matches('0'));
            nx.len().cmp(&ny.len()).then_with(|| nx.cmp(ny))
        } else {
            mx.to_lowercase().cmp(&my.to_lowercase())
        };
        if ordre.is_ne() {
            return ordre;
        }
    }
    x.len().cmp(&y.len()).then_with(|| a.cmp(b))
}

/// Parmi des fichiers qui conviennent tous, celui nommé le plus comme `voulu` ; sinon le premier rencontré (le
/// dossier attendu est lu d'abord), par nom dans un dossier (`closest`).
fn le_plus_proche(candidats: Vec<Fichier>, voulu: &str) -> Option<Fichier> {
    let demandes = mots(voulu);
    let partages = |fichier: &Fichier| {
        mots(&fichier.path.to_string_lossy())
            .iter()
            .filter(|mot| demandes.contains(*mot))
            .count()
    };
    let mut dossiers: Vec<PathBuf> = Vec::new();
    for fichier in &candidats {
        let dossier = fichier.path.parent().map(Path::to_path_buf).unwrap_or_default();
        if !dossiers.contains(&dossier) {
            dossiers.push(dossier);
        }
    }
    let rang = |fichier: &Fichier| {
        let dossier = fichier.path.parent().map(Path::to_path_buf).unwrap_or_default();
        dossiers.iter().position(|d| *d == dossier).unwrap_or(0)
    };
    let mut tries = candidats;
    tries.sort_by(|a, b| {
        partages(b)
            .cmp(&partages(a))
            .then_with(|| rang(a).cmp(&rang(b)))
            .then_with(|| {
                ordre_naturel(
                    &a.path.file_name().unwrap_or_default().to_string_lossy(),
                    &b.path.file_name().unwrap_or_default().to_string_lossy(),
                )
            })
    });
    tries.into_iter().next()
}

/// Les fichiers que Moodix livre, et pour quoi (`shippedFiles`) : le nom qu'un workflow livré leur donne, et celui
/// que leur téléchargement écrit (`runner/downloads.json`). Rien sans workflows livrés.
pub fn fichiers_livres(workflows: &Path, catalogue: &Path) -> Option<Livres> {
    let sources: Value = fs::read_to_string(catalogue)
        .ok()
        .and_then(|texte| serde_json::from_str(&texte).ok())
        .unwrap_or_default();
    let mut proprietaires: Livres = HashMap::new();
    let mut garder = |nom: &str, proprietaire: &str| {
        proprietaires
            .entry(nom_de(nom).to_lowercase())
            .or_default()
            .insert(proprietaire.to_string());
    };
    for entree in fs::read_dir(workflows).ok()?.filter_map(Result::ok) {
        let nom = entree.file_name().to_string_lossy().into_owned();
        if !nom.ends_with(".json") {
            continue;
        }
        let Some(workflow) = fs::read_to_string(entree.path())
            .ok()
            .and_then(|texte| serde_json::from_str::<Value>(&texte).ok())
        else {
            continue;
        };
        let Some(pipeline) = workflow.get("pipeline").and_then(Value::as_str) else {
            continue;
        };
        let composants = workflow
            .get("components")
            .and_then(Value::as_object)
            .into_iter()
            .flat_map(|c| c.iter().map(|(role, politique)| (role.as_str(), politique)));
        let loras = crate::workflows::liste_de(workflow.get("loras"))
            .iter()
            .map(|lora| ("lora", lora));
        for (role, politique) in composants.chain(loras).collect::<Vec<_>>() {
            let Some(fichier) = politique.get("file").and_then(Value::as_str).filter(|f| !f.is_empty()) else {
                continue;
            };
            let proprietaire = format!("{pipeline}|{role}");
            garder(fichier, &proprietaire);
            let source = sources.get(fichier);
            if let Some(chemin) = source
                .and_then(|s| s.get("path"))
                .and_then(Value::as_str)
                .filter(|c| !c.is_empty())
                && !source.is_some_and(|s| json::vrai(s.get("folder")))
            {
                garder(chemin.rsplit('/').next().unwrap_or(chemin), &proprietaire);
            }
        }
    }
    Some(proprietaires)
}

impl Registre {
    /// Le registre, depuis ses entrées gardées (`{ schemaVersion: 1, assets: […] }`, rien s'il n'y en a pas encore).
    /// `livres` : les fichiers que Moodix livre (lus une fois, au premier besoin) ; `ecrire` : ce qui garde les
    /// entrées après un enregistrement.
    pub fn new(
        familles: Arc<Familles>,
        lieux: Box<dyn Lieux>,
        livres: Box<dyn Fn() -> Option<Livres> + Send + Sync>,
        garde: Option<&Value>,
        ecrire: Ecrivain,
    ) -> Self {
        let mut avertissements = Vec::new();
        let mut entrees = Entrees {
            liste: Vec::new(),
            ecartees: Vec::new(),
            illisible: false,
        };
        if let Some(garde) = garde {
            let assets = garde
                .get("assets")
                .and_then(Value::as_array)
                .filter(|_| garde.get("schemaVersion").and_then(Value::as_f64) == Some(1.0));
            match assets {
                None => entrees.illisible = true,
                Some(assets) => {
                    let mut ids = HashSet::new();
                    for entree in assets {
                        let lue = fiche(&familles, entree).and_then(|mut fichier| {
                            if !ids.insert(fichier.id.clone()) {
                                return Err(refus("Duplicate asset id"));
                            }
                            fichier.inspection = entree.get("inspection").filter(|i| i.is_object()).cloned();
                            Ok(fichier)
                        });
                        match lue {
                            Ok(fichier) => entrees.liste.push(fichier),
                            Err(erreur) => {
                                let id = match entree.get("id") {
                                    None | Some(Value::Null) => "unknown".to_string(),
                                    Some(Value::String(id)) => id.clone(),
                                    Some(autre) => autre.to_string(),
                                };
                                avertissements
                                    .push(format!("Skipped invalid asset registry entry {id}: {}", erreur.texte()));
                                entrees.ecartees.push(entree.clone());
                            }
                        }
                    }
                }
            }
        }
        Registre {
            familles,
            lieux,
            livres,
            livres_lus: Mutex::new(None),
            ecrire,
            entrees: Mutex::new(entrees),
            avertissements,
            connus: Mutex::new(Connus::default()),
            convient: Mutex::new(HashMap::new()),
            trouves: Mutex::new(Vec::new()),
        }
    }

    /// Les dossiers des réglages pour une sorte de fichier d'une famille (`folder`).
    pub fn dossiers(&self, famille: &str, sorte: &str) -> Vec<PathBuf> {
        // Écrits comme `path.join` les écrit : `D:/a` des réglages devient `D:\a` sous Windows.
        self.lieux
            .dossiers(famille, sorte)
            .iter()
            .map(|d| chemin_net(d))
            .collect()
    }

    /// Les entrées laissées de côté à la lecture, à dire au journal.
    pub fn avertissements(&self) -> &[String] {
        &self.avertissements
    }

    fn illisible() -> Probleme {
        refus("Unsupported or invalid asset registry")
    }

    /// Les fichiers enregistrés (`list`).
    pub fn liste(&self) -> Result<Vec<Fichier>, Probleme> {
        let entrees = verrou(&self.entrees);
        if entrees.illisible {
            return Err(Self::illisible());
        }
        Ok(entrees.liste.clone())
    }

    /// Un fichier enregistré (`read`).
    pub fn lire(&self, id: &str) -> Result<Fichier, Probleme> {
        if !identifiant_valide(id) {
            return Err(refus("Invalid asset id"));
        }
        self.liste()?
            .into_iter()
            .find(|fichier| fichier.id == id)
            .ok_or_else(|| refus(format!("Asset {id} not found")))
    }

    fn livres(&self) -> Option<Arc<Livres>> {
        let mut lus = verrou(&self.livres_lus);
        lus.get_or_insert_with(|| (self.livres)().map(Arc::new)).clone()
    }

    /// Le dossier d'un tokenizer (le dossier, ou un de ses fichiers JSON) et son vocabulaire (`inspectTokenizer`).
    pub fn lire_tokenizer(&self, entree: &Path) -> Result<(PathBuf, i64), EchecFichier> {
        let mut chemin = chemin_reel(entree).map_err(du_systeme)?;
        if !fs::metadata(&chemin).map_err(du_systeme)?.is_dir() {
            let nom = nom_de(&chemin.to_string_lossy()).to_lowercase();
            if !FICHIERS_TOKENIZER.contains(&nom.as_str()) {
                return Err(refuse(Probleme::new(Code::TokenizerChoisir)));
            }
            chemin = chemin.parent().map(Path::to_path_buf).unwrap_or(chemin);
        }
        let fichiers: Vec<PathBuf> = ["tokenizer_config.json", "tokenizer.json", "vocab.json", "merges.txt"]
            .iter()
            .map(|nom| chemin.join(nom))
            .collect();
        let cle = format!("tokenizer|{}|{}", chemin.to_string_lossy(), empreinte_de(&fichiers));
        if let Some(vocabulaire) = verrou(&self.connus).lire(&cle).and_then(|v| v.as_i64()) {
            return Ok((chemin, vocabulaire));
        }
        if !est_fichier(&chemin.join("tokenizer_config.json")) {
            return Err(refuse(Probleme::new(Code::TokenizerSansConfig)));
        }
        let config = fichier_json(&chemin.join("tokenizer_config.json"))?;
        let ajoutes: Vec<Option<f64>> = config
            .get("added_tokens_decoder")
            .and_then(Value::as_object)
            .map(|objet| objet.keys().map(|cle| cle.trim().parse::<f64>().ok()).collect())
            .unwrap_or_default();
        let vocabulaire = if est_fichier(&chemin.join("tokenizer.json")) {
            let tokenizer = fichier_json(&chemin.join("tokenizer.json"))?;
            let vocab = tokenizer.get("model").and_then(|m| m.get("vocab"));
            let ids: Vec<Option<f64>> = match vocab {
                Some(Value::Array(liste)) => (0..liste.len()).map(|rang| Some(rang as f64)).collect(),
                Some(Value::Object(objet)) => objet.values().map(Value::as_f64).collect(),
                Some(_) | None => Vec::new(),
            };
            let ajoutes_du_fichier: Vec<Option<f64>> = crate::workflows::liste_de(tokenizer.get("added_tokens"))
                .iter()
                .map(|jeton| jeton.get("id").and_then(Value::as_f64))
                .collect();
            plus_haut(ids.into_iter().chain(ajoutes_du_fichier).chain(ajoutes))
        } else if est_fichier(&chemin.join("vocab.json")) && est_fichier(&chemin.join("merges.txt")) {
            let vocab = fichier_json(&chemin.join("vocab.json"))?;
            let Some(objet) = vocab.as_object() else {
                return Err(refuse(refus("vocab.json is not a token map")));
            };
            plus_haut(objet.values().map(Value::as_f64).chain(ajoutes))
        } else {
            return Err(refuse(Probleme::new(Code::TokenizerSansVocabulaire)));
        };
        if vocabulaire < 1 {
            return Err(refuse(Probleme::new(Code::TokenizerVide)));
        }
        verrou(&self.connus).garder(cle, json!(vocabulaire));
        Ok((chemin, vocabulaire))
    }

    /// Un modèle gardé en dossier diffusers entier (`inspectPipeline`) : le dossier, et la pipeline qu'il nomme.
    fn lire_pipeline(entree: &Path, classe: Option<&str>) -> Result<(PathBuf, String), EchecFichier> {
        let mut chemin = chemin_reel(entree).map_err(du_systeme)?;
        if !fs::metadata(&chemin).map_err(du_systeme)?.is_dir() {
            if nom_de(&chemin.to_string_lossy()).to_lowercase() != "model_index.json" {
                return Err(refuse(Probleme::new(Code::ModeleChoisirDossier)));
            }
            chemin = chemin.parent().map(Path::to_path_buf).unwrap_or(chemin);
        }
        if !est_fichier(&chemin.join("model_index.json")) {
            return Err(refuse(Probleme::new(Code::ModeleIncomplet)));
        }
        let index = fichier_json(&chemin.join("model_index.json"))?;
        let Some(nommee) = index.get("_class_name").and_then(Value::as_str) else {
            return Err(refuse(Probleme::new(Code::ModeleSansPipeline)));
        };
        if let Some(classe) = classe
            && nommee != classe
        {
            return Err(refuse(
                Probleme::new(Code::ModeleAutrePipeline)
                    .avec("contient", nommee)
                    .avec("attendu", classe),
            ));
        }
        Ok((chemin, nommee.to_string()))
    }

    /// Le nombre de lignes de l'intégration des jetons d'un encodeur de texte (`encoderVocabulary`) : combien de
    /// jetons il comprend ; rien s'il ne le dit pas.
    pub fn vocabulaire_encodeur(&self, chemin: &Path) -> Result<Option<i64>, EchecFichier> {
        let cle = format!(
            "vocabulary|{}|{}",
            chemin.to_string_lossy(),
            empreinte_de(&[chemin.to_path_buf()])
        );
        if let Some(lu) = verrou(&self.connus).lire(&cle) {
            return Ok(lu.as_i64());
        }
        let entete = entete_brut(chemin)?;
        let lignes = entete.iter().find_map(|(cle, tenseur)| {
            let nom = cle.strip_suffix("embed_tokens.weight")?;
            if !(nom.is_empty() || nom.ends_with('.')) {
                return None;
            }
            let forme = tenseur.get("shape")?.as_array()?;
            if forme.len() != 2 {
                return None;
            }
            forme[0].as_i64()
        });
        verrou(&self.connus).garder(cle, lignes.map_or(Value::Null, Value::from));
        Ok(lignes)
    }

    /// Lit un fichier et vérifie qu'il est de la sorte déclarée (`inspect`) : un dossier diffusers, un dossier connu
    /// par un fichier, un tokenizer, ou des poids (leur en-tête, leurs tenseurs, la signature de la famille).
    fn inspecter(&self, fichier: Fichier) -> Result<Fichier, EchecFichier> {
        let Some(spec) = declaration(&self.familles, &fichier.family, &fichier.kind) else {
            return Err(refuse(refus("Unsupported asset kind or family")));
        };
        let nom_par_defaut = tronquer(nom_de(&fichier.path.to_string_lossy()), 120);
        let renomme = |fichier: &Fichier, chemin: &Path| {
            if fichier.name == nom_par_defaut {
                tronquer(nom_de(&chemin.to_string_lossy()), 120)
            } else {
                fichier.name.clone()
            }
        };
        match spec.get("format").and_then(Value::as_str) {
            Some("pipeline") => {
                let (chemin, classe) =
                    Self::lire_pipeline(&fichier.path, spec.get("pipelineClass").and_then(Value::as_str))?;
                return Ok(Fichier {
                    name: renomme(&fichier, &chemin),
                    path: chemin,
                    inspection: Some(json!({ "format": "pipeline", "className": classe })),
                    ..fichier
                });
            }
            // Le dossier d'un modèle qui n'est pas une pipeline diffusers (TRELLIS-image-large) : celui qui tient le
            // fichier par lequel on le connaît (`contains`). Le moteur vérifie les fichiers qu'il nomme.
            Some("folder") => {
                let chemin = chemin_reel(&fichier.path).map_err(du_systeme)?;
                let contient = spec.get("contains").and_then(Value::as_str).unwrap_or("undefined");
                let dossier = fs::metadata(&chemin).map_err(du_systeme)?.is_dir();
                if !dossier || !est_fichier(&chemin.join(contient)) {
                    return Err(refuse(Probleme::new(Code::DossierInattendu).avec("fichier", contient)));
                }
                return Ok(Fichier {
                    path: chemin,
                    inspection: Some(json!({ "format": "folder" })),
                    ..fichier
                });
            }
            Some("tokenizer") => {
                let (chemin, vocabulaire) = self.lire_tokenizer(&fichier.path)?;
                return Ok(Fichier {
                    name: renomme(&fichier, &chemin),
                    path: chemin,
                    inspection: Some(json!({ "format": "tokenizer", "vocabulary": vocabulaire })),
                    ..fichier
                });
            }
            Some(_) | None => {}
        }
        let chemin = chemin_reel(&fichier.path).map_err(du_systeme)?;
        let format = chemin
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let formats: Vec<&str> = match spec.get("formats") {
            Some(Value::Array(liste)) => liste.iter().filter_map(Value::as_str).collect(),
            Some(_) | None => vec!["safetensors"],
        };
        if !formats.contains(&format.as_str()) {
            return Err(refuse(refus(format!(
                "Unsupported file format .{format} for {} {}",
                fichier.family, fichier.kind
            ))));
        }
        // Un fichier lu avant et resté tel quel : son en-tête n'est pas relu.
        let cle = format!(
            "file|{}|{}|{}|{}",
            chemin.to_string_lossy(),
            fichier.family,
            fichier.kind,
            empreinte_de(std::slice::from_ref(&chemin))
        );
        if let Some(inspection) = verrou(&self.connus).lire(&cle) {
            return Ok(Fichier {
                path: chemin,
                inspection: Some(inspection),
                ..fichier
            });
        }
        let mut ouvert = fs::File::open(&chemin).map_err(du_systeme)?;
        let infos = ouvert.metadata().map_err(du_systeme)?;
        if !infos.is_file() || infos.len() < 10 {
            return Err(refuse(refus("Asset must be a regular model file")));
        }
        // Les fichiers pickle ne s'examinent pas sans risque ici ; le moteur les charge avec weights_only.
        if format != "safetensors" {
            return Ok(Fichier {
                path: chemin,
                inspection: Some(json!({ "format": format, "bytes": infos.len() })),
                ..fichier
            });
        }
        let entete = entete_verifie(&mut ouvert, infos.len())?;
        if !correspond(&entete, spec.get("signature")) {
            let quoi = spec.get("label").and_then(Value::as_str).unwrap_or(&fichier.kind);
            let famille = self
                .familles
                .manifestes
                .get(&fichier.family)
                .and_then(|m| m.get("label"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            let attendu = spec
                .get("note")
                .filter(|n| json::vrai(Some(n)))
                .and_then(Value::as_str)
                .map(|note| format!(" Attendu : {note}"))
                .unwrap_or_default();
            return Err(refuse(
                Probleme::new(Code::StructureInattendue)
                    .avec("quoi", quoi)
                    .avec("famille", famille)
                    .avec("attendu", attendu),
            ));
        }
        let tenseurs = entete.keys().filter(|cle| cle.as_str() != "__metadata__").count();
        let inspection = verrou(&self.connus).garder(
            cle,
            json!({ "format": "safetensors", "tensors": tenseurs, "bytes": infos.len() }),
        );
        Ok(Fichier {
            path: chemin,
            inspection: Some(inspection),
            ..fichier
        })
    }

    /// Le dossier de tokenizer qui va avec un encodeur de texte (`suggestTokenizer`) : ComfyUI les livre dans
    /// `<ComfyUI>/comfy/text_encoders/*_tokenizer`, à côté de `<ComfyUI>/models` ; ceux à côté de l'encodeur
    /// comptent aussi. Celui du vocabulaire le plus proche ; `accepte(dossier)` : s'il peut l'être.
    pub fn tokenizer_pour(
        &self,
        encodeur: &Path,
        autres: &[PathBuf],
        accepte: &dyn Fn(&Path) -> bool,
    ) -> Option<(PathBuf, i64, i64)> {
        let lignes = self.vocabulaire_encodeur(encodeur).ok().flatten().filter(|l| *l != 0)?;
        let mut candidats: Vec<PathBuf> = Vec::new();
        let mut ajouter = |chemin: PathBuf| {
            if !candidats.contains(&chemin) {
                candidats.push(chemin);
            }
        };
        autres.iter().cloned().for_each(&mut ajouter);
        let parent = encodeur.parent().map(Path::to_path_buf).unwrap_or_default();
        sous_dossiers(&parent).into_iter().for_each(&mut ajouter);
        let mut dossier = parent;
        for _ in 0..6 {
            let Some(au_dessus) = dossier.parent().map(Path::to_path_buf) else {
                break;
            };
            if nom_de(&dossier.to_string_lossy()).to_lowercase() == "models" {
                for tokenizer in sous_dossiers(&au_dessus.join("comfy").join("text_encoders")) {
                    if nom_de(&tokenizer.to_string_lossy())
                        .to_lowercase()
                        .contains("tokenizer")
                    {
                        ajouter(tokenizer);
                    }
                }
            }
            dossier = au_dessus;
        }
        let mut meilleur: Option<(PathBuf, i64, i64)> = None;
        for candidat in candidats {
            if !accepte(&candidat) {
                continue;
            }
            if let Ok((chemin, vocabulaire)) = self.lire_tokenizer(&candidat)
                && ecart_tokenizer(vocabulaire, Some(lignes)).is_none()
                && meilleur.as_ref().is_none_or(|(_, avant, _)| vocabulaire > *avant)
            {
                meilleur = Some((chemin, vocabulaire, lignes));
            }
        }
        meilleur
    }

    fn automatique(&self, chemin: &Path, sorte: &str, famille: &str) -> Result<Fichier, EchecFichier> {
        let entree = json!({ "path": chemin.to_string_lossy(), "kind": sorte, "family": famille });
        let fichier = fiche(&self.familles, &entree).map_err(refuse)?;
        let mut fichier = self.inspecter(fichier)?;
        fichier.automatique = true;
        Ok(fichier)
    }

    /// Le fichier qui tient lieu d'un composant qu'aucun workflow ne fixe, ou dont le fichier n'est pas là (`pick`) :
    /// dans le dossier des réglages pour cette sorte de fichier, celui dont la disposition est celle du composant,
    /// quel que soit son nom. Parmi plusieurs, le nom le plus proche de `voulu`, puis le premier par nom. Un tokenizer
    /// est celui du vocabulaire de l'encodeur. Jamais un fichier que Moodix livre pour un autre composant, ni un que
    /// sa famille distingue du sien (`fingerprint`). Rien n'est enregistré : le dossier décide à chaque fois.
    pub fn choisir(&self, sorte: &str, famille: &str, voulu: &str, encodeur: Option<&Path>) -> Option<Fichier> {
        let spec = declaration(&self.familles, famille, sorte)?;
        let dossiers: Vec<PathBuf> = self
            .dossiers(famille, sorte)
            .into_iter()
            .filter(|dossier| !dossier.as_os_str().is_empty())
            .collect();
        if dossiers.is_empty() {
            return None;
        }
        let livres = self.livres();
        let proprietaire = format!("{famille}|{sorte}");
        let sien = |chemin: &Path| {
            livres.as_ref().is_none_or(|livres| {
                livres
                    .get(&nom_de(&chemin.to_string_lossy()).to_lowercase())
                    .is_none_or(|pour| pour.contains(&proprietaire))
            })
        };
        if spec.get("format").and_then(Value::as_str) == Some("tokenizer") {
            let mut places = Vec::new();
            for dossier in &dossiers {
                places.push(dossier.clone());
                places.extend(sous_dossiers(dossier));
            }
            if let Some(encodeur) = encodeur {
                let (chemin, _, _) = self.tokenizer_pour(encodeur, &places, &sien)?;
                return self.automatique(&chemin, sorte, famille).ok();
            }
            let utilisables: Vec<Fichier> = places
                .iter()
                .filter(|place| sien(place))
                .filter_map(|place| self.automatique(place, sorte, famille).ok())
                .collect();
            return le_plus_proche(utilisables, voulu);
        }
        // Un dossier de modèle (diffusers) ou un fichier pickle en dit trop peu pour être distingué d'un autre : ceux-
        // là ne se trouvent que par leur nom (`trouver`).
        let signature = crate::workflows::liste_de(spec.get("signature"));
        if spec.get("format").and_then(Value::as_str) == Some("pipeline") || signature.is_empty() {
            return None;
        }
        let formats_permis = match spec.get("formats") {
            Some(Value::Array(liste)) => liste.iter().any(|f| f.as_str() == Some("safetensors")),
            Some(_) | None => true,
        };
        let mut vus: Vec<PathBuf> = Vec::new();
        for dossier in &dossiers {
            for fichier in fichiers_de(dossier) {
                if !vus.contains(&fichier) {
                    vus.push(fichier);
                }
            }
        }
        let mut convenables = Vec::new();
        for chemin in vus {
            let safetensors = chemin
                .extension()
                .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case("safetensors"));
            if !safetensors || !formats_permis || !sien(&chemin) {
                continue;
            }
            let Ok(infos) = fs::metadata(&chemin) else {
                continue;
            };
            let date = infos
                .modified()
                .ok()
                .and_then(|d| d.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_nanos());
            let cle = format!("{}|{}|{date}|{famille}|{sorte}", chemin.to_string_lossy(), infos.len());
            let connu = verrou(&self.convient).get(&cle).cloned();
            let convient = match connu {
                Some(convient) => convient,
                None => {
                    let trouve = self.automatique(&chemin, sorte, famille).ok().filter(|fichier| {
                        let empreinte = spec.get("fingerprint");
                        crate::workflows::liste_de(empreinte).is_empty()
                            || entete_brut(&fichier.path).is_ok_and(|entete| correspond(&entete, empreinte))
                    });
                    verrou(&self.convient).insert(cle, trouve.clone());
                    trouve
                }
            };
            convenables.extend(convient);
        }
        le_plus_proche(convenables, voulu)
    }

    /// Le premier `nom` (un fichier de poids, ou un dossier de tokenizer) dans une racine de recherche ou un dossier
    /// plus bas (`locate`). Trouvé avant dans les mêmes dossiers et toujours là : aucun dossier n'est relu.
    pub fn trouver(&self, nom: &str) -> Option<PathBuf> {
        let racines: Vec<PathBuf> = self.lieux.racines().iter().map(|r| chemin_net(r)).collect();
        let cle = json::ecrire(&json!([
            nom,
            racines.iter().map(|r| r.to_string_lossy()).collect::<Vec<_>>()
        ]));
        let avant = verrou(&self.trouves)
            .iter()
            .find(|(sienne, _)| *sienne == cle)
            .map(|(_, chemin)| chemin.clone());
        if let Some(avant) = avant {
            if fs::metadata(&avant).is_ok() {
                return Some(avant);
            }
            verrou(&self.trouves).retain(|(sienne, _)| *sienne != cle);
        }
        let trouve = chercher(nom, &racines)?;
        let mut trouves = verrou(&self.trouves);
        if trouves.len() >= TROUVES_MAX {
            trouves.remove(0);
        }
        trouves.push((cle, trouve.clone()));
        Some(trouve)
    }

    /// Enregistre un fichier (`register`) : vérifié par son en-tête ; choisir de nouveau le même fichier garde son
    /// identifiant, pour que les workflows qui le nomment restent stables.
    pub fn enregistrer(&self, demande: &AEnregistrer) -> Result<Fichier, EchecFichier> {
        let mut entree = Map::new();
        if let Some(id) = &demande.id {
            entree.insert("id".into(), json!(id));
        }
        if let Some(nom) = &demande.name {
            entree.insert("name".into(), json!(nom));
        }
        entree.insert("path".into(), json!(demande.path));
        entree.insert("kind".into(), json!(demande.kind));
        entree.insert("family".into(), json!(demande.family));
        self.enregistrer_valeur(&Value::Object(entree))
    }

    /// `register(input)` d'une demande telle que la page l'envoie.
    pub fn enregistrer_valeur(&self, entree: &Value) -> Result<Fichier, EchecFichier> {
        let fichier = fiche(&self.familles, entree).map_err(refuse)?;
        let mut fichier = self.inspecter(fichier)?;
        let mut entrees = verrou(&self.entrees);
        if entrees.illisible {
            return Err(refuse(Self::illisible()));
        }
        let sans_id = entree.get("id").is_none_or(Value::is_null);
        if sans_id
            && let Some(existant) = entrees.liste.iter().find(|autre| {
                autre.path == fichier.path && autre.kind == fichier.kind && autre.family == fichier.family
            })
        {
            fichier.id = existant.id.clone();
            if entree.get("name").is_none() {
                fichier.name = existant.name.clone();
            }
        }
        let mut liste = entrees.liste.clone();
        match liste.iter().position(|autre| autre.id == fichier.id) {
            Some(rang) => liste[rang] = fichier.clone(),
            None => liste.push(fichier.clone()),
        }
        let assets: Vec<Value> = liste
            .iter()
            .map(Fichier::en_valeur)
            .chain(entrees.ecartees.iter().cloned())
            .collect();
        (self.ecrire)(&json!({ "schemaVersion": 1, "assets": assets })).map_err(refuse)?;
        entrees.liste = liste;
        Ok(fichier)
    }

    /// Le fichier d'un identifiant pour un composant (`resolve`) : celui enregistré, vérifié ; un workflow partagé
    /// dont l'identifiant n'est pas d'ici, par le nom de son fichier ; sinon, sauf un LoRA, celui du dossier des
    /// réglages qui convient. Un fichier qui a quitté sa place est cherché sous le même nom, puis dans le dossier.
    pub fn resoudre(&self, id: &str, demande: DemandeFichier<'_>) -> Result<Fichier, EchecFichier> {
        let DemandeFichier {
            sorte,
            famille,
            fichier,
            encodeur,
        } = demande;
        let lora = est_un_lora(&self.familles, famille, sorte);
        let fichier_enregistre = match self.lire(id) {
            Ok(enregistre) => enregistre,
            Err(erreur) => {
                // Un workflow partagé : son identifiant n'est pas enregistré ici, mais son fichier peut l'être.
                if let Some(chemin) = fichier.filter(|f| !f.is_empty()).and_then(|f| self.trouver(f)) {
                    return self.enregistrer(&AEnregistrer {
                        id: Some(id.to_string()),
                        name: None,
                        path: chemin.to_string_lossy().into_owned(),
                        kind: sorte.to_string(),
                        family: famille.to_string(),
                    });
                }
                // Pas sous ce nom non plus : le fichier du dossier des réglages qui convient au composant.
                let choisi = (!lora)
                    .then(|| self.choisir(sorte, famille, fichier.unwrap_or_default(), encodeur))
                    .flatten();
                return choisi.ok_or_else(|| {
                    if erreur.texte().ends_with("not found") {
                        absent(erreur)
                    } else {
                        refuse(erreur)
                    }
                });
            }
        };
        if fichier_enregistre.kind != sorte {
            return Err(refuse(refus(format!(
                "Asset {id} has incompatible kind; expected {sorte}"
            ))));
        }
        if fichier_enregistre.family != famille {
            return Err(refuse(refus(format!(
                "Asset {id} has incompatible family; expected {famille}"
            ))));
        }
        let chemin_enregistre = fichier_enregistre.path.clone();
        match self.inspecter(fichier_enregistre.clone()) {
            Ok(inspecte) => Ok(inspecte),
            Err(EchecFichier::Refuse(probleme)) => Err(EchecFichier::Refuse(probleme)),
            Err(EchecFichier::Absent(probleme)) => {
                // Le fichier choisi a quitté sa place : déplacé avec le reste d'une bibliothèque, sous le même nom
                // dans les dossiers en usage, c'est le même fichier.
                let nom = fichier
                    .map(str::to_string)
                    .unwrap_or_else(|| nom_de(&chemin_enregistre.to_string_lossy()).to_string());
                if let Some(deplace) = self.trouver(&nom)
                    && let Ok(mut inspecte) = self.inspecter(Fichier {
                        path: deplace,
                        ..fichier_enregistre
                    })
                {
                    inspecte.automatique = true;
                    return Ok(inspecte);
                }
                let choisi = (!lora).then(|| self.choisir(sorte, famille, &nom, encodeur)).flatten();
                choisi.ok_or(EchecFichier::Absent(probleme))
            }
        }
    }
}

/// Le premier `nom` sous une racine, ou dans un de ses dossiers (`#search`).
fn chercher(nom: &str, racines: &[PathBuf]) -> Option<PathBuf> {
    let mut vues: Vec<PathBuf> = Vec::new();
    for racine in racines {
        if racine.as_os_str().is_empty() {
            continue;
        }
        let nette = chemin_net(racine);
        if vues.contains(&nette) {
            continue;
        }
        vues.push(nette);
        let Ok(entrees) = fs::read_dir(racine) else {
            continue;
        };
        let mut candidats = vec![racine.join(nom)];
        candidats.extend(
            entrees
                .filter_map(Result::ok)
                .filter(|entree| entree.file_type().is_ok_and(|genre| genre.is_dir()))
                .map(|entree| entree.path().join(nom)),
        );
        if let Some(trouve) = candidats.into_iter().find(|candidat| fs::metadata(candidat).is_ok()) {
            return Some(trouve);
        }
    }
    None
}

/// L'en-tête JSON d'un safetensors, sans autre vérification que sa taille (`safetensorsHeader`).
fn entete_brut(chemin: &Path) -> Result<Map<String, Value>, EchecFichier> {
    let mut fichier = fs::File::open(chemin).map_err(du_systeme)?;
    let mut prefixe = [0_u8; 8];
    fichier.read_exact(&mut prefixe).map_err(du_systeme)?;
    let longueur = u64::from_le_bytes(prefixe);
    if !(2..=ENTETE_MAX).contains(&longueur) {
        return Err(refuse(refus("Invalid safetensors header size")));
    }
    let mut octets = vec![0_u8; longueur as usize];
    fichier.read_exact(&mut octets).map_err(du_systeme)?;
    match json::lire(&octets).map(json::normaliser) {
        Ok(Value::Object(objet)) => Ok(objet),
        Ok(_) | Err(_) => Err(refuse(refus("Invalid safetensors header JSON"))),
    }
}

/// L'en-tête d'un safetensors, chaque tenseur vérifié : type, forme, place dans le fichier, sans recouvrement.
fn entete_verifie(fichier: &mut fs::File, taille: u64) -> Result<Map<String, Value>, EchecFichier> {
    let mut prefixe = [0_u8; 8];
    fichier.seek(SeekFrom::Start(0)).map_err(du_systeme)?;
    fichier.read_exact(&mut prefixe).map_err(du_systeme)?;
    let longueur = u64::from_le_bytes(prefixe);
    if !(2..=ENTETE_MAX).contains(&longueur) || longueur > taille.saturating_sub(8) {
        return Err(refuse(refus("Invalid safetensors header size")));
    }
    let mut octets = Vec::with_capacity(longueur as usize);
    fichier.take(longueur).read_to_end(&mut octets).map_err(du_systeme)?;
    if octets.len() as u64 != longueur {
        return Err(refuse(refus("Incomplete safetensors header")));
    }
    let entete = match json::lire(&octets).map(json::normaliser) {
        Ok(Value::Object(objet)) => objet,
        Ok(_) => return Err(refuse(refus("Invalid safetensors header"))),
        Err(_) => return Err(refuse(refus("Invalid safetensors header JSON"))),
    };
    let tenseurs: Vec<(&String, &Value)> = entete
        .iter()
        .filter(|(cle, _)| cle.as_str() != "__metadata__")
        .collect();
    if tenseurs.is_empty() {
        return Err(refuse(refus("Safetensors header contains no tensors")));
    }
    let entier_positif = |v: &Value| json::entier(Some(v)).filter(|n| *n >= 0);
    let fin_des_donnees = taille - 8 - longueur;
    let mut intervalles = Vec::new();
    for (cle, tenseur) in tenseurs {
        let genre = tenseur
            .get("dtype")
            .and_then(Value::as_str)
            .and_then(octets_par_element);
        let forme = tenseur.get("shape").and_then(Value::as_array);
        let places = tenseur.get("data_offsets").and_then(Value::as_array);
        let bon = !cle.is_empty()
            && tenseur.is_object()
            && genre.is_some()
            && forme.is_some_and(|forme| forme.len() <= 16 && forme.iter().all(|v| entier_positif(v).is_some()))
            && places.is_some_and(|places| places.len() == 2 && places.iter().all(|v| entier_positif(v).is_some()));
        let (Some(genre), Some(forme), Some(places), true) = (genre, forme, places, bon) else {
            return Err(refuse(refus(format!("Invalid safetensors header tensor: {cle}"))));
        };
        let debut = entier_positif(&places[0]).unwrap_or(0) as u64;
        let fin = entier_positif(&places[1]).unwrap_or(0) as u64;
        let attendu = forme.iter().try_fold(genre, |produit, v| {
            produit.checked_mul(entier_positif(v).unwrap_or(0) as u128)
        });
        if fin < debut || fin > fin_des_donnees || Some(u128::from(fin - debut)) != attendu {
            return Err(refuse(refus(format!(
                "Invalid safetensors tensor offsets or size: {cle}"
            ))));
        }
        if fin > debut {
            intervalles.push((debut, fin));
        }
    }
    intervalles.sort_by_key(|(debut, _)| *debut);
    if intervalles.windows(2).any(|paire| paire[1].0 < paire[0].1) {
        return Err(refuse(refus("Overlapping safetensors tensor offsets")));
    }
    Ok(entete)
}

/// Le fichier d'une version d'un modèle téléchargée seule (`version-<24 chiffres>`, `exactVersions`) : trouvé par son
/// nom seulement. Aucun autre fichier du modèle n'en tient lieu : avec un là, cette version n'était jamais proposée.
pub fn est_une_version_seule(id: &str) -> bool {
    id.strip_prefix("version-").is_some_and(|reste| {
        reste.len() == 24 && reste.bytes().all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o))
    })
}

impl crate::telechargements::RegistreFichiers for Registre {
    fn absent(&self, workflow: &Workflow, role: &str, asset: &str, fichier: &str) -> bool {
        if est_une_version_seule(asset) {
            return self.trouver(fichier).is_none();
        }
        let famille = workflow.pipeline();
        // Le tokenizer que ComfyUI livre hors de ses modèles se trouve depuis l'encodeur, ici comme à la création : dit
        // absent, il se téléchargeait encore, et un modèle entièrement là passait pour ne pas y être.
        let encodeur = declaration(&self.familles, famille, role)
            .and_then(|spec| spec.get("vocabularyOf")?.as_str())
            .and_then(|sorte| {
                let composant = workflow.composant(sorte)?;
                let texte = |cle: &str| composant.get(cle).and_then(Value::as_str);
                let demande = DemandeFichier {
                    sorte,
                    famille,
                    fichier: texte("file"),
                    encodeur: None,
                };
                self.resoudre(texte("asset")?, demande).ok()
            });
        let demande = DemandeFichier {
            sorte: role,
            famille,
            fichier: Some(fichier),
            encodeur: encodeur.as_ref().map(|trouve| trouve.path.as_path()),
        };
        match self.resoudre(asset, demande) {
            Ok(_) | Err(EchecFichier::Refuse(_)) => false,
            Err(EchecFichier::Absent(_)) => true,
        }
    }

    fn enregistrer(&self, id: &str, chemin: &Path, role: &str, famille: &str) -> Result<(), Probleme> {
        Registre::enregistrer(
            self,
            &AEnregistrer {
                id: Some(id.to_string()),
                name: None,
                path: chemin.to_string_lossy().into_owned(),
                kind: role.to_string(),
                family: famille.to_string(),
            },
        )
        .map(|_| ())
        .map_err(EchecFichier::en_probleme)
    }
}

impl Fichiers for Registre {
    fn resoudre(&self, id: &str, demande: DemandeFichier<'_>) -> Result<Trouve, EchecFichier> {
        Registre::resoudre(self, id, demande).map(|fichier| fichier.trouve())
    }

    fn choisir(&self, sorte: &str, famille: &str, encodeur: Option<&Path>) -> Option<Trouve> {
        Registre::choisir(self, sorte, famille, "", encodeur).map(|fichier| fichier.trouve())
    }

    fn vocabulaire_encodeur(&self, chemin: &Path) -> Option<i64> {
        Registre::vocabulaire_encodeur(self, chemin).ok().flatten()
    }
}

#[cfg(test)]
mod essais;
