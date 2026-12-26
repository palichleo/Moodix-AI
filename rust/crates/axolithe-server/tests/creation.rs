//! Les routes de la création que la page appelle en dehors d'une création (la maquette du Studio, les réglages, les
//! modèles cloud), par HTTP, sur un dossier de données vide : rien ne se lance sur la carte. Les créations elles-mêmes :
//! `axolithe-create/tests/creation.rs`, la grille de `rust/outils/comparer-creation.mjs` et le scénario `creation` du juge.

#![cfg(test)]

use std::path::{Path, PathBuf};

use axolithe_core::chemins::Dossiers;
use axolithe_essais::{AU_PLUS, attendre_que};
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

fn depot() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

/// Une demande écrite à la main : sa ligne, ses en-têtes en plus, son corps.
async fn brute(lance: &Lance, ligne: &str, entetes: &str, corps: &[u8]) -> (u16, Vec<u8>, String) {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let tete = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\n{entetes}\r\n",
        lance.adresse.port(),
        lance.etat.jeton,
    );
    // D'un seul envoi : le serveur a pu répondre et fermer avant que le corps, parti à part, n'arrive.
    flux.write_all(&[tete.as_bytes(), corps].concat()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8_lossy(&octets[..fin]).into_owned();
    let statut = tete.split(' ').nth(1).unwrap().parse().unwrap();
    (statut, octets[fin + 4..].to_vec(), tete)
}

async fn demander(lance: &Lance, ligne: &str, corps: Option<Value>) -> (u16, Value) {
    let corps = corps.map(|corps| corps.to_string()).unwrap_or_default();
    let entetes = format!("Content-Type: application/json\r\nContent-Length: {}\r\n", corps.len());
    let (statut, octets, _) = brute(lance, ligne, &entetes, corps.as_bytes()).await;
    (statut, serde_json::from_slice(&octets).unwrap_or(Value::Null))
}

async fn lancer_sur(donnees: &Path) -> Lance {
    let dossiers = Dossiers::depuis(donnees.to_path_buf(), None, depot().join("public"));
    lancer(Options {
        port: 0,
        dossiers,
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap()
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

#[cfg(debug_assertions)]
#[tokio::test]
async fn le_controle_du_studio_voit_les_modeles_livres_sans_les_installer() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let (statut, studio) = demander(&lance, "POST /api/essai/studio", Some(json!({}))).await;
    assert_eq!(statut, 200);
    for verbe in ["create_image", "create_video"] {
        let modeles = studio["tools"][verbe].as_array().unwrap();
        assert!(!modeles.is_empty());
        assert!(modeles.iter().all(|modele| modele.get("unavailable").is_none()));
    }
    assert!(!studio["video"].as_array().unwrap().is_empty());
    assert!(studio.to_string().contains("7158272"));
    let (statut, reel) = demander(&lance, "GET /api/studio", None).await;
    assert_eq!(statut, 200);
    assert_ne!(reel["tools"], studio["tools"]);
    arreter(lance).await;
}

#[tokio::test]
async fn la_maquette_dit_ce_qui_lui_manque_et_refuse_en_mots() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let modeles = dossier.path().join("models");

    let (statut, manques) = demander(&lance, "GET /api/studio/maquette", None).await;
    assert_eq!(statut, 200);
    let lora = manques["lora"].as_str().unwrap();
    assert!(
        lora.starts_with("Il manque le LoRA « Layout to Render » de LTX 2.5"),
        "{lora}"
    );
    assert!(lora.contains(&modeles.join("loras").display().to_string()), "{lora}");
    let profondeur = manques["depth"].as_str().unwrap();
    assert_eq!(
        profondeur,
        format!(
            "Il manque le modèle de profondeur Depth Anything V2 Small : posez son dossier dans {}.",
            modeles.join("3d").display()
        )
    );

    // Une scène sans le modèle de profondeur : dit avant tout le reste (409), comme le cube.
    let (statut, refus) = demander(
        &lance,
        "POST /api/studio/scene",
        Some(json!({ "source": { "output": "x" }, "width": 768, "height": 512 })),
    )
    .await;
    assert_eq!((statut, refus["error"].as_str()), (409, Some(profondeur)));

    // Ses trois fichiers posés : il ne manque plus que le LoRA.
    let profondeurs = modeles.join("3d").join("depth-anything-v2-small");
    std::fs::create_dir_all(&profondeurs).unwrap();
    for nom in ["config.json", "preprocessor_config.json", "model.safetensors"] {
        std::fs::write(profondeurs.join(nom), b"{}").unwrap();
    }
    let (_, manques) = demander(&lance, "GET /api/studio/maquette", None).await;
    assert_eq!(manques["depth"], json!(""));
    assert!(!manques["lora"].as_str().unwrap().is_empty());

    for (corps, attendu) in [
        (
            json!({ "source": { "output": "x" }, "width": 100, "height": 512 }),
            "Taille de relief invalide.",
        ),
        (
            json!({ "source": {}, "width": 768, "height": 512 }),
            "Image de début invalide.",
        ),
    ] {
        let (statut, refus) = demander(&lance, "POST /api/studio/scene", Some(corps)).await;
        assert_eq!((statut, refus["error"].as_str()), (400, Some(attendu)));
    }

    // Les profondeurs d'une scène jamais faite, une clé qui n'en est pas une.
    let cle = "a".repeat(64);
    for ligne in [
        format!("GET /api/studio/scene/{cle}"),
        "GET /api/studio/scene/abc".to_string(),
    ] {
        let (statut, refus) = demander(&lance, &ligne, None).await;
        assert_eq!((statut, refus["error"].as_str()), (404, Some("Relief introuvable.")));
    }
    // Faite : lue telle quelle.
    let scene = dossier.path().join("generation-cache").join("scenes").join(&cle);
    std::fs::create_dir_all(&scene).unwrap();
    std::fs::write(scene.join("scene.f32"), [1u8, 2, 3, 4]).unwrap();
    let (statut, octets, tete) = brute(&lance, &format!("GET /api/studio/scene/{cle}"), "", b"").await;
    assert_eq!((statut, octets), (200, vec![1, 2, 3, 4]));
    assert!(
        tete.to_ascii_lowercase()
            .contains("content-type: application/octet-stream"),
        "{tete}"
    );

    // Un guide pour une proposition qui n'existe pas, un guide trop lourd.
    let (statut, refus) = demander(&lance, "POST /api/studio/guide", Some(json!({}))).await;
    assert_eq!(
        (statut, refus["error"].as_str()),
        (409, Some("Cet appel a expiré. Relancez la demande."))
    );
    let (statut, octets, _) = brute(
        &lance,
        "POST /api/studio/guide",
        "X-Request-Id: r\r\nContent-Length: 2000000000\r\n",
        b"",
    )
    .await;
    let refus: Value = serde_json::from_slice(&octets).unwrap();
    assert_eq!((statut, refus["error"].as_str()), (413, Some("Relief trop lourd.")));
    arreter(lance).await;
}

/// Dès son prochain lancement, un ordinateur qui peut créer, qu'il ait une carte NVIDIA ou non (la machine de GitHub n'en a
/// pas) : le Python que l'utilisateur a choisi passe outre.
async fn qui_peut_creer(lance: &Lance) {
    use axolithe_store::reglages::{self, Cle};
    let choisi = json!({ "pythonPath": "un-python-choisi" });
    reglages::ecrire(&lance.etat.base, Cle::Generation, &choisi)
        .await
        .unwrap();
}

/// Une création lancée à la main dans le Studio, Axolithe fermé avant sa fin : au lancement suivant, sa conversation dit
/// qu'elle a raté, la liste aussi, et elle se relance.
#[tokio::test]
async fn une_creation_du_studio_coupee_laisse_sa_trace_au_lancement_suivant() {
    use axolithe_store::traces::{self, Lieu, Trace};
    const CONVERSATION: &str = "11111111-2222-4333-8444-666666666666";
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let (statut, _) = demander(
        &lance,
        "POST /api/tools/execute",
        Some(json!({ "requestId": CONVERSATION, "permission": "once", "trace": "ailleurs" })),
    )
    .await;
    assert_eq!(statut, 400, "une trace inconnue");
    lance
        .etat
        .base
        .faire(|connexion| {
            traces::garder(
                connexion,
                &Trace {
                    id: 0,
                    conversation: CONVERSATION.into(),
                    projet: "inbox".into(),
                    lieu: Lieu::Studio,
                    existait: false,
                    media: "image".into(),
                    prompt: "A lighthouse".into(),
                    appel: json!({ "id": "a", "type": "function",
                        "function": { "name": "create_image", "arguments": "{\"prompt\":\"A lighthouse\"}" } }),
                    du_chat: false,
                },
            )
        })
        .await
        .unwrap();
    qui_peut_creer(&lance).await;
    let lance = relancer(lance, dossier.path()).await;
    let lue = attendre_que("la conversation reprise", async || {
        let (statut, dite) = demander(&lance, &format!("GET /api/history/{CONVERSATION}"), None).await;
        if statut == 200 { Ok(dite) } else { Err(dite) }
    })
    .await;
    assert_eq!(lue["echec"], "a", "{lue}");
    let resultat: Value = serde_json::from_str(lue["messages"][2]["content"].as_str().unwrap()).unwrap();
    assert_eq!(resultat["status"], "error");
    assert_eq!(
        resultat["message"],
        "Axolithe s’est fermé avant la fin de cette création : rien n’a été fait."
    );
    let relance = json!({ "conversationId": CONVERSATION, "callId": "a" });
    let (statut, proposee) = demander(&lance, "POST /api/tools/again", Some(relance)).await;
    assert_eq!((statut, &proposee["reproposed"]), (200, &json!(true)), "{proposee}");
    arreter(lance).await;
}

/// « Relancer » une création ratée relue dans sa conversation après un redémarrage : proposée de nouveau d'après son
/// appel gardé, et jamais lancée sans que l'utilisateur l'ait vue. Un appel que la conversation n'a pas : refusé.
#[tokio::test]
async fn une_creation_ratee_se_relance_par_son_appel_apres_un_redemarrage() {
    const CONVERSATION: &str = "11111111-2222-4333-8444-555555555555";
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let messages = json!([
        { "role": "user", "content": "Un phare dans la nuit" },
        { "role": "assistant", "content": "Je le fais.", "tool_calls": [{ "id": "a", "type": "function",
            "function": { "name": "create_image", "arguments": "{\"prompt\":\"A lighthouse at night\"}" } }] },
        { "role": "tool", "tool_call_id": "a", "content": json!({ "status": "error", "message": "La mémoire a manqué." }).to_string() },
    ]);
    let corps = json!({ "id": CONVERSATION, "projectId": "inbox", "messages": messages });
    let (statut, dite) = demander(&lance, "POST /api/history/save", Some(corps)).await;
    assert_eq!(statut, 200, "{dite}");
    qui_peut_creer(&lance).await;
    let lance = relancer(lance, dossier.path()).await;
    let relance = |conversation: &str, appel: &str| json!({ "conversationId": conversation, "callId": appel });
    let (statut, proposee) = demander(&lance, "POST /api/tools/again", Some(relance(CONVERSATION, "a"))).await;
    assert_eq!(statut, 200, "{proposee}");
    assert_eq!(
        (&proposee["reproposed"], &proposee["autoAllow"]),
        (&json!(true), &json!(false))
    );
    // (Aucun modèle ici : ce que l’utilisateur avait demandé est dans l’appel.)
    assert_eq!(proposee["call"]["function"]["name"], "create_image");
    let arguments = proposee["call"]["function"]["arguments"].as_str().unwrap();
    assert_eq!(arguments, "{\"prompt\":\"A lighthouse at night\"}");
    for (conversation, appel) in [(CONVERSATION, "b"), ("pas-une-conversation", "a")] {
        let (statut, _) = demander(&lance, "POST /api/tools/again", Some(relance(conversation, appel))).await;
        assert_eq!(statut, 409);
    }
    arreter(lance).await;
}

/// Un dossier de données où le serveur a déjà tourné une fois : ses réglages relus au lancement suivant.
/// La file des créations par HTTP, sans modèle : ce qui ne peut pas y aller est refusé avec sa raison, une création dont
/// le modèle manque rend sa proposition et n'est pas ajoutée, la pause reste après un redémarrage.
#[tokio::test]
async fn la_file_refuse_en_mots_et_garde_sa_pause() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let (statut, vide) = demander(&lance, "GET /api/file", None).await;
    assert_eq!(
        (statut, vide),
        (200, json!({ "pause": false, "max": 20, "elements": [] }))
    );
    let conversation = "11111111-1111-4111-8111-111111111111";
    for corps in [
        json!({ "name": "create_image", "arguments": {} }),
        json!({ "name": "create_image", "conversationId": conversation }),
        json!({ "name": "create_image", "arguments": {}, "conversationId": conversation, "trace": "ailleurs" }),
    ] {
        let (statut, _) = demander(&lance, "POST /api/file", Some(corps)).await;
        assert_eq!(statut, 400);
    }
    let (statut, _) = demander(
        &lance,
        "POST /api/file",
        Some(json!({ "name": "make_film", "arguments": {}, "conversationId": conversation })),
    )
    .await;
    assert!((400..500).contains(&statut), "{statut}");
    let (statut, absente) = demander(&lance, "POST /api/file/retirer", Some(json!({ "id": "absente" }))).await;
    assert_eq!((statut, absente["code"].as_str()), (404, Some("file-introuvable")));
    let film = json!({ "projet": "inbox", "id": conversation, "conversationId": conversation });
    let (statut, _) = demander(&lance, "POST /api/file/film", Some(film)).await;
    assert_eq!(statut, 404, "une bobine qui n'existe pas");
    let (statut, vue) = demander(&lance, "POST /api/file/pause", Some(json!({ "pause": true }))).await;
    assert_eq!((statut, &vue["pause"]), (200, &json!(true)));
    let lance = relancer(lance, dossier.path()).await;
    let (_, vue) = demander(&lance, "GET /api/file", None).await;
    assert_eq!(vue["pause"], true);
    arreter(lance).await;
}

async fn relancer(lance: Lance, dossier: &Path) -> Lance {
    arreter(lance).await;
    lancer_sur(dossier).await
}

#[tokio::test]
async fn les_reglages_s_enregistrent_une_partie_a_la_fois() {
    let dossier = axolithe_essais::dossier().unwrap();
    let mut lance = lancer_sur(dossier.path()).await;
    let modele = dossier.path().join("un.gguf").display().to_string();
    let config = json!({ "enginePath": "", "modelPath": modele, "projectorPath": "", "contextSize": 32768,
        "maxOutputTokens": 2048, "gpuLayers": 999 });

    // Les consignes globales seules : gardées d'un lancement à l'autre ; trop longues, refusées sans rien écrire.
    let (statut, reponse) = demander(
        &lance,
        "POST /api/settings",
        Some(json!({ "instructions": "Utilise le contexte du projet." })),
    )
    .await;
    assert_eq!(statut, 200);
    assert_eq!(reponse["instructions"], "Utilise le contexte du projet.");
    for cle in ["config", "generation", "runner", "workflows"] {
        assert!(!reponse[cle].is_null(), "{cle}");
    }
    let (statut, _) = demander(
        &lance,
        "POST /api/settings",
        Some(json!({ "instructions": "x".repeat(16_001) })),
    )
    .await;
    assert_eq!(statut, 400);
    lance = relancer(lance, dossier.path()).await;
    let (_, depart) = demander(&lance, "GET /api/bootstrap", None).await;
    assert_eq!(depart["instructions"], "Utilise le contexte du projet.");

    // Le LLM en usage reçoit 64 K et le processeur de sa page : config.json les prend.
    let id = |chemin: &str| axolithe_models::bibliotheque::identifiant(chemin, "");
    let (statut, reponse) = demander(
        &lance,
        "POST /api/settings",
        Some(json!({ "config": config, "llms": { id(&modele): { "contextSize": 65536, "maxOutputTokens": 8192, "gpuLayers": 0 } } })),
    )
    .await;
    assert_eq!(statut, 200, "{reponse}");
    let suivante = &reponse["config"];
    assert_eq!(
        [
            &suivante["contextSize"],
            &suivante["maxOutputTokens"],
            &suivante["gpuLayers"]
        ],
        [&json!(65536), &json!(8192), &json!(0)]
    );
    // Un autre LLM, pas en usage : config.json ne bouge pas, ses valeurs sont gardées à part.
    let autre = dossier.path().join("deux.gguf").display().to_string();
    let (_, reponse) = demander(
        &lance,
        "POST /api/settings",
        Some(json!({ "llms": { id(&autre): { "contextSize": 131072, "maxOutputTokens": 1024, "gpuLayers": 20 } } })),
    )
    .await;
    assert_eq!(&reponse["config"], suivante);
    // Refusés : une valeur que config.json refuse, un identifiant qui n'en est pas un, une liste.
    for llms in [
        json!({ id(&autre): { "contextSize": 512, "maxOutputTokens": 128, "gpuLayers": 1 } }),
        json!({ "../x": {} }),
        json!([]),
    ] {
        let (statut, _) = demander(&lance, "POST /api/settings", Some(json!({ "llms": llms }))).await;
        assert_eq!(statut, 400, "{llms}");
    }
    let (_, refus) = demander(&lance, "POST /api/settings", Some(json!({ "llms": [] }))).await;
    assert_eq!(refus["error"], "Réglages des LLM invalides.");

    // La génération envoyée seule (telle que la page la tient, changée) : gardée, le reste tel quel. Le niveau de la
    // Création se règle par `/api/auto-launch` seul (« Demander » pour une installation neuve) : la page qui envoie ses
    // réglages, avec un autre niveau ou sans, ne le change pas. Ce qui n'est plus un réglage est laissé de côté.
    let (_, depart) = demander(&lance, "GET /api/bootstrap", None).await;
    assert_eq!(depart["generation"]["niveauxCreation"], json!({ "local": "demander" }));
    assert_eq!(depart["generation"]["autoAllow"], json!(false));
    let mut generation = depart["generation"].clone();
    generation["niveauxCreation"] = json!({ "local": "tout-autoriser" });
    generation["autoAllow"] = json!(true);
    generation["maxIterations"] = json!(100);
    generation["reviewImages"] = json!(true);
    generation["smartEnrich"] = json!(false);
    let (statut, reponse) = demander(&lance, "POST /api/settings", Some(json!({ "generation": generation }))).await;
    assert_eq!(statut, 200, "{reponse}");
    assert_eq!(
        (
            &reponse["generation"]["niveauxCreation"]["local"],
            &reponse["generation"]["autoAllow"],
            reponse["generation"].get("reviewImages"),
            reponse["generation"].get("smartEnrich")
        ),
        (&json!("demander"), &json!(false), None, None)
    );
    assert_eq!(&reponse["config"], suivante);
    // Le moteur seul, choisi dans une fenêtre ouverte avant ces changements : le modèle et ses réglages restent.
    let moteur = dossier.path().join("llama-server.exe").display().to_string();
    let (statut, reponse) = demander(
        &lance,
        "POST /api/settings",
        Some(json!({ "config": { "enginePath": moteur } })),
    )
    .await;
    assert_eq!(statut, 200, "{reponse}");
    let mut attendue = suivante.clone();
    attendue["enginePath"] = json!(moteur);
    assert_eq!(reponse["config"], attendue);
    for faux in [
        json!({ "niveau": "workspace" }),
        json!({ "fournisseur": "openrouter", "niveau": "tout-autoriser" }),
        json!({ "media": "image", "on": true }),
    ] {
        let (statut, _) = demander(&lance, "POST /api/auto-launch", Some(faux.clone())).await;
        assert_eq!(statut, 400, "{faux}");
    }
    let (_, reponse) = demander(
        &lance,
        "POST /api/auto-launch",
        Some(json!({ "niveau": "tout-autoriser" })),
    )
    .await;
    assert_eq!(
        (
            &reponse["generation"]["niveauxCreation"]["local"],
            &reponse["generation"]["autoAllow"],
            &reponse["generation"]["autoAllowVideos"]
        ),
        (&json!("tout-autoriser"), &json!(true), &json!(true))
    );
    // Enregistrer d'autres réglages sans le dire (la page d'aujourd'hui) le garde.
    let mut sans_niveau = reponse["generation"].clone();
    for cle in ["niveauxCreation", "autoAllow", "autoAllowVideos"] {
        sans_niveau.as_object_mut().unwrap().remove(cle);
    }
    let (statut, reponse) = demander(&lance, "POST /api/settings", Some(json!({ "generation": sans_niveau }))).await;
    assert_eq!(statut, 200, "{reponse}");
    assert_eq!(reponse["generation"]["niveauxCreation"]["local"], "tout-autoriser");
    // Deux fenêtres, un dossier chacune : ce que l'une n'envoie pas reste ce que l'autre a gardé.
    let mes = |nom: &str| dossier.path().join(nom).to_string_lossy().into_owned();
    for (cle, nom) in [("loraRoot", "mes-lora"), ("vaeRoot", "mes-vae")] {
        let envoye = json!({ "generation": { cle: mes(nom) } });
        let (statut, reponse) = demander(&lance, "POST /api/settings", Some(envoye)).await;
        assert_eq!(statut, 200, "{reponse}");
    }
    let (_, apres) = demander(&lance, "GET /api/bootstrap", None).await;
    assert_eq!(
        (&apres["generation"]["loraRoot"], &apres["generation"]["vaeRoot"]),
        (&json!(mes("mes-lora")), &json!(mes("mes-vae")))
    );

    // « Libérer la mémoire » sans rien laissé par une création : la carte n'avait rien à rendre.
    let (statut, rendu) = demander(&lance, "POST /api/memory/free", Some(json!({}))).await;
    assert_eq!((statut, &rendu["freed"]["card"]), (200, &json!(false)));
    arreter(lance).await;
}
