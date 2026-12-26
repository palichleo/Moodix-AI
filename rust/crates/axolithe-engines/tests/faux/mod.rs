//! Le faux llama-server des essais : ce programme d'essais, copié sous le nom `llama-server`, se comporte comme le
//! vrai sans charger de modèle. Il est réglé par `llama-server.json`, posé à côté de lui :
//!
//! - `version` : ce qu'il répond à `--version` (« version: 1 (faux) ») ; `versionDelai` : après combien de ms (la
//!   demande est alors notée dans `versions.jsonl`) ;
//! - `chargement` : les ms avant qu'il réponde (le modèle qui charge) ;
//! - `portPris`, `memoire` : ses N premiers lancements disent que le port est pris, que la mémoire manque, et
//!   s'arrêtent ; `sortie` : `{ code, dit }`, ce qu'il dit avant de s'arrêter à chaque lancement ;
//! - `erreurCarte` : ses N premiers lancements s'arrêtent sur une erreur de la carte, comme ggml-cuda la dit ;
//! - `journal` : où il écrit chaque lancement (`{ args, env, pid }`, une ligne JSON). Il tient à côté, tant qu'il vit,
//!   le verrou de `vivant-<pid>` (voir `tourne`).
//!
//! - `mesure` : la mémoire que `llama-fit-params --fit-print on` dit (noté dans `mesures.jsonl`), par façon de garder la
//!   conversation (`{ "q8_0": ["CUDA0 7000 1860 300"] }` ; `f16` : sans l'option) ; absente : il ne sait pas le faire ;
//! - `mesurePlaces` : la même, à quatre places ; à un autre nombre, la conversation suit ; absente : il ne sait pas le faire ;
//! - `refusePlaces` : il s'arrête en lisant le modèle quand il doit tenir plusieurs places (« memoire » : la carte n'a plus
//!   de place). À deux et plus, il écrit ce que llama-server dit de chaque réponse, à la place de `id_slot` ou à la première
//!   libre : elle commence, ses vitesses (2 000 jetons lus par seconde, 100 écrits), elle finit ;
//! - `refuseMtp` : il s'arrête en lisant le modèle quand il doit deviner les mots suivants (« memoire » : la carte n'a
//!   plus de place) ;
//! - `lignes` : ce qu'il écrit avant d'être prêt (ses vitesses, comme llama-server après une réponse) ; `lignesMtp` :
//!   les mêmes, quand il devine les mots suivants ;
//! - `plusieurs` : les réglages qui changent quand il voit plusieurs cartes ;
//! - `refuseHuit` : il refuse un contexte en 8 bits, avec les mots de llama.cpp ; son `llama-fit-params` ne le compte pas ;
//! - `refuseTelQuel` : il s'arrête en lisant le modèle, sauf quand des valeurs en sont remplacées au lancement ;
//! - `poids` : les secondes que son journal dit, une fois chargé, avoir mises à lire ses poids, par façon de charger
//!   (`{ "none": 8.1 }`), puis `CHARGE` ; `refuseDirecte` : il s'arrête avec ces mots quand il doit lire son fichier
//!   directement du disque ;
//! - `refuseCarte` : avec des couches sur la carte, il dit que la mémoire de la carte manque et s'arrête ;
//! - `couches` : le nombre de couches du modèle ; il dit en chargeant combien il en met sur la carte, comme
//!   llama.cpp (« load_tensors: offloaded 20/33 layers to GPU ») ;
//! - `lit` : faux, son `llama-tokenize` (le même programme sous ce nom) ne lit pas le modèle (« unknown model
//!   architecture ») ; `appareils` : les cartes que `--list-devices` liste (une fausse carte sinon ; `[]` : aucune) ;
//! - `aide` : ce qu'il répond à `--help` (celle d'un moteur qui a `--fit` sinon ; `false` : rien, il est muet) ;
//!   `ajustees` : les couches qu'il met sur la carte quand il ajuste (toutes sinon), dites aussi par son
//!   `llama-fit-params` (le même programme sous ce nom), qui note ses appels dans `ajustements.jsonl` et, après le
//!   premier, répond après `ajustementDelai` ms ;
//! - `jetons` : ce que sa conversation tient (`/slots`) ; il la garde et la reprend dans le dossier de
//!   `--slot-save-path`, et note chaque demande dans `slots.jsonl` ; `refuseReprise` : il ne la reprend pas ;
//! - `decoupe` : vrai, il coupe un texte en jetons, un par caractère ; il écrit les outils avant les messages ;
//! - `gabarit` : `{ mots, defaut }`, la force de réflexion que son gabarit lit dans `reasoning_effort` (un autre mot est
//!   refusé, même par une réponse) ; `{ pense: true }` : il lit `enable_thinking` ; absent : il n'a pas `/apply-template`.
//!   Chaque réponse demandée est alors notée dans `demandes.jsonl`, chaque texte demandé dans `gabarits.jsonl` ;
//! - `texte` : ce que la dictée écrit (« Un chat roux  sur un toit. » sinon), `delai` : après combien de ms ;
//! - `apercu` : ce que chaque passage de l'aperçu écrit de toute sa fenêtre, l'un après l'autre (le dernier ensuite ;
//!   absent : ce moteur ne sait pas le faire), `apercuDelai` : après combien de ms.
//!
//! À une réponse demandée, il dit la température reçue (`Température : 0.7`) et répond en flux ; « lent » ne finit jamais,
//! « plante » s'arrête au milieu (code 3), « devine » aussi, mais seulement quand il devine les mots suivants, et
//! « deborde » de même, en disant que la carte n'a plus de place ; « tombe », quand il a plusieurs places. Une demande qui impose
//! la forme de sa réponse (la lecture d'un fichier) la reçoit entière, un peu plus tard : ses derniers mots, tels quels.
//! Il écrit sur sa sortie ce qu'il reçoit de la dictée et de la voix (`Reçu : {…}`), lu dans le journal du moteur.

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use serde_json::{Value, json};

/// Les lancements arrêtés parce qu'un essai voisin avait pris leur port, par leur numéro : Axolithe en relance un autre.
pub const PORTS_PRIS: &str = "ports-pris.jsonl";

/// Un modèle de chat ordinaire de quatre couches, et le fichier DFLASH fait pour lui (`couches` : les siennes) : leurs
/// en-têtes, sans poids.
pub fn modele_et_son_dflash(couches: u32) -> (Vec<u8>, Vec<u8>) {
    let mots = |valeur: &str| [&(valeur.len() as u64).to_le_bytes()[..], valeur.as_bytes()].concat();
    let texte = |cle: &str, valeur: &str| [mots(cle), 8u32.to_le_bytes().to_vec(), mots(valeur)].concat();
    let nombre = |cle: &str, valeur: u32| [&mots(cle)[..], &4u32.to_le_bytes(), &valeur.to_le_bytes()].concat();
    let fichier = |paires: &[Vec<u8>], tenseur: &str| {
        let mut octets = [&b"GGUF"[..], &3u32.to_le_bytes(), &1u64.to_le_bytes()].concat();
        octets.extend((paires.len() as u64).to_le_bytes());
        octets.extend(paires.concat());
        octets.extend(mots(tenseur));
        octets.extend(
            [
                &1u32.to_le_bytes()[..],
                &8u64.to_le_bytes(),
                &0u32.to_le_bytes(),
                &0u64.to_le_bytes(),
            ]
            .concat(),
        );
        octets.resize(octets.len() + 64, 0);
        octets
    };
    let modele = [
        texte("general.architecture", "muse"),
        nombre("muse.block_count", 4),
        nombre("muse.embedding_length", 2048),
        texte("tokenizer.ggml.model", "gpt2"),
        texte("tokenizer.chat_template", "{{ messages }}"),
    ];
    let visees = [
        &mots("dflash.target_layers")[..],
        &9u32.to_le_bytes(),
        &4u32.to_le_bytes(),
        &2u64.to_le_bytes(),
        &1u32.to_le_bytes(),
        &3u32.to_le_bytes(),
    ]
    .concat();
    let dflash = [
        texte("general.architecture", "dflash"),
        nombre("dflash.block_count", couches),
        nombre("dflash.embedding_length", 2048),
        nombre("dflash.attention.head_count", 8),
        nombre("dflash.attention.key_length", 256),
        visees,
        texte("tokenizer.ggml.model", "gpt2"),
    ];
    (
        fichier(&modele, "token_embd.weight"),
        fichier(&dflash, "blk.0.attn_q.weight"),
    )
}

/// L'aide d'un moteur qui sait deviner avec un fichier DFLASH.
pub const AIDE_DFLASH: &str = "----- common params -----\n\n\
    -fit,  --fit [on|off]                   whether to adjust unset arguments to fit\n\
    --spec-draft-model, -md, --model-draft FNAME\n\
    \x20                                       draft model for speculative decoding\n\
    --spec-draft-n-max N                    number of tokens to draft\n\
    --spec-draft-sampling [greedy|probabilistic]\n\
    \x20                                       how the drafted tokens are chosen\n\
    --spec-type none,draft-mtp,draft-dflash,draft-dflash2\n\
    \x20                                       comma-separated list of types of speculative decoding";

/// Ce que son journal dit après ses poids lus.
pub const CHARGE: &str = "srv  server_run_i: model loaded";

pub fn est_le_faux() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|chemin| chemin.file_stem().map(|nom| nom.to_string_lossy().into_owned()))
        .is_some_and(|nom| ["llama-server", "llama-tokenize", "llama-fit-params"].contains(&nom.as_str()))
}

fn nom_du_programme() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|chemin| chemin.file_stem().map(|nom| nom.to_string_lossy().into_owned()))
        .unwrap_or_default()
}

fn reglage() -> (PathBuf, Value) {
    let ici = std::env::current_exe().unwrap();
    let dossier = ici.parent().unwrap().to_path_buf();
    let lu = std::fs::read_to_string(dossier.join("llama-server.json")).unwrap_or_else(|_| "{}".into());
    (dossier, serde_json::from_str(&lu).unwrap_or(json!({})))
}

/// Ce que llama.cpp dit d'un modèle dont les têtes ne se rangent pas par blocs de 32 valeurs.
const REFUS_HUIT: &str =
    "0.02.345.678 E llama_init_from_model: K cache type q8_0 with block size 32 does not divide n_embd_head_k=40";

pub fn principal() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (dossier, mut reglage) = reglage();
    let plusieurs = std::env::var("CUDA_VISIBLE_DEVICES").is_ok_and(|cartes| cartes.contains(','));
    if let Some(changes) = reglage["plusieurs"].as_object().cloned().filter(|_| plusieurs) {
        for (nom, valeur) in changes {
            reglage[nom] = valeur;
        }
    }
    let valeur = |nom: &str| {
        args.iter()
            .position(|arg| arg == nom)
            .and_then(|rang| args.get(rang + 1))
            .cloned()
    };
    let variables: serde_json::Map<String, Value> = [
        "LLAMA_ARG_FIT",
        "LLAMA_ARG_FIT_TARGET",
        "LLAMA_ARG_CACHE_RAM",
        "LLAMA_ARG_DEVICE",
        "GGML_BACKEND_PATH",
        "CUDA_VISIBLE_DEVICES",
    ]
    .iter()
    .map(|nom| ((*nom).to_string(), std::env::var(nom).map_or(Value::Null, Value::from)))
    .collect();
    if nom_du_programme() == "llama-fit-params" && args.iter().any(|arg| arg == "--fit-print") {
        let genre = valeur("--cache-type-k").unwrap_or_else(|| "f16".into());
        noter(
            &dossier.join("mesures.jsonl"),
            &json!({ "args": args, "env": variables }),
        );
        if reglage["refuseHuit"] == true && genre == "q8_0" {
            eprintln!("{REFUS_HUIT}");
            std::process::exit(1);
        }
        let a_une = reglage["mesure"][&genre].as_array();
        let places: Option<f64> = valeur("--parallel").and_then(|places| places.parse().ok());
        let a_quatre = reglage["mesurePlaces"][&genre].as_array();
        let Some(lignes) = places.map_or(a_une, |_| a_quatre) else {
            std::process::exit(1);
        };
        let nombres = |ligne: &Value| -> Vec<f64> {
            let mots = ligne.as_str().unwrap_or_default().split(' ').skip(1);
            mots.map(|mot| mot.parse().unwrap()).collect()
        };
        for (rang, ligne) in lignes.iter().enumerate() {
            let ligne_dite = ligne.as_str().unwrap_or_default();
            let Some((places, une)) = places.zip(a_une.and_then(|lignes| lignes.get(rang))) else {
                println!("{ligne_dite}");
                continue;
            };
            let (une, quatre) = (nombres(une), nombres(ligne));
            let contexte = une[1] + (quatre[1] - une[1]) * (places - 1.0) / 3.0;
            let carte = ligne_dite.split(' ').next().unwrap_or_default();
            println!("{carte} {} {contexte:.0} {}", quatre[0], quatre[2]);
        }
        std::process::exit(0);
    }
    if nom_du_programme() == "llama-fit-params" {
        let journal = dossier.join("ajustements.jsonl");
        noter(&journal, &json!({ "args": args, "env": variables }));
        if std::fs::read_to_string(&journal).unwrap().lines().count() > 1 {
            std::thread::sleep(Duration::from_millis(reglage["ajustementDelai"].as_u64().unwrap_or(0)));
        }
        eprintln!("0.00.100.000 I llama_fit_params: printing fitted CLI arguments to stdout...");
        let couches = reglage["ajustees"].as_i64().unwrap_or(-1);
        println!("-c {} -ngl {couches}", valeur("-c").unwrap_or_default());
        std::process::exit(0);
    }
    if args.first().map(String::as_str) == Some("--help") {
        if reglage["aide"] == false {
            std::process::exit(1);
        }
        let aide = "----- common params -----\n\n\
                    -fit,  --fit [on|off]                   whether to adjust unset arguments to fit\n\
                    -fitt, --fit-target MiB0,MiB1,MiB2,...\n\
                    \x20                                       target margin per device for --fit";
        println!("{}", reglage["aide"].as_str().unwrap_or(aide));
        std::process::exit(0);
    }
    if nom_du_programme() == "llama-tokenize" {
        if reglage["lit"] == false {
            eprintln!("llama_model_load: error loading model: unknown model architecture: 'faux_moe'");
            std::process::exit(1);
        }
        println!("[1, 2]");
        std::process::exit(0);
    }
    if args.first().map(String::as_str) == Some("--list-devices") {
        let defaut = json!(["CUDA0: Fausse carte (12288 MiB, 11000 MiB free)"]);
        let appareils = reglage
            .get("appareils")
            .unwrap_or(&defaut)
            .as_array()
            .cloned()
            .unwrap_or_default();
        println!("Available devices:");
        if appareils.is_empty() {
            println!("  (none)");
        }
        for appareil in appareils {
            println!("  {}", appareil.as_str().unwrap_or_default());
        }
        std::process::exit(0);
    }
    if args.first().map(String::as_str) == Some("--version") {
        if let Some(delai) = reglage["versionDelai"].as_u64() {
            noter(&dossier.join("versions.jsonl"), &json!({ "args": args }));
            std::thread::sleep(Duration::from_millis(delai));
        }
        // Comme llama-server le dit, sur sa sortie d'erreur.
        eprintln!("{}", reglage["version"].as_str().unwrap_or("version: 1 (faux)"));
        eprintln!("built with rust");
        std::process::exit(0);
    }
    if !args.iter().any(|arg| arg == "--offline") || valeur("--host").as_deref() != Some("127.0.0.1") {
        std::process::exit(2);
    }
    let journal = reglage["journal"].as_str().map(PathBuf::from);
    let mut rang = 0;
    if let Some(journal) = &journal {
        se_dire_vivant(journal);
        noter(
            journal,
            &json!({ "args": args, "env": variables, "pid": std::process::id() }),
        );
        rang = std::fs::read_to_string(journal).unwrap().lines().count() as u64;
    }
    let port: u16 = valeur("--port").and_then(|port| port.parse().ok()).unwrap_or(0);
    if reglage["portPris"].as_u64().unwrap_or(0) >= rang {
        eprintln!("main: couldn't bind HTTP server socket, hostname: 127.0.0.1, port: {port}");
        std::process::exit(1);
    }
    if reglage["memoire"].as_u64().unwrap_or(0) >= rang {
        eprintln!(
            "ggml_backend_cuda_buffer_type_alloc_buffer: allocating 9000.00 MiB on device 0: cudaMalloc failed: out of memory"
        );
        eprintln!("llama_model_load: error loading model: unable to allocate CUDA0 buffer");
        std::process::exit(1);
    }
    if reglage["erreurCarte"].as_u64().unwrap_or(0) >= rang {
        eprintln!("0.12.345.678 E CUDA error: unknown error");
        eprintln!("0.12.345.690 E   in function ggml_backend_cuda_buffer_set_tensor at ggml-cuda.cu:731");
        eprintln!("D:\\a\\llama.cpp\\ggml\\src\\ggml-cuda\\ggml-cuda.cu:115: CUDA error");
        // 0xC0000409, ce que Windows dit d'un programme qui s'arrête lui-même.
        std::process::exit(-1_073_740_791);
    }
    // Sans `--n-gpu-layers` et l'ajustement demandé : lui-même décide.
    let couches: i64 = match valeur("--n-gpu-layers") {
        Some(couches) => couches.parse().unwrap_or(0),
        None if std::env::var("LLAMA_ARG_FIT").as_deref() == Ok("on") => {
            reglage["ajustees"].as_i64().filter(|n| *n >= 0).unwrap_or(999)
        }
        None => 0,
    };
    if reglage["refuseCarte"] == true && couches > 0 {
        eprintln!("0.01.002.003 E llama_model_load: error loading model: cudaMalloc failed: out of memory");
        std::process::exit(1);
    }
    if reglage["refuseHuit"] == true && valeur("--cache-type-k").is_some() {
        eprintln!("{REFUS_HUIT}");
        eprintln!("0.02.345.700 E srv    load_model: failed to create_context with model 'modele.gguf'");
        std::process::exit(1);
    }
    if reglage["refuseTelQuel"] == true && !args.iter().any(|arg| arg == "--override-kv") {
        eprintln!("llama_model_load: error loading model: missing tensor 'blk.3.nextn.eh_proj.weight'");
        std::process::exit(1);
    }
    let charge = valeur("--load-mode").unwrap_or_default();
    if let Some(dit) = reglage["refuseDirecte"].as_str().filter(|_| charge == "dio") {
        eprintln!("llama_model_load: error loading model: {dit}");
        std::process::exit(1);
    }
    let poids = reglage["poids"][&charge].as_f64();
    let devine = args.iter().any(|arg| arg == "--spec-type");
    if reglage["refuseMtp"] == true && devine {
        eprintln!("srv load_model: error loading model: failed to create MTP context");
        std::process::exit(1);
    }
    if reglage["refuseMtp"] == "memoire" && devine {
        eprintln!("srv load_model: failed to load draft model: cudaMalloc failed: out of memory");
        std::process::exit(1);
    }
    let places: usize = valeur("--parallel").and_then(|places| places.parse().ok()).unwrap_or(1);
    if !reglage["refusePlaces"].is_null() && places > 1 {
        let dit = if reglage["refusePlaces"] == "memoire" {
            "cudaMalloc failed: out of memory"
        } else {
            "failed to create context"
        };
        eprintln!("srv load_model: error loading model: {dit}");
        std::process::exit(1);
    }
    let dites = if devine && !reglage["lignesMtp"].is_null() {
        "lignesMtp"
    } else {
        "lignes"
    };
    for ligne in reglage[dites].as_array().into_iter().flatten() {
        eprintln!("{}", ligne.as_str().unwrap_or_default());
    }
    if let Some(sortie) = reglage.get("sortie").filter(|sortie| sortie.is_object()) {
        eprintln!("{}", sortie["dit"].as_str().unwrap_or(""));
        std::process::exit(i32::try_from(sortie["code"].as_i64().unwrap_or(1)).unwrap());
    }
    println!("Faux llama-server prêt à charger {}", valeur("-m").unwrap_or_default());
    if let Some(toutes) = reglage["couches"].as_i64() {
        eprintln!(
            "load_tensors: offloaded {}/{toutes} layers to GPU",
            couches.clamp(0, toutes)
        );
    }
    let cle = valeur("--api-key").unwrap_or_default();
    let chargement = reglage["chargement"].as_u64().unwrap_or(0);
    let dictee = Dictee {
        cle: cle.clone(),
        texte: reglage["texte"]
            .as_str()
            .unwrap_or("Un chat roux  sur un toit. ")
            .to_string(),
        delai: reglage["delai"].as_u64().unwrap_or(0),
        apercu: textes(&reglage["apercu"]),
        apercu_delai: reglage["apercuDelai"].as_u64().unwrap_or(0),
        passages: AtomicUsize::new(0),
    };
    let places = Arc::new(Places {
        prises: Mutex::new(vec![false; places]),
        taches: AtomicUsize::new(0),
    });
    let conversation = Arc::new(Conversation {
        cle: cle.clone(),
        places: places.clone(),
        jetons: reglage["jetons"].as_u64().unwrap_or(0),
        refuse: reglage["refuseReprise"] == true,
        gardees: valeur("--slot-save-path").map(PathBuf::from),
        journal: dossier.join("slots.jsonl"),
    });
    let gabarit = Arc::new(Gabarit {
        cle: cle.clone(),
        reglage: reglage["gabarit"].clone(),
        decoupe: reglage["decoupe"] == true,
        dossier: dossier.clone(),
        places,
    });
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async move {
        // Son port tout de suite, sans encore y écouter : pendant qu'il charge, un essai voisin ne le prend pas.
        let prise = tokio::net::TcpSocket::new_v4().unwrap();
        if prise.bind(([127, 0, 0, 1], port).into()).is_err() {
            noter(&dossier.join(PORTS_PRIS), &json!(std::process::id()));
            eprintln!("main: couldn't bind HTTP server socket, hostname: 127.0.0.1, port: {port}");
            std::process::exit(1);
        }
        tokio::time::sleep(Duration::from_millis(chargement)).await;
        if let Some(secondes) = poids {
            let millisecondes = (secondes * 1000.0) as u64;
            let (minutes, reste) = (millisecondes / 60_000, millisecondes % 60_000);
            let heure = format!("{minutes}.{:02}.{:03}.000", reste / 1000, reste % 1000);
            eprintln!("{heure} I cmn          init: llama threadpool init, n_threads = 14\n{heure} I {CHARGE}");
        }
        let routes = Router::new()
            .route(
                "/health",
                get(|| async { ([(header::CONTENT_TYPE, "application/json")], "{\"status\":\"ok\"}") }),
            )
            .route("/v1/chat/completions/input_tokens", post(jetons))
            .with_state(cle);
        let reponses = Router::new()
            .route("/v1/chat/completions", post(completion))
            .route("/apply-template", post(appliquer))
            .route("/tokenize", post(decouper))
            .with_state(gabarit);
        let sons = Router::new()
            .route("/v1/audio/transcriptions", post(transcription))
            .route("/v1/audio/speech", post(parole))
            .route("/props", get(|| async { "{\"media_marker\":\"<__media_essai__>\"}" }))
            .route("/completion", post(relecture))
            .with_state(Arc::new(dictee));
        let slots = Router::new()
            .route("/slots", get(slots))
            .route("/slots/{place}", post(slot))
            .with_state(conversation);
        let routes = routes.merge(reponses).merge(sons).merge(slots);
        axum::serve(prise.listen(1024).unwrap(), routes).await.unwrap();
    });
}

/// Le verrou que le faux tient à côté de son journal : le système le rend à sa mort.
fn temoin(journal: &std::path::Path, pid: u32) -> PathBuf {
    journal.with_file_name(format!("vivant-{pid}"))
}

fn se_dire_vivant(journal: &std::path::Path) {
    let fichier = std::fs::File::create(temoin(journal, std::process::id())).unwrap();
    fichier.lock().unwrap();
    std::mem::forget(fichier);
}

/// Le faux noté `pid` au journal de `dossier` tourne-t-il encore ? Son numéro ne le dit pas : Windows le redonne vite
/// à un autre programme, surtout quand les essais en lancent ensemble.
pub fn tourne(dossier: &std::path::Path, pid: u32) -> bool {
    let fichier = std::fs::File::open(temoin(&dossier.join("lancements.jsonl"), pid)).unwrap();
    fichier.try_lock().is_err()
}

/// Une ligne de plus dans un journal du faux.
fn noter(journal: &std::path::Path, ligne: &Value) {
    let mut fichier = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(journal)
        .unwrap();
    // D'un coup : l'essai lit ce journal pendant que le faux y écrit.
    fichier.write_all(format!("{ligne}\n").as_bytes()).unwrap();
}

fn autorise(cle: &str, entetes: &HeaderMap) -> bool {
    entetes
        .get(header::AUTHORIZATION)
        .and_then(|valeur| valeur.to_str().ok())
        == Some(&format!("Bearer {cle}"))
}

async fn jetons(State(cle): State<String>, entetes: HeaderMap) -> Response {
    if !autorise(&cle, &entetes) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    ([(header::CONTENT_TYPE, "application/json")], "{\"input_tokens\":321}").into_response()
}

fn evenement(valeur: Value) -> Bytes {
    Bytes::from(format!("data: {valeur}\n\n"))
}

struct Gabarit {
    cle: String,
    reglage: Value,
    decoupe: bool,
    dossier: PathBuf,
    places: Arc<Places>,
}

/// Les réponses qu'il écrit ensemble : quelles places sont prises.
struct Places {
    prises: Mutex<Vec<bool>>,
    taches: AtomicUsize,
}

/// Une réponse à sa place, rendue quand elle finit.
struct Ecriture {
    places: Arc<Places>,
    place: usize,
    tache: usize,
}

impl Places {
    fn prendre(self: &Arc<Self>, voulue: Option<u64>) -> Ecriture {
        let mut prises = self.prises.lock().unwrap();
        let libre = prises.iter().position(|prise| !prise).unwrap_or(0);
        let place = voulue.map_or(libre, |place| usize::try_from(place).unwrap());
        prises[place] = true;
        drop(prises);
        let ecriture = Ecriture {
            places: self.clone(),
            place,
            tache: self.taches.fetch_add(1, Ordering::SeqCst),
        };
        ecriture.dire("launch_slot_", "processing task, is_child = 0");
        ecriture
    }
}

impl Ecriture {
    /// À une seule place, rien : les essais disent eux-mêmes ce que son journal écrit (`lignes`).
    fn dire(&self, quoi: &str, dit: &str) {
        if self.places.prises.lock().unwrap().len() > 1 {
            eprintln!("slot {quoi:>12}: id {:>2} | task {} | {dit}", self.place, self.tache);
        }
    }

    fn dire_ses_vitesses(&self) {
        self.dire(
            "print_timing",
            "prompt eval time =     500.00 ms /  1000 tokens (    0.50 ms per token,  2000.00 tokens per second)",
        );
        self.dire(
            "print_timing",
            "       eval time =    4000.00 ms /   400 tokens (   10.00 ms per token,   100.00 tokens per second)",
        );
    }
}

impl Drop for Ecriture {
    fn drop(&mut self) {
        self.dire("release", "stop processing: n_tokens = 1400, truncated = 0");
        self.places.prises.lock().unwrap()[self.place] = false;
    }
}

impl Gabarit {
    /// Ce qu'il écrit au début d'une demande ; rien : il en refuse le mot.
    fn debut(&self, demande: &Value) -> Option<String> {
        let options = &demande["chat_template_kwargs"];
        if self.reglage["pense"] == true {
            return Some(format!("Réflexion : {}.", options["enable_thinking"]));
        }
        let mot = options.get("reasoning_effort").unwrap_or(&self.reglage["defaut"]);
        let connus = self.reglage["mots"].as_array()?;
        connus.contains(mot).then(|| format!("Force : {mot}."))
    }
}

async fn appliquer(State(gabarit): State<Arc<Gabarit>>, entetes: HeaderMap, corps: Bytes) -> Response {
    if !autorise(&gabarit.cle, &entetes) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if gabarit.reglage.is_null() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let demande: Value = serde_json::from_slice(&corps).unwrap();
    noter(&gabarit.dossier.join("gabarits.jsonl"), &demande);
    match gabarit.debut(&demande) {
        Some(debut) => {
            let outils = demande.get("tools").map(Value::to_string).unwrap_or_default();
            let texte = json!({ "prompt": format!("{debut} {outils}{}", demande["messages"]) });
            ([(header::CONTENT_TYPE, "application/json")], texte.to_string()).into_response()
        }
        None => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn decouper(State(gabarit): State<Arc<Gabarit>>, corps: Bytes) -> Response {
    if !gabarit.decoupe {
        return StatusCode::NOT_FOUND.into_response();
    }
    let demande: Value = serde_json::from_slice(&corps).unwrap();
    let texte = demande["content"].as_str().unwrap();
    let jetons: Vec<u32> = texte.chars().map(u32::from).collect();
    axum::Json(json!({ "tokens": jetons })).into_response()
}

async fn completion(State(gabarit): State<Arc<Gabarit>>, entetes: HeaderMap, corps: Bytes) -> Response {
    if !autorise(&gabarit.cle, &entetes) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let demande: Value = serde_json::from_slice(&corps).unwrap_or(json!({}));
    if !gabarit.reglage.is_null() {
        noter(&gabarit.dossier.join("demandes.jsonl"), &demande);
        if gabarit.debut(&demande).is_none() {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    }
    println!("Température : {}", demande["temperature"]);
    let contenu = demande["messages"]
        .as_array()
        .and_then(|messages| messages.last())
        .and_then(|message| message["content"].as_str())
        .unwrap_or_default()
        .to_string();
    let (envoi, reception) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(8);
    let ecriture = gabarit.places.prendre(demande["id_slot"].as_u64());
    let entiere = demande["response_format"].is_object();
    let plusieurs = gabarit.places.prises.lock().unwrap().len() > 1;
    tokio::spawn(async move {
        if !entiere {
            let _ = envoi
                .send(Ok(evenement(
                    json!({ "choices": [{ "index": 0, "delta": { "content": "Je commence. " } }] }),
                )))
                .await;
        }
        match contenu.as_str() {
            mot if mot == "plante"
                || (mot == "tombe" && plusieurs)
                || (["devine", "deborde"].contains(&mot) && std::env::args().any(|arg| arg == "--spec-type")) =>
            {
                tokio::time::sleep(Duration::from_millis(200)).await;
                if mot == "deborde" {
                    eprintln!("ggml_backend_cuda_buffer_type_alloc_buffer: cudaMalloc failed: out of memory");
                }
                std::process::exit(3);
            }
            "lent" => loop {
                if envoi.send(Ok(Bytes::from_static(b": attente\n\n"))).await.is_err() {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            },
            mots if entiere => {
                tokio::time::sleep(Duration::from_millis(400)).await;
                let dit = json!({ "answer": mots }).to_string();
                let corps = json!({ "choices": [{ "index": 0, "message": { "role": "assistant", "content": dit } }] });
                let _ = envoi.send(Ok(Bytes::from(corps.to_string()))).await;
            }
            _ => {
                let _ = envoi
                    .send(Ok(evenement(
                        json!({ "choices": [{ "index": 0, "delta": { "content": "Bonjour." } }] }),
                    )))
                    .await;
                ecriture.dire_ses_vitesses();
                drop(ecriture);
                let _ = envoi.send(Ok(Bytes::from_static(b"data: [DONE]\n\n"))).await;
            }
        }
    });
    let flux = futures_util::stream::unfold(reception, |mut reception| async move {
        reception.recv().await.map(|morceau| (morceau, reception))
    });
    ([(header::CONTENT_TYPE, "text/event-stream")], Body::from_stream(flux)).into_response()
}

struct Conversation {
    cle: String,
    places: Arc<Places>,
    jetons: u64,
    refuse: bool,
    gardees: Option<PathBuf>,
    journal: PathBuf,
}

async fn slots(State(conversation): State<Arc<Conversation>>, entetes: HeaderMap) -> Response {
    if !autorise(&conversation.cle, &entetes) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let prises = conversation.places.prises.lock().unwrap().clone();
    let slots: Vec<Value> = prises
        .iter()
        .enumerate()
        .map(|(id, prise)| json!({ "id": id, "is_processing": prise, "n_prompt_tokens": conversation.jetons }))
        .collect();
    ([(header::CONTENT_TYPE, "application/json")], json!(slots).to_string()).into_response()
}

/// `POST /slots/{place}?action=save|restore`, `{ "filename": … }`.
async fn slot(
    State(conversation): State<Arc<Conversation>>,
    axum::extract::Path(place): axum::extract::Path<u16>,
    uri: axum::http::Uri,
    entetes: HeaderMap,
    corps: Bytes,
) -> Response {
    let demande: Value = serde_json::from_slice(&corps).unwrap_or(json!({}));
    let (Some(dossier), Some(nom)) = (&conversation.gardees, demande["filename"].as_str()) else {
        return StatusCode::NOT_IMPLEMENTED.into_response();
    };
    if !autorise(&conversation.cle, &entetes) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let fichier = dossier.join(nom);
    let action = uri.query().unwrap_or_default().replace("action=", "");
    let fait = match action.as_str() {
        "save" => std::fs::write(&fichier, conversation.jetons.to_string()).is_ok(),
        _ => !conversation.refuse && fichier.is_file(),
    };
    noter(
        &conversation.journal,
        &json!({ "action": action, "fait": fait, "place": place }),
    );
    if fait {
        ([(header::CONTENT_TYPE, "application/json")], "{}").into_response()
    } else {
        StatusCode::BAD_REQUEST.into_response()
    }
}

struct Dictee {
    cle: String,
    texte: String,
    delai: u64,
    apercu: Vec<String>,
    apercu_delai: u64,
    passages: AtomicUsize,
}

fn textes(liste: &Value) -> Vec<String> {
    let textes = liste.as_array().into_iter().flatten().filter_map(Value::as_str);
    textes.map(String::from).collect()
}

/// Les champs d'un formulaire `multipart/form-data` : le texte de chacun, et la taille et le type du fichier.
fn champs(type_du_corps: &str, corps: &[u8]) -> serde_json::Map<String, Value> {
    let mut lus = serde_json::Map::new();
    let Some(frontiere) = type_du_corps.split("boundary=").nth(1) else {
        return lus;
    };
    let separateur = format!("--{frontiere}").into_bytes();
    // Les parties, coupées sur les octets (le son n'est pas du texte).
    let mut parties: Vec<&[u8]> = Vec::new();
    let mut reste = corps;
    while let Some(position) = reste
        .windows(separateur.len())
        .position(|fenetre| fenetre == separateur)
    {
        parties.push(&reste[..position]);
        reste = &reste[position + separateur.len()..];
    }
    for partie in parties.into_iter().skip(1) {
        let Some(fin) = partie.windows(4).position(|fenetre| fenetre == b"\r\n\r\n") else {
            continue;
        };
        let tete = String::from_utf8_lossy(&partie[..fin]).into_owned();
        let octets = &partie[fin + 4..];
        let octets = octets.strip_suffix(b"\r\n").unwrap_or(octets);
        let contenu = String::from_utf8_lossy(octets).into_owned();
        let Some(nom) = tete.split("name=\"").nth(1).and_then(|reste| reste.split('"').next()) else {
            continue;
        };
        if tete.contains("filename=") {
            let genre = tete.split("Content-Type: ").nth(1).unwrap_or("").trim().to_string();
            lus.insert("bytes".into(), json!(octets.len()));
            lus.insert("type".into(), json!(genre));
        } else {
            lus.insert(nom.to_string(), json!(contenu));
        }
    }
    lus
}

/// Un passage de l'aperçu : la suite de ce que la demande lui redonne déjà.
async fn relecture(State(dictee): State<Arc<Dictee>>, entetes: HeaderMap, corps: Bytes) -> Response {
    if !autorise(&dictee.cle, &entetes) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let demande: Value = serde_json::from_slice(&corps).unwrap_or(json!({}));
    // Des jetons, et rien à écrire : il les a lus.
    if demande["n_predict"] == 0 {
        return axum::Json(json!({})).into_response();
    }
    let rang = dictee.passages.fetch_add(1, Ordering::SeqCst);
    let Some(texte) = dictee.apercu.get(rang).or(dictee.apercu.last()) else {
        return StatusCode::NOT_IMPLEMENTED.into_response();
    };
    let question = demande["prompt"]["prompt_string"].as_str().unwrap_or_default();
    assert!(
        question.contains("<|im_start|>user\n<__media_essai__><|im_end|>"),
        "{question}"
    );
    let redonne = question.split("<asr_text>").nth(1).unwrap_or_default();
    let octets = demande["prompt"]["multimodal_data"][0]
        .as_str()
        .unwrap_or_default()
        .len()
        / 4
        * 3;
    println!("Relu : {}", json!({ "surs": redonne, "secondes": octets / 3200 }));
    tokio::time::sleep(Duration::from_millis(dictee.apercu_delai)).await;
    let suite = texte.strip_prefix(redonne).unwrap_or(texte);
    (
        [(header::CONTENT_TYPE, "text/event-stream")],
        format!("data: {}\n\n", json!({ "content": suite, "stop": false })),
    )
        .into_response()
}

async fn transcription(State(dictee): State<Arc<Dictee>>, entetes: HeaderMap, corps: Bytes) -> Response {
    if !autorise(&dictee.cle, &entetes) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let genre = entetes
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    println!("Reçu : {}", Value::Object(champs(genre, &corps)));
    tokio::time::sleep(Duration::from_millis(dictee.delai)).await;
    let texte = format!(" language French<asr_text>{}", dictee.texte);
    (
        [(header::CONTENT_TYPE, "application/json")],
        json!({ "type": "transcript.text.done", "text": texte }).to_string(),
    )
        .into_response()
}

/// Un WAV de 44,1 kHz, mono, 16 bits : un dixième de seconde par caractère dit.
async fn parole(State(dictee): State<Arc<Dictee>>, entetes: HeaderMap, corps: Bytes) -> Response {
    if !autorise(&dictee.cle, &entetes) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let mut demande: Value = serde_json::from_slice(&corps).unwrap_or(json!({}));
    let caracteres = demande["input"].as_str().map_or(0, |texte| texte.chars().count());
    if let Some(reference) = demande.get_mut("speaker_ref_b64") {
        *reference = json!(reference.as_str().map_or(0, str::len));
    }
    println!("Reçu : {demande}");
    let echantillons = (caracteres as u32) * 4410;
    let donnees = echantillons * 2;
    let mut wav = Vec::new();
    wav.extend_from_slice(b"RIFF");
    wav.extend((36 + donnees).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(44100u32.to_le_bytes());
    wav.extend((44100u32 * 2).to_le_bytes());
    wav.extend(2u16.to_le_bytes());
    wav.extend(16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend(donnees.to_le_bytes());
    wav.resize(44 + donnees as usize, 0);
    ([(header::CONTENT_TYPE, "audio/wav")], wav).into_response()
}
