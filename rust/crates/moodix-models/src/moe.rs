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

use crate::contexte;
use crate::gguf::Disposition;
use crate::placement::{GIO, MIO, Materiel, Placement, arrondi, marge_de_carte, milliers};

/// Le type d'un contexte gardé.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TypeContexte {
    F16,
    Q8_0,
    Q4_0,
}

const TYPES: [TypeContexte; 3] = [TypeContexte::F16, TypeContexte::Q8_0, TypeContexte::Q4_0];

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

    fn bits(self) -> &'static str {
        match self {
            TypeContexte::F16 => "16 bits",
            TypeContexte::Q8_0 => "8 bits",
            TypeContexte::Q4_0 => "4 bits",
        }
    }

    fn rang(self) -> usize {
        match self {
            TypeContexte::F16 => 0,
            TypeContexte::Q8_0 => 1,
            TypeContexte::Q4_0 => 2,
        }
    }
}

/// Ce que le moteur prend sur la carte à côté du modèle ; mesuré de 100 à 210 Mio avec CUDA.
const MOTEUR: f64 = 256.0 * MIO;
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
                if nom.ends_with(".attn_k.weight") && tetes_de(disposition, rang as usize) > 0.0 {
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
    if experts.iter().sum::<f64>() == 0.0 {
        return None;
    }
    let cle = entier(disposition, "attention.key_length");
    let valeur = match entier(disposition, "attention.value_length") {
        0.0 => cle,
        valeur => valeur,
    };
    let valeurs = (0..nombre)
        .filter(|rang| attentions[*rang])
        .map(|rang| tetes_de(disposition, rang) * (cle + valeur) + cle)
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
        largeur: entier(disposition, "embedding_length"),
    })
}

/// Les octets d'un contexte de `jetons` gardé en `genre`.
pub fn octets_contexte(parties: &Parties, jetons: f64, genre: TypeContexte) -> f64 {
    arrondi(jetons * parties.valeurs * genre.octets()) + parties.etat
}

/// Les tampons où llama.cpp calcule (par lots de 512 jetons) : 509 Mio à 8 K, 525 à 64 K, 580 à 262 K pour un
/// modèle large de 2 048, et 491 de plus au-delà de 131 K quand le contexte n'est pas gardé en 16 bits.
pub fn octets_calcul(parties: &Parties, jetons: f64, genre: TypeContexte) -> f64 {
    let large = if parties.largeur == 0.0 {
        2048.0
    } else {
        parties.largeur
    } / 2048.0;
    let au_dela = if genre != TypeContexte::F16 && jetons > 131_072.0 {
        512.0 * MIO
    } else {
        0.0
    };
    arrondi(large * 507.0 * MIO + jetons * 293.0 + au_dela)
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

/// Le type du contexte : 16 bits tant qu'il prend moins d'un cinquième de `place`, puis 8, puis 4.
fn type_contexte(parties: &Parties, jetons: f64, place: f64, depuis: usize) -> TypeContexte {
    TYPES[depuis.min(2)..]
        .iter()
        .copied()
        .find(|genre| octets_contexte(parties, jetons, *genre) <= place / 5.0)
        .unwrap_or(TypeContexte::Q4_0)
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

fn garde(genre: TypeContexte) -> Vec<String> {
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
    Cache(f64),
    Couches(usize),
}

struct Plan {
    jetons: f64,
    genre: TypeContexte,
    vu: bool,
    sur_carte: f64,
    voie: Voie,
    hote: f64,
    manque: f64,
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
    let Some(parties) = parties(disposition) else {
        return Placement::vide();
    };
    let toujours = || lecture_a_la_demande(&parties);
    let experts: f64 = parties.experts.iter().sum();
    let reserve = materiel.ram.map_or(0.0, |ram| (2.0 * GIO).max(ram.totale / 10.0));
    let hote_libre = materiel.ram.map_or(f64::INFINITY, |ram| ram.libre - reserve);
    // Ce qui reste de mémoire vive pour les conversations gardées à côté de celle en cours (8 Gio d'ordinaire).
    let cache_conversations = |hote: f64| -> Vec<String> {
        let reste = hote_libre - hote;
        // Assez de place (ou une mémoire sans limite connue) : rien à dire.
        if reste.is_nan() || reste >= 8.0 * GIO {
            return Vec::new();
        }
        let mio = ((reste / MIO / 256.0).floor() * 256.0).max(1024.0);
        vec!["--cache-ram".into(), format!("{mio:.0}")]
    };
    let contexte = f64::from(materiel.contexte);
    let projecteur = materiel.projecteur;

    // Le processeur seul : tout en mémoire vive, sauf la table.
    if materiel.couches_gpu <= 0 {
        let genre = type_contexte(
            &parties,
            contexte,
            materiel.ram.map_or(f64::INFINITY, |ram| ram.totale),
            0,
        );
        let hote = experts + parties.base + parties.jetons + projecteur + octets_contexte(&parties, contexte, genre);
        let seul = "Ce modèle sera lent sur cet ordinateur : il tourne sur le processeur seul";
        let mut args = toujours();
        args.extend(garde(genre));
        args.extend(cache_conversations(hote));
        return Placement {
            args,
            dit: format!("sur le processeur seul, contexte en {}", genre.bits()),
            avis: Some(if hote > hote_libre {
                format!(
                    "{seul}, et il lui manque environ {} Go de mémoire vive.",
                    gigaoctets(hote - hote_libre)
                )
            } else {
                format!("{seul}.")
            }),
            ..Placement::default()
        };
    }
    // Une carte que personne n'a pu mesurer : llama.cpp place le modèle d'après ce qu'il voit de libre.
    let Some(carte) = materiel
        .carte
        .filter(|carte| carte.totale > 0.0 && carte.libre.is_finite())
    else {
        return Placement {
            args: toujours(),
            dit: "placement laissé à llama.cpp (mémoire de la carte inconnue)".into(),
            ajuste: true,
            ..Placement::default()
        };
    };
    let marge = marge_de_carte(carte.totale);
    let budget = carte.libre - marge - MOTEUR;
    let part = match materiel.essai {
        0 => 1.0,
        1 => 0.5,
        _ => 0.0,
    };
    let mut meilleur: Option<Plan> = None;
    // Du type où le contexte tient vers de plus compacts, tant que la mémoire vive manque pour les experts.
    for depuis in type_contexte(&parties, contexte, carte.totale, 0).rang()..TYPES.len() {
        let mut jetons = contexte;
        let mut genre = type_contexte(&parties, jetons, carte.totale, depuis);
        let fixe = |jetons: f64, genre: TypeContexte| {
            parties.base + octets_contexte(&parties, jetons, genre) + octets_calcul(&parties, jetons, genre)
        };
        // Une carte trop petite pour le contexte demandé : il est divisé par deux, jusqu'au plus petit.
        while fixe(jetons, genre) > budget && jetons > PLUS_PETIT_CONTEXTE {
            jetons = PLUS_PETIT_CONTEXTE.max((jetons / 2.0 / 1024.0).floor() * 1024.0);
            genre = TypeContexte::Q4_0;
        }
        // Trop petite pour le modèle lui-même : le processeur seul.
        if fixe(jetons, genre) > budget {
            let seul = Materiel {
                carte: None,
                couches_gpu: 0,
                essai: 0,
                ..*materiel
            };
            return Placement {
                couches_gpu: Some(0),
                ..placer(disposition, &seul)
            };
        }
        let fixe = fixe(jetons, genre);
        let projecteur_carte = octets_projecteur(projecteur);
        let vu = projecteur_carte > 0.0 && materiel.essai < 2 && budget - fixe - projecteur_carte >= projecteur_carte;
        let place_projecteur = if vu { projecteur_carte } else { 0.0 };
        let reste = ((budget - fixe - place_projecteur) * part).max(0.0);
        let autre = parties.jetons + if vu { 0.0 } else { projecteur };
        let sur_carte = fixe + place_projecteur + MOTEUR;
        let (voie, hote, sur_carte) = if reste >= experts {
            (Voie::Carte, autre, sur_carte + experts)
        } else if experts + autre <= hote_libre && reste >= experts / 5.0 {
            // La mémoire vive tient tous les experts : tous sur le processeur, les plus utilisés gardés sur la carte.
            let cache = (reste / MIO).floor();
            (Voie::Cache(cache), experts + autre, sur_carte + cache * MIO)
        } else {
            // Les dernières couches sur la carte, autant qu'il en tient d'entières ; les premières sur le processeur.
            let mut sur_processeur = parties.couches;
            let mut pris = 0.0;
            while sur_processeur > 0 && pris + parties.experts[sur_processeur - 1] <= reste {
                sur_processeur -= 1;
                pris += parties.experts[sur_processeur];
            }
            (Voie::Couches(sur_processeur), experts - pris + autre, sur_carte + pris)
        };
        let manque = (hote - hote_libre).max(0.0);
        let plan = Plan {
            jetons,
            genre,
            vu,
            sur_carte,
            voie,
            hote,
            manque,
        };
        let fin = manque == 0.0 || jetons != contexte;
        if meilleur.as_ref().is_none_or(|meilleur| plan.manque < meilleur.manque) {
            meilleur = Some(plan);
        }
        if fin {
            break;
        }
    }
    let Some(plan) = meilleur else {
        return Placement::vide();
    };
    let mut args = toujours();
    args.extend(garde(plan.genre));
    let mut dit = match plan.voie {
        Voie::Carte => "tout le modèle sur la carte".to_string(),
        Voie::Cache(cache) => {
            args.extend(["--cpu-moe".into(), "--moe-cache-mib".into(), format!("{cache:.0}")]);
            format!(
                "experts sur le processeur, les plus utilisés gardés sur la carte ({} Mio)",
                milliers(arrondi(cache * MIO / MIO))
            )
        }
        Voie::Couches(sur_processeur) if sur_processeur >= parties.couches => {
            args.push("--cpu-moe".into());
            "tous les experts sur le processeur".to_string()
        }
        Voie::Couches(sur_processeur) => {
            args.extend(["--n-cpu-moe".into(), sur_processeur.to_string()]);
            format!(
                "experts de {sur_processeur} couches sur {} sur le processeur",
                parties.couches
            )
        }
    };
    if projecteur > 0.0 && !plan.vu {
        args.push("--no-mmproj-offload".into());
    }
    args.extend(cache_conversations(plan.hote));
    let reduit = if plan.jetons == contexte {
        String::new()
    } else {
        format!("réduit à {} tokens ", milliers(plan.jetons))
    };
    dit.push_str(&format!(", contexte {reduit}en {}", plan.genre.bits()));
    if projecteur > 0.0 {
        dit.push_str(if plan.vu {
            ", projecteur sur la carte"
        } else {
            ", projecteur sur le processeur"
        });
    }
    if materiel.essai > 0 {
        dit.push_str(" (nouvel essai après un manque de mémoire)");
    }
    Placement {
        args,
        dit,
        avis: Some(if plan.manque > 0.0 {
            lent(plan.manque)
        } else {
            String::new()
        }),
        attendu: Some(plan.sur_carte),
        contexte: (plan.jetons != contexte).then_some(plan.jetons as u32),
        // Tout sur la carte : rien de ses poids dans la mémoire vive qu'une création demanderait.
        entier: plan.voie == Voie::Carte,
        ..Placement::default()
    }
}

pub mod cartes;

#[cfg(test)]
mod essais;
