//! Le placement sur plusieurs cartes avec de faux modèles (leur disposition seule : des noms de tenseurs et leurs
//! octets) et de fausses cartes : rien n'y est mesuré, tout y est compté.

use std::collections::BTreeMap;

use serde_json::{Map, json};

use super::*;

const MIO_U: u64 = 1024 * 1024;

/// Un mélange d'experts : `couches` couches calculées (plus `devine` qui devinent les jetons suivants), des experts de
/// `experts` Mio par couche sauf les couches sans experts (`denses`), une attention toutes les 4 couches.
fn modele(couches: u64, devine: u64, experts: u64, denses: &[u64]) -> Disposition {
    let mut metadonnees = Map::new();
    metadonnees.insert("general.architecture".into(), json!("faux_moe"));
    metadonnees.insert("faux_moe.block_count".into(), json!(couches + devine));
    metadonnees.insert("faux_moe.nextn_predict_layers".into(), json!(devine));
    metadonnees.insert("faux_moe.embedding_length".into(), json!(3072));
    metadonnees.insert("faux_moe.attention.head_count_kv".into(), json!(1));
    metadonnees.insert("faux_moe.attention.key_length".into(), json!(256));
    metadonnees.insert("faux_moe.ssm.inner_size".into(), json!(1536));
    metadonnees.insert("faux_moe.ssm.state_size".into(), json!(128));
    let mut tenseurs = BTreeMap::new();
    tenseurs.insert("token_embd.weight".to_string(), 330 * MIO_U);
    tenseurs.insert("output.weight".to_string(), 528 * MIO_U);
    for couche in 0..couches + devine {
        tenseurs.insert(format!("blk.{couche}.attn_norm.weight"), 38 * MIO_U);
        if couche % 4 == 3 {
            tenseurs.insert(format!("blk.{couche}.attn_k.weight"), MIO_U);
        }
        if !denses.contains(&couche) {
            tenseurs.insert(format!("blk.{couche}.ffn_up_exps.weight"), experts * MIO_U / 2);
            tenseurs.insert(format!("blk.{couche}.ffn_down_exps.weight"), experts * MIO_U / 2);
        }
    }
    Disposition {
        architecture: "faux_moe".into(),
        metadonnees,
        tenseurs,
        taille: 0,
        fichiers: Vec::new(),
    }
}

/// Le gros modèle : 40 couches (et une qui devine), 29 avec des experts de 1 176 Mio, 36 Go en tout.
fn gros() -> Disposition {
    modele(40, 1, 1176, &[0, 1, 2, 6, 11, 16, 21, 26, 31, 35, 38])
}

fn carte(totale_mio: f64, libre_mio: f64) -> Memoire {
    Memoire {
        totale: totale_mio * MIO,
        libre: libre_mio * MIO,
    }
}

fn materiel(contexte: u32, projecteur: f64) -> Materiel {
    Materiel {
        carte: None,
        ram: Some(Memoire {
            totale: 32.0 * GIO,
            libre: 24.0 * GIO,
        }),
        contexte,
        projecteur,
        couches_gpu: 999,
        essai: 0,
    }
}

fn valeur<'a>(placement: &'a Placement, nom: &str) -> Option<&'a str> {
    let rang = placement.args.iter().position(|arg| arg == nom)?;
    placement.args.get(rang + 1).map(String::as_str)
}

fn split(placement: &Placement) -> Vec<usize> {
    valeur(placement, "--tensor-split")
        .unwrap()
        .split(',')
        .map(|n| n.parse().unwrap())
        .collect()
}

/// Ce que chaque carte tient, recompté ici sans le placement : ses couches (et leurs experts au-delà des N premières),
/// la sortie sur la dernière.
fn charges(disposition: &Disposition, comptes: &[usize], sur_processeur: usize) -> Vec<f64> {
    let parties = parties(disposition).unwrap();
    let mut debut = 0;
    comptes
        .iter()
        .enumerate()
        .map(|(rang, compte)| {
            let fin = (debut + compte).min(parties.couches);
            let mut octets: f64 = (debut..fin)
                .map(|c| parties.fixes[c] + if c < sur_processeur { 0.0 } else { parties.experts[c] })
                .sum();
            if rang == comptes.len() - 1 {
                octets += parties.sortie;
            }
            debut = fin;
            octets
        })
        .collect()
}

/// Deux cartes inégales (24 et 12 Go, la plus libre d'abord) : les experts des premières couches en mémoire vive, le
/// moins possible ; chaque carte garde sa marge ; la sortie et la couche qui devine comptent sur la dernière.
#[test]
fn deux_cartes_inegales() {
    let cartes = [carte(24576.0, 22800.0), carte(12282.0, 11900.0)];
    let placement = placer(&gros(), &materiel(65536, 0.0), &cartes);
    let comptes = split(&placement);
    assert_eq!(
        comptes.iter().sum::<usize>(),
        42,
        "40 couches, celle qui devine et la sortie"
    );
    let sur_processeur: usize = valeur(&placement, "--n-cpu-moe").unwrap().parse().unwrap();
    assert!((1..20).contains(&sur_processeur), "{placement:?}");
    // Le contexte n'est pas touché, et rien n'est dit lent : la mémoire vive tient ces experts.
    assert_eq!(placement.contexte, None);
    assert_eq!(placement.avis.as_deref(), Some(""));
    assert!(
        !placement.args.contains(&"--lazy-mode".to_string()),
        "pas de table à lire sur le disque"
    );
    // Chaque carte sous sa place, sa marge (5 % de la carte) et ses tampons gardés.
    let couches = [comptes[0], comptes[1] - 2];
    let tenues = charges(&gros(), &couches, sur_processeur);
    for (tenue, carte) in tenues.iter().zip(&cartes) {
        assert!(*tenue < carte.libre - carte.totale / 20.0 - GIO, "{tenue} {carte:?}");
    }
    // Avec 4 Go de plus de libre, moins d'experts en mémoire vive : le compte suit la place mesurée.
    let plus = placer(
        &gros(),
        &materiel(65536, 0.0),
        &[carte(24576.0, 23800.0), carte(12282.0, 12282.0 + 3000.0)],
    );
    let plus_n: usize = valeur(&plus, "--n-cpu-moe").unwrap().parse().unwrap();
    assert!(plus_n < sur_processeur, "{plus:?}");
    assert!(placement.dit.starts_with(&format!(
        "réparti sur 2 cartes ({} et {} couches), experts de {sur_processeur} couches sur 40 sur le processeur",
        couches[0], couches[1]
    )));
}

/// Le projecteur de vision va sur la première carte : il y prend la place de couches d'experts.
#[test]
fn le_projecteur_va_sur_la_premiere_carte() {
    let cartes = [carte(24576.0, 22800.0), carte(12282.0, 11900.0)];
    let sans = placer(&gros(), &materiel(65536, 0.0), &cartes);
    let avec = placer(&gros(), &materiel(65536, 3.1 * GIO), &cartes);
    let n = |placement: &Placement| valeur(placement, "--n-cpu-moe").unwrap().parse::<usize>().unwrap();
    assert!(n(&avec) > n(&sans), "{avec:?}");
    assert!(!avec.args.contains(&"--no-mmproj-offload".to_string()));
    assert!(avec.dit.ends_with(", projecteur sur la première carte"), "{}", avec.dit);
}

/// Un modèle qui tient sur les deux cartes : tout y va, sans experts en mémoire vive.
#[test]
fn un_modele_qui_tient_va_tout_entier_sur_les_cartes() {
    let petit = modele(40, 0, 400, &[]);
    let placement = placer(
        &petit,
        &materiel(32768, 0.0),
        &[carte(24576.0, 22800.0), carte(12282.0, 11900.0)],
    );
    assert_eq!(valeur(&placement, "--n-cpu-moe"), None);
    assert!(placement.entier);
    assert_eq!(split(&placement).iter().sum::<usize>(), 41);
}

/// Trois cartes égales : chacune une part, à la même part de sa place.
#[test]
fn trois_cartes() {
    let cartes = [carte(12282.0, 11900.0); 3];
    let placement = placer(&gros(), &materiel(32768, 0.0), &cartes);
    let comptes = split(&placement);
    assert_eq!(comptes.len(), 3);
    assert_eq!(comptes.iter().sum::<usize>(), 42);
    assert!(comptes.iter().all(|compte| *compte >= 10), "{comptes:?}");
}

/// Des cartes trop petites pour le modèle même sans ses experts : le contexte d'abord, puis le processeur seul.
#[test]
fn des_cartes_trop_petites() {
    let cartes = [carte(4096.0, 1500.0), carte(4096.0, 1500.0)];
    let placement = placer(&gros(), &materiel(65536, 0.0), &cartes);
    assert_eq!(placement.couches_gpu, Some(0));
    assert!(placement.dit.starts_with("sur le processeur seul"), "{}", placement.dit);
}

/// Après un manque de mémoire, la marge de chaque carte double : plus d'experts en mémoire vive.
#[test]
fn un_nouvel_essai_prend_plus_de_marge() {
    let cartes = [carte(24576.0, 22800.0), carte(12282.0, 11900.0)];
    let premier = placer(&gros(), &materiel(65536, 0.0), &cartes);
    let second = placer(
        &gros(),
        &Materiel {
            essai: 1,
            ..materiel(65536, 0.0)
        },
        &cartes,
    );
    let n = |placement: &Placement| valeur(placement, "--n-cpu-moe").unwrap().parse::<usize>().unwrap();
    assert!(n(&second) > n(&premier));
    assert!(second.dit.ends_with("(nouvel essai après un manque de mémoire)"));
}

/// La répartition seule : à la même part de la place de chaque carte, sinon chacune au plus.
#[test]
fn la_repartition_partage_la_marge() {
    // Dix couches d'un octet ; deux cartes de 8 et 4 : 6 et 4 à la même part, la sortie avec la dernière.
    assert_eq!(repartir(&[1.0; 10], &[8.0, 4.0], 0.0), Some(vec![7, 3]));
    assert_eq!(repartir(&[1.0; 10], &[6.0, 6.0], 1.0), Some(vec![6, 4]));
    assert_eq!(repartir(&[1.0; 10], &[5.0, 5.0], 1.0), None);
}

/// Un modèle hybride donne ses têtes gardées couche par couche : seules celles qui en ont gardent quelque chose de
/// chaque jeton (ici une couche sur quatre, au lieu de toutes celles qui ont une attention).
#[test]
fn un_modele_hybride_ne_garde_que_ses_couches_a_tetes() {
    let mut hybride = gros();
    let toutes = parties(&hybride).unwrap();
    assert_eq!(toutes.attentions.iter().filter(|a| **a).count(), 10);
    // Toutes les couches ont une attention, et l'en-tête dit leurs têtes une à une.
    for couche in 0..40 {
        hybride.tenseurs.insert(format!("blk.{couche}.attn_k.weight"), MIO_U);
    }
    let tetes: Vec<u32> = (0..41).map(|c| u32::from(c % 8 == 7)).collect();
    hybride
        .metadonnees
        .insert("faux_moe.attention.head_count_kv".into(), json!(tetes));
    let parties = parties(&hybride).unwrap();
    assert_eq!(parties.attentions.iter().filter(|a| **a).count(), 5);
    // Par couche gardée : 1 tête × (256 + 256) + 256.
    assert_eq!(parties.valeurs, 5.0 * 768.0);
}

/// Le projecteur sur la carte : son fichier et un tampon qui grandit avec lui (256 Mio au moins).
#[test]
fn le_tampon_du_projecteur_grandit_avec_lui() {
    assert_eq!(octets_projecteur(0.0), 0.0);
    assert_eq!(octets_projecteur(858.0 * MIO), (858.0 + 256.0) * MIO);
    assert_eq!(octets_projecteur(3219.0 * MIO), 3219.0 * MIO * 1.25);
}
