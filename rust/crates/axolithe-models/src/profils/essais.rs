//! Repris de tests/llm-profiles.mjs et de la partie « profil » de tests/qwen4exp.mjs. Le lancement du moteur et
//! la requête envoyée par le chat viennent avec l'étape 4.

use std::fs;

use serde_json::json;

use super::*;

fn mots(valeur: &str) -> Vec<u8> {
    let mut octets = (valeur.len() as u64).to_le_bytes().to_vec();
    octets.extend_from_slice(valeur.as_bytes());
    octets
}

enum Meta {
    Texte(&'static str),
    Nombre(u32),
    Mots(&'static [&'static str]),
}

/// Un GGUF de métadonnées seules (aucun tenseur).
fn gguf(paires: &[(&str, Meta)]) -> Vec<u8> {
    let mut octets = b"GGUF".to_vec();
    octets.extend(3u32.to_le_bytes());
    octets.extend(0u64.to_le_bytes());
    octets.extend((paires.len() as u64).to_le_bytes());
    for (cle, valeur) in paires {
        octets.extend(mots(cle));
        match valeur {
            Meta::Texte(texte) => {
                octets.extend(8u32.to_le_bytes());
                octets.extend(mots(texte));
            }
            Meta::Mots(liste) => {
                octets.extend(9u32.to_le_bytes());
                octets.extend(8u32.to_le_bytes());
                octets.extend((liste.len() as u64).to_le_bytes());
                for mot in *liste {
                    octets.extend(mots(mot));
                }
            }
            Meta::Nombre(nombre) => {
                octets.extend(4u32.to_le_bytes());
                octets.extend(nombre.to_le_bytes());
            }
        }
    }
    octets
}

fn inkling(avec_boucle: bool) -> Vec<(&'static str, Meta)> {
    let mut paires = vec![
        ("general.architecture", Meta::Texte("inkling2_loop")),
        ("general.name", Meta::Texte("Essai")),
        ("tokenizer.ggml.tokens", Meta::Mots(&["a", "b", "c"])),
        ("inkling2_loop.block_count", Meta::Nombre(24)),
    ];
    if avec_boucle {
        paires.push(("inkling2_loop.loop.count", Meta::Nombre(3)));
        paires.push(("inkling2_loop.loop.start", Meta::Nombre(6)));
        paires.push(("inkling2_loop.loop.end", Meta::Nombre(18)));
    }
    paires.push(("inkling2_loop.expert_count", Meta::Nombre(128)));
    paires
}

#[test]
fn l_entete_du_gguf_architecture_et_nombres() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("inkling.gguf");
    fs::write(&chemin, gguf(&inkling(true))).unwrap();
    let lu = entete(&chemin).unwrap();
    assert_eq!(lu.architecture, "inkling2_loop");
    assert_eq!(lu.metadonnees["inkling2_loop.loop.start"], 6);
    assert_eq!(lu.metadonnees["inkling2_loop.block_count"], 24);
    assert_eq!(profil(&chemin).unwrap().architecture.nom(), "Inkling 2");
    fs::write(&chemin, gguf(&[("general.architecture", Meta::Texte("qwen35"))])).unwrap();
    assert!(profil(&chemin).is_none());
    fs::write(&chemin, &gguf(&inkling(true))[..30]).unwrap();
    assert!(profil(&chemin).is_none());
    fs::write(&chemin, "pas un modèle").unwrap();
    assert!(profil(&chemin).is_none());
    assert!(profil(&dossier.path().join("absent.gguf")).is_none());
}

fn lancement(carte: Option<f64>, contexte: u32, projecteur: f64, couches: i64) -> Lancement {
    Lancement {
        carte,
        carte_libre: None,
        ram: Memoire {
            totale: 32.0 * GIO,
            libre: 22.0 * GIO,
        },
        contexte,
        projecteur,
        couches_gpu: couches,
        essai: 0,
        plusieurs: false,
        tete: 0.0,
        dense: None,
        savoir: Savoir::default(),
        mesure: None,
    }
}

#[test]
fn la_requete_sans_profil_le_meme_objet_inkling_sa_reflexion_coupee_et_son_tirage() {
    let corps = json!({
        "messages": [{ "role": "user", "content": "Bonjour" }],
        "temperature": 0.7, "top_p": 0.95, "top_k": 20,
        "chat_template_kwargs": { "enable_thinking": false }
    });
    let auto = Temperature::Auto;
    assert_eq!(requete_locale(None, auto, &corps), corps);
    let change = requete_locale(Some(Architecture::Inkling2), auto, &corps);
    assert_eq!(
        change.to_string(),
        json!({
            "messages": corps["messages"], "temperature": 1, "top_p": 1, "top_k": 0,
            "chat_template_kwargs": { "enable_thinking": false, "reasoning_effort": "none" }, "min_p": 0
        })
        .to_string()
    );
    let reflechit = json!({ "messages": [], "temperature": 0.7, "top_p": 0.95, "top_k": 20, "chat_template_kwargs": { "enable_thinking": true } });
    assert_eq!(
        requete_locale(Some(Architecture::Inkling2), auto, &reflechit)["chat_template_kwargs"],
        json!({ "enable_thinking": true })
    );
    let studio = json!({ "messages": [], "temperature": 0.2, "chat_template_kwargs": { "enable_thinking": false } });
    let garde = requete_locale(Some(Architecture::Inkling2), auto, &studio);
    assert_eq!(garde["temperature"], 0.2);
    assert!(garde.get("top_k").is_none());
    let qwen4 = requete_locale(Some(Architecture::Qwen4), auto, &corps);
    assert_eq!(qwen4["temperature"], 1);
    assert_eq!(qwen4["top_p"], 0.95);
    assert_eq!(qwen4["min_p"], 0);
    assert_eq!(qwen4["chat_template_kwargs"], json!({ "enable_thinking": false }));
}

/// Celle que l'utilisateur a choisie remplace celle des réponses, et elle seule : le reste du tirage est celui du modèle, une
/// demande qui a le sien (un titre, un prompt du Studio) n'en sait rien.
#[test]
fn la_temperature_choisie_part_avec_chaque_reponse() {
    let corps = json!({ "messages": [], "temperature": 0.7, "top_p": 0.95, "top_k": 20, "max_tokens": 4096 });
    let choisie = Temperature::Choisie(35);
    assert_eq!(
        requete_locale(None, choisie, &corps).to_string(),
        json!({ "messages": [], "temperature": 0.35, "top_p": 0.95, "top_k": 20, "max_tokens": 4096 }).to_string()
    );
    let qwen4 = requete_locale(Some(Architecture::Qwen4), choisie, &corps);
    assert_eq!(
        (&qwen4["temperature"], &qwen4["top_p"], &qwen4["min_p"]),
        (&json!(0.35), &json!(0.95), &json!(0))
    );
    assert_eq!(
        requete_locale(None, Temperature::Choisie(0), &corps)["temperature"],
        0.0
    );
    let titre = json!({ "messages": [], "temperature": 0.2 });
    assert_eq!(requete_locale(Some(Architecture::Qwen4), choisie, &titre), titre);
    // Ce que la page dit d'un modèle jamais réglé est ce qui part.
    for (architecture, cle) in [
        (None, ""),
        (Some(Architecture::Qwen4), "qwen4exp"),
        (Some(Architecture::Inkling2), "inkling2_loop"),
    ] {
        assert_eq!(
            requete_locale(architecture, Temperature::Auto, &corps)["temperature"].as_f64(),
            Some(temperature_automatique(cle))
        );
    }
}

/// Nano (NemoChonk) : le tirage de sa fiche, la température choisie avant lui, et rien d'autre d'un modèle à part.
#[test]
fn nano_recoit_le_tirage_de_sa_fiche() {
    let corps = json!({ "messages": [], "temperature": 0.7, "top_p": 0.95, "top_k": 20, "max_tokens": 4096 });
    let nano = tirage_conseille("nemochonk");
    let recue = |temperature| requete_au_tirage(None, &nano, temperature, &corps);
    assert_eq!(
        recue(Temperature::Auto),
        json!({ "messages": [], "temperature": 1, "top_p": 1, "top_k": 0, "max_tokens": 4096, "min_p": 0.005 })
    );
    assert_eq!(
        recue(Temperature::Choisie(35)),
        json!({ "messages": [], "temperature": 0.35, "top_p": 1, "top_k": 0, "max_tokens": 4096, "min_p": 0.005 })
    );
    let titre = json!({ "messages": [], "temperature": 0.2 });
    assert_eq!(requete_au_tirage(None, &nano, Temperature::Auto, &titre), titre);
    assert_eq!(temperature_automatique("nemochonk"), 1.0);
    assert_eq!(faits_architecture("nemochonk"), None);
    assert!(tirage_conseille("llama").is_empty());
}

#[test]
fn la_version_du_moteur_son_numero_ou_rien() {
    assert_eq!(version_moteur("version: 6912 (a1b2c3d)\nbuilt with MSVC"), Some(6912));
    assert_eq!(
        version_moteur("version: 1.1.0-dev (build 12870, commit c2d2fc6a1)"),
        Some(12870)
    );
    assert_eq!(
        version_moteur("version: 0.9.0-dev (build 12110, commit cd959bae9)"),
        Some(12110)
    );
    assert_eq!(version_moteur("version: 1 (6f3a9f3de)"), None);
    assert_eq!(version_moteur("version: 0 (unknown)"), None);
    assert_eq!(version_moteur("version: 1.1.0-dev"), None);
    assert_eq!(version_moteur(""), None);
    let trop = moteur_trop_ancien(Some(Architecture::Inkling2), "version: 6912 (a1b2c3d)");
    assert!(trop.contains("b12611 ou plus ; ce moteur est la b6912)"));
    assert!(trop.contains("Paramètres › Application › Versions, ligne llama.cpp"));
    assert_eq!(
        moteur_trop_ancien(
            Some(Architecture::Inkling2),
            "version: 1.1.0-dev (build 12611, commit c2d2fc6a1)"
        ),
        ""
    );
    assert_eq!(
        moteur_trop_ancien(Some(Architecture::Inkling2), "version: 1 (6f3a9f3de)"),
        ""
    );
    assert_eq!(moteur_trop_ancien(None, "version: 6912 (a1b2c3d)"), "");
    assert!(
        moteur_trop_ancien(
            Some(Architecture::Qwen4),
            "version: 1.1.0-dev (build 12774, commit c2d2fc6)"
        )
        .starts_with("Qwen4 demande une version plus récente de llama.cpp (b12977 ou plus ; ce moteur est la b12774)")
    );
    let dit = "llama_model_load: error loading model architecture: unknown model architecture: 'inkling2_loop'";
    assert!(
        modele_illisible(&["x".into(), dit.into()])
            .contains("ne sait pas lire ce modèle (architecture « inkling2_loop »). Installez la version récente")
    );
    assert_eq!(modele_illisible(&["error loading model: tensor not found".into()]), "");
    let refuse =
        "llama_model_load: error loading model: error loading model vocabulary: unknown pre-tokenizer type: 'qwen4'";
    assert!(
        modele_illisible(&[refuse.into()])
            .contains("ne sait pas lire ce modèle (découpage du texte « qwen4 »). Installez")
    );
    // Le modèle s'ouvrirait, pas ce qui lui fait voir les images.
    let yeux = [
        "clip_init: failed to load model 'mmproj.gguf': load_hparams: unknown projector type: muse-glimmer-1.5",
        "srv    load_model: failed to load multimodal model, 'mmproj.gguf'",
    ];
    assert!(
        modele_illisible(&yeux.map(String::from))
            .contains("ne sait pas lire ce modèle (ses images, « muse-glimmer-1.5 »). Installez la version récente")
    );
}

#[test]
fn ce_que_llama_cpp_dit_quand_la_memoire_manque() {
    let manque = "ggml_backend_cuda_buffer_type_alloc_buffer: allocating 6778.24 MiB: cudaMalloc failed";
    assert!(manque_de_memoire(&["x".into(), manque.into()]));
    assert!(manque_de_memoire(&[
        "llama_model_load: error loading model: unable to allocate CUDA0 buffer".into()
    ]));
    assert!(manque_de_memoire(&["CUDA error: out of memory".into()]));
    assert!(!manque_de_memoire(&[
        "error loading model architecture: unknown model architecture: 'x'".into()
    ]));
}

/// Les mots de llama.cpp (vérifiés dans le llama.dll b13465) : toutes les couches sur la carte, ou une partie.
#[test]
fn ce_que_llama_cpp_dit_des_couches_mises_sur_la_carte() {
    assert_eq!(
        tout_sur_la_carte("load_tensors: offloaded 33/33 layers to GPU"),
        Some(true)
    );
    assert_eq!(
        tout_sur_la_carte("0.01.002.003 I load_tensors: offloaded 20/33 layers to GPU"),
        Some(false)
    );
    assert_eq!(
        tout_sur_la_carte("load_tensors: offloaded 0/0 layers to GPU"),
        Some(false)
    );
    // L'ancienne forme.
    assert_eq!(
        tout_sur_la_carte("llm_load_tensors: offloaded 41/41 layers to GPU"),
        Some(true)
    );
    assert_eq!(
        tout_sur_la_carte("load_tensors: CUDA0 model buffer size = 6778.24 MiB"),
        None
    );
}

#[test]
fn les_faits_d_une_architecture() {
    assert_eq!(
        faits_architecture("qwen4exp"),
        Some(Faits {
            nom: "Qwen4",
            version_minimale: Some(12977),
            automatique: true
        })
    );
    assert!(faits_architecture("llama").is_none());
    assert!(faits_architecture("").is_none());
}

/// Un modèle qu'Axolithe ne compte pas : laissé à llama.cpp quand le chat le demande à un moteur qui sait ajuster,
/// lancé tel que demandé sinon ; les couches que sa ligne dit.
#[test]
fn un_modele_dense_est_laisse_a_un_moteur_qui_sait_ajuster() {
    let mut dense = lancement(Some(8.0 * GIO), 8192, 0.0, 999);
    assert_eq!(placer(None, &[], &dense), Placement::vide());
    dense.dense = Some(Dense {
        ajuste: false,
        blocs: Some(32),
    });
    assert_eq!(placer(None, &[], &dense), Placement::vide());
    dense.dense = Some(Dense {
        ajuste: true,
        blocs: Some(32),
    });
    let laisse = placer(None, &[], &dense);
    assert!(laisse.ajuste && laisse.args.is_empty() && laisse.couches_gpu.is_none());
    assert_eq!(
        couches_mises("load_tensors: offloaded 20/33 layers to GPU"),
        Some((20, 33))
    );
    assert_eq!(
        couches_mises("load_tensors: CUDA0 model buffer size = 6778.24 MiB"),
        None
    );
}

/// Un cran plus bas à chaque manque de mémoire : avec `--fit`, le projecteur sur le processeur au dernier essai (la
/// marge est donnée au lancement) ; sans, la moitié des couches puis le processeur seul.
#[test]
fn apres_un_manque_de_memoire_un_modele_dense_descend_d_un_cran() {
    let essai = |ajuste: bool, blocs: Option<u32>, essai: u32| {
        let mut demande = lancement(Some(8.0 * GIO), 8192, 0.5 * GIO, 999);
        demande.dense = Some(Dense { ajuste, blocs });
        demande.essai = essai;
        placer(None, &[], &demande)
    };
    assert!(essai(true, Some(32), 1).ajuste && essai(true, Some(32), 1).args.is_empty());
    assert_eq!(essai(true, Some(32), 2).args, ["--no-mmproj-offload"]);
    for (rang, couches) in [(0, None), (1, Some(16)), (2, Some(0))] {
        assert_eq!(essai(false, Some(32), rang).couches_gpu, couches, "{rang}");
    }
    assert_eq!(essai(false, None, 1).couches_gpu, Some(0));
}

/// Un modèle dense de 32 couches : 7 Go de poids, une conversation de 1,86 Go.
fn dense_compte(carte: f64) -> Lancement {
    let mut demande = lancement(Some(carte * GIO), 65536, 0.0, 999);
    demande.dense = Some(Dense {
        ajuste: true,
        blocs: Some(32),
    });
    demande.mesure = Some(crate::besoin::Mesure {
        poids: 7.0 * GIO,
        contexte: 1.86 * GIO,
        calcul: 0.3 * GIO,
    });
    demande
}

/// Entier quand sa carte tient ce que son moteur a compté, laissé à l'ajustement de llama.cpp sinon ; sans ce compte, rien
/// n'est sûr.
#[test]
fn un_modele_dense_est_entier_d_apres_le_compte_de_son_moteur() {
    let muet = Lancement {
        mesure: None,
        ..dense_compte(16.0)
    };
    for (demande, entier) in [
        (dense_compte(16.0), true),
        (dense_compte(11.0), true),
        (dense_compte(8.0), false),
        (muet, false),
    ] {
        let place = placer(None, &[], &demande);
        assert!(place.entier == entier && place.ajuste, "{place:?}");
        assert!(place.args.is_empty() && place.dit.is_empty(), "{place:?}");
    }
}

/// Un modèle dense sur deux cartes : celle qui n'en tiendrait pas une couche ne reçoit rien, avec ou sans le compte de son
/// moteur ; une carte qui en tient quelques-unes sert.
#[test]
fn un_modele_dense_laisse_une_carte_pleine() {
    let place = |cartes: &[Memoire], muet: bool| {
        let mut demande = Lancement {
            plusieurs: true,
            ..dense_compte(0.0)
        };
        if muet {
            demande.mesure = None;
        }
        placer(None, cartes, &demande)
    };
    for muet in [false, true] {
        let seule = place(&[prise(12.0, 11.6), prise(24.0, 1.0)], muet);
        assert_eq!((seule.cartes, seule.ajuste), (Some(1), true), "{seule:?}");
        assert_eq!(seule.entier, !muet, "elle le tient entier");
        assert_eq!(place(&[prise(12.0, 11.6), prise(24.0, 6.0)], muet).cartes, None);
        let deux = place(&[prise(12.0, 11.6), prise(8.0, 7.5), prise(24.0, 1.0)], muet);
        assert_eq!(deux.cartes, Some(2), "{deux:?}");
        // Toutes pleines : la moins prise reste donnée à llama.cpp.
        assert_eq!(place(&[prise(12.0, 0.5), prise(24.0, 0.4)], muet).cartes, Some(1));
    }
}

/// Une carte dont `libre` Go sont libres.
fn prise(totale: f64, libre: f64) -> Memoire {
    Memoire {
        totale: totale * GIO,
        libre: libre * GIO,
    }
}

/// Les cartes qui suffisent, sur ce que chacune a en tout : une seule quand elle tient le modèle, plusieurs sinon. Une
/// carte qu'un autre programme remplit n'en est plus.
#[test]
fn l_erreur_de_la_carte_est_celle_que_le_moteur_dit() {
    let dite = |lignes: &[&str]| erreur_de_la_carte(&lignes.iter().map(|ligne| ligne.to_string()).collect::<Vec<_>>());
    let fin = r"D:\a\llama.cpp\llama.cpp\ggml\src\ggml-cuda\ggml-cuda.cu:115: CUDA error";
    assert_eq!(
        dite(&[
            "0.01.002.003 E CUDA error: launch timed out",
            "  current device: 0",
            fin
        ])
        .unwrap(),
        "CUDA error: launch timed out"
    );
    assert_eq!(dite(&["chargement", fin]).unwrap(), "CUDA error");
    assert_eq!(dite(&["ggml-cuda.cu:115: ROCm error"]).unwrap(), "ROCm error");
    assert_eq!(dite(&["llama_model_load: error loading model: missing tensor"]), None);
}

/// Ses mots, lus dans llama.dll (b13368 et b13712) ; la ligne où il allume l'attention rapide n'est pas un refus.
#[test]
fn un_moteur_qui_refuse_un_contexte_en_8_bits_le_dit() {
    let refuse = |ligne: &str| refuse_les_8_bits(&["load_tensors: ok".to_string(), ligne.to_string()]);
    for ligne in [
        "0.02.1 E llama_init_from_model: K cache type q8_0 with block size 32 does not divide n_embd_head_k=40",
        "0.02.1 E llama_init_from_model: V cache type q8_0 with block size 32 does not divide n_embd_head_v=40",
        "0.02.1 E llama_init_from_model: quantized V cache requires flash_attn to be enabled",
        "0.02.1 E llama_init_from_model: failed to initialize the context: quantized V cache was requested, but this requires \
         Flash Attention",
    ] {
        assert!(refuse(ligne), "{ligne}");
    }
    for ligne in [
        "0.02.1 I llama_init_from_model: enabling flash_attn since it is required for quantized V cache",
        "0.02.1 E srv load_model: failed to create_context with model 'm.gguf'",
        "0.02.1 E llama_model_load: error loading model: missing tensor 'blk.3.attn_k.weight'",
    ] {
        assert!(!refuse(ligne), "{ligne}");
    }
}

#[test]
fn les_cartes_qui_suffisent_a_un_modele_dense() {
    let telles = |cartes: &[Memoire]| suffisent(None, cartes, &dense_compte(0.0), PART_SEULE);
    let suffit = |cartes: &[f64]| {
        let vides: Vec<Memoire> = cartes.iter().map(|carte| prise(*carte, *carte)).collect();
        telles(&vides)
    };
    assert!(telles(&[prise(24.0, 14.0)]) && !telles(&[prise(24.0, 1.0)]));
    assert!(telles(&[prise(24.0, 1.0), prise(12.0, 12.0)]));
    assert!(suffit(&[24.0]) && suffit(&[12.0]));
    assert!(!suffit(&[8.0]));
    assert!(suffit(&[8.0, 8.0]) && suffit(&[4.0, 6.0, 8.0]));
    assert!(!suffit(&[4.0, 4.0]) && !suffit(&[]));
}
