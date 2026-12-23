//! Repris de tests/qwen4exp.mjs (le fichier, ses parts, le placement). Les fichiers ont l'en-tête du vrai modèle
//! (Q4_K_M, 36 Go : les mêmes tenseurs par leurs tailles) et aucun poids.

use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::gguf::{LIMITE_DISPOSITION, disposition, morceaux};
use crate::placement::{Memoire, Savoir};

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
    use TypeContexte::{F16, Q8_0};
    pres(octets_contexte(&parties, 8192.0, F16), 263.0, 0.02);
    pres(octets_contexte(&parties, 65536.0, F16), 1663.0, 0.01);
    pres(octets_contexte(&parties, 131_072.0, F16), 3263.0, 0.01);
    pres(octets_contexte(&parties, 262_144.0, F16), 6463.0, 0.01);
    pres(octets_contexte(&parties, 65536.0, Q8_0), 918.0, 0.01);
    pres(octets_contexte(&parties, 131_072.0, Q8_0), 1768.0, 0.01);
    pres(octets_contexte(&parties, 262_144.0, Q8_0), 3468.0, 0.01);
    pres(octets_calcul(&parties, 8192.0, F16), 509.0, 0.01);
    pres(octets_calcul(&parties, 65536.0, F16), 525.0, 0.01);
    pres(octets_calcul(&parties, 262_144.0, F16), 580.0, 0.01);
    pres(octets_calcul(&parties, 131_072.0, Q8_0), 571.0, 0.06);
    pres(octets_calcul(&parties, 262_144.0, Q8_0), 1071.0, 0.03);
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
        savoir: Savoir::default(),
        mesures: Mesures::default(),
        conversation: None,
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
            savoir: Savoir::default(),
            mesures: Mesures::default(),
            conversation: None,
        },
    )
}

/// Une carte : un cache dans une mémoire vive réservée, plus petit quand elle manque, et ce que la carte doit tenir reste
/// sous sa marge. Un moteur sans `--moe-cache-mib` ne le reçoit jamais.
#[test]
fn une_carte_et_son_cache_dans_une_memoire_vive_reservee() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "qwen4.gguf", Vec::new())).unwrap();
    let parts = parties(&lue).unwrap();
    let mut caches = 0;
    for totale in [8192.0, 12282.0, 16384.0, 24576.0, 32768.0] {
        for libre in [8.0, 14.0, 20.0, 26.0, 50.0] {
            let machine = |cache| Materiel {
                carte: carte(totale, totale - 800.0),
                ram: ram(64.0, libre),
                contexte: 65536,
                projecteur: PROJECTEUR,
                couches_gpu: 999,
                essai: 0,
                savoir: Savoir {
                    cache,
                    reserve: true,
                    allege: true,
                },
                mesures: Mesures::default(),
                conversation: None,
            };
            let plan = placer(&lue, &machine(true));
            let ou = format!("{totale} Mio, {libre} Go : {plan:?}");
            let suivant = |nom: &str| {
                let rang = plan.args.iter().position(|arg| arg == nom)?;
                plan.args.get(rang + 1).map(String::as_str)
            };
            assert!(
                plan.attendu.unwrap() <= (totale - 800.0) * MIO - marge_de_carte(totale * MIO),
                "{ou}"
            );
            assert!(
                suivant("--moe-cache-mib").is_none() || suivant("--load-mode") == Some("none"),
                "{ou}"
            );
            if let Some(cache) = suivant("--moe-cache-mib") {
                caches += 1;
                let n = suivant("--n-cpu-moe").map_or(parts.couches, |n| n.parse().unwrap());
                let hote: f64 = parts.experts[..n].iter().sum();
                assert!(hote <= (libre - 8.4) * GIO, "{ou}");
                assert!(cache.parse::<f64>().unwrap() * MIO >= hote / 5.0, "{ou}");
            }
            let sans = placer(&lue, &machine(false));
            assert!(!sans.args.contains(&"--moe-cache-mib".to_string()), "{ou}");
        }
    }
    assert!(caches > 5, "{caches}");
}

/// Une carte : les mêmes couches, dans une mémoire vive réservée quand elle les tient avec 4 Go de plus. La table lue
/// sur le disque le reste.
#[test]
fn la_memoire_vive_est_reservee_quand_elle_tient_les_experts() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "qwen4.gguf", Vec::new())).unwrap();
    let mut vus = [0, 0];
    for totale in [6144.0, 8192.0, 12282.0, 16384.0, 24576.0] {
        for libre in [6.0, 12.0, 18.0, 24.0, 50.0] {
            let machine = |reserve| Materiel {
                carte: carte(totale, totale - 800.0),
                ram: ram(64.0, libre),
                contexte: 65536,
                projecteur: PROJECTEUR,
                couches_gpu: 999,
                essai: 0,
                savoir: Savoir {
                    cache: false,
                    reserve,
                    allege: reserve,
                },
                mesures: Mesures::default(),
                conversation: None,
            };
            let (avant, plan) = (placer(&lue, &machine(false)), placer(&lue, &machine(true)));
            let ou = format!("{totale} Mio, {libre} Go : {plan:?}");
            let sans = |args: &[String]| -> Vec<String> {
                let mut args = args.to_vec();
                if let Some(rang) = args.iter().position(|arg| arg == "--load-mode") {
                    args.drain(rang..rang + 2);
                }
                if let Some(rang) = args.iter().position(|arg| arg == "--cache-ram") {
                    args.drain(rang..rang + 2);
                }
                args
            };
            assert_eq!(sans(&avant.args), sans(&plan.args), "{ou}");
            assert!(!avant.args.contains(&"--load-mode".to_string()));
            let reserve = plan.args.windows(2).any(|deux| deux == ["--load-mode", "none"]);
            let des_experts = plan.args.iter().any(|arg| arg.ends_with("cpu-moe"));
            assert_eq!(
                reserve && des_experts,
                plan.dit.contains("mémoire vive réservée"),
                "{ou}"
            );
            assert_eq!(plan.args[..2], ["--lazy-mode", "on"], "{ou}");
            vus[usize::from(reserve)] += 1;
            if libre <= 6.0 {
                assert!(!reserve, "{ou}");
            }
            // Assez de mémoire vive : allégé partout, le modèle entier sur la carte compris.
            if libre >= 50.0 {
                assert!(reserve, "{ou}");
            }
        }
    }
    assert!(vus[0] > 4 && vus[1] > 4, "{vus:?}");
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
            "--cache-type-k",
            "q8_0",
            "--cache-type-v",
            "q8_0",
            "--cpu-moe",
            "--moe-cache-mib",
            "6085",
            "--cache-ram",
            "1024"
        ]
    );
    assert_eq!(large.avis.as_deref(), Some(""));
    assert!(
        large.dit.starts_with(
            "tous les experts sur le processeur, les plus utilisés gardés sur la carte (6\u{202F}085 Mio)"
        )
    );
    assert!(large.dit.ends_with("contexte en 8 bits, projecteur sur la carte"));
    let attendu = large.attendu.unwrap();
    assert!((10000.0 * MIO..=11069.0 * MIO - 512.0 * MIO).contains(&attendu));
    let occupe = p(carte(12282.0, 11069.0), ram(31.8, 20.0));
    assert_eq!(
        occupe.args,
        [
            "--lazy-mode",
            "on",
            "--cache-type-k",
            "q8_0",
            "--cache-type-v",
            "q8_0",
            "--n-cpu-moe",
            "28",
            "--cache-ram",
            "3840"
        ]
    );
    assert_eq!(occupe.avis.as_deref(), Some(""));
    let long = place(&lue, carte(12282.0, 11069.0), ram(31.8, 22.0), 262_144, PROJECTEUR, 999);
    assert_eq!(
        long.args[..6],
        ["--lazy-mode", "on", "--cache-type-k", "q8_0", "--cache-type-v", "q8_0"]
    );
    assert!(!long.conversation_en_vive);
    let serre = p(carte(12288.0, 11300.0), ram(15.9, 11.0));
    assert_eq!(
        serre.args,
        [
            "--lazy-mode",
            "on",
            "--cache-type-k",
            "q8_0",
            "--cache-type-v",
            "q8_0",
            "--n-cpu-moe",
            "27",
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
    // Son contexte reste entier, en mémoire vive : la carte garde ce que le modèle demande toujours.
    assert_eq!(
        quatre.args[2..],
        [
            "--cache-type-k",
            "q8_0",
            "--cache-type-v",
            "q8_0",
            "--no-kv-offload",
            "--n-cpu-moe",
            "39",
            "--no-mmproj-offload",
            "--cache-ram",
            "1024"
        ]
    );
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
            let mut avant = (true, f64::INFINITY);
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
                    savoir: Savoir::default(),
                    mesures: Mesures::default(),
                    conversation: None,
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
                // Une carte plus grande ne perd jamais la conversation, ni, la conversation à la même place, des experts ou
                // le projecteur.
                let suivant = |nom: &str| {
                    let rang = plan.args.iter().position(|arg| arg == nom)?;
                    plan.args[rang + 1].parse::<usize>().ok()
                };
                let en_vive = if a("--cpu-moe") {
                    parts.couches
                } else {
                    suivant("--n-cpu-moe").unwrap_or(0)
                };
                let tenus = suivant("--moe-cache-mib").unwrap_or(0) as f64 * MIO;
                let projecteur = if a("--no-mmproj-offload") {
                    octets_projecteur(PROJECTEUR)
                } else {
                    0.0
                };
                let hors = parts.experts[..en_vive].iter().sum::<f64>() - tenus + projecteur;
                let en_vive = plan.conversation_en_vive;
                assert!(avant.0 || !en_vive, "{ou}");
                assert!(en_vive != avant.0 || hors <= avant.1, "{ou}");
                avant = (en_vive, hors);
                assert_eq!(a("--no-kv-offload"), en_vive, "{ou}");
                if totale >= 8192.0 {
                    assert!(!en_vive, "{ou}");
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
}

/// Le contexte demandé n'est jamais changé. Quand la place manque de plus en plus : la conversation en 8 bits, les experts
/// hors de la carte, le projecteur au processeur, la conversation en mémoire vive, et le processeur seul en dernier.
#[test]
fn ce_qui_quitte_la_carte_quand_la_place_manque_jamais_le_contexte() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "qwen4.gguf", Vec::new())).unwrap();
    let parts = parties(&lue).unwrap();
    for (contexte, conversation) in [
        (262_144, None),
        (1_048_576, None),
        (262_144, Some(TypeContexte::F16)),
        (262_144, Some(TypeContexte::Q4_0)),
    ] {
        let mut avant = 0;
        let mut vues = [0; 6];
        for libre in (1024..=65536).rev().step_by(256) {
            let materiel = Materiel {
                carte: carte(65536.0, f64::from(libre)),
                ram: ram(64.0, 48.0),
                contexte,
                projecteur: PROJECTEUR,
                couches_gpu: 999,
                essai: 0,
                savoir: Savoir {
                    cache: true,
                    reserve: true,
                    allege: true,
                },
                mesures: Mesures::default(),
                conversation,
            };
            let plan = placer(&lue, &materiel);
            let ou = format!("{contexte}, {conversation:?}, {libre} Mio : {plan:?}");
            let a = |nom: &str| plan.args.iter().any(|arg| arg == nom);
            let en_vive = a("--no-kv-offload");
            assert_eq!(en_vive, plan.conversation_en_vive, "{ou}");
            let marche = if plan.couches_gpu == Some(0) {
                5
            } else if en_vive {
                4
            } else if a("--no-mmproj-offload") {
                3
            } else if a("--cpu-moe") || a("--n-cpu-moe") {
                2
            } else {
                usize::from(a("--cache-type-k"))
            };
            assert!(marche >= avant, "{ou}");
            avant = marche;
            vues[marche] += 1;
            if let Some(voulu) = conversation.filter(|voulu| *voulu != TypeContexte::F16) {
                assert!(a(voulu.nom()), "le type choisi reste : {ou}");
            }
            assert!(
                !(marche == 1 || marche == 4) || conversation.is_some() || a("q8_0"),
                "{ou}"
            );
            // Ce que la carte tient reste sous sa marge.
            if marche < 5 {
                assert!(
                    plan.attendu.unwrap() <= f64::from(libre) * MIO - marge_de_carte(65536.0 * MIO),
                    "{ou}"
                );
            }
            // Ses poids d'abord, la suite après : à eux deux, tout ce que la carte tient.
            if marche < 5 {
                let suite = plan.suite.clone().unwrap();
                let valeur = |nom: &str| {
                    let rang = plan.args.iter().position(|arg| arg == nom)?;
                    plan.args[rang + 1].parse::<usize>().ok()
                };
                let hors = if a("--cpu-moe") {
                    parts.couches
                } else {
                    valeur("--n-cpu-moe").unwrap_or(0)
                };
                let poids = parts.base + parts.experts[hors..].iter().sum::<f64>();
                assert!(
                    (poids + suite.cartes[0] + MOTEUR - plan.attendu.unwrap()).abs() < MIO,
                    "{ou}"
                );
                assert_eq!(suite.vive > 0.0, en_vive, "{ou}");
            }
            // Dit, et le modèle n'est plus entier sur la carte : une création le ferait partir.
            if marche == 4 {
                assert!(plan.dit.contains(" bits en mémoire vive"), "{ou}");
                assert!(!plan.entier && plan.hors.is_none(), "{ou}");
                assert_eq!(plan.avis.as_deref(), Some(EN_VIVE), "{ou}");
                let genre = conversation.unwrap_or(TypeContexte::Q8_0);
                let sur_carte = parts.base
                    + octets_contexte(&parts, f64::from(contexte), genre)
                    + octets_calcul(&parts, f64::from(contexte), genre);
                assert!(
                    sur_carte > f64::from(libre) * MIO - marge_de_carte(65536.0 * MIO) - MOTEUR,
                    "{ou}"
                );
            } else if marche < 4 {
                assert_eq!(plan.avis.as_deref(), Some(""), "{ou}");
            }
        }
        assert!(vues[2..].iter().all(|vues| *vues > 0), "{vues:?}");
        assert_eq!(vues[1] > 0, conversation != Some(TypeContexte::F16), "{vues:?}");
    }
}

const EN_VIVE: &str = "La carte graphique n’a pas la place de cette conversation : elle est gardée en mémoire vive, et ce \
                       modèle répondra plus lentement.";

/// La conversation en mémoire vive y prend sa place à elle : les experts et le cache en réservent d'autant moins, et ce
/// qui manque est dit.
#[test]
fn la_conversation_en_memoire_vive_y_est_comptee() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "qwen4.gguf", Vec::new())).unwrap();
    let place = |libre: f64| {
        let materiel = Materiel {
            carte: carte(24576.0, 6000.0),
            ram: ram(64.0, libre),
            contexte: 262_144,
            projecteur: 0.0,
            couches_gpu: 999,
            essai: 0,
            savoir: Savoir {
                cache: true,
                reserve: true,
                allege: true,
            },
            mesures: Mesures::default(),
            conversation: None,
        };
        placer(&lue, &materiel)
    };
    let (large, serre) = (place(48.0), place(18.0));
    assert!(large.conversation_en_vive && serre.conversation_en_vive);
    assert!(large.args.contains(&"--load-mode".to_string()), "{large:?}");
    assert!(!serre.args.contains(&"--load-mode".to_string()), "{serre:?}");
    let avis = serre.avis.unwrap();
    assert!(
        avis.starts_with(EN_VIVE) && avis.ends_with("Go de mémoire vive."),
        "{avis}"
    );
}

/// Le contexte passe en 8 bits quand il garde ainsi au moins une couche d'experts de plus sur la carte, jamais en 4 ; il
/// reste en 16 quand tout y tient déjà, ou quand il n'y gagne rien.
#[test]
fn le_contexte_en_8_bits_avant_les_experts_en_memoire_vive() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "qwen4.gguf", Vec::new())).unwrap();
    let parts = parties(&lue).unwrap();
    let mut vus = [0, 0];
    for contexte in [8192, 32768, 65536, 131_072, 262_144] {
        for totale in [6144.0, 8192.0, 12282.0, 16384.0, 24576.0, 32768.0, 49152.0] {
            for savoir in [
                Savoir::default(),
                Savoir {
                    cache: true,
                    reserve: true,
                    allege: true,
                },
            ] {
                let materiel = Materiel {
                    carte: carte(totale, totale - 800.0),
                    ram: ram(64.0, 40.0),
                    contexte,
                    projecteur: 0.0,
                    couches_gpu: 999,
                    essai: 0,
                    savoir,
                    mesures: Mesures::default(),
                    conversation: None,
                };
                let plan = placer(&lue, &materiel);
                let ou = format!("{totale} Mio, {contexte} : {plan:?}");
                let compact = plan.args.iter().any(|arg| arg == "q8_0");
                assert!(!plan.args.iter().any(|arg| arg == "q4_0"), "{ou}");
                let gain = octets_contexte(&parts, f64::from(contexte), TypeContexte::F16)
                    - octets_contexte(&parts, f64::from(contexte), TypeContexte::Q8_0);
                if plan.entier && !compact {
                    vus[0] += 1;
                }
                if compact {
                    vus[1] += 1;
                    assert!(plan.conversation_en_vive || gain > 0.0, "{ou}");
                }
                // Moins d'une demi-couche à gagner : le contexte reste en 16 bits, sauf si tout tient ainsi.
                if gain < 200.0 * MIO && !plan.entier && !plan.conversation_en_vive {
                    assert!(!compact, "{ou}");
                }
            }
        }
    }
    assert!(vus[0] > 4 && vus[1] > 10, "{vus:?}");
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
    let compte = crate::profils::disposition_comptee(&moe).unwrap();
    let placement = placer(
        &compte,
        &Materiel {
            carte: carte(16384.0, 15400.0),
            ram: ram(32.0, 24.0),
            contexte: 32768,
            projecteur: 0.0,
            couches_gpu: 999,
            essai: 0,
            savoir: Savoir::default(),
            mesures: Mesures::default(),
            conversation: None,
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
    assert!(crate::profils::disposition_comptee(&dense).is_none());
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

/// Un modèle qui repasse dans une boucle de couches : ses experts restent sur la carte les derniers, et chaque passage
/// garde sa conversation. Partagé entre des cartes, il est laissé à llama.cpp.
#[test]
fn une_boucle_de_couches_garde_ses_experts_sur_la_carte() {
    let dossier = tempfile::tempdir().unwrap();
    let boucle = vec![
        ("qwen4exp.loop.start", Meta::Nombre(3)),
        ("qwen4exp.loop.end", Meta::Nombre(12)),
        ("qwen4exp.loop.count", Meta::Nombre(3)),
    ];
    let sans = lire(&modele(dossier.path(), "sans.gguf", vec![])).unwrap();
    let lue = lire(&modele(dossier.path(), "boucle.gguf", boucle)).unwrap();
    // Les couches 3, 7 et 11 gardent des clés trois fois : 16 au lieu de 10.
    let clefs = |lue: &Disposition| {
        let parties = parties(lue).unwrap();
        octets_contexte(&parties, 32768.0, TypeContexte::F16) - parties.etat
    };
    assert!((clefs(&lue) / clefs(&sans) - 16.0 / 10.0).abs() < 0.01);
    let place = place(&lue, carte(16384.0, 15400.0), ram(16.0, 9.0), 32768, 0.0, 999);
    assert!(!place.args.contains(&"--n-cpu-moe".to_string()), "{place:?}");
    let motif = &place.args[place.args.iter().position(|arg| arg == "--override-tensor").unwrap() + 1];
    let motif = regex::Regex::new(motif.strip_suffix("=CPU").unwrap()).unwrap();
    let sortis = |couche: usize| motif.is_match(&format!("blk.{couche}.ffn_up_exps.weight"));
    assert!((0..3).all(sortis) && !(3..12).any(sortis), "{motif}");
    assert!(!motif.is_match("blk.0.ffn_gate_inp.weight"));
    // Entre deux cartes : llama.cpp, puis sans experts sur elles, puis le processeur.
    let deux = [carte(12282.0, 11000.0).unwrap(), carte(8192.0, 7000.0).unwrap()];
    let essai = |essai: u32| {
        let materiel = Materiel {
            carte: None,
            ram: ram(32.0, 24.0),
            contexte: 32768,
            projecteur: 0.0,
            couches_gpu: 999,
            essai,
            savoir: Savoir::default(),
            mesures: Mesures::default(),
            conversation: None,
        };
        cartes::placer(&lue, &materiel, &deux, 0.0)
    };
    assert!(essai(0).ajuste && !essai(0).args.contains(&"--tensor-split".to_string()));
    assert!(!essai(1).ajuste && essai(1).args.contains(&"--cpu-moe".to_string()));
    assert_eq!(essai(2).couches_gpu, Some(0));
}

/// Ce que le moteur a compté passe avant nos formules ; et la carte qui suffit à un mélange d'experts en garde presque
/// tous.
#[test]
fn le_compte_du_moteur_passe_avant_les_formules() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "compte.gguf", vec![])).unwrap();
    let estimee = estimer(&lue, 32768.0, TypeContexte::F16).unwrap();
    let mut mesures = Mesures::default();
    mesures.poser(
        TypeContexte::F16,
        Some(Mesure {
            contexte: estimee.contexte + 6.0 * GIO,
            ..estimee
        }),
    );
    let demande = |mesures: Mesures| Materiel {
        carte: carte(24576.0, 23500.0),
        ram: ram(64.0, 48.0),
        contexte: 32768,
        projecteur: 0.0,
        couches_gpu: 999,
        essai: 0,
        savoir: Savoir::default(),
        mesures,
        conversation: Some(TypeContexte::F16),
    };
    assert!(placer(&lue, &demande(Mesures::default())).entier);
    assert!(!placer(&lue, &demande(mesures)).entier);
}

/// Une carte seule suffit quand elle laisse peu d'experts en mémoire vive ; sinon, plusieurs qui le tiennent entier.
#[test]
fn une_carte_seule_suffit_quand_elle_tient_presque_tout() {
    let dossier = tempfile::tempdir().unwrap();
    let lue = lire(&modele(dossier.path(), "seule.gguf", vec![])).unwrap();
    let suffit_avec = |cartes: &[u32], cache: bool, vive: f64| {
        let vide = |carte: &u32| Memoire {
            totale: f64::from(*carte) * GIO,
            libre: f64::from(*carte) * GIO,
        };
        let cartes: Vec<Memoire> = cartes.iter().map(vide).collect();
        let demande = crate::profils::Lancement {
            carte: None,
            carte_libre: None,
            ram: ram(64.0, vive).unwrap(),
            contexte: 32768,
            projecteur: 0.0,
            couches_gpu: 999,
            essai: 0,
            plusieurs: false,
            tete: 0.0,
            dense: None,
            savoir: Savoir {
                cache,
                reserve: cache,
                allege: cache,
            },
            mesures: Mesures::default(),
            conversation: None,
        };
        crate::profils::suffisent(Some(&lue), &cartes, &demande, crate::profils::PART_SEULE)
    };
    let suffit = |cartes: &[u32], cache: bool| suffit_avec(cartes, cache, 48.0);
    let la_plus_petite = |cache: bool| (8..48).find(|taille| suffit(&[*taille], cache)).unwrap();
    // Un moteur sans cache d'experts ne va vite que s'il le tient entier.
    let (presque, entier) = (la_plus_petite(true), la_plus_petite(false));
    // Les experts pèsent 18 Go : un quart en fait 4,5.
    assert!((3..=5).contains(&(entier - presque)), "{presque} {entier}");
    // La mémoire vive prise par d'autres programmes : plus rien ne s'y réserve, il faut le tenir entier.
    assert!(!suffit_avec(&[presque], true, 6.0) && suffit_avec(&[entier], true, 6.0));
    assert!(suffit_avec(&[presque, 12], true, 6.0));
    assert!((presque..48).all(|taille| suffit(&[taille], true)));
    assert!(suffit(&[16, 12], true) && !suffit(&[8, 8], true));
}
