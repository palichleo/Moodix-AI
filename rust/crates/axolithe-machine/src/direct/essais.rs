//! Repris de tests/system-live.mjs.

use std::sync::atomic::{AtomicU64, Ordering};

use axolithe_essais::attendre_que;

use super::*;

#[test]
fn une_ligne_de_nvidia_smi() {
    assert_eq!(
        Value::Object(ligne_carte("9830, 12282, 4, 38.12, 46").unwrap()),
        json!({ "vramUsed": 9830u64 << 20, "vramTotal": 12282u64 << 20, "load": 4, "watts": 38.12, "temperature": 46 })
    );
    assert_eq!(ligne_carte("640, 12282, 1, [N/A], 34").unwrap()["watts"], Value::Null);
    assert!(ligne_carte("No devices were found").is_none());
    assert_eq!(
        [genre_memoire(34.0), genre_memoire(26.0), genre_memoire(0.0)],
        ["DDR5", "DDR4", ""]
    );
}

/// Les nvidia-smi lancés : leurs arguments et de quoi leur faire écrire une ligne.
type Envois = Arc<Mutex<Vec<(Vec<String>, mpsc::UnboundedSender<String>)>>>;

struct Faux {
    envois: Envois,
    heure: Arc<AtomicU64>,
    qui: Arc<Mutex<String>>,
}

fn direct(inactif: Duration, lire: Lire) -> (Arc<Direct>, Faux) {
    direct_avec(inactif, lire, true, RELECTURE)
}

fn direct_avec(inactif: Duration, lire: Lire, nvidia_smi: bool, relecture: Duration) -> (Arc<Direct>, Faux) {
    let envois: Envois = Arc::default();
    let heure = Arc::new(AtomicU64::new(1000));
    let qui = Arc::new(Mutex::new("ai".to_string()));
    let (e, h, q) = (envois.clone(), heure.clone(), qui.clone());
    let sources = Sources {
        qui: Box::new(move || q.lock().unwrap().clone()),
        carte: Box::new(|| None),
        lire,
        mesures: Arc::new(move |arguments| {
            let (envoi, reception) = mpsc::unbounded_channel();
            e.lock().unwrap().push((arguments, envoi));
            reception
        }),
        plateforme: "win32".into(),
        inactif,
        garde: 5 * 60_000,
        horloge: Arc::new(move || h.load(Ordering::SeqCst)),
        nvidia_smi_present: Arc::new(move || nvidia_smi),
        relecture,
    };
    (Direct::new(sources), Faux { envois, heure, qui })
}

fn rien() -> Lire {
    Arc::new(|_, _, _| Box::pin(async { String::new() }))
}

/// Le nvidia-smi lancé : ses arguments, et de quoi lui faire écrire une ligne.
async fn nvidia_smi_lance(faux: &Faux) -> (Vec<String>, mpsc::UnboundedSender<String>) {
    attendre_que("nvidia-smi lancé", async || {
        let envois = faux.envois.lock().unwrap();
        envois.first().cloned().ok_or(envois.len())
    })
    .await
}

/// Les mesures que la page reçoit, une fois qu'il y en a `combien`. Elle les redemande : elles continuent.
async fn mesures(direct: &Arc<Direct>, combien: usize) -> Vec<Value> {
    attendre_que("les mesures", async || {
        let mesures = direct.direct(0)["samples"].as_array().unwrap().clone();
        if mesures.len() == combien {
            Ok(mesures)
        } else {
            Err(json!(mesures))
        }
    })
    .await
}

#[tokio::test]
async fn mesure_seulement_quand_on_demande_et_s_arrete_apres_la_derniere_question() {
    // Assez long pour que les demandes de l'essai, à la suite, ne laissent jamais les mesures s'arrêter entre elles.
    let (direct, faux) = direct(Duration::from_secs(5), rien());
    assert!(!direct.en_cours());
    assert_eq!(direct.direct(0)["samples"], json!([]));
    let (arguments, envoi) = nvidia_smi_lance(&faux).await;
    assert_eq!(arguments[arguments.len() - 2..], ["-lms", "1000"]);
    envoi.send("9830, 12282, 4, 38, 46".into()).unwrap();
    mesures(&direct, 1).await;
    faux.heure.store(2000, Ordering::SeqCst);
    *faux.qui.lock().unwrap() = "creation".into();
    envoi.send("640, 12282, 1, 30, 40".into()).unwrap();
    let vus: Vec<(u64, String, f64)> = mesures(&direct, 2)
        .await
        .iter()
        .map(|e| {
            (
                e["at"].as_u64().unwrap(),
                e["who"].as_str().unwrap().to_string(),
                e["vramUsed"].as_f64().unwrap() / MIO,
            )
        })
        .collect();
    assert_eq!(vus, [(1000, "ai".into(), 9830.0), (2000, "creation".into(), 640.0)]);
    assert_eq!(direct.direct(1000)["samples"].as_array().unwrap().len(), 1);
    attendre_que("les mesures arrêtées", async || {
        if direct.en_cours() {
            Err("elles continuent")
        } else {
            Ok(())
        }
    })
    .await;
    assert!(envoi.is_closed(), "nvidia-smi arrêté");
    assert!(direct.verrou().echantillons.is_empty());
}

#[tokio::test]
async fn sans_carte_nvidia_la_memoire_de_l_ordinateur_seule() {
    let (direct, faux) = direct(Duration::from_secs(60), rien());
    direct.toucher();
    // nvidia-smi absent : le canal se ferme.
    drop(nvidia_smi_lance(&faux).await);
    faux.envois.lock().unwrap().clear();
    let premier = &mesures(&direct, 1).await[0];
    assert!(premier["ramTotal"].as_u64().unwrap() > 0 && premier.get("vramUsed").is_none());
    direct.ajouter(None);
    faux.heure.store(1000 + 6 * 60_000, Ordering::SeqCst);
    direct.ajouter(None);
    assert_eq!(
        direct.verrou().echantillons.len(),
        1,
        "après cinq minutes, une mesure part"
    );
    direct.arreter();
    assert!(!direct.en_cours());
}

fn lecteur(reponses: impl Fn(&str, &[String]) -> String + Send + Sync + 'static) -> (Lire, Arc<Mutex<Vec<String>>>) {
    let demandes: Arc<Mutex<Vec<String>>> = Arc::default();
    let d = demandes.clone();
    let reponses = Arc::new(reponses);
    (
        Arc::new(move |programme: String, arguments: Vec<String>, _| {
            d.lock().unwrap().push(format!("{programme} {}", arguments.join(" ")));
            let sortie = reponses(&programme, &arguments);
            Box::pin(async move { sortie })
        }),
        demandes,
    )
}

#[tokio::test]
async fn ce_qu_est_l_ordinateur_lu_une_fois() {
    let (lire, demandes) = lecteur(|programme, _| {
        if programme == "nvidia-smi" {
            "NVIDIA GeForce RTX 4070 SUPER, 12282, 621.40\n".into()
        } else {
            "{\"kind\":34,\"speed\":6000,\"rated\":6400,\"cores\":14,\"clock\":3500}\r\n".into()
        }
    });
    let (direct, _faux) = direct(Duration::from_secs(15), lire);
    let infos = direct.infos(None).await;
    assert_eq!(
        infos["gpu"],
        json!({ "name": "RTX 4070 SUPER", "memory": 12282u64 << 20, "driver": "621.40" })
    );
    assert_eq!(
        [&infos["ram"]["kind"], &infos["ram"]["speed"]],
        [&json!("DDR5"), &json!(6000)]
    );
    assert_eq!(
        [&infos["cpu"]["cores"], &infos["cpu"]["ghz"]],
        [&json!(14), &json!(3.5)]
    );
    assert_eq!(infos["disk"], Value::Null);
    direct.infos(None).await;
    let programmes: Vec<String> = demandes
        .lock()
        .unwrap()
        .iter()
        .map(|d| d.split(' ').next().unwrap().to_string())
        .collect();
    // Les champs complets n'ont rien donné de plus qu'une ligne : la première question suffit.
    assert_eq!(programmes, ["nvidia-smi", "powershell.exe"]);
}

#[tokio::test]
async fn chaque_carte_dans_l_ordre_de_nvidia_smi_ou_par_sa_place_avec_un_pilote_ancien() {
    let (lire, demandes) = lecteur(|programme, _| {
        if programme != "nvidia-smi" {
            return "{}".into();
        }
        "NVIDIA GeForce RTX 3090, 24576, 621.40, GPU-1a2b3c4d-0000-1111-2222-333344445555, 00000000:01:00.0, 8.6\r\nNVIDIA GeForce RTX 4070 SUPER, 12282, 621.40, GPU-9f8e7d6c-0000-1111-2222-333344445555, 00000000:02:00.0, 8.9\r\n".into()
    });
    let (direct, _faux) = direct(Duration::from_secs(15), lire);
    let infos = direct.infos(None).await;
    assert!(demandes.lock().unwrap()[0].contains("uuid,pci.bus_id,compute_cap"));
    assert_eq!(
        infos["gpu"],
        json!({ "name": "RTX 3090", "memory": 24576u64 << 20, "driver": "621.40" })
    );
    assert_eq!(
        infos["gpus"],
        json!([
            { "id": "GPU-1a2b3c4d-0000-1111-2222-333344445555", "name": "RTX 3090", "memory": 24576u64 << 20, "computeCap": 8.6 },
            { "id": "GPU-9f8e7d6c-0000-1111-2222-333344445555", "name": "RTX 4070 SUPER", "memory": 12282u64 << 20, "computeCap": 8.9 }
        ])
    );
    let (ancien, questions) = lecteur(|programme, arguments| {
        if programme != "nvidia-smi" || arguments[0].contains("uuid") {
            return String::new();
        }
        "NVIDIA GeForce RTX 2060, 6144, 456.71\nNVIDIA GeForce RTX 2060, 6144, 456.71\n".into()
    });
    let (cartes, _) = lire_cartes(&ancien).await;
    assert_eq!(questions.lock().unwrap().len(), 2);
    let vues: Vec<(String, String, Option<f64>)> = cartes.into_iter().map(|c| (c.id, c.name, c.compute_cap)).collect();
    assert_eq!(
        vues,
        [
            ("index:0".into(), "RTX 2060".into(), None),
            ("index:1".into(), "RTX 2060".into(), None)
        ]
    );
}

/// `RELECTURE` passe après un relevé raté.
async fn plus_tard(direct: &Direct) {
    let mut etat = direct.releve.lock().await;
    etat.rate = etat.rate.and_then(|quand| quand.checked_sub(RELECTURE));
}

/// nvidia-smi qui ne répond pas à temps au premier relevé : « aucune carte » n'est pas gardé pour la session, le
/// relevé est refait, au plus une fois par `relecture` ; réussi, il est gardé.
#[tokio::test]
async fn un_releve_rate_est_refait_plus_tard_un_releve_reussi_est_garde() {
    let repond = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let r = repond.clone();
    let (lire, demandes) = lecteur(move |programme, _| {
        if programme == "nvidia-smi" && r.load(Ordering::SeqCst) {
            "NVIDIA GeForce RTX 3090, 24576, 621.40, GPU-1a2b3c4d-0000-1111-2222-333344445555, 00000000:01:00.0, 8.6\n"
                .into()
        } else if programme == "nvidia-smi" {
            String::new()
        } else {
            "{}".into()
        }
    });
    let nvidia = || {
        demandes
            .lock()
            .unwrap()
            .iter()
            .filter(|d| d.starts_with("nvidia-smi"))
            .count()
    };
    let (direct, _faux) = direct_avec(Duration::from_secs(15), lire, true, RELECTURE);
    let rate = direct.releve().await;
    assert_eq!((rate.cartes.len(), rate.definitif), (0, false));
    // Les champs complets, puis ceux d'un pilote ancien : deux questions pour un relevé.
    assert_eq!(nvidia(), 2);
    // Redemandé tout de suite : pas de nvidia-smi de plus.
    assert!(direct.infos(None).await["gpus"].as_array().unwrap().is_empty());
    assert_eq!(nvidia(), 2);
    repond.store(true, Ordering::SeqCst);
    plus_tard(&direct).await;
    let reussi = direct.releve().await;
    assert_eq!((reussi.cartes.len(), reussi.definitif), (1, true));
    assert_eq!(nvidia(), 3);
    assert_eq!(direct.infos(None).await["gpu"]["name"], "RTX 3090");
    // Gardé pour la session : plus aucune question.
    repond.store(false, Ordering::SeqCst);
    plus_tard(&direct).await;
    assert_eq!(direct.cartes().await.len(), 1);
    assert_eq!(nvidia(), 3);
}

/// nvidia-smi absent (un ordinateur sans carte NVIDIA) : « aucune carte » est gardé, comme avant, sans le relancer.
/// Ce que Windows dit de ses barrettes, lu d'une autre façon ; rien sur une machine virtuelle qui n'en a pas.
#[cfg(windows)]
#[tokio::test]
async fn la_memoire_posee_est_celle_des_barrettes() {
    let dite = crate::commande::lire_systeme()(
        "powershell.exe".into(),
        [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-CimInstance Win32_PhysicalMemory | Measure-Object Capacity -Sum).Sum",
        ]
        .map(String::from)
        .to_vec(),
        Duration::from_secs(30),
    )
    .await;
    let installee = memoire_installee();
    assert!(installee >= memoire_vive().0);
    if let Some(barrettes) = dite.trim().parse::<u64>().ok().filter(|octets| *octets > 0) {
        assert_eq!(installee, barrettes);
    }
}

#[tokio::test]
async fn sans_nvidia_smi_aucune_carte_est_garde() {
    let (lire, demandes) = lecteur(|_, _| String::new());
    let (direct, _faux) = direct_avec(Duration::from_secs(15), lire, false, Duration::ZERO);
    assert_eq!(
        direct.releve().await,
        Releve {
            definitif: true,
            ..Releve::default()
        }
    );
    let avant = demandes.lock().unwrap().len();
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert!(direct.cartes().await.is_empty());
    assert_eq!(demandes.lock().unwrap().len(), avant);
}

#[test]
fn le_disque_des_modeles_et_ce_qu_ils_prennent() {
    let dossier = tempfile::tempdir().unwrap();
    std::fs::create_dir(dossier.path().join("LLMs")).unwrap();
    std::fs::write(dossier.path().join("LLMs").join("a.gguf"), [0u8; 100]).unwrap();
    std::fs::write(dossier.path().join("b.safetensors"), [0u8; 20]).unwrap();
    let vu = disque_des_modeles(dossier.path());
    assert_eq!(vu["models"], 120);
    assert!(vu["free"].as_u64().unwrap() > 0);
    // Un dossier pas encore fait : la place du disque où il sera.
    let futur = disque_des_modeles(&dossier.path().join("pas").join("encore"));
    assert_eq!(futur["models"], 0);
}
