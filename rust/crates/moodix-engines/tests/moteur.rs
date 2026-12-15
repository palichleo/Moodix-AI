//! Le moteur llama.cpp de Moodix, essayé avec un faux llama-server : ce programme d'essais se copie sous le nom
//! `llama-server` et joue alors le faux moteur, réglé par `llama-server.json` posé à côté de lui (voir `faux`).
//! Chaque essai a son dossier, sous le dossier temporaire de Cargo (sur le disque de la compilation).

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "un programme d'essais (sans le harnais de Rust, cfg(test) n'y est pas posé)"
)]

mod faux;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::FutureExt;
use futures_util::future::BoxFuture;
use moodix_engines::etat::EtatModele;
use moodix_engines::llama::carte::EtatCarte;
use moodix_engines::llama::{Lancement, Moteur, Options};
use moodix_models::placement::{GIO, Memoire};
use serde_json::{Value, json};

/// Un essai : une fonction qui rend son futur.
type Essai = fn() -> BoxFuture<'static, ()>;

fn main() {
    if faux::est_le_faux() {
        faux::principal();
        return;
    }
    let filtres: Vec<String> = std::env::args().skip(1).filter(|arg| !arg.starts_with('-')).collect();
    let essais: Vec<(&str, Essai)> = vec![
        ("lancement_arguments_et_arret", || {
            lancement_arguments_et_arret().boxed()
        }),
        ("deux_demarrages_a_la_fois", || deux_demarrages_a_la_fois().boxed()),
        ("arret_pendant_le_chargement", || arret_pendant_le_chargement().boxed()),
        ("arret_pendant_la_version", || arret_pendant_la_version().boxed()),
        ("pas_llama_server", || pas_llama_server().boxed()),
        ("plantage_en_pleine_reponse", || plantage_en_pleine_reponse().boxed()),
        ("arret_sans_attendre_la_reponse", || {
            arret_sans_attendre_la_reponse().boxed()
        }),
        ("port_deja_pris", || port_deja_pris().boxed()),
        ("modele_illisible", || modele_illisible().boxed()),
        ("memoire_insuffisante_puis_assez", || {
            memoire_insuffisante_puis_assez().boxed()
        }),
        ("memoire_insuffisante_toujours", || {
            memoire_insuffisante_toujours().boxed()
        }),
        ("dictee_ses_fils_et_son_cache", || {
            dictee_ses_fils_et_son_cache().boxed()
        }),
        ("compte_du_contexte", || compte_du_contexte().boxed()),
    ];
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut echecs = Vec::new();
    let mut joues = 0;
    for (nom, essai) in essais {
        if !filtres.is_empty() && !filtres.iter().any(|filtre| nom.contains(filtre.as_str())) {
            continue;
        }
        joues += 1;
        let resultat = std::panic::catch_unwind(|| runtime.block_on(essai()));
        println!("essai {nom} ... {}", if resultat.is_ok() { "ok" } else { "ÉCHEC" });
        if resultat.is_err() {
            echecs.push(nom);
        }
    }
    println!("{} essais, {} échecs", joues, echecs.len());
    if !echecs.is_empty() {
        eprintln!("échoués : {echecs:?}");
        std::process::exit(1);
    }
}

/// Un dossier d'essai, avec le faux llama-server copié dedans et réglé par `reglage`.
struct Lieu {
    dossier: PathBuf,
    moteur: PathBuf,
    modele: PathBuf,
}

impl Lieu {
    fn new(nom: &str, reglage: Value) -> Lieu {
        let racine = Path::new(env!("CARGO_TARGET_TMPDIR")).join("moteur");
        std::fs::create_dir_all(&racine).unwrap();
        let dossier = tempfile::Builder::new().prefix(nom).tempdir_in(&racine).unwrap().keep();
        let moteur = dossier.join(if cfg!(windows) {
            "llama-server.exe"
        } else {
            "llama-server"
        });
        let ici = std::env::current_exe().unwrap();
        if std::fs::hard_link(&ici, &moteur).is_err() {
            std::fs::copy(&ici, &moteur).unwrap();
        }
        let mut reglage = reglage;
        reglage["journal"] = json!(dossier.join("lancements.jsonl"));
        std::fs::write(dossier.join("llama-server.json"), reglage.to_string()).unwrap();
        let modele = dossier.join("modele.gguf");
        std::fs::write(&modele, b"GGUF\x03\0\0\0").unwrap();
        Lieu {
            dossier,
            moteur,
            modele,
        }
    }

    fn lancement(&self) -> Lancement {
        Lancement {
            moteur: self.moteur.to_string_lossy().into_owned(),
            modele: self.modele.to_string_lossy().into_owned(),
            projecteur: String::new(),
            contexte: 8192,
            couches_gpu: 0,
            threads: None,
            threads_batch: None,
            cache_des_prompts: true,
        }
    }

    /// Ce que chaque lancement du faux a reçu : `{ args, env, pid }`.
    fn lancements(&self) -> Vec<Value> {
        std::fs::read_to_string(self.dossier.join("lancements.jsonl"))
            .unwrap_or_default()
            .lines()
            .map(|ligne| serde_json::from_str(ligne).unwrap())
            .collect()
    }

    fn moteur(&self) -> Arc<Moteur> {
        self.moteur_avec(None)
    }

    fn moteur_avec(&self, carte: Option<EtatCarte>) -> Arc<Moteur> {
        Moteur::new(Options {
            cache: self.dossier.join("model-cache"),
            cartes: None,
            lire_carte: Arc::new(move |_| Box::pin(async move { carte })),
            lire_memoire: Arc::new(|| Memoire {
                totale: 32.0 * GIO,
                libre: 24.0 * GIO,
            }),
            avertir: None,
        })
    }
}

async fn attendre_etat(moteur: &Moteur, voulu: impl Fn(EtatModele) -> bool, delai: Duration) -> EtatModele {
    let fin = Instant::now() + delai;
    loop {
        let etat = moteur.etat_seul();
        if voulu(etat) || Instant::now() > fin {
            return etat;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

async fn pret(moteur: &Moteur) {
    let etat = attendre_etat(moteur, |etat| etat != EtatModele::Loading, Duration::from_secs(20)).await;
    assert_eq!(etat, EtatModele::Ready, "{:?} {:?}", moteur.erreur(), moteur.journal());
}

/// Le dernier processus lancé ne tourne plus.
fn plus_rien(lieu: &Lieu) {
    for lancement in lieu.lancements() {
        let pid = u32::try_from(lancement["pid"].as_u64().unwrap()).unwrap();
        assert!(!moodix_machine::processus::vivant(pid), "le faux {pid} tourne encore");
    }
}

async fn lancement_arguments_et_arret() {
    let lieu = Lieu::new("lancement", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    assert_eq!(moteur.etat_seul(), EtatModele::Loading);
    pret(&moteur).await;
    let etat = moteur.etat();
    assert!(etat.logs.contains(&"Chargement des fichiers locaux…".to_string()));
    assert_eq!(etat.logs.last().map(String::as_str), Some("Moteur prêt."));
    assert!(
        etat.logs
            .iter()
            .any(|ligne| ligne.starts_with("Faux llama-server prêt"))
    );
    let lances = lieu.lancements();
    assert_eq!(lances.len(), 1);
    let args: Vec<String> = serde_json::from_value(lances[0]["args"].clone()).unwrap();
    let port = &args[5];
    let cle = &args[7];
    assert_eq!(cle.len(), 48);
    assert_eq!(
        args.join(" "),
        format!(
            "-m {} --host 127.0.0.1 --port {port} --api-key {cle} --ctx-size 8192 --n-gpu-layers 0 --parallel 1 \
             --jinja --reasoning-format deepseek --offline --no-mmproj-offload",
            lieu.modele.display()
        )
    );
    // L'ajustement de llama.cpp coupé par sa variable ; le cache des prompts laissé à llama.cpp.
    assert_eq!(lances[0]["env"]["LLAMA_ARG_FIT"], "off");
    assert_eq!(lances[0]["env"]["LLAMA_ARG_CACHE_RAM"], Value::Null);
    let adresse = moteur.adresse().unwrap();
    assert_eq!(adresse.base, format!("http://127.0.0.1:{port}"));
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < Duration::from_secs(5));
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    assert!(!moteur.tourne());
    plus_rien(&lieu);
    // Un nouveau démarrage repart de rien.
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn deux_demarrages_a_la_fois() {
    let lieu = Lieu::new("deux", json!({ "chargement": 1500 }));
    let moteur = lieu.moteur();
    let (premier, second) = tokio::join!(moteur.demarrer(lieu.lancement()), moteur.demarrer(lieu.lancement()));
    let refus = [premier, second]
        .into_iter()
        .filter_map(Result::err)
        .collect::<Vec<_>>();
    assert_eq!(refus.len(), 1);
    assert_eq!(refus[0].statut, 409);
    assert_eq!(
        refus[0].texte(),
        "Le moteur est déjà démarré. Arrêtez-le avant de changer de modèle."
    );
    pret(&moteur).await;
    assert_eq!(lieu.lancements().len(), 1);
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn arret_pendant_le_chargement() {
    let lieu = Lieu::new("chargement", json!({ "chargement": 10000 }));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    // Le programme tourne et charge encore.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(moteur.etat_seul(), EtatModele::Loading);
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < Duration::from_secs(5), "{:?}", debut.elapsed());
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    assert_eq!(moteur.erreur(), "");
    plus_rien(&lieu);
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped, "rien ne revient après l'arrêt");
}

async fn arret_pendant_la_version() {
    let lieu = Lieu::new("version", json!({ "versionDelai": 2000 }));
    let moteur = lieu.moteur();
    let demarrage = {
        let moteur = moteur.clone();
        let lancement = lieu.lancement();
        tokio::spawn(async move { moteur.demarrer(lancement).await })
    };
    tokio::time::sleep(Duration::from_millis(400)).await;
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < Duration::from_secs(2));
    let refus = demarrage.await.unwrap().unwrap_err();
    assert_eq!(refus.texte(), "Démarrage interrompu.");
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    // Le modèle n'est jamais lancé derrière l'arrêt.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(lieu.lancements().is_empty());
}

async fn pas_llama_server() {
    let lieu = Lieu::new("pas-llama", json!({ "version": "error: unknown command '--version'" }));
    let moteur = lieu.moteur();
    let refus = moteur.demarrer(lieu.lancement()).await.unwrap_err();
    let programme = if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    };
    assert_eq!(
        refus.texte(),
        format!(
            "Ce fichier n’est pas llama-server : {programme} répond « error: unknown command '--version' ». Choisissez \
             {programme} dans le dossier de llama.cpp (pas llama, llama-cli ni Ollama)."
        )
    );
    assert_eq!(moteur.etat_seul(), EtatModele::Error);
    assert_eq!(moteur.erreur(), refus.texte());
    assert!(!moteur.tourne());
    assert!(lieu.lancements().is_empty());
}

/// Une réponse en flux demandée au faux : ce qui est reçu avant la fin, et comment elle finit.
async fn demander(moteur: &Arc<Moteur>, contenu: &str) -> (String, bool) {
    let adresse = moteur.adresse().unwrap();
    let occupation = moteur.occuper().unwrap();
    let client = moteur.client().unwrap().clone();
    let corps = json!({ "messages": [{ "role": "user", "content": contenu }], "stream": true });
    let reponse = client
        .post(format!("{}/v1/chat/completions", adresse.base))
        .bearer_auth(&adresse.cle)
        .body(corps.to_string())
        .send()
        .await
        .unwrap();
    let mut flux = reponse.bytes_stream();
    let mut recu = String::new();
    use futures_util::StreamExt;
    loop {
        tokio::select! {
            morceau = flux.next() => match morceau {
                Some(Ok(octets)) => recu.push_str(&String::from_utf8_lossy(&octets)),
                Some(Err(_)) => return (recu, false),
                None => return (recu, true),
            },
            () = occupation.annulation.annulee() => return (recu, false),
        }
    }
}

async fn plantage_en_pleine_reponse() {
    let lieu = Lieu::new("plantage", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    let (recu, entiere) = demander(&moteur, "plante").await;
    assert!(!entiere, "la réponse n'est pas allée à sa fin");
    assert!(recu.contains("Je commence"));
    let etat = attendre_etat(&moteur, |etat| etat == EtatModele::Error, Duration::from_secs(5)).await;
    assert_eq!(etat, EtatModele::Error);
    assert_eq!(
        moteur.erreur(),
        "Le moteur s’est arrêté (code 3). Consultez les journaux."
    );
    let vu = moteur.etat();
    assert!(!vu.busy && !vu.vision);
    assert!(!moteur.tourne());
    plus_rien(&lieu);
    // « Arrêter » après un plantage : arrêté, sans erreur.
    moteur.arreter().await;
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    assert_eq!(moteur.erreur(), "");
}

async fn arret_sans_attendre_la_reponse() {
    let lieu = Lieu::new("reponse", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    let reponse = {
        let moteur = moteur.clone();
        tokio::spawn(async move { demander(&moteur, "lent").await })
    };
    let debut = Instant::now();
    while !moteur.occupe() && debut.elapsed() < Duration::from_secs(5) {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(moteur.etat().busy);
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < Duration::from_secs(5), "{:?}", debut.elapsed());
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    plus_rien(&lieu);
    let (_, entiere) = tokio::time::timeout(Duration::from_secs(5), reponse)
        .await
        .unwrap()
        .unwrap();
    assert!(!entiere);
    assert!(!moteur.occupe());
}

async fn port_deja_pris() {
    let lieu = Lieu::new("port", json!({ "portPris": 1 }));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    assert_eq!(lieu.lancements().len(), 2);
    assert!(
        moteur
            .journal()
            .contains(&"Port déjà pris : nouvel essai sur un autre port.".to_string())
    );
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn modele_illisible() {
    let lieu = Lieu::new(
        "illisible",
        json!({ "sortie": { "code": 1, "dit": "llama_model_load: error loading model: error loading model architecture: unknown model architecture: 'zorglub'" } }),
    );
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    let etat = attendre_etat(&moteur, |etat| etat != EtatModele::Loading, Duration::from_secs(10)).await;
    assert_eq!(etat, EtatModele::Error);
    assert_eq!(
        moteur.erreur(),
        "Ce moteur llama.cpp ne sait pas lire ce modèle (architecture « zorglub »). Installez la version récente : \
         Paramètres › Application › Ordinateur et moteurs, « Installer » sur la ligne llama.cpp."
    );
    plus_rien(&lieu);
}

/// Un Qwen4 de l'en-tête du vrai (36 Go, sans poids) : son placement est compté par Moodix.
fn qwen4(dossier: &Path) -> PathBuf {
    fn mots(valeur: &str) -> Vec<u8> {
        let mut octets = (valeur.len() as u64).to_le_bytes().to_vec();
        octets.extend_from_slice(valeur.as_bytes());
        octets
    }
    let textes = [("general.architecture", "qwen4exp"), ("general.name", "Qwen4-35B-A3B")];
    let nombres = [
        ("qwen4exp.block_count", 41u32),
        ("qwen4exp.nextn_predict_layers", 1),
        ("qwen4exp.embedding_length", 2048),
        ("qwen4exp.attention.head_count_kv", 2),
        ("qwen4exp.attention.key_length", 256),
        ("qwen4exp.attention.value_length", 256),
        ("qwen4exp.ssm.inner_size", 4096),
        ("qwen4exp.ssm.state_size", 128),
        ("qwen4exp.expert_count", 256),
    ];
    let mio = 1024 * 1024;
    let mut tenseurs: Vec<(String, u64)> = vec![
        ("token_embd.weight".into(), 286_064_640),
        ("per_layer_token_embd.weight".into(), 14_080_315_392),
        ("output.weight".into(), 400 * mio),
    ];
    for couche in 0..41u32 {
        let attention = couche % 4 == 3 || couche == 40;
        tenseurs.push((
            format!("blk.{couche}.ffn_gate_inp.weight"),
            30_513_561 - if attention { 589_824 } else { 0 },
        ));
        if attention {
            tenseurs.push((format!("blk.{couche}.attn_k.weight"), 589_824));
        }
        let large = b"11111001001001001001001001001001001111111"[couche as usize] == b'1';
        tenseurs.push((
            format!("blk.{couche}.ffn_down_exps.weight"),
            if large { 220_200_960 } else { 150_994_944 },
        ));
        tenseurs.push((format!("blk.{couche}.ffn_gate_exps.weight"), 150_994_944));
        tenseurs.push((format!("blk.{couche}.ffn_up_exps.weight"), 150_994_944));
    }
    let mut octets = b"GGUF".to_vec();
    octets.extend(3u32.to_le_bytes());
    octets.extend((tenseurs.len() as u64 + 1).to_le_bytes());
    octets.extend(((textes.len() + nombres.len()) as u64).to_le_bytes());
    for (cle, valeur) in textes {
        octets.extend(mots(cle));
        octets.extend(8u32.to_le_bytes());
        octets.extend(mots(valeur));
    }
    for (cle, valeur) in nombres {
        octets.extend(mots(cle));
        octets.extend(4u32.to_le_bytes());
        octets.extend(valeur.to_le_bytes());
    }
    let mut position = 0u64;
    for (nom, taille) in tenseurs.iter().chain(std::iter::once(&("end.marker".to_string(), 0))) {
        octets.extend(mots(nom));
        octets.extend(1u32.to_le_bytes());
        octets.extend(1u64.to_le_bytes());
        octets.extend(0u32.to_le_bytes());
        octets.extend(position.to_le_bytes());
        position += taille;
    }
    octets.extend(vec![0; 64]);
    let chemin = dossier.join("Qwen4-35B-A3B-Q4_K_M.gguf");
    std::fs::write(&chemin, octets).unwrap();
    chemin
}

fn carte_de_12_go() -> Option<EtatCarte> {
    Some(EtatCarte {
        totale: 12282.0 * 1024.0 * 1024.0,
        libre: 11000.0 * 1024.0 * 1024.0,
        prise: 1282.0 * 1024.0 * 1024.0,
    })
}

async fn memoire_insuffisante_puis_assez() {
    let lieu = Lieu::new("memoire", json!({ "memoire": 2, "version": "version: 13010 (faux)" }));
    let modele = qwen4(&lieu.dossier);
    let moteur = lieu.moteur_avec(carte_de_12_go());
    let mut lancement = lieu.lancement();
    lancement.modele = modele.to_string_lossy().into_owned();
    lancement.couches_gpu = 999;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    let lances = lieu.lancements();
    assert_eq!(lances.len(), 3, "deux nouveaux essais");
    let sur_le_processeur = |lance: &Value| {
        lance["args"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|arg| arg.as_str().is_some_and(|arg| arg.contains("=CPU")))
            .count()
    };
    assert!(sur_le_processeur(&lances[2]) >= sur_le_processeur(&lances[0]));
    assert_ne!(
        lances[0]["args"], lances[2]["args"],
        "chaque essai met plus sur le processeur"
    );
    let journal = moteur.journal();
    assert_eq!(
        journal
            .iter()
            .filter(|ligne| ligne.starts_with("Mémoire insuffisante : nouvel essai"))
            .count(),
        2
    );
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn memoire_insuffisante_toujours() {
    let lieu = Lieu::new(
        "memoire-toujours",
        json!({ "memoire": 99, "version": "version: 13010 (faux)" }),
    );
    let modele = qwen4(&lieu.dossier);
    let moteur = lieu.moteur_avec(carte_de_12_go());
    let mut lancement = lieu.lancement();
    lancement.modele = modele.to_string_lossy().into_owned();
    lancement.couches_gpu = 999;
    moteur.demarrer(lancement).await.unwrap();
    let etat = attendre_etat(&moteur, |etat| etat != EtatModele::Loading, Duration::from_secs(20)).await;
    assert_eq!(etat, EtatModele::Error);
    assert_eq!(lieu.lancements().len(), 3);
    assert_eq!(
        moteur.erreur(),
        "La mémoire manque pour charger ce modèle, même avec ses experts sur le processeur. Fermez d’autres programmes \
         ou réduisez le contexte."
    );
    plus_rien(&lieu);
}

async fn dictee_ses_fils_et_son_cache() {
    let lieu = Lieu::new("dictee", json!({}));
    let moteur = lieu.moteur();
    let mut lancement = lieu.lancement();
    lancement.contexte = 4096;
    lancement.threads = Some(8);
    lancement.threads_batch = Some(14);
    lancement.cache_des_prompts = false;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    let lance = &lieu.lancements()[0];
    let args: Vec<String> = serde_json::from_value(lance["args"].clone()).unwrap();
    assert_eq!(
        args[14..].join(" "),
        "--jinja --reasoning-format deepseek --offline --threads 8 --threads-batch 14 --no-mmproj-offload"
    );
    assert_eq!(lance["env"]["LLAMA_ARG_CACHE_RAM"], "0");
    moteur.arreter().await;
}

async fn compte_du_contexte() {
    let lieu = Lieu::new("contexte", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    let adresse = moteur.adresse().unwrap();
    let client = moteur.client().unwrap().clone();
    let compte = moodix_engines::contexte::compter(
        &client,
        &adresse,
        &json!({ "messages": [{ "role": "user", "content": "Bonjour" }] }),
    )
    .await
    .unwrap();
    assert_eq!(
        serde_json::to_value(compte).unwrap(),
        json!({ "used": 321, "precision": "exact" })
    );
    moteur.arreter().await;
}
