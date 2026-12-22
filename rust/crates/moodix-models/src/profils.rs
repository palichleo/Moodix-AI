//! Ce qu'un modèle de chat local demande en plus de la façon ordinaire de le lancer, d'après l'architecture que
//! son GGUF déclare (jamais d'après le nom de son fichier). Une architecture absente de la table ne change rien :
//! les mêmes arguments pour llama-server, la même requête, à l'octet près.

use std::path::Path;
use std::sync::LazyLock;

use moodix_core::{Code, Probleme};
use regex::Regex;
use serde_json::{Map, Value, json};

use crate::gguf::{self, Disposition, Entete, LIMITE_DISPOSITION, LIMITE_ENTETE};
use crate::moe::{self, TypeContexte};
use crate::placement::{GIO, MIO, Materiel, Memoire, Placement, Savoir};

/// Le tirage que le chat demande à tout modèle local (`chatPayload`).
pub const TIRAGE_CHAT: (f64, f64, i64) = (0.7, 0.95, 20);

/// Les experts (les tenseurs `ffn_*_exps` d'un mélange d'experts) des couches listées gardés en mémoire vive, sur le
/// processeur : ce qui ne tient pas sur la carte. Dits par leurs noms, comme `--override-tensor` les prend.
pub fn experts_sur_processeur(couches: &[u32]) -> Vec<String> {
    let liste: Vec<String> = couches.iter().map(u32::to_string).collect();
    vec![
        "--override-tensor".into(),
        format!("blk\\.({})\\.ffn_.*_exps\\.=CPU", liste.join("|")),
    ]
}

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

    /// Son placement se compte d'après les tenseurs du fichier (moe.rs).
    fn compte_les_tenseurs(self) -> bool {
        match self {
            Architecture::Inkling2 => false,
            Architecture::Qwen4 => true,
        }
    }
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

/// Le profil d'un modèle : son architecture connue, son en-tête, et (Qwen4) sa disposition (rien quand ses
/// tenseurs ne se lisent pas).
#[derive(Debug, Clone, PartialEq)]
pub struct Profil {
    pub architecture: Architecture,
    pub entete: Entete,
    pub disposition: Option<Disposition>,
}

/// L'en-tête du modèle à `chemin` (`modelHeader`, ses 2 premiers Mio).
pub fn entete(chemin: &Path) -> Option<Entete> {
    gguf::entete(chemin, LIMITE_ENTETE)
}

/// Le profil du modèle à `chemin`, ou rien : une architecture que la table ne connaît pas (la plupart).
pub fn profil(chemin: &Path) -> Option<Profil> {
    let entete = entete(chemin)?;
    let architecture = Architecture::depuis(&entete.architecture)?;
    let disposition = if architecture.compte_les_tenseurs() {
        gguf::disposition(chemin, LIMITE_DISPOSITION)
    } else {
        None
    };
    Some(Profil {
        architecture,
        entete,
        disposition,
    })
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
    /// Rien : un modèle que Moodix compte, des couches choisies à la main, le processeur seul, la dictée, la voix.
    pub dense: Option<Dense>,
    /// Ce que son llama.cpp sait faire des experts d'un modèle que Moodix compte.
    pub savoir: Savoir,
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

/// La disposition d'après laquelle Moodix compte le placement d'un modèle : celle de son profil (Qwen4), ou, pour
/// une architecture que la table ne connaît pas, celle de tout mélange d'experts dont les tenseurs se lisent (ses
/// tenseurs `ffn_*_exps`). Rien pour les autres (lancés comme avant) et pour Inkling 2 (placé à part).
pub fn disposition_comptee(chemin: &Path, profil: Option<&Profil>) -> Option<Disposition> {
    match profil {
        Some(profil) => profil.disposition.clone(),
        None => gguf::disposition(chemin, LIMITE_DISPOSITION).filter(|disposition| moe::parties(disposition).is_some()),
    }
}

/// Les arguments de llama-server pour ce profil sur cette machine.
pub fn placement(profil: Option<&Profil>, lancement: &Lancement) -> Placement {
    placer(
        profil,
        profil.and_then(|profil| profil.disposition.as_ref()),
        &[],
        lancement,
    )
}

/// Le placement d'un modèle, du plus particulier au plus général : Inkling 2 a le sien ; un modèle que Moodix compte
/// (`compte`, `disposition_comptee`) est placé d'après ses tenseurs, sur une carte ou sur `cartes` (la mémoire de
/// chacune, dans l'ordre où llama.cpp les voit, quand le modèle en a plusieurs) ; un modèle dense du chat
/// (`Dense`) est laissé à l'ajustement de llama.cpp quand son moteur l'a ; les autres sont lancés tels que demandés.
/// Après un manque de mémoire (`essai`), chacun descend d'un cran.
pub fn placer(
    profil: Option<&Profil>,
    compte: Option<&Disposition>,
    cartes: &[Memoire],
    lancement: &Lancement,
) -> Placement {
    let mut placement = placer_seul(profil, compte, cartes, lancement);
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

fn placer_seul(
    profil: Option<&Profil>,
    compte: Option<&Disposition>,
    cartes: &[Memoire],
    lancement: &Lancement,
) -> Placement {
    let plusieurs = lancement.plusieurs && lancement.couches_gpu > 0;
    if let Some(profil) = profil.filter(|profil| profil.architecture == Architecture::Inkling2) {
        let premier = if plusieurs {
            Placement {
                ajuste: true,
                dit: PLUSIEURS.into(),
                ..Placement::vide()
            }
        } else {
            inkling(&profil.entete, lancement)
        };
        // Après un manque de mémoire : sa façon prudente (si ce n'était pas déjà elle), puis le processeur seul.
        return match lancement.essai {
            0 => premier,
            1 if premier != prudent() => prudent(),
            _ => processeur_seul(),
        };
    }
    let Some(disposition) = compte else {
        return lancement
            .dense
            .map_or_else(Placement::vide, |dense| placer_dense(dense, lancement));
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
        conversation: lancement.conversation,
    };
    if !plusieurs {
        return moe::placer(disposition, &materiel(lancement.carte));
    }
    if cartes.len() > 1 {
        return moe::cartes::placer(disposition, &materiel(None), cartes);
    }
    // Plusieurs cartes que personne n'a pu mesurer : llama.cpp les remplit lui-même.
    let reste = moe::placer(disposition, &materiel(None));
    if reste.ajuste {
        Placement {
            dit: PLUSIEURS.into(),
            ..reste
        }
    } else {
        reste
    }
}

const PLUSIEURS: &str = "placement laissé à llama.cpp (plusieurs cartes graphiques)";

fn processeur_seul() -> Placement {
    Placement {
        couches_gpu: Some(0),
        ..Placement::vide()
    }
}

/// Un modèle dense du chat. Avec `--fit`, llama.cpp met sur le processeur ce qui ne tient pas ; après un manque de
/// mémoire il reçoit une marge plus grande (moodix-engines), et le projecteur va sur le processeur au dernier essai.
/// Sans : la moitié des couches, puis le processeur seul.
fn placer_dense(dense: Dense, lancement: &Lancement) -> Placement {
    if dense.ajuste {
        let mut args = Vec::new();
        if lancement.essai >= 2 && lancement.projecteur > 0.0 {
            args.push("--no-mmproj-offload".to_string());
        }
        return Placement {
            args,
            ajuste: true,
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

/// La façon d'Inkling 2 qui tient le moins sur la carte : les experts sur le processeur, et llama.cpp qui ne les
/// ramène pas sur la carte pour lire un prompt (6,9 Go là-bas) : --no-op-offload. Mesuré sur la carte de 12 Go seule.
fn prudent() -> Placement {
    Placement {
        args: vec![
            "--override-tensor".into(),
            "\\.ffn_.*_exps\\.=CPU".into(),
            "--no-op-offload".into(),
        ],
        dit: "tous les experts sur le processeur (réglage prudent, non mesuré sur une petite carte)".into(),
        ..Placement::default()
    }
}

/// Inkling 2 : mesuré sur une RTX 4070 SUPER 12 Go avec Inkling 2 Mini UD-Q4_K_M, 16,6 Go
/// (F:\Programmation\essai-inkling\RAPPORT.md) : les experts des couches passées une fois sur le processeur, ceux
/// de la boucle sur la carte, 31 à 35 mots par seconde ; tous les experts sur le processeur, 11 à 15.
fn inkling(entete: &Entete, lancement: &Lancement) -> Placement {
    // Rien sur la carte : rien à placer.
    if lancement.couches_gpu <= 0 {
        return Placement::vide();
    }
    let entier = |cle: &str| {
        entete
            .metadonnees
            .get(cle)
            .filter(|valeur| valeur.is_u64() || valeur.is_i64())
            .and_then(Value::as_i64)
    };
    let (blocs, debut, fin) = (
        entier("inkling2_loop.block_count"),
        entier("inkling2_loop.loop.start"),
        entier("inkling2_loop.loop.end"),
    );
    let (Some(blocs), Some(debut), Some(fin)) = (blocs, debut, fin) else {
        return prudent();
    };
    if debut < 1 || fin <= debut || fin > blocs || blocs > 512 {
        return prudent();
    }
    // Une carte inconnue (pas de nvidia-smi, un autre fabricant) : la façon prudente.
    let Some(carte) = lancement.carte.filter(|carte| *carte > 0.0) else {
        return prudent();
    };
    let contexte = f64::from(lancement.contexte);
    // Tout le modèle sur la carte quand elle le tient avec de la marge. Estimé, pas mesuré : le fichier, le
    // contexte à 32 Kio par jeton (+ 240 Mio), le projecteur, et 2,5 Gio pour les tampons, CUDA et l'écran.
    let place_contexte = contexte * 32.0 * 1024.0 + 240.0 * MIO;
    if entete.taille as f64 + place_contexte + lancement.projecteur + 2.5 * GIO <= carte {
        return Placement {
            entier: true,
            ..Placement::vide()
        };
    }
    if carte < 11.5 * GIO {
        return prudent();
    }
    let hors: Vec<u32> = (0..debut)
        .chain(fin..blocs)
        .filter_map(|couche| u32::try_from(couche).ok())
        .collect();
    // Mesuré : jusqu'à 32 K, la boucle sur la carte (pic de 11,0 à 11,5 Go ; 11,8 avec le projecteur).
    if lancement.contexte <= 32768 {
        return Placement {
            args: experts_sur_processeur(&hors),
            dit: format!("experts de {} couches sur le processeur", hors.len()),
            ..Placement::default()
        };
    }
    // Mesuré à 64 K avec le projecteur : la boucle gardée sur la carte, le contexte en 8 bits, pic de 11,65 à
    // 11,80 Go, 27 à 39 mots par seconde.
    if lancement.contexte <= 65536 {
        let mut args = experts_sur_processeur(&hors);
        args.extend(["--cache-type-k", "q8_0", "--cache-type-v", "q8_0"].map(String::from));
        return Placement {
            args,
            dit: format!(
                "experts de {} couches sur le processeur, contexte en 8 bits",
                hors.len()
            ),
            ..Placement::default()
        };
    }
    prudent()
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

const INSTALLER: &str = "Paramètres › Application › Ordinateur et moteurs, « Installer » sur la ligne llama.cpp";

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

/// Ce que llama.cpp dit, en chargeant un modèle, ne pas connaître de lui, et son nom : la dernière ligne qui le dit.
pub fn inconnu_du_moteur(journal: &[String]) -> Option<(Inconnu, String)> {
    static ARCHITECTURE: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)unknown (?:model )?architecture:?\s*'?([A-Za-z0-9_.-]+)'?").ok());
    static DECOUPAGE: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)unknown pre-tokenizer type:?\s*'?([A-Za-z0-9_.-]+)'?").ok());
    let trouve = |motif: &LazyLock<Option<Regex>>, ligne: &str| {
        motif
            .as_ref()
            .and_then(|motif| motif.captures(ligne))
            .and_then(|trouve| trouve.get(1))
            .map(|nom| nom.as_str().to_string())
    };
    journal.iter().rev().find_map(|ligne| {
        trouve(&ARCHITECTURE, ligne)
            .map(|nom| (Inconnu::Architecture, nom))
            .or_else(|| trouve(&DECOUPAGE, ligne).map(|nom| (Inconnu::Decoupage, nom)))
    })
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

/// Ce que llama.cpp dit quand il ne connaît pas l'architecture d'un modèle, ou que son fichier est abîmé, dit à
/// l'utilisateur : quoi faire.
pub fn modele_illisible(journal: &[String]) -> String {
    match inconnu_du_moteur(journal) {
        Some((Inconnu::Architecture, nom)) => modele_illisible_par(&format!("architecture « {nom} »")),
        Some((Inconnu::Decoupage, nom)) => modele_illisible_par(&format!("découpage du texte « {nom} »")),
        None if fichier_abime(journal) => Probleme::new(Code::GgufAbime).texte(),
        None => String::new(),
    }
}

/// La même phrase, pour ce qui manque au moteur déjà dit en mots (« architecture « nemochonk » »).
pub fn modele_illisible_par(raison: &str) -> String {
    format!("Ce moteur llama.cpp ne sait pas lire ce modèle ({raison}). Installez la version récente : {INSTALLER}.")
}

/// Une requête au modèle local telle que son profil la veut : `corps` tel quel, sans profil. Avec un : son mot
/// pour une réflexion coupée, et son tirage à la place de celui du chat (une requête qui demande le sien, comme
/// les prompts du Studio, le garde).
pub fn requete_locale(architecture: Option<Architecture>, corps: &Value) -> Value {
    let (Some(architecture), Value::Object(objet)) = (architecture, corps) else {
        return corps.clone();
    };
    let mut resultat: Map<String, Value> = objet.clone();
    if let (Some(silence), Some(Value::Object(options))) = (architecture.silence(), objet.get("chat_template_kwargs"))
        && options.get("enable_thinking") == Some(&Value::Bool(false))
    {
        let mut options = options.clone();
        if let Value::Object(silence) = silence {
            options.extend(silence);
        }
        resultat.insert("chat_template_kwargs".into(), Value::Object(options));
    }
    let egal = |cle: &str, valeur: f64| objet.get(cle).and_then(Value::as_f64) == Some(valeur);
    let (temperature, top_p, top_k) = TIRAGE_CHAT;
    if egal("temperature", temperature)
        && egal("top_p", top_p)
        && egal("top_k", top_k as f64)
        && let Value::Object(tirage) = architecture.tirage()
    {
        resultat.extend(tirage);
    }
    Value::Object(resultat)
}

#[cfg(test)]
mod essais;
