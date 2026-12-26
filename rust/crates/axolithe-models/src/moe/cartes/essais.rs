//! Le placement sur plusieurs cartes avec de faux modèles (leur disposition seule : des noms de tenseurs et leurs
//! octets) et de fausses cartes : rien n'y est mesuré, tout y est compté.

use std::collections::BTreeMap;

use serde_json::{Map, json};

use super::{Placement, *};
use crate::besoin::Mesure;
use crate::moe::octets_calcul;
use crate::placement::{GIO, MIO, Savoir};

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
        savoir: Savoir::default(),
        mesure: None,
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

/// Le placement, sans tête MTP.
fn placer(disposition: &Disposition, materiel: &Materiel, cartes: &[Memoire]) -> Placement {
    super::placer(disposition, materiel, cartes, 0.0)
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
    assert!(!placement.conversation_en_vive);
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
/// Ce que chaque carte tient d'un modèle entier : ensemble, ses poids et sa conversation une fois ; sur chacune, ses tampons.
/// Rien n'en est dit quand il n'est pas entier.
#[test]
fn ce_qu_un_modele_entier_prend_sur_chaque_carte() {
    let mesure = Mesure {
        poids: 30_000.0 * MIO,
        contexte: 3_000.0 * MIO,
        calcul: 500.0 * MIO,
    };
    let mut materiel = materiel(131_072, 800.0 * MIO);
    materiel.mesure = Some(mesure);
    // 28 couches d'experts de 1 000 Mio : le reste des 30 000 est hors d'eux.
    let modele = modele(28, 0, 1000, &[]);
    let cartes = [carte(24_576.0, 23_500.0), carte(16_384.0, 15_800.0)];
    let placement = placer(&modele, &materiel, &cartes);
    assert!(placement.entier, "{}", placement.dit);
    let [grande, petite] = placement.prises[..] else {
        panic!("{:?}", placement.prises);
    };
    let ensemble = mesure.poids + mesure.contexte + 2.0 * (mesure.calcul + MOTEUR) + octets_projecteur(800.0 * MIO);
    assert!(
        (grande + petite - ensemble).abs() < MIO,
        "{} {}",
        (grande + petite) / MIO,
        ensemble / MIO
    );
    for (prise, carte) in [(grande, cartes[0]), (petite, cartes[1])] {
        assert!(prise <= carte.libre - marge_de_carte(carte.totale), "{}", prise / MIO);
    }
    let trop_petites = [carte(24_576.0, 23_500.0), carte(8192.0, 7000.0)];
    let placement = placer(&modele, &materiel, &trop_petites);
    assert!(!placement.entier && placement.prises.is_empty(), "{}", placement.dit);
}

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

/// Une carte qu'un autre programme remplit n'empêche pas de se servir de celle qui est libre : le modèle s'y met comme si
/// elle était seule.
#[test]
fn une_carte_pleine_laisse_la_carte_libre_servir() {
    let (libre, pleine) = (carte(12282.0, 11900.0), carte(24576.0, 900.0));
    for contexte in [32_768, 262_144] {
        let demande = materiel(contexte, 900.0 * MIO);
        let seule = super::super::placer(
            &gros(),
            &Materiel {
                carte: Some(libre),
                ..demande
            },
        );
        assert_eq!(seule.couches_gpu, None, "{seule:?}");
        for pleines in 1..4 {
            let mut cartes = vec![libre];
            cartes.extend(vec![pleine; pleines]);
            let placement = placer(&gros(), &demande, &cartes);
            assert_eq!(
                (placement.couches_gpu, &placement.args),
                (None, &seule.args),
                "{placement:?}"
            );
            assert_eq!(placement.cartes, Some(1));
            assert_eq!(placement.suite, seule.suite);
            assert!(
                placement.dit.ends_with(match pleines {
                    1 => ", sans la carte la moins libre",
                    2 => ", sans les 2 cartes les moins libres",
                    _ => ", sans les 3 cartes les moins libres",
                }),
                "{}",
                placement.dit
            );
        }
    }
    // Deux libres et une pleine : comme les deux libres.
    let libres = [carte(24576.0, 23264.0), libre];
    let demande = materiel(65536, 0.0);
    let trois = placer(&gros(), &demande, &[libres[0], libres[1], carte(8192.0, 700.0)]);
    assert_eq!(trois.args, placer(&gros(), &demande, &libres).args);
    assert_eq!(trois.cartes, Some(2));
}

/// Les octets d'experts qu'un placement laisse hors des cartes, cache compris ; tout le modèle, au processeur seul.
fn hors(placement: &Placement) -> f64 {
    let experts = parties(&gros()).unwrap().experts;
    if placement.couches_gpu == Some(0) {
        return f64::INFINITY;
    }
    let sur_processeur = if placement.args.iter().any(|arg| arg == "--cpu-moe") {
        experts.len()
    } else {
        nombre(placement, "--n-cpu-moe")
    };
    let hote = experts[..sur_processeur].iter().sum::<f64>();
    cache::manque(hote, (nombre(placement, "--moe-cache-mib") as f64 * MIO).min(hote))
}

/// Quoi que d'autres programmes prennent d'une carte, la donner au modèle ne le ralentit jamais : il ne lui manque pas plus
/// d'experts que sans elle, et elle n'est gardée que quand elle en tient.
#[test]
fn une_carte_de_plus_ne_rend_jamais_le_modele_plus_lent() {
    let mut gardees = [0, 0];
    for (totale, savoir) in [
        (24576.0, COMPLET),
        (24576.0, Savoir::default()),
        (8192.0, COMPLET),
        (8192.0, Savoir::default()),
    ] {
        for pas in 0..46 {
            let demande = Materiel {
                savoir,
                ram: Some(Memoire {
                    totale: 64.0 * GIO,
                    libre: 48.0 * GIO,
                }),
                ..materiel(65536, 900.0 * MIO)
            };
            let libre = carte(12282.0, 11900.0);
            let autre = carte(totale, f64::from(pas) * 256.0);
            let seule = super::super::placer(
                &gros(),
                &Materiel {
                    carte: Some(libre),
                    ..demande
                },
            );
            let deux = placer(&gros(), &demande, &[libre, autre]);
            let ou = format!("{autre:?} : {deux:?} contre {seule:?}");
            assert!(hors(&deux) <= hors(&seule), "{ou}");
            gardees[usize::from(deux.cartes.is_none())] += 1;
            if deux.cartes.is_none() {
                assert!(hors(&deux) < hors(&seule), "{ou}");
            }
        }
    }
    assert!(gardees[0] > 20 && gardees[1] > 20, "{gardees:?}");
}

/// La tête MTP va sur la dernière carte gardée : la carte laissée ne compte pas pour elle.
#[test]
fn la_tete_mtp_va_sur_la_derniere_carte_gardee() {
    let (libre, pleine) = (carte(12282.0, 11900.0), carte(24576.0, 900.0));
    let demande = materiel(65536, 0.0);
    let avec = super::placer(&gros(), &demande, &[libre, pleine], 2.0 * GIO);
    let moins = carte(12282.0, 11900.0 - 2048.0);
    assert_eq!(avec.args, placer(&gros(), &demande, &[moins, pleine]).args);
    assert!(hors(&avec) > hors(&placer(&gros(), &demande, &[libre, pleine])));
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

/// Les experts de la mémoire vive dans une mémoire réservée : les mêmes couches, quand elle les tient avec 4 Go de
/// plus, avec un moteur qui sait le faire. Sinon, comme avant.
#[test]
fn les_experts_dans_une_memoire_vive_reservee() {
    let cartes = [carte(24576.0, 22800.0), carte(12282.0, 11900.0)];
    let place = |libre: f64, reserve: bool, essai: u32| {
        let machine = Materiel {
            ram: Some(Memoire {
                totale: 32.0 * GIO,
                libre: libre * GIO,
            }),
            savoir: Savoir {
                cache: false,
                reserve,
                allege: reserve,
            },
            mesure: None,
            essai,
            ..materiel(65536, 3.1 * GIO)
        };
        placer(&gros(), &machine, &cartes)
    };
    let (avant, reserve) = (place(24.0, false, 0), place(24.0, true, 0));
    assert_eq!(valeur(&avant, "--load-mode"), None);
    assert_eq!(valeur(&reserve, "--load-mode"), Some("none"), "{reserve:?}");
    assert!(reserve.dit.contains(" en mémoire vive réservée"), "{}", reserve.dit);
    for nom in ["--n-cpu-moe", "--tensor-split"] {
        assert_eq!(valeur(&avant, nom), valeur(&reserve, nom), "{nom}");
    }
    assert_eq!(
        valeur(&place(12.0, true, 0), "--load-mode"),
        None,
        "trop peu de mémoire vive"
    );
    assert_eq!(
        valeur(&place(24.0, true, 2), "--load-mode"),
        None,
        "deux manques de mémoire"
    );
    // Tout tient sur les cartes : chargé sans copie en mémoire vive, avec un moteur qui sait le faire, même quand il en
    // reste trop peu pour des experts ; pas après deux manques de mémoire.
    let petit = |allege: bool, libre: f64, essai: u32| {
        let machine = Materiel {
            ram: Some(Memoire {
                totale: 32.0 * GIO,
                libre: libre * GIO,
            }),
            savoir: Savoir {
                allege,
                ..Savoir::default()
            },
            essai,
            ..materiel(8192, 0.0)
        };
        let place = placer(&modele(40, 0, 400, &[]), &machine, &cartes);
        assert!(place.entier && !place.dit.contains("réservée"), "{place:?}");
        valeur(&place, "--load-mode") == Some("none")
    };
    assert!(petit(true, 24.0, 0) && petit(true, 4.0, 1));
    assert!(!petit(false, 24.0, 0) && !petit(true, 24.0, 2) && !petit(true, 2.0, 0));
}

/// Un moteur qui sait garder un cache d'experts et réserver la mémoire vive.
const COMPLET: Savoir = Savoir {
    cache: true,
    reserve: true,
    allege: true,
};

fn nombre(placement: &Placement, nom: &str) -> usize {
    valeur(placement, nom).map_or(0, |n| n.parse().unwrap())
}

/// Des machines imitées : leurs cartes (totale, libre), la plus libre d'abord.
fn machines() -> Vec<Vec<Memoire>> {
    vec![
        vec![carte(24576.0, 23264.0), carte(12282.0, 11997.0)],
        vec![carte(12282.0, 11300.0), carte(8192.0, 7900.0)],
        vec![carte(24576.0, 23264.0), carte(24576.0, 23000.0)],
        vec![
            carte(16384.0, 15900.0),
            carte(16384.0, 15900.0),
            carte(16384.0, 15300.0),
        ],
        vec![carte(12282.0, 11900.0), carte(12282.0, 11900.0), carte(8192.0, 7600.0)],
    ]
}

/// Sur toute machine : chaque carte tient ses couches et sa part du cache, comme llama.cpp la compte ; la mémoire vive
/// garde ses 4 Go, et 2 de plus pour le moteur quand un cache en prend ; jamais de cache sans mémoire réservée.
#[test]
fn le_cache_d_experts_tient_sur_toute_machine() {
    let gros = gros();
    let parts = parties(&gros).unwrap();
    let mut caches = 0;
    for cartes in machines() {
        for (totale, libre) in [(16.0, 10.0), (32.0, 15.0), (32.0, 22.0), (64.0, 50.0), (128.0, 110.0)] {
            for contexte in [32768, 65536, 262_144] {
                for essai in 0..=2 {
                    let machine = Materiel {
                        ram: Some(Memoire {
                            totale: totale * GIO,
                            libre: libre * GIO,
                        }),
                        savoir: COMPLET,
                        mesure: None,
                        essai,
                        ..materiel(contexte, 0.0)
                    };
                    let placement = placer(&gros, &machine, &cartes);
                    let ou = format!("{cartes:?}, {libre} Go, {contexte}, essai {essai} : {placement:?}");
                    if placement.couches_gpu == Some(0) {
                        continue;
                    }
                    let a = |nom: &str| placement.args.iter().any(|arg| arg == nom);
                    let sur_processeur = if a("--cpu-moe") {
                        parts.couches
                    } else {
                        nombre(&placement, "--n-cpu-moe")
                    };
                    let en_vive: f64 = parts.experts[..sur_processeur].iter().sum();
                    let reserve = valeur(&placement, "--load-mode") == Some("none");
                    if reserve && en_vive > 0.0 {
                        assert!(essai < 2, "{ou}");
                        let garde = (4.0 * GIO).max(totale * GIO / 10.0);
                        assert!(en_vive + parts.jetons <= libre * GIO - garde, "{ou}");
                    }
                    let cache = nombre(&placement, "--moe-cache-mib") as f64 * MIO;
                    if cache == 0.0 {
                        continue;
                    }
                    caches += 1;
                    assert!(reserve, "jamais de cache sans mémoire réservée : {ou}");
                    let garde = 2.0 * GIO + (4.0 * GIO).max(totale * GIO / 10.0);
                    assert!(en_vive + parts.jetons <= libre * GIO - garde, "{ou}");
                    // La part de chaque carte qui a des experts en mémoire vive, d'après `--tensor-split`.
                    let split = split(&placement);
                    let mut comptes = split.clone();
                    *comptes.last_mut().unwrap() -= 2;
                    let mut debut = 0;
                    let hotes: Vec<f64> = comptes
                        .iter()
                        .map(|compte| {
                            let couches = debut..debut + compte;
                            debut += compte;
                            couches.filter(|c| *c < sur_processeur).map(|c| parts.experts[c]).sum()
                        })
                        .collect();
                    let en_jeu: usize = split
                        .iter()
                        .zip(&hotes)
                        .filter(|(_, h)| **h > 0.0)
                        .map(|(s, _)| s)
                        .sum();
                    let tenues = charges(&gros, &comptes, sur_processeur);
                    for (rang, carte) in cartes.iter().enumerate() {
                        let part = if hotes[rang] > 0.0 {
                            (cache * split[rang] as f64 / en_jeu as f64).min(hotes[rang])
                        } else {
                            0.0
                        };
                        let marge = marge_de_carte(carte.totale) * f64::from(1 + essai);
                        assert!(tenues[rang] + part < carte.libre - marge - MOTEUR, "carte {rang}, {ou}");
                    }
                }
            }
        }
    }
    assert!(caches > 20, "{caches}");
}

/// Un cache plus grand quand la mémoire vive en tient plus, aucun quand elle en manque, et jamais avec un moteur qui ne
/// sait pas la réserver : les placements d'avant.
#[test]
fn le_cache_suit_la_memoire_vive_et_le_moteur() {
    let cartes = [carte(24576.0, 23264.0), carte(12282.0, 11997.0)];
    let place = |libre: f64, savoir: Savoir| {
        let machine = Materiel {
            ram: Some(Memoire {
                totale: 32.0 * GIO,
                libre: libre * GIO,
            }),
            savoir,
            mesure: None,
            ..materiel(65536, 3.1 * GIO)
        };
        placer(&gros(), &machine, &cartes)
    };
    let (large, juste, courte) = (place(26.0, COMPLET), place(22.0, COMPLET), place(12.0, COMPLET));
    let cache = |placement: &Placement| nombre(placement, "--moe-cache-mib");
    let vive = |placement: &Placement| nombre(placement, "--n-cpu-moe");
    assert!(
        cache(&large) >= cache(&juste) && cache(&juste) > 0,
        "{large:?} {juste:?}"
    );
    assert!(vive(&large) >= vive(&juste) && vive(&juste) > vive(&courte));
    assert!(
        large
            .dit
            .contains(" en mémoire vive réservée, les plus utilisés gardés sur la carte ("),
        "{}",
        large.dit
    );
    assert_eq!((cache(&courte), valeur(&courte, "--load-mode")), (0, None));
    // Un moteur muet, ou sans cette façon de charger : comme avant, sans cache sur plusieurs cartes.
    let avant = place(26.0, Savoir::default());
    assert_eq!((cache(&avant), valeur(&avant, "--load-mode")), (0, None));
    assert_eq!(vive(&avant), vive(&courte), "les mêmes couches");
    // Un moteur qui sait réserver la mémoire vive, sans cache.
    let sans_cache = Savoir {
        cache: false,
        ..COMPLET
    };
    let sans_cache = place(26.0, sans_cache);
    assert_eq!(
        (cache(&sans_cache), valeur(&sans_cache, "--load-mode")),
        (0, Some("none"))
    );
}

/// Le contexte est compté en 8 bits, que des experts restent en mémoire vive ou que tout tienne sur les cartes.
#[test]
fn le_contexte_en_8_bits_sur_plusieurs_cartes() {
    let long = modele(40, 0, 740, &[]);
    let deux = [carte(24576.0, 22800.0), carte(12282.0, 11900.0)];
    let mut plus = long.clone();
    plus.metadonnees
        .insert("faux_moe.attention.head_count_kv".into(), json!(8));
    for (modele, entier) in [(plus, false), (modele(40, 0, 400, &[]), true)] {
        let placement = placer(&modele, &materiel(131_072, 0.0), &deux);
        assert_eq!(placement.entier, entier, "{placement:?}");
        assert_eq!(valeur(&placement, "--moe-cache-mib"), None, "{placement:?}");
        let parts = parties(&modele).unwrap();
        let en_8_bits = 131_072.0 * parts.valeurs * 34.0 / 32.0 + parts.etat;
        let sur_les_cartes: f64 = placement.suite.as_ref().unwrap().cartes.iter().sum();
        let calcul = 2.0 * octets_calcul(&parts, 131_072.0);
        assert!((sur_les_cartes - calcul - en_8_bits).abs() < 2.0, "{placement:?}");
    }
}

/// Ce qu'une carte prend après la lecture tient dans ce qu'elle avait de libre, cache d'experts et projecteur compris.
#[test]
fn la_suite_de_chaque_carte_tient_dans_ce_qu_il_lui_reste() {
    let mut caches = 0;
    for cartes in machines() {
        for contexte in [32_768, 262_144] {
            for savoir in [Savoir::default(), COMPLET] {
                let demande = Materiel {
                    savoir,
                    ..materiel(contexte, 900.0 * MIO)
                };
                let plan = placer(&gros(), &demande, &cartes);
                let Some(suite) = plan.suite.clone() else { continue };
                let ou = format!("{cartes:?}, {contexte} : {plan:?}");
                assert_eq!(suite.cartes.len(), cartes.len(), "{ou}");
                for (suite, carte) in suite.cartes.iter().zip(&cartes) {
                    assert!(
                        *suite > 0.0 && *suite <= carte.libre - marge_de_carte(carte.totale),
                        "{ou}"
                    );
                }
                caches += usize::from(plan.args.iter().any(|arg| arg == "--moe-cache-mib"));
            }
        }
    }
    assert!(caches > 0);
}

/// Une conversation que les cartes ne tiennent pas, même sans experts : gardée en mémoire vive, et c'est dit, avant le
/// processeur seul. Le contexte demandé reste.
#[test]
fn la_conversation_quitte_les_cartes_avant_le_modele() {
    let mut long = gros();
    long.metadonnees
        .insert("faux_moe.attention.head_count_kv".into(), json!(8));
    let cartes = [carte(8192.0, 7600.0), carte(8192.0, 7600.0)];
    let sortie = placer(&long, &materiel(1_048_576, 0.0), &cartes);
    assert!(sortie.conversation_en_vive && !sortie.entier, "{sortie:?}");
    assert!(sortie.args.contains(&"--no-kv-offload".to_string()));
    assert!(sortie.dit.contains(", contexte en mémoire vive"), "{}", sortie.dit);
    // Les cartes ne portent plus que le modèle : elles en gardent plus d'experts qu'avec elle.
    let comptes = split(&sortie);
    let couches = [comptes[0], comptes[1] - 2];
    let n = nombre(&sortie, "--n-cpu-moe");
    for (tenue, carte) in charges(&long, &couches, n).iter().zip(&cartes) {
        assert!(
            *tenue < carte.libre - marge_de_carte(carte.totale) - MOTEUR,
            "{tenue} {sortie:?}"
        );
    }
    assert!(
        sortie
            .avis
            .unwrap()
            .starts_with("La carte graphique n’a pas la place de cette conversation")
    );
    let court = placer(&long, &materiel(32768, 0.0), &cartes);
    assert!(!court.conversation_en_vive && !court.avis.unwrap().contains("conversation"));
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
