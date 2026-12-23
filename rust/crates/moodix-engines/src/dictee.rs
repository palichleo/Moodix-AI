//! La dictée (lib/dictation.mjs) : ce qui est dit au micro, écrit par Qwen3-ASR 1.7B (Alibaba, Apache-2.0) qu'un
//! llama-server à elle fait tourner, à part de celui du chat. Mesuré le 26/11 sur 100 phrases françaises : 4 % des
//! mots faux, une phrase de 9 s écrite en 2,1 s au processeur seul, en 0,3 s sur la carte.
//!
//! - Au processeur, elle tourne sur le llama.cpp que Moodix a installé pour le chat (`builds::au_processeur`), la carte
//!   cachée. Sans lui, ou s'il ne sait pas la servir, sur un build officiel à elle (`engines/dictation`), téléchargé avec le
//!   modèle : le moteur du chat n'est jamais changé pour elle. Sur la carte, sur le build le plus récent du chat fait
//!   pour une carte ; sans lui, « Carte graphique » dit où l'installer.
//! - Ses deux fichiers vont dans `dictation` du dossier des modèles (repris, vérifiés).
//! - Démarrée au clic sur le micro (`chauffer`), pendant que l'utilisateur parle ; arrêtée cinq minutes après la
//!   dernière dictée. Sur la carte, elle la rend à une création comme le modèle de chat (`ceder`), sauf prête : elle y
//!   reste (une phrase dite pendant la création est écrite en 0,2 s).
//! - Le son ne quitte jamais l'ordinateur et n'est gardé nulle part : le WAV va de la page au moteur en mémoire.
//! - Pendant qu'on parle, un aperçu des mots (`direct`) : il passe après tout le reste, et le texte gardé reste celui
//!   du passage sur tout le son.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use futures_util::future::BoxFuture;
use moodix_core::file::{Genre, Lieu};
use moodix_core::{Annulation, Code, Probleme};
use moodix_models::llama::Builds;
use serde_json::{Value, json};

use crate::builds::{Build, Genres, au_processeur, build_dans};
use crate::etat::EtatModele;
use crate::llama::{Lancement, Moteur};
use crate::telechargement::{Catalogue, Telechargements, present};

mod accord;
pub mod allure;
pub mod automatique;
mod coupe;
pub mod direct;

pub const MODELE: &str = "Qwen3-ASR-1.7B-Q8_0.gguf";
pub const PROJECTEUR: &str = "mmproj-Qwen3-ASR-1.7B-BF16.gguf";
const LANGUES: [&str; 3] = ["fr", "en", "auto"];
const PLACES: [&str; 3] = ["auto", "cpu", "gpu"];
/// Les noms des modèles et des LoRA s'ajoutent d'eux-mêmes à ces mots.
pub const MOTS_PAR_DEFAUT: &str = "Moodix, Moodix AI, LoRA, prompt, 4K";
pub const SECONDES_MAX: f64 = 120.0;
/// PCM 16 bits, mono, 16 kHz : 32 000 octets par seconde, la place de l'en-tête et une seconde de plus.
pub const OCTETS_MAX: usize = 4096 + 32000 * (SECONDES_MAX as usize + 1);
/// Deux minutes de parole font quelque 1 500 jetons de son et 600 de texte ; les 64 K que llama.cpp prend par défaut
/// gardaient 7 Go pour rien.
const CONTEXTE: u32 = 4096;
pub const REPOS: Duration = Duration::from_secs(300);
/// Les mots viennent en tête de ce que le moteur lit : quelques dizaines, pas un dictionnaire.
const VOCABULAIRE: usize = 400;
/// Le temps qu'une dictée est attendue : deux minutes de parole s'écrivent en 30 s environ au processeur.
const REPONSE: Duration = Duration::from_secs(180);

/// Les fils qui écrivent, un mot après l'autre : 8, ou la moitié de ce que le processeur fait tourner à la fois
/// quand c'est moins. Ni plus ni moins n'écrit plus vite (mesuré le 26/11 : la mémoire donne le pas).
pub fn fils(nombre: usize) -> u32 {
    u32::try_from((nombre / 2).clamp(1, 8)).unwrap_or(1)
}

/// Les fils qui lisent ce que le moteur reçoit : sept dixièmes de ce que le processeur fait tourner à la fois
/// (mesuré le 26/11 : 14 sur 20 lisent 15 % plus vite que 8).
pub fn fils_de_lecture(nombre: usize) -> u32 {
    let septieme = u32::try_from((nombre as f64 * 0.7).round() as usize).unwrap_or(1);
    fils(nombre).max(septieme)
}

fn processeurs() -> usize {
    std::thread::available_parallelism().map_or(1, usize::from)
}

/// Les réglages (Paramètres › Moodix AI › Dictée).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reglages {
    pub langue: String,
    pub place: String,
    pub mots: String,
}

impl Default for Reglages {
    fn default() -> Self {
        Reglages {
            langue: "fr".into(),
            place: "auto".into(),
            mots: MOTS_PAR_DEFAUT.into(),
        }
    }
}

impl Reglages {
    /// Les réglages reçus, ce qui n'en est pas pris de `base` (`dictationSettings`).
    pub fn depuis(entree: &Value, base: &Reglages) -> Reglages {
        let texte = |cle: &str| entree.get(cle).and_then(Value::as_str);
        Reglages {
            langue: texte("language")
                .filter(|langue| LANGUES.contains(langue))
                .map_or_else(|| base.langue.clone(), String::from),
            place: texte("place")
                .filter(|place| PLACES.contains(place))
                .map_or_else(|| base.place.clone(), String::from),
            mots: texte("words").map_or_else(
                || base.mots.clone(),
                |mots| crate::texte::debut(&mots.replace(['\0', '\r'], ""), 2000),
            ),
        }
    }

    pub fn en_json(&self) -> Value {
        json!({ "language": self.langue, "place": self.place, "words": self.mots })
    }
}

/// Un nom tel qu'il se dit : le nom d'un fichier de LoRA sans ses dossiers ni son extension, ses « _ » en espaces.
fn dit(nom: &str) -> String {
    let dernier = nom.rsplit(['\\', '/']).next().unwrap_or(nom);
    let sans = if dernier.to_ascii_lowercase().ends_with(".safetensors") {
        &dernier[..dernier.len() - ".safetensors".len()]
    } else {
        dernier
    };
    let mut sortie = String::new();
    let mut avant = false;
    for caractere in sans.chars() {
        if caractere == '_' {
            if !avant {
                sortie.push(' ');
            }
            avant = true;
        } else {
            sortie.push(caractere);
            avant = false;
        }
    }
    sortie
}

/// Les mots que le modèle doit attendre (`vocabulary`) : ceux de l'utilisateur d'abord, puis les noms donnés, chacun
/// une fois quelle que soit sa casse, dans 400 caractères. Mesuré : 4,28 % de mots faux sans eux, 2,33 % avec.
pub fn vocabulaire(mots: &str, noms: &[String]) -> String {
    let mut vus: Vec<String> = Vec::new();
    let mut gardes: Vec<String> = Vec::new();
    let mut longueur = 0usize;
    let donnes = mots
        .split([',', ';', '\n'])
        .map(String::from)
        .chain(noms.iter().map(|nom| dit(nom)));
    for brut in donnes {
        let mot = brut.split_whitespace().collect::<Vec<_>>().join(" ");
        let unites = mot.encode_utf16().count();
        // Un fichier nommé par une empreinte ou un nombre ne dit rien à écouter.
        let empreinte = mot.len() >= 12 && mot.bytes().all(|o| o.is_ascii_hexdigit());
        if mot.is_empty() || unites > 40 || !mot.chars().any(char::is_alphabetic) || empreinte {
            continue;
        }
        let cle = mot.to_lowercase();
        if vus.contains(&cle) {
            continue;
        }
        let ajout = if gardes.is_empty() { 0 } else { 2 } + unites;
        if longueur + ajout > VOCABULAIRE {
            break;
        }
        vus.push(cle);
        gardes.push(mot);
        longueur += ajout;
    }
    gardes.join(", ")
}

/// Ce que le moteur a écrit, tel que le champ le prend (les marques de Qwen3-ASR ôtées).
fn texte_propre(texte: &str) -> String {
    let mut reste = texte.trim_start();
    // `split_at_checked` : un « é » peut tomber à cheval sur la coupe, et la dictée s'arrêtait net.
    if let Some((tete, apres)) = reste.split_at_checked(8)
        && tete.eq_ignore_ascii_case("language")
        && apres.starts_with(char::is_whitespace)
    {
        let apres = apres.trim_start();
        let langue = apres.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(apres.len());
        let suite = apres[langue..].trim_start();
        if langue > 0
            && let Some((marque, dit)) = suite.split_at_checked(10)
            && marque.eq_ignore_ascii_case("<asr_text>")
        {
            reste = dit;
        }
    }
    let sans = remplacer_sans_casse(&remplacer_sans_casse(reste, "<asr_text>"), "</asr_text>");
    sans.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn remplacer_sans_casse(texte: &str, motif: &str) -> String {
    let bas = texte.to_ascii_lowercase();
    let mut sortie = String::new();
    let mut position = 0;
    while let Some(trouve) = bas[position..].find(motif) {
        sortie.push_str(&texte[position..position + trouve]);
        position += trouve + motif.len();
    }
    sortie.push_str(&texte[position..]);
    sortie
}

/// Les langues écrites en lettres latines : un signe d'une autre écriture dans leur dictée n'est pas de l'utilisateur.
const LATINES: [&str; 7] = ["fr", "en", "es", "de", "it", "pt", "nl"];

/// « 嗯。 » en tête de ses mots français : les signes du chinois, du japonais et du coréen ôtés.
pub fn latin_seul(texte: &str) -> String {
    let asiatique = |c: char| {
        matches!(c as u32,
            0x2E80..=0x2FDF | 0x3005 | 0x3007 | 0x3021..=0x3029 | 0x3038..=0x303B | 0x3040..=0x30FF | 0x3131..=0x318F
            | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xA960..=0xA97F | 0xAC00..=0xD7FF | 0xF900..=0xFAFF
            | 0xFF66..=0xFFDC | 0x1100..=0x11FF | 0x20000..=0x3FFFF | 0x31F0..=0x31FF | 0x1B000..=0x1B16F)
    };
    let ponctuation = |c: char| matches!(c, '。' | '、' | '，' | '！' | '？') || c.is_whitespace();
    let mut sortie = String::new();
    let mut caracteres = texte.chars().peekable();
    while let Some(c) = caracteres.next() {
        if asiatique(c) {
            while caracteres.peek().is_some_and(|suivant| asiatique(*suivant)) {
                caracteres.next();
            }
            while caracteres.peek().is_some_and(|suivant| ponctuation(*suivant)) {
                caracteres.next();
            }
            sortie.push(' ');
        } else {
            sortie.push(c);
        }
    }
    sortie.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Où son moteur tourne une fois démarré.
#[derive(Debug, Clone, PartialEq, Eq)]
struct EnMarche {
    place: &'static str,
    moteur: PathBuf,
}

#[derive(Debug, Clone, PartialEq)]
enum Travail {
    Repos,
    EnCours {
        modele: bool,
        octets_moteur: u64,
        octets_modele: u64,
    },
    Fait,
    Arrete,
    Echec(String),
}

/// Ce que le serveur donne à la dictée.
pub struct Options {
    pub donnees: PathBuf,
    /// Le dossier des modèles, tel qu'il est maintenant (celui des réglages de la génération).
    pub modeles: Arc<dyn Fn() -> PathBuf + Send + Sync>,
    /// Le dossier des modèles d'avant, où une ancienne version a pu mettre ses fichiers.
    pub modeles_d_avant: Option<PathBuf>,
    pub catalogue: Arc<Catalogue>,
    /// Les builds du chat : un fait pour une carte fait tourner la dictée sur elle.
    pub builds_du_chat: PathBuf,
    pub builds: Arc<Builds>,
    /// Les noms des modèles et des LoRA, ajoutés aux mots de l'utilisateur.
    pub noms: Arc<dyn Fn() -> BoxFuture<'static, Vec<String>> + Send + Sync>,
    /// Une création tient la carte de la dictée : une dictée commencée pendant elle tourne sur le processeur.
    pub carte_occupee: Arc<dyn Fn() -> bool + Send + Sync>,
    /// Ce qui travaille pendant qu'on dicte : l'aperçu s'espace, ou attend.
    pub voisin: Arc<dyn Fn() -> allure::Voisin + Send + Sync>,
    /// Où le bloc des cartes la met quand elle y est choisie à la main (`cpu`, `gpu`), demandé à chaque démarrage ;
    /// rien : son « Où » décide.
    pub ou: Arc<dyn Fn() -> BoxFuture<'static, Option<&'static str>> + Send + Sync>,
    /// Pour « Automatique » ; rien (hors du serveur) : le processeur.
    pub automatique: Option<automatique::Cartes>,
    pub moteur: Arc<Moteur>,
    pub repos: Duration,
    /// Sa place dans la file de travail (rien : hors du serveur, dans les essais du moteur seul).
    pub file: Option<crate::place::DansLaFile>,
}

pub struct Dictee {
    options: Options,
    telechargements: Telechargements,
    etat: Mutex<Interne>,
    /// Une chose à la fois : le moteur démarre une fois, les dictées s'écrivent l'une après l'autre.
    file: tokio::sync::Mutex<()>,
    /// Ce qui attend cette file passe avant l'aperçu.
    priorite: allure::Priorite,
    ecrivant: AtomicUsize,
    repos: AtomicU64,
    fermee: Annulation,
    annulation_telechargement: Mutex<Annulation>,
}

struct Interne {
    reglages: Reglages,
    travail: Travail,
    en_marche: Option<EnMarche>,
    echec: String,
    note: String,
    carte_refusee: bool,
    /// Personne n'a choisi sa place : elle prend celle qu'on lui laisse (`automatique`).
    automatique: bool,
    /// Chargée sur la carte pendant qu'une création l'attendait : elle la lui laisse ensuite.
    chargee_sous_attente: bool,
    noms: Option<(Instant, Vec<String>)>,
    apercu: direct::Retenu,
    /// Les fois de suite où chaque build n'a pas su la servir.
    echecs: HashMap<PathBuf, u32>,
}

/// Après deux échecs de suite, ce n'est plus un hasard (la mémoire prise un instant) : ce build n'est plus essayé.
const ECHECS: u32 = 2;

impl Dictee {
    pub fn new(options: Options) -> Arc<Self> {
        let telechargements = Telechargements::new(options.catalogue.clone());
        Arc::new(Dictee {
            options,
            telechargements,
            etat: Mutex::new(Interne {
                reglages: Reglages::default(),
                travail: Travail::Repos,
                en_marche: None,
                echec: String::new(),
                note: String::new(),
                carte_refusee: false,
                chargee_sous_attente: false,
                automatique: false,
                noms: None,
                apercu: direct::Retenu::default(),
                echecs: HashMap::new(),
            }),
            file: tokio::sync::Mutex::new(()),
            priorite: allure::Priorite::default(),
            ecrivant: AtomicUsize::new(0),
            repos: AtomicU64::new(0),
            fermee: Annulation::new(),
            annulation_telechargement: Mutex::new(Annulation::new()),
        })
    }

    fn interne(&self) -> MutexGuard<'_, Interne> {
        self.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn moteur(&self) -> &Arc<Moteur> {
        &self.options.moteur
    }

    /// Son tour de la file, avant l'aperçu : celui qui s'écrit s'arrête.
    async fn tour(&self) -> tokio::sync::MutexGuard<'_, ()> {
        let _attente = self.priorite.demander();
        self.file.lock().await
    }

    /// Les réglages gardés, relus au lancement.
    pub fn charger(&self, garde: Option<&Value>) {
        self.interne().reglages = garde.map_or_else(Reglages::default, |valeur| {
            Reglages::depuis(valeur, &Reglages::default())
        });
    }

    pub fn reglages(&self) -> Reglages {
        self.interne().reglages.clone()
    }

    /// Une dictée s'écrit : ce qu'une relance ou une mise à jour couperait.
    pub fn occupee(&self) -> bool {
        self.ecrivant.load(Ordering::SeqCst) > 0
    }

    /// Sa place une fois démarrée : `cpu`, `gpu`, ou rien.
    pub fn place(&self) -> Option<&'static str> {
        self.interne().en_marche.as_ref().map(|marche| marche.place)
    }

    /// Le dossier de ses fichiers : celui du dossier des modèles, sauf si son modèle n'est encore que dans celui
    /// d'avant.
    pub fn dossier(&self) -> PathBuf {
        let choisi = (self.options.modeles)().join("dictation");
        if let Some(avant) = self
            .options
            .modeles_d_avant
            .as_ref()
            .map(|avant| avant.join("dictation"))
            && avant != choisi
            && !choisi.join(MODELE).exists()
            && avant.join(MODELE).exists()
        {
            return avant;
        }
        choisi
    }

    fn fichiers(&self) -> Vec<(&'static str, u64, bool)> {
        let dossier = self.dossier();
        [MODELE, PROJECTEUR]
            .into_iter()
            .map(|fichier| {
                let taille = self.options.catalogue.taille(fichier);
                (fichier, taille, present(&dossier, fichier, taille))
            })
            .collect()
    }

    /// Les builds qui peuvent la faire tourner au processeur, dans l'ordre où les essayer : un build qui n'a pas su le
    /// faire passe après les autres, puis n'est plus essayé. Rien, et il faut lui en télécharger un.
    fn au_processeur(&self) -> Vec<Build> {
        let mut builds = au_processeur(&self.options.builds_du_chat, self.options.builds.racine());
        let interne = self.interne();
        let echecs = |build: &Build| interne.echecs.get(&build.chemin).copied().unwrap_or(0);
        builds.retain(|build| echecs(build) < ECHECS || self.a_part(&build.chemin));
        builds.sort_by_key(echecs);
        builds
    }

    /// Ce moteur est-il la copie téléchargée pour elle ?
    fn a_part(&self, moteur: &Path) -> bool {
        moteur.starts_with(self.options.builds.racine())
    }

    /// Le llama-server qui la fait tourner à l'instant.
    pub fn moteur_en_marche(&self) -> Option<PathBuf> {
        self.interne().en_marche.as_ref().map(|marche| marche.moteur.clone())
    }

    /// La taille de ses fichiers.
    fn octets(&self) -> u64 {
        self.fichiers().iter().map(|(_, taille, _)| taille).sum()
    }

    fn sur_la_carte(&self) -> Option<Build> {
        // Un Mac a un seul build, qui tourne aussi sur sa carte.
        if cfg!(target_os = "macos") {
            return if cfg!(target_arch = "aarch64") {
                build_dans(self.options.builds.racine(), Genres::Metal)
            } else {
                None
            };
        }
        build_dans(&self.options.builds_du_chat, Genres::Carte)
    }

    /// Ce que `/api/dictation` dit.
    pub fn etat(&self) -> Value {
        let fichiers = self.fichiers();
        let (processeur, carte) = (self.au_processeur().into_iter().next(), self.sur_la_carte());
        let a_part = self.options.builds.racine().is_dir();
        let licence = self.options.catalogue.source(MODELE).and_then(|source| source.licence);
        let interne = self.interne();
        json!({
            "installed": fichiers.iter().all(|(_, _, la)| *la) && processeur.is_some(),
            "model": {
                "name": "Qwen3-ASR 1.7B",
                "bytes": fichiers.iter().map(|(_, taille, _)| taille).sum::<u64>(),
                "left": fichiers.iter().filter(|(_, _, la)| !la).map(|(_, taille, _)| taille).sum::<u64>(),
                "license": licence.map_or(Value::Null, |(nom, adresse)| json!({ "name": nom, "url": adresse })),
            },
            "job": self.vue_du_travail(&interne.travail),
            "engine": {
                "state": self.options.moteur.etat_seul(),
                "place": interne.en_marche.as_ref().map(|marche| marche.place),
                // Sa carte, quand il y en a plusieurs.
                "card": self.options.moteur.pose().and_then(|pose| pose.cartes).and_then(|cartes| cartes.into_iter().next()),
                "error": interne.echec,
                "note": interne.note,
                "build": processeur.map(|build| build.tag).unwrap_or_default(),
                // Sa copie de llama.cpp, que « Retirer » efface avec son modèle.
                "own": a_part,
            },
            "settings": interne.reglages.en_json(),
            "card": match carte {
                Some(carte) => json!({ "available": true, "label": etiquette(&carte.genre) }),
                None => json!({ "available": false, "reason": Probleme::new(Code::DicteeSansCarte).texte() }),
            },
            "maxSeconds": SECONDES_MAX as u64,
        })
    }

    /// Le téléchargement tel que la page le montre : une barre, le moteur de la dictée et son modèle ensemble.
    fn vue_du_travail(&self, travail: &Travail) -> Value {
        match travail {
            Travail::Repos => json!({ "state": "idle", "error": "" }),
            Travail::Fait => json!({ "state": "done", "error": "" }),
            Travail::Arrete => json!({ "state": "cancelled", "error": "" }),
            Travail::Echec(erreur) => json!({ "state": "error", "error": erreur }),
            Travail::EnCours {
                modele: false,
                octets_modele,
                ..
            } => {
                let build = self.options.builds.etat();
                let total = build["total"].as_u64().unwrap_or(0);
                let recus = match build["state"].as_str() {
                    Some("downloading") => build["received"].as_u64().unwrap_or(0),
                    Some("checking") => 0,
                    Some(_) | None => total,
                };
                json!({
                    "state": "running",
                    "received": recus,
                    "total": total + octets_modele,
                    "current": build["step"].as_str().unwrap_or(""),
                })
            }
            Travail::EnCours {
                modele: true,
                octets_moteur,
                octets_modele,
            } => {
                let modele = self.telechargements.etat();
                let total = modele["total"]
                    .as_u64()
                    .filter(|total| *total > 0)
                    .unwrap_or(*octets_modele);
                json!({
                    "state": "running",
                    "received": octets_moteur + modele["received"].as_u64().unwrap_or(0),
                    "total": octets_moteur + total,
                    "current": modele["current"].as_str().unwrap_or(""),
                })
            }
        }
    }

    /// Télécharge ce qui manque : un build de llama.cpp si aucun ne peut la servir, puis les fichiers de son modèle.
    pub fn telecharger(self: &Arc<Self>) -> Result<Value, Probleme> {
        let octets_modele: u64 = self
            .fichiers()
            .iter()
            .filter(|(_, _, la)| !la)
            .map(|(_, taille, _)| taille)
            .sum();
        {
            let mut interne = self.interne();
            if matches!(interne.travail, Travail::EnCours { .. }) {
                return Err(Probleme::new(Code::DicteeDejaTelechargee));
            }
            interne.travail = Travail::EnCours {
                modele: false,
                octets_moteur: 0,
                octets_modele,
            };
        }
        let annulation = Annulation::new();
        *self
            .annulation_telechargement
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = annulation.clone();
        let dictee = self.clone();
        tokio::spawn(async move {
            let fini = dictee.telecharger_tout(&annulation).await;
            let mut interne = dictee.interne();
            interne.travail = match fini {
                Ok(()) => Travail::Fait,
                Err(_) if annulation.est_annulee() => Travail::Arrete,
                Err(probleme) => Travail::Echec(probleme.texte()),
            };
        });
        Ok(self.etat())
    }

    async fn telecharger_tout(&self, annulation: &Annulation) -> Result<(), Probleme> {
        let arrete = || {
            if annulation.est_annulee() {
                Err(Probleme::new(Code::TelechargementArrete))
            } else {
                Ok(())
            }
        };
        let mut octets_moteur = 0;
        if self.au_processeur().is_empty() {
            arrete()?;
            let en_usage = self
                .interne()
                .en_marche
                .as_ref()
                .map(|marche| marche.moteur.to_string_lossy().into_owned())
                .unwrap_or_default();
            self.options.builds.installer(&en_usage).await?;
            octets_moteur = self.options.builds.etat()["total"].as_u64().unwrap_or(0);
        }
        arrete()?;
        // Lu d'abord, verrou rendu : tenu par la condition, le second verrou attendrait le premier pour toujours.
        let en_cours = self.interne().travail.clone();
        if let Travail::EnCours { octets_modele, .. } = en_cours {
            self.interne().travail = Travail::EnCours {
                modele: true,
                octets_moteur,
                octets_modele,
            };
        }
        let manquants = self.telechargements.manquants(&self.dossier(), &[MODELE, PROJECTEUR]);
        if manquants.is_empty() {
            return Ok(());
        }
        arrete()?;
        self.telechargements.telecharger(&self.dossier(), &manquants).await
    }

    pub fn annuler(&self) {
        if !matches!(self.interne().travail, Travail::EnCours { .. }) {
            return;
        }
        self.annulation_telechargement
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .annuler();
        self.options.builds.annuler();
        self.telechargements.annuler();
    }

    /// « Retirer » : les fichiers du modèle et sa copie de llama.cpp quittent l'ordinateur (ses réglages et le llama.cpp
    /// du chat restent).
    pub async fn retirer(&self) -> Result<Value, Probleme> {
        if matches!(self.interne().travail, Travail::EnCours { .. }) {
            return Err(Probleme::new(Code::DicteeArreterTelechargement));
        }
        {
            // Dans la file, derrière l'arrêt : un clic sur le micro pendant ce temps relançait le moteur sur eux.
            let _tour = self.tour().await;
            self.arreter_ici().await;
            let dossier = self.dossier();
            for fichier in [MODELE, PROJECTEUR] {
                for suffixe in ["", ".part", ".partie", ".partie.reprise"] {
                    effacer(&dossier.join(format!("{fichier}{suffixe}"))).await;
                }
            }
            effacer_dossier(self.options.builds.racine()).await;
        }
        let mut interne = self.interne();
        interne.travail = Travail::Repos;
        interne.echec.clear();
        interne.carte_refusee = false;
        interne.echecs.clear();
        drop(interne);
        Ok(self.etat())
    }

    /// Les réglages qui suivraient `entree`, à garder avant de les appliquer.
    pub fn suivants(&self, entree: &Value) -> Reglages {
        let interne = self.interne();
        Reglages::depuis(entree, &interne.reglages)
    }

    /// Applique des réglages gardés ; demandée ailleurs, la dictée redémarre là-bas.
    pub async fn appliquer(&self, suivants: Reglages) -> Value {
        let deplacee = {
            let mut interne = self.interne();
            let deplacee = suivants.place != interne.reglages.place;
            interne.reglages = suivants;
            if deplacee {
                interne.carte_refusee = false;
            }
            deplacee
        };
        if deplacee {
            let _tour = self.tour().await;
            self.arreter_ici().await;
        }
        self.etat()
    }

    /// Le micro est cliqué : le moteur démarre pendant que l'utilisateur parle, et les noms sont lus.
    pub fn chauffer(self: &Arc<Self>) {
        let dictee = self.clone();
        tokio::spawn(async move {
            dictee.noms().await;
            let _tour = dictee.tour().await;
            let _ = dictee.assurer().await;
        });
    }

    /// Où cette dictée tourne : la carte quand elle est choisie, a son build et qu'aucune création ne la tient.
    fn place_maintenant(&self, bloc: Option<&'static str>) -> &'static str {
        let voulue = bloc.map_or_else(|| self.interne().reglages.place.clone(), String::from);
        let mut interne = self.interne();
        if voulue != "gpu" {
            interne.note.clear();
            return "cpu";
        }
        // Refusée par la carte tout à l'heure : pas redemandée à chaque dictée tant que le moteur n'a pas reposé.
        if interne.carte_refusee {
            return "cpu";
        }
        if (self.options.carte_occupee)() {
            // Déjà sur la carte quand la création a commencé : elle y reste.
            if interne.en_marche.as_ref().is_some_and(|marche| marche.place == "gpu")
                && self.options.moteur.etat_seul() == EtatModele::Ready
            {
                interne.note.clear();
                return "gpu";
            }
            interne.note = Probleme::new(Code::DicteeCarteOccupee).texte();
            return "cpu";
        }
        drop(interne);
        let carte = self.sur_la_carte();
        let mut interne = self.interne();
        if carte.is_none() {
            interne.note = Probleme::new(Code::DicteeSansCarte).texte();
            return "cpu";
        }
        interne.note.clear();
        "gpu"
    }

    /// Le moteur prêt à la bonne place (à appeler dans la file).
    async fn assurer(self: &Arc<Self>) -> Result<(), Probleme> {
        if self.fermee.est_annulee() {
            return Err(Probleme::new(Code::DicteeFermeture));
        }
        let bloc = (self.options.ou)().await;
        let automatique = bloc.is_none() && self.interne().reglages.place == "auto";
        let mut place = if automatique {
            self.place_automatique().await
        } else {
            self.place_maintenant(bloc)
        };
        self.interne().automatique = automatique;
        let prete = |place: &str| {
            self.options.moteur.etat_seul() == EtatModele::Ready
                && self
                    .interne()
                    .en_marche
                    .as_ref()
                    .is_some_and(|marche| marche.place == place)
        };
        if prete(place) {
            self.toucher();
            return Ok(());
        }
        // Se charger sur la carte la demande, sans attendre : prise (une création la tient ou l'attend), la dictée
        // tourne sur le processeur, comme quand une création tenait la carte.
        let mut carte = None;
        if place == "gpu"
            && let Some(file) = &self.options.file
        {
            carte = file.carte_pour_charger(Genre::Dictee).await;
            if carte.is_none() {
                if !automatique {
                    self.interne().note = Probleme::new(Code::DicteeCarteOccupee).texte();
                }
                place = "cpu";
                if prete(place) {
                    self.toucher();
                    return Ok(());
                }
            }
        }
        if self.options.moteur.etat_seul() != EtatModele::Stopped {
            self.options.moteur.arreter().await;
        }
        {
            let mut interne = self.interne();
            interne.en_marche = None;
            interne.echec.clear();
        }
        let demarree = match self.sur_la_carte().filter(|_| place == "gpu") {
            Some(carte) => self.demarrer("gpu", carte.chemin).await,
            None => self.demarrer_au_processeur().await,
        };
        if let Err(probleme) = demarree {
            // Arrêtée par la fermeture pendant qu'elle chargeait : ni refus de la carte, ni démarrage derrière.
            if self.fermee.est_annulee() {
                return Err(Probleme::new(Code::DicteeFermeture));
            }
            if place != "gpu" || probleme.statut == 409 {
                return Err(self.echouee(probleme));
            }
            // La carte l'a refusée (plus de place, un build qui ne lit pas ce modèle) : le processeur la prend.
            let raison = match self.dit() {
                dit if !dit.is_empty() => dit,
                _ => probleme.texte(),
            };
            {
                let mut interne = self.interne();
                interne.carte_refusee = true;
                if !automatique {
                    interne.note = Probleme::new(Code::DicteeCarteRefuse).avec("raison", raison).texte();
                }
            }
            self.options.moteur.arreter().await;
            if let Err(seconde) = self.demarrer_au_processeur().await {
                return Err(self.echouee(seconde));
            }
        }
        // Une création arrivée pendant le chargement : la dictée la laissera partir de la carte (`ceder`).
        if carte.is_some()
            && self
                .options
                .file
                .as_ref()
                .is_some_and(crate::place::DansLaFile::creation_attend)
        {
            self.interne().chargee_sous_attente = true;
        }
        drop(carte);
        self.toucher();
        Ok(())
    }

    /// Au processeur, le premier build qui y arrive. Un moteur que l'utilisateur a localisé lui-même n'y est jamais.
    async fn demarrer_au_processeur(&self) -> Result<(), Probleme> {
        let mut echec = Probleme::new(Code::DicteeIndisponible);
        for build in self.au_processeur() {
            if self.options.moteur.etat_seul() != EtatModele::Stopped {
                self.options.moteur.arreter().await;
            }
            match self.demarrer("cpu", build.chemin.clone()).await {
                Ok(()) => {
                    self.interne().echecs.remove(&build.chemin);
                    return Ok(());
                }
                Err(probleme) if probleme.statut == 409 => return Err(probleme),
                Err(probleme) => {
                    echec = probleme;
                    *self.interne().echecs.entry(build.chemin).or_default() += 1;
                }
            }
        }
        Err(echec)
    }

    async fn demarrer(&self, place: &'static str, moteur: PathBuf) -> Result<(), Probleme> {
        if self.fichiers().iter().any(|(_, _, la)| !la) {
            return Err(Probleme::new(Code::DicteeIndisponible));
        }
        let en_marche = EnMarche { place, moteur };
        if self.fermee.est_annulee() {
            return Err(Probleme::new(Code::DicteeFermeture));
        }
        // Connue dès le lancement : une création qui commence pendant qu'elle charge sur la carte l'arrête.
        self.interne().en_marche = Some(en_marche.clone());
        let dossier = self.dossier();
        let lancement = Lancement {
            moteur: en_marche.moteur.to_string_lossy().into_owned(),
            modele: dossier.join(MODELE).to_string_lossy().into_owned(),
            projecteur: dossier.join(PROJECTEUR).to_string_lossy().into_owned(),
            contexte: CONTEXTE,
            couches_gpu: if place == "gpu" { 999 } else { 0 },
            threads: Some(fils(processeurs())),
            threads_batch: Some(fils_de_lecture(processeurs())),
            // Chaque son est neuf : ce que llama.cpp garderait des dictées faites n'est jamais relu.
            cache_des_prompts: false,
            chat: false,
            options: moodix_models::reglages::Options::default(),
        };
        let moteur = &self.options.moteur;
        let resultat = async {
            moteur.demarrer(lancement).await?;
            while moteur.etat_seul() == EtatModele::Loading {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            if moteur.etat_seul() != EtatModele::Ready {
                let erreur = moteur.erreur();
                return Err(if erreur.is_empty() {
                    Probleme::new(Code::DicteeMoteurArrete)
                } else {
                    Probleme::new(Code::MoteurRefus).avec("raison", erreur).statut(502)
                });
            }
            Ok(())
        }
        .await;
        if resultat.is_err() {
            let mut interne = self.interne();
            if interne.en_marche.as_ref() == Some(&en_marche) {
                interne.en_marche = None;
            }
        }
        resultat
    }

    /// Ce que llama.cpp a dit de son arrêt, quand il a dit quelque chose (son heure, son niveau et sa fonction ôtés).
    fn dit(&self) -> String {
        dit_du_journal(&self.options.moteur.journal(), true)
    }

    /// Pourquoi le moteur n'a pas démarré, avec les mots de llama.cpp quand il en a dit.
    fn echouee(&self, probleme: Probleme) -> Probleme {
        if probleme.statut == 409 {
            return probleme;
        }
        let dit = self.dit();
        let echec = if dit.is_empty() {
            Probleme::new(Code::DicteePasDemarre).avec("raison", probleme.texte())
        } else {
            Probleme::new(Code::DicteePasDemarreDit).avec("dit", dit)
        };
        self.interne().echec = echec.texte();
        echec
    }

    /// Cinq minutes après la dernière dictée, le moteur s'arrête et rend sa mémoire.
    fn toucher(self: &Arc<Self>) {
        let numero = self.repos.fetch_add(1, Ordering::SeqCst) + 1;
        let (dictee, delai) = (Arc::downgrade(self), self.options.repos);
        let repos = self.clone().reposer(numero, delai);
        tokio::spawn(async move {
            if !repos.await {
                return;
            }
            let Some(dictee) = dictee.upgrade() else {
                return;
            };
            // Reposée, la carte est redemandée la fois suivante : ce qui la tenait l'a peut-être lâchée.
            dictee.interne().carte_refusee = false;
            let _tour = dictee.tour().await;
            if dictee.repos.load(Ordering::SeqCst) == numero {
                dictee.arreter_ici().await;
            }
        });
    }

    /// Les noms des modèles et des LoRA, lus au plus une fois par minute.
    async fn noms(&self) -> Vec<String> {
        if let Some((quand, noms)) = self.interne().noms.as_ref()
            && quand.elapsed() < Duration::from_secs(60)
        {
            return noms.clone();
        }
        let noms = (self.options.noms)().await;
        self.interne().noms = Some((Instant::now(), noms.clone()));
        noms
    }

    /// Le texte de ce que dit le WAV, écrit par le moteur. Lâchée par la page (Échap, fermée), la demande s'arrête.
    pub async fn transcrire(self: &Arc<Self>, wav: Vec<u8>) -> Result<Value, Probleme> {
        let secondes = crate::son::secondes_dictee(&wav)?;
        if secondes > SECONDES_MAX + 1.0 {
            return Err(Probleme::new(Code::DicteeTropLongue));
        }
        // Moins d'un tiers de seconde : rien n'a été dit.
        if secondes < 0.3 {
            return Ok(json!({ "text": "", "seconds": secondes }));
        }
        let _ecrit = Ecrit::new(&self.ecrivant);
        let _place = match &self.options.file {
            Some(file) => Some(file.tour(Genre::Dictee, Lieu::Dictee, Code::DicteeFermeture).await?),
            None => None,
        };
        let _tour = self.tour().await;
        self.ecrire(wav, secondes).await
    }

    async fn ecrire(self: &Arc<Self>, wav: Vec<u8>, secondes: f64) -> Result<Value, Probleme> {
        self.assurer().await?;
        let Some(adresse) = self.options.moteur.adresse() else {
            return Err(Probleme::new(Code::DicteeNeRepondPas));
        };
        let reglages = self.reglages();
        let mut champs: Vec<(&str, String)> = vec![("model", "dictation".into()), ("response_format", "json".into())];
        if reglages.langue != "auto" {
            champs.push(("language", reglages.langue.clone()));
        }
        let mots = vocabulaire(&reglages.mots, &self.noms().await);
        if !mots.is_empty() {
            champs.push(("prompt", mots));
        }
        let (type_du_corps, corps) = crate::formulaire::formulaire(&champs, ("file", "dictee.wav", "audio/wav", &wav));
        let debut = Instant::now();
        let envoi = self
            .options
            .moteur
            .client()?
            .post(format!("{}/v1/audio/transcriptions", adresse.base))
            .bearer_auth(&adresse.cle)
            .header(reqwest::header::CONTENT_TYPE, type_du_corps)
            .timeout(REPONSE)
            .body(corps)
            .send()
            .await;
        if self.interne().en_marche.is_some() {
            self.toucher();
        }
        let reponse = match envoi {
            Ok(reponse) => reponse,
            Err(erreur) if erreur.is_timeout() => {
                // Le moteur qui n'a pas répondu est arrêté : la dictée suivante le redémarre plutôt que de l'attendre.
                self.arreter_ici().await;
                return Err(Probleme::new(Code::DicteeDelai));
            }
            Err(erreur) => return Err(Probleme::new(Code::DicteeNeRepondPas).cause(erreur)),
        };
        if !reponse.status().is_success() {
            return Err(Probleme::new(Code::DicteeSonNonEcrit).avec("statut", reponse.status().as_u16()));
        }
        let corps = crate::lire_json(reponse)
            .await
            .map_err(|_| Probleme::new(Code::DicteeNeRepondPas))?;
        let ecrit = texte_propre(corps.get("text").and_then(Value::as_str).unwrap_or(""));
        let texte = if LATINES.contains(&reglages.langue.as_str()) {
            latin_seul(&ecrit)
        } else {
            ecrit
        };
        if !texte.is_empty() {
            self.rendre_sa_copie().await;
        }
        Ok(json!({
            "text": texte,
            "seconds": secondes,
            "spent": (debut.elapsed().as_secs_f64() * 1000.0).round() / 1000.0,
        }))
    }

    /// Écrite au processeur par le llama.cpp du chat, une dictée n'a plus besoin de sa copie : elle s'en va. Tenue par la
    /// voix qui y tourne, elle reste entière jusqu'à la dictée suivante.
    async fn rendre_sa_copie(&self) {
        let racine = self.options.builds.racine().to_path_buf();
        let par_le_chat = {
            let interne = self.interne();
            !matches!(interne.travail, Travail::EnCours { .. })
                && interne
                    .en_marche
                    .as_ref()
                    .is_some_and(|marche| marche.place == "cpu" && !self.a_part(&marche.moteur))
        };
        if par_le_chat && racine.is_dir() {
            let _ = tokio::task::spawn_blocking(move || moodix_models::llama::effacer_un_build(&racine)).await;
        }
    }

    /// Arrête le moteur (à appeler dans la file).
    async fn arreter_ici(&self) {
        self.repos.fetch_add(1, Ordering::SeqCst);
        {
            let mut interne = self.interne();
            interne.en_marche = None;
            interne.chargee_sous_attente = false;
            // Un moteur neuf se mesure de nouveau.
            interne.apercu = direct::Retenu::default();
            // Ce qui était dit de sa place part avec lui.
            interne.note.clear();
        }
        self.options.moteur.arreter().await;
    }

    /// Une création veut la carte : la dictée qui y tourne s'arrête, une fois celle qui s'écrit finie. Prête sur la
    /// carte, elle y reste ; encore en train d'y charger, elle s'arrête.
    pub async fn ceder(&self) -> bool {
        let peut_etre = self.interne().reglages.place != "cpu";
        if self.place() != Some("gpu") && !peut_etre {
            return false;
        }
        // Prête sur la carte où elle a été mise, elle y reste ; invitée (`automatique`), ou chargée là pendant que la création
        // attendait, elle part.
        let sous_attente = self.interne().chargee_sous_attente || self.invitee();
        if self.place() == Some("gpu") && self.options.moteur.etat_seul() == EtatModele::Ready && !sous_attente {
            return false;
        }
        let _tour = self.tour().await;
        if self.place() != Some("gpu") {
            return false;
        }
        self.arreter_ici().await;
        true
    }

    /// Le modèle de chat arrêté à la main, « Libérer la mémoire » : la dictée rend sa mémoire aussi.
    pub async fn decharger(&self) {
        let _tour = self.tour().await;
        self.arreter_ici().await;
    }

    /// L'application se ferme : rien ne démarre derrière elle.
    pub async fn fermer(&self) {
        self.fermee.annuler();
        self.annuler();
        self.options.moteur.arreter().await;
        let _tour = self.tour().await;
        self.arreter_ici().await;
    }
}

/// Le genre d'un build tel que la page le dit : « CUDA 13.4 », « Vulkan ».
fn etiquette(genre: &str) -> String {
    if genre.len() >= 5 && genre[..5].eq_ignore_ascii_case("cuda-") {
        format!("CUDA {}", &genre[5..])
    } else if genre.eq_ignore_ascii_case("vulkan") {
        "Vulkan".into()
    } else {
        genre.into()
    }
}

/// La dernière ligne du journal de llama.cpp qui dit une erreur, sans son heure ni son niveau (et sa fonction quand
/// `fonction`).
pub(crate) fn dit_du_journal(journal: &[String], fonction: bool) -> String {
    let mots = ["error", "failed", "unknown", "unable", "cannot"];
    let ligne = journal.iter().rev().find(|ligne| {
        ligne
            .split(|c: char| !c.is_alphanumeric() && c != '_')
            .any(|mot| mots.iter().any(|voulu| mot.eq_ignore_ascii_case(voulu)))
    });
    let Some(ligne) = ligne else {
        return String::new();
    };
    // « 0.01.002.003 E » : l'heure et le niveau.
    let mut reste = ligne.as_str();
    if let Some((heure, apres)) = reste.split_once(char::is_whitespace)
        && !heure.is_empty()
        && heure.bytes().all(|o| o.is_ascii_digit() || o == b'.')
    {
        let apres = apres.trim_start();
        let mut lettres = apres.chars();
        if let (Some(niveau), Some(espace)) = (lettres.next(), lettres.next())
            && niveau.is_ascii_uppercase()
            && espace.is_whitespace()
        {
            reste = apres[2..].trim_start();
        }
    }
    if fonction
        && let Some((nom, apres)) = reste.split_once(':')
        && !nom.is_empty()
        && nom.chars().all(|c| c.is_alphanumeric() || c == '_')
        && apres.starts_with(char::is_whitespace)
    {
        reste = apres.trim_start();
    }
    crate::texte::debut(reste.trim(), 200)
}

/// Compte une dictée en train de s'écrire, jusqu'à sa fin.
struct Ecrit<'a>(&'a AtomicUsize);

impl<'a> Ecrit<'a> {
    fn new(compte: &'a AtomicUsize) -> Self {
        compte.fetch_add(1, Ordering::SeqCst);
        Ecrit(compte)
    }
}

impl Drop for Ecrit<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

async fn effacer(chemin: &Path) {
    // Windows lâche un programme un instant après sa fin : réessayé une seconde.
    for _ in 0..5 {
        match tokio::fs::remove_file(chemin).await {
            Ok(()) => return,
            Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => return,
            Err(_) => tokio::time::sleep(Duration::from_millis(200)).await,
        }
    }
}

async fn effacer_dossier(chemin: &Path) {
    for _ in 0..5 {
        match tokio::fs::remove_dir_all(chemin).await {
            Ok(()) => return,
            Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => return,
            Err(_) => tokio::time::sleep(Duration::from_millis(200)).await,
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_fils_suivent_le_processeur() {
        assert_eq!((fils(20), fils_de_lecture(20)), (8, 14));
        assert_eq!((fils(4), fils_de_lecture(4)), (2, 3));
        assert_eq!((fils(1), fils_de_lecture(1)), (1, 1));
    }

    #[test]
    fn le_vocabulaire_garde_les_mots_puis_les_noms_une_fois_chacun() {
        let noms = vec![
            "loras\\Mon_Style_v2.safetensors".to_string(),
            "moodix".to_string(),
            "a1b2c3d4e5f6a7b8".to_string(),
            "1234".to_string(),
        ];
        assert_eq!(
            vocabulaire("Moodix, Moodix AI ;  LoRA\nprompt", &noms),
            "Moodix, Moodix AI, LoRA, prompt, Mon Style v2"
        );
        let longs: Vec<String> = (0..100).map(|rang| format!("Mot{rang:02}xxxxxxxx")).collect();
        assert!(vocabulaire("", &longs).encode_utf16().count() <= 400);
    }

    #[test]
    fn le_texte_perd_les_marques_et_les_signes_d_une_autre_ecriture() {
        assert_eq!(
            texte_propre(" language French<asr_text>Un chat roux  sur un toit. "),
            "Un chat roux sur un toit."
        );
        assert_eq!(texte_propre("<asr_text>Bonjour</asr_text>"), "Bonjour");
        // L'accent est à cheval sur le huitième octet.
        assert_eq!(texte_propre("Des cafés ouverts."), "Des cafés ouverts.");
        assert_eq!(texte_propre("language French sans été"), "language French sans été");
        assert_eq!(latin_seul("嗯。 Bonjour à tous"), "Bonjour à tous");
        assert_eq!(latin_seul("Ça va 好的， oui"), "Ça va oui");
    }

    #[test]
    fn les_reglages_gardent_ce_qui_n_est_pas_donne() {
        let base = Reglages::default();
        let lus = Reglages::depuis(&json!({ "language": "de", "place": "gpu", "words": "a\r\0b" }), &base);
        assert_eq!(
            (lus.langue.as_str(), lus.place.as_str(), lus.mots.as_str()),
            ("fr", "gpu", "ab")
        );
        assert_eq!(
            base.en_json(),
            json!({ "language": "fr", "place": "auto", "words": MOTS_PAR_DEFAUT })
        );
    }

    #[test]
    fn ce_que_llama_cpp_dit_de_son_arret() {
        let journal = vec![
            "Chargement des fichiers locaux…".to_string(),
            "0.01.002.003 E llama_model_load: error loading model: cudaMalloc failed: out of memory".to_string(),
            "Moteur prêt.".to_string(),
        ];
        assert_eq!(
            dit_du_journal(&journal, true),
            "error loading model: cudaMalloc failed: out of memory"
        );
        assert_eq!(
            dit_du_journal(&journal, false),
            "llama_model_load: error loading model: cudaMalloc failed: out of memory"
        );
        assert_eq!(dit_du_journal(&["tout va bien".to_string()], true), "");
    }
}
