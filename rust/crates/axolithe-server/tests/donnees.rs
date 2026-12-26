//! Les fiches par le serveur lancé pour de vrai : les conversations, leurs pièces jointes, les prises et leurs
//! originaux, les corbeilles, les préférences ; et le temps des listes à 10 000 prises et 1 000 conversations.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;
use std::time::{Duration, Instant};

use axolithe_core::chemins::Dossiers;
use axolithe_essais::AU_PLUS;
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
use axolithe_store::prises::{self, Session};
use axolithe_store::{Base, conversations};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

struct Reponse {
    statut: u16,
    entetes: Vec<(String, String)>,
    corps: Vec<u8>,
}

impl Reponse {
    fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes
            .iter()
            .find(|(cle, _)| cle.eq_ignore_ascii_case(nom))
            .map(|(_, valeur)| valeur.as_str())
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.corps)
            .unwrap_or_else(|_| panic!("JSON attendu : {}", String::from_utf8_lossy(&self.corps)))
    }
}

/// Une demande HTTP/1.1 écrite à la main ; la réponse lue jusqu'à la fermeture (son corps tel quel, octets compris).
async fn demander(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &[u8]) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nContent-Length: {}\r\nAuthorization: Bearer {}\r\n",
        lance.adresse.port(),
        corps.len(),
        lance.etat.jeton
    );
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    texte.push_str("\r\n");
    flux.write_all(texte.as_bytes()).await.unwrap();
    flux.write_all(corps).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|morceau| morceau == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8(octets[..fin].to_vec()).unwrap();
    let mut lignes = tete.lines();
    let statut = lignes.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let entetes = lignes
        .filter_map(|ligne| ligne.split_once(':'))
        .map(|(nom, valeur)| (nom.trim().to_string(), valeur.trim().to_string()))
        .collect();
    Reponse {
        statut,
        entetes,
        corps: octets[fin + 4..].to_vec(),
    }
}

async fn poster(lance: &Lance, chemin: &str, corps: Value) -> Reponse {
    demander(
        lance,
        &format!("POST {chemin}"),
        &[("Content-Type", "application/json"), ("X-Axolithe-Tab", "onglet-1")],
        corps.to_string().as_bytes(),
    )
    .await
}

async fn lire(lance: &Lance, chemin: &str) -> Reponse {
    demander(lance, &format!("GET {chemin}"), &[], b"").await
}

async fn lancer_sur(donnees: &Path) -> (Lance, axolithe_essais::Dossier) {
    let public = axolithe_essais::dossier().unwrap();
    std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
    let dossiers = Dossiers::depuis(donnees.to_path_buf(), None, public.path().to_path_buf());
    (
        lancer(Options {
            port: 0,
            dossiers,
            coffre: ChoixCoffre::Memoire,
            controle: Default::default(),
        })
        .await
        .unwrap(),
        public,
    )
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

const CONV: &str = "11111111-2222-4333-8444-555555555555";
const RUN: &str = "aaaaaaaa-0000-4000-8000-000000000001";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nune image";

fn creation(id: &str, conversation: &str, nom: &str, date: &str) -> Value {
    json!({
        "mediaType": "image", "id": id, "conversationId": conversation, "workflowId": "krea-2",
        "workflowName": "Krea 2", "prompt": "un renard", "parameters": { "seed": 7 }, "provider": "native",
        "createdAt": date, "outputs": [{ "source": { "filename": nom, "subfolder": "image", "type": "output" } }],
    })
}

#[tokio::test]
async fn une_conversation_ses_pieces_jointes_et_ses_prises_par_le_serveur() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _page) = lancer_sur(donnees.path()).await;

    // Une image jointe, gardée avant que le message parte.
    let jointe = demander(&lance, "POST /api/attachments", &[("X-Conversation-Id", CONV)], PNG).await;
    assert_eq!(jointe.statut, 201);
    let fichier = jointe.json()["file"].as_str().unwrap().to_string();
    let message = json!({ "role": "user", "content": [{ "type": "text", "text": "Voici « été »" }, { "type": "image_url", "file": fichier }] });
    let enregistree = poster(
        &lance,
        "/api/history/save",
        json!({ "id": CONV, "messages": [message] }),
    )
    .await;
    assert_eq!(
        enregistree.statut,
        200,
        "{}",
        String::from_utf8_lossy(&enregistree.corps)
    );
    let resume = enregistree.json()["conversation"].clone();
    assert_eq!(resume["revision"], 1);
    assert!(
        resume["previewUrl"]
            .as_str()
            .unwrap()
            .starts_with(&format!("/media/previews/{CONV}?key="))
    );

    // Relue : chaque image jointe a son adresse signée, servie par plages.
    let relue = lire(&lance, &format!("/api/history/{CONV}")).await.json();
    let vue = relue["messages"][0]["content"][1]["view"].as_str().unwrap().to_string();
    let partie = demander(&lance, &format!("GET {vue}"), &[("Range", "bytes=0-3")], b"").await;
    assert_eq!(partie.statut, 206);
    assert_eq!(partie.corps, &PNG[..4]);
    assert_eq!(
        partie.entete("content-range"),
        Some(format!("bytes 0-3/{}", PNG.len()).as_str())
    );
    let sans_cle = lire(&lance, &vue.replace("key=", "key=0")).await;
    assert_eq!(sans_cle.statut, 401);
    let couverture = lire(&lance, resume["previewUrl"].as_str().unwrap()).await;
    assert_eq!((couverture.statut, couverture.corps.as_slice()), (200, PNG));

    // Une copie périmée est refusée : la page relit.
    let perimee = poster(
        &lance,
        "/api/history/save",
        json!({ "id": CONV, "revision": 0, "messages": [{ "role": "user", "content": "x" }] }),
    )
    .await;
    assert_eq!((perimee.statut, perimee.json()["stale"].clone()), (409, json!(true)));

    // Une prise, écrite par la création (étape 5) : ici directement dans la base.
    std::fs::create_dir_all(donnees.path().join("output").join("image")).unwrap();
    std::fs::write(donnees.path().join("output").join("image").join("a.png"), PNG).unwrap();
    {
        let base = Base::ouvrir(&donnees.path().join("axolithe.sqlite")).unwrap();
        let mut connexion = base.tenir();
        prises::mettre(
            &mut connexion,
            &Session::default(),
            &creation(RUN, CONV, "a.png", "2026-12-01T10:00:00.000Z"),
            true,
        )
        .unwrap();
    }
    let bibliotheque = lire(&lance, "/api/library?images=0").await.json();
    assert_eq!(bibliotheque["runs"].as_array().unwrap().len(), 1);
    let prise = &bibliotheque["runs"][0];
    assert_eq!(
        (prise["projectId"].clone(), prise["outputs"][0]["take"].clone()),
        (json!("inbox"), json!(1))
    );
    let original = lire(&lance, prise["outputs"][0]["originalUrl"].as_str().unwrap()).await;
    assert_eq!((original.statut, original.corps.as_slice()), (200, PNG));
    assert_eq!(original.entete("content-type"), Some("image/png"));
    let projet = lire(&lance, "/api/project-gallery/inbox?images=0").await.json();
    assert_eq!(projet["nextTake"], 2);
    let galerie = lire(&lance, &format!("/api/gallery/{CONV}/{RUN}/0")).await;
    assert_eq!(galerie.corps, PNG);

    // La vignette que la page fait de la prise, puis ses couleurs : dites dans la bibliothèque.
    let jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4];
    let entetes = [
        ("X-Conversation-Id", CONV),
        ("X-Run-Id", RUN),
        ("X-Output-Index", "0"),
        ("X-Colors", "#112233,#445566"),
    ];
    let vignette = demander(&lance, "POST /api/gallery/thumbnail", &entetes, &jpeg).await;
    assert_eq!(vignette.statut, 201, "{}", String::from_utf8_lossy(&vignette.corps));
    let adresse = vignette.json()["thumbUrl"].as_str().unwrap().to_string();
    assert!(adresse.contains("&v="));
    let servie = lire(&lance, &adresse).await;
    assert_eq!((servie.statut, servie.corps.as_slice()), (200, &jpeg[..]));
    let couleurs = poster(
        &lance,
        "/api/gallery/thumbnail-colors",
        json!({ "conversationId": CONV, "runId": RUN, "index": 0, "colors": ["#000000", "#ffffff"] }),
    )
    .await;
    assert_eq!(couleurs.statut, 201);
    let vue = lire(&lance, "/api/library?images=0").await.json()["runs"][0]["outputs"][0].clone();
    assert_eq!(
        (vue["thumbUrl"].as_str(), vue["colors"].clone()),
        (Some(adresse.as_str()), json!(["#000000", "#ffffff"]))
    );
    let sans_prise = demander(
        &lance,
        "POST /api/gallery/thumbnail",
        &[("X-Conversation-Id", CONV), ("X-Run-Id", RUN), ("X-Output-Index", "5")],
        &jpeg,
    )
    .await;
    assert_eq!(
        (sans_prise.statut, sans_prise.json()["error"].clone()),
        (404, json!("Sortie introuvable."))
    );

    // Une image de l'ordinateur donnée à la Distribution devient une prise de la conversation, numérotée.
    let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    png.extend([0, 0, 0, 2, 0, 0, 0, 3, 8, 2, 0, 0, 0, 0, 0, 0, 0]);
    let importee = demander(
        &lance,
        "POST /api/distribution/import",
        &[
            ("Content-Type", "image/png"),
            ("X-Cast-Name", "Marie%20%C3%A9t%C3%A9"),
            ("X-Cast-Conversation", CONV),
        ],
        &png,
    )
    .await;
    assert_eq!(importee.statut, 201, "{}", String::from_utf8_lossy(&importee.corps));
    let fiche = importee.json();
    assert_eq!(
        (fiche["workflowId"].clone(), fiche["prompt"].clone()),
        (json!("image-importee"), json!("Marie été"))
    );
    assert_eq!(
        (
            fiche["outputs"][0]["width"].clone(),
            fiche["outputs"][0]["take"].clone()
        ),
        (json!(2), json!(2))
    );
    let fichier = fiche["outputs"][0]["source"]["filename"].as_str().unwrap();
    assert!(fichier.contains("_image-importee_") && fichier.ends_with(".png"));
    let refusee = demander(
        &lance,
        "POST /api/distribution/import",
        &[("Content-Type", "image/gif"), ("X-Cast-Conversation", CONV)],
        b"GIF",
    )
    .await;
    assert_eq!(refusee.json()["error"], "Une image PNG ou JPEG.");

    // Le fichier effacé à la main : la prise n'est plus montrée, sa fiche gardée.
    std::fs::remove_file(donnees.path().join("output").join("image").join("a.png")).unwrap();
    let restees = lire(&lance, "/api/library?images=0").await.json()["runs"].clone();
    assert!(!restees.as_array().unwrap().iter().any(|creation| creation["id"] == RUN));
    let dans_le_chat = lire(&lance, &format!("/api/gallery/{CONV}")).await.json();
    let partie = dans_le_chat["runs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|creation| creation["id"] == RUN)
        .unwrap();
    assert_eq!(partie["gone"], true);
    std::fs::write(donnees.path().join("output").join("image").join("a.png"), PNG).unwrap();

    // À la corbeille des prises, rendue, puis de nouveau, effacée pour de bon avec son fichier.
    let mise = poster(
        &lance,
        "/api/studio/delete",
        json!({ "conversationId": CONV, "id": RUN }),
    )
    .await
    .json();
    assert_eq!(mise["binned"], true);
    let corbeille = lire(&lance, "/api/history/trash").await.json();
    assert_eq!(corbeille["takes"][0]["takes"], json!([1]));
    assert_eq!(corbeille["days"], 30);
    let lot = corbeille["takes"][0]["id"].clone();
    let rendue = poster(
        &lance,
        "/api/takes/restore",
        json!({ "conversationId": CONV, "id": lot }),
    )
    .await
    .json();
    assert_eq!(rendue["record"]["outputs"][0]["take"], 1);
    poster(
        &lance,
        "/api/studio/delete",
        json!({ "conversationId": CONV, "id": RUN }),
    )
    .await;
    let lot = lire(&lance, "/api/history/trash").await.json()["takes"][0]["id"].clone();
    let sans_accord = poster(&lance, "/api/takes/erase", json!({ "conversationId": CONV, "id": lot })).await;
    assert_eq!(
        sans_accord.json()["error"],
        "Confirmez l’effacement définitif de la prise."
    );
    let effacee = poster(
        &lance,
        "/api/takes/erase",
        json!({ "conversationId": CONV, "id": lot, "confirm": true }),
    )
    .await;
    assert_eq!(effacee.json()["erased"], true);
    assert!(!donnees.path().join("output").join("image").join("a.png").exists());
    let disparue = lire(&lance, &format!("/api/gallery/{CONV}/{RUN}")).await;
    assert_eq!(
        (disparue.statut, disparue.json()["error"].clone()),
        (404, json!("Cette prise a été supprimée définitivement."))
    );

    // La conversation à la corbeille, puis l'historique désactivé.
    let supprimee = poster(&lance, "/api/history/delete", json!({ "id": CONV, "confirm": true }))
        .await
        .json();
    assert_eq!(supprimee["trashed"], true);
    assert_eq!(lire(&lance, &format!("/api/history/{CONV}")).await.statut, 404);
    let preferences = poster(&lance, "/api/preferences", json!({ "saveHistory": false }))
        .await
        .json();
    assert_eq!(preferences["preferences"]["saveHistory"], false);
    let desactive = lire(&lance, "/api/history").await;
    assert_eq!(
        (desactive.statut, desactive.json()["error"].clone()),
        (403, json!("L’historique est désactivé."))
    );
    arreter(lance).await;
}

/// Fabrique `conversations` conversations de `par_conversation` prises chacune, dans un dossier de données neuf.
fn fabriquer(donnees: &Path, conversations: usize, par_conversation: usize) {
    std::fs::create_dir_all(donnees).unwrap();
    let base = Base::ouvrir(&donnees.join("axolithe.sqlite")).unwrap();
    let mut connexion = base.tenir();
    let historique = donnees.join("history");
    for numero in 0..conversations {
        let id = format!("11111111-0000-4000-8000-{numero:012}");
        let messages: Vec<Value> = (0..20)
            .map(|rang| json!({ "role": if rang % 2 == 0 { "user" } else { "assistant" }, "content": format!("message {rang} de la conversation {numero}") }))
            .collect();
        let entree = json!({ "id": id, "messages": messages });
        conversations::enregistrer(
            &mut connexion,
            &historique,
            entree.as_object().unwrap(),
            &conversations::Options::default(),
        )
        .unwrap();
    }
    let transaction = connexion.transaction().unwrap();
    for numero in 0..conversations * par_conversation {
        let conversation = format!("11111111-0000-4000-8000-{:012}", numero / par_conversation);
        let id = format!("aaaaaaaa-0000-4000-8000-{numero:012}");
        let mut fiche = creation(
            &id,
            &conversation,
            &format!("{numero}.png"),
            &format!("2026-12-01T10:{:02}:{:02}.000Z", numero / 60 % 60, numero % 60),
        );
        fiche["outputs"][0]["take"] = json!(numero + 1);
        let (fiche, _) = prises::verifier(&fiche).unwrap();
        prises::ecrire(&transaction, &fiche).unwrap();
    }
    transaction.commit().unwrap();
}

/// Supprimée puis rendue dans une fenêtre, une conversation quitte et retrouve la liste des autres : le fil le dit.
#[tokio::test]
async fn supprimee_puis_rendue_une_conversation_se_dit_aux_autres_fenetres() {
    use axolithe_core::evenements::{Genre, Recu};
    let donnees = axolithe_essais::dossier().unwrap();
    fabriquer(donnees.path(), 1, 0);
    let (lance, _page) = lancer_sur(donnees.path()).await;
    let id = "11111111-0000-4000-8000-000000000000";
    let mut fil = lance.etat.fil.suivre(None);
    let mut revisions = Vec::new();
    let suite = json!([{ "role": "user", "content": "Encore." }]);
    for (route, corps) in [
        ("/api/history/delete", json!({ "id": id, "confirm": true })),
        ("/api/history/restore", json!({ "id": id })),
        ("/api/history/delete", json!({ "id": id, "confirm": true })),
        // Une page qui l'avait encore l'enregistre : elle en sort.
        (
            "/api/history/save",
            json!({ "id": id, "projectId": "inbox", "revision": 1, "messages": suite }),
        ),
    ] {
        assert_eq!(poster(&lance, route, corps).await.statut, 200);
        let dit = loop {
            let recu = tokio::time::timeout(Duration::from_secs(5), fil.prochain())
                .await
                .unwrap();
            if let Recu::Evenement(evenement) = recu
                && evenement.genre == Genre::Conversation
            {
                break evenement.donnees.clone();
            }
        };
        assert_eq!(dit["id"], id);
        revisions.push(dit.get("revision").and_then(Value::as_i64));
    }
    assert_eq!(revisions, [None, Some(1), None, Some(2)]);
    arreter(lance).await;
}

/// Renommée ou déplacée dans une fenêtre, une conversation l'est dans les autres.
#[tokio::test]
async fn renommee_ou_deplacee_une_conversation_se_dit_aux_autres_fenetres() {
    use axolithe_core::evenements::{Genre, Recu};
    let donnees = axolithe_essais::dossier().unwrap();
    fabriquer(donnees.path(), 1, 0);
    let (lance, _page) = lancer_sur(donnees.path()).await;
    let id = "11111111-0000-4000-8000-000000000000";
    let projet = poster(&lance, "/api/projects/save", json!({ "name": "Phare" }))
        .await
        .json()["project"]["id"]
        .clone();
    let mut fil = lance.etat.fil.suivre(None);
    for (route, corps, dits) in [
        (
            "/api/history/rename",
            json!({ "id": id, "title": "Le phare" }),
            ("Le phare", json!("inbox")),
        ),
        (
            "/api/projects/move",
            json!({ "id": id, "projectId": projet }),
            ("Le phare", projet.clone()),
        ),
    ] {
        assert_eq!(poster(&lance, route, corps).await.statut, 200);
        let dit = loop {
            let recu = tokio::time::timeout(Duration::from_secs(5), fil.prochain())
                .await
                .unwrap_or_else(|_| panic!("{route} ne se dit pas"));
            if let Recu::Evenement(evenement) = recu
                && evenement.genre == Genre::Conversation
            {
                break evenement.donnees.clone();
            }
        };
        assert_eq!((dit["title"].as_str().unwrap(), dit["projet"].clone()), dits);
    }
    arreter(lance).await;
}

/// « Tout supprimer » et un projet créé ou supprimé se disent aux autres fenêtres, chacun d'un seul mot.
#[tokio::test]
async fn tout_supprimer_et_les_projets_se_disent_aux_autres_fenetres() {
    use axolithe_core::evenements::{Genre, Recu};
    let donnees = axolithe_essais::dossier().unwrap();
    fabriquer(donnees.path(), 3, 0);
    let (lance, _page) = lancer_sur(donnees.path()).await;
    let mut fil = lance.etat.fil.suivre(None);
    let projet = poster(&lance, "/api/projects/save", json!({ "name": "Phare" }))
        .await
        .json()["project"]["id"]
        .clone();
    poster(&lance, "/api/projects/delete", json!({ "id": projet, "confirm": true })).await;
    poster(&lance, "/api/history/clear", json!({ "confirm": true })).await;
    let mut dits = Vec::new();
    while dits.len() < 3 {
        let recu = tokio::time::timeout(Duration::from_secs(5), fil.prochain())
            .await
            .unwrap();
        if let Recu::Evenement(evenement) = recu
            && matches!(evenement.genre, Genre::Conversation | Genre::Projets)
        {
            dits.push(evenement.donnees.clone());
        }
    }
    let connu = |dit: &Value| dit["projects"].as_array().unwrap().iter().any(|un| un["id"] == projet);
    assert_eq!((connu(&dits[0]), connu(&dits[1])), (true, false));
    assert_eq!(dits[2], json!({ "toutes": true }));
    arreter(lance).await;
}

#[tokio::test]
async fn la_bibliotheque_et_la_liste_repondent_vite_a_dix_mille_prises() {
    let donnees = axolithe_essais::dossier().unwrap();
    fabriquer(donnees.path(), 1000, 10);
    let image = donnees.path().join("output").join("image");
    std::fs::create_dir_all(&image).unwrap();
    for numero in 0..10_000 {
        std::fs::write(image.join(format!("{numero}.png")), b"").unwrap();
    }
    let (lance, _page) = lancer_sur(donnees.path()).await;
    let mut temps = Vec::new();
    for chemin in [
        "/api/library?images=0",
        "/api/history",
        "/api/takes/conversations",
        "/api/project-gallery/inbox?images=0",
    ] {
        let debut = Instant::now();
        let reponse = lire(&lance, chemin).await;
        let duree = debut.elapsed();
        assert_eq!(reponse.statut, 200, "{chemin}");
        temps.push((chemin, duree, reponse.corps.len()));
    }
    let bibliotheque = lire(&lance, "/api/library?images=0").await.json();
    assert_eq!(bibliotheque["runs"].as_array().unwrap().len(), 10_000);
    assert_eq!(
        lire(&lance, "/api/history").await.json()["conversations"]
            .as_array()
            .unwrap()
            .len(),
        1000
    );
    for (chemin, duree, taille) in &temps {
        println!("{chemin} : {} ms, {} Ko", duree.as_millis(), taille / 1024);
        // Large ici (une construction de travail, sans optimisation) ; les chiffres en optimisé sont dans le rapport.
        assert!(*duree < Duration::from_secs(10), "{chemin} : {duree:?}");
    }
    arreter(lance).await;
}

/// La recherche trouve une conversation que l'index ne connaissait pas (écrite avant lui, remplie en fond après le lancement) ;
/// à la corbeille elle disparaît, rendue elle revient ; rien de ce qui se tape n'est une erreur.
#[tokio::test]
async fn chercher_trouve_les_conversations_d_avant_et_suit_la_corbeille() {
    let donnees = axolithe_essais::dossier().unwrap();
    fabriquer(donnees.path(), 2, 0);
    {
        let base = Base::ouvrir(&donnees.path().join("axolithe.sqlite")).unwrap();
        let dite = r#"{"role":"user","content":"On garde la lampe vue de dessous."}"#;
        let id = "UPDATE messages SET json = ?1 WHERE conversation = (SELECT min(id) FROM conversations) AND rang = 0";
        let connexion = base.tenir();
        if connexion.execute(id, [dite]).unwrap() == 0 {
            let ajouter = "INSERT INTO messages SELECT min(id), 0, ?1 FROM conversations";
            connexion.execute(ajouter, [dite]).unwrap();
        }
        connexion
            .execute_batch("DELETE FROM passages; INSERT OR IGNORE INTO passages_a_faire SELECT id FROM conversations;")
            .unwrap();
    }
    let (lance, _page) = lancer_sur(donnees.path()).await;
    let chercher = async |saisie: &str| {
        let reponse = lire(&lance, &format!("/api/history/search?q={saisie}")).await;
        assert_eq!(reponse.statut, 200, "{saisie}");
        reponse.json()["trouvees"].as_array().unwrap().clone()
    };
    let trouvee = axolithe_essais::attendre_que("la conversation trouvée", async || {
        let trouvees = chercher("Lampes").await;
        trouvees.first().cloned().ok_or(trouvees.len())
    })
    .await;
    assert_eq!(
        trouvee["extrait"],
        json!([["On garde la ", false], ["lampe", true], [" vue de dessous.", false]])
    );
    for saisie in ["", "%22", "*", "OR%20(", "lampe%22%20OR%20*"] {
        chercher(saisie).await;
    }
    assert_eq!(
        lire(&lance, "/api/history/search").await.json(),
        json!({ "trouvees": [] })
    );
    let id = &trouvee["conversation"];
    poster(&lance, "/api/history/delete", json!({ "id": id, "confirm": true })).await;
    assert!(chercher("lampe").await.is_empty());
    poster(&lance, "/api/history/restore", json!({ "id": id })).await;
    assert_eq!(chercher("lampe").await.len(), 1);
    poster(&lance, "/api/preferences", json!({ "saveHistory": false })).await;
    assert_eq!(lire(&lance, "/api/history/search?q=lampe").await.statut, 403);
    arreter(lance).await;
}

/// Ce qu'une conversation effacée laissait chez les autres, à la fenêtre, et dans la copie qu'une version à l'essai garde.
#[tokio::test(flavor = "multi_thread")]
async fn effacee_pour_de_bon_elle_se_dit_a_qui_la_citait_et_la_copie_d_une_version_a_l_essai_part_a_sa_confirmation() {
    const EFFACEE: &str = "11111111-2222-4333-8444-0000000000e1";
    const QUI_CITE: &str = "11111111-2222-4333-8444-0000000000e2";
    let donnees = axolithe_essais::dossier().unwrap();
    let statut = |etat: &str| {
        let dit = json!({"state": etat, "version": axolithe_core::VERSION, "error": "", "pid": null});
        std::fs::write(donnees.path().join(axolithe_store::effacement::STATUT), dit.to_string()).unwrap();
    };
    statut("restarting");
    let copie = axolithe_store::effacement::avant(donnees.path(), axolithe_core::VERSION);
    let vieille = axolithe_store::effacement::avant(donnees.path(), "0.7.1");
    for dossier in [&copie, &vieille] {
        std::fs::create_dir_all(dossier).unwrap();
        std::fs::write(dossier.join("axolithe.sqlite"), "copie").unwrap();
    }
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let vue = json!({"id": EFFACEE, "titre": "Le phare", "le": "2026-12-26T10:00:00.000Z", "extrait": "un phare"});
    let messages = json!([
        {"role": "user", "content": "Et le phare ?"},
        {"role": "assistant", "content": "", "etapes": [{"genre": "lit", "ms": 1, "resume": "Le phare", "conversation": vue, "appel": "r"}],
         "tool_calls": [{"id": "r", "type": "function", "function": {"name": "recall", "arguments": "{\"open\":1}"}}]},
        {"role": "tool", "tool_call_id": "r", "content": "un phare"},
        {"role": "assistant", "content": "Oui."},
    ]);
    for corps in [
        json!({"id": EFFACEE, "messages": [{"role": "user", "content": "un phare"}]}),
        json!({"id": QUI_CITE, "messages": messages}),
    ] {
        assert_eq!(poster(&lance, "/api/history/save", corps).await.statut, 200);
    }
    let id = json!({"id": EFFACEE, "confirm": true});
    assert_eq!(poster(&lance, "/api/history/delete", id.clone()).await.statut, 200);
    let mut fil = lance.etat.fil.suivre(None);
    let effacee = poster(&lance, "/api/history/erase", id).await;
    assert_eq!((effacee.statut, effacee.json()), (200, json!({"erased": true})));
    assert_eq!(effacee.entete("clear-site-data"), Some("\"cache\""));
    let dite = tokio::time::timeout(AU_PLUS, async {
        loop {
            if let axolithe_core::evenements::Recu::Evenement(evenement) = fil.prochain().await
                && evenement.donnees["id"] == QUI_CITE
            {
                return evenement.donnees.clone();
            }
        }
    })
    .await
    .unwrap();
    assert_eq!((&dite["revision"], &dite["aRelire"]), (&json!(2), &json!(true)));
    let lue = lire(&lance, &format!("/api/history/{QUI_CITE}")).await.json();
    assert_eq!(
        lue["messages"][1]["etapes"][0]["conversation"],
        json!({"effacee": true})
    );
    assert_eq!(lue["messages"][2]["content"], "[The user deleted this conversation.]");
    assert!(!vieille.exists());
    assert!(copie.exists(), "elle ferait revenir la version d'avant");
    statut("done");
    tokio::time::timeout(AU_PLUS, async {
        while copie.exists() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("la copie part dès que la version est confirmée");
    arreter(lance).await;
}
