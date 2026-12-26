//! La création cloud de bout en bout, contre de faux services (jamais une vraie clé, jamais un appel payant) ; d'après
//! tests/cloud-creations.mjs, tests/cloud-review.mjs, tests/cloud-review-2.mjs et tests/cloud-finitions.mjs :
//! - sans compte, rien de cloud nulle part, et « 0,00 $ » pour le mois ;
//! - l'interrupteur des créations est éteint par défaut, et la première fois il demande l'accord du compte ;
//! - rien ne part sans l'accord de CETTE demande à CE prix, au clic : ni « auto », ni « always », ni un autre prix ;
//! - le plafond arrête, avant la proposition et avant l'envoi ;
//! - la prise est rangée avec sa fiche (modèle, compte, prix), le registre compte sa dépense.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "des essais : un échec fait tomber l'essai"
)]

mod commun_cloud;
mod faux_cloud;

use axolithe_core::Code;
use axolithe_create::distant::modele::Compte;
use axolithe_create::distant::registre;
use axolithe_essais::{AU_PLUS, attendre_que};
use commun_cloud::{CONVERSATION, accord, adresses, monde, monde_avec};
use serde_json::{Map, Value, json};

fn presque(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-6
}

#[tokio::test]
async fn aucun_compte_rien_de_cloud_et_zero_pour_le_mois() {
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(None, None));
    let resume = monde.resume().await;
    assert_eq!(resume["month"], json!({ "usd": 0, "label": "0,00 $" }));
    assert_eq!(resume["creating"], json!(false));
    assert!(
        resume["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .all(|compte| compte["connected"] == json!(false) && compte["creations"] == json!(false))
    );
    assert_eq!(resume["caps"], json!([10, 25, 50, null]));
    assert_eq!(resume["accord"].as_array().unwrap().len(), 5);
    assert!(resume.get("lost").is_none());
    assert_eq!(
        monde
            .distant
            .catalogue_du_compte(Some(Compte::OpenRouter))
            .await
            .unwrap_err()
            .code,
        Code::CloudActiverDAbord
    );
    let refus = monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap_err();
    assert_eq!(refus.statut, 409);
    assert_eq!(
        refus.texte(),
        "Connectez d’abord le compte OpenRouter (Paramètres › Cloud)."
    );
    assert!(monde.distant.studio(&Default::default()).await.unwrap().is_none());
}

#[tokio::test]
async fn une_creation_cloud_prix_accord_a_chaque_fois_envoi_suivi_prise_et_fiche_depense() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    // L'interrupteur, éteint par défaut ; la première fois, l'accord du compte est exigé.
    let resume = monde.resume().await;
    let compte = &resume["accounts"][0];
    assert_eq!(compte["connected"], json!(true));
    assert_eq!(compte["creations"], json!(false));
    assert_eq!(compte["serves"], json!(["AXOLITHE"]));
    assert!(!resume.to_string().contains("sk-or-test"));
    let refus = monde.distant.activer(Compte::OpenRouter, true, None).await.unwrap_err();
    assert_eq!(refus.statut, 400);
    let refus = monde
        .distant
        .activer(
            Compte::OpenRouter,
            true,
            Some(&json!({ "adult": true, "understood": true })),
        )
        .await
        .unwrap_err();
    assert_eq!(refus.texte(), "Choisissez un plafond : 10, 25, 50 $, ou aucun.");
    assert_eq!(
        monde
            .distant
            .activer(Compte::OpenRouter, true, Some(&accord(json!(7))))
            .await
            .unwrap_err()
            .statut,
        400
    );
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let resume = monde.resume().await;
    assert_eq!(resume["creating"], json!(true));
    assert_eq!(resume["accounts"][0]["cap"], json!(10));
    assert_eq!(resume["accounts"][0]["serves"], json!(["AXOLITHE", "CRÉATIONS"]));
    // Le catalogue relu, ses prix.
    let catalogue = monde
        .distant
        .catalogue_du_compte(Some(Compte::OpenRouter))
        .await
        .unwrap();
    let seedance = catalogue["models"]
        .as_array()
        .unwrap()
        .iter()
        .find(|modele| modele["name"] == json!("Seedance 2.0 Mini"))
        .unwrap();
    assert_eq!(seedance["priceLabel"], json!("≈ 0,38 $ les 5 s"));
    assert_eq!(seedance["id"], json!("cloud:seedance-2-0-mini"));
    assert!(seedance.get("kindText").is_none());
    // La proposition : CLOUD, le modèle, le compte, le prix ; jamais de départ seul.
    let proposition = monde.video(json!({})).await.unwrap();
    assert_eq!(proposition["autoAllow"], json!(false));
    assert_eq!(proposition["cloud"]["where"], json!("CLOUD"));
    assert_eq!(proposition["cloud"]["model"], json!("Seedance 2.0 Mini"));
    assert_eq!(proposition["cloud"]["accountName"], json!("OpenRouter"));
    assert!(presque(proposition["cloud"]["price"].as_f64().unwrap(), 0.378));
    assert_eq!(proposition["cloud"]["priceLabel"], json!("≈ 0,38 $ les 5 s"));
    assert_eq!(
        proposition["args"],
        json!({ "prompt": "A red fox runs through snow.", "duration": 5, "format": "16:9" })
    );
    assert_eq!(proposition["mediaType"], json!("video"));
    // Rien ne part sans l'accord de cette demande à ce prix, au clic.
    for (permission, accord) in [
        (Some("auto"), Some(proposition["cloud"]["agreement"].clone())),
        (Some("always"), Some(proposition["cloud"]["agreement"].clone())),
        (Some("once"), None),
        (
            Some("once"),
            Some(json!({ "token": proposition["cloud"]["agreement"]["token"], "usd": 0.01 })),
        ),
        (
            Some("once"),
            Some(json!({ "token": uuid::Uuid::new_v4().to_string(), "usd": proposition["cloud"]["price"] })),
        ),
        (None, Some(proposition["cloud"]["agreement"].clone())),
    ] {
        let refus = monde
            .generer_avec(&proposition, |demande| {
                demande.permission = permission.map(str::to_owned);
                demande.accord = accord.clone();
            })
            .await
            .unwrap_err();
        assert_eq!(refus.statut, 403, "{permission:?} {accord:?}");
    }
    let refus = monde
        .generer_avec(&proposition, |demande| demande.jeton = Some("autre".into()))
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::CloudAccordAChaqueFois);
    assert_eq!(faux.envois("/api/v1/videos"), 0, "rien n'est parti");
    let lance = monde.generer(&proposition).await.unwrap();
    assert_eq!(lance["cloud"]["account"], json!("openrouter"));
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("done"), "{travail}");
    let fiche = &travail["record"];
    assert_eq!(fiche["workflowName"], json!("Seedance 2.0 Mini"));
    assert_eq!(fiche["workflowId"], json!("cloud-seedance-2-0-mini"));
    assert_eq!(fiche["mediaType"], json!("video"));
    assert_eq!(
        fiche["parameters"]["cloud"],
        json!({
            "where": "CLOUD",
            "model": "Seedance 2.0 Mini",
            "modelId": "cloud:seedance-2-0-mini",
            "account": "openrouter",
            "accountName": "OpenRouter",
            "providerModel": "bytedance/seedance-2.0-mini",
            "price": proposition["cloud"]["price"],
            "cost": 0.37,
        })
    );
    assert!(fiche["outputs"][0]["take"].is_u64());
    assert_eq!(fiche["callId"], proposition["call"]["id"]);
    let fichiers: Vec<String> = std::fs::read_dir(monde.sorties.join("video"))
        .unwrap()
        .map(|entree| entree.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(fichiers.len(), 1);
    assert!(
        fichiers[0].ends_with(".mp4") && fichiers[0].contains("_seedance-2-0-mini_"),
        "{fichiers:?}"
    );
    // Sa fiche est écrite dans le fichier, par la même voie qu'une prise locale.
    let ecrit = std::fs::read(monde.sorties.join("video").join(&fichiers[0])).unwrap();
    assert!(ecrit.len() > faux_cloud::mp4().len());
    assert!(axolithe_media::fiche::lire(&monde.sorties.join("video").join(&fichiers[0])).is_some());
    // Le corps envoyé : celui de l'ancien serveur.
    let envoi = faux
        .recues()
        .into_iter()
        .find(|recue| recue.chemin == "/api/v1/videos")
        .unwrap();
    assert_eq!(
        envoi.corps,
        json!({
            "model": "bytedance/seedance-2.0-mini",
            "prompt": "A red fox runs through snow.",
            "duration": 5,
            "resolution": "720p",
            "aspect_ratio": "16:9",
            "generate_audio": true,
            "provider": { "data_collection": "deny" },
        })
    );
    // Le jeton ne sert qu'une fois.
    assert_eq!(
        monde.generer(&proposition).await.unwrap_err().code,
        Code::CloudAppelExpire
    );
    // Les dépenses : le coût réel, pour le compte et le mois.
    let resume = monde.resume().await;
    assert_eq!(resume["month"]["label"], json!("0,37 $"));
    assert_eq!(resume["accounts"][0]["spentLabel"]["today"], json!("0,37 $"));
    assert!(presque(resume["accounts"][0]["remaining"].as_f64().unwrap(), 9.63));
    let lu = monde.distant.depenses_du_service(Compte::OpenRouter).await.unwrap();
    assert_eq!(lu["reads"]["month"], json!(1.2));
    let lignes = monde.lignes().await;
    assert_eq!(lignes.len(), 1);
    assert_eq!(lignes[0]["state"], json!("done"));
    assert_eq!(lignes[0]["cost"], json!(0.37));
    assert_eq!(lignes[0]["take"], fiche["outputs"][0]["take"]);
    assert_eq!(lignes[0]["job"], json!("gen-vid-1"));
    // La clé n'est partie que vers le faux OpenRouter.
    assert!(
        faux.recues()
            .iter()
            .filter_map(|recue| recue.auth.as_deref())
            .all(|auth| auth == "Bearer sk-or-test")
    );
}

#[tokio::test]
async fn le_plafond_arrete_avant_la_proposition_comme_avant_l_envoi() {
    let faux = faux_cloud::openrouter(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    // Ce mois-ci, 9,80 $ déjà dépensés par ce compte.
    let ligne = json!({ "account": "openrouter", "model": "x", "estimate": 9.8, "state": "done", "cost": 9.8 });
    registre::ajouter(&monde.base, ligne.as_object().unwrap().clone())
        .await
        .unwrap();
    let refus = monde.generer(&proposition).await.unwrap_err();
    assert_eq!(refus.statut, 403);
    assert!(
        refus
            .texte()
            .starts_with("Plafond de 10,00 $ atteint pour OpenRouter ce mois-ci : 9,80 $ dépensés"),
        "{}",
        refus.texte()
    );
    assert_eq!(faux.envois("/api/v1/videos"), 0);
    // Refusée avant l'envoi : la proposition reste (son accord vaut encore), aucun travail n'est montré.
    assert!(monde.distant.travail().is_none());
    assert_eq!(monde.video(json!({})).await.unwrap_err().statut, 403);
    // Plafond relevé : la création se propose de nouveau, et la proposition d'avant part.
    monde
        .distant
        .plafonner(Compte::OpenRouter, Some(&json!(25)))
        .await
        .unwrap();
    assert!(monde.video(json!({})).await.is_ok());
    monde.generer(&proposition).await.unwrap();
    // Jusqu'à sa fin, une autre création attend la sienne ; la carte de cet ordinateur, elle, est libre.
    assert!(monde.distant.cree_maintenant());
    assert_eq!(monde.fini().await["state"], json!("done"));
    assert!(!monde.distant.cree_maintenant());
    // Un plafond absent de la demande ne retire jamais le plafond.
    assert_eq!(
        monde
            .distant
            .plafonner(Compte::OpenRouter, None)
            .await
            .unwrap_err()
            .code,
        Code::CloudChoisirPlafond
    );
    assert_eq!(monde.resume().await["accounts"][0]["cap"], json!(25));
}

#[tokio::test]
async fn le_garde_fou_avant_le_prix_une_duree_dite_un_refus_du_service_non_compte() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let refus = monde.video(json!({ "reference": [{ "image": 0 }] })).await.unwrap_err();
    assert_eq!(refus.statut, 400);
    assert_eq!(
        refus.texte(),
        "Seedance 2.0 Mini ne prend pas des sujets : rien n’est proposé."
    );
    // Une image tirée d'une vidéo : refusée avant le prix.
    let refus = monde
        .video(json!({ "start_image": { "output": "x", "frame": "last" } }))
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::CloudImageDeVideo);
    // Une durée que le modèle ne fait pas : dite sur la carte, jamais en silence.
    let longue = monde.video(json!({ "duration": 20 })).await.unwrap();
    assert_eq!(longue["args"]["duration"], json!(15));
    assert!(longue["notes"].as_array().unwrap().contains(&json!(
        "Seedance 2.0 Mini ne fait pas 20 s : la proposition est de 15 s."
    )));
    let format = monde.video(json!({ "format": "5:2" })).await.unwrap();
    assert!(format["notes"].as_array().unwrap().contains(&json!(
        "Seedance 2.0 Mini ne fait pas le format 5:2 : la proposition est en 16:9."
    )));
    assert_eq!(
        monde.video(json!({ "prompt": "  " })).await.unwrap_err().code,
        Code::CloudIlFautUnPrompt
    );
    // Une série : une création à la fois, dite.
    let serie = monde.video(json!({ "series": [{}, {}] })).await.unwrap();
    assert!(
        serie["notes"][0]
            .as_str()
            .unwrap()
            .starts_with("En ligne, une création à la fois")
    );
    // Le service refuse (crédit épuisé) : dit en français, rien de compté.
    let fauche = monde.video(json!({ "prompt": "CREDIT please" })).await.unwrap();
    monde.generer(&fauche).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("error"));
    assert!(
        travail["error"]
            .as_str()
            .unwrap()
            .starts_with("Crédit insuffisant sur le compte OpenRouter")
    );
    assert_eq!(monde.resume().await["month"]["label"], json!("0,00 $"));
    assert_eq!(monde.lignes().await[0]["state"], json!("refused"));
    // Un modèle sans prix publié avant (K3 Edit, facturé au jeton) : grisé avec sa raison, jamais proposé.
    let refus = monde
        .proposer(
            &["cloud:k3-edit"],
            "K3 Edit",
            "create_image",
            json!({ "source": { "image": 0 } }),
        )
        .await
        .unwrap_err();
    assert_eq!(
        refus.texte(),
        "Le prix de K3 Edit n’est pas publié avant la création : Axolithe ne la propose pas."
    );
}

#[tokio::test]
async fn runware_une_cle_collee_pour_creer_rangee_au_coffre_jamais_renvoyee() {
    let faux = faux_cloud::runware(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(None, Some(&faux)));
    assert_eq!(
        monde
            .distant
            .garder_la_cle(Compte::OpenRouter, &json!("x"))
            .await
            .unwrap_err()
            .texte(),
        "La clé de OpenRouter est celle de sa connexion : Paramètres › Cloud."
    );
    let comptes = monde
        .distant
        .garder_la_cle(Compte::Runware, &json!("rw-test"))
        .await
        .unwrap();
    assert!(!json!(comptes).to_string().contains("rw-test"));
    assert_eq!(comptes[1]["connected"], json!(true));
    assert_eq!(comptes[1]["keyFrom"], json!("own"));
    use axolithe_core::coffre::{Coffre, NomDeCle};
    assert_eq!(
        monde.coffre.lire(NomDeCle::Runware).unwrap().as_deref(),
        Some("rw-test")
    );
    assert_eq!(
        monde
            .distant
            .garder_la_cle(Compte::Runware, &json!("rw test"))
            .await
            .unwrap_err()
            .code,
        Code::CleAvecEspace
    );
    monde
        .distant
        .activer(Compte::Runware, true, Some(&accord(Value::Null)))
        .await
        .unwrap();
    assert_eq!(monde.resume().await["accounts"][1]["cap"], Value::Null);
    let catalogue = monde.distant.catalogue_du_compte(Some(Compte::Runware)).await.unwrap();
    let modeles = catalogue["models"].as_array().unwrap();
    assert!(
        modeles
            .iter()
            .any(|modele| modele["name"] == json!("Seedance 2.0 Mini"))
    );
    // Un modèle pas encore ajouté dit « Prix lu à l’ajout », pas « prix inconnu ».
    let veo = modeles
        .iter()
        .find(|modele| modele["name"] == json!("Veo 3.1 Lite"))
        .unwrap();
    assert_eq!(veo["priceLabel"], json!("Prix lu à l’ajout"));
    assert_eq!(veo["unread"], json!(true));
    assert_eq!(veo["ready"], json!(false));
    let proposition = monde.video(json!({})).await.unwrap();
    assert_eq!(proposition["cloud"]["accountName"], json!("Runware"));
    // 0,08168 $/s en 720p × 5 s : le prix accordé est celui de la vidéo envoyée.
    assert!(presque(proposition["cloud"]["price"].as_f64().unwrap(), 0.4084));
    monde.generer(&proposition).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("done"), "{travail}");
    assert_eq!(travail["record"]["parameters"]["cloud"]["cost"], json!(0.41));
    let tache = faux
        .recues()
        .into_iter()
        .find(|recue| recue.corps.pointer("/0/taskType") == Some(&json!("videoInference")))
        .unwrap();
    assert_eq!(
        (tache.corps[0]["width"].clone(), tache.corps[0]["height"].clone()),
        (json!(1280), json!(720))
    );
    // Retirer la clé coupe les créations du compte.
    monde.distant.garder_la_cle(Compte::Runware, &json!("")).await.unwrap();
    assert_eq!(monde.resume().await["creating"], json!(false));
    assert_eq!(monde.coffre.lire(NomDeCle::Runware).unwrap(), None);
}

#[tokio::test]
async fn une_video_arretee_axolithe_cesse_de_la_suivre_dit_qu_elle_sera_payee_et_la_compte() {
    let faux = faux_cloud::openrouter(100_000).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    let autre = monde.video(json!({})).await.unwrap();
    monde.generer(&proposition).await.unwrap();
    attendre_que("la vidéo chez OpenRouter", async || {
        if faux.travaux().is_empty() {
            Err("aucun travail")
        } else {
            Ok(())
        }
    })
    .await;
    assert_eq!(
        monde.distant.travail().unwrap()["cloud"]["accountName"],
        json!("OpenRouter")
    );
    // Une seule création à la fois, cloud compris.
    assert_eq!(
        monde.generer(&autre).await.unwrap_err().code,
        Code::CloudCreationEnCours
    );
    assert!(monde.distant.arreter(None, None));
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("cancelled"));
    assert_eq!(
        travail["error"],
        json!("Axolithe ne suit plus cette vidéo : elle continue chez OpenRouter et sera payée.")
    );
    assert_eq!(travail["cloud"]["sent"], json!(true));
    let resume = monde.resume().await;
    assert_eq!(resume["month"]["label"], json!("0,38 $"));
    // À retrouver tout de suite, sans dire qu'Axolithe s'est arrêté.
    assert_eq!(
        resume["lost"][0]["said"],
        json!("Une vidéo demandée en ligne n’a pas été suivie jusqu’à sa fin : elle a pu être payée.")
    );
    // La place rendue : l'autre proposition part.
    monde.generer(&autre).await.unwrap();
    assert!(monde.distant.arreter(None, None));
    monde.fini().await;
}

#[tokio::test]
async fn deux_generer_simultanes_avec_le_meme_accord_un_seul_envoi() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    let (un, deux) = tokio::join!(monde.generer(&proposition), monde.generer(&proposition));
    assert_eq!(usize::from(un.is_ok()) + usize::from(deux.is_ok()), 1);
    assert_eq!(monde.fini().await["state"], json!("done"));
    assert_eq!(faux.envois("/api/v1/videos"), 1);
    // Deux propositions différentes lancées ensemble : une seule part.
    let (a, b) = (
        monde.video(json!({})).await.unwrap(),
        monde.video(json!({})).await.unwrap(),
    );
    let (un, deux) = tokio::join!(monde.generer(&a), monde.generer(&b));
    assert_eq!(usize::from(un.is_ok()) + usize::from(deux.is_ok()), 1);
    assert_eq!(monde.fini().await["state"], json!("done"));
    assert_eq!(faux.envois("/api/v1/videos"), 2);
}

#[tokio::test]
async fn une_creation_faite_dont_le_fichier_ne_se_recupere_plus_est_comptee_et_dite() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde
        .video(json!({ "prompt": "A fox in the snow. GONE" }))
        .await
        .unwrap();
    monde.generer(&proposition).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("error"));
    assert!(
        travail["error"]
            .as_str()
            .unwrap()
            .contains("a fait la création, mais son fichier n’a pas pu être récupéré : elle est comptée")
    );
    let ligne = &monde.lignes().await[0];
    assert_eq!(
        (ligne["state"].clone(), ligne["cost"].clone()),
        (json!("unknown"), json!(0.37))
    );
    assert!(presque(monde.resume().await["month"]["usd"].as_f64().unwrap(), 0.37));
    // Une seule récupération essayée : un fichier refusé n'est pas redemandé.
    assert_eq!(
        faux.recues()
            .iter()
            .filter(|recue| recue.chemin.ends_with("/content"))
            .count(),
        1
    );
    // Runware : le fichier de la vidéo faite répond 404.
    let runware = faux_cloud::runware(0).await;
    let ailleurs = axolithe_essais::dossier().unwrap();
    let autre = commun_cloud::monde(ailleurs.path(), adresses(None, Some(&runware)));
    autre
        .distant
        .garder_la_cle(Compte::Runware, &json!("rw-test"))
        .await
        .unwrap();
    autre
        .distant
        .activer(Compte::Runware, true, Some(&accord(Value::Null)))
        .await
        .unwrap();
    let demandee = autre
        .video(json!({ "prompt": "A fox in the snow. GONE" }))
        .await
        .unwrap();
    autre.generer(&demandee).await.unwrap();
    assert!(
        autre.fini().await["error"]
            .as_str()
            .unwrap()
            .contains("elle est comptée")
    );
    let ligne = &autre.lignes().await[0];
    assert_eq!(
        (ligne["state"].clone(), ligne["cost"].clone()),
        (json!("unknown"), json!(0.41))
    );
}

#[tokio::test]
async fn un_fichier_d_un_autre_genre_n_est_jamais_range_une_coupure_apres_l_envoi_a_pu_partir() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let html = monde.video(json!({ "prompt": "HTML instead" })).await.unwrap();
    monde.generer(&html).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("error"));
    assert_eq!(
        travail["error"],
        json!("OpenRouter a rendu un fichier qui n'est pas du genre attendu (text/html).")
    );
    let ranges = std::fs::read_dir(monde.sorties.join("video")).map_or(0, Iterator::count);
    assert_eq!(ranges, 0);
    // Partie et jamais réglée autrement : due, au coût dit.
    assert_eq!(monde.lignes().await[0]["state"], json!("unknown"));
    // Une image dont la connexion est coupée après l'envoi : « a pu partir », comptée au prix accordé (la variante la
    // plus chère, 0,035 $).
    let image = monde
        .proposer(
            &["cloud:seedream-5-5"],
            "Seedream 5.5",
            "create_image",
            json!({ "prompt": "HANG please" }),
        )
        .await
        .unwrap();
    monde.generer(&image).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("error"));
    assert!(
        travail["error"]
            .as_str()
            .unwrap()
            .contains("a pu partir et être facturée")
    );
    let lignes = monde.lignes().await;
    assert_eq!(lignes[0]["state"], json!("unknown"));
    assert_eq!(lignes[0]["estimate"], json!(0.035));
}

#[tokio::test]
async fn le_catalogue_relu_entre_la_proposition_et_le_clic_rien_ne_part_a_un_autre_prix() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_avec(dossier.path(), adresses(Some(&faux), None), |options| {
        options.catalogue_garde = std::time::Duration::ZERO;
    });
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    {
        let mut etat = faux.etat.lock().unwrap();
        let videos = etat.catalogue["videos"]["data"].as_array_mut().unwrap();
        let seedance = videos
            .iter_mut()
            .find(|modele| modele["id"] == json!("bytedance/seedance-2.0-mini"))
            .unwrap();
        seedance["pricing_skus"] = json!({ "video_tokens": "0.000007" });
    }
    let refus = monde.generer(&proposition).await.unwrap_err();
    assert_eq!(refus.statut, 409);
    assert_eq!(
        refus.texte(),
        "Le prix de Seedance 2.0 Mini a changé chez OpenRouter depuis la proposition (0,76 $ au lieu de 0,38 $) : rien \
         n’est envoyé, redemandez-la."
    );
    assert_eq!(faux.envois("/api/v1/videos"), 0);
    // Au même prix, une résolution accordée qui ne se fait plus : rien ne part.
    {
        let mut etat = faux.etat.lock().unwrap();
        let videos = etat.catalogue["videos"]["data"].as_array_mut().unwrap();
        let seedance = videos
            .iter_mut()
            .find(|modele| modele["id"] == json!("bytedance/seedance-2.0-mini"))
            .unwrap();
        seedance["pricing_skus"] = json!({ "video_tokens": "0.0000035" });
        seedance["supported_resolutions"] = json!(["480p"]);
    }
    let refus = monde.generer(&proposition).await.unwrap_err();
    assert_eq!(refus.statut, 409, "{}", refus.texte());
    assert_eq!(faux.envois("/api/v1/videos"), 0);
}

#[tokio::test]
async fn revue_une_proposition_cloud_change_de_prompt_et_de_duree_avec_un_nouvel_accord() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    let id = proposition["requestId"].as_str().unwrap();
    let autre = Map::from_iter([("width".to_owned(), json!(8))]);
    assert_eq!(
        monde.distant.reviser(id, &autre).unwrap().unwrap_err().code,
        Code::CloudSeChangeParSonPrompt
    );
    let vide = Map::from_iter([("prompt".to_owned(), json!("  "))]);
    assert_eq!(
        monde.distant.reviser(id, &vide).unwrap().unwrap_err().code,
        Code::CloudPromptInvalide
    );
    let nouveau = Map::from_iter([("prompt".to_owned(), json!("A white fox."))]);
    let revue = monde.distant.reviser(id, &nouveau).unwrap().unwrap();
    assert_eq!(revue["args"]["prompt"], json!("A white fox."));
    assert_ne!(
        revue["cloud"]["agreement"]["token"],
        proposition["cloud"]["agreement"]["token"]
    );
    assert_ne!(revue["approvalToken"], proposition["approvalToken"]);
    // Chaque réglage montré se prend, donne le mot annoncé et le prix de cette demande.
    let mut derniere = revue;
    for cle in ["format", "duree"] {
        let de = |vue: &Value| {
            let lignes = vue["choix"].as_array().unwrap();
            lignes.iter().find(|ligne| ligne["cle"] == cle).unwrap().clone()
        };
        let liste = de(&derniere)["liste"].as_array().unwrap().clone();
        assert!(liste.len() > 1 && liste.len() <= 12, "{cle} : {liste:?}");
        for possible in liste.iter().filter(|p| p.get("change").is_some()) {
            let change = possible["change"].as_object().unwrap();
            let revue = monde.distant.reviser(id, change).unwrap().unwrap();
            assert_eq!(de(&revue)["mot"], possible["mot"]);
            assert_eq!(revue["cloud"]["agreement"]["usd"], revue["cloud"]["price"]);
            assert_ne!(
                revue["cloud"]["agreement"]["token"],
                derniere["cloud"]["agreement"]["token"]
            );
            derniere = revue;
        }
    }
    let secondes = derniere["cadre"]["secondes"].as_f64().unwrap();
    assert_ne!(secondes, proposition["cadre"]["secondes"].as_f64().unwrap());
    let rapport = derniere["cloud"]["price"].as_f64().unwrap() / proposition["cloud"]["price"].as_f64().unwrap();
    assert!(rapport > 1.0, "plus longue, plus chère : {rapport}");
    let trop = Map::from_iter([("duration".to_owned(), json!(4000))]);
    assert!(monde.distant.reviser(id, &trop).unwrap().is_err());
    // Proposée de nouveau après un refus, elle reprend ce qui y avait été changé, à son prix.
    let neuve = monde.video(json!({})).await.unwrap();
    let (reprise, entiere) = monde.distant.reprendre_les_modifs(neuve, &derniere);
    assert!(entiere);
    assert_eq!(
        (&reprise["args"], &reprise["cadre"], &reprise["cloud"]["price"]),
        (&derniere["args"], &derniere["cadre"], &derniere["cloud"]["price"])
    );
    let (_, entiere) = monde
        .distant
        .reprendre_les_modifs(reprise, &json!({ "modifs": [trop] }));
    assert!(!entiere);
    // L'ancien accord ne vaut plus.
    assert_eq!(monde.generer(&proposition).await.unwrap_err().statut, 403);
    monde.generer(&derniere).await.unwrap();
    assert_eq!(monde.fini().await["record"]["prompt"], json!("A white fox."));
    assert!(monde.distant.reviser("inconnue", &nouveau).is_none());
}

#[tokio::test]
async fn deux_comptes_la_proposition_ne_dit_que_le_compte_qui_cree() {
    let openrouter = faux_cloud::openrouter(1).await;
    let runware = faux_cloud::runware(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&openrouter), Some(&runware)));
    monde.cle_openrouter();
    monde
        .distant
        .garder_la_cle(Compte::Runware, &json!("rw-test"))
        .await
        .unwrap();
    monde
        .distant
        .activer(Compte::Runware, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    assert_eq!(proposition["cloud"]["accountName"], json!("OpenRouter"));
    assert_eq!(proposition["cloud"]["accounts"], json!(["openrouter", "runware"]));
    let limites = proposition["cloud"]["limits"].as_array().unwrap();
    assert!(!limites.is_empty());
    assert!(
        !limites
            .iter()
            .any(|limite| limite.as_str().unwrap().contains("Runware"))
    );
    // Par Runware, choisi pour ce modèle.
    monde
        .distant
        .passer_par("cloud:seedance-2-0-mini", Compte::Runware)
        .await
        .unwrap();
    assert_eq!(
        monde.video(json!({})).await.unwrap()["cloud"]["accountName"],
        json!("Runware")
    );
    // La clé de la connexion d'OpenRouter changée : ses créations coupées, ses catalogues oubliés.
    monde.distant.cle_changee(Compte::OpenRouter).await.unwrap();
    let resume = monde.resume().await;
    assert_eq!(resume["accounts"][0]["creations"], json!(false));
    assert_eq!(resume["accounts"][1]["creations"], json!(true));
    // « Vos données » d'OpenRouter.
    let comptes = monde
        .distant
        .donnees(
            Compte::OpenRouter,
            json!({ "training": "allow", "visible": true }).as_object().unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(comptes[0]["data"], json!({ "training": "allow", "visible": true }));
    assert_eq!(comptes[0]["privacy"], json!(["training", "visible"]));
    assert_eq!(comptes[1]["privacy"], json!([]));
}

#[tokio::test]
async fn le_studio_dit_les_modeles_cloud_ajoutes_leurs_cases_et_leurs_prix() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let choix = axolithe_create::distant::studio::Choix {
        ajoutes: vec!["cloud:seedance-2-0-mini".into()],
        defauts: json!({ "video": "cloud:seedance-2-0-mini" })
            .as_object()
            .unwrap()
            .clone(),
        ..Default::default()
    };
    // Rien n'attend le réseau : la première fois, le catalogue se lit encore.
    let premier = monde.distant.studio(&choix).await.unwrap().unwrap();
    assert!(premier["tools"].as_object().unwrap().is_empty() || premier["later"] == json!(true));
    monde.distant.modeles(&choix.ajoutes, true).await.unwrap();
    let studio = monde.distant.studio(&choix).await.unwrap().unwrap();
    let seedance = &studio["tools"]["create_video"][0];
    assert_eq!(seedance["id"], json!("cloud:seedance-2-0-mini"));
    assert_eq!(seedance["cloud"]["accountName"], json!("OpenRouter"));
    assert_eq!(seedance["cloud"]["resolution"], json!("720p"));
    assert_eq!(seedance["roles"]["start_image"]["count"], json!(1));
    assert_eq!(seedance["roles"]["reference"]["count"], json!(0));
    assert!(seedance["roles"].get("dialogue").is_none());
    assert_eq!(seedance["lengths"]["standard"], json!(5));
    // Le prix du Studio est celui de la fenêtre d'accord.
    let prix = seedance["cloud"]["prices"]["by"]["5|16:9"].as_f64().unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    assert!(presque(prix, proposition["cloud"]["price"].as_f64().unwrap()));
    assert_eq!(studio["first"]["create_video"], json!("cloud:seedance-2-0-mini"));
    assert_eq!(studio["later"], json!(false));
    let _ = CONVERSATION;
}

#[tokio::test]
async fn une_attente_trop_longue_une_requete_sans_reponse_arretee_un_refus_du_service_dits_et_comptes() {
    // Le suivi au-delà de sa limite (45 minutes, ici quelques millisecondes) : dit, compté, jamais renvoyé.
    let faux = faux_cloud::openrouter(1_000_000).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_avec(dossier.path(), adresses(Some(&faux), None), |options| {
        options.limite_suivi = std::time::Duration::from_millis(60);
    });
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    monde.generer(&proposition).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("error"));
    assert_eq!(
        travail["error"],
        json!("OpenRouter n’a pas fini en 45 minutes : regardez vos créations chez lui.")
    );
    assert_eq!(monde.lignes().await[0]["state"], json!("unknown"));
    assert_eq!(faux.envois("/api/v1/videos"), 1);
    // Une image dont le service ne répond jamais : l'arrêt n'attend pas son délai.
    let image = monde
        .proposer(
            &["cloud:seedream-5-5"],
            "Seedream 5.5",
            "create_image",
            json!({ "prompt": "SLOW please" }),
        )
        .await
        .unwrap();
    let avant = faux.recues().len();
    monde.generer(&image).await.unwrap();
    // Arrêtée une fois l'envoi arrivé chez le service, jamais avant.
    attendre_que("l'image demandée au service", async || {
        let envoyee = faux.recues()[avant..].iter().any(|recue| recue.methode == "POST");
        envoyee.then_some(()).ok_or("aucun envoi")
    })
    .await;
    // Son délai est de cinq minutes.
    let debut = std::time::Instant::now();
    assert!(monde.distant.arreter(None, None));
    let travail = monde.fini().await;
    assert!(debut.elapsed() < AU_PLUS);
    assert_eq!(travail["state"], json!("cancelled"));
    assert_eq!(
        travail["error"],
        json!("Création arrêtée : elle a pu partir chez OpenRouter et être facturée.")
    );
    assert_eq!(monde.lignes().await[0]["state"], json!("unknown"));
    // Une vraie personne refusée : dite, rien de compté.
    let personne = monde.video(json!({ "prompt": "PERSON here" })).await.unwrap();
    monde.generer(&personne).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(
        travail["error"],
        json!("Seedance 2.0 Mini refuse les images qui peuvent montrer une vraie personne.")
    );
    assert_eq!(monde.lignes().await[0]["state"], json!("refused"));
    // Le service en panne à l'envoi : la création a pu partir, comptée.
    let panne = monde.video(json!({ "prompt": "BOOM" })).await.unwrap();
    monde.generer(&panne).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(
        travail["error"],
        json!(
            "OpenRouter est indisponible (502). La création a pu partir : regardez vos dépenses chez OpenRouter avant \
             de la relancer."
        )
    );
    assert_eq!(monde.lignes().await[0]["state"], json!("unknown"));
    // La tâche ratée chez le fournisseur : dite, comptée pour rien.
    let ratee = monde.video(json!({ "prompt": "FAIL" })).await.unwrap();
    faux.etat.lock().unwrap().suivis = 0;
    monde.generer(&ratee).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(
        travail["error"],
        json!("Le fournisseur a refusé ou raté la vidéo : Content blocked by provider moderation")
    );
    assert_eq!(monde.lignes().await[0]["state"], json!("failed"));
}

#[tokio::test]
async fn la_cle_retiree_ou_les_creations_coupees_apres_la_proposition_rien_ne_part() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    use axolithe_core::coffre::{Coffre, NomDeCle};
    monde.coffre.effacer(NomDeCle::OpenRouter).unwrap();
    let refus = monde.generer(&proposition).await.unwrap_err();
    assert_eq!(refus.texte(), "Le compte OpenRouter n’est plus connecté.");
    monde.cle_openrouter();
    monde.distant.activer(Compte::OpenRouter, false, None).await.unwrap();
    let refus = monde.generer(&proposition).await.unwrap_err();
    assert_eq!(refus.texte(), "Les créations sont coupées pour OpenRouter.");
    // Rallumées par l'utilisateur, par le même interrupteur (l'accord donné vaut toujours) : la proposition part.
    monde.distant.activer(Compte::OpenRouter, true, None).await.unwrap();
    monde.generer(&proposition).await.unwrap();
    assert_eq!(monde.fini().await["state"], json!("done"));
    assert_eq!(faux.envois("/api/v1/videos"), 1);
    // Le registre d'avant illisible, mis de côté par la reprise : les créations attendent « J'ai vu ».
    axolithe_store::reglages::ecrire(
        &monde.base,
        axolithe_store::reglages::Cle::CloudRegistreDeCote,
        &json!({ "file": "cloud-spending.json", "at": "2026-12-15T10:00:00.000Z" }),
    )
    .await
    .unwrap();
    let refus = monde.video(json!({})).await.unwrap_err();
    assert_eq!(refus.statut, 409);
    assert!(
        refus
            .texte()
            .starts_with("Le registre des dépenses en ligne ne se lisait plus")
    );
    let resume = monde.resume().await;
    assert_eq!(resume["setAside"]["file"], json!("cloud-spending.json"));
    assert!(
        resume["setAside"]["said"]
            .as_str()
            .unwrap()
            .contains("data/cloud-spending.json")
    );
    monde.distant.registre_vu().await.unwrap();
    assert!(monde.resume().await.get("setAside").is_none());
    assert!(monde.video(json!({})).await.is_ok());
}

/// La page lâche « Générer » (rechargée, fermée) pendant que le compte est vérifié : le serveur HTTP abandonne la
/// demande et sa future. L'accord était donné : la création va au bout comme avant, au lieu de rester « Vérification du
/// compte… » sans proposition ni travail.
#[tokio::test]
async fn un_generer_lache_par_la_page_va_au_bout() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    // Une seule fois interrogée, puis lâchée : ce que fait le serveur HTTP d'une demande dont la page est partie.
    let mut generer = Box::pin(monde.generer(&proposition));
    let premier = std::future::poll_fn(|cx| std::task::Poll::Ready(generer.as_mut().poll(cx))).await;
    assert!(premier.is_pending(), "la demande est lâchée avant l'envoi");
    drop(generer);
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("done"), "{travail}");
    assert_eq!(faux.envois("/api/v1/videos"), 1);
}

/// « Retrouver » lâché par la page (rechargée pendant la demande de suivi) : la création se cherche de nouveau ensuite,
/// au lieu de « déjà cherchée » jusqu'au prochain lancement.
#[tokio::test]
async fn retrouver_lache_par_la_page_se_redemande() {
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(None, None));
    let id = "aaaaaaaa-0000-4000-8000-000000000001";
    let mut cherche = Box::pin(monde.distant.retrouver(id));
    let premier = std::future::poll_fn(|cx| std::task::Poll::Ready(cherche.as_mut().poll(cx))).await;
    assert!(premier.is_pending());
    drop(cherche);
    // Lâchée, elle va au bout toute seule : redemandée d'ici là, elle est « déjà cherchée ».
    let encore = attendre_que("la fin de la recherche lâchée", async || {
        let refus = monde.distant.retrouver(id).await.unwrap_err();
        if refus.code == Code::CloudDejaCherchee {
            Err(refus)
        } else {
            Ok(refus)
        }
    })
    .await;
    assert_eq!(encore.code, Code::CloudPlusARetrouver, "{}", encore.texte());
}

/// « Arrêter » ou le refus d'une autre carte (une proposition laissée, celle d'une série, un autre « Annuler ») pendant
/// qu'une vidéo cloud se fait : la vidéo payée continue d'être suivie ; seule la sienne l'arrête. Une proposition cloud
/// refusée part.
#[tokio::test]
async fn un_arret_vise_une_seule_creation_cloud() {
    let faux = faux_cloud::openrouter(200).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    let autre = monde
        .video(json!({ "prompt": "Un phare sous la pluie." }))
        .await
        .unwrap();
    let lance = monde.generer(&proposition).await.unwrap();
    let requete = proposition["requestId"].as_str().unwrap();
    let travail = lance["id"].as_str().unwrap();
    let ailleurs = "aaaaaaaa-0000-4000-8000-0000000000ff";
    assert!(!monde.distant.arreter(Some(ailleurs), None));
    assert!(!monde.distant.arreter(None, Some(ailleurs)));
    assert!(!monde.distant.arreter(Some(autre["requestId"].as_str().unwrap()), None));
    assert!(monde.distant.refuser(autre["requestId"].as_str().unwrap()));
    assert!(
        monde
            .distant
            .proposition(autre["requestId"].as_str().unwrap())
            .is_none()
    );
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    assert_ne!(
        monde.distant.travail().unwrap()["state"],
        json!("cancelled"),
        "la vidéo continue"
    );
    assert!(
        !monde.distant.arreter(Some(requete), Some(ailleurs)),
        "les deux doivent la viser"
    );
    assert!(monde.distant.arreter(None, Some(travail)));
    assert_eq!(monde.fini().await["state"], json!("cancelled"));
}

/// Elle ne prend ni la carte ni le modèle de chat : une réponse qui s’écrit ne retient pas « Générer ».
#[tokio::test]
async fn une_creation_cloud_part_pendant_une_reponse_du_chat() {
    use axolithe_core::file::{Acces, Demande, Genre, Lieu, Politique};
    let faux = faux_cloud::openrouter(1).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    let reponse = monde
        .file
        .prendre(
            Demande::new(Genre::ReponseChat, &[(Lieu::ModeleChat, Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    monde.generer(&proposition).await.unwrap();
    assert_eq!(monde.fini().await["state"], json!("done"));
    drop(reponse);
}

/// Un monde relié à Runware seul, qui crée.
async fn monde_runware(dossier: &std::path::Path, faux: &faux_cloud::Faux) -> commun_cloud::Monde {
    let monde = monde(dossier, adresses(None, Some(faux)));
    monde
        .distant
        .garder_la_cle(Compte::Runware, &json!("rw-test"))
        .await
        .unwrap();
    monde
        .distant
        .activer(Compte::Runware, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    monde
}

/// La vidéo est prise par Runware et payée, sa réponse se perd : comptée une fois, et retrouvée sans relancer Axolithe par
/// l'identifiant qu'Axolithe lui avait donné, sans nouvel envoi.
#[tokio::test]
async fn une_video_runware_payee_dont_la_reponse_se_perd_se_retrouve() {
    let faux = faux_cloud::runware(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_runware(dossier.path(), &faux).await;
    let proposition = monde.video(json!({ "prompt": "LOST" })).await.unwrap();
    monde.generer(&proposition).await.unwrap();
    assert_eq!(monde.fini().await["state"], json!("error"));
    assert_eq!(monde.lignes().await[0]["state"], json!("unknown"));
    let resume = monde.resume().await;
    let id = resume["lost"][0]["id"]
        .as_str()
        .expect("perdue de vue, à retrouver")
        .to_owned();
    let trouvee = monde.distant.retrouver(&id).await.unwrap();
    assert_eq!(trouvee["state"], json!("done"), "{trouvee}");
    assert_eq!(faux.taches("videoInference"), 1);
    let lignes = monde.lignes().await;
    assert_eq!((lignes.len(), &lignes[0]["cost"]), (1, &json!(0.41)));
}

/// Un 408 pendant le suivi vient d'un intermédiaire : la vidéo payée n'est ni ratée ni oubliée des dépenses.
#[tokio::test]
async fn un_suivi_qui_expire_ne_rate_pas_la_video() {
    let faux = faux_cloud::runware(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_runware(dossier.path(), &faux).await;
    let proposition = monde.video(json!({ "prompt": "SLOW" })).await.unwrap();
    monde.generer(&proposition).await.unwrap();
    let fini = monde.fini().await;
    assert_eq!(fini["state"], json!("done"), "{fini}");
    assert_eq!(monde.lignes().await[0]["cost"], json!(0.41));
}

/// La veille de l'ordinateur, notée au lieu d'être demandée au système.
#[derive(Clone, Default)]
struct VeilleFausse(std::sync::Arc<std::sync::atomic::AtomicBool>);

impl axolithe_machine::eveil::Veille for VeilleFausse {
    fn retenir(&self) {
        self.0.store(true, std::sync::atomic::Ordering::SeqCst);
    }

    fn rendre(&self) {
        self.0.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

#[tokio::test]
async fn une_creation_cloud_retient_la_veille_jusqu_a_sa_fin() {
    let faux = faux_cloud::openrouter(100_000).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let veille = VeilleFausse::default();
    let eveil = axolithe_machine::eveil::Eveil::avec(veille.clone(), std::time::Duration::ZERO);
    let monde = commun_cloud::monde_avec(dossier.path(), adresses(Some(&faux), None), |options| {
        options.eveil = eveil
    });
    let tenue = || veille.0.load(std::sync::atomic::Ordering::SeqCst);
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    let proposition = monde.video(json!({})).await.unwrap();
    assert!(!tenue(), "elle attend « Générer »");
    monde.generer(&proposition).await.unwrap();
    assert!(tenue(), "elle se fait chez le service");
    assert!(monde.distant.arreter(None, None));
    monde.fini().await;
    attendre_que("la veille rendue", async || {
        (!tenue()).then_some(()).ok_or("encore tenue")
    })
    .await;
}

/// Un monde relié à OpenRouter seul, qui crée.
async fn monde_openrouter(dossier: &std::path::Path, faux: &faux_cloud::Faux) -> commun_cloud::Monde {
    let monde = monde(dossier, adresses(Some(faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(json!(10))))
        .await
        .unwrap();
    monde
}

/// La seule création perdue de vue se retrouve chez son service, sans nouvel envoi ni seconde dépense.
async fn elle_se_retrouve(monde: &commun_cloud::Monde) {
    let resume = monde.resume().await;
    let id = resume["lost"][0]["id"].as_str().expect("perdue de vue, à retrouver");
    let trouvee = monde.distant.retrouver(id).await.unwrap();
    assert_eq!(trouvee["state"], json!("done"), "{trouvee}");
    let lignes = monde.lignes().await;
    assert_eq!((lignes.len(), &lignes[0]["state"]), (1, &json!("done")));
}

/// « Arrêter » pendant que la demande est chez le service, avant sa réponse : la vidéo est prise et payée, elle se
/// retrouve.
#[tokio::test]
async fn une_video_arretee_avant_la_reponse_du_service_se_retrouve() {
    let faux = faux_cloud::openrouter(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_openrouter(dossier.path(), &faux).await;
    let proposition = monde.video(json!({ "prompt": "LATE" })).await.unwrap();
    monde.generer(&proposition).await.unwrap();
    attendre_que("la vidéo prise par OpenRouter", async || {
        (!faux.travaux().is_empty()).then_some(()).ok_or("aucun travail")
    })
    .await;
    assert!(monde.distant.arreter(None, None));
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("cancelled"), "{travail}");
    elle_se_retrouve(&monde).await;
    assert_eq!(faux.envois("/api/v1/videos"), 1);
}

/// Un service qui ne connaît pas (encore) la vidéo qu'il vient de prendre ne dit pas qu'elle a raté : elle reste comptée,
/// et se retrouve.
#[tokio::test]
async fn un_suivi_introuvable_ne_rate_pas_la_video() {
    let faux = faux_cloud::openrouter(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_openrouter(dossier.path(), &faux).await;
    let proposition = monde.video(json!({ "prompt": "GHOST" })).await.unwrap();
    monde.generer(&proposition).await.unwrap();
    assert_eq!(monde.fini().await["state"], json!("error"));
    let resume = monde.resume().await;
    assert_eq!(resume["month"]["label"], json!("0,38 $"), "toujours comptée");
    elle_se_retrouve(&monde).await;
    assert_eq!(faux.envois("/api/v1/videos"), 1);
}

async fn sql(monde: &commun_cloud::Monde, texte: &'static str) {
    monde.base.avec(move |c| c.execute_batch(texte)).await.unwrap();
}

/// La base refuse la prise payée (un disque plein) : elle se voit dans cette session, et se retrouve au lancement suivant.
#[tokio::test]
async fn une_prise_payee_que_la_base_refuse_se_retrouve_au_lancement_suivant() {
    let faux = faux_cloud::openrouter(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    {
        let monde = monde_openrouter(dossier.path(), &faux).await;
        sql(
            &monde,
            "CREATE TRIGGER plein BEFORE INSERT ON creations BEGIN SELECT RAISE(ABORT, 'plein'); END",
        )
        .await;
        let proposition = monde.video(json!({})).await.unwrap();
        monde.generer(&proposition).await.unwrap();
        assert_eq!(monde.fini().await["state"], json!("done"));
        sql(&monde, "DROP TRIGGER plein").await;
    }
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    elle_se_retrouve(&monde).await;
    assert_eq!(faux.envois("/api/v1/videos"), 1);
}

/// La vidéo de Runware est notée avec son identifiant dès sa ligne : rien n'est à écrire ensuite pour la retrouver.
#[tokio::test]
async fn une_video_runware_a_son_identifiant_des_sa_ligne() {
    let faux = faux_cloud::runware(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    {
        let monde = monde_runware(dossier.path(), &faux).await;
        sql(
            &monde,
            "CREATE TRIGGER plein BEFORE UPDATE ON depenses_cloud BEGIN SELECT RAISE(ABORT, 'plein'); END",
        )
        .await;
        let proposition = monde.video(json!({ "prompt": "LOST" })).await.unwrap();
        monde.generer(&proposition).await.unwrap();
        assert_eq!(monde.fini().await["state"], json!("error"));
        sql(&monde, "DROP TRIGGER plein").await;
    }
    let monde = monde(dossier.path(), adresses(None, Some(&faux)));
    monde
        .distant
        .garder_la_cle(Compte::Runware, &json!("rw-test"))
        .await
        .unwrap();
    elle_se_retrouve(&monde).await;
    assert_eq!(faux.taches("videoInference"), 1);
}

/// Une image demandée au premier modèle d'images des essais.
async fn image(monde: &commun_cloud::Monde, prompt: &str) -> Value {
    monde
        .proposer(
            &["cloud:seedream-5-5"],
            "Seedream 5.5",
            "create_image",
            json!({ "prompt": prompt }),
        )
        .await
        .unwrap()
}

/// Le disque refuse l'image payée à son arrivée : c'est dit, et « Retrouver » la range une fois la place revenue, sans rien
/// redemander à OpenRouter, qui ne la rend qu'une fois.
#[tokio::test]
async fn une_image_payee_que_le_disque_refuse_se_range_une_fois_la_place_revenue() {
    let faux = faux_cloud::openrouter(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_openrouter(dossier.path(), &faux).await;
    let proposition = image(&monde, "A red fox.").await;
    std::fs::create_dir_all(&monde.sorties).unwrap();
    std::fs::write(monde.sorties.join("image"), "à la place du dossier").unwrap();
    monde.generer(&proposition).await.unwrap();
    let travail = monde.fini().await;
    assert_eq!(travail["state"], json!("error"));
    let dit = travail["error"].as_str().unwrap();
    assert!(
        dit.starts_with("Votre création est payée, mais elle n’a pas pu être enregistrée. ")
            && dit.ends_with(
                " Gardez Axolithe ouvert, corrigez cela, puis cliquez sur « Retrouver » dans Paramètres › Cloud."
            ),
        "{dit}"
    );
    // Le disque refuse toujours : elle reste à retrouver.
    let id = monde.resume().await["lost"][0]["id"].as_str().unwrap().to_owned();
    assert_eq!(monde.distant.retrouver(&id).await.unwrap()["state"], json!("error"));
    std::fs::remove_file(monde.sorties.join("image")).unwrap();
    elle_se_retrouve(&monde).await;
    assert_eq!(monde.lignes().await[0]["cost"], json!(0.028));
    assert_eq!(faux.envois("/api/v1/images"), 1);
}

/// L'image payée est écrite, la base refuse sa prise (un disque plein) : retrouvée au lancement suivant dans son fichier.
#[tokio::test]
async fn une_image_payee_que_la_base_refuse_se_retrouve_au_lancement_suivant() {
    let faux = faux_cloud::openrouter(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    {
        let monde = monde_openrouter(dossier.path(), &faux).await;
        sql(
            &monde,
            "CREATE TRIGGER plein BEFORE INSERT ON creations BEGIN SELECT RAISE(ABORT, 'plein'); END",
        )
        .await;
        let proposition = image(&monde, "A red fox.").await;
        monde.generer(&proposition).await.unwrap();
        assert_eq!(monde.fini().await["state"], json!("done"));
        sql(&monde, "DROP TRIGGER plein").await;
    }
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    elle_se_retrouve(&monde).await;
    assert_eq!(std::fs::read_dir(monde.sorties.join("image")).unwrap().count(), 1);
    assert_eq!(faux.envois("/api/v1/images"), 1);
}

/// « Arrêter », ou Axolithe fermé, pendant que l'image est chez le service : payée, elle est attendue un moment et rangée.
#[tokio::test]
async fn une_image_arretee_avant_la_reponse_du_service_est_rangee() {
    for service in [Compte::OpenRouter, Compte::Runware] {
        let dossier = axolithe_essais::dossier().unwrap();
        let (faux, monde) = match service {
            Compte::OpenRouter => {
                let faux = faux_cloud::openrouter(0).await;
                let monde = monde_openrouter(dossier.path(), &faux).await;
                (faux, monde)
            }
            Compte::Runware => {
                let faux = faux_cloud::runware(0).await;
                let monde = monde_runware(dossier.path(), &faux).await;
                (faux, monde)
            }
        };
        let proposition = image(&monde, "LATE").await;
        monde.generer(&proposition).await.unwrap();
        attendre_que("l'image prise par le service", async || {
            let pris = faux.envois("/api/v1/images") + faux.taches("imageInference");
            (pris == 1).then_some(()).ok_or("aucun envoi")
        })
        .await;
        assert!(monde.distant.arreter(None, None));
        let travail = monde.fini().await;
        assert_eq!(travail["state"], json!("done"), "{travail}");
        assert_eq!(monde.lignes().await[0]["state"], json!("done"));
    }
}

/// Axolithe coupé pendant l'envoi d'une image : elle est dite, et « Retrouver » dit qu'elle est perdue et pourquoi.
#[tokio::test]
async fn une_image_dont_la_reponse_est_perdue_est_dite() {
    let faux = faux_cloud::openrouter(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_openrouter(dossier.path(), &faux).await;
    let proposition = image(&monde, "HANG").await;
    monde.generer(&proposition).await.unwrap();
    assert_eq!(monde.fini().await["state"], json!("error"));
    let resume = monde.resume().await;
    assert_eq!(
        resume["lost"][0]["said"],
        json!("Une image demandée en ligne n’a pas été suivie jusqu’à sa fin : elle a pu être payée.")
    );
    let id = resume["lost"][0]["id"].as_str().unwrap();
    let dite = monde.distant.retrouver(id).await.unwrap();
    assert_eq!(
        (dite["state"].as_str(), dite["said"].as_str()),
        (
            Some("missing"),
            Some(
                "Ce fichier est perdu : OpenRouter ne l’envoie qu’une fois, et il n’a pas pu être enregistré. Vérifiez vos dépenses chez OpenRouter."
            )
        )
    );
    assert_eq!(monde.lignes().await[0]["state"], json!("unknown"), "toujours comptée");
}

/// L'image prise par Runware et payée, sa réponse perdue : redemandée par l'identifiant qu'Axolithe lui avait donné.
#[tokio::test]
async fn une_image_runware_dont_la_reponse_se_perd_se_retrouve() {
    let faux = faux_cloud::runware(0).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let monde = monde_runware(dossier.path(), &faux).await;
    let proposition = image(&monde, "LOST").await;
    monde.generer(&proposition).await.unwrap();
    assert_eq!(monde.fini().await["state"], json!("error"));
    elle_se_retrouve(&monde).await;
    assert_eq!(faux.taches("imageInference"), 1);
}
