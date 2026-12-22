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

const TAILLE_INKLING: u64 = 16_610_544_608;
const PROJECTEUR: f64 = 639_348_160.0;
const CARTE_12: f64 = 12282.0 * MIO;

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
        dense: None,
        savoir: Savoir::default(),
        conversation: None,
    }
}

#[test]
fn inkling_les_experts_places_selon_la_carte_le_contexte_et_le_projecteur() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("inkling.gguf");
    fs::write(&chemin, gguf(&inkling(true))).unwrap();
    let mut trouve = profil(&chemin).unwrap();
    trouve.entete.taille = TAILLE_INKLING;
    let place = |carte: Option<f64>, contexte: u32, projecteur: f64, couches: i64| {
        placement(Some(&trouve), &lancement(carte, contexte, projecteur, couches)).args
    };
    let hors = experts_sur_processeur(&[0, 1, 2, 3, 4, 5, 18, 19, 20, 21, 22, 23]);
    assert_eq!(place(Some(CARTE_12), 32768, PROJECTEUR, 999), hors);
    assert_eq!(place(Some(CARTE_12), 8192, 0.0, 999), hors);
    // Le motif écrit d'après la boucle prend les mêmes tenseurs que celui mesuré à la main.
    let mesure = Regex::new(r"blk\.([0-5]|1[89]|2[0-3])\.ffn_.*_exps\.").unwrap();
    let ecrit = Regex::new(hors[1].trim_end_matches("=CPU")).unwrap();
    for couche in 0..24 {
        for tenseur in [
            "ffn_gate_up_exps.weight",
            "ffn_down_exps.weight",
            "ffn_down_exps.scale",
            "attn_q.weight",
        ] {
            let nom = format!("blk.{couche}.{tenseur}");
            assert_eq!(ecrit.is_match(&nom), mesure.is_match(&nom), "{nom}");
        }
    }
    let mut a64 = hors.clone();
    a64.extend(["--cache-type-k", "q8_0", "--cache-type-v", "q8_0"].map(String::from));
    assert_eq!(place(Some(CARTE_12), 65536, PROJECTEUR, 999), a64);
    let prudent = ["--override-tensor", "\\.ffn_.*_exps\\.=CPU", "--no-op-offload"];
    assert_eq!(place(Some(CARTE_12), 131_072, PROJECTEUR, 999), prudent);
    assert_eq!(place(Some(8.0 * GIO), 32768, PROJECTEUR, 999), prudent);
    assert_eq!(place(None, 32768, PROJECTEUR, 999), prudent);
    assert!(place(Some(24.0 * GIO), 32768, PROJECTEUR, 999).is_empty());
    assert_eq!(place(Some(24.0 * GIO), 262_144, PROJECTEUR, 999), prudent);
    assert!(place(Some(CARTE_12), 32768, PROJECTEUR, 0).is_empty());
    fs::write(&chemin, gguf(&inkling(false))).unwrap();
    let sans_boucle = profil(&chemin).unwrap();
    assert_eq!(
        placement(Some(&sans_boucle), &lancement(Some(CARTE_12), 32768, 0.0, 999)).args,
        prudent
    );
    assert!(
        placement(None, &lancement(Some(CARTE_12), 32768, 0.0, 999))
            .args
            .is_empty()
    );
    // Plusieurs cartes : llama.cpp répartit Inkling lui-même, et le journal le dit.
    let plusieurs = Lancement {
        plusieurs: true,
        ..lancement(Some(CARTE_12), 32768, 0.0, 999)
    };
    assert_eq!(
        placement(Some(&trouve), &plusieurs).en_json(),
        json!({ "args": [], "said": "placement laissé à llama.cpp (plusieurs cartes graphiques)", "fit": true })
    );
}

#[test]
fn la_requete_sans_profil_le_meme_objet_inkling_sa_reflexion_coupee_et_son_tirage() {
    let corps = json!({
        "messages": [{ "role": "user", "content": "Bonjour" }],
        "temperature": 0.7, "top_p": 0.95, "top_k": 20,
        "chat_template_kwargs": { "enable_thinking": false }
    });
    assert_eq!(requete_locale(None, &corps), corps);
    let change = requete_locale(Some(Architecture::Inkling2), &corps);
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
        requete_locale(Some(Architecture::Inkling2), &reflechit)["chat_template_kwargs"],
        json!({ "enable_thinking": true })
    );
    let studio = json!({ "messages": [], "temperature": 0.2, "chat_template_kwargs": { "enable_thinking": false } });
    let garde = requete_locale(Some(Architecture::Inkling2), &studio);
    assert_eq!(garde["temperature"], 0.2);
    assert!(garde.get("top_k").is_none());
    let qwen4 = requete_locale(Some(Architecture::Qwen4), &corps);
    assert_eq!(qwen4["temperature"], 1);
    assert_eq!(qwen4["top_p"], 0.95);
    assert_eq!(qwen4["min_p"], 0);
    assert_eq!(qwen4["chat_template_kwargs"], json!({ "enable_thinking": false }));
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
    assert!(trop.contains("Paramètres › Application › Ordinateur et moteurs"));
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

/// Un modèle que Moodix ne compte pas : laissé à llama.cpp quand le chat le demande à un moteur qui sait ajuster,
/// lancé tel que demandé sinon ; les couches que sa ligne dit.
#[test]
fn un_modele_dense_est_laisse_a_un_moteur_qui_sait_ajuster() {
    let mut dense = lancement(Some(8.0 * GIO), 8192, 0.0, 999);
    assert_eq!(placer(None, None, &[], &dense), Placement::vide());
    dense.dense = Some(Dense {
        ajuste: false,
        blocs: Some(32),
    });
    assert_eq!(placer(None, None, &[], &dense), Placement::vide());
    dense.dense = Some(Dense {
        ajuste: true,
        blocs: Some(32),
    });
    let laisse = placer(None, None, &[], &dense);
    assert!(laisse.ajuste && laisse.args.is_empty() && laisse.contexte.is_none() && laisse.couches_gpu.is_none());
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
        placer(None, None, &[], &demande)
    };
    assert!(essai(true, Some(32), 1).ajuste && essai(true, Some(32), 1).args.is_empty());
    assert_eq!(essai(true, Some(32), 2).args, ["--no-mmproj-offload"]);
    for (rang, couches) in [(0, None), (1, Some(16)), (2, Some(0))] {
        assert_eq!(essai(false, Some(32), rang).couches_gpu, couches, "{rang}");
    }
    assert_eq!(essai(false, None, 1).couches_gpu, Some(0));
}
