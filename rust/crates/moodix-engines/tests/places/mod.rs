//! Le modèle ouvert avec plusieurs places, quand ses cartes en ont de reste ; avec une seule sinon, comme toujours.

use std::sync::Mutex;

use super::*;

pub fn essais() -> Vec<(&'static str, Futur)> {
    vec![
        ("plusieurs_places_dans_ce_qui_reste", || {
            plusieurs_places_dans_ce_qui_reste().boxed()
        }),
        ("plusieurs_places_sur_deux_cartes", || {
            plusieurs_places_sur_deux_cartes().boxed()
        }),
        ("une_seule_place_comme_toujours", || {
            une_seule_place_comme_toujours().boxed()
        }),
        ("les_places_cedent_avant_le_dflash", || {
            les_places_cedent_avant_le_dflash().boxed()
        }),
        ("une_carte_pleine_retire_les_places", || {
            une_carte_pleine_retire_les_places().boxed()
        }),
        ("un_moteur_tombe_avec_plusieurs_places", || {
            un_moteur_tombe_avec_plusieurs_places().boxed()
        }),
        ("seule_une_reponse_ecrite_seule_est_gardee", || {
            seule_une_reponse_ecrite_seule_est_gardee().boxed()
        }),
        ("une_conversation_est_gardee_a_sa_place_pendant_une_creation", || {
            une_conversation_est_gardee_a_sa_place_pendant_une_creation().boxed()
        }),
    ]
}

/// Ce qu'un moteur qui sait tenir plusieurs places dit de plus (l'aide de b13689).
const AIDE_PLACES: &str = "\n\
    -kvu,  --kv-unified, -no-kvu, --no-kv-unified\n\
    \x20                                       use single unified KV buffer shared across all sequences\n\
    --kv-unified-per-slot N                 context limit per parallel slot (default: unset, behavior unchanged).\n\
    --kv-unified-preempt, --no-kv-unified-preempt\n\
    \x20                                       when the unified KV cache is full, pause the newest request";

/// Un modèle de quatre couches, dont la conversation de 8 192 jetons prend 3 000 Mio en 8 bits, et 1 000 de plus par place ; son moteur
/// sait en tenir plusieurs. Compté à plusieurs places, ses tampons de calcul paraissent trop grands : ce sont ceux d'une.
fn lieu(nom: &str, plus: &Value) -> Lieu {
    let mut reglage = json!({
        "aide": format!("{}{}", faux::AIDE_DFLASH, AIDE_PLACES),
        "mesure": { "f16": ["CUDA0 7000 5647 300"], "q8_0": ["CUDA0 7000 3000 300"] },
        "mesurePlaces": { "f16": ["CUDA0 7000 11294 1100"], "q8_0": ["CUDA0 7000 6000 1100"] },
    });
    for (cle, valeur) in plus.as_object().unwrap() {
        reglage[cle] = valeur.clone();
    }
    let lieu = Lieu::new(nom, reglage).avec_fit_params();
    std::fs::write(&lieu.modele, faux::modele_et_son_dflash(2).0).unwrap();
    lieu
}

/// Son fichier DFLASH, demandé à chaque lancement : 160 Mio, et 128 de plus par place.
fn avec_dflash(lieu: &Lieu) -> Lancement {
    std::fs::write(lieu.dossier.join("dflash-modele.gguf"), faux::modele_et_son_dflash(2).1).unwrap();
    let mut lancement = lieu.lancement_entier();
    lancement.options.mtp = Mtp::Always;
    lancement
}

/// Une carte de 24 Go où il reste `reste` Mio une fois ce modèle posé avec ses tampons et les marges.
fn carte(reste: f64) -> Option<EtatCarte> {
    let (totale, libre) = (24_576.0, 10_300.0 + 256.0 + 24_576.0 / 20.0 + reste);
    Some(EtatCarte {
        totale: totale * MIO,
        libre: libre * MIO,
        prise: (totale - libre) * MIO,
    })
}

/// Ce que le faux a reçu, sans ce qui change à chaque lancement : le port et la clé.
fn reconnaissable(lance: &Value) -> String {
    let mut args: Vec<String> = serde_json::from_value(lance["args"].clone()).unwrap();
    for nom in ["--port", "--api-key"] {
        let rang = args.iter().position(|arg| arg == nom).unwrap();
        args.drain(rang..rang + 2);
    }
    args.join(" ")
}

/// Chaque lancement : ses places, et « + » quand il devine les mots suivants.
fn ouvertures(lieu: &Lieu) -> Vec<String> {
    let lances = lieu.lancements();
    lances
        .iter()
        .zip(lieu.devines())
        .map(|(lance, devine)| {
            let places = valeur_de(lance, "--parallel").unwrap();
            format!("{places}{}", if devine { "+" } else { "" })
        })
        .collect()
}

/// Ouvert puis fermé : ses places, et ce que le faux a reçu.
async fn ouvrir(lieu: &Lieu, carte: Option<EtatCarte>, lancement: Lancement) -> (u16, String) {
    let moteur = lieu.moteur_avec(carte);
    let contexte = lancement.contexte;
    assert_eq!(moteur.places(), 1, "pas encore ouvert");
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    let places = moteur.places();
    assert_eq!(moteur.contexte(), Some(contexte), "le contexte choisi, pas la réserve");
    moteur.arreter().await;
    assert_eq!(moteur.places(), 1, "fermé");
    (places, reconnaissable(&lieu.lancements().pop().unwrap()))
}

/// Autant de places que la carte en a de reste, le contexte choisi à chacune ; rien d'autre ne change au lancement.
async fn plusieurs_places_dans_ce_qui_reste() {
    // Le même moteur, qui ne saurait pas : ce que Moodix a toujours lancé.
    let ancien = lieu("places-ancien", &json!({ "aide": faux::AIDE_DFLASH }));
    let lieu = lieu("places", &json!({}));
    let cas = [
        (900.0, 1, 8192),
        (1100.0, 2, 16_384),
        (2100.0, 3, 24_576),
        (3100.0, 4, 32_768),
        (9000.0, 10, 81_920),
        (11_000.0, 11, 90_112),
    ];
    for (reste, attendues, reserve) in cas {
        let (places, args) = ouvrir(&lieu, carte(reste), lieu.lancement_entier()).await;
        assert_eq!(places, attendues, "{reste}");
        let (une, toujours) = ouvrir(&ancien, carte(reste), ancien.lancement_entier()).await;
        assert_eq!(une, 1);
        let mut attendu = toujours.replace(&*ancien.dossier.to_string_lossy(), &lieu.dossier.to_string_lossy());
        assert!(attendu.contains("--ctx-size 8192 --parallel 1 --jinja"), "{attendu}");
        if places > 1 {
            let plusieurs = format!(
                "--ctx-size {reserve} --parallel {places} --kv-unified --kv-unified-per-slot 8192 \
                 --no-cache-idle-slots --cache-ram 19384 --batch-size 512"
            );
            attendu = attendu.replace("--ctx-size 8192 --parallel 1", &plusieurs);
        }
        assert_eq!(args, attendu, "{reste}");
    }
    // Le compte à quatre places n'est demandé qu'au moteur qui sait en tenir plusieurs : en 16 bits et en 8.
    for (lieu, genres) in [(&lieu, 2), (&ancien, 0)] {
        let mesures = std::fs::read_to_string(lieu.dossier.join("mesures.jsonl")).unwrap();
        let a_quatre = |ligne: &&str| ligne.contains(r#""-c","32768""#) && ligne.contains(r#""--parallel","4""#);
        assert_eq!(mesures.lines().filter(a_quatre).count(), genres * cas.len());
    }
    // Son DFLASH passe avant elles, et il y en a une de moins quand il prend ce qui restait.
    let lancement = avec_dflash(&lieu);
    for (reste, attendues) in [(200.0, 1), (3100.0, 3), (9000.0, 8)] {
        let (places, args) = ouvrir(&lieu, carte(reste), lancement.clone()).await;
        assert_eq!((places, args.contains("--spec-type")), (attendues, true), "{reste}");
    }
    plus_rien(&lieu);
    plus_rien(&ancien);
}

/// Sur deux cartes, chacune tient sa part de la réserve : les couches se partagent en la comptant. Elles gardent les
/// grandes bouchées de lecture. Trop petites pour le modèle entier : une place.
async fn plusieurs_places_sur_deux_cartes() {
    let reglage = json!({
        "version": "version: 13689 (faux)",
        "aide": format!("{RESERVE}{}", AIDE_PLACES),
        "mesure": {
            "f16": ["CUDA0 13000 6024 500", "CUDA1 7000 3012 500"],
            "q8_0": ["CUDA0 13000 3200 500", "CUDA1 7000 1600 500"],
        },
        "mesurePlaces": {
            "f16": ["CUDA0 13000 8282 500", "CUDA1 7000 4141 500"],
            "q8_0": ["CUDA0 13000 4400 500", "CUDA1 7000 2200 500"],
        },
    });
    for (petite, attendues) in [(12_282.0, 9), (4000.0, 1)] {
        let lieu = lieu("places-deux", &reglage);
        let deux = Peripheriques {
            cpu: false,
            cards: vec![RTX4070.into(), RTX3090.into()],
            env: Vec::new(),
            card: None,
            several: true,
        };
        let moteur = Moteur::new(Options {
            cartes: Some(Arc::new(move || {
                let deux = deux.clone();
                Box::pin(async move { Some(deux) }) as BoxFuture<'static, _>
            })),
            lire_carte: Arc::new(move |carte: Option<String>| {
                let grande = carte.as_deref() == Some(RTX3090);
                let (totale, libre) = if grande {
                    (24_576.0, 22_800.0)
                } else {
                    (petite, petite - 1282.0)
                };
                Box::pin(async move {
                    Some(EtatCarte {
                        totale: totale * MIO,
                        libre: libre * MIO,
                        prise: (totale - libre) * MIO,
                    })
                })
            }),
            lire_memoire: Arc::new(|| Memoire {
                totale: 64.0 * GIO,
                libre: 48.0 * GIO,
            }),
            ..systeme()
        });
        let mut lancement = lieu.lancement_entier();
        lancement.modele = qwen4(&lieu.dossier).to_string_lossy().into_owned();
        lancement.contexte = 131_072;
        moteur.demarrer(lancement).await.unwrap();
        pret(&moteur).await;
        let lance = lieu.lancements().pop().unwrap();
        let args = arguments_de(&lance);
        assert_eq!(moteur.places(), attendues, "{args}");
        assert_eq!(moteur.pose().unwrap().entier, attendues > 1, "{args}");
        assert!(!args.contains("--batch-size"), "{args}");
        if attendues > 1 {
            assert!(
                args.contains(
                    "--parallel 9 --kv-unified --kv-unified-per-slot 131072 --no-cache-idle-slots --cache-ram 37568 --jinja"
                ),
                "{args}"
            );
            assert_eq!(valeur_de(&lance, "--ctx-size").as_deref(), Some("262144"));
            let split = valeur_de(&lance, "--tensor-split").unwrap();
            let couches: u32 = split.split(',').map(|n| n.parse::<u32>().unwrap()).sum();
            assert_eq!(couches, 42, "{split}");
        } else {
            assert!(
                args.contains("--ctx-size 131072 --n-gpu-layers 999 --parallel 1 --jinja"),
                "{args}"
            );
        }
        moteur.arreter().await;
        plus_rien(&lieu);
    }
}

/// Une place, et la ligne de lancement de toujours : un moteur à qui il manque une option ou qui ne compte pas, une part du
/// modèle au processeur, une carte que personne n'a mesurée, des couches choisies à la main, le processeur seul, la dictée
/// et la voix.
async fn une_seule_place_comme_toujours() {
    type Changer = fn(&mut Lancement);
    let sans = |option: &str| {
        let aide = AIDE_PLACES.replace(option, "--autre");
        json!({ "aide": format!("{}{aide}", faux::AIDE_DFLASH) })
    };
    let rien = || json!({});
    let tel_quel: Changer = |_| ();
    let cas: [(&str, Value, Option<EtatCarte>, Changer); 8] = [
        ("sans-plafond", sans("--kv-unified-per-slot"), carte(9000.0), tel_quel),
        ("sans-pause", sans("--kv-unified-preempt"), carte(9000.0), tel_quel),
        (
            "ne-compte-pas",
            json!({ "mesurePlaces": null }),
            carte(9000.0),
            tel_quel,
        ),
        ("trop-gros", rien(), carte(-4000.0), tel_quel),
        ("pas-mesuree", rien(), None, tel_quel),
        ("a-la-main", rien(), carte(9000.0), |lancement| {
            lancement.couches_gpu = 3
        }),
        ("processeur", rien(), carte(9000.0), |lancement| {
            lancement.couches_gpu = 0
        }),
        ("dictee", rien(), carte(9000.0), |lancement| lancement.chat = false),
    ];
    for (nom, plus, carte, changer) in cas {
        let lieu = lieu(nom, &plus);
        let mut lancement = lieu.lancement_entier();
        changer(&mut lancement);
        let (places, args) = ouvrir(&lieu, carte, lancement).await;
        assert_eq!(places, 1, "{nom}");
        assert!(args.contains("--ctx-size 8192 "), "{nom} : {args}");
        assert!(args.contains(" --parallel 1 --jinja "), "{nom} : {args}");
        assert!(
            !args.contains("--kv-unified") && !args.contains("--batch-size"),
            "{nom} : {args}"
        );
        plus_rien(&lieu);
    }
}

/// Le moteur ne s'ouvre pas avec plusieurs places : rouvert avec une, son DFLASH gardé, et ce réglage s'en souvient. La
/// mémoire qui manque a droit à un second essai. Le DFLASH ne s'ouvre pas non plus : il part après elles.
async fn les_places_cedent_avant_le_dflash() {
    let cas = [
        (
            "places-refusees",
            json!({ "refusePlaces": true }),
            &["8+", "1+", "1+", "1+"][..],
        ),
        (
            "places-sans-memoire",
            json!({ "refusePlaces": "memoire" }),
            &["8+", "1+", "8+", "1+", "1+"],
        ),
        // Sans lui, ce n'est plus la même ouverture : elles y ont droit à leur essai.
        (
            "places-et-dflash",
            json!({ "refusePlaces": true, "refuseMtp": true }),
            &["8+", "1+", "1", "10", "1", "1"],
        ),
    ];
    for (nom, plus, attendues) in cas {
        let lieu = lieu(nom, &plus);
        let lancement = avec_dflash(&lieu);
        for _ in 0..3 {
            let (places, args) = ouvrir(&lieu, carte(9000.0), lancement.clone()).await;
            assert_eq!(places, 1, "{nom}");
            assert!(args.contains("--ctx-size 8192 --parallel 1 --jinja"), "{nom} : {args}");
        }
        assert_eq!(ouvertures(&lieu), attendues, "{nom}");
        plus_rien(&lieu);
    }
}

/// La carte a débordé avec plusieurs places : elles s'en vont dès la première fois, et la marge du modèle n'a pas bougé. À une
/// seule, elle déborde encore : c'est lui qui laisse plus de place, comme toujours.
async fn une_carte_pleine_retire_les_places() {
    let lieu = lieu("places-pleine", &json!({}));
    for (places, notes) in [(10, (2, 0)), (1, (2, 1))] {
        let lances = lieu.dossier.join("lancements.jsonl");
        let ouvertures = move || std::fs::read_to_string(&lances).map_or(0, |lances| lances.lines().count());
        let deja = ouvertures();
        let moteur = Moteur::new(Options {
            // Libre avant l'ouverture, pleine après.
            lire_carte: Arc::new(move |_| {
                let avant = ouvertures() == deja;
                let vue = carte(if avant { 9000.0 } else { -11_700.0 });
                Box::pin(async move { vue })
            }),
            constats: Arc::new(Constats::new(Some(lieu.dossier.join("moteur-constats.json")))),
            ..systeme()
        });
        moteur.demarrer(lieu.lancement_entier()).await.unwrap();
        pret(&moteur).await;
        assert_eq!(moteur.places(), places);
        attendre_l_avis(&moteur, |avis| avis.contains("pleine")).await;
        attendre_vu("la carte pleine notée", || {
            let constats = constats(&lieu);
            let somme = |quoi: &str| -> u64 { constats.iter().filter_map(|constat| constat[quoi].as_u64()).sum() };
            let vues = (somme("refus"), somme("crans"));
            if vues == notes {
                Ok(())
            } else {
                Err(format!("{vues:?}"))
            }
        })
        .await;
        moteur.arreter().await;
    }
    plus_rien(&lieu);
}

/// Une demande à cette place ; ce qui est rendu s'écrit encore.
async fn poser(moteur: &Moteur, contenu: &str, place: u16) -> reqwest::Response {
    let adresse = moteur.adresse().unwrap();
    let corps = json!({ "messages": [{ "role": "user", "content": contenu }], "stream": true, "id_slot": place });
    let demande = moteur
        .client()
        .unwrap()
        .post(format!("{}/v1/chat/completions", adresse.base))
        .bearer_auth(&adresse.cle)
        .body(corps.to_string());
    demande.send().await.unwrap()
}

/// Attend que `nombre` réponses soient finies, d'après le journal du moteur : leurs vitesses sont alors comptées.
async fn finies(moteur: &Moteur, nombre: usize) {
    attendre_vu("les réponses finies", || {
        let journal = moteur.journal();
        let finies = journal.iter().filter(|ligne| ligne.contains("release: id")).count();
        if finies == nombre {
            Ok(())
        } else {
            Err(format!("{finies} {journal:?}"))
        }
    })
    .await;
}

/// Il tombe pendant deux réponses : toutes deux sont à refaire, même si la première l'a déjà rouvert. Il se rouvre avec une
/// seule place, et son DFLASH ; tombé encore, c'est lui qui part.
async fn un_moteur_tombe_avec_plusieurs_places() {
    let lieu = lieu("places-tombe", &json!({ "chargement": 500 }));
    let lancement = avec_dflash(&lieu);
    let moteur = lieu.moteur_avec(carte(9000.0));
    for places in [8, 1] {
        moteur.demarrer(lancement.clone()).await.unwrap();
        pret(&moteur).await;
        assert_eq!(moteur.places(), places);
        let autre = poser(&moteur, "lent", places - 1).await;
        let _ = poser(&moteur, "devine", 0).await.bytes().await;
        assert!(autre.bytes().await.is_err(), "coupée");
        assert!(moteur.tombe_en_devinant().await);
        // La première réponse le rouvre ; l'autre demande un instant après si elle est à refaire.
        attendre_etat(&moteur, |etat| etat == EtatModele::Error).await;
        moteur.demarrer(lancement.clone()).await.unwrap();
        assert!(moteur.tombe_en_devinant().await);
        pret(&moteur).await;
        assert!(!moteur.tombe_en_devinant().await, "rouvert : plus rien à refaire");
        moteur.arreter().await;
    }
    assert_eq!(ouvertures(&lieu)[..3], ["8+", "1+", "1+"]);
    assert_eq!(lieu.devines(), [true, true, true, false]);
    plus_rien(&lieu);
}

/// Deux réponses qui se croisent n'apprennent rien des vitesses ; une réponse seule, si.
async fn seule_une_reponse_ecrite_seule_est_gardee() {
    let lieu = lieu("places-vitesses", &json!({}));
    let moteur = lieu.moteur_avec(carte(9000.0));
    moteur.demarrer(lieu.lancement_entier()).await.unwrap();
    pret(&moteur).await;
    let gardees = || -> Vec<Value> {
        let constats = constats(&lieu);
        let gardees = constats.iter().filter_map(|constat| constat["reponses"].as_array());
        gardees.flatten().cloned().collect()
    };
    // Une longue sur la place 1, une courte à côté d'elle, puis la longue lâchée.
    let longue = poser(&moteur, "lent", 1).await;
    poser(&moteur, "bonjour", 0).await.bytes().await.unwrap();
    finies(&moteur, 1).await;
    drop(longue);
    finies(&moteur, 2).await;
    assert_eq!(gardees(), Vec::<Value>::new());
    poser(&moteur, "bonjour", 2).await.bytes().await.unwrap();
    finies(&moteur, 3).await;
    assert_eq!(gardees(), [json!([1000.0, 0.5, 400.0, 4.0])]);
    moteur.arreter().await;
    plus_rien(&lieu);
}

/// Une création prend la carte : la conversation gardée est celle de la place dite. Une réponse à une autre place n'y change
/// rien ; à celle-là, rien n'est gardé. Rouvert, le modèle la reprend à sa place, et dit que les autres sont vides ; à la 0
/// s'il n'a plus autant de places, et il ne reconnaît alors personne.
async fn une_conversation_est_gardee_a_sa_place_pendant_une_creation() {
    let notes = |lieu: &Lieu| -> Vec<Value> {
        let journal = std::fs::read_to_string(lieu.dossier.join("slots.jsonl")).unwrap_or_default();
        let notes = journal
            .lines()
            .map(|ligne| serde_json::from_str::<Value>(ligne).unwrap());
        notes.map(|note| json!([note["action"], note["place"]])).collect()
    };
    // La place gardée, celle qui répond encore, ce qui reste sur la carte au retour ; où elle est rendue, et ce qu'il en dit.
    let cas = [
        (2, 0, 9000.0, Some((2, Some(2)))),
        (0, 2, 9000.0, Some((0, Some(0)))),
        (2, 0, -2965.0, Some((0, None))),
        (2, 2, 9000.0, None),
    ];
    for (place, occupee, reste, attendu) in cas {
        let reglage = json!({
            "aide": format!("{}{}\n--slot-save-path PATH   path to save slot kv cache", faux::AIDE_DFLASH, AIDE_PLACES),
            "mesure": { "f16": ["CUDA0 7000 56 300"], "q8_0": ["CUDA0 7000 30 300"] },
            "mesurePlaces": { "f16": ["CUDA0 7000 113 300"], "q8_0": ["CUDA0 7000 60 300"] },
            "jetons": 5000,
        });
        let lieu = lieu("places-reprise", &reglage);
        let (libre, dites) = (Arc::new(Mutex::new(9000.0)), Arc::new(Mutex::new(Vec::new())));
        let moteur = Moteur::new(Options {
            lire_carte: Arc::new({
                let libre = libre.clone();
                move |_| {
                    let vue = carte(*libre.lock().unwrap());
                    Box::pin(async move { vue })
                }
            }),
            places_vides: Some(Arc::new({
                let dites = dites.clone();
                move |sauf| dites.lock().unwrap().push(sauf)
            })),
            constats: Arc::new(Constats::new(Some(lieu.dossier.join("moteur-constats.json")))),
            reprise: Some(lieu.dossier.join("gardee")),
            ..systeme()
        });
        moteur.demarrer(lieu.lancement_entier()).await.unwrap();
        pret(&moteur).await;
        // Écrite seule, elle dit à quelle vitesse il lit : tout relire prendrait 2,5 s.
        poser(&moteur, "bonjour", place).await.bytes().await.unwrap();
        finies(&moteur, 1).await;
        let autre = poser(&moteur, "lent", occupee).await;
        moteur.ceder(Some(place)).await;
        drop(autre);
        *libre.lock().unwrap() = reste;
        moteur.demarrer(lieu.lancement_entier()).await.unwrap();
        pret(&moteur).await;
        let (rendue, dite) = attendu.unzip();
        let attendues = rendue.map_or(vec![], |rendue| {
            vec![json!(["save", place]), json!(["restore", rendue])]
        });
        assert_eq!(notes(&lieu), attendues, "place {place}, occupée : {occupee}");
        assert_eq!(*dites.lock().unwrap(), [None, dite.flatten()]);
        moteur.arreter().await;
        plus_rien(&lieu);
    }
}
