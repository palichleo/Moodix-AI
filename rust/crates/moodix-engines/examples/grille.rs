//! Les arguments que le moteur de Moodix donne à llama-server, sur une grille de modèles, de réglages et de
//! machines, pour les comparer à ceux de l'ancien serveur (`rust/outils/comparer-arguments.mjs`).
//!
//! `grille <grille.json> <dossier de travail>` : une ligne JSON par cas, `{ cas, lancements: [{ args, env }] }`.
//! Copié sous le nom `llama-server`, ce programme joue le moteur : il répond à `--version`, écrit ce qu'il a reçu
//! dans `lancements.jsonl` à côté de lui, dit que la mémoire manque et s'arrête (les relances se voient aussi).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use moodix_engines::etat::EtatModele;
use moodix_engines::llama::carte::EtatCarte;
use moodix_engines::llama::{Lancement, Moteur, Options};
use moodix_machine::affectation::Peripheriques;
use moodix_models::placement::Memoire;
use serde_json::{Value, json};

const VARIABLES: [&str; 6] = [
    "LLAMA_ARG_FIT",
    "LLAMA_ARG_CACHE_RAM",
    "GGML_BACKEND_PATH",
    "CUDA_VISIBLE_DEVICES",
    "CUDA_DEVICE_ORDER",
    "PATH",
];

fn moteur_joue() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--version") {
        eprintln!("version: 13010 (grille)");
        return ExitCode::SUCCESS;
    }
    let env: serde_json::Map<String, Value> = VARIABLES
        .iter()
        .map(|nom| ((*nom).to_string(), std::env::var(nom).map_or(Value::Null, Value::from)))
        .collect();
    let ici = std::env::current_exe()
        .ok()
        .and_then(|chemin| chemin.parent().map(Path::to_path_buf));
    if let Some(ici) = ici
        && let Ok(mut journal) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(ici.join("lancements.jsonl"))
    {
        let _ = writeln!(journal, "{}", json!({ "args": args, "env": env }));
    }
    eprintln!(
        "ggml_backend_cuda_buffer_type_alloc_buffer: allocating 9000.00 MiB on device 0: cudaMalloc failed: out of memory"
    );
    ExitCode::from(1)
}

fn peripheriques(valeur: &Value) -> Option<Peripheriques> {
    if valeur.is_null() {
        return None;
    }
    Some(Peripheriques {
        cpu: valeur["cpu"].as_bool().unwrap_or(false),
        cards: valeur["cards"]
            .as_array()
            .map(|cartes| cartes.iter().filter_map(|c| c.as_str().map(String::from)).collect())
            .unwrap_or_default(),
        env: valeur["env"]
            .as_object()
            .map(|env| {
                env.iter()
                    .map(|(n, v)| (n.clone(), v.as_str().unwrap_or("").to_string()))
                    .collect()
            })
            .unwrap_or_default(),
        card: valeur["card"].as_str().map(String::from),
        several: valeur["several"].as_bool().unwrap_or(false),
    })
}

async fn un_cas(cas: Value, ici: PathBuf, travail: PathBuf, rang: usize) -> Value {
    let dossier = travail.join(format!("cas-{rang:05}"));
    let _ = std::fs::create_dir_all(&dossier);
    let moteur_chemin = dossier.join(if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    });
    if std::fs::hard_link(&ici, &moteur_chemin).is_err() {
        let _ = std::fs::copy(&ici, &moteur_chemin);
    }
    let carte = cas["card"].as_object().map(|carte| EtatCarte {
        totale: carte["total"].as_f64().unwrap_or(0.0),
        libre: carte["free"].as_f64().unwrap_or(0.0),
        prise: carte["used"].as_f64().unwrap_or(0.0),
    });
    let ram = Memoire {
        totale: cas["ram"]["total"].as_f64().unwrap_or(0.0),
        libre: cas["ram"]["free"].as_f64().unwrap_or(0.0),
    };
    let donnees = peripheriques(&cas["devices"]);
    let moteur = Moteur::new(Options {
        cache: travail.join("cache"),
        cartes: Some(Arc::new(move || {
            let donnees = donnees.clone();
            Box::pin(async move { donnees })
        })),
        lire_carte: Arc::new(move |_| Box::pin(async move { carte })),
        lire_memoire: Arc::new(move || ram),
        avertir: None,
    });
    let lancement = Lancement {
        moteur: moteur_chemin.to_string_lossy().into_owned(),
        modele: cas["modelPath"].as_str().unwrap_or("").to_string(),
        projecteur: cas["projectorPath"].as_str().unwrap_or("").to_string(),
        contexte: cas["contextSize"]
            .as_u64()
            .and_then(|c| u32::try_from(c).ok())
            .unwrap_or(8192),
        couches_gpu: cas["gpuLayers"].as_i64().unwrap_or(0),
        threads: None,
        threads_batch: None,
        cache_des_prompts: true,
    };
    let refus = moteur.demarrer(lancement).await.err().map(|p| p.texte());
    for _ in 0..600 {
        if moteur.etat_seul() != EtatModele::Loading {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let erreur = moteur.erreur();
    let journal = moteur.journal();
    moteur.arreter().await;
    let lancements: Vec<Value> = std::fs::read_to_string(dossier.join("lancements.jsonl"))
        .unwrap_or_default()
        .lines()
        .filter_map(|ligne| serde_json::from_str(ligne).ok())
        .collect();
    let _ = std::fs::remove_dir_all(&dossier);
    json!({ "cas": cas["id"], "refus": refus, "lancements": lancements, "journal": journal, "erreur": erreur })
}

fn main() -> ExitCode {
    let ici = match std::env::current_exe() {
        Ok(ici) => ici,
        Err(_) => return ExitCode::FAILURE,
    };
    if ici.file_stem().is_some_and(|nom| nom == "llama-server") {
        return moteur_joue();
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (Some(grille), Some(travail)) = (args.first(), args.get(1)) else {
        eprintln!("grille <grille.json> <dossier de travail>");
        return ExitCode::FAILURE;
    };
    let Ok(texte) = std::fs::read_to_string(grille) else {
        return ExitCode::FAILURE;
    };
    let cas: Vec<Value> = serde_json::from_str(&texte).unwrap_or_default();
    let travail = PathBuf::from(travail);
    let Ok(runtime) = tokio::runtime::Builder::new_multi_thread().enable_all().build() else {
        return ExitCode::FAILURE;
    };
    runtime.block_on(async {
        let mut taches = Vec::new();
        let mut sortie = std::io::stdout().lock();
        for (rang, un) in cas.into_iter().enumerate() {
            taches.push(tokio::spawn(un_cas(un, ici.clone(), travail.clone(), rang)));
            if taches.len() == 8 {
                for tache in taches.drain(..) {
                    if let Ok(resultat) = tache.await {
                        let _ = writeln!(sortie, "{resultat}");
                    }
                }
            }
        }
        for tache in taches {
            if let Ok(resultat) = tache.await {
                let _ = writeln!(sortie, "{resultat}");
            }
        }
    });
    ExitCode::SUCCESS
}
