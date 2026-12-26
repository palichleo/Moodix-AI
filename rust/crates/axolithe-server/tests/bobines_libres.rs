//! Une bobine n'est à aucun projet : elle montre des prises de tous, et rien de ce qui arrive à un projet ne la change.

#![cfg(test)]

use axolithe_core::chemins::Dossiers;
use axolithe_essais::AU_PLUS;
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const PHARE: &str = "11111111-1111-4111-8111-111111111111";
const RENARD: &str = "22222222-2222-4222-8222-222222222222";
const BOBINE: &str = "00000900-0000-4000-8000-000000000000";
const DU_PHARE: &str = "aaaaaaaa-0000-4000-8000-000000000001";
const DU_RENARD: &str = "aaaaaaaa-0000-4000-8000-000000000002";

async fn demander(lance: &Lance, ligne: &str, corps: Value) -> (u16, Value) {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let corps = if corps.is_null() {
        String::new()
    } else {
        corps.to_string()
    };
    let texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\n\
         Content-Type: application/json\r\n\r\n{corps}",
        corps.len(),
        lance.adresse.port(),
        lance.etat.jeton
    );
    flux.write_all(texte.as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let reponse = String::from_utf8(octets).unwrap();
    let (tete, corps) = reponse.split_once("\r\n\r\n").unwrap();
    let statut = tete.split(' ').nth(1).unwrap().parse().unwrap();
    (
        statut,
        serde_json::from_str(corps).unwrap_or_else(|_| panic!("{ligne} : {reponse}")),
    )
}

async fn poster(lance: &Lance, chemin: &str, corps: Value) -> Value {
    let (statut, lu) = demander(lance, &format!("POST {chemin}"), corps).await;
    assert!((200..300).contains(&statut), "{chemin} : {statut} {lu}");
    lu
}

async fn lire(lance: &Lance, chemin: &str) -> Value {
    let (statut, lu) = demander(lance, &format!("GET {chemin}"), Value::Null).await;
    assert_eq!(statut, 200, "{chemin} : {lu}");
    lu
}

/// Deux projets, une conversation et une prise 1 chacun, une bobine qui montre les deux prises et en attend une.
async fn monter(donnees: &std::path::Path, public: &std::path::Path) -> (Lance, [String; 2]) {
    std::fs::write(public.join("index.html"), "<!doctype html>").unwrap();
    let lance = lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.to_path_buf(), None, public.to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap();
    let mut projets = Vec::new();
    for (nom, conversation, creation) in [("Le phare", PHARE, DU_PHARE), ("Le renard", RENARD, DU_RENARD)] {
        let projet = poster(&lance, "/api/projects/save", json!({ "name": nom })).await["project"]["id"]
            .as_str()
            .unwrap()
            .to_string();
        let gardee =
            json!({ "id": conversation, "projectId": projet, "messages": [{ "role": "user", "content": nom }] });
        poster(&lance, "/api/history/save", gardee).await;
        let fichier = format!("{creation}.png");
        std::fs::create_dir_all(donnees.join("output")).unwrap();
        std::fs::write(donnees.join("output").join(&fichier), b"png").unwrap();
        let prise = json!({
            "mediaType": "image", "id": creation, "conversationId": conversation, "workflowId": "w", "workflowName": "Krea 2",
            "prompt": nom, "parameters": {}, "provider": "native", "createdAt": "2026-12-01T10:00:00.000Z",
            "outputs": [{ "source": { "filename": fichier, "subfolder": "", "type": "output" } }],
        });
        axolithe_store::prises::mettre(&mut lance.etat.base.tenir(), &lance.etat.session, &prise, true).unwrap();
        projets.push(projet);
    }
    let source = |conversation: &str, creation: &str| json!({ "conversationId": conversation, "runId": creation });
    let bobine = json!({
        "schemaVersion": 1, "id": BOBINE, "name": "Le gardien", "format": "16:9", "width": 1344, "height": 768, "fps": 24, "sounds": [],
        "plans": [
            { "id": "00000001-0000-4000-8000-000000000000", "source": source(PHARE, DU_PHARE), "kind": "image", "from": 0, "to": 3 },
            { "id": "00000002-0000-4000-8000-000000000000", "source": source(RENARD, DU_RENARD), "kind": "image", "from": 0, "to": 3 },
            { "id": "00000003-0000-4000-8000-000000000000", "kind": "video", "from": 0, "to": 5, "todo": { "prompt": "Le renard entre." } },
        ],
    });
    poster(&lance, "/api/montages/save", json!({ "montage": bobine })).await;
    (lance, [projets.remove(0), projets.remove(0)])
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

#[tokio::test]
async fn rien_de_ce_qui_arrive_a_un_projet_ne_change_une_bobine() {
    let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
    let (lance, [phare, renard]) = monter(donnees.path(), public.path()).await;
    let bobine = format!("/api/montages/{BOBINE}");
    let avant = lire(&lance, &bobine).await;
    // Déplacer une conversation, renommer un projet, le supprimer.
    poster(
        &lance,
        "/api/projects/move",
        json!({ "id": PHARE, "projectId": renard }),
    )
    .await;
    assert_eq!(lire(&lance, &bobine).await, avant);
    poster(&lance, "/api/projects/save", json!({ "id": renard, "name": "Le port" })).await;
    assert_eq!(lire(&lance, &bobine).await, avant);
    for projet in [&phare, &renard] {
        poster(&lance, "/api/projects/delete", json!({ "id": projet, "confirm": true })).await;
        assert_eq!(lire(&lance, &bobine).await, avant);
    }
    assert_eq!(
        lire(&lance, "/api/montages").await["montages"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    // La conversation d'une prise à la corbeille : la prise manque, elle revient avec elle ; effacée, elle ne revient plus. La
    // bobine garde son plan, qui dit « Prise introuvable ».
    let sources = json!({ "sources": [{ "conversationId": RENARD, "runId": DU_RENARD }] });
    let la = async || {
        poster(&lance, "/api/montages/prises", sources.clone()).await["runs"]
            .as_array()
            .unwrap()
            .len()
    };
    let conversation = json!({ "id": RENARD, "confirm": true });
    assert_eq!(la().await, 1);
    poster(&lance, "/api/history/delete", conversation.clone()).await;
    assert_eq!(la().await, 0);
    poster(&lance, "/api/history/restore", json!({ "id": RENARD })).await;
    assert_eq!(la().await, 1);
    poster(&lance, "/api/history/delete", conversation.clone()).await;
    poster(&lance, "/api/history/erase", conversation).await;
    assert_eq!(la().await, 0);
    assert_eq!(lire(&lance, &bobine).await, avant);
    arreter(lance).await;
}

#[tokio::test]
async fn une_prise_dit_les_bobines_qui_s_en_servent_d_ou_qu_elles_soient() {
    let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
    let (lance, [phare, renard]) = monter(donnees.path(), public.path()).await;
    for projet in [&phare, &renard] {
        let prises = lire(&lance, &format!("/api/project-gallery/{projet}?images=0")).await;
        assert_eq!(prises["runs"][0]["montages"], json!(["Le gardien"]), "{prises}");
    }
    // Celles que la bobine montre, avec leur projet ; une qui n'est plus là manque.
    let sources = json!([
        { "conversationId": PHARE, "runId": DU_PHARE }, { "conversationId": RENARD, "runId": DU_RENARD, "output": 0 },
        { "conversationId": RENARD, "runId": DU_RENARD }, { "conversationId": RENARD, "runId": BOBINE }, { "file": "pluie.wav" },
    ]);
    let lues = poster(&lance, "/api/montages/prises", json!({ "sources": sources })).await;
    let dites: Vec<_> = lues["runs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|une| (&une["id"], &une["projectId"], &une["outputs"][0]["take"]))
        .collect();
    assert_eq!(
        dites,
        [
            (&json!(DU_PHARE), &json!(phare), &json!(1)),
            (&json!(DU_RENARD), &json!(renard), &json!(1))
        ]
    );
    arreter(lance).await;
}

/// Ce qui se crée va où l'on est au clic ; la ligne de la file le garde, et un projet supprimé donne les siennes à celui qui
/// reçoit ses conversations.
#[tokio::test]
async fn un_plan_se_cree_dans_le_projet_du_moment() {
    let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
    let (lance, [_, renard]) = monter(donnees.path(), public.path()).await;
    // Aucun modèle ici : rien n'est mis en file, mais l'on sait où la prise serait allée.
    let neuve = "33333333-3333-4333-8333-333333333333";
    let demande = json!({ "projet": renard, "id": BOBINE, "conversationId": neuve });
    let (statut, _) = demander(&lance, "POST /api/file/film", demande).await;
    assert_eq!(statut, 400);
    let vers = axolithe_store::prises::projet_pour(&lance.etat.base.tenir(), &lance.etat.session, neuve).unwrap();
    assert_eq!(vers, renard);
    // Une ligne qui attend.
    let ligne = axolithe_store::file_creations::Ligne {
        id: "ligne".into(),
        conversation: RENARD.into(),
        projet: renard.clone(),
        lieu: axolithe_store::traces::Lieu::Bobine,
        etat: axolithe_store::file_creations::EtatDeLigne::Attend,
        media: "video".into(),
        modele: "LTX 2.5".into(),
        prompt: "Le renard entre.".into(),
        demande: Value::Null,
        plan: Some((BOBINE.into(), "00000003-0000-4000-8000-000000000000".into())),
        appel: None,
        essais: 0,
        erreur: None,
        cree_le: "2026-12-26T10:00:00.000Z".into(),
    };
    poster(&lance, "/api/file/pause", json!({ "pause": true })).await;
    axolithe_store::file_creations::ajouter(&mut lance.etat.base.tenir(), vec![ligne]).unwrap();
    poster(&lance, "/api/projects/delete", json!({ "id": renard, "confirm": true })).await;
    let gardees = axolithe_store::file_creations::toutes(&lance.etat.base.tenir()).unwrap();
    assert_eq!(gardees.len(), 1);
    assert_eq!(
        (gardees[0].projet.as_str(), gardees[0].conversation.as_str()),
        ("inbox", RENARD)
    );
    arreter(lance).await;
}
