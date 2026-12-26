//! Les comptes de création, OpenRouter et Runware, contre de faux services qui imitent les réponses documentées et le
//! catalogue public (tests/fixtures/cloud-*-catalog.json) : ce que chaque modèle prend, son prix, le corps envoyé,
//! le suivi, les refus dits en français. Jamais essayés avec une vraie clé (tests/cloud-providers.mjs, et une part de
//! tests/cloud-review*.mjs).

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "des essais : un échec fait tomber l'essai"
)]

mod faux_cloud;

use axolithe_core::{Annulation, Code};
use axolithe_create::distant::modele::{Compte, Demande, Fichier, Media, ModeleDistant, Role, Verbe};
use axolithe_create::distant::service::{Envoye, Panne, Rendu, Suivi};
use axolithe_create::distant::{openrouter, runware, table};
use serde_json::{Map, Value, json};

fn demande(prompt: &str, secondes: Option<f64>, entrees: &[(Role, usize)]) -> Demande {
    Demande {
        verbe: Verbe::CreerVideo,
        prompt: prompt.into(),
        secondes,
        resolution: None,
        format: None,
        graine: None,
        son: true,
        entrees: entrees.to_vec(),
    }
}

fn presque(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-6
}

fn de<'a>(modeles: &'a [ModeleDistant], id: &str) -> Option<&'a ModeleDistant> {
    modeles.iter().find(|modele| modele.modele == id)
}

#[tokio::test]
async fn openrouter_le_catalogue_relu_dit_ce_que_chaque_modele_prend_et_son_prix() {
    let faux = faux_cloud::openrouter(1).await;
    let modeles = openrouter::catalogue(&faux.base, &["bytedance-seed/seedream-5-5".into()]).await;
    let seedance = de(&modeles, "bytedance/seedance-2.0-mini").unwrap();
    let usage = seedance.usage(Verbe::CreerVideo).unwrap();
    assert_eq!(usage.roles, vec![(Role::StartImage, 1), (Role::EndImage, 1)]);
    let durees = usage.durees.as_ref().unwrap();
    assert_eq!((durees.min, durees.max), (4.0, 15.0));
    assert_eq!(seedance.vraies_personnes, Some(false));
    assert!(!usage.video_de_l_ordinateur);
    assert!(seedance.limites.iter().any(|limite| limite.contains("vraie personne")));
    // Une retouche de vidéo seule (Aleph), sans durée à choisir : aucun verbe d'Axolithe ne la demande.
    assert!(de(&modeles, "runway/aleph-2").is_none());
    assert_eq!(
        de(&modeles, "x-ai/grok-imagine-video-1.5-lite")
            .unwrap()
            .usage(Verbe::CreerVideo)
            .unwrap()
            .roles,
        vec![(Role::StartImage, 1)]
    );
    // Images : Seedream prend jusqu'à dix images ; K3 Edit ne fait que retoucher.
    let seedream = de(&modeles, "bytedance-seed/seedream-5-5").unwrap();
    assert_eq!(
        seedream.usage(Verbe::CreerImage).unwrap().roles,
        vec![(Role::Source, 1), (Role::Reference, 9)]
    );
    assert_eq!(
        de(&modeles, "krea/k3-edit")
            .unwrap()
            .usage(Verbe::CreerImage)
            .unwrap()
            .besoins,
        vec![Role::Source]
    );
    // Un son facturé à la seconde (Seed Audio) ; une voix facturée au caractère n'en est pas un.
    assert_eq!(
        de(&modeles, "bytedance-seed/seed-audio-1-5").unwrap().media,
        Media::Audio
    );
    assert!(de(&modeles, "openai/gpt-x").is_none());
    // Les prix, d'après le catalogue (formules de la documentation).
    let mut cadree = demande("", Some(5.0), &[]);
    cadree.format = Some("16:9".into());
    let prix = openrouter::estimer(seedance, &cadree).unwrap();
    assert!(presque(prix.usd, 0.378), "{}", prix.usd); // 1280 × 720 × 5 × 24 / 1024 jetons × 3,5 $/M
    let veo = openrouter::estimer(
        de(&modeles, "google/veo-3.1-lite").unwrap(),
        &demande("", Some(8.0), &[]),
    )
    .unwrap();
    assert!(presque(veo.usd, 0.4), "{}", veo.usd);
    let hailuo = openrouter::estimer(de(&modeles, "minimax/hailuo-3").unwrap(), &demande("", Some(5.0), &[])).unwrap();
    assert!(presque(hailuo.usd, 0.65), "{}", hailuo.usd);
    // 0,035 $ (la variante « high_resolution », la plus chère) + 0,008 $ par image donnée.
    let image = openrouter::estimer(seedream, &demande("", None, &[(Role::Source, 1)])).unwrap();
    assert!(presque(image.usd, 0.043), "{}", image.usd);
    // Prix inconnu avant : jamais proposé.
    assert!(openrouter::estimer(de(&modeles, "krea/k3-edit").unwrap(), &demande("", None, &[])).is_none());
    let son = openrouter::estimer(
        de(&modeles, "bytedance-seed/seed-audio-1-5").unwrap(),
        &demande("", None, &[]),
    )
    .unwrap();
    assert!(son.max);
    assert!(presque(son.usd, 0.9));
    // Le catalogue se lit sans clé.
    assert!(
        faux.recues()
            .iter()
            .filter(|recue| recue.chemin.ends_with("/models"))
            .all(|recue| recue.auth.is_none())
    );
}

#[tokio::test]
async fn openrouter_une_video_envoyee_suivie_recuperee_la_cle_ne_va_que_chez_openrouter() {
    let faux = faux_cloud::openrouter(2).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let modeles = openrouter::catalogue(&faux.base, &[]).await;
    let seedance = de(&modeles, "bytedance/seedance-2.0-mini").unwrap();
    let mut requete = demande("a fox", Some(5.0), &[(Role::StartImage, 1)]);
    requete.format = Some("16:9".into());
    let fichiers = vec![(
        Role::StartImage,
        vec![Fichier {
            octets: faux_cloud::png(),
            mime: "image/png".into(),
        }],
    )];
    let corps = openrouter::corps(seedance, &requete, &fichiers, "deny");
    let envoye = openrouter::envoyer("sk-or-test", &faux.base, seedance, corps, false, &Annulation::new())
        .await
        .unwrap();
    let Envoye::Travail { id, suivi } = envoye else {
        panic!("un travail attendu")
    };
    assert_eq!(id, "gen-vid-1");
    let envoi = faux
        .recues()
        .into_iter()
        .find(|recue| recue.chemin == "/api/v1/videos")
        .unwrap();
    assert_eq!(envoi.corps["model"], json!("bytedance/seedance-2.0-mini"));
    assert_eq!(envoi.corps["duration"], json!(5));
    assert_eq!(envoi.corps["resolution"], json!("720p"));
    assert_eq!(envoi.corps["frame_images"][0]["frame_type"], json!("first_frame"));
    assert!(
        envoi.corps["frame_images"][0]["image_url"]["url"]
            .as_str()
            .unwrap()
            .starts_with("data:image/png;base64,")
    );
    assert_eq!(envoi.corps["provider"]["data_collection"], json!("deny"));
    assert_eq!(
        envoi.entetes.get("x-openrouter-app-visibility").map(String::as_str),
        Some("hidden")
    );
    assert_eq!(envoi.entetes.get("user-agent").map(String::as_str), Some("Axolithe"));
    let suivre = |id: &str, suivi: &str| {
        let (id, suivi, base, dossier) = (
            id.to_owned(),
            suivi.to_owned(),
            faux.base.clone(),
            dossier.path().to_owned(),
        );
        async move { openrouter::suivre("sk-or-test", &base, &id, &suivi, &dossier, &Annulation::new()).await }
    };
    assert!(matches!(suivre(&id, &suivi).await.unwrap(), Suivi::EnCours { .. }));
    assert!(matches!(
        suivre(&id, &suivi).await.unwrap(),
        Suivi::EnCours {
            progression: Some(40.0)
        }
    ));
    let Suivi::Fait(fait) = suivre(&id, &suivi).await.unwrap() else {
        panic!("faite")
    };
    assert_eq!(fait.cout, Some(0.37));
    let Rendu::Chemin(chemin) = &fait.fichiers[0].rendu else {
        panic!("un fichier écrit")
    };
    assert_eq!(std::fs::read(chemin).unwrap(), faux_cloud::mp4());
    assert_eq!(fait.fichiers[0].mime, "video/mp4");
    // Une adresse de suivi ailleurs qu'OpenRouter : remplacée par la sienne, la clé n'y part pas.
    let avant = faux.recues().len();
    suivre(&id, "http://evil.example/x").await.unwrap();
    assert_eq!(faux.recues().len(), avant + 2);
    assert!(
        faux.recues()
            .iter()
            .filter_map(|recue| recue.auth.as_deref())
            .all(|auth| auth == "Bearer sk-or-test")
    );
}

#[tokio::test]
async fn openrouter_une_image_et_un_son_reviennent_tout_de_suite_les_depenses_se_lisent() {
    let faux = faux_cloud::openrouter(1).await;
    let modeles = openrouter::catalogue(&faux.base, &["bytedance-seed/seedream-5-5".into()]).await;
    let seedream = de(&modeles, "bytedance-seed/seedream-5-5").unwrap();
    let mut requete = demande("a fox", None, &[]);
    requete.verbe = Verbe::CreerImage;
    let corps = openrouter::corps(seedream, &requete, &Vec::new(), "deny");
    assert_eq!(
        corps,
        json!({ "model": "bytedance-seed/seedream-5-5", "prompt": "a fox", "n": 1, "response_format": "b64_json", "provider": { "data_collection": "deny" } })
    );
    let Envoye::Fait(image) = openrouter::envoyer("sk-or-test", &faux.base, seedream, corps, true, &Annulation::new())
        .await
        .unwrap()
    else {
        panic!("faite tout de suite")
    };
    assert_eq!(image.fichiers[0].rendu, Rendu::Octets(faux_cloud::png()));
    assert_eq!(image.cout, Some(0.028));
    // Visible dans les classements : l'en-tête n'est pas envoyé.
    assert!(
        !faux
            .recues()
            .last()
            .unwrap()
            .entetes
            .contains_key("x-openrouter-app-visibility")
    );
    let audio = de(&modeles, "bytedance-seed/seed-audio-1-5").unwrap();
    let mut pluie = demande("rain on a tin roof", None, &[]);
    pluie.verbe = Verbe::CreerSon;
    let corps = openrouter::corps(audio, &pluie, &Vec::new(), "deny");
    // `wav` n'est accepté que par Gemini TTS : le son part en mp3.
    assert_eq!(corps["response_format"], json!("mp3"));
    let Envoye::Fait(son) = openrouter::envoyer("sk-or-test", &faux.base, audio, corps, false, &Annulation::new())
        .await
        .unwrap()
    else {
        panic!("fait tout de suite")
    };
    assert_eq!(son.fichiers[0].rendu, Rendu::Octets(faux_cloud::wav()));
    let depenses = openrouter::depenses("sk-or-test", &faux.base).await.unwrap();
    // L'étiquette de la clé reconnaît le compte (lot 286).
    assert_eq!(
        depenses,
        json!({ "label": "sk-or-v1-abc...789", "limitRemaining": null, "limit": null, "today": 0.4, "week": 0.9, "month": 1.2 })
    );
    // Une étiquette qui redirait la clé entière ne se rend pas.
    let redite = openrouter::depenses("sk-or-redite", &faux.base).await.unwrap();
    assert_eq!(redite["label"], Value::Null);
}

#[tokio::test]
async fn openrouter_refus_credit_panne_et_tache_ratee_dits_en_francais() {
    let faux = faux_cloud::openrouter(0).await;
    let modeles = openrouter::catalogue(&faux.base, &[]).await;
    let seedance = de(&modeles, "bytedance/seedance-2.0-mini").unwrap();
    let essai = |prompt: &str, cle: &str| {
        let corps = openrouter::corps(seedance, &demande(prompt, Some(5.0), &[]), &Vec::new(), "deny");
        let (cle, base, seedance) = (cle.to_owned(), faux.base.clone(), seedance.clone());
        async move {
            match openrouter::envoyer(&cle, &base, &seedance, corps, false, &Annulation::new()).await {
                Ok(_) => None,
                Err(panne) => Some(openrouter::echec(&panne, "Seedance 2.0 Mini")),
            }
        }
    };
    let credit = essai("CREDIT", "sk-or-test").await.unwrap();
    assert!(
        credit
            .probleme
            .texte()
            .starts_with("Crédit insuffisant sur le compte OpenRouter")
    );
    assert_eq!(
        essai("PERSON", "sk-or-test").await.unwrap().probleme.texte(),
        "Seedance 2.0 Mini refuse les images qui peuvent montrer une vraie personne."
    );
    let panne = essai("BOOM", "sk-or-test").await.unwrap();
    assert!(panne.parti);
    assert!(panne.probleme.texte().contains("a pu partir"));
    assert!(
        essai("x", "wrong")
            .await
            .unwrap()
            .probleme
            .texte()
            .contains("clé du compte OpenRouter est refusée")
    );
    // Une connexion coupée après l'envoi : « a pu partir ».
    let coupee = essai("HANG", "sk-or-test").await.unwrap();
    assert!(coupee.parti);
    assert!(coupee.probleme.texte().contains("a pu partir et être facturée"));
    let corps = openrouter::corps(seedance, &demande("FAIL", Some(5.0), &[]), &Vec::new(), "deny");
    let Envoye::Travail { id, .. } =
        openrouter::envoyer("sk-or-test", &faux.base, seedance, corps, false, &Annulation::new())
            .await
            .unwrap()
    else {
        panic!("un travail")
    };
    let dossier = axolithe_essais::dossier().unwrap();
    let Suivi::Rate(rate) = openrouter::suivre("sk-or-test", &faux.base, &id, "", dossier.path(), &Annulation::new())
        .await
        .unwrap()
    else {
        panic!("ratée")
    };
    assert!(rate.texte().contains("Content blocked"));
    // Jamais connecté : « injoignable », rien n'est parti.
    let injoignable = openrouter::echec(
        &Panne::Service(axolithe_net::service::ErreurService::JamaisParti("refusée".into())),
        "X",
    );
    assert!(!injoignable.parti);
    assert_eq!(injoignable.probleme.code, Code::CloudServiceInjoignable);
}

#[tokio::test]
async fn openrouter_l_adresse_regionale_et_le_prix_des_images() {
    let base = "https://openrouter.ai/api/v1";
    assert!(openrouter::adresse_openrouter(
        "https://eu.openrouter.ai/api/v1/videos/x",
        base
    ));
    assert!(!openrouter::adresse_openrouter(
        "http://eu.openrouter.ai/api/v1/videos/x",
        base
    ));
    assert!(!openrouter::adresse_openrouter(
        "https://openrouter.ai.evil.example/x",
        base
    ));
    let image = |tarifs: Value, references: usize| {
        let modele = openrouter::image(&json!({ "id": "x", "name": "X" }), Some(tarifs.as_array().unwrap()));
        let mut requete = demande("", None, &[(Role::Reference, references)]);
        requete.verbe = Verbe::CreerImage;
        openrouter::estimer(&modele, &requete)
    };
    let tarifs = json!([
        { "pricing": [{ "billable": "output_image", "unit": "image", "cost_usd": 0.02 }] },
        { "pricing": [
            { "billable": "output_image", "unit": "image", "cost_usd": 0.03 },
            { "billable": "input_reference", "unit": "image", "cost_usd": 0.01 }
        ] }
    ]);
    assert!(presque(image(tarifs, 2).unwrap().usd, 0.05));
    let megapixel = json!([{ "pricing": [{ "billable": "output_image", "unit": "megapixel", "cost_usd": 0.01 }] }]);
    assert!(image(megapixel, 0).is_none());
}

#[tokio::test]
async fn runware_catalogue_public_modes_du_schema_prix_tache_suivie_fichier_sans_la_cle() {
    let faux = faux_cloud::runware(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let modeles = runware::catalogue(
        &faux.base_catalogue,
        &["bytedance:seedance@2.0-mini".into(), "bytedance:seedream@5.5".into()],
    )
    .await;
    let seedance = de(&modeles, "bytedance:seedance@2.0-mini").unwrap();
    let usage = seedance.usage(Verbe::CreerVideo).unwrap();
    assert_eq!(
        usage.roles,
        vec![(Role::StartImage, 1), (Role::EndImage, 1), (Role::Reference, 9)]
    );
    assert_eq!(
        usage.apart,
        vec![vec![Role::StartImage, Role::EndImage], vec![Role::Reference]]
    );
    let durees = usage.durees.as_ref().unwrap();
    assert_eq!((durees.min, durees.max, durees.liste.clone()), (4.0, 15.0, None));
    let mut requete = demande("", Some(5.0), &[]);
    requete.resolution = Some("720p".into());
    // 0,08168 $/s en 720p × 5 s (et non 0,03798 $/s, le tarif 480p).
    assert!(presque(runware::estimer(seedance, &requete).unwrap().usd, 0.4084));
    // Sans son schéma (non détaillé), un modèle de l'index n'a pas de prix : jamais proposé.
    let veo = de(&modeles, "google:veo@3.1-lite").unwrap();
    assert!(runware::estimer(veo, &demande("", Some(4.0), &[])).is_none());
    // Le même Seedance par OpenRouter et par Runware : une seule entrée de la table, deux comptes.
    let mut par_openrouter = seedance.clone();
    par_openrouter.compte = Compte::OpenRouter;
    par_openrouter.modele = "bytedance/seedance-2.0-mini".into();
    par_openrouter.nom = "ByteDance: Seedance 2.0 Mini".into();
    let ajoute = [table::cloud_id("Seedance 2.0 Mini")];
    let entrees = table::entrees(&[par_openrouter, seedance.clone()], Some(&ajoute), &Map::new());
    assert_eq!(entrees.len(), 1);
    assert_eq!(
        entrees[0].routes.iter().map(|route| route.compte).collect::<Vec<_>>(),
        vec![Compte::OpenRouter, Compte::Runware]
    );
    // Une vidéo : envoyée en async, suivie, téléchargée sans la clé.
    let tache = runware::corps(seedance, &demande("a fox", Some(5.0), &[]), &Vec::new(), "tache-1");
    assert_eq!(
        tache,
        json!({
            "taskType": "videoInference", "taskUUID": "tache-1", "model": "bytedance:seedance@2.0-mini",
            "positivePrompt": "a fox", "includeCost": true, "numberResults": 1, "deliveryMethod": "async",
            "outputType": "URL", "outputFormat": "MP4", "duration": 5, "width": 1280, "height": 720,
            "settings": { "audio": true },
        })
    );
    let envoye = runware::envoyer(
        "rw-test",
        &faux.base,
        seedance,
        tache,
        dossier.path(),
        &Annulation::new(),
    )
    .await
    .unwrap();
    let Envoye::Travail { id, .. } = envoye else {
        panic!("un travail")
    };
    let annulation = Annulation::new();
    let suivre = || runware::suivre("rw-test", &faux.base, &id, Media::Video, dossier.path(), &annulation);
    assert!(matches!(suivre().await.unwrap(), Suivi::EnCours { .. }));
    let Suivi::Fait(fait) = suivre().await.unwrap() else {
        panic!("faite")
    };
    assert_eq!(fait.cout, Some(0.41));
    let Rendu::Chemin(chemin) = &fait.fichiers[0].rendu else {
        panic!("un fichier")
    };
    assert_eq!(std::fs::read(chemin).unwrap(), faux_cloud::mp4());
    assert_eq!(
        faux.recues()
            .iter()
            .find(|recue| recue.chemin == "/files/video.mp4")
            .unwrap()
            .auth,
        None
    );
    // Une image : tout de suite.
    let seedream = de(&modeles, "bytedance:seedream@5.5").unwrap();
    let mut x = demande("x", None, &[]);
    x.verbe = Verbe::CreerImage;
    let tache = runware::corps(seedream, &x, &Vec::new(), "tache-2");
    let Envoye::Fait(image) = runware::envoyer(
        "rw-test",
        &faux.base,
        seedream,
        tache,
        dossier.path(),
        &Annulation::new(),
    )
    .await
    .unwrap() else {
        panic!("faite")
    };
    assert_eq!(image.fichiers[0].rendu, Rendu::Octets(faux_cloud::png()));
    // Crédit épuisé, clé refusée : en français.
    let mut credit = demande("CREDIT", None, &[]);
    credit.verbe = Verbe::CreerImage;
    let tache = runware::corps(seedream, &credit, &Vec::new(), "tache-3");
    let panne = runware::envoyer(
        "rw-test",
        &faux.base,
        seedream,
        tache.clone(),
        dossier.path(),
        &Annulation::new(),
    )
    .await
    .unwrap_err();
    assert!(
        runware::echec(&panne, "x")
            .probleme
            .texte()
            .starts_with("Solde insuffisant sur le compte Runware")
    );
    let panne = runware::envoyer("faux", &faux.base, seedream, tache, dossier.path(), &Annulation::new())
        .await
        .unwrap_err();
    assert_eq!(
        runware::echec(&panne, "x").probleme.texte(),
        "La clé Runware est refusée : vérifiez-la dans Paramètres › Cloud."
    );
}

#[tokio::test]
async fn runware_une_tache_refusee_dans_errors_est_ratee_et_dite() {
    let faux = faux_cloud::runware(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let modeles = runware::catalogue(&faux.base_catalogue, &["bytedance:seedance@2.0-mini".into()]).await;
    let seedance = de(&modeles, "bytedance:seedance@2.0-mini").unwrap();
    let tache = runware::corps(seedance, &demande("REJECT", Some(5.0), &[]), &Vec::new(), "t-1");
    let Envoye::Travail { id, .. } = runware::envoyer(
        "rw-test",
        &faux.base,
        seedance,
        tache,
        dossier.path(),
        &Annulation::new(),
    )
    .await
    .unwrap() else {
        panic!("un travail")
    };
    let Suivi::Rate(rate) = runware::suivre(
        "rw-test",
        &faux.base,
        &id,
        Media::Video,
        dossier.path(),
        &Annulation::new(),
    )
    .await
    .unwrap() else {
        panic!("ratée")
    };
    assert!(rate.texte().contains("Blocked by moderation"));
    let tache = runware::corps(seedance, &demande("REFUSE", Some(5.0), &[]), &Vec::new(), "t-2");
    let panne = runware::envoyer(
        "rw-test",
        &faux.base,
        seedance,
        tache,
        dossier.path(),
        &Annulation::new(),
    )
    .await
    .unwrap_err();
    assert!(
        runware::echec(&panne, "Seedance")
            .probleme
            .texte()
            .contains("refuse un réglage")
    );
    // Un fichier à une adresse interne n'est jamais téléchargé : la création reste due.
    let dedans = json!({ "videoURL": "https://169.254.169.254/latest", "cost": 0.4 });
    let panne = runware::resultat(
        Some(&dedans),
        Media::Video,
        &faux.base,
        dossier.path(),
        &Annulation::new(),
    )
    .await
    .unwrap_err();
    assert!(panne.produite());
    assert_eq!(panne.cout(), Some(0.4));
    assert!(panne.message().contains("adresse refusée"));
}

#[tokio::test]
async fn runware_un_son_dit_sa_duree_et_un_prix_a_la_seconde_sans_duree_n_en_est_pas_un() {
    let faux = faux_cloud::runware(0).await;
    let modeles = runware::catalogue(&faux.base_catalogue, &["mirelo:1@1".into()]).await;
    let mirelo = de(&modeles, "mirelo:1@1").unwrap();
    let durees = mirelo.usage(Verbe::CreerSon).unwrap().durees.as_ref().unwrap();
    assert_eq!((durees.min, durees.max), (1.0, 10.0));
    let mut pluie = demande("rain", Some(10.0), &[]);
    pluie.verbe = Verbe::CreerSon;
    assert_eq!(runware::corps(mirelo, &pluie, &Vec::new(), "t")["duration"], json!(10));
    // Un schéma qui ne dit pas la durée : le service choisit la sienne, et le prix d'avant n'en est pas un.
    let schema = json!({
        "info": { "x-pricing": { "rates": [{ "amount": 0.1, "unit": "durationSecond" }] } },
        "components": { "schemas": { "RequestBody": { "items": { "properties": {
            "taskType": { "const": "videoInference" }, "positivePrompt": {}
        } } } } },
    });
    let modele = runware::du_schema(
        &json!({ "id": "x", "air": "x:1@1", "name": "X", "capabilities": ["text-to-video"] }),
        &schema,
    )
    .unwrap();
    assert!(modele.usage(Verbe::CreerVideo).unwrap().durees.is_none());
    let sans = demande("x", None, &[]);
    assert!(
        runware::corps(&modele, &sans, &Vec::new(), "t")
            .get("duration")
            .is_none()
    );
    assert!(runware::estimer(&modele, &sans).is_none());
    assert!(presque(
        runware::estimer(&modele, &demande("x", Some(4.0), &[])).unwrap().usd,
        0.4
    ));
}
