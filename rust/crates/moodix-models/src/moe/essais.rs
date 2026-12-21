//! Repris de tests/qwen4exp.mjs (le fichier, ses parts, le placement). Les fichiers ont l'en-tête du vrai modèle
//! (Q4_K_M, 36 Go : les mêmes tenseurs par leurs tailles) et aucun poids.

use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::gguf::{LIMITE_DISPOSITION, disposition, morceaux};
use crate::placement::Memoire;

enum Meta {
    Texte(&'static str),
    Nombre(u32),
    Booleen(bool),
    Mots(Vec<String>),
    Entiers(Vec<u32>),
}

fn mots(valeur: &str) -> Vec<u8> {
    let mut octets = (valeur.len() as u64).to_le_bytes().to_vec();
    octets.extend_from_slice(valeur.as_bytes());
    octets
}

/// Un GGUF avec ses métadonnées et sa table des tenseurs (nom, octets), sans leurs poids.
fn gguf(paires: &[(&str, Meta)], tenseurs: &[(String, u64)]) -> Vec<u8> {
    let mut octets = b"GGUF".to_vec();
    octets.extend(3u32.to_le_bytes());
    octets.extend((tenseurs.len() as u64 + 1).to_le_bytes());
    octets.extend((paires.len() as u64).to_le_bytes());
    for (cle, valeur) in paires {
        octets.extend(mots(cle));
        match valeur {
            Meta::Texte(texte) => {
                octets.extend(8u32.to_le_bytes());
                octets.extend(mots(texte));
            }
            Meta::Booleen(vrai) => {
                octets.extend(7u32.to_le_bytes());
                octets.push(u8::from(*vrai));
            }
            Meta::Mots(liste) => {
                octets.extend(9u32.to_le_bytes());
                octets.extend(8u32.to_le_bytes());
                octets.extend((liste.len() as u64).to_le_bytes());
                for mot in liste {
                    octets.extend(mots(mot));
                }
            }
            Meta::Nombre(nombre) => {
                octets.extend(4u32.to_le_bytes());
                octets.extend(nombre.to_le_bytes());
            }
            Meta::Entiers(liste) => {
                octets.extend(9u32.to_le_bytes());
                octets.extend(4u32.to_le_bytes());
                octets.extend((liste.len() as u64).to_le_bytes());
                for nombre in liste {
                    octets.extend(nombre.to_le_bytes());
                }
            }
        }
    }
    let mut position = 0u64;
    // Un dernier tenseur vide : les octets de chacun avant lui se lisent jusqu'au suivant.
    for (nom, taille) in tenseurs.iter().chain(std::iter::once(&("end.marker".to_string(), 0))) {
        octets.extend(mots(nom));
        octets.extend(1u32.to_le_bytes());
        octets.extend(1u64.to_le_bytes());
        octets.extend(0u32.to_le_bytes());
        octets.extend(position.to_le_bytes());
        position += taille;
    }
    octets.extend(vec![0; 64]);
    octets
}

const LARGES: &str = "11111001001001001001001001001001001111111";

fn meta() -> Vec<(&'static str, Meta)> {
    vec![
        ("general.architecture", Meta::Texte("qwen4exp")),
        ("general.name", Meta::Texte("Qwen4-35B-A3B")),
        ("qwen4exp.block_count", Meta::Nombre(41)),
        ("qwen4exp.nextn_predict_layers", Meta::Nombre(1)),
        ("qwen4exp.embedding_length", Meta::Nombre(2048)),
        ("qwen4exp.attention.head_count_kv", Meta::Nombre(2)),
        ("qwen4exp.attention.key_length", Meta::Nombre(256)),
        ("qwen4exp.attention.value_length", Meta::Nombre(256)),
        ("qwen4exp.ssm.inner_size", Meta::Nombre(4096)),
        ("qwen4exp.ssm.state_size", Meta::Nombre(128)),
        ("qwen4exp.expert_count", Meta::Nombre(256)),
        ("tokenizer.ggml.add_bos_token", Meta::Booleen(false)),
    ]
}

fn tenseurs() -> Vec<(String, u64)> {
    let mio = 1024 * 1024;
    let mut liste = vec![
        ("token_embd.weight".to_string(), 286_064_640),
        ("per_layer_token_embd.weight".to_string(), 14_080_315_392),
        ("output.weight".to_string(), 400 * mio),
    ];
    for couche in 0..41 {
        let attention = couche % 4 == 3 || couche == 40;
        let porte = (29.1 * MIO).round() as u64 - if attention { 589_824 } else { 0 };
        liste.push((format!("blk.{couche}.ffn_gate_inp.weight"), porte));
        if attention {
            liste.push((format!("blk.{couche}.attn_k.weight"), 589_824));
        }
        let large = LARGES.as_bytes()[couche] == b'1';
        liste.push((
            format!("blk.{couche}.ffn_down_exps.weight"),
            if large { 220_200_960 } else { 150_994_944 },
        ));
        liste.push((format!("blk.{couche}.ffn_gate_exps.weight"), 150_994_944));
        liste.push((format!("blk.{couche}.ffn_up_exps.weight"), 150_994_944));
    }
    liste
}

const PROJECTEUR: f64 = 899_283_200.0;

fn carte(totale: f64, libre: f64) -> Option<Memoire> {
    Some(Memoire {
        totale: totale * MIO,
        libre: libre * MIO,
    })
}
fn ram(totale: f64, libre: f64) -> Option<Memoire> {
    Some(Memoire {
        totale: totale * GIO,
        libre: libre * GIO,
    })
}

fn modele(dossier: &Path, nom: &str, plus: Vec<(&'static str, Meta)>) -> PathBuf {
    let chemin = dossier.join(nom);
    let mut paires = meta();
    paires.extend(plus);
    fs::write(&chemin, gguf(&paires, &tenseurs())).unwrap();
    chemin
}

fn lire(chemin: &Path) -> Option<Disposition> {
    disposition(chemin, LIMITE_DISPOSITION)
}

#[test]
fn le_fichier_ses_tenseurs_lus_dans_l_entete_meme_long_un_modele_en_plusieurs_fichiers() {
    let dossier = tempfile::tempdir().unwrap();
    let dossier = dossier.path();
    let vocabulaire: Vec<String> = (0..300_000).map(|rang| format!("mot-{rang}-xxxxxxxx")).collect();
    let chemin = modele(
        dossier,
        "qwen4.gguf",
        vec![("tokenizer.ggml.tokens", Meta::Mots(vocabulaire))],
    );
    let lue = lire(&chemin).unwrap();
    assert_eq!(lue.architecture, "qwen4exp");
    assert_eq!(lue.metadonnees["qwen4exp.block_count"], 41);
    assert_eq!(lue.metadonnees["tokenizer.ggml.add_bos_token"], false);
    assert_eq!(lue.tenseurs["per_layer_token_embd.weight"], 14_080_315_392);
    assert_eq!(lue.tenseurs["blk.0.ffn_down_exps.weight"], 220_200_960);
    assert_eq!(lue.tenseurs["blk.5.ffn_down_exps.weight"], 150_994_944);
    assert_eq!(lue.tenseurs["blk.40.ffn_up_exps.weight"], 150_994_944);
    assert_eq!(lue.fichiers, vec![chemin.clone()]);
    fs::write(dossier.join("autre.gguf"), "pas un modèle").unwrap();
    assert!(lire(&dossier.join("autre.gguf")).is_none());
    fs::write(dossier.join("court.gguf"), &gguf(&meta(), &tenseurs())[..900]).unwrap();
    assert!(lire(&dossier.join("court.gguf")).is_none());
    assert!(lire(&dossier.join("absent.gguf")).is_none());
    assert_eq!(morceaux(&chemin), vec![chemin.clone()]);
    let morceau = |rang: u32| dossier.join(format!("Qwen4-35B-UD-IQ4_XS-0000{rang}-of-00003.gguf"));
    assert_eq!(morceaux(&morceau(2)), vec![morceau(1), morceau(2), morceau(3)]);
    let tous = tenseurs();
    let mut premiere = meta();
    premiere.push(("split.count", Meta::Nombre(3)));
    fs::write(morceau(1), gguf(&premiere, &tous[..2])).unwrap();
    let autre = || vec![("general.architecture", Meta::Texte("qwen4exp"))];
    fs::write(morceau(2), gguf(&autre(), &tous[2..60])).unwrap();
    fs::write(morceau(3), gguf(&autre(), &tous[60..])).unwrap();
    let coupe = lire(&morceau(3)).unwrap();
    assert_eq!(coupe.metadonnees["qwen4exp.block_count"], 41);
    assert_eq!(coupe.tenseurs.len(), lue.tenseurs.len());
    assert_eq!(coupe.tenseurs["blk.39.ffn_gate_exps.weight"], 150_994_944);
    assert_eq!(parties(&coupe), parties(&lue));
    fs::remove_file(morceau(2)).unwrap();
    assert!(lire(&morceau(1)).is_none());
}

#[test]
fn les_parts_du_modele_et_sa_memoire_comme_llama_cpp_les_estime() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "qwen4.gguf", Vec::new())).unwrap();
    let parties = parties(&lue).unwrap();
    assert_eq!(parties.couches, 40);
    assert_eq!(parties.experts.len(), 40);
    let pres = |octets: f64, mio: f64, tolerance: f64| {
        assert!(
            (octets / MIO - mio).abs() <= mio * tolerance,
            "{} Mio pour {mio}",
            (octets / MIO).round()
        );
    };
    pres(parties.experts.iter().sum(), 20164.0 - 1564.0, 0.01);
    pres(parties.base, 1564.0, 0.01);
    pres(parties.table, 13428.0, 0.01);
    pres(parties.jetons, 273.0, 0.01);
    use TypeContexte::{F16, Q4_0, Q8_0};
    pres(octets_contexte(&parties, 8192.0, F16), 263.0, 0.02);
    pres(octets_contexte(&parties, 65536.0, F16), 1663.0, 0.01);
    pres(octets_contexte(&parties, 131_072.0, F16), 3263.0, 0.01);
    pres(octets_contexte(&parties, 262_144.0, F16), 6463.0, 0.01);
    pres(octets_contexte(&parties, 65536.0, Q8_0), 918.0, 0.01);
    pres(octets_contexte(&parties, 131_072.0, Q8_0), 1768.0, 0.01);
    pres(octets_contexte(&parties, 262_144.0, Q8_0), 3468.0, 0.01);
    pres(octets_contexte(&parties, 65536.0, Q4_0), 518.0, 0.02);
    pres(octets_contexte(&parties, 262_144.0, Q4_0), 1868.0, 0.01);
    pres(octets_calcul(&parties, 8192.0, F16), 509.0, 0.01);
    pres(octets_calcul(&parties, 65536.0, F16), 525.0, 0.01);
    pres(octets_calcul(&parties, 262_144.0, F16), 580.0, 0.01);
    pres(octets_calcul(&parties, 131_072.0, Q8_0), 571.0, 0.06);
    pres(octets_calcul(&parties, 262_144.0, Q4_0), 1071.0, 0.03);
    let vide = Disposition {
        architecture: "qwen4exp".into(),
        metadonnees: serde_json::Map::new(),
        tenseurs: Default::default(),
        taille: 0,
        fichiers: Vec::new(),
    };
    assert!(super::parties(&vide).is_none());
    let dense = Disposition {
        tenseurs: [("blk.0.ffn_up.weight".to_string(), 1000)].into_iter().collect(),
        ..lue.clone()
    };
    assert!(super::parties(&dense).is_none());
    let materiel = Materiel {
        carte: carte(12282.0, 11069.0),
        ram: ram(32.0, 22.0),
        contexte: 8192,
        projecteur: 0.0,
        couches_gpu: 999,
        essai: 0,
    };
    assert_eq!(
        placer(&dense, &materiel).en_json(),
        serde_json::json!({ "args": [], "said": "" })
    );
}

fn place(
    lue: &Disposition,
    carte_: Option<Memoire>,
    ram_: Option<Memoire>,
    contexte: u32,
    projecteur: f64,
    couches: i64,
) -> Placement {
    placer(
        lue,
        &Materiel {
            carte: carte_,
            ram: ram_,
            contexte,
            projecteur,
            couches_gpu: couches,
            essai: 0,
        },
    )
}

#[test]
fn le_placement_selon_la_carte_et_la_ram() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "qwen4.gguf", Vec::new())).unwrap();
    let p = |carte_, ram_| place(&lue, carte_, ram_, 65536, PROJECTEUR, 999);
    let large = p(carte(12282.0, 11069.0), ram(31.8, 22.0));
    assert_eq!(
        large.args,
        [
            "--lazy-mode",
            "on",
            "--cpu-moe",
            "--moe-cache-mib",
            "5335",
            "--cache-ram",
            "1024"
        ]
    );
    assert_eq!(large.avis.as_deref(), Some(""));
    assert!(
        large
            .dit
            .starts_with("experts sur le processeur, les plus utilisés gardés sur la carte (5\u{202F}335 Mio)")
    );
    assert!(large.dit.ends_with("contexte en 16 bits, projecteur sur la carte"));
    let attendu = large.attendu.unwrap();
    assert!((10000.0 * MIO..=11069.0 * MIO - 512.0 * MIO).contains(&attendu));
    let occupe = p(carte(12282.0, 11069.0), ram(31.8, 20.0));
    assert_eq!(
        occupe.args,
        ["--lazy-mode", "on", "--n-cpu-moe", "29", "--cache-ram", "3328"]
    );
    assert_eq!(occupe.avis.as_deref(), Some(""));
    let long = place(&lue, carte(12282.0, 11069.0), ram(31.8, 22.0), 262_144, PROJECTEUR, 999);
    assert_eq!(
        long.args[..6],
        ["--lazy-mode", "on", "--cache-type-k", "q4_0", "--cache-type-v", "q4_0"]
    );
    assert_eq!(long.contexte, None);
    let serre = p(carte(12288.0, 11300.0), ram(15.9, 11.0));
    assert_eq!(
        serre.args,
        [
            "--lazy-mode",
            "on",
            "--cache-type-k",
            "q4_0",
            "--cache-type-v",
            "q4_0",
            "--n-cpu-moe",
            "26",
            "--cache-ram",
            "1024"
        ]
    );
    assert_eq!(
        serre.avis.as_deref(),
        Some("Ce modèle risque d’être lent sur cet ordinateur : il lui manque environ 3 Go de mémoire vive.")
    );
    let petite = p(carte(8192.0, 7400.0), ram(15.9, 11.0));
    assert_eq!(
        petite.args[2..8],
        ["--cache-type-k", "q8_0", "--cache-type-v", "q8_0", "--n-cpu-moe", "35"]
    );
    assert!(
        petite
            .avis
            .as_deref()
            .unwrap()
            .ends_with("il lui manque environ 7 Go de mémoire vive.")
    );
    assert!(petite.attendu.unwrap() <= 7400.0 * MIO - 512.0 * MIO);
    assert_eq!(p(carte(8192.0, 7400.0), ram(31.8, 22.0)).avis.as_deref(), Some(""));
    let seul = place(&lue, None, ram(63.8, 50.0), 65536, PROJECTEUR, 0);
    assert_eq!(seul.args, ["--lazy-mode", "on"]);
    assert_eq!(
        seul.avis.as_deref(),
        Some("Ce modèle sera lent sur cet ordinateur : il tourne sur le processeur seul.")
    );
    assert_eq!(seul.attendu, None);
    assert!(
        place(&lue, None, ram(15.9, 11.0), 65536, PROJECTEUR, 0)
            .avis
            .unwrap()
            .ends_with("processeur seul, et il lui manque environ 13 Go de mémoire vive.")
    );
    let grande = p(carte(32607.0, 31000.0), ram(63.8, 50.0));
    assert_eq!(grande.args, ["--lazy-mode", "on"]);
    assert!(grande.dit.starts_with("tout le modèle sur la carte"));
    let minuscule = p(carte(2048.0, 1700.0), ram(31.8, 22.0));
    assert_eq!(minuscule.couches_gpu, Some(0));
    assert!(minuscule.avis.unwrap().contains("processeur seul"));
    let quatre = p(carte(4096.0, 3500.0), ram(31.8, 22.0));
    assert!(quatre.args.iter().any(|a| a == "--cpu-moe") && quatre.args.iter().any(|a| a == "--no-mmproj-offload"));
    assert!(!quatre.args.iter().any(|a| a == "--moe-cache-mib"));
    assert_eq!(
        p(None, ram(31.8, 22.0)).en_json(),
        serde_json::json!({
            "args": ["--lazy-mode", "on"],
            "said": "placement laissé à llama.cpp (mémoire de la carte inconnue)",
            "fit": true
        })
    );
    let aveugle = place(&lue, carte(12282.0, 11069.0), ram(31.8, 22.0), 65536, 0.0, 999);
    assert!(!aveugle.dit.contains("projecteur") && !aveugle.args.iter().any(|a| a == "--no-mmproj-offload"));
}

#[test]
fn le_placement_tient_sur_toute_carte_et_prend_moins_apres_un_manque_de_memoire() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "qwen4.gguf", Vec::new())).unwrap();
    let parts = parties(&lue).unwrap();
    for contexte in [8192, 65536, 262_144] {
        for memoire in [8.0, 16.0, 32.0, 64.0, 128.0] {
            let mut avant = 0.0;
            for totale in (3072..=49152).step_by(1024) {
                let totale = f64::from(totale);
                let libre = totale - 800.0;
                let materiel = |essai| Materiel {
                    carte: carte(totale, libre),
                    ram: ram(memoire, memoire * 0.7),
                    contexte,
                    projecteur: PROJECTEUR,
                    couches_gpu: 999,
                    essai,
                };
                let plan = placer(&lue, &materiel(0));
                let ou = format!("{totale} Mio, {memoire} Go, {contexte}");
                if plan.couches_gpu == Some(0) {
                    continue;
                }
                let attendu = plan.attendu.unwrap();
                assert!(attendu <= libre * MIO - (512.0 * MIO).max(totale * MIO / 20.0), "{ou}");
                assert_eq!(plan.args[..2], ["--lazy-mode", "on"], "{ou}");
                let a = |nom: &str| plan.args.iter().any(|arg| arg == nom);
                assert!(!(a("--n-cpu-moe") && a("--cpu-moe")), "{ou}");
                assert_eq!(
                    a("--moe-cache-mib"),
                    a("--cpu-moe") && plan.dit.contains("gardés"),
                    "{ou}"
                );
                assert!(attendu >= avant, "{ou}");
                avant = attendu;
                if totale >= 8192.0 {
                    assert_eq!(plan.contexte, None, "{ou}");
                }
                let second = placer(&lue, &materiel(1));
                let troisieme = placer(&lue, &materiel(2));
                assert!(
                    second.attendu.unwrap() <= attendu && troisieme.attendu.unwrap() <= second.attendu.unwrap(),
                    "{ou}"
                );
                let t = |nom: &str| troisieme.args.iter().any(|arg| arg == nom);
                assert!(
                    t("--cpu-moe") && t("--no-mmproj-offload") && !t("--moe-cache-mib"),
                    "{ou}"
                );
                assert!(troisieme.dit.contains("nouvel essai après un manque de mémoire"));
            }
        }
    }
    let reduit = place(&lue, carte(4096.0, 3500.0), ram(32.0, 22.0), 262_144, 0.0, 999);
    assert_eq!(reduit.contexte, Some(65536));
    assert!(reduit.dit.contains("contexte réduit à 65\u{202F}536 tokens en 4 bits"));
    assert!(parts.base + octets_contexte(&parts, 65536.0, TypeContexte::Q4_0) < 3500.0 * MIO);
}

/// Une architecture que la table des profils ne connaît pas : son placement est compté dès que ses tenseurs disent un
/// mélange d'experts ; un modèle sans experts est lancé comme avant. Sans table à lire sur le disque, pas de
/// `--lazy-mode` (un llama.cpp plus ancien ne le connaît pas).
#[test]
fn un_melange_d_experts_inconnu_de_la_table_est_compte() {
    let dossier = tempfile::tempdir().unwrap();
    let inconnue = |nom: &str, tenseurs: &[(String, u64)]| {
        let chemin = dossier.path().join(nom);
        let paires: Vec<(&str, Meta)> = meta()
            .into_iter()
            .map(|(cle, valeur)| match cle {
                "general.architecture" => (cle, Meta::Texte("autre_moe")),
                _ => (cle, valeur),
            })
            .map(|(cle, valeur)| (cle.replacen("qwen4exp.", "autre_moe.", 1).leak() as &str, valeur))
            .collect();
        fs::write(&chemin, gguf(&paires, tenseurs)).unwrap();
        chemin
    };
    let sans_table: Vec<(String, u64)> = tenseurs()
        .into_iter()
        .filter(|(nom, _)| !nom.starts_with("per_layer_token_embd"))
        .collect();
    let moe = inconnue("moe.gguf", &sans_table);
    assert!(crate::profils::profil(&moe).is_none());
    let compte = crate::profils::disposition_comptee(&moe, None).unwrap();
    let placement = placer(
        &compte,
        &Materiel {
            carte: carte(24576.0, 23000.0),
            ram: ram(32.0, 24.0),
            contexte: 32768,
            projecteur: 0.0,
            couches_gpu: 999,
            essai: 0,
        },
    );
    assert!(
        placement.attendu.is_some() && placement.args.contains(&"--cpu-moe".to_string()),
        "{placement:?}"
    );
    assert!(!placement.args.contains(&"--lazy-mode".to_string()));
    let dense: Vec<(String, u64)> = sans_table
        .into_iter()
        .filter(|(nom, _)| !nom.contains("_exps."))
        .collect();
    let dense = inconnue("dense.gguf", &dense);
    assert!(crate::profils::disposition_comptee(&dense, None).is_none());
}

/// Une liste d'entiers de l'en-tête (une valeur par couche) est gardée dans la disposition ; les autres listes
/// (les mots du vocabulaire) sont sautées.
#[test]
fn les_listes_d_entiers_par_couche_sont_gardees() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = modele(
        dossier.path(),
        "liste.gguf",
        vec![
            ("qwen4exp.feed_forward_length", Meta::Entiers(vec![0, 0, 512, 512])),
            ("tokenizer.ggml.tokens", Meta::Mots(vec!["a".into(), "b".into()])),
        ],
    );
    let lue = lire(&chemin).unwrap();
    assert_eq!(
        lue.metadonnees["qwen4exp.feed_forward_length"],
        serde_json::json!([0, 0, 512, 512])
    );
    assert!(!lue.metadonnees.contains_key("tokenizer.ggml.tokens"));
    assert_eq!(lue.metadonnees["qwen4exp.block_count"], 41);
}
