//! Où va un modèle de l'architecture `qwen4exp`, compté d'après les octets de ses tenseurs, la mémoire libre de la
//! carte et la mémoire vive libre : rien n'y est réglé pour un ordinateur. Un tel modèle est un mélange d'experts
//! (256 par couche, 8 servent à chaque jeton) avec une table de n-grammes (`per_layer_token_embd`, 13 Gio en
//! Q4_K_M) lue sur le disque ligne à ligne, jamais chargée.
//!
//! Mesuré le 5/12 avec Qwen4-35B-A3B Q4_K_M (36 Go), llama.cpp b12977, une RTX 4070 SUPER 12 Go, 32 Go de mémoire
//! vive (claude_design/qwen4exp/RAPPORT.md) : tout demandé à la carte, 8 mots par seconde ; les experts de 29
//! couches sur le processeur, 57 ; tous les experts sur le processeur et 5 000 Mio d'entre eux gardés sur la carte
//! (`--moe-cache-mib`), 62 à 75 ; le processeur seul, 18 à 20. Les estimations de mémoire (le contexte, les
//! tampons) sont celles de llama.cpp pour cette architecture, retrouvées à 1 % près par le compte ci-dessous.

use crate::besoin::{Mesure, Mesures};
use crate::contexte;
use crate::gguf::Disposition;
use crate::placement::{GIO, MIO, Materiel, Placement, arrondi, marge_de_carte, milliers};
use moodix_core::{Code, Probleme};

/// Le type d'un contexte gardé.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TypeContexte {
    F16,
    Q8_0,
    Q4_0,
}

impl TypeContexte {
    /// Les octets d'une valeur gardée (llama.cpp : un bloc de 32 valeurs et son échelle).
    fn octets(self) -> f64 {
        match self {
            TypeContexte::F16 => 2.0,
            TypeContexte::Q8_0 => 34.0 / 32.0,
            TypeContexte::Q4_0 => 18.0 / 32.0,
        }
    }

    pub fn nom(self) -> &'static str {
        match self {
            TypeContexte::F16 => "f16",
            TypeContexte::Q8_0 => "q8_0",
            TypeContexte::Q4_0 => "q4_0",
        }
    }

    pub(crate) fn bits(self) -> &'static str {
        match self {
            TypeContexte::F16 => "16 bits",
            TypeContexte::Q8_0 => "8 bits",
            TypeContexte::Q4_0 => "4 bits",
        }
    }
}

/// Ce que le moteur prend sur la carte à côté du modèle ; mesuré de 100 à 210 Mio avec CUDA.
pub(crate) const MOTEUR: f64 = 256.0 * MIO;
/// Le plus petit contexte où ce placement descend avant de quitter la carte : celui de tous les LLM.
const PLUS_PETIT_CONTEXTE: f64 = contexte::MIN as f64;

/// Les parties du modèle, en octets.
#[derive(Debug, Clone, PartialEq)]
pub struct Parties {
    pub couches: usize,
    /// Les experts de chaque couche que le moteur calcule.
    pub experts: Vec<f64>,
    /// La table lue sur le disque.
    pub table: f64,
    pub jetons: f64,
    /// Les dernières couches, qui devinent les jetons suivants : le moteur les laisse de côté.
    pub a_part: f64,
    pub base: f64,
    /// Ce que `base` tient de chaque couche calculée (hors experts), et ce qu'il tient hors des couches (la sortie :
    /// `output.weight`, sur la carte de la dernière couche).
    pub fixes: Vec<f64>,
    pub sortie: f64,
    /// Les couches qui gardent les valeurs de chaque jeton (une attention) ; les autres gardent un état.
    pub attentions: Vec<bool>,
    /// Les valeurs d'un jeton gardé.
    pub valeurs: f64,
    /// L'état des couches sans attention, quelle que soit la longueur de la conversation.
    pub etat: f64,
    pub largeur: f64,
    /// Un modèle qui repasse dans une boucle de couches : l'ordre où les experts quittent la carte, ceux qui servent le
    /// moins d'abord. Vide : aucune boucle, les premières couches d'abord.
    pub ordre: Vec<usize>,
    /// Ce que le moteur a compté, pour un contexte de `demande` jetons ; il passe avant les formules d'ici.
    pub mesures: Mesures,
    pub demande: f64,
}

impl Parties {
    fn mesurees(mut self, materiel: &Materiel) -> Self {
        let experts: f64 = self.experts.iter().sum();
        if let Some(poids) = materiel.mesures.poids().filter(|poids| *poids > experts) {
            self.sortie = (self.sortie + poids - experts - self.base).max(0.0);
            self.base = poids - experts;
        }
        self.mesures = materiel.mesures;
        self.demande = f64::from(materiel.contexte);
        self
    }

    /// Les experts de chaque couche, dans l'ordre où ils quittent la carte.
    fn sortants(&self) -> Vec<f64> {
        if self.ordre.is_empty() {
            return self.experts.clone();
        }
        self.ordre.iter().map(|couche| self.experts[*couche]).collect()
    }
}

/// Les couches où le modèle repasse, et combien de fois (`…loop.start`, `…loop.end`, `…loop.count`).
fn boucle(disposition: &Disposition, couches: usize) -> Option<(std::ops::Range<usize>, f64)> {
    let lire = |cle: &str| entier(disposition, cle) as usize;
    let (debut, fin, fois) = (lire("loop.start"), lire("loop.end"), entier(disposition, "loop.count"));
    (fois > 1.0 && debut < fin && fin <= couches).then_some((debut..fin, fois))
}

fn entier(disposition: &Disposition, cle: &str) -> f64 {
    let cle = format!("{}.{cle}", disposition.architecture);
    match disposition.metadonnees.get(&cle) {
        Some(valeur) if valeur.is_u64() || valeur.is_i64() => valeur.as_f64().unwrap_or(0.0),
        Some(_) | None => 0.0,
    }
}

/// Le numéro de couche d'un tenseur `blk.N.…`.
fn couche(nom: &str) -> Option<f64> {
    let reste = nom.strip_prefix("blk.")?;
    let (chiffres, _) = reste.split_once('.')?;
    if chiffres.is_empty() || !chiffres.bytes().all(|octet| octet.is_ascii_digit()) {
        return None;
    }
    chiffres.parse::<f64>().ok()
}

/// `\.ffn_.*_exps\.` : un tenseur d'experts.
fn d_experts(nom: &str) -> bool {
    nom.match_indices(".ffn_")
        .any(|(debut, _)| nom[debut + 5..].contains("_exps."))
}

/// Les têtes gardées de la couche `rang` : la valeur de sa couche quand l'en-tête en donne une par couche (un modèle
/// hybride, où les couches sans tête ne gardent rien de chaque jeton), sinon celle de toutes (1 quand rien n'est dit).
fn tetes_de(disposition: &Disposition, rang: usize) -> f64 {
    let cle = format!("{}.attention.head_count_kv", disposition.architecture);
    match disposition.metadonnees.get(&cle) {
        Some(serde_json::Value::Array(liste)) => liste.get(rang).and_then(serde_json::Value::as_f64).unwrap_or(0.0),
        Some(_) | None => match entier(disposition, "attention.head_count_kv") {
            0.0 => 1.0,
            tetes => tetes,
        },
    }
}

/// Les parties d'un modèle d'après sa disposition ; rien quand elle ne les dit pas (pas de couches, pas d'experts).
pub fn parties(disposition: &Disposition) -> Option<Parties> {
    toutes_les_parties(disposition).filter(|parties| parties.experts.iter().sum::<f64>() > 0.0)
}

/// La mémoire de ce modèle entier sur ses cartes, quand son moteur ne la dit pas ; rien quand son fichier ne la dit pas
/// non plus.
pub fn estimer(disposition: &Disposition, jetons: f64, genre: TypeContexte) -> Option<Mesure> {
    let parties = toutes_les_parties(disposition)?;
    // Sans sortie à lui, un modèle met une seconde fois la table de ses jetons sur la carte.
    let a_lui = disposition.tenseurs.keys().any(|nom| nom.starts_with("output."));
    let sortie = if a_lui { 0.0 } else { parties.jetons };
    Some(Mesure {
        poids: parties.base + parties.experts.iter().sum::<f64>() + sortie,
        contexte: octets_contexte(&parties, jetons, genre),
        calcul: octets_calcul(&parties, jetons, genre),
    })
}

/// Les mêmes, d'un modèle dense aussi.
fn toutes_les_parties(disposition: &Disposition) -> Option<Parties> {
    let blocs = entier(disposition, "block_count");
    let couches = blocs - entier(disposition, "nextn_predict_layers");
    if disposition.tenseurs.is_empty() || !(1.0..=1024.0).contains(&couches) {
        return None;
    }
    let nombre = couches as usize;
    let mut experts = vec![0.0; nombre];
    let mut fixes = vec![0.0; nombre];
    let mut attentions = vec![false; nombre];
    let mut sortie = 0.0;
    let (mut table, mut jetons, mut a_part, mut base, mut attention) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for (nom, &octets) in &disposition.tenseurs {
        let octets = octets as f64;
        let sienne = couche(nom);
        match sienne {
            Some(rang) if rang >= couches => a_part += octets,
            Some(rang) if d_experts(nom) => experts[rang as usize] += octets,
            Some(_) | None if nom.starts_with("per_layer_token_embd.") => table += octets,
            Some(_) | None if nom.starts_with("token_embd.") => jetons += octets,
            Some(rang) => {
                base += octets;
                fixes[rang as usize] += octets;
                if (nom.ends_with(".attn_k.weight") || nom.ends_with(".attn_qkv.weight"))
                    && tetes_de(disposition, rang as usize) > 0.0
                {
                    attention += 1.0;
                    attentions[rang as usize] = true;
                }
            }
            None => {
                base += octets;
                sortie += octets;
            }
        }
    }
    let largeur = entier(disposition, "embedding_length");
    let cle = match entier(disposition, "attention.key_length") {
        0.0 => largeur / entier(disposition, "attention.head_count").max(1.0),
        cle => cle,
    };
    let boucle = boucle(disposition, nombre);
    let dedans = |rang: &usize| boucle.as_ref().is_some_and(|(couches, _)| couches.contains(rang));
    // Chaque passage dans une couche garde ses propres valeurs.
    let fois = |rang: &usize| boucle.as_ref().filter(|_| dedans(rang)).map_or(1.0, |(_, fois)| *fois);
    let ordre = if boucle.is_some() {
        let (repassees, une_fois): (Vec<usize>, Vec<usize>) = (0..nombre).partition(dedans);
        [une_fois, repassees].concat()
    } else {
        Vec::new()
    };
    let valeur = match entier(disposition, "attention.value_length") {
        0.0 => cle,
        valeur => valeur,
    };
    let valeurs = (0..nombre)
        .filter(|rang| attentions[*rang])
        .map(|rang| (tetes_de(disposition, rang) * (cle + valeur) + cle) * fois(&rang))
        .sum();
    Some(Parties {
        couches: nombre,
        experts,
        table,
        jetons,
        a_part,
        base,
        fixes,
        sortie,
        attentions,
        valeurs,
        etat: (couches - attention)
            * entier(disposition, "ssm.inner_size")
            * entier(disposition, "ssm.state_size")
            * 4.0,
        largeur,
        ordre,
        mesures: Mesures::default(),
        demande: 1.0,
    })
}

/// Les octets d'un contexte de `jetons` gardé en `genre`.
pub fn octets_contexte(parties: &Parties, jetons: f64, genre: TypeContexte) -> f64 {
    if let Some(mesure) = parties.mesures.de(genre) {
        return (mesure.contexte * jetons / parties.demande).max(parties.etat);
    }
    arrondi(jetons * parties.valeurs * genre.octets()) + parties.etat
}

/// Les tampons où llama.cpp calcule (par lots de 512 jetons) : 509 Mio à 8 K, 525 à 64 K, 580 à 262 K pour un
/// modèle large de 2 048, et 491 de plus au-delà de 131 K quand le contexte n'est pas gardé en 16 bits.
pub fn octets_calcul(parties: &Parties, jetons: f64, genre: TypeContexte) -> f64 {
    if let Some(mesure) = parties.mesures.de(genre) {
        return mesure.calcul;
    }
    let au_dela = if genre != TypeContexte::F16 && jetons > 131_072.0 {
        512.0 * MIO
    } else {
        0.0
    };
    let largeur = if parties.largeur == 0.0 {
        2048.0
    } else {
        parties.largeur
    };
    arrondi(tampons(largeur, jetons) + au_dela)
}

/// Les tampons d'un modèle de cette largeur, sa conversation gardée en 16 bits.
pub fn tampons(largeur: f64, jetons: f64) -> f64 {
    largeur / 2048.0 * 507.0 * MIO + jetons * 293.0
}

/// Le projecteur sur la carte : son fichier et le tampon où il voit une image, qui grandit avec lui (248 Mio mesurés
/// pour un projecteur de 858 Mio, 813 pour un de 3 219 Mio).
pub fn octets_projecteur(taille: f64) -> f64 {
    if taille > 0.0 {
        taille + (256.0 * MIO).max(taille / 4.0)
    } else {
        0.0
    }
}

/// Le contexte gardé en 16 bits, ou en 8 quand il ne tient pas en 16, ou quand cela garde au moins une couche
/// d'experts de plus sur la carte (`hors` : les octets d'experts qui n'y sont pas). Après un manque de mémoire, en 8
/// d'abord : un nouvel essai ne prend jamais plus que le précédent. Celui que l'utilisateur a choisi est suivi.
fn choisir_type<T>(
    parties: &Parties,
    materiel: &Materiel,
    essayer: impl Fn(TypeContexte) -> Option<T>,
    hors: impl Fn(&T) -> f64,
) -> Option<T> {
    if let Some(voulu) = materiel.conversation {
        return essayer(voulu);
    }
    if materiel.essai > 0 {
        return essayer(TypeContexte::Q8_0);
    }
    let couche = parties
        .experts
        .iter()
        .copied()
        .filter(|octets| *octets > 0.0)
        .fold(f64::INFINITY, f64::min);
    match (essayer(TypeContexte::F16), essayer(TypeContexte::Q8_0)) {
        (Some(large), Some(compact)) => {
            let tout = hors(&compact) == 0.0 && hors(&large) > 0.0;
            Some(if tout || hors(&large) - hors(&compact) >= couche {
                compact
            } else {
                large
            })
        }
        (large, compact) => large.or(compact),
    }
}

/// Le contexte demandé, ou, quand il ne tient pas même avec tous les experts en mémoire vive, la moitié, jusqu'au plus
/// petit.
fn contexte_qui_tient<T>(demande: f64, essayer: impl Fn(f64) -> Option<T>) -> Option<T> {
    let mut jetons = demande;
    loop {
        if let Some(trouve) = essayer(jetons) {
            return Some(trouve);
        }
        if jetons <= PLUS_PETIT_CONTEXTE {
            return None;
        }
        jetons = PLUS_PETIT_CONTEXTE.max((jetons / 2.0 / 1024.0).floor() * 1024.0);
    }
}

fn gigaoctets(octets: f64) -> f64 {
    arrondi(octets / GIO).max(1.0)
}

fn lent(manque: f64) -> String {
    format!(
        "Ce modèle risque d’être lent sur cet ordinateur : il lui manque environ {} Go de mémoire vive.",
        gigaoctets(manque)
    )
}

/// La mémoire vive que ce lancement a pour le modèle : libre, moins ce qui en reste aux autres. Celle qui est
/// réservée ne peut plus être reprise : il en reste 4 Go au moins, comme llama.cpp en laisse (`--moe-cache-fit`).
fn vive(materiel: &Materiel, reserve: bool) -> f64 {
    let garde = if reserve { 4.0 * GIO } else { 2.0 * GIO };
    materiel
        .ram
        .map_or(f64::INFINITY, |ram| ram.libre - garde.max(ram.totale / 10.0))
}

/// Ce lancement peut-il réserver `hote` octets de mémoire vive ? Pas quand son moteur ne sait pas le faire, qu'elle
/// n'est pas connue, ou après deux manques de mémoire.
fn reservable(materiel: &Materiel, hote: f64) -> bool {
    materiel.savoir.reserve && materiel.ram.is_some() && materiel.essai < 2 && hote <= vive(materiel, true)
}

/// `--load-mode none` : les experts de la mémoire vive y sont copiés et réservés pour la carte, au lieu d'être lus dans
/// le fichier à la demande. Mesuré le 22/12 avec NemoChonk 95B, 9 Gio d'experts en mémoire vive : elle garde 8 Go
/// libres au lieu de 0,2, une demande de 1 500 jetons est lue trois fois plus vite, et la première réponse va aussi
/// vite que les suivantes. Une table lue sur le disque (`--lazy-mode on`) le reste.
fn reserver(reserve: bool) -> Vec<String> {
    if reserve {
        vec!["--load-mode".into(), "none".into()]
    } else {
        Vec::new()
    }
}

/// `--cache-ram` : ce qui reste de mémoire vive (`reste`) pour les conversations gardées à côté de celle en cours
/// (8 Gio d'ordinaire).
fn cache_conversations(reste: f64) -> Vec<String> {
    // Assez de place (ou une mémoire sans limite connue) : rien à dire.
    if reste.is_nan() || reste >= 8.0 * GIO {
        return Vec::new();
    }
    let mio = ((reste / MIO / 256.0).floor() * 256.0).max(1024.0);
    vec!["--cache-ram".into(), format!("{mio:.0}")]
}

pub(crate) fn garde(genre: TypeContexte) -> Vec<String> {
    match genre {
        TypeContexte::F16 => Vec::new(),
        TypeContexte::Q8_0 | TypeContexte::Q4_0 => vec![
            "--cache-type-k".into(),
            genre.nom().into(),
            "--cache-type-v".into(),
            genre.nom().into(),
        ],
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Voie {
    Carte,
    /// Ceux des premières couches en mémoire vive, et la taille du cache qui garde les plus demandés sur la carte.
    Cache {
        sur_processeur: usize,
        taille: f64,
    },
    Couches(usize),
}

struct Plan {
    jetons: f64,
    genre: TypeContexte,
    vu: bool,
    sur_carte: f64,
    voie: Voie,
    hote: f64,
    /// Les octets d'experts que la carte ne tient pas.
    hors: f64,
}

/// `--lazy-mode on` : la table d'un modèle qui en a une (`per_layer_token_embd`) est lue sur le disque, jamais
/// chargée ; rien pour les autres (un llama.cpp plus ancien ne connaît pas cet argument).
fn lecture_a_la_demande(parties: &Parties) -> Vec<String> {
    if parties.table > 0.0 {
        vec!["--lazy-mode".to_string(), "on".to_string()]
    } else {
        Vec::new()
    }
}

/// Le placement (`moePlacement`). `essai` : après un lancement qui a manqué de mémoire, la moitié de la place des
/// experts sur la carte, puis aucune.
pub fn placer(disposition: &Disposition, materiel: &Materiel) -> Placement {
    let Some(parties) = parties(disposition).map(|parties| parties.mesurees(materiel)) else {
        return Placement::vide();
    };
    if materiel.couches_gpu <= 0 {
        return processeur_seul(&parties, materiel);
    }
    // Une carte que personne n'a pu mesurer : llama.cpp place le modèle d'après ce qu'il voit de libre.
    let Some(carte) = materiel
        .carte
        .filter(|carte| carte.totale > 0.0 && carte.libre.is_finite())
    else {
        return a_l_aveugle(
            &parties,
            materiel,
            "placement laissé à llama.cpp (mémoire de la carte inconnue)",
        );
    };
    let budget = carte.libre - marge_de_carte(carte.totale) - MOTEUR;
    let plan = contexte_qui_tient(f64::from(materiel.contexte), |jetons| {
        choisir_type(
            &parties,
            materiel,
            |genre| poser(&parties, materiel, budget, jetons, genre),
            |plan| plan.hors,
        )
    });
    match plan {
        Some(plan) => dire(&plan, &parties, materiel),
        // Trop petite pour le modèle lui-même.
        None => Placement {
            couches_gpu: Some(0),
            ..processeur_seul(&parties, materiel)
        },
    }
}

/// Le processeur seul : tout en mémoire vive, sauf la table.
/// Le placement que personne ne peut compter : laissé à llama.cpp ; après un manque de mémoire, sans les experts sur les
/// cartes (ni leur retour pour lire un message : `--no-op-offload`), puis sans les cartes.
fn a_l_aveugle(parties: &Parties, materiel: &Materiel, dit: &str) -> Placement {
    let mut args = lecture_a_la_demande(parties);
    match materiel.essai {
        0 => Placement {
            args,
            dit: dit.into(),
            ajuste: true,
            ..Placement::default()
        },
        1 => {
            args.extend(["--cpu-moe", "--no-op-offload"].map(String::from));
            args.extend(garde(materiel.conversation.unwrap_or(TypeContexte::Q8_0)));
            Placement {
                args,
                dit: format!("tous les experts sur le processeur{NOUVEL_ESSAI}"),
                ..Placement::default()
            }
        }
        _ => Placement {
            couches_gpu: Some(0),
            ..processeur_seul(parties, materiel)
        },
    }
}

fn processeur_seul(parties: &Parties, materiel: &Materiel) -> Placement {
    let contexte = f64::from(materiel.contexte);
    let libre = vive(materiel, false);
    let hote = |genre| {
        parties.experts.iter().sum::<f64>()
            + parties.base
            + parties.jetons
            + materiel.projecteur
            + octets_contexte(parties, contexte, genre)
    };
    let genre = materiel.conversation.unwrap_or(if hote(TypeContexte::F16) <= libre {
        TypeContexte::F16
    } else {
        TypeContexte::Q8_0
    });
    let hote = hote(genre);
    let seul = "Ce modèle sera lent sur cet ordinateur : il tourne sur le processeur seul";
    let mut args = lecture_a_la_demande(parties);
    args.extend(garde(genre));
    args.extend(cache_conversations(libre - hote));
    Placement {
        args,
        dit: format!("sur le processeur seul, contexte en {}", genre.bits()),
        avis: Some(if hote > libre {
            format!(
                "{seul}, et il lui manque environ {} Go de mémoire vive.",
                gigaoctets(hote - libre)
            )
        } else {
            format!("{seul}.")
        }),
        ..Placement::default()
    }
}

/// Le modèle sur une carte qui a `budget` octets pour lui ; rien quand elle ne le tient pas, même sans ses experts.
fn poser(parties: &Parties, materiel: &Materiel, budget: f64, jetons: f64, genre: TypeContexte) -> Option<Plan> {
    let fixe = parties.base + octets_contexte(parties, jetons, genre) + octets_calcul(parties, jetons, genre);
    if fixe > budget {
        return None;
    }
    let sortants = parties.sortants();
    let experts: f64 = sortants.iter().sum();
    let projecteur = octets_projecteur(materiel.projecteur);
    let vu = projecteur > 0.0 && materiel.essai < 2 && budget - fixe - projecteur >= projecteur;
    let place_projecteur = if vu { projecteur } else { 0.0 };
    let part = match materiel.essai {
        0 => 1.0,
        1 => 0.5,
        _ => 0.0,
    };
    let reste = ((budget - fixe - place_projecteur) * part).max(0.0);
    let autre = parties.jetons + if vu { 0.0 } else { materiel.projecteur };
    // `en_vive` : les experts en mémoire vive ; `tenus` : ceux d'entre eux que la carte garde aussi.
    let plan = |voie: Voie, en_vive: f64, tenus: f64| Plan {
        jetons,
        genre,
        vu,
        sur_carte: fixe + place_projecteur + MOTEUR + experts - en_vive + tenus,
        voie,
        hote: en_vive + autre,
        hors: en_vive - tenus,
    };
    if reste >= experts {
        return Some(plan(Voie::Carte, 0.0, 0.0));
    }
    if let Some(cache) = cache::permise(materiel, autre)
        .and_then(|vive| cache::chercher(&cache::Couches::seules(&sortants), &[reste], vive))
    {
        let voie = Voie::Cache {
            sur_processeur: cache.sur_processeur,
            taille: cache.taille,
        };
        return Some(plan(voie, cache.hote, cache.tenus));
    }
    // Un moteur qui ne sait pas réserver la mémoire vive, mais elle tient tous les experts : tous sur le processeur, les
    // plus utilisés gardés sur la carte (mesuré le 5/12).
    if materiel.savoir.cache
        && !materiel.savoir.reserve
        && experts + autre <= vive(materiel, false)
        && reste >= experts * cache::PART_UTILE
    {
        let taille = (reste / MIO).floor() * MIO;
        let voie = Voie::Cache {
            sur_processeur: parties.couches,
            taille,
        };
        return Some(plan(voie, experts, taille));
    }
    // Les dernières couches sur la carte, autant qu'il en tient d'entières ; les premières sur le processeur.
    let mut sur_processeur = parties.couches;
    let mut pris = 0.0;
    while sur_processeur > 0 && pris + sortants[sur_processeur - 1] <= reste {
        sur_processeur -= 1;
        pris += sortants[sur_processeur];
    }
    Some(plan(Voie::Couches(sur_processeur), experts - pris, 0.0))
}

/// Les arguments de ce plan, et ce qui en est dit.
fn dire(plan: &Plan, parties: &Parties, materiel: &Materiel) -> Placement {
    let mut args = lecture_a_la_demande(parties);
    args.extend(garde(plan.genre));
    let (sur_processeur, taille) = match plan.voie {
        Voie::Carte => (0, 0.0),
        Voie::Cache { sur_processeur, taille } => (sur_processeur, taille),
        Voie::Couches(sur_processeur) => (sur_processeur, 0.0),
    };
    let reserve = plan.voie != Voie::Carte && reservable(materiel, plan.hote);
    let (experts, mut dit) = placer_les_experts(parties, sur_processeur, taille, reserve);
    args.extend(experts);
    if dit.is_empty() {
        dit = "tout le modèle sur la carte".into();
    }
    if materiel.projecteur > 0.0 && !plan.vu {
        args.push("--no-mmproj-offload".into());
    }
    let reste = vive(materiel, reserve) - plan.hote;
    args.extend(cache_conversations(reste));
    dit.push_str(&dire_le_contexte(materiel, plan.jetons, plan.genre));
    if materiel.projecteur > 0.0 {
        dit.push_str(if plan.vu {
            ", projecteur sur la carte"
        } else {
            ", projecteur sur le processeur"
        });
    }
    if materiel.essai > 0 {
        dit.push_str(NOUVEL_ESSAI);
    }
    Placement {
        args,
        dit,
        avis: Some(avis(materiel, plan.jetons, -reste)),
        attendu: Some(plan.sur_carte),
        contexte: (plan.jetons != f64::from(materiel.contexte)).then_some(plan.jetons as u32),
        // Tout sur la carte : rien de ses poids dans la mémoire vive qu'une création demanderait.
        entier: plan.voie == Voie::Carte,
        hors: reserve.then(|| plan.hors / parties.experts.iter().sum::<f64>()),
        ..Placement::default()
    }
}

pub(crate) const PLUSIEURS: &str = "placement laissé à llama.cpp (plusieurs cartes graphiques)";
const NOUVEL_ESSAI: &str = " (nouvel essai après un manque de mémoire)";

/// Les arguments qui gardent les experts des `sur_processeur` premières couches en mémoire vive, les plus demandés dans
/// un cache de `taille` octets sur la carte (0 : aucun), et ce qui en est dit.
fn placer_les_experts(parties: &Parties, sur_processeur: usize, taille: f64, reserve: bool) -> (Vec<String>, String) {
    if sur_processeur == 0 {
        return (Vec::new(), String::new());
    }
    let (mut args, mut dit) = if sur_processeur >= parties.couches {
        (vec!["--cpu-moe".to_string()], "tous les experts".to_string())
    } else if let Some(sortis) = parties.ordre.get(..sur_processeur) {
        (
            experts_sur_processeur(sortis),
            format!("experts de {sur_processeur} couches sur {}", parties.couches),
        )
    } else {
        (
            vec!["--n-cpu-moe".to_string(), sur_processeur.to_string()],
            format!("experts de {sur_processeur} couches sur {}", parties.couches),
        )
    };
    dit.push_str(if reserve {
        " en mémoire vive réservée"
    } else {
        " sur le processeur"
    });
    if taille > 0.0 {
        let mio = (taille / MIO).floor();
        args.extend(["--moe-cache-mib".to_string(), format!("{mio:.0}")]);
        dit.push_str(&format!(
            ", les plus utilisés gardés sur la carte ({} Mio)",
            milliers(mio)
        ));
    }
    args.extend(reserver(reserve));
    (args, dit)
}

/// Les arguments qui gardent en mémoire vive les experts de ces couches, quand ce ne sont pas les premières.
fn experts_sur_processeur(couches: &[usize]) -> Vec<String> {
    let numeros = couches.iter().map(usize::to_string).collect::<Vec<_>>().join("|");
    vec![
        "--override-tensor".to_string(),
        format!("blk\\.({numeros})\\.ffn_.*_exps\\.=CPU"),
    ]
}

fn dire_le_contexte(materiel: &Materiel, jetons: f64, genre: TypeContexte) -> String {
    let reduit = if jetons == f64::from(materiel.contexte) {
        String::new()
    } else {
        format!("réduit à {} tokens ", milliers(jetons))
    };
    format!(", contexte {reduit}en {}", genre.bits())
}

/// Ce que l'utilisateur apprend : la mémoire vive qui manque (`manque` positif), et un contexte plus petit que le sien.
fn avis(materiel: &Materiel, jetons: f64, manque: f64) -> String {
    let mut dits = Vec::new();
    if manque > 0.0 {
        dits.push(lent(manque));
    }
    if jetons != f64::from(materiel.contexte) {
        dits.push(
            Probleme::new(Code::MoteurContexteReduit)
                .avec("demande", milliers(f64::from(materiel.contexte)))
                .avec("reduit", milliers(jetons))
                .texte(),
        );
    }
    dits.join(" ")
}

mod cache;
pub mod cartes;

#[cfg(test)]
mod essais;
