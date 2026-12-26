//! Le moteur Python piloté pour de vrai, contre un faux moteur : ce programme d'essais se relance lui-même avec
//! `AXOLITHE_FAUX_MODE` et parle alors le protocole de runner/protocol.py (d'après tests/fixtures/fake-generation-worker.mjs).
//! Sa sortie doit être le protocole seul : ce programme a donc son propre `main` (`harness = false`), sans les
//! lignes du programme d'essais de Rust.
//!
//! Le faux moteur, comme le vrai, répond aux demandes l'une après l'autre. Dans ses paramètres : `attente` (ms) est
//! le temps qu'il met, `essai` ce qu'il fait d'autre (`pendre` : ne répond jamais ; `mourir` : s'arrête ;
//! `mauvais` : une ligne qui n'est pas du JSON ; `long` : une ligne de 3 Mio ; `casser` / `refuser` : une erreur de
//! bibliothèque / de demande ; `vus` : ce qu'il a reçu ; `enfant` : lance un programme à lui et dit son numéro).

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "des essais : un échec fait tomber l'essai"
)]

use std::ffi::OsString;
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::pin::Pin;
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::task::Poll;
use std::time::Duration;

use axolithe_core::file::{Acces, Demande, File, Genre, Lieu, Politique};
use axolithe_core::{Annulation, Code};
use axolithe_engines::python::environnement::{OptionsEnvironnement, Os, Sortie, Systeme};
use axolithe_engines::python::etat::EtatMoteur;
use axolithe_engines::python::materiel::Materiel;
use axolithe_engines::python::moteur::{Demarrage, Moteur, Options, OptionsDemande};
use axolithe_engines::python::protocole::Methode;
use axolithe_engines::python::{MoteurPython, OptionsMoteurPython};
use axolithe_essais::{AU_PLUS, Essai, attendre_vu, jouer_les_essais};
use axolithe_machine::detection::{CarteVue, Fabricant};
use axolithe_machine::processus::{self, Commande};
use axolithe_models::visual_cpp::{Poste, VisualCpp};
use futures_util::future::{BoxFuture, Either};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

const MODE: &str = "AXOLITHE_FAUX_MODE";
/// Le plus long qu'un essai peut durer, ses propres attentes comprises.
const ESSAI: Duration = Duration::from_secs(300);

// ---- Le faux moteur ----

fn dire(sortie: &mut impl Write, valeur: &Value) {
    writeln!(sortie, "{valeur}").unwrap();
    sortie.flush().unwrap();
}

fn faux_moteur(mode: &str) -> ExitCode {
    let mut sortie = std::io::stdout().lock();
    match mode {
        "crash" => return ExitCode::from(2),
        "bavard" => {
            eprintln!("Traceback (most recent call last):\nModuleNotFoundError: No module named 'torch'");
            return ExitCode::from(1);
        }
        "dormir" => {
            std::thread::sleep(Duration::from_secs(120));
            return ExitCode::SUCCESS;
        }
        _ => {}
    }
    if mode != "silence" {
        dire(
            &mut sortie,
            &json!({ "event": "ready", "protocol": 1, "capabilities": { "krea2": { "ready": true } } }),
        );
    }
    if mode == "bibliotheques" {
        dire(
            &mut sortie,
            &json!({ "event": "libraries", "error": "torch: DLL load failed" }),
        );
    }
    let mut vus: Vec<String> = Vec::new();
    for ligne in std::io::stdin().lock().lines() {
        let Ok(ligne) = ligne else { break };
        let demande: Value = serde_json::from_str(&ligne).unwrap();
        let id = demande["id"].clone();
        let methode = demande["method"].as_str().unwrap_or_default().to_owned();
        let params = demande["params"].clone();
        let essai = params["essai"].as_str().unwrap_or_default().to_owned();
        vus.push(if essai.is_empty() {
            methode.clone()
        } else {
            essai.clone()
        });
        match (methode.as_str(), essai.as_str()) {
            ("shutdown", _) => return ExitCode::SUCCESS,
            (_, "pendre") => continue,
            (_, "casser") => {
                let erreur = json!({ "message": "No module named 'diffusers'", "code": "LIBRARIES_FAILED" });
                dire(&mut sortie, &json!({ "id": id, "error": erreur }));
                continue;
            }
            (_, "refuser") => {
                let erreur = json!({ "message": "Invalid job", "code": "INVALID_REQUEST" });
                dire(&mut sortie, &json!({ "id": id, "error": erreur }));
                continue;
            }
            (_, "enfant") => {
                #[allow(
                    clippy::zombie_processes,
                    reason = "le programme lancé par le faux moteur doit lui survivre : c'est ce que l'essai vérifie"
                )]
                let enfant = std::process::Command::new(std::env::current_exe().unwrap())
                    .env(MODE, "dormir")
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .spawn()
                    .unwrap();
                dire(
                    &mut sortie,
                    &json!({ "event": "progress", "id": id, "data": { "pid": enfant.id() } }),
                );
            }
            ("generate", _) => {
                dire(
                    &mut sortie,
                    &json!({ "event": "progress", "id": id, "data": { "step": 1, "total": 8 } }),
                );
            }
            _ => {}
        }
        if let Some(attente) = params["attente"].as_u64() {
            std::thread::sleep(Duration::from_millis(attente));
        }
        if essai == "mourir" {
            return ExitCode::from(3);
        }
        let resultat = match (methode.as_str(), essai.as_str()) {
            (_, "mauvais") => {
                writeln!(sortie, "not json").unwrap();
                sortie.flush().unwrap();
                continue;
            }
            (_, "long") => {
                writeln!(sortie, "{{\"id\":{id},\"result\":\"{}\"}}", "x".repeat(3 * 1024 * 1024)).unwrap();
                sortie.flush().unwrap();
                continue;
            }
            (_, "vus") => json!({ "seen": vus }),
            ("diagnostics", _) => json!({ "pid": std::process::id() }),
            ("release" | "unload", _) => json!({ "released": true, "allocatedGiB": 0 }),
            _ => json!({ "method": methode, "params": params }),
        };
        dire(&mut sortie, &json!({ "id": id, "result": resultat }));
    }
    ExitCode::SUCCESS
}

// ---- Les essais ----

/// Un moteur qui lance ce programme dans `mode` ; `perdu` levé, le Python est introuvable.
fn moteur_avec(mode: &'static str, poignee: Duration, perdu: Arc<AtomicBool>) -> Moteur {
    let mut options = Options::new(PathBuf::from("."));
    options.poignee = poignee;
    options.arret = Duration::from_millis(500);
    options.commande = Some(Arc::new(move |_python, _demarrage| {
        if perdu.load(Ordering::SeqCst) {
            return Commande::new("axolithe-python-introuvable").avec_entree();
        }
        Commande::new(std::env::current_exe().unwrap())
            .variable(MODE, mode)
            .avec_entree()
    }));
    Moteur::new(options)
}

fn moteur(mode: &'static str) -> Moteur {
    let poignee = if mode == "silence" {
        Duration::from_millis(500)
    } else {
        AU_PLUS
    };
    moteur_avec(mode, poignee, Arc::new(AtomicBool::new(false)))
}

fn demarrage() -> Demarrage {
    Demarrage {
        python: Some(PathBuf::from("python")),
        configuration: PathBuf::from("inutile.json"),
        variables: Vec::new(),
        carte: None,
    }
}

async fn demarre(mode: &'static str) -> Moteur {
    let moteur = moteur(mode);
    moteur.demarrer(demarrage()).await.unwrap();
    moteur
}

async fn pid(moteur: &Moteur) -> u32 {
    let reponse = moteur
        .demander(Methode::Diagnostics, json!({}), OptionsDemande::default())
        .await
        .unwrap();
    u32::try_from(reponse["pid"].as_u64().unwrap()).unwrap()
}

fn avec(params: Value) -> (Methode, Value) {
    (Methode::Preflight, params)
}

async fn demander(moteur: &Moteur, (methode, params): (Methode, Value)) -> Result<Value, axolithe_core::Probleme> {
    moteur.demander(methode, params, OptionsDemande::default()).await
}

fn annulable(annulation: &Annulation) -> OptionsDemande {
    OptionsDemande {
        annulation: Some(annulation.clone()),
        ..OptionsDemande::default()
    }
}

/// La demande est déposée ; sa réponse s'attend ensuite, avec ce qui est rendu.
async fn deposer<F: Future>(demande: F) -> Pin<Box<F>> {
    let mut demande = Box::pin(demande);
    let premier = std::future::poll_fn(|cx| Poll::Ready(demande.as_mut().poll(cx))).await;
    assert!(premier.is_pending(), "elle attend sa réponse");
    demande
}

/// Le moteur a commencé sa longue tâche.
async fn attendre_occupe(moteur: &Moteur) {
    attendre_vu("le moteur au travail", || {
        let etat = moteur.etat();
        if etat.busy { Ok(()) } else { Err(format!("{etat:?}")) }
    })
    .await;
}

async fn poignee_progression_liberation_et_fermeture() {
    let moteur = demarre("normal").await;
    assert_eq!(moteur.etat().state, EtatMoteur::Ready);
    assert_eq!(
        moteur.etat().capabilities,
        *json!({ "krea2": { "ready": true } }).as_object().unwrap()
    );
    let lui = pid(&moteur).await;
    let (progression, mut recue) = mpsc::unbounded_channel();
    let reponse = moteur
        .demander(
            Methode::Generate,
            json!({ "seed": 3 }),
            OptionsDemande {
                progression: Some(progression),
                ..OptionsDemande::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(reponse, json!({ "method": "generate", "params": { "seed": 3 } }));
    assert_eq!(recue.recv().await, Some(json!({ "step": 1, "total": 8 })));
    assert_eq!(moteur.liberer(None, None).await.unwrap()["released"], json!(true));
    moteur.fermer().await;
    let etat = moteur.etat();
    assert_eq!(
        (etat.state, etat.error.as_str()),
        (EtatMoteur::Stopped, "Le moteur Python est fermé.")
    );
    attendre_vu("le moteur fermé ne tourne plus", || {
        if processus::vivant(lui) { Err(lui) } else { Ok(()) }
    })
    .await;
}

async fn une_creation_arretee_rend_la_carte_avant_de_repondre() {
    let moteur = demarre("normal").await;
    let ancien = pid(&moteur).await;
    let annulation = Annulation::new();
    let creation = {
        let moteur = moteur.clone();
        let options = annulable(&annulation);
        tokio::spawn(async move {
            moteur
                .demander(Methode::Generate, json!({ "essai": "pendre" }), options)
                .await
        })
    };
    attendre_occupe(&moteur).await;
    annulation.annuler();
    let refus = creation.await.unwrap().unwrap_err();
    assert_eq!(refus.code, Code::GenerationArretee);
    // La réponse ne part qu'une fois le moteur mort : sa carte est rendue.
    assert!(!processus::vivant(ancien), "le moteur arrêté est mort avant la réponse");
    // Arrêter était le choix de l'utilisateur : la création reste disponible pendant qu'il revient.
    assert!(moteur.etat().recovering);
    assert_eq!(moteur.liberer(None, None).await.unwrap()["released"], json!(true));
    moteur.demarrer(demarrage()).await.unwrap();
    let etat = moteur.etat();
    assert_eq!((etat.state, etat.recovering), (EtatMoteur::Ready, false));
    assert_ne!(pid(&moteur).await, ancien);
    let reponse = demander(&moteur, (Methode::Generate, json!({ "seed": 1 })))
        .await
        .unwrap();
    assert_eq!(reponse["method"], "generate");
    moteur.fermer().await;
}

async fn les_echecs_au_demarrage_disent_leur_raison() {
    for (mode, code) in [("silence", Code::PythonNeRepondPas), ("crash", Code::PythonArrete)] {
        let moteur = moteur(mode);
        let refus = moteur.demarrer(demarrage()).await.unwrap_err();
        assert_eq!(refus.code, code, "{mode}");
        assert_eq!(moteur.etat().state, EtatMoteur::Unavailable);
        assert_eq!(moteur.etat().error, refus.texte());
        moteur.fermer().await;
    }
    let refus = moteur("crash").demarrer(demarrage()).await.unwrap_err();
    assert_eq!(refus.texte(), "Le moteur Python s’est arrêté (2).");
    // Ce qu'il a dit sur sa sortie d'erreur avant de mourir est dit avec.
    let refus = moteur("bavard").demarrer(demarrage()).await.unwrap_err();
    assert!(
        refus
            .texte()
            .starts_with("Le moteur Python s’est arrêté (1). Traceback (most recent call last):"),
        "{}",
        refus.texte()
    );
    assert!(refus.texte().ends_with("No module named 'torch'"));
    // Le Python introuvable.
    let perdu = moteur_avec("normal", Duration::from_secs(5), Arc::new(AtomicBool::new(true)));
    let refus = perdu.demarrer(demarrage()).await.unwrap_err();
    assert_eq!(refus.code, Code::PythonIndisponible);
    assert!(refus.texte().starts_with("Python indisponible : "));
    // Une ligne qui n'est pas du JSON, puis une trop longue : le moteur est arrêté, la raison dite.
    let moteur = demarre("normal").await;
    let refus = demander(&moteur, avec(json!({ "essai": "mauvais" })))
        .await
        .unwrap_err();
    assert_eq!(refus.texte(), "Protocole Python : JSON invalide.");
    moteur.fermer().await;
    let moteur = demarre("normal").await;
    let refus = demander(&moteur, avec(json!({ "essai": "long" }))).await.unwrap_err();
    assert_eq!(refus.texte(), "Réponse Python trop longue.");
    moteur.fermer().await;
    assert_eq!(moteur.etat().state, EtatMoteur::Stopped);
}

async fn fermer_pendant_la_poignee_arrete_le_demarrage() {
    let moteur = moteur_avec("silence", AU_PLUS, Arc::new(AtomicBool::new(false)));
    let demarrage = {
        let moteur = moteur.clone();
        tokio::spawn(async move { moteur.demarrer(demarrage()).await })
    };
    attendre_vu("le démarrage commencé", || {
        let etat = moteur.etat();
        if etat.state == EtatMoteur::Starting {
            Ok(())
        } else {
            Err(format!("{etat:?}"))
        }
    })
    .await;
    moteur.fermer().await;
    let refus = demarrage.await.unwrap().unwrap_err();
    assert_eq!(refus.code, Code::PythonFerme);
    assert_eq!(moteur.etat().state, EtatMoteur::Stopped);
}

async fn une_bibliotheque_qui_ne_s_importe_pas_est_dite() {
    let moteur = moteur("bibliotheques");
    let mut dites = moteur.bibliotheques();
    moteur.demarrer(demarrage()).await.unwrap();
    let refus = demander(&moteur, avec(json!({ "essai": "refuser" })))
        .await
        .unwrap_err();
    assert_eq!(refus.texte(), "Invalid job");
    assert_eq!(dites.try_recv().unwrap(), "torch: DLL load failed");
    assert!(dites.try_recv().is_err(), "un refus pour une autre raison ne dit rien");
    let refus = demander(&moteur, avec(json!({ "essai": "casser" }))).await.unwrap_err();
    assert!(refus.texte().contains("No module named"));
    assert_eq!(dites.try_recv().unwrap(), "No module named 'diffusers'");
    assert_eq!(
        demander(&moteur, (Methode::Generate, json!({ "seed": 1 })))
            .await
            .unwrap()["method"],
        "generate"
    );
    moteur.fermer().await;
}

async fn une_demande_derriere_une_longue_attend_son_tour() {
    let moteur = demarre("normal").await;
    let lui = pid(&moteur).await;
    let film = Box::pin(moteur.demander(
        Methode::Generate,
        json!({ "attente": 5000 }),
        OptionsDemande {
            delai: Some(AU_PLUS),
            ..OptionsDemande::default()
        },
    ));
    // Une libération de 4 s derrière un film de 5 s : son délai court du moment où le moteur l'a.
    let liberation = Box::pin(moteur.liberer(None, Some(Duration::from_secs(4))));
    // Une même tâche les demande et les attend toutes deux, le film regardé en premier à chaque réveil : la
    // libération ne passe devant que si sa réponse est vraiment venue avant celle du film.
    let Either::Left((film, liberation)) = futures_util::future::select(film, liberation).await else {
        panic!("le film d'abord, la libération ensuite");
    };
    assert_eq!(film.unwrap()["method"], "generate");
    assert_eq!(liberation.await.unwrap()["released"], json!(true));
    assert_eq!(pid(&moteur).await, lui, "le moteur n'a pas été arrêté");
    // Son tour venu, son délai tient : dépassé, le moteur est arrêté.
    let options = OptionsDemande {
        delai: Some(Duration::from_millis(100)),
        ..OptionsDemande::default()
    };
    let refus = moteur
        .demander(Methode::Preflight, json!({ "attente": 60000 }), options)
        .await
        .unwrap_err();
    assert_eq!(refus.texte(), "Le moteur Python a dépassé le délai.");
    moteur.demarrer(demarrage()).await.unwrap();
    assert_ne!(pid(&moteur).await, lui);
    moteur.fermer().await;
}

async fn un_film_occupe_le_moteur() {
    let moteur = demarre("normal").await;
    assert!(!moteur.etat().busy);
    let film = {
        let moteur = moteur.clone();
        tokio::spawn(async move { demander(&moteur, (Methode::Generate, json!({ "attente": 3000 }))).await })
    };
    attendre_occupe(&moteur).await;
    let refus = demander(&moteur, (Methode::Generate, json!({}))).await.unwrap_err();
    assert_eq!(refus.texte(), "Le moteur de génération exécute déjà une tâche.");
    film.await.unwrap().unwrap();
    assert!(!moteur.etat().busy);
    assert_eq!(
        demander(&moteur, (Methode::Generate, json!({ "seed": 2 })))
            .await
            .unwrap()["method"],
        "generate"
    );
    moteur.fermer().await;
}

async fn une_demande_arretee_dans_la_file_la_quitte() {
    let moteur = demarre("normal").await;
    let lui = pid(&moteur).await;
    let film = {
        let moteur = moteur.clone();
        tokio::spawn(async move { demander(&moteur, (Methode::Generate, json!({ "attente": 3000 }))).await })
    };
    attendre_occupe(&moteur).await;
    let annulation = Annulation::new();
    let verification = deposer(moteur.demander(Methode::Preflight, json!({}), annulable(&annulation))).await;
    annulation.annuler();
    assert_eq!(verification.await.unwrap_err().code, Code::GenerationArretee);
    assert_eq!(film.await.unwrap().unwrap()["method"], "generate");
    assert_eq!(pid(&moteur).await, lui, "le moteur n'a pas été arrêté");
    let vus = demander(&moteur, avec(json!({ "essai": "vus" }))).await.unwrap();
    assert_eq!(vus["seen"], json!(["diagnostics", "generate", "diagnostics", "vus"]));
    assert!(moteur.instantane().inactif);
    moteur.fermer().await;
}

async fn ce_qui_attendait_va_au_moteur_qui_revient() {
    let moteur = demarre("normal").await;
    let ancien = pid(&moteur).await;
    let annulation = Annulation::new();
    let creation = {
        let moteur = moteur.clone();
        let options = annulable(&annulation);
        tokio::spawn(async move {
            moteur
                .demander(Methode::Generate, json!({ "attente": 60000 }), options)
                .await
        })
    };
    attendre_occupe(&moteur).await;
    let lecture = deposer(demander(&moteur, (Methode::Frames, json!({ "attente": 10 })))).await;
    annulation.annuler();
    assert_eq!(creation.await.unwrap().unwrap_err().code, Code::GenerationArretee);
    let lecture = tokio::time::timeout(AU_PLUS, lecture).await.unwrap();
    assert_eq!(lecture.unwrap()["method"], "frames");
    assert_ne!(pid(&moteur).await, ancien);
    // Le moteur neuf a reçu la lecture, jamais la création.
    let vus = demander(&moteur, avec(json!({ "essai": "vus" }))).await.unwrap();
    assert_eq!(vus["seen"], json!(["frames", "diagnostics", "vus"]));
    moteur.fermer().await;
}

async fn la_fermeture_repond_a_tout() {
    let moteur = demarre("normal").await;
    let film = {
        let moteur = moteur.clone();
        tokio::spawn(async move { demander(&moteur, (Methode::Generate, json!({ "attente": 60000 }))).await })
    };
    attendre_occupe(&moteur).await;
    let derriere = deposer(moteur.liberer(None, None)).await;
    moteur.fermer().await;
    assert!(film.await.unwrap().is_err());
    assert!(derriere.await.is_err());
    assert!(!moteur.etat().busy);

    // Aucun moteur ne revient pour eux quand celui arrêté exprès ne peut pas repartir.
    let perdu = Arc::new(AtomicBool::new(false));
    let moteur = moteur_avec("normal", AU_PLUS, perdu.clone());
    moteur.demarrer(demarrage()).await.unwrap();
    let annulation = Annulation::new();
    let creation = {
        let moteur = moteur.clone();
        let options = annulable(&annulation);
        tokio::spawn(async move {
            moteur
                .demander(Methode::Generate, json!({ "essai": "pendre" }), options)
                .await
        })
    };
    attendre_occupe(&moteur).await;
    let attend = deposer(moteur.liberer(None, None)).await;
    perdu.store(true, Ordering::SeqCst);
    annulation.annuler();
    assert_eq!(creation.await.unwrap().unwrap_err().code, Code::GenerationArretee);
    let refus = tokio::time::timeout(AU_PLUS, attend).await.unwrap().unwrap_err();
    assert_eq!(refus.code, Code::PythonIndisponible);
    assert!(!moteur.etat().recovering);
    moteur.fermer().await;

    // Ni quand le moteur s'arrête de lui-même.
    let moteur = demarre("normal").await;
    let mourant = deposer(demander(&moteur, avec(json!({ "essai": "mourir", "attente": 2000 })))).await;
    let apres = deposer(moteur.liberer(None, None)).await;
    for refus in [mourant.await.unwrap_err(), apres.await.unwrap_err()] {
        assert!(
            refus.texte().starts_with("Le moteur Python s’est arrêté (3)."),
            "{}",
            refus.texte()
        );
    }
    assert!(!moteur.etat().recovering);
    assert_eq!(moteur.etat().state, EtatMoteur::Unavailable);
    moteur.fermer().await;
}

async fn arreter_le_moteur_arrete_ce_qu_il_a_lance() {
    let moteur = demarre("normal").await;
    let annulation = Annulation::new();
    let (progression, mut recue) = mpsc::unbounded_channel();
    let tache = {
        let moteur = moteur.clone();
        let options = OptionsDemande {
            annulation: Some(annulation.clone()),
            progression: Some(progression),
            ..OptionsDemande::default()
        };
        tokio::spawn(async move {
            moteur
                .demander(
                    Methode::Generate,
                    json!({ "essai": "enfant", "attente": 60000 }),
                    options,
                )
                .await
        })
    };
    let dit = recue.recv().await.unwrap();
    let enfant = u32::try_from(dit["pid"].as_u64().unwrap()).unwrap();
    assert!(processus::vivant(enfant), "le programme lancé par le moteur tourne");
    annulation.annuler();
    assert_eq!(tache.await.unwrap().unwrap_err().code, Code::GenerationArretee);
    // Mort avant la réponse : la carte qu'il tiendrait est rendue quand la création suivante part.
    assert!(!processus::vivant(enfant), "arrêté avec le moteur, avant la réponse");
    moteur.fermer().await;
}

// ---- Le moteur vu par le reste d'Axolithe (`MoteurPython`) ----

/// Une carte qui peut créer, son pilote aussi.
fn carte_nvidia() -> CarteVue {
    CarteVue {
        vendor: Fabricant::Nvidia,
        name: "NVIDIA GeForce RTX 4070 SUPER".into(),
        compute_cap: Some(Some(8.9)),
        cuda: Some(Some([13, 3])),
    }
}

fn service(systeme: Systeme, nvidia: bool, donnees: &std::path::Path) -> (MoteurPython, Arc<File>) {
    let file = File::new();
    let mut options = OptionsMoteurPython::new(PathBuf::from("."), donnees.join("donnees"), donnees.join("sorties"));
    options.systeme = systeme;
    // Le Python de l'utilisateur : ce programme, en faux moteur.
    options.reglages.python = Some(std::env::current_exe().unwrap());
    options.nvidia = Arc::new(move || {
        let cartes = nvidia.then(carte_nvidia).into_iter().collect();
        Box::pin(async move { Some(cartes) })
    });
    let mut moteur = Options::new(PathBuf::from("."));
    moteur.arret = Duration::from_millis(500);
    moteur.commande = Some(Arc::new(|_python, _demarrage| {
        Commande::new(std::env::current_exe().unwrap())
            .variable(MODE, "normal")
            .avec_entree()
    }));
    options.moteur = Some(moteur);
    (MoteurPython::new(options, file.clone()), file)
}

fn windows_ou_linux() -> Systeme {
    Systeme {
        os: if cfg!(windows) { Os::Windows } else { Os::Linux },
        x64: true,
    }
}

/// Une création, comme `axolithe-create` la fait : sa place prise dans la file (sa carte et le moteur, seuls), rendue avec
/// la réponse.
async fn creer(
    service: &MoteurPython,
    file: &Arc<File>,
    travail: Value,
    annulation: Option<Annulation>,
) -> Result<Value, axolithe_core::Probleme> {
    let demande = Demande::new(
        Genre::Creation,
        &[(Lieu::Carte(0), Acces::Seul), (Lieu::MoteurCreation, Acces::Seul)],
        true,
    );
    let place = file.prendre(demande, Politique::Attendre).await.unwrap();
    let reponse = service
        .generer(travail, Some(place.annulation().clone()), annulation, None)
        .await;
    drop(place);
    reponse
}

async fn la_creation_suivante_attend_que_la_carte_soit_rendue() {
    let dossier = tempfile::tempdir().unwrap();
    let (service, file) = service(windows_ou_linux(), true, dossier.path());
    service.demarrer().await.unwrap();
    let premier = pid(service.moteur()).await;
    let config: Value = serde_json::from_str(
        &std::fs::read_to_string(dossier.path().join("donnees").join("runner-config.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(config["warm"], json!(true));
    assert!(config["outputRoot"].as_str().unwrap().ends_with("sorties"));
    let annulation = Annulation::new();
    let a = {
        let (service, file, annulation) = (service.clone(), file.clone(), annulation.clone());
        tokio::spawn(async move { creer(&service, &file, json!({ "essai": "pendre" }), Some(annulation)).await })
    };
    attendre_occupe(service.moteur()).await;
    let b = {
        let (service, file) = (service.clone(), file.clone());
        tokio::spawn(async move {
            let reponse = creer(&service, &file, json!({ "seed": 7 }), None).await;
            (reponse, processus::vivant(premier))
        })
    };
    // B attend sa place : la carte est à A.
    let vue = attendre_vu("les deux créations dans la file", || {
        let vue = file.vue();
        if vue.len() == 2 {
            Ok(vue)
        } else {
            Err(format!("{vue:?}"))
        }
    })
    .await;
    assert_eq!(serde_json::to_value(&vue[1]).unwrap()["etat"], json!("attente"));
    annulation.annuler();
    assert_eq!(a.await.unwrap().unwrap_err().code, Code::GenerationArretee);
    let (reponse, premier_vivant) = tokio::time::timeout(AU_PLUS, b).await.unwrap().unwrap();
    assert_eq!(reponse.unwrap()["params"]["seed"], json!(7));
    assert!(
        !premier_vivant,
        "B a eu sa réponse d'un moteur neuf, l'ancien mort, sa carte rendue"
    );
    assert_ne!(pid(service.moteur()).await, premier);
    assert!(file.vue().is_empty(), "les places sont rendues");
    service.fermer().await;
    assert_eq!(service.etat().state, EtatMoteur::Stopped);
}

async fn sans_carte_nvidia_ni_sur_un_mac_rien_ne_s_installe() {
    for (systeme, nvidia, code) in [
        (
            Systeme {
                os: Os::Mac,
                x64: false,
            },
            true,
            Code::CreationLocaleMac,
        ),
        (windows_ou_linux(), false, Code::CreationLocaleSansNvidia),
        (
            Systeme {
                os: Os::Linux,
                x64: false,
            },
            true,
            Code::CreationLocaleProcesseur,
        ),
    ] {
        let dossier = tempfile::tempdir().unwrap();
        let file = File::new();
        let mut options = OptionsMoteurPython::new(
            PathBuf::from("."),
            dossier.path().join("donnees"),
            dossier.path().join("sorties"),
        );
        options.systeme = systeme;
        options.nvidia = Arc::new(move || {
            let cartes = nvidia.then(carte_nvidia).into_iter().collect();
            Box::pin(async move { Some(cartes) })
        });
        let lances = Arc::new(std::sync::Mutex::new(0));
        let mut environnement =
            OptionsEnvironnement::new(PathBuf::from("."), dossier.path().join("donnees").join("runtime"));
        environnement.systeme = systeme;
        environnement.executeur = {
            let lances = lances.clone();
            Arc::new(move |_| {
                *lances.lock().unwrap() += 1;
                Box::pin(async { Ok(Sortie::default()) })
            })
        };
        options.environnement = Some(environnement);
        let service = MoteurPython::new(options, file);
        assert_eq!(service.materiel().await, Materiel::Impossible(code));
        let etat = service.etat();
        assert_eq!(etat.state, EtatMoteur::Unavailable);
        assert_eq!(etat.error, axolithe_core::Probleme::new(code).texte());
        service.au_lancement().await;
        assert_eq!(service.demarrer().await.unwrap_err().code, code);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(*lances.lock().unwrap(), 0, "rien n'est lancé ni installé");
        assert!(!dossier.path().join("donnees").join("runtime").exists());
    }
}

/// Un faux Windows sans Visual C++ qui compte ses demandes, et les refuse.
struct SansVisualCpp(Arc<std::sync::atomic::AtomicUsize>);

impl Poste for SansVisualCpp {
    fn manque(&self) -> bool {
        true
    }

    fn signataire(&self, _fichier: &std::path::Path) -> BoxFuture<'static, Option<String>> {
        Box::pin(async { Some("Microsoft Corporation".to_string()) })
    }

    fn poser(&self, _fichier: &std::path::Path) -> BoxFuture<'static, Option<i32>> {
        self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Box::pin(async { Some(1602) })
    }
}

/// Visual C++ retiré d'un Axolithe dont le moteur est préparé : rien au lancement, ni préparation ni demande ; la première
/// création demande, une fois.
async fn sans_visual_c_le_lancement_ne_demande_rien_la_premiere_creation_une_fois() {
    let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}/vc_redist.x64.exe", ecoute.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let mut tampon = [0u8; 4096];
            let _ = flux.read(&mut tampon).await;
            let reponse = b"HTTP/1.1 200 X\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfaux";
            let _ = flux.write_all(reponse).await;
        }
    });
    let dossier = tempfile::tempdir().unwrap();
    let windows = Systeme {
        os: Os::Windows,
        x64: true,
    };
    let runtime = dossier.path().join("donnees").join("runtime");
    std::fs::create_dir_all(runtime.join("venv")).unwrap();
    std::fs::write(runtime.join("venv").join("pyvenv.cfg"), "home = x").unwrap();
    std::fs::create_dir_all(runtime.join("uv").join("0.13.7")).unwrap();
    std::fs::write(runtime.join("uv").join("0.13.7").join("uv.exe"), "uv des essais").unwrap();
    let lances = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let demandes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let mut environnement = OptionsEnvironnement::new(PathBuf::from("."), runtime);
    environnement.systeme = windows;
    environnement.executeur = {
        let lances = lances.clone();
        Arc::new(move |_| {
            lances.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Box::pin(async { Ok(Sortie::default()) })
        })
    };
    environnement.visual_cpp = VisualCpp::new(
        adresse,
        dossier.path().join("attente"),
        Arc::new(SansVisualCpp(demandes.clone())),
    );
    let mut options = OptionsMoteurPython::new(
        PathBuf::from("."),
        dossier.path().join("donnees"),
        dossier.path().join("sorties"),
    );
    options.systeme = windows;
    options.nvidia = Arc::new(|| Box::pin(async { Some(vec![carte_nvidia()]) }));
    options.environnement = Some(environnement);
    let service = MoteurPython::new(options, File::new());
    assert!(service.demanderait_windows());
    service.au_lancement().await;
    let compte = |quoi: &std::sync::atomic::AtomicUsize| quoi.load(std::sync::atomic::Ordering::SeqCst);
    assert_eq!((compte(&lances), compte(&demandes)), (0, 0));
    let refus = service.demarrer().await.unwrap_err();
    assert_eq!(refus.code, Code::VisualCppNonInstalle, "{}", refus.texte());
    assert_eq!(compte(&demandes), 1);
}

/// Un portable qui s'allume : sa carte dort, nvidia-smi ne répond pas à temps. « Aucune carte NVIDIA » ne reste pas dit
/// toute la session.
async fn nvidia_smi_trop_lent_au_lancement_est_redemande() {
    let dossier = tempfile::tempdir().unwrap();
    let mut options = OptionsMoteurPython::new(
        PathBuf::from("."),
        dossier.path().join("donnees"),
        dossier.path().join("sorties"),
    );
    options.systeme = windows_ou_linux();
    let demandes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    options.nvidia = {
        let demandes = demandes.clone();
        Arc::new(move || {
            let premiere = demandes.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0;
            Box::pin(async move { (!premiere).then(|| vec![carte_nvidia()]) })
        })
    };
    let service = MoteurPython::new(options, File::new());
    assert_eq!(
        service.materiel().await,
        Materiel::Impossible(Code::CreationLocaleSansNvidia)
    );
    assert_eq!(service.impossible(), None, "rien n'est sûr");
    assert_eq!(service.materiel().await, Materiel::Possible);
    // Lue une fois, elle ne l'est plus.
    service.materiel().await;
    assert_eq!(demandes.load(std::sync::atomic::Ordering::SeqCst), 2);
}

/// Une autre carte choisie pendant que le moteur démarre (sa carte déjà lue) : `demarre` le dit, et le changement
/// n'a rien à faire tant qu'il n'est pas prêt (Paramètres attend donc la fin du démarrage) ; prêt, il redémarre
/// aussitôt sur la nouvelle.
async fn une_autre_carte_choisie_pendant_le_demarrage() {
    let dossier = tempfile::tempdir().unwrap();
    let choisie = Arc::new(std::sync::Mutex::new("GPU-a".to_string()));
    let file = File::new();
    let mut options = OptionsMoteurPython::new(
        PathBuf::from("."),
        dossier.path().join("donnees"),
        dossier.path().join("sorties"),
    );
    options.systeme = windows_ou_linux();
    options.reglages.python = Some(std::env::current_exe().unwrap());
    options.nvidia = Arc::new(|| Box::pin(async { Some(vec![carte_nvidia()]) }));
    let mut moteur = Options::new(PathBuf::from("."));
    moteur.arret = Duration::from_millis(500);
    moteur.commande = Some(Arc::new(|_python, _demarrage| {
        Commande::new(std::env::current_exe().unwrap())
            .variable(MODE, "normal")
            .avec_entree()
    }));
    options.moteur = Some(moteur);
    // La carte est lue au démarrage, qui le dit et attend le feu vert de l'essai.
    let (lue, mut est_lue) = mpsc::unbounded_channel();
    let feu_vert = Arc::new(tokio::sync::Semaphore::new(0));
    options.cartes = Some({
        let (choisie, feu_vert) = (choisie.clone(), feu_vert.clone());
        Arc::new(move || {
            let carte = choisie.lock().unwrap().clone();
            let (lue, feu_vert) = (lue.clone(), feu_vert.clone());
            Box::pin(async move {
                let _ = lue.send(());
                let _passe = feu_vert.acquire().await.unwrap();
                (vec![("CUDA_VISIBLE_DEVICES".to_string(), carte.clone())], Some(carte))
            })
        })
    });
    let service = MoteurPython::new(options, file.clone());
    assert!(!service.demarre());
    let demarrage = {
        let service = service.clone();
        tokio::spawn(async move { service.demarrer().await })
    };
    est_lue.recv().await.unwrap();
    assert!(service.demarre());
    // Il démarre : attendu, mais pas plus que ce qui est permis.
    service.attendre_son_demarrage(Duration::from_millis(20)).await;
    assert!(service.demarre());
    *choisie.lock().unwrap() = "GPU-b".into();
    assert!(!service.changer_de_carte().await, "pas prêt : rien à redémarrer");
    feu_vert.add_permits(1);
    demarrage.await.unwrap().unwrap();
    assert!(!service.demarre());
    assert_eq!(service.moteur().instantane().carte.as_deref(), Some("GPU-a"));
    // Démarré : le choix fait pendant le démarrage est pris, le moteur redémarre sur la nouvelle carte. En chemin, il
    // revient, et ce qu'il savait faire reste offert : une réponse qui commence à ce moment-là garde ses outils.
    let avant = service.etat().capabilities;
    assert!(!avant.is_empty());
    let en_chemin = {
        let (service, mut suivi) = (service.clone(), service.moteur().suivre());
        tokio::spawn(async move {
            let mut vus = Vec::new();
            while suivi.changed().await.is_ok() {
                let vrai = suivi.borrow_and_update().etat.state;
                if vrai == EtatMoteur::Ready && !vus.is_empty() {
                    break;
                }
                if vrai != EtatMoteur::Ready && service.moteur().etat().state != EtatMoteur::Ready {
                    vus.push(service.etat());
                }
            }
            vus
        })
    };
    assert!(service.changer_de_carte().await);
    let vus = en_chemin.await.unwrap();
    assert!(!vus.is_empty());
    for vu in vus {
        assert!(vu.recovering, "{vu:?}");
        assert_eq!(vu.capabilities, avant);
    }
    assert!(!service.etat().recovering);
    assert_eq!(service.moteur().instantane().carte.as_deref(), Some("GPU-b"));
    // Une création tient sa place : rien ne le lui prend, mais elle le passe elle-même sur sa carte.
    let creation = file
        .prendre(
            Demande::new(Genre::Creation, &[(Lieu::MoteurCreation, Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    *choisie.lock().unwrap() = "GPU-a".into();
    assert!(!service.changer_de_carte().await);
    assert!(service.prendre_sa_carte().await.unwrap());
    assert_eq!(service.moteur().instantane().carte.as_deref(), Some("GPU-a"));
    assert!(!service.prendre_sa_carte().await.unwrap(), "il y est déjà");
    drop(creation);
    service.fermer().await;
}

type Futur = fn() -> BoxFuture<'static, ()>;

fn main() -> ExitCode {
    if let Ok(mode) = std::env::var(MODE) {
        return faux_moteur(&mode);
    }
    let arguments: Vec<OsString> = std::env::args_os().collect();
    if arguments.get(1).is_some_and(|premier| premier == "garde") {
        #[cfg(unix)]
        {
            let separation = arguments.iter().position(|argument| argument == "--").unwrap();
            let serveur: u32 = arguments[separation - 1].to_str().unwrap().parse().unwrap();
            let code = processus::garde::garder(serveur, &arguments[separation + 1], &arguments[separation + 2..]);
            return ExitCode::from(u8::try_from(code).unwrap_or(1));
        }
        #[cfg(not(unix))]
        return ExitCode::FAILURE;
    }
    // Sous Linux et Mac, ce programme garde aussi ses faux moteurs (`axolithe garde` dans Axolithe).
    processus::definir_gardien(std::env::current_exe().unwrap(), vec!["garde".into()]);
    let essais: [(&'static str, Futur); 16] = [
        ("poignee_progression_liberation_et_fermeture", || {
            Box::pin(poignee_progression_liberation_et_fermeture())
        }),
        ("une_creation_arretee_rend_la_carte_avant_de_repondre", || {
            Box::pin(une_creation_arretee_rend_la_carte_avant_de_repondre())
        }),
        ("les_echecs_au_demarrage_disent_leur_raison", || {
            Box::pin(les_echecs_au_demarrage_disent_leur_raison())
        }),
        ("fermer_pendant_la_poignee_arrete_le_demarrage", || {
            Box::pin(fermer_pendant_la_poignee_arrete_le_demarrage())
        }),
        ("une_bibliotheque_qui_ne_s_importe_pas_est_dite", || {
            Box::pin(une_bibliotheque_qui_ne_s_importe_pas_est_dite())
        }),
        ("une_demande_derriere_une_longue_attend_son_tour", || {
            Box::pin(une_demande_derriere_une_longue_attend_son_tour())
        }),
        ("un_film_occupe_le_moteur", || Box::pin(un_film_occupe_le_moteur())),
        ("une_demande_arretee_dans_la_file_la_quitte", || {
            Box::pin(une_demande_arretee_dans_la_file_la_quitte())
        }),
        ("ce_qui_attendait_va_au_moteur_qui_revient", || {
            Box::pin(ce_qui_attendait_va_au_moteur_qui_revient())
        }),
        ("la_fermeture_repond_a_tout", || Box::pin(la_fermeture_repond_a_tout())),
        ("arreter_le_moteur_arrete_ce_qu_il_a_lance", || {
            Box::pin(arreter_le_moteur_arrete_ce_qu_il_a_lance())
        }),
        ("la_creation_suivante_attend_que_la_carte_soit_rendue", || {
            Box::pin(la_creation_suivante_attend_que_la_carte_soit_rendue())
        }),
        ("sans_carte_nvidia_ni_sur_un_mac_rien_ne_s_installe", || {
            Box::pin(sans_carte_nvidia_ni_sur_un_mac_rien_ne_s_installe())
        }),
        ("nvidia_smi_trop_lent_au_lancement_est_redemande", || {
            Box::pin(nvidia_smi_trop_lent_au_lancement_est_redemande())
        }),
        ("une_autre_carte_choisie_pendant_le_demarrage", || {
            Box::pin(une_autre_carte_choisie_pendant_le_demarrage())
        }),
        (
            "sans_visual_c_le_lancement_ne_demande_rien_la_premiere_creation_une_fois",
            || Box::pin(sans_visual_c_le_lancement_ne_demande_rien_la_premiere_creation_une_fois()),
        ),
    ];
    jouer_les_essais(
        essais
            .into_iter()
            .map(|(nom, essai)| Essai::new(nom, move || jouer(nom, essai)))
            .collect(),
    )
}

/// Un essai sur son exécuteur, arrêté s'il dure plus que `ESSAI`.
fn jouer(nom: &str, essai: Futur) -> Result<(), String> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .thread_name(nom)
        .enable_all()
        .build()
        .unwrap();
    match runtime.block_on(async { tokio::time::timeout(ESSAI, tokio::spawn(essai())).await }) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(panique)) => Err(panique.to_string()),
        Err(_) => Err(format!("plus de {} s", ESSAI.as_secs())),
    }
}
