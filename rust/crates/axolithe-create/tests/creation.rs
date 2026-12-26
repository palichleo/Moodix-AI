//! La création de la demande à la prise rangée (d'après tests/native-generation-integration.mjs et les essais de
//! ToolRuntime), contre le moteur factice de `commun` : une image faite et rangée, deux acceptations qui n'en lancent
//! qu'une, une création arrêtée qui ne laisse rien, une prise rangée quand la conversation est partie ou la page
//! fermée, et retrouvée au lancement quand le serveur a été tué juste après le fichier ; un choix de l'utilisateur
//! jamais changé en silence.

#![cfg(test)]

mod commun;

use std::time::Duration;

use axolithe_core::file::{Acces, Demande, Genre, Lieu, Politique};
use axolithe_create::demande::Contexte;
use axolithe_create::execution::Acceptation;
use axolithe_essais::{AU_PLUS, attendre_que};
use axolithe_store::{en_cours, prises};
use commun::{Banc, ChatFaux, Conduite, banc_dans, workflow_de};
use serde_json::{Value, json};

const CONVERSATION: &str = "11111111-1111-4111-8111-111111111111";

fn appel(nom: &str, arguments: Value) -> Value {
    json!({
        "id": "call_essai000000000000000001",
        "type": "function",
        "function": { "name": nom, "arguments": arguments.to_string() },
    })
}

fn a_la_main() -> Contexte {
    Contexte {
        conversation: CONVERSATION.into(),
        tour: uuid::Uuid::new_v4().to_string(),
        a_la_main: true,
        ..Contexte::default()
    }
}

async fn proposer_une_image(banc: &Banc, graine: u64) -> Value {
    banc.createur
        .proposer(
            &[appel(
                "create_image",
                json!({ "prompt": "Un renard dans la neige", "workflow": workflow_de("krea2"), "seed": graine }),
            )],
            a_la_main(),
        )
        .await
        .unwrap()
}

fn accepter(proposee: &Value, onglet: &str) -> Acceptation {
    Acceptation {
        id: proposee["requestId"].as_str().unwrap().into(),
        permission: Some("once".into()),
        jeton: proposee["approvalToken"].as_str().map(str::to_string),
        studio: true,
        onglet: onglet.into(),
        bobine: None,
    }
}

/// Sa fin.
async fn attendre(banc: &Banc) -> Value {
    banc.fini().await
}

/// Le moteur a reçu un travail.
async fn attendre_le_moteur(banc: &Banc) {
    attendre_que("un travail chez le moteur", async || {
        if banc.moteur.recus().is_empty() {
            Err("aucun")
        } else {
            Ok(())
        }
    })
    .await;
}

/// La place du modèle de chat dans la file, telle qu'une réponse la prend.
fn place_du_chat() -> Demande {
    Demande::new(Genre::ReponseChat, &[(Lieu::ModeleChat, Acces::Seul)], true)
}

async fn en_cours(banc: &Banc) -> Vec<en_cours::EnCours> {
    banc.base.faire(|c| en_cours::toutes(c)).await.unwrap()
}

#[tokio::test]
async fn une_image_faite_est_rangee_meme_la_page_fermee() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let proposee = proposer_une_image(&banc, 42).await;
    assert_eq!(proposee["tool"], "create_image");
    assert_eq!(proposee["plan"]["parameters"]["seed"], 42);
    banc.createur.accepter(accepter(&proposee, "onglet-1")).await.unwrap();
    // La page se ferme : la création va au bout, et la prise est rangée par le serveur.
    banc.createur.parti("onglet-1");
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    assert_eq!(fini["ownerLeft"], true);
    let fiche = fini["record"].clone();
    assert_eq!(fiche["callId"], "call_essai000000000000000001");
    assert_eq!(fiche["parameters"]["seed"], 42);
    assert_eq!(fiche["parameters"]["seed_given"], true);
    let source = &fiche["outputs"][0]["source"];
    assert_eq!(source["subfolder"], "image");
    let session = std::sync::Arc::default();
    let id = fiche["id"].as_str().unwrap().to_string();
    let lue = banc
        .base
        .faire(move |c| prises::obtenir(c, &session, CONVERSATION, &id, false))
        .await
        .unwrap();
    assert_eq!(lue["outputs"][0]["take"], 1);
    // Faite ici : son temps entier compté, le moteur à part.
    assert!(
        lue["parameters"]["generation_time"]["total_ms"].as_u64().is_some(),
        "{lue:?}"
    );
    assert!(en_cours(&banc).await.is_empty(), "plus rien à reprendre");
    // Le moteur a reçu un travail, la graine de l'utilisateur, le nom du fichier à venir.
    let recus = banc.moteur.recus();
    assert_eq!(recus.len(), 1);
    assert_eq!(recus[0]["parameters"]["seed"], 42);
    assert_eq!(recus[0]["parameters"]["prompt"], "Un renard dans la neige");
    assert!(recus[0]["outputName"].as_str().unwrap().contains("krea-2"));
}

#[tokio::test]
async fn deux_acceptations_de_la_meme_proposition_n_en_lancent_qu_une() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Attend;
    let proposee = proposer_une_image(&banc, 7).await;
    let (un, deux) = tokio::join!(
        banc.createur.accepter(accepter(&proposee, "")),
        banc.createur.accepter(accepter(&proposee, ""))
    );
    assert!(un.is_ok() != deux.is_ok(), "{un:?} / {deux:?}");
    let refus = un.err().or(deux.err()).unwrap();
    assert!(
        matches!(
            refus.texte().as_str(),
            "Une opération GPU est déjà en cours." | "Cet appel a expiré. Relancez la demande."
        ),
        "{}",
        refus.texte()
    );
    banc.moteur.relache.notify_one();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done");
    assert_eq!(banc.moteur.recus().len(), 1);
    // Acceptée, la proposition n'est plus : une troisième acceptation le dit.
    let encore = banc.createur.accepter(accepter(&proposee, "")).await.unwrap_err();
    assert_eq!(encore.texte(), "Cet appel a expiré. Relancez la demande.");
}

/// La page lâche « Générer » pendant que le moteur se dit prêt (rechargée, fermée : le serveur HTTP abandonne alors la
/// demande, et la future de l'acceptation avec elle). La création va au bout comme avant, la carte est rendue, et
/// l'application peut encore s'arrêter.
#[tokio::test]
async fn une_acceptation_lachee_par_la_page_va_au_bout_et_rend_la_carte() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.demarrage.lock().unwrap() = Duration::from_millis(300);
    let proposee = proposer_une_image(&banc, 11).await;
    let lachee = tokio::time::timeout(
        Duration::from_millis(50),
        banc.createur.accepter(accepter(&proposee, "onglet-1")),
    )
    .await;
    assert!(lachee.is_err(), "la demande est lâchée pendant la vérification");
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    assert_eq!(banc.moteur.recus().len(), 1);
    assert!(!banc.createur.active(), "la carte est rendue");
    assert!(banc.file.en_cours().is_empty(), "{:?}", banc.file.en_cours());
    tokio::time::timeout(AU_PLUS, banc.createur.fermer())
        .await
        .expect("l'application s'arrête");
}

/// La carte pas rendue après un échec, « Reprendre » est lâché par la page pendant que le moteur la rend : la carte est
/// rendue quand même, la création n'est plus « releasing » pour toujours, et l'application peut s'arrêter.
#[tokio::test]
async fn reprendre_la_carte_lache_par_la_page_va_au_bout() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Echoue;
    *banc.moteur.liberation.lock().unwrap() = (Duration::ZERO, true);
    let proposee = proposer_une_image(&banc, 12).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(
        (fini["state"].as_str(), fini["blocked"].as_bool()),
        (Some("error"), Some(true)),
        "{fini}"
    );
    assert!(banc.createur.active(), "la carte n'est pas rendue");
    *banc.moteur.liberation.lock().unwrap() = (Duration::from_millis(200), false);
    let mut reprise = Box::pin(banc.createur.reprendre_la_carte());
    let premier = std::future::poll_fn(|cx| std::task::Poll::Ready(reprise.as_mut().poll(cx))).await;
    assert!(premier.is_pending());
    drop(reprise);
    attendre_que("la carte rendue", async || {
        if banc.createur.active() {
            Err(banc.createur.etat_dit(false).unwrap_or_default())
        } else {
            Ok(())
        }
    })
    .await;
    assert!(banc.file.en_cours().is_empty(), "{:?}", banc.file.en_cours());
    tokio::time::timeout(AU_PLUS, banc.createur.fermer())
        .await
        .expect("l'application s'arrête");
}

#[tokio::test]
async fn une_creation_arretee_rend_la_carte_sans_fichier_ni_prise() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Attend;
    let proposee = proposer_une_image(&banc, 3).await;
    let partie = banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    let travail = partie["id"].as_str().unwrap().to_string();
    attendre_le_moteur(&banc).await;
    assert!(banc.createur.active());
    assert_eq!(en_cours(&banc).await.len(), 1, "gardée avant le moteur");
    banc.createur.arreter(None, Some(&travail)).unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "cancelled");
    assert_eq!(fini["error"], "Génération arrêtée.");
    assert!(fini.get("record").is_none());
    assert!(!banc.createur.active(), "la carte est rendue");
    assert!(en_cours(&banc).await.is_empty());
    let nom = banc.moteur.recus()[0]["outputName"].as_str().unwrap().to_string();
    let sorties = dossier.path().join("sorties");
    assert!(
        !sorties.join(format!("{nom}.png.tmp")).exists(),
        "rien d'écrit à moitié"
    );
    assert!(!sorties.join("image").join(format!("{nom}.png")).exists());
    let session = std::sync::Arc::default();
    let prises = banc
        .base
        .faire(move |c| prises::liste(c, &session, CONVERSATION, false, false))
        .await
        .unwrap();
    assert!(prises.is_empty(), "aucune prise fantôme");
    // Une autre création peut partir.
    *banc.moteur.conduite.lock().unwrap() = Conduite::Reussit;
    let seconde = proposer_une_image(&banc, 4).await;
    banc.createur.accepter(accepter(&seconde, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
}

/// Arrêtée à l'instant où son avancée bouge : sa fin dit cette part, sans qu'on ait eu à la regarder entre-temps.
#[tokio::test]
async fn une_creation_arretee_dit_ou_elle_en_etait_a_cet_instant() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Attend;
    let proposee = proposer_une_image(&banc, 5).await;
    let partie = banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    let en_route = attendre_que("sa première étape", async || {
        let vue = banc.createur.etat_dit(false).unwrap_or_default();
        if vue["phase"] == "creation" { Ok(vue) } else { Err(vue) }
    })
    .await;
    assert!(en_route.get("part").is_none(), "pas arrêtée : {en_route}");
    let arretee = banc
        .createur
        .arreter(None, partie["id"].as_str())
        .unwrap()
        .unwrap_or_default();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "cancelled", "{fini}");
    assert!(
        fini["part"].as_f64().is_some_and(|part| part > 0.0 && part < 1.0),
        "{fini}"
    );
    assert_eq!(fini["part"], arretee["part"], "elle ne bouge plus");

    // Arrêtée pendant qu'elle se prépare : rien n'est fait, elle ne dit rien.
    *banc.monde.lecture.lock().unwrap() = Duration::from_millis(100);
    let seconde = proposer_une_image(&banc, 6).await;
    let partie = banc.createur.accepter(accepter(&seconde, "")).await.unwrap();
    banc.createur.arreter(None, partie["id"].as_str()).unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(
        (&fini["state"], fini.get("part")),
        (&json!("cancelled"), None),
        "{fini}"
    );
}

#[tokio::test]
async fn la_prise_est_rangee_meme_si_sa_conversation_est_partie() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Attend;
    let proposee = proposer_une_image(&banc, 5).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    attendre_le_moteur(&banc).await;
    // La conversation est supprimée pendant la création (ce que le serveur dit à la création).
    banc.createur.oublier_conversation(CONVERSATION);
    banc.moteur.relache.notify_one();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    let id = fini["record"]["id"].as_str().unwrap().to_string();
    let nombre: i64 = banc
        .base
        .avec(move |c| c.query_row("SELECT COUNT(*) FROM creations WHERE id = ?1", [id], |l| l.get(0)))
        .await
        .unwrap();
    assert_eq!(nombre, 1, "le fichier créé est rangé");
}

#[tokio::test]
async fn une_prise_faite_quand_le_serveur_est_tue_est_retrouvee_au_lancement() {
    let dossier = axolithe_essais::dossier().unwrap();
    let id_de_la_prise;
    {
        let banc = banc_dans(dossier.path());
        *banc.moteur.conduite.lock().unwrap() = Conduite::EcritPuisSeTait;
        let proposee = proposer_une_image(&banc, 9).await;
        let partie = banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
        id_de_la_prise = partie["id"].as_str().unwrap().to_string();
        attendre_le_moteur(&banc).await;
        // Le serveur est tué : rien d'autre ne se fait (ni rangement, ni arrêt).
        assert_eq!(en_cours(&banc).await.len(), 1);
        drop(banc);
    }
    let relance = banc_dans(dossier.path());
    let reprise = relance.createur.reprendre_au_lancement().await.unwrap();
    assert_eq!(reprise.rangees, vec![id_de_la_prise.clone()]);
    assert!(en_cours(&relance).await.is_empty());
    let session = std::sync::Arc::default();
    let id = id_de_la_prise.clone();
    let lue = relance
        .base
        .faire(move |c| prises::obtenir(c, &session, CONVERSATION, &id, false))
        .await
        .unwrap();
    assert_eq!(lue["callId"], "call_essai000000000000000001");
    assert_eq!(lue["parameters"]["seed"], 9);
    assert_eq!(lue["outputs"][0]["take"], 1);
    // Le temps de son moteur se lit (de sa ligne gardée à la fiche du moteur) ; le temps entier, non.
    assert!(
        lue["parameters"]["generation_duration_ms"].as_u64().is_some(),
        "{lue:?}"
    );
    assert_eq!(
        lue["parameters"]["runner_duration_ms"],
        lue["parameters"]["generation_duration_ms"]
    );
    assert!(lue["parameters"].get("generation_time").is_none());
    // Reprise deux fois : c'est la même prise.
    let encore = relance.createur.reprendre_au_lancement().await.unwrap();
    assert!(encore.rangees.is_empty());
}

#[tokio::test]
async fn une_creation_que_le_moteur_n_a_pas_faite_est_oubliee_au_lancement() {
    let dossier = axolithe_essais::dossier().unwrap();
    {
        let banc = banc_dans(dossier.path());
        *banc.moteur.conduite.lock().unwrap() = Conduite::Attend;
        let proposee = proposer_une_image(&banc, 10).await;
        banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
        attendre_le_moteur(&banc).await;
        drop(banc);
    }
    let relance = banc_dans(dossier.path());
    let reprise = relance.createur.reprendre_au_lancement().await.unwrap();
    assert!(reprise.rangees.is_empty());
    assert_eq!(reprise.oubliees.len(), 1);
    assert!(en_cours(&relance).await.is_empty());
    let restes: Vec<_> = std::fs::read_dir(dossier.path().join("sorties"))
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
        .collect();
    assert!(restes.is_empty(), "le fichier à moitié écrit est effacé");
}

#[tokio::test]
async fn animer_en_720p_garde_la_taille_choisie_en_passant_en_qualite_finale() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let proposee = banc
        .createur
        .proposer(
            &[appel(
                "create_video",
                json!({ "prompt": "Le vent", "workflow": workflow_de("ltx25"), "stage": "draft", "seed": 42 }),
            )],
            a_la_main(),
        )
        .await
        .unwrap();
    let revue = banc
        .createur
        .reviser(&json!({
            "requestId": proposee["requestId"],
            "approvalToken": proposee["approvalToken"],
            "edits": { "width": 768, "height": 768, "stage": "final" },
        }))
        .await
        .unwrap();
    let parametres = &revue["plan"]["parameters"];
    assert_eq!(parametres["stage"], "final");
    assert_eq!(parametres["width"], 768);
    assert_eq!(parametres["height"], 768);
    banc.createur.accepter(accepter(&revue, "")).await.unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    let recu = &banc.moteur.recus()[0]["parameters"];
    assert_eq!(recu["width"], 768);
    assert_eq!(recu["height"], 768);
    assert_eq!(recu["seed"], 42);
}

#[tokio::test]
async fn un_choix_de_l_utilisateur_n_est_jamais_change_en_silence() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let proposee = proposer_une_image(&banc, 1234).await;
    // La taille changée sur la carte : la création la garde, la graine aussi.
    let revue = banc
        .createur
        .reviser(&json!({
            "requestId": proposee["requestId"],
            "approvalToken": proposee["approvalToken"],
            "edits": { "width": 1344, "height": 768 },
        }))
        .await
        .unwrap();
    assert_eq!(revue["plan"]["parameters"]["width"], 1344);
    assert_eq!(revue["plan"]["parameters"]["seed"], 1234);
    assert_ne!(revue["requestId"], proposee["requestId"], "une nouvelle proposition");
    banc.createur.accepter(accepter(&revue, "")).await.unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    let recu = &banc.moteur.recus()[0];
    assert_eq!(recu["parameters"]["width"], 1344);
    assert_eq!(recu["parameters"]["height"], 768);
    assert_eq!(recu["parameters"]["seed"], 1234);
    assert_eq!(fini["record"]["parameters"]["user_overrides"]["width"], 1344);
    // Un modèle nommé qui ne fait pas ce verbe est refusé en mots, jamais remplacé par un autre.
    let refus = banc
        .createur
        .proposer(
            &[appel(
                "create_image",
                json!({ "prompt": "x", "workflow": workflow_de("ltx25") }),
            )],
            a_la_main(),
        )
        .await
        .unwrap_err();
    assert!(refus.texte().starts_with("Le workflow "), "{}", refus.texte());
}

#[tokio::test]
async fn une_serie_propose_ses_images_une_a_une() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let premiere = banc
        .createur
        .proposer(
            &[appel(
                "create_image",
                json!({ "prompt": "Un chat", "series": ["Un chien"], "workflow": workflow_de("krea2") }),
            )],
            a_la_main(),
        )
        .await
        .unwrap();
    assert_eq!(premiere["series"]["total"], 2);
    let serie = premiere["series"]["id"].as_str().unwrap().to_string();
    banc.createur.accepter(accepter(&premiere, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
    let seconde = banc.createur.suivante(&serie).await.unwrap();
    assert_eq!(seconde["series"]["index"], 2);
    assert_eq!(seconde["autoAllow"], true, "elle suit la première");
    assert_eq!(seconde["plan"]["prompt"], "Un chien");
    let fin = banc.createur.suivante(&serie).await.unwrap_err();
    assert_eq!(
        fin.texte(),
        "Cette série est terminée ou a expiré : redemandez les images qui manquent."
    );
}

/// Le modèle par défaut changé pendant une série : ses images suivantes restent sur celui que la première montrait.
#[tokio::test]
async fn une_serie_garde_son_modele_quand_le_defaut_change() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.monde.par_defaut.lock().unwrap() = Some(workflow_de("krea2"));
    let arguments = json!({ "prompt": "Un chat", "series": ["Un chien"] });
    let premiere = banc
        .createur
        .proposer(&[appel("create_image", arguments)], a_la_main())
        .await
        .unwrap();
    let serie = premiere["series"]["id"].as_str().unwrap().to_string();
    banc.createur.accepter(accepter(&premiere, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
    *banc.monde.par_defaut.lock().unwrap() = Some(workflow_de("moss"));
    let seconde = banc.createur.suivante(&serie).await.unwrap();
    assert_eq!(seconde["workflowName"], premiere["workflowName"], "{seconde}");
    assert_eq!(seconde["autoAllow"], true, "elle suit la première");
}

#[tokio::test]
async fn le_studio_liste_les_modeles_prets_de_chaque_verbe() {
    use axolithe_create::monde::Monde;
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let monde = commun::monde_de(&banc);
    let workflows = monde.workflows().await.unwrap();
    let familles = monde.familles();
    let catalogue = axolithe_agent::catalogue::Catalogue {
        workflows: &workflows,
        familles: &familles,
    };
    let studio = catalogue.studio(axolithe_agent::catalogue::ContexteStudio::default());
    let images: Vec<&str> = studio["create_image"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(images.contains(&"Krea 2"), "{images:?}");
    let actions = catalogue.actions();
    assert_eq!(actions["upscale"], json!(["video", "image"]), "{actions}");
    // « Modifier » une image : un modèle prêt en prend une, sinon personne.
    let modifie = |workflows: &[Value]| {
        axolithe_agent::catalogue::Catalogue {
            workflows,
            familles: &familles,
        }
        .actions()["edit"]
            .clone()
    };
    assert_eq!(modifie(&workflows), json!(["image"]));
    assert_eq!(modifie(&[]), json!([]));
}

async fn prises_de(banc: &Banc) -> Vec<serde_json::Map<String, Value>> {
    let session = std::sync::Arc::default();
    banc.base
        .faire(move |c| prises::liste(c, &session, CONVERSATION, false, false))
        .await
        .unwrap()
}

/// Le moteur répond une erreur après avoir écrit son fichier entier et sa fiche (un plantage en rendant la carte) :
/// la prise est rangée, comme elle le serait au lancement suivant.
#[tokio::test]
async fn une_prise_ecrite_avant_un_echec_du_moteur_est_rangee() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::EcritPuisEchoue;
    let proposee = proposer_une_image(&banc, 21).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    assert_eq!(fini["record"]["parameters"]["seed"], 21);
    assert_eq!(prises_de(&banc).await.len(), 1);
    assert!(en_cours(&banc).await.is_empty());
}

/// « Arrêter » quand le moteur a déjà écrit le fichier entier et sa fiche : la prise est rangée. Sans fichier entier,
/// rien : ni prise, ni reste.
#[tokio::test]
async fn arreter_apres_le_fichier_entier_range_la_prise_sinon_rien() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::EcritPuisSeTait;
    let proposee = proposer_une_image(&banc, 22).await;
    let partie = banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    attendre_le_moteur(&banc).await;
    banc.createur.arreter(None, partie["id"].as_str()).unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    assert_eq!(prises_de(&banc).await.len(), 1);
    assert!(en_cours(&banc).await.is_empty());

    *banc.moteur.conduite.lock().unwrap() = Conduite::FicheSansFichier;
    let seconde = proposer_une_image(&banc, 23).await;
    banc.createur.accepter(accepter(&seconde, "")).await.unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "error", "{fini}");
    assert_eq!(prises_de(&banc).await.len(), 1, "aucune prise d'un fichier pas entier");
    assert!(en_cours(&banc).await.is_empty());
}

/// La première image d'une série de deux, faite dans le Chat ; le numéro de sa série.
async fn premiere_image_d_une_serie(banc: &Banc) -> String {
    let premiere = banc
        .createur
        .proposer(
            &[appel(
                "create_image",
                json!({ "prompt": "Un chat", "series": ["Un chien"], "workflow": workflow_de("krea2") }),
            )],
            Contexte {
                conversation: CONVERSATION.into(),
                tour: uuid::Uuid::new_v4().to_string(),
                ..Contexte::default()
            },
        )
        .await
        .unwrap();
    banc.createur
        .accepter(Acceptation {
            studio: false,
            ..accepter(&premiere, "")
        })
        .await
        .unwrap();
    assert_eq!(attendre(banc).await["state"], "done");
    premiere["series"]["id"].as_str().unwrap().to_string()
}

/// Entre deux images d'une série du Chat, le modèle de chat reste hors de la carte : la suivante va venir.
#[tokio::test]
async fn entre_deux_images_d_une_serie_le_modele_de_chat_reste_hors_de_la_carte() {
    let dossier = axolithe_essais::dossier().unwrap();
    let chat = std::sync::Arc::new(ChatFaux::new());
    let une_heure = Duration::from_secs(60 * 60);
    let banc = commun::banc_qui_attend_la_suivante(dossier.path(), chat.clone(), une_heure);
    let serie = premiere_image_d_une_serie(&banc).await;
    // La première est faite pour de bon : plus rien d'elle ne tourne.
    attendre_que("la place du modèle de chat rendue", async || {
        let prise = banc.file.prendre(place_du_chat(), Politique::SiLibre).await;
        prise.map(drop).map_err(|refus| format!("{refus:?}"))
    })
    .await;
    assert_eq!(chat.journal(), ["cédé"]);
    banc.createur.suivante(&serie).await.unwrap();
    assert_eq!(chat.journal(), ["cédé"]);
}

/// La page tarde : il revient. L'image suivante demandée pendant ce retour l'attend (`await this.returning`), au lieu
/// de lui reprendre la carte pendant qu'il se charge.
#[tokio::test]
async fn l_image_suivante_d_une_serie_attend_le_modele_de_chat_qui_revient() {
    let dossier = axolithe_essais::dossier().unwrap();
    let chat = std::sync::Arc::new(ChatFaux::long_a_revenir());
    let banc = commun::banc_avec_chat(dossier.path(), chat.clone());
    let serie = premiere_image_d_une_serie(&banc).await;
    chat.attendre_le_journal(&["cédé", "revient"]).await;
    let suivante = async {
        banc.createur.suivante(&serie).await.unwrap();
        chat.noter("suivante");
    };
    let retour = async {
        // Le temps qu'elle soit demandée, et de voir qu'elle l'attend.
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(chat.journal(), ["cédé", "revient"]);
        chat.charge.as_ref().unwrap().notify_one();
    };
    tokio::join!(suivante, retour);
    assert_eq!(chat.journal(), ["cédé", "revient", "revenu", "suivante"]);
}

/// Deux cartes (le bloc des cartes graphiques) : la création tient la sienne dans la file, et le modèle de chat tout
/// entier sur l'autre reste où il est ; rien ne revient après (« a creation leaves the local LLM where it is only when
/// it is apart, all of it on its cards »).
#[tokio::test]
async fn sur_deux_cartes_la_creation_tient_la_sienne_et_le_chat_reste() {
    let dossier = axolithe_essais::dossier().unwrap();
    let chat = std::sync::Arc::new(ChatFaux::new());
    let banc = commun::banc_avec_chat(dossier.path(), chat.clone());
    // Partagé, ou dans le doute : comme avant.
    let proposee = proposer_une_image(&banc, 51).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
    assert_eq!(chat.journal(), vec!["cédé"]);
    // À part, sur la seconde carte : il reste, rien ne revient.
    chat.journal.lock().unwrap().clear();
    chat.arrete.store(false, std::sync::atomic::Ordering::SeqCst);
    chat.a_part.store(true, std::sync::atomic::Ordering::SeqCst);
    banc.moteur.carte.store(1, std::sync::atomic::Ordering::SeqCst);
    *banc.moteur.demarrage.lock().unwrap() = Duration::from_millis(200);
    let proposee = proposer_une_image(&banc, 52).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    let tenues: Vec<Lieu> = banc
        .file
        .vue()
        .into_iter()
        .filter(|vue| vue.genre == Genre::Creation)
        .flat_map(|vue| vue.lieux)
        .collect();
    assert!(tenues.contains(&Lieu::Carte(1)), "{tenues:?}");
    assert!(!tenues.contains(&Lieu::Carte(0)), "{tenues:?}");
    // Le modèle de chat reste où il est : ses réponses ne s'arrêtent pas pendant la création.
    assert!(!tenues.contains(&Lieu::ModeleChat), "{tenues:?}");
    // La carte de l'autre moteur reste libre pendant la création.
    let autre = banc
        .file
        .prendre(
            Demande::new(Genre::Dictee, &[(Lieu::Carte(0), Acces::Seul)], false),
            Politique::SiLibre,
        )
        .await;
    assert!(autre.is_ok());
    drop(autre);
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    assert!(chat.journal().is_empty(), "{:?}", chat.journal());
}

/// La carte prise à côté du modèle de chat n'a pas la place : la création passe d'elle-même sur la plus grande, dont le
/// modèle de chat sort puis où il revient. Un autre échec, ou la plus grande déjà prise : il est dit, comme avant.
#[tokio::test]
async fn une_creation_trop_grande_pour_la_carte_libre_passe_sur_la_plus_grande() {
    let dossier = axolithe_essais::dossier().unwrap();
    let chat = std::sync::Arc::new(ChatFaux::new());
    chat.a_part.store(true, std::sync::atomic::Ordering::SeqCst);
    let banc = commun::banc_avec_chat(dossier.path(), chat.clone());
    banc.moteur.carte.store(1, std::sync::atomic::Ordering::SeqCst);
    *banc.moteur.grande.lock().unwrap() = Some(axolithe_create::monde::CarteChoisie::default());
    *banc.moteur.conduite.lock().unwrap() = Conduite::TropPetite;
    let proposee = proposer_une_image(&banc, 61).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    assert_eq!(*banc.moteur.prises.lock().unwrap(), [1, 0]);
    assert_eq!(banc.moteur.recus().len(), 2);
    assert_eq!(chat.journal(), ["cédé"]);
    // Finie, elle ne tient plus aucune carte.
    attendre_que("les cartes rendues", async || {
        let vue = banc.file.vue();
        if vue.is_empty() {
            Ok(())
        } else {
            Err(format!("{vue:?}"))
        }
    })
    .await;
    // Un échec qui n'est pas la mémoire : dit aussitôt.
    *banc.moteur.conduite.lock().unwrap() = Conduite::Echoue;
    let proposee = proposer_une_image(&banc, 62).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "error");
    assert_eq!(*banc.moteur.prises.lock().unwrap(), [1, 0, 1]);
    // La plus grande n'y suffit pas non plus : dit.
    *banc.moteur.conduite.lock().unwrap() = Conduite::SansMemoire;
    let proposee = proposer_une_image(&banc, 63).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "error");
    assert_eq!(*banc.moteur.prises.lock().unwrap(), [1, 0, 1, 1, 0]);
}

/// La carte du modèle de chat va à une création : la réponse qui s'écrit finit d'abord, jamais coupée ; la place du
/// modèle de chat reste tenue pendant toute la création (les réponses suivantes attendent), puis elle est rendue.
#[tokio::test]
async fn une_creation_attend_la_reponse_en_cours_et_tient_la_place_du_chat_jusqu_a_sa_fin() {
    let dossier = axolithe_essais::dossier().unwrap();
    let chat = std::sync::Arc::new(ChatFaux::new());
    let banc = commun::banc_avec_chat(dossier.path(), chat.clone());
    // La création se fait jusqu'à ce que l'essai la relâche.
    *banc.moteur.conduite.lock().unwrap() = Conduite::Attend;
    // Une réponse du chat s'écrit quand la création est acceptée.
    let reponse = banc.file.prendre(place_du_chat(), Politique::SiLibre).await.unwrap();
    let proposee = proposer_une_image(&banc, 61).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        chat.journal().is_empty(),
        "déchargé sous la réponse : {:?}",
        chat.journal()
    );
    drop(reponse);
    attendre_le_moteur(&banc).await;
    assert_eq!(chat.journal(), ["cédé"]);
    // Pendant la création, une réponse attend sa place.
    let tenues: Vec<Lieu> = banc
        .file
        .vue()
        .into_iter()
        .filter(|vue| vue.genre == Genre::Creation)
        .flat_map(|vue| vue.lieux)
        .collect();
    assert!(tenues.contains(&Lieu::ModeleChat), "{tenues:?}");
    assert!(banc.file.prendre(place_du_chat(), Politique::SiLibre).await.is_err());
    banc.moteur.relache.notify_one();
    assert_eq!(attendre(&banc).await["state"], "done");
    // Finie, le modèle de chat rendu : une réponse a sa place.
    let place = banc.file.prendre(place_du_chat(), Politique::Attendre);
    assert!(tokio::time::timeout(AU_PLUS, place).await.unwrap().is_ok());
}

/// « Arrêter » juste après « Toujours » (la création acceptée, son réglage gardé, la carte pas encore prise) : le modèle
/// de chat n'est jamais déchargé (« cancelling while global approval is saved never unloads the language model »).
#[tokio::test]
async fn arreter_avant_la_carte_ne_decharge_jamais_le_modele_de_chat() {
    let dossier = axolithe_essais::dossier().unwrap();
    let chat = std::sync::Arc::new(ChatFaux::new());
    let banc = commun::banc_avec_chat(dossier.path(), chat.clone());
    let proposee = proposer_une_image(&banc, 31).await;
    *banc.monde.lecture.lock().unwrap() = Duration::from_millis(100);
    let partie = banc
        .createur
        .accepter(Acceptation {
            permission: Some("always".into()),
            studio: false,
            ..accepter(&proposee, "")
        })
        .await
        .unwrap();
    banc.createur.arreter(None, partie["id"].as_str()).unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "cancelled", "{fini}");
    assert!(chat.journal().is_empty(), "{:?}", chat.journal());
    assert!(banc.moteur.recus().is_empty());
    let gardes = banc.createur.reglages().await;
    assert!(
        axolithe_create::execution::part_seule(&gardes),
        "« Toujours » est gardé : la Création locale passe à « Tout autoriser »"
    );
}

// Repris des essais de ToolRuntime (tests/tool-runtime.mjs, tests/native-tool-runtime.mjs, tests/proposal-start.mjs),
// un par un, sur le créateur entier (rust/juge/CREATION.md).

/// (0.6.314) Arrêtée pendant que le moteur se dit prêt : dite arrêtée, pas échouée dans les mots du moteur.
#[tokio::test]
async fn arretee_pendant_la_verification_du_moteur_est_dite_arretee() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    // Il ne se dit jamais prêt avant l'arrêt.
    *banc.moteur.demarrage.lock().unwrap() = Duration::from_secs(60 * 60);
    let proposee = proposer_une_image(&banc, 41).await;
    let id = proposee["requestId"].as_str().unwrap();
    let arret = async {
        attendre_que("la vérification du moteur", async || {
            let etat = banc.createur.etat_dit(false).unwrap_or_default();
            if etat["state"] == "checking" { Ok(()) } else { Err(etat) }
        })
        .await;
        banc.createur.arreter(Some(id), None).unwrap();
    };
    let (acceptee, ()) = tokio::join!(banc.createur.accepter(accepter(&proposee, "")), arret);
    let refus = acceptee.unwrap_err();
    assert_eq!(refus.texte(), "Génération arrêtée.");
    let etat = banc.createur.etat_dit(false).unwrap();
    assert_eq!(
        (etat["state"].as_str(), etat["error"].as_str()),
        (Some("cancelled"), Some("Génération arrêtée."))
    );
    assert!(banc.moteur.recus().is_empty());
    assert!(!banc.createur.active());
}

/// Arrêtée au même moment, vue de la file et de la boucle : partie puis arrêtée, qu'elles suivent comme une autre. Un vrai
/// refus reste un refus.
#[tokio::test]
async fn arretee_pendant_la_verification_elle_se_suit_comme_une_creation_arretee() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.demarrage.lock().unwrap() = Duration::from_secs(60 * 60);
    let proposee = proposer_une_image(&banc, 41).await;
    let arret = async {
        attendre_que("la vérification du moteur", async || {
            let etat = banc.createur.etat_dit(false).unwrap_or_default();
            if etat["state"] == "checking" { Ok(()) } else { Err(etat) }
        })
        .await;
        banc.createur.arreter(None, None).unwrap();
    };
    let (suivie, ()) = tokio::join!(banc.createur.accepter_et_suivre(accepter(&proposee, "")), arret);
    assert_eq!(suivie.unwrap()["state"], "cancelled");
    let encore = banc.createur.accepter_et_suivre(accepter(&proposee, "")).await;
    assert!(encore.is_err(), "{encore:?}");
}

/// Une image d'une série qui échoue, « Relancer » : refaite seule, plus une image de sa série ; « Modifier la
/// proposition » (0.6.558) attend « Générer » quels que soient les réglages.
#[tokio::test]
async fn relancer_une_image_de_serie_ratee_la_fait_seule_et_modifier_attend_generer() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Echoue;
    let premiere = banc
        .createur
        .proposer(
            &[appel(
                "create_image",
                json!({ "prompt": "Un chat", "series": ["Un chien"], "workflow": workflow_de("krea2"), "seed": 3 }),
            )],
            a_la_main(),
        )
        .await
        .unwrap();
    banc.createur.accepter(accepter(&premiere, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "error");
    let id = premiere["requestId"].as_str().unwrap();
    let encore = banc.createur.relancer(id, false).await.unwrap();
    assert!(encore.get("series").is_none(), "{encore}");
    assert_ne!(encore["requestId"], premiere["requestId"]);
    assert_ne!(encore["call"]["id"], premiere["call"]["id"], "un appel à lui");
    let arguments: Value = serde_json::from_str(encore["call"]["function"]["arguments"].as_str().unwrap()).unwrap();
    assert!(arguments.get("series").is_none());
    assert_eq!(encore["plan"]["parameters"]["seed"], 3);
    let modifiee = banc.createur.relancer(id, true).await.unwrap();
    assert_eq!(modifiee["autoAllow"], false);
    let seule = banc
        .createur
        .accepter(Acceptation {
            permission: Some("auto".into()),
            ..accepter(&modifiee, "")
        })
        .await
        .unwrap_err();
    assert_eq!(seule.statut, 403, "elle attend « Générer » : {}", seule.texte());
    // Retrouvée par son appel, comme une conversation rouverte la demande : les mêmes réglages.
    let appel = premiere["call"]["id"].as_str().unwrap();
    let relue = banc
        .createur
        .relancer_l_appel(CONVERSATION, appel, false)
        .await
        .unwrap();
    assert_eq!(relue["plan"]["parameters"]["seed"], 3);
    assert_ne!(relue["call"]["id"], premiere["call"]["id"]);
    for (conversation, appel) in [
        (CONVERSATION, "inconnu"),
        ("99999999-2222-4333-8444-555555555555", appel),
    ] {
        let refus = banc
            .createur
            .relancer_l_appel(conversation, appel, false)
            .await
            .unwrap_err();
        assert_eq!(refus.code, axolithe_core::Code::NePeutPlusEtreRelancee);
    }
}

/// (0.6.403) La conversation effacée : ce qui y a été fait ne se relance plus depuis une page restée ouverte.
#[tokio::test]
async fn une_creation_d_une_conversation_effacee_ne_se_relance_plus() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Echoue;
    let proposee = proposer_une_image(&banc, 42).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    attendre(&banc).await;
    banc.createur.oublier_conversation(CONVERSATION);
    let refus = banc
        .createur
        .relancer(proposee["requestId"].as_str().unwrap(), false)
        .await
        .unwrap_err();
    assert_eq!(
        refus.texte(),
        "Cette génération ne peut plus être relancée : demandez-la de nouveau."
    );
}

/// « Tout autoriser » : une image, un son et une vidéo partent sans clic, avec le jeton de leur proposition.
#[tokio::test]
async fn en_tout_autoriser_une_image_un_son_et_une_video_partent_seuls() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    commun::tout_autoriser(&banc).await;
    for (famille, verbe) in [
        ("krea2", "create_image"),
        ("moss_sfx", "create_audio"),
        ("ltx25", "create_video"),
    ] {
        let proposee = banc
            .createur
            .proposer(
                &[appel(
                    verbe,
                    json!({ "prompt": "Le vent", "workflow": workflow_de(famille), "seed": 1 }),
                )],
                a_la_main(),
            )
            .await
            .unwrap();
        assert_eq!(proposee["autoAllow"], true, "{famille}");
        let seule = |jeton: Option<&str>| Acceptation {
            permission: Some("auto".into()),
            jeton: jeton.map(str::to_string),
            ..accepter(&proposee, "")
        };
        banc.createur.accepter(seule(Some("autre"))).await.unwrap_err();
        banc.createur
            .accepter(seule(proposee["approvalToken"].as_str()))
            .await
            .unwrap();
        let fini = attendre(&banc).await;
        assert_eq!(fini["state"], "done", "{famille} : {fini}");
    }
}

/// En « Demander », un son et une vidéo se confirment avec le jeton de leur proposition, jamais par « Toujours » ni
/// seuls.
#[tokio::test]
async fn un_son_et_une_video_demandent_chacun_leur_confirmation() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    for (famille, verbe, quoi) in [("moss_sfx", "create_audio", "son"), ("ltx25", "create_video", "vidéo")] {
        let proposee = banc
            .createur
            .proposer(
                &[appel(
                    verbe,
                    json!({ "prompt": "Le vent", "workflow": workflow_de(famille), "seed": 1 }),
                )],
                a_la_main(),
            )
            .await
            .unwrap();
        assert_eq!(proposee["autoAllow"], false, "{famille}");
        for (permission, jeton) in [
            (Some("always"), proposee["approvalToken"].as_str()),
            (Some("auto"), proposee["approvalToken"].as_str()),
            (Some("once"), Some("autre")),
            (None, proposee["approvalToken"].as_str()),
        ] {
            let refus = banc
                .createur
                .accepter(Acceptation {
                    permission: permission.map(str::to_string),
                    jeton: jeton.map(str::to_string),
                    ..accepter(&proposee, "")
                })
                .await
                .unwrap_err();
            assert_eq!(refus.statut, 403, "{famille} {permission:?}");
            assert_eq!(
                refus.texte(),
                format!("Chaque {quoi} nécessite une confirmation explicite de cette proposition."),
            );
        }
        banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
        let fini = attendre(&banc).await;
        assert_eq!(fini["state"], "done", "{fini}");
        assert_eq!(fini["media"], if quoi == "son" { "audio" } else { "video" });
    }
}

/// (0.6.538) « Arrêter » arrête le moteur aussitôt, et la série de l'image en cours : la suivante ne se propose plus.
#[tokio::test]
async fn arreter_une_image_arrete_sa_serie() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Attend;
    let premiere = banc
        .createur
        .proposer(
            &[appel(
                "create_image",
                json!({ "prompt": "Un chat", "series": ["Un chien", "Un loup"], "workflow": workflow_de("krea2") }),
            )],
            a_la_main(),
        )
        .await
        .unwrap();
    let serie = premiere["series"]["id"].as_str().unwrap().to_string();
    let partie = banc.createur.accepter(accepter(&premiere, "")).await.unwrap();
    attendre_le_moteur(&banc).await;
    banc.createur.arreter(None, partie["id"].as_str()).unwrap();
    assert_eq!(attendre(&banc).await["state"], "cancelled");
    let fin = banc.createur.suivante(&serie).await.unwrap_err();
    assert_eq!(
        fin.texte(),
        "Cette série est terminée ou a expiré : redemandez les images qui manquent."
    );
}

/// Une vidéo guidée par la maquette garde son guide et sa caméra : « Refaire » repart du même mouvement, avec une autre
/// graine. Son guide parti, elle dit où la refaire.
#[tokio::test]
async fn refaire_une_video_guidee_garde_sa_camera() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let piece = format!("original-{}.png", "ab".repeat(32));
    let conversation = dossier.path().join("donnees/history").join(CONVERSATION);
    std::fs::create_dir_all(&conversation).unwrap();
    std::fs::write(conversation.join(&piece), commun::PNG).unwrap();
    let copie = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==";
    let proposee = banc
        .createur
        .proposer(
            &[appel(
                "create_video",
                json!({ "prompt": "Une rue", "workflow": workflow_de("ltx25"), "start_image": { "image": 0 },
                    "maquette": true, "seed": 7 }),
            )],
            Contexte {
                messages: vec![json!({ "role": "user", "content": [
                    { "type": "image_url", "image_url": { "url": copie }, "file": piece },
                ] })],
                ..a_la_main()
            },
        )
        .await
        .unwrap();
    assert!(proposee.get("guide").is_none(), "la page doit encore le dessiner");
    let id = proposee["requestId"].as_str().unwrap();
    let parametres = &proposee["plan"]["parameters"];
    let lu = |cle: &str| u32::try_from(parametres[cle].as_u64().unwrap()).unwrap();
    let guide = dossier.path().join("dessine.mp4");
    std::fs::write(&guide, b"le guide").unwrap();
    let camera = json!({ "yaw": 45, "zoom": 1 });
    banc.createur
        .donner_le_guide(
            id,
            &guide,
            lu("width"),
            lu("height"),
            lu("frames"),
            Some(camera.clone()),
        )
        .unwrap();
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    let prise = fini["record"]["id"].as_str().unwrap().to_string();
    let fiche = Value::Object(prises_de(&banc).await[0].clone());
    assert_eq!(fiche["parameters"]["guide_camera"], camera);

    // Le guide dessiné parti (il ne vit que quelques jours) : celui gardé avec la prise sert.
    std::fs::remove_file(&guide).unwrap();
    let refaite = banc.createur.refaire(CONVERSATION, &prise, 0).await.unwrap();
    assert_eq!((&refaite["maquette"], &refaite["guide"]), (&json!(true), &json!(true)));
    assert_eq!(refaite["guide_camera"], camera, "sa carte montre le même mouvement");
    // Une autre longueur ne va plus avec ce guide : dit, jamais une vidéo qui oublie sa caméra.
    let refus = banc
        .createur
        .reviser(
            &json!({ "requestId": refaite["requestId"], "approvalToken": refaite["approvalToken"],
            "edits": { "width": lu("width") + 64 } }),
        )
        .await
        .unwrap_err();
    assert_eq!(refus.code, axolithe_core::Code::RefaireMaquette);
    banc.createur.accepter(accepter(&refaite, "")).await.unwrap();
    let fini = attendre(&banc).await;
    assert_eq!(fini["state"], "done", "{fini}");
    let recus = banc.moteur.recus();
    assert_eq!(recus.len(), 2);
    let guide_de = |travail: &Value| {
        travail["references"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["role"] == "reference_video")
            .map(|r| std::path::PathBuf::from(r["path"].as_str().unwrap()))
            .expect("guidée")
    };
    assert_eq!(std::fs::read(guide_de(&recus[1])).unwrap(), b"le guide");
    assert_ne!(recus[0]["parameters"]["seed"], recus[1]["parameters"]["seed"]);

    // Plus de guide du tout : dit dès « Refaire ».
    std::fs::remove_file(guide_de(&recus[1])).unwrap();
    let refus = banc.createur.refaire(CONVERSATION, &prise, 0).await.unwrap_err();
    assert_eq!(refus.code, axolithe_core::Code::RefaireMaquette);
}

/// Ce que le Studio demande est enrichi ; ce qu'Axolithe a écrit ne l'est pas, ni sur sa carte modifiée, ni refait.
#[tokio::test]
async fn un_prompt_ecrit_par_axolithe_n_est_pas_enrichi_une_seconde_fois() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let enrichi = |proposee: &Value| proposee["plan"]["parameters"]["expandPrompt"].clone();
    for a_la_main in [true, false] {
        let proposee = banc
            .createur
            .proposer(
                &[appel(
                    "create_image",
                    json!({ "prompt": "Un phare la nuit", "workflow": workflow_de("krea2") }),
                )],
                Contexte {
                    a_la_main,
                    ..self::a_la_main()
                },
            )
            .await
            .unwrap();
        assert_eq!(enrichi(&proposee), json!(a_la_main));
        let revue = banc
            .createur
            .reviser(&json!({
                "requestId": proposee["requestId"], "approvalToken": proposee["approvalToken"], "edits": { "width": 768 },
            }))
            .await
            .unwrap();
        assert_eq!(enrichi(&revue), json!(a_la_main));
        banc.createur.accepter(accepter(&revue, "")).await.unwrap();
        let fini = attendre(&banc).await;
        assert_eq!(fini["state"], "done", "{fini}");
        assert_eq!(fini["record"]["parameters"]["expandPrompt"], json!(a_la_main));
        let prise = fini["record"]["id"].as_str().unwrap().to_string();
        let refaite = banc.createur.refaire(CONVERSATION, &prise, 0).await.unwrap();
        assert_eq!(enrichi(&refaite), json!(a_la_main));
    }
}

#[tokio::test]
async fn refaire_une_prise_partie_d_une_image_jointe_reprend_son_original() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    // Une image jointe au message, gardée en original dans le dossier de la conversation ; une autre, la copie seule.
    let piece = format!("original-{}.png", "ab".repeat(32));
    let conversation = dossier.path().join("donnees/history").join(CONVERSATION);
    std::fs::create_dir_all(&conversation).unwrap();
    std::fs::write(conversation.join(&piece), commun::PNG).unwrap();
    let copie = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==";
    let messages = vec![json!({ "role": "user", "content": [
        { "type": "text", "text": "Agrandis-les" },
        { "type": "image_url", "image_url": { "url": copie }, "file": piece },
        { "type": "image_url", "image_url": { "url": copie } },
    ] })];
    let mut prises_faites = Vec::new();
    for image in [0, 1] {
        let proposee = banc
            .createur
            .proposer(
                &[appel("upscale", json!({ "source": { "image": image }, "seed": 3 }))],
                Contexte {
                    messages: messages.clone(),
                    ..a_la_main()
                },
            )
            .await
            .unwrap();
        banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
        let fini = attendre(&banc).await;
        assert_eq!(fini["state"], "done", "{fini}");
        prises_faites.push(fini["record"]["id"].as_str().unwrap().to_string());
    }
    // Celle de l'original se refait : la même image, lue dans la conversation.
    let refaite = banc.createur.refaire(CONVERSATION, &prises_faites[0], 0).await.unwrap();
    assert_eq!(refaite["plan"]["references"][0]["attachment"], piece.as_str());
    assert_eq!(refaite["plan"]["references"][0]["label"], "Image 1");
    banc.createur.accepter(accepter(&refaite, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
    let recus = banc.moteur.recus();
    assert_eq!(recus.len(), 3);
    assert_eq!(recus[2]["references"].as_array().unwrap().len(), 1);
    // Celle de la copie seule n'a rien à reprendre : refusée, comme avant.
    let refus = banc
        .createur
        .refaire(CONVERSATION, &prises_faites[1], 0)
        .await
        .unwrap_err();
    assert_eq!(refus.texte(), "La référence demandée par le modèle est introuvable.");
}

/// Une vidéo guidée laissée à la file, puis proposée de nouveau (Axolithe relancé, « Modifier ») : elle reprend le guide déjà
/// dessiné et son mouvement. Un nom qui n'est pas celui d'un guide n'ouvre aucun autre fichier.
#[tokio::test]
async fn une_video_guidee_proposee_de_nouveau_reprend_son_guide() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let image = proposer_une_image(&banc, 5).await;
    banc.createur.accepter(accepter(&image, "")).await.unwrap();
    let image = attendre(&banc).await["record"]["id"].clone();
    let demander = || async {
        let video = appel(
            "create_video",
            json!({ "prompt": "Une rue", "workflow": workflow_de("ltx25"), "start_image": { "output": image },
                "maquette": true, "seed": 7 }),
        );
        banc.createur.proposer(&[video], a_la_main()).await.unwrap()
    };
    let premiere = demander().await;
    let lu = |cle: &str| u32::try_from(premiere["plan"]["parameters"][cle].as_u64().unwrap()).unwrap();
    let guides = dossier.path().join("guides");
    std::fs::create_dir_all(&guides).unwrap();
    let nom = "11111111-2222-4333-8444-555555555555.mp4";
    std::fs::write(guides.join(nom), b"le guide").unwrap();
    std::fs::write(dossier.path().join("ailleurs.mp4"), b"autre chose").unwrap();
    let camera = json!({ "start": 0, "end": 45 });
    let id = premiere["requestId"].as_str().unwrap();
    banc.createur
        .donner_le_guide(
            id,
            &guides.join(nom),
            lu("width"),
            lu("height"),
            lu("frames"),
            Some(camera.clone()),
        )
        .unwrap();
    let jeton = premiere["approvalToken"].as_str().unwrap();
    let gardee = banc
        .createur
        .laisser_a_la_file(id, jeton, CONVERSATION)
        .unwrap()
        .demande["guide"]
        .clone();
    assert_eq!(gardee, json!({ "nom": nom, "camera": camera }));

    let seconde = demander().await;
    let id = seconde["requestId"].as_str().unwrap();
    for faux in [
        "../ailleurs.mp4",
        "ailleurs.mp4",
        "99999999-2222-4333-8444-555555555555.mp4",
    ] {
        assert!(
            banc.createur
                .rendre_le_guide(id, &json!({ "nom": faux }), &guides)
                .is_none(),
            "{faux}"
        );
    }
    let vue = banc.createur.rendre_le_guide(id, &gardee, &guides).unwrap();
    assert_eq!((&vue["guide"], &vue["guide_camera"]), (&json!(true), &camera));
    banc.createur.accepter(accepter(&vue, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
}

/// La veille de l'ordinateur est retenue de l'accord à la fin : réussite, erreur, arrêt. Une proposition qui attend
/// « Générer » ne retient rien, une carte à reprendre non plus.
#[tokio::test]
async fn une_creation_retient_la_veille_jusqu_a_sa_fin_quelle_qu_elle_soit() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let proposee = proposer_une_image(&banc, 1).await;
    assert!(banc.veille.journal().is_empty(), "proposée, pas partie");
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
    banc.veille.attendre_le_journal(&["retenue", "rendue"]).await;

    for (graine, conduite, fin) in [(2, Conduite::Echoue, "error"), (3, Conduite::Attend, "cancelled")] {
        *banc.moteur.conduite.lock().unwrap() = conduite;
        let avant = banc.veille.journal().len();
        let recus = banc.moteur.recus().len();
        let proposee = proposer_une_image(&banc, graine).await;
        banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
        if conduite == Conduite::Attend {
            attendre_que("le travail chez le moteur", async || {
                (banc.moteur.recus().len() > recus).then_some(()).ok_or("pas encore")
            })
            .await;
            assert_eq!(banc.veille.journal()[avant..], ["retenue"], "tenue pendant");
            banc.createur.arreter(proposee["requestId"].as_str(), None).unwrap();
        }
        assert_eq!(attendre(&banc).await["state"], fin);
        attendre_que("la veille rendue", async || {
            let vu = banc.veille.journal();
            (vu[avant..] == ["retenue", "rendue"])
                .then_some(())
                .ok_or(format!("{vu:?}"))
        })
        .await;
    }

    // La carte pas rendue : la création attend « Reprendre », l'ordinateur peut s'endormir.
    *banc.moteur.conduite.lock().unwrap() = Conduite::Echoue;
    *banc.moteur.liberation.lock().unwrap() = (Duration::ZERO, true);
    let avant = banc.veille.journal().len();
    let proposee = proposer_une_image(&banc, 4).await;
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["blocked"], true);
    assert!(banc.createur.carte_bloquee() && banc.createur.active());
    attendre_que("la veille rendue", async || {
        let vu = banc.veille.journal();
        (vu[avant..] == ["retenue", "rendue"])
            .then_some(())
            .ok_or(format!("{vu:?}"))
    })
    .await;
}

/// Entre deux images d'une série, la veille reste retenue ; la dernière faite, elle est rendue après le répit.
#[tokio::test]
async fn une_serie_ne_lache_pas_la_veille_entre_deux_images() {
    let dossier = axolithe_essais::dossier().unwrap();
    // Assez long pour qu'aucune machine ne le dépasse entre les deux images.
    let banc = commun::banc_au_repit(dossier.path(), Duration::from_secs(10));
    let serie = premiere_image_d_une_serie(&banc).await;
    let seconde = banc.createur.suivante(&serie).await.unwrap();
    assert_eq!(banc.veille.journal(), ["retenue"]);
    banc.createur
        .accepter(Acceptation {
            studio: false,
            ..accepter(&seconde, "")
        })
        .await
        .unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
    assert_eq!(banc.veille.journal(), ["retenue"]);
    banc.veille.attendre_le_journal(&["retenue", "rendue"]).await;
}

/// Lancée par la file, ratée, puis revenue par « Modifier » : elle se laisse de nouveau à la file.
#[tokio::test]
async fn une_creation_de_la_file_revenue_y_retourne() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::Echoue;
    let laisser = |vue: &Value| {
        let dit = |cle: &str| vue[cle].as_str().unwrap().to_string();
        banc.createur
            .laisser_a_la_file(&dit("requestId"), &dit("approvalToken"), CONVERSATION)
    };
    let proposee = proposer_une_image(&banc, 8).await;
    laisser(&proposee).unwrap();
    banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "error");
    let id = proposee["requestId"].as_str().unwrap();
    let revenue = banc.createur.relancer(id, true).await.unwrap();
    assert!(laisser(&revenue).is_ok(), "{:?}", laisser(&revenue).err());
}

/// Une série commencée (vingt images, des heures) n'est pas oubliée parce que d'autres sont proposées entre-temps.
#[tokio::test]
async fn une_serie_commencee_survit_aux_series_proposees_apres_elle() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let demande = || {
        appel(
            "create_image",
            json!({ "prompt": "Un chat", "series": ["Un chien"], "workflow": workflow_de("krea2") }),
        )
    };
    let commencee = banc.createur.proposer(&[demande()], a_la_main()).await.unwrap();
    banc.createur.accepter(accepter(&commencee, "")).await.unwrap();
    assert_eq!(attendre(&banc).await["state"], "done");
    for _ in 0..20 {
        banc.createur.proposer(&[demande()], a_la_main()).await.unwrap();
    }
    let suivante = banc
        .createur
        .suivante(commencee["series"]["id"].as_str().unwrap())
        .await;
    assert_eq!(suivante.unwrap()["plan"]["prompt"], "Un chien");
}

/// La base refuse la prise (un disque plein) : elle se voit dans cette session, et le lancement suivant la range.
#[tokio::test]
async fn une_prise_que_la_base_refuse_est_rangee_au_lancement_suivant() {
    let dossier = axolithe_essais::dossier().unwrap();
    let id = {
        let banc = banc_dans(dossier.path());
        sql(
            &banc,
            "CREATE TRIGGER plein BEFORE INSERT ON creations BEGIN SELECT RAISE(ABORT, 'plein'); END",
        )
        .await;
        let proposee = proposer_une_image(&banc, 6).await;
        banc.createur.accepter(accepter(&proposee, "")).await.unwrap();
        let fini = attendre(&banc).await;
        assert_eq!(fini["state"], "done", "{fini}");
        assert!(fini["warning"].as_str().unwrap().contains("non enregistré"), "{fini}");
        sql(&banc, "DROP TRIGGER plein").await;
        fini["record"]["id"].as_str().unwrap().to_string()
    };
    let relance = banc_dans(dossier.path());
    assert_eq!(relance.createur.reprendre_au_lancement().await.unwrap().rangees, [id]);
    assert_eq!(prises_de(&relance).await.len(), 1);
}

async fn sql(banc: &Banc, texte: &'static str) {
    banc.base.avec(move |c| c.execute_batch(texte)).await.unwrap();
}
