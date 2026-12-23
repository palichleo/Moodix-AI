//! Le contexte proposé : le plus grand qui lève un frein du modèle, et rien quand aucun n'y ferait rien.

use std::collections::BTreeMap;

use serde_json::{Map, json};

use super::*;
use crate::besoin::{Mesure, Mesures};
use crate::moe::TypeContexte;
use crate::placement::{GIO, MIO, Savoir};
use crate::profils::Dense;

/// Un mélange d'experts de 32 couches : 2 Go qui restent sur la carte, 12 Go d'experts, une conversation de 128 Kio par
/// jeton en 16 bits.
fn melange() -> Disposition {
    let mio = 1024 * 1024;
    let mut metadonnees = Map::new();
    metadonnees.insert("faux_moe.block_count".into(), json!(32));
    metadonnees.insert("faux_moe.embedding_length".into(), json!(2048));
    metadonnees.insert("faux_moe.attention.head_count_kv".into(), json!(4));
    metadonnees.insert("faux_moe.attention.key_length".into(), json!(256));
    let mut tenseurs = BTreeMap::new();
    tenseurs.insert("token_embd.weight".to_string(), 300 * mio);
    tenseurs.insert("output.weight".to_string(), 448 * mio);
    for couche in 0..32 {
        tenseurs.insert(format!("blk.{couche}.attn_k.weight"), 50 * mio);
        tenseurs.insert(format!("blk.{couche}.ffn_up_exps.weight"), 384 * mio);
    }
    Disposition {
        architecture: "faux_moe".into(),
        metadonnees,
        tenseurs,
        taille: 0,
        fichiers: Vec::new(),
    }
}

fn lancement(libre: f64, contexte: u32) -> Lancement {
    Lancement {
        carte: Some(24.0 * GIO),
        carte_libre: Some(libre * MIO),
        ram: Memoire {
            totale: 64.0 * GIO,
            libre: 48.0 * GIO,
        },
        contexte,
        projecteur: 0.0,
        couches_gpu: 999,
        essai: 0,
        plusieurs: false,
        tete: 0.0,
        dense: None,
        savoir: Savoir {
            cache: true,
            reserve: true,
            allege: true,
        },
        mesures: Mesures::default(),
        conversation: None,
    }
}

#[test]
fn le_plus_grand_contexte_qui_leve_un_frein() {
    let melange = melange();
    // Assez de mémoire vive, ou il en manque à tous les contextes : la conversation revient quand même sur la carte.
    let demande = |libre: f64, contexte: u32, vive: f64| {
        let mut demande = lancement(libre, contexte);
        demande.ram.libre = vive * GIO;
        demande
    };
    // Combien de fois : rien à dire, un contexte proposé, aucun n'y ferait rien, et proposé quand la mémoire vive manque.
    let mut vus = [0; 4];
    for reglage in [32_768, 100_000, 131_072, 262_144, 1_048_576] {
        for (libre, vive) in (2048..=24_576)
            .step_by(512)
            .flat_map(|libre| [(libre, 48.0), (libre, 6.0)])
        {
            let libre = f64::from(libre);
            let freine = |contexte: u32| {
                let place = placer(Some(&melange), &[], &demande(libre, contexte, vive));
                (frein(&place, true), !place.avis.unwrap_or_default().is_empty())
            };
            let (regle, dit) = freine(reglage);
            assert_eq!(regle > 0, dit, "un frein est toujours dit");
            let propose = contexte(Some(&melange), &[], &demande(libre, reglage, vive));
            let ou = format!("{reglage}, {libre} Mio, {vive} Go : {propose:?}");
            let plus_petits = || (15..20).rev().map(|bits| 1u32 << bits).filter(|cran| *cran < reglage);
            match propose {
                None if regle == 0 => vus[0] += 1,
                None => {
                    vus[2] += 1;
                    assert!(plus_petits().all(|cran| freine(cran).0 >= regle), "{ou}");
                }
                Some(propose) => {
                    vus[1] += 1;
                    vus[3] += usize::from(freine(propose).0 > 0);
                    assert!(freine(propose).0 < regle, "{ou}");
                    assert_eq!(
                        plus_petits().find(|cran| freine(*cran).0 < regle),
                        Some(propose),
                        "{ou}"
                    );
                }
            }
        }
    }
    assert!(vus.iter().all(|vus| *vus > 3), "{vus:?}");
}

/// Un modèle ordinaire, d'après le compte de son moteur : 7 Go de poids, une conversation de 3,5 Go en 16 bits.
#[test]
fn un_modele_ordinaire_d_apres_le_compte_de_son_moteur() {
    let demande = |carte: f64| {
        let mut demande = lancement(carte * 1024.0, 65_536);
        demande.carte = Some(carte * GIO);
        demande.dense = Some(Dense {
            ajuste: true,
            blocs: Some(32),
        });
        for (genre, conversation) in [(TypeContexte::F16, 3.5), (TypeContexte::Q8_0, 1.86)] {
            let mesure = Mesure {
                poids: 7.0 * GIO,
                contexte: conversation * GIO,
                calcul: 0.3 * GIO,
            };
            demande.mesures.poser(genre, Some(mesure));
        }
        demande
    };
    let propose = |demande: &Lancement| contexte(None, &[], demande);
    assert_eq!(propose(&demande(16.0)), None, "il va bien");
    assert_eq!(propose(&demande(9.0)), Some(32_768));
    assert_eq!(propose(&demande(6.0)), None, "aucun contexte n'y ferait rien");
    // Après un manque de mémoire : ce qu'il donnerait au prochain lancement.
    assert_eq!(
        propose(&Lancement {
            essai: 1,
            ..demande(9.0)
        }),
        Some(32_768)
    );
    // Des couches choisies à la main, le processeur choisi, un moteur qui ne compte rien : personne ne le sait.
    let sans = [
        Lancement {
            dense: Some(Dense {
                ajuste: false,
                blocs: Some(32),
            }),
            ..demande(9.0)
        },
        Lancement {
            couches_gpu: 0,
            ..demande(9.0)
        },
        Lancement {
            mesures: Mesures::default(),
            ..demande(9.0)
        },
    ];
    for demande in &sans {
        assert_eq!(propose(demande), None);
    }
}
