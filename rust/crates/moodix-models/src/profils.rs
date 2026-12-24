//! Ce qu'un modèle de chat local demande en plus de la façon ordinaire de le lancer, d'après l'architecture que
//! son GGUF déclare (jamais d'après le nom de son fichier). Une architecture absente de la table ne change rien :
//! les mêmes arguments pour llama-server, la même requête, à l'octet près.

use std::path::Path;
use std::sync::LazyLock;

use moodix_core::{Code, Probleme};
use regex::Regex;
use serde_json::{Map, Value, json};

use crate::besoin::{Mesure, Mesures};
use crate::gguf::{self, Disposition, Entete, LIMITE_DISPOSITION, LIMITE_ENTETE};
use crate::moe::{self, TypeContexte};
use crate::placement::{GIO, Materiel, Memoire, Placement, Savoir, Suite, marge_de_carte, utiles};
use crate::reglages::Temperature;

/// Le tirage que le chat demande à tout modèle local (`chatPayload`).
pub const TIRAGE_CHAT: (f64, f64, i64) = (0.7, 0.95, 20);

/// Les architectures que la table connaît.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Architecture {
    /// Inkling 2 (`inkling2_loop`) : ses couches de `loop.start` à `loop.end` sont passées `loop.count` fois.
    Inkling2,
    /// Qwen4-35B-A3B et sa famille (`qwen4exp`) : un mélange d'experts avec une table de n-grammes lue sur le disque.
    Qwen4,
}

impl Architecture {
    pub fn depuis(nom: &str) -> Option<Self> {
        match nom {
            "inkling2_loop" => Some(Architecture::Inkling2),
            "qwen4exp" => Some(Architecture::Qwen4),
            _ => None,
        }
    }

    pub fn cle(self) -> &'static str {
        match self {
            Architecture::Inkling2 => "inkling2_loop",
            Architecture::Qwen4 => "qwen4exp",
        }
    }

    pub fn nom(self) -> &'static str {
        match self {
            Architecture::Inkling2 => "Inkling 2",
            Architecture::Qwen4 => "Qwen4",
        }
    }

    /// La plus ancienne version de llama.cpp qui le lit. Qwen4 : mesuré avec la b12977 seule (la b12774 ne lit
    /// pas son fichier, « unknown pre-tokenizer type: 'qwen4' »).
    pub fn version_minimale(self) -> u32 {
        match self {
            Architecture::Inkling2 => 12611,
            Architecture::Qwen4 => 12977,
        }
    }

    /// Ce qui part avec une requête quand la réflexion est coupée. Le gabarit d'Inkling lit `reasoning_effort`,
    /// jamais `enable_thinking` ; celui de Qwen4 lit `enable_thinking` tel que le chat l'envoie.
    fn silence(self) -> Option<Value> {
        match self {
            Architecture::Inkling2 => Some(json!({ "reasoning_effort": "none" })),
            Architecture::Qwen4 => None,
        }
    }

    /// Le tirage que ses auteurs conseillent (écrit dans le modèle, `general.sampling.*`).
    fn tirage(self) -> Value {
        match self {
            Architecture::Inkling2 => json!({ "temperature": 1, "top_p": 1, "top_k": 0, "min_p": 0 }),
            Architecture::Qwen4 => json!({ "temperature": 1, "top_p": 0.95, "top_k": 20, "min_p": 0 }),
        }
    }
}

/// Le tirage que ses auteurs conseillent, d'après l'architecture que son fichier déclare ; vide : pas connu.
pub fn tirage_conseille(architecture: &str) -> Map<String, Value> {
    let tirage = match architecture {
        // NemoChonk (Mistral Nano) : celui de sa fiche, son fichier n'en dit rien. Rien d'autre ne change pour lui.
        "nemochonk" => json!({ "temperature": 1, "top_p": 1, "top_k": 0, "min_p": 0.005 }),
        autre => Architecture::depuis(autre).map_or(Value::Null, Architecture::tirage),
    };
    tirage.as_object().cloned().unwrap_or_default()
}

/// La température des réponses d'un modèle que l'utilisateur n'a pas réglée : celle que ses auteurs conseillent, sinon
/// celle du chat.
pub fn temperature_automatique(architecture: &str) -> f64 {
    tirage_conseille(architecture)
        .get("temperature")
        .and_then(Value::as_f64)
        .unwrap_or(TIRAGE_CHAT.0)
}

/// Ce que la table dit d'une architecture, pour la page d'un LLM (`architectureFacts`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Faits {
    pub nom: &'static str,
    pub version_minimale: Option<u32>,
    /// Moodix place ses poids lui-même.
    pub automatique: bool,
}

pub fn faits_architecture(architecture: &str) -> Option<Faits> {
    Architecture::depuis(architecture).map(|connue| Faits {
        nom: connue.nom(),
        version_minimale: Some(connue.version_minimale()),
        automatique: true,
    })
}

/// Le profil d'un modèle : son architecture connue, son en-tête.
#[derive(Debug, Clone, PartialEq)]
pub struct Profil {
    pub architecture: Architecture,
    pub entete: Entete,
}

/// L'en-tête du modèle à `chemin` (`modelHeader`, ses 2 premiers Mio).
pub fn entete(chemin: &Path) -> Option<Entete> {
    gguf::entete(chemin, LIMITE_ENTETE)
}

/// Le profil du modèle à `chemin`, ou rien : une architecture que la table ne connaît pas (la plupart).
pub fn profil(chemin: &Path) -> Option<Profil> {
    let entete = entete(chemin)?;
    let architecture = Architecture::depuis(&entete.architecture)?;
    Some(Profil { architecture, entete })
}

/// Ce que le lancement sait de la machine (`placementArgs`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Lancement {
    /// La mémoire de la carte en octets ; rien : inconnue.
    pub carte: Option<f64>,
    /// Ce qui en est libre (rien : toute).
    pub carte_libre: Option<f64>,
    pub ram: Memoire,
    pub contexte: u32,
    pub projecteur: f64,
    pub couches_gpu: i64,
    pub essai: u32,
    /// Le modèle voit plusieurs cartes : llama.cpp le répartit lui-même.
    pub plusieurs: bool,
    /// Ce que la tête MTP prend sur la dernière des cartes que le modèle garde ; déjà retiré de `carte_libre`.
    pub tete: f64,
    /// Rien : un modèle que Moodix compte, des couches choisies à la main, le processeur seul, la dictée, la voix.
    pub dense: Option<Dense>,
    /// Ce que son llama.cpp sait faire des experts d'un modèle que Moodix compte.
    pub savoir: Savoir,
    /// Ce que son moteur a compté.
    pub mesures: Mesures,
    /// Avec quoi garder la conversation, choisi par l'utilisateur.
    pub conversation: Option<TypeContexte>,
}

/// Un modèle de chat que Moodix ne compte pas (un modèle dense, le plus souvent), laissé à « toutes les couches » :
/// trop gros pour la carte, il doit s'ouvrir quand même.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Dense {
    /// Son llama.cpp sait ajuster le placement à la carte (`--fit`).
    pub ajuste: bool,
    /// Ses couches (`block_count` de l'en-tête), quand il les dit.
    pub blocs: Option<u32>,
}

/// La disposition d'après laquelle Moodix compte le placement d'un modèle : celle de tout mélange d'experts dont les
/// tenseurs se lisent (`ffn_*_exps`). Rien pour les autres.
pub fn disposition_comptee(chemin: &Path) -> Option<Disposition> {
    gguf::disposition(chemin, LIMITE_DISPOSITION).filter(|disposition| moe::parties(disposition).is_some())
}

/// Le placement d'un modèle : celui que Moodix compte (`compte`, `disposition_comptee`) d'après ses tenseurs, sur une
/// carte ou sur `cartes` (la mémoire de chacune, dans l'ordre où llama.cpp les voit, quand il en a plusieurs) ; un modèle
/// dense du chat (`Dense`) laissé à l'ajustement de llama.cpp quand son moteur l'a ; les autres lancés tels que demandés.
/// Après un manque de mémoire (`essai`), chacun descend d'un cran.
pub fn placer(compte: Option<&Disposition>, cartes: &[Memoire], lancement: &Lancement) -> Placement {
    let mut placement = placer_seul(compte, cartes, lancement);
    // Un modèle que Moodix compte l'a déjà : sa mémoire dépend du type choisi.
    if let Some(voulu) = lancement.conversation
        && compte.is_none()
    {
        let mut gardes = Vec::new();
        let mut args = placement.args.into_iter();
        while let Some(argument) = args.next() {
            if matches!(argument.as_str(), "--cache-type-k" | "--cache-type-v") {
                args.next();
            } else {
                gardes.push(argument);
            }
        }
        gardes.extend(moe::garde(voulu));
        placement.args = gardes;
    }
    placement
}

fn placer_seul(compte: Option<&Disposition>, cartes: &[Memoire], lancement: &Lancement) -> Placement {
    let plusieurs = lancement.plusieurs && lancement.couches_gpu > 0;
    let Some(disposition) = compte else {
        return lancement
            .dense
            .map_or_else(Placement::vide, |dense| placer_dense(dense, cartes, lancement));
    };
    let materiel = |carte: Option<f64>| Materiel {
        carte: carte.map(|totale| Memoire {
            totale,
            libre: lancement.carte_libre.unwrap_or(totale),
        }),
        ram: Some(lancement.ram),
        contexte: lancement.contexte,
        projecteur: lancement.projecteur,
        couches_gpu: lancement.couches_gpu,
        essai: lancement.essai,
        savoir: lancement.savoir,
        mesures: lancement.mesures,
        conversation: lancement.conversation,
    };
    if !plusieurs {
        return moe::placer(disposition, &materiel(lancement.carte));
    }
    if cartes.len() > 1 {
        return moe::cartes::placer(disposition, &materiel(None), cartes, lancement.tete);
    }
    // Plusieurs cartes que personne n'a pu mesurer : llama.cpp les remplit lui-même.
    let reste = moe::placer(disposition, &materiel(None));
    if reste.ajuste {
        Placement {
            dit: moe::PLUSIEURS.into(),
            ..reste
        }
    } else {
        reste
    }
}

fn processeur_seul() -> Placement {
    Placement {
        couches_gpu: Some(0),
        ..Placement::vide()
    }
}

/// Un modèle dense du chat. Avec `--fit`, llama.cpp met sur le processeur ce qui ne tient pas ; après un manque de
/// mémoire il reçoit une marge plus grande (moodix-engines), et le projecteur va sur le processeur au dernier essai.
/// Sans : la moitié des couches, puis le processeur seul. Une carte qui n'en tiendrait pas une couche ne reçoit rien.
fn placer_dense(dense: Dense, cartes: &[Memoire], lancement: &Lancement) -> Placement {
    let nombre = utiles(
        cartes,
        f64::from(1 + lancement.essai),
        moe::MOTEUR + une_couche(dense, lancement) + lancement.tete,
    );
    let mut gardees = cartes[..nombre].to_vec();
    if let Some(derniere) = gardees.last_mut() {
        derniere.libre = (derniere.libre - lancement.tete).max(0.0);
    }
    let placement = placer_dense_sur(dense, &gardees, lancement);
    Placement {
        cartes: (nombre < cartes.len() && placement.couches_gpu != Some(0)).then_some(nombre),
        ..placement
    }
}

/// Ce qu'une couche d'un modèle dense demande à sa carte, tampons compris, d'après son moteur ; 0 quand il ne le dit pas.
fn une_couche(dense: Dense, lancement: &Lancement) -> f64 {
    let genre = lancement.conversation.unwrap_or(TypeContexte::Q8_0);
    let mesure = lancement.mesures.de(genre).zip(dense.blocs);
    mesure.map_or(0.0, |(mesure, blocs)| {
        (mesure.poids + mesure.contexte) / (f64::from(blocs) + 1.0) + mesure.calcul
    })
}

fn placer_dense_sur(dense: Dense, cartes: &[Memoire], lancement: &Lancement) -> Placement {
    if dense.ajuste {
        let seule = lancement.carte.map(|totale| Memoire {
            totale,
            libre: lancement.carte_libre.unwrap_or(totale),
        });
        let siennes = if cartes.is_empty() { seule.as_slice() } else { cartes };
        let (genre, entier) = garder_dense(dense, siennes, lancement);
        let mut args = moe::garde(genre);
        if lancement.essai >= 2 && lancement.projecteur > 0.0 {
            args.push("--no-mmproj-offload".to_string());
        }
        let mesure = lancement.mesures.de(genre).filter(|_| entier);
        let suite = mesure.filter(|_| cartes.len() < 2);
        return Placement {
            args,
            prises: mesure.map_or_else(Vec::new, |mesure| prises_dense(mesure, siennes, lancement)),
            suite: suite.map(|mesure| Suite {
                cartes: vec![mesure.contexte + mesure.calcul],
                vive: 0.0,
                a_lire: mesure.poids,
            }),
            dit: if genre == TypeContexte::F16 {
                String::new()
            } else {
                format!("contexte en {}", genre.bits())
            },
            ajuste: true,
            entier,
            ..Placement::vide()
        };
    }
    match (lancement.essai, dense.blocs) {
        (0, _) => Placement::vide(),
        (1, Some(blocs)) => Placement {
            couches_gpu: Some(i64::from(blocs / 2)),
            ..Placement::vide()
        },
        _ => processeur_seul(),
    }
}

/// Ce qu'un modèle dense entier prend sur chaque carte : llama.cpp partage ses couches d'après leur place libre, et met le
/// projecteur sur la première.
fn prises_dense(mesure: Mesure, cartes: &[Memoire], lancement: &Lancement) -> Vec<f64> {
    let libre: f64 = cartes.iter().map(|carte| carte.libre).sum();
    let mut prises: Vec<f64> = cartes
        .iter()
        .map(|carte| (mesure.poids + mesure.contexte) * carte.libre / libre + mesure.calcul + moe::MOTEUR)
        .collect();
    if let Some(premiere) = prises.first_mut() {
        *premiere += moe::octets_projecteur(lancement.projecteur);
    }
    prises
}

/// Avec quoi garder la conversation d'un modèle dense : en 16 bits, ou en 8 quand c'est ainsi qu'il tient entier sur ses
/// cartes, ou qu'au moins une couche de plus y tient ; le choix de l'utilisateur d'abord. Vrai : il y tient entier.
/// Sans les comptes de son moteur : en 16 bits, et rien n'est sûr.
fn garder_dense(dense: Dense, cartes: &[Memoire], lancement: &Lancement) -> (TypeContexte, bool) {
    let tient = |genre: TypeContexte| -> Option<(bool, f64)> {
        let mesure = lancement.mesures.de(genre)?;
        let corps = mesure.poids + mesure.contexte;
        // Ses couches et la sortie.
        let toutes = f64::from(dense.blocs?) + 1.0;
        let places: Vec<f64> = cartes
            .iter()
            .enumerate()
            .map(|(rang, carte)| {
                let projecteur = if rang == 0 {
                    moe::octets_projecteur(lancement.projecteur)
                } else {
                    0.0
                };
                (carte.libre - marge_de_carte(carte.totale) - moe::MOTEUR - mesure.calcul - projecteur).max(0.0)
            })
            .collect();
        // Entre des cartes, une couche ne se coupe pas.
        let couches = match places[..] {
            [place] => (place / corps * toutes).min(toutes),
            _ => places
                .iter()
                .map(|place| (place / corps * toutes).floor())
                .sum::<f64>()
                .min(toutes),
        };
        Some((couches >= toutes, couches.floor()))
    };
    if let Some(voulu) = lancement.conversation {
        return (
            voulu,
            lancement.essai == 0 && tient(voulu).is_some_and(|(entier, _)| entier),
        );
    }
    let (Some(seize), Some(huit)) = (tient(TypeContexte::F16), tient(TypeContexte::Q8_0)) else {
        return (TypeContexte::F16, false);
    };
    match lancement.essai {
        0 if seize.0 => (TypeContexte::F16, true),
        0 if huit.0 || huit.1 > seize.1 => (TypeContexte::Q8_0, huit.0),
        0 => (TypeContexte::F16, false),
        // Après un manque de mémoire, un nouvel essai ne prend jamais plus que le précédent.
        _ => (TypeContexte::Q8_0, false),
    }
}

/// Ce que l'écran et les autres programmes gardent d'une carte, compté large.
pub const AUTRES: f64 = GIO;
/// Les experts qu'une carte seule peut laisser en mémoire vive et écrire aussi vite que plusieurs, qu'elle laisse alors
/// aux images. Mesuré au calme : avec 12 % hors de la carte, 122 mots par seconde sur une carte, 103 sur deux qui tenaient
/// tout le modèle (22/12) ; avec 21 %, 107 contre 102 (23/12). Un long texte neuf se lit trois fois moins vite (1 400 mots
/// par seconde contre 4 100).
///
/// C'est une règle de départ : chaque ordinateur mesure ensuite la sienne (moodix-engines, `llama/part.rs`).
pub const PART_SEULE: f64 = 0.25;
/// La mesure ne se fait qu'entre ces bornes : ailleurs, l'écart est trop grand pour valoir un essai.
pub const PART_A_MESURER: std::ops::RangeInclusive<f64> = 0.12..=0.5;
/// La même part, quand un autre programme tient une place de la carte que personne n'attendait : jusque-là, les autres
/// cartes n'iraient guère plus vite, et les images gardent la leur. Mesuré le 23/12, 18 Go libres sur 24 et 48 % hors de la
/// carte : 90 mots par seconde sur une carte, de 79 à 100 sur deux.
const PART_SEULE_PRISE: f64 = 2.0 * PART_SEULE;

/// Ces cartes suffisent-elles à ce modèle ? `lancement` : ce qui lui est demandé ; ses cartes n'y comptent pas. Il y tient
/// entier, ou, sur une seule, `part` de ses experts au plus reste en mémoire vive. Compté sur ce que les cartes ont en tout,
/// puis sur ce qu'elles ont de libre quand un autre programme en tient, et sur la mémoire vive libre, la moitié de toute au
/// plus : quand elle ne tient pas ce qui reste, le modèle va trois fois moins vite (mesuré le 23/12), et plusieurs cartes
/// valent mieux.
pub fn suffisent(compte: Option<&Disposition>, cartes: &[Memoire], lancement: &Lancement, part: f64) -> bool {
    let vides = vides(cartes);
    let prises: Vec<Memoire> = cartes
        .iter()
        .zip(&vides)
        .map(|(carte, vide)| Memoire {
            totale: carte.totale,
            libre: carte.libre.min(vide.libre),
        })
        .collect();
    let pareilles = prises == vides;
    let plusieurs = cartes.len() > 1;
    let tiennent = |cartes: Vec<Memoire>, part: f64| {
        sur(compte, cartes, lancement).is_some_and(|dehors| dehors <= if plusieurs { 0.0 } else { part })
    };
    tiennent(vides, part) && (pareilles || tiennent(prises, PART_SEULE_PRISE))
}

/// La part des experts qui reste en mémoire vive sur ces cartes, comptées vides ; 0 : tout y tient. Rien : il y irait
/// autrement (le processeur, sa conversation en mémoire vive), ou personne ne sait.
pub fn dehors(compte: Option<&Disposition>, cartes: &[Memoire], lancement: &Lancement) -> Option<f64> {
    sur(compte, vides(cartes), lancement)
}

/// Ces cartes sans rien que l'écran.
fn vides(cartes: &[Memoire]) -> Vec<Memoire> {
    let vide = |carte: &Memoire| Memoire {
        totale: carte.totale,
        libre: (carte.totale - AUTRES).max(0.0),
    };
    cartes.iter().map(vide).collect()
}

fn sur(compte: Option<&Disposition>, mut cartes: Vec<Memoire>, lancement: &Lancement) -> Option<f64> {
    cartes.sort_by(|a, b| b.libre.total_cmp(&a.libre));
    let premiere = cartes.first().copied()?;
    let plusieurs = cartes.len() > 1;
    let placement = placer(
        compte,
        if plusieurs { &cartes } else { &[] },
        &Lancement {
            carte: Some(premiere.totale),
            carte_libre: Some(premiere.libre),
            ram: Memoire {
                totale: lancement.ram.totale,
                libre: lancement.ram.libre.min(lancement.ram.totale / 2.0),
            },
            essai: 0,
            plusieurs,
            ..*lancement
        },
    );
    placement.dehors()
}

/// llama.cpp dit-il que la mémoire de la carte ou de l'ordinateur manque ?
pub fn manque_de_memoire(journal: &[String]) -> bool {
    static MOTIF: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(
            "(?i)out of memory|failed to allocate|unable to allocate|OutOfDeviceMemory|cudaMalloc failed|bad_alloc",
        )
        .ok()
    });
    MOTIF
        .as_ref()
        .is_some_and(|motif| journal.iter().any(|ligne| motif.is_match(ligne)))
}

/// Ce qu'une ligne du journal de llama.cpp dit des couches mises sur la carte : « load_tensors: offloaded 33/33
/// layers to GPU » (« llm_load_tensors: » avant), vrai quand il les y a toutes mises (et au moins une), faux quand
/// il en manque ; rien pour une autre ligne.
pub fn tout_sur_la_carte(ligne: &str) -> Option<bool> {
    couches_mises(ligne).map(|(mises, toutes)| mises > 0 && mises == toutes)
}

/// Les couches que cette ligne dit mises sur la carte, et toutes celles du modèle.
pub fn couches_mises(ligne: &str) -> Option<(u64, u64)> {
    static MOTIF: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)\boffloaded\s+(\d+)\s*/\s*(\d+)\s+layers\s+to\s+GPU").ok());
    let trouve = MOTIF.as_ref()?.captures(ligne)?;
    let nombre = |rang: usize| trouve.get(rang).and_then(|n| n.as_str().parse::<u64>().ok());
    Some((nombre(1)?, nombre(2)?))
}

/// La version de llama.cpp qu'un `--version` dit : « version: 6912 (a1b2c3d) », ou « version: 1.1.0-dev (build
/// 12870, commit c2d2fc6a1) ». Rien quand il n'en dit pas : la copie d'Ollama (« version: 1 »), une version à soi.
pub fn version_moteur(sortie: &str) -> Option<u64> {
    static NOMMEE: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)\bversion:\s*\d+\.[\w.+-]*\s*\(\s*build\s+(\d+)").ok());
    static SIMPLE: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"(?i)\bversion:\s*(\d+)\b").ok());
    let nommee = NOMMEE
        .as_ref()
        .and_then(|motif| motif.captures(sortie))
        .and_then(|trouve| trouve.get(1));
    let chiffres = match nommee {
        Some(chiffres) => Some(chiffres.as_str()),
        // « (?!\.) » : un nombre qui n'est pas le début d'une version à points.
        None => SIMPLE.as_ref().and_then(|motif| {
            motif
                .captures_iter(sortie)
                .filter_map(|trouve| trouve.get(1))
                .find(|chiffres| !sortie[chiffres.end()..].starts_with('.'))
                .map(|chiffres| chiffres.as_str())
        }),
    };
    chiffres?.parse::<u64>().ok().filter(|version| *version > 1)
}

const INSTALLER: &str = "Paramètres › Application › Versions, ligne llama.cpp";

/// Le refus dit avant de lancer une version trop ancienne pour ce profil, ou rien (une version sans numéro).
pub fn moteur_trop_ancien(architecture: Option<Architecture>, sortie_version: &str) -> String {
    let (Some(architecture), Some(version)) = (architecture, version_moteur(sortie_version)) else {
        return String::new();
    };
    let minimale = architecture.version_minimale();
    if version >= u64::from(minimale) {
        return String::new();
    }
    format!(
        "{} demande une version plus récente de llama.cpp (b{minimale} ou plus ; ce moteur est la b{version}). Installez-la : {INSTALLER}.",
        architecture.nom()
    )
}

/// Ce qu'un llama.cpp ne connaît pas d'un modèle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Inconnu {
    Architecture,
    /// Son découpage du texte (« pre-tokenizer »).
    Decoupage,
}

/// Ce que cette ligne dit ne pas connaître, quand elle le dit.
fn nom_inconnu(motif: &LazyLock<Option<Regex>>, ligne: &str) -> Option<String> {
    let trouve = motif.as_ref()?.captures(ligne)?;
    Some(trouve.get(1)?.as_str().to_string())
}

/// Ce que llama.cpp dit, en chargeant un modèle, ne pas connaître de lui, et son nom : la dernière ligne qui le dit.
pub fn inconnu_du_moteur(journal: &[String]) -> Option<(Inconnu, String)> {
    static ARCHITECTURE: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)unknown (?:model )?architecture:?\s*'?([A-Za-z0-9_.-]+)'?").ok());
    static DECOUPAGE: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)unknown pre-tokenizer type:?\s*'?([A-Za-z0-9_.-]+)'?").ok());
    journal.iter().rev().find_map(|ligne| {
        nom_inconnu(&ARCHITECTURE, ligne)
            .map(|nom| (Inconnu::Architecture, nom))
            .or_else(|| nom_inconnu(&DECOUPAGE, ligne).map(|nom| (Inconnu::Decoupage, nom)))
    })
}

/// Le projecteur d'un modèle, ce qui lui fait voir les images, que llama.cpp dit ne pas connaître.
fn projecteur_inconnu(journal: &[String]) -> Option<String> {
    static PROJECTEUR: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)unknown projector type:?\s*'?([A-Za-z0-9_.-]+)'?").ok());
    journal.iter().rev().find_map(|ligne| nom_inconnu(&PROJECTEUR, ligne))
}

/// llama.cpp dit-il que le fichier lui-même est abîmé ou incomplet ? Aucune autre version ne le lira.
pub fn fichier_abime(journal: &[String]) -> bool {
    journal.iter().any(|ligne| {
        let bas = ligne.to_ascii_lowercase();
        ["corrupted or incomplete", "not within the file bounds", "invalid magic"]
            .iter()
            .any(|dit| bas.contains(dit))
    })
}

/// L'erreur de la carte elle-même qui a arrêté llama.cpp, telle qu'il la dit : « CUDA error: unknown error », suivie de
/// « ggml-cuda.cu:115: CUDA error » (ROCm : pareil). Rien : la carte n'y est pour rien.
pub fn erreur_de_la_carte(journal: &[String]) -> Option<String> {
    static ERREUR: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"\b(?:CUDA|ROCm) error(: .+)?$").ok());
    let motif = ERREUR.as_ref()?;
    let dites: Vec<_> = journal
        .iter()
        .filter_map(|ligne| motif.captures(ligne.trim_end()))
        .collect();
    // Celle qui dit laquelle, sinon la dernière.
    let dite = dites.iter().find(|dite| dite.get(1).is_some()).or(dites.last())?;
    dite.get(0).map(|dite| dite.as_str().chars().take(200).collect())
}

/// Ce que llama.cpp dit l'avoir arrêté en chargeant un modèle (« error loading model: … »), tel quel.
pub fn cause_dite(journal: &[String]) -> Option<String> {
    let cause = journal
        .iter()
        .rev()
        .find_map(|ligne| ligne.split_once("error loading model: "))
        .map(|(_, cause)| cause.trim())?;
    let dit: String = cause.chars().take(200).collect();
    (!dit.is_empty()).then(|| Probleme::new(Code::MoteurDit).avec("dit", dit).texte())
}

/// Ce que llama.cpp dit quand il ne connaît pas l'architecture d'un modèle ou ses images, ou que son fichier est abîmé, dit
/// à l'utilisateur : quoi faire.
pub fn modele_illisible(journal: &[String]) -> String {
    match inconnu_du_moteur(journal) {
        Some((Inconnu::Architecture, nom)) => modele_illisible_par(&format!("architecture « {nom} »")),
        Some((Inconnu::Decoupage, nom)) => modele_illisible_par(&format!("découpage du texte « {nom} »")),
        None if fichier_abime(journal) => Probleme::new(Code::GgufAbime).texte(),
        None => projecteur_inconnu(journal)
            .map(|nom| modele_illisible_par(&format!("ses images, « {nom} »")))
            .unwrap_or_default(),
    }
}

/// La même phrase, pour ce qui manque au moteur déjà dit en mots (« architecture « nemochonk » »).
pub fn modele_illisible_par(raison: &str) -> String {
    format!("Ce moteur llama.cpp ne sait pas lire ce modèle ({raison}). Installez la version récente : {INSTALLER}.")
}

/// Une requête au modèle local telle que son profil la veut : `corps` tel quel, sans profil ni réglage. Avec un profil :
/// son mot pour une réflexion coupée, et son tirage à la place de celui du chat. Puis la `temperature` que l'utilisateur
/// lui a choisie. (Une requête qui demande son tirage, comme les titres et les prompts du Studio, le garde.)
pub fn requete_locale(architecture: Option<Architecture>, temperature: Temperature, corps: &Value) -> Value {
    requete_au_tirage(architecture, &Map::new(), temperature, corps)
}

/// La même, avec le tirage que ses auteurs ont écrit dans son fichier (`du_fichier`), avant celui de la table.
pub fn requete_au_tirage(
    architecture: Option<Architecture>,
    du_fichier: &Map<String, Value>,
    temperature: Temperature,
    corps: &Value,
) -> Value {
    let Value::Object(objet) = corps else {
        return corps.clone();
    };
    let mut resultat: Map<String, Value> = objet.clone();
    if let (Some(silence), Some(Value::Object(options))) = (
        architecture.and_then(Architecture::silence),
        objet.get("chat_template_kwargs"),
    ) && options.get("enable_thinking") == Some(&Value::Bool(false))
    {
        let mut options = options.clone();
        if let Value::Object(silence) = silence {
            options.extend(silence);
        }
        resultat.insert("chat_template_kwargs".into(), Value::Object(options));
    }
    let egal = |cle: &str, valeur: f64| objet.get(cle).and_then(Value::as_f64) == Some(valeur);
    let (chaleur, top_p, top_k) = TIRAGE_CHAT;
    if egal("temperature", chaleur) && egal("top_p", top_p) && egal("top_k", top_k as f64) {
        if let Some(Value::Object(tirage)) = architecture.map(Architecture::tirage) {
            resultat.extend(tirage);
        }
        resultat.extend(du_fichier.clone());
        if let Some(choisie) = temperature.valeur() {
            resultat.insert("temperature".into(), json!(choisie));
        }
    }
    Value::Object(resultat)
}

#[cfg(test)]
mod essais;
