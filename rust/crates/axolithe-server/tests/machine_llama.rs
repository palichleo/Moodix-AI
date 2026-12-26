//! Les routes de la machine et de llama.cpp (étape 3), essayées par le vrai serveur. Aucune n'ouvre de fenêtre,
//! d'explorateur ni de navigateur, et aucune ne demande GitHub : seulement ce qui est lu sur cette machine et les
//! refus.

#![cfg(test)]

use std::path::Path;

use axolithe_core::chemins::Dossiers;
use axolithe_core::file::{Acces, Demande, Genre, Lieu, Politique};
use axolithe_essais::AU_PLUS;
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

struct Reponse {
    statut: u16,
    entetes: Vec<(String, String)>,
    corps: String,
}

impl Reponse {
    fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes
            .iter()
            .find(|(cle, _)| cle.eq_ignore_ascii_case(nom))
            .map(|(_, valeur)| valeur.as_str())
    }

    fn json(&self) -> Value {
        serde_json::from_str(&self.corps).unwrap_or_else(|_| panic!("JSON attendu : {}", self.corps))
    }
}

/// Une demande HTTP/1.1 écrite à la main, sa réponse lue jusqu'à la fermeture.
async fn demander(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &str) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\n",
        corps.len()
    );
    if !entetes.iter().any(|(nom, _)| nom.eq_ignore_ascii_case("host")) {
        texte.push_str(&format!("Host: 127.0.0.1:{}\r\n", lance.adresse.port()));
    }
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    texte.push_str("\r\n");
    texte.push_str(corps);
    flux.write_all(texte.as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let texte = String::from_utf8(octets).unwrap();
    let (tete, corps) = texte.split_once("\r\n\r\n").unwrap();
    let mut lignes = tete.lines();
    let statut = lignes.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let entetes = lignes
        .filter_map(|ligne| ligne.split_once(':'))
        .map(|(nom, valeur)| (nom.trim().to_string(), valeur.trim().to_string()))
        .collect();
    Reponse {
        statut,
        entetes,
        corps: corps.to_string(),
    }
}

fn page(dossier: &Path) {
    std::fs::create_dir_all(dossier.join("fonts")).unwrap();
    std::fs::write(dossier.join("index.html"), "<!doctype html><title>Axolithe</title>").unwrap();
    std::fs::write(dossier.join("app.js"), "console.log('été');").unwrap();
    std::fs::write(dossier.join("fonts").join("OFL-Jost.txt"), "licence").unwrap();
}

async fn lancer_sur(donnees: &Path, page_dossier: &Path) -> Lance {
    let dossiers = Dossiers::depuis(donnees.to_path_buf(), None, page_dossier.to_path_buf());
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

fn cle(lance: &Lance) -> String {
    format!("Bearer {}", lance.etat.jeton)
}

#[tokio::test]
async fn l_ordinateur_ses_mesures_et_ses_composants() {
    let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let cle = cle(&lance);
    let entetes = [("Authorization", cle.as_str())];
    let bref = demander(&lance, "GET /api/system?brief=1", &entetes, "").await;
    assert_eq!(bref.statut, 200, "{}", bref.corps);
    assert_eq!(bref.entete("content-type"), Some("application/json; charset=utf-8"));
    let infos = bref.json();
    for cle in ["gpu", "gpus", "ram", "cpu", "disk"] {
        assert!(infos.get(cle).is_some(), "{cle} : {infos}");
    }
    assert_eq!(infos["disk"], Value::Null);
    assert!(infos["ram"]["total"].as_u64().unwrap() > 0);
    assert!(infos["cpu"]["threads"].as_u64().unwrap() > 0);
    // Le disque des modèles : le dossier des données, sans modèles encore.
    let complet = demander(&lance, "GET /api/system", &entetes, "").await.json();
    assert_eq!(complet["disk"]["models"], 0, "{complet}");
    assert!(complet["disk"]["free"].as_u64().unwrap() > 0);
    let direct = demander(&lance, "GET /api/system/live?since=0", &entetes, "")
        .await
        .json();
    assert!(direct["now"].as_u64().unwrap() > 0 && direct["samples"].is_array());
    let composants = demander(&lance, "GET /api/components", &entetes, "").await.json();
    assert_eq!(composants["version"], axolithe_core::VERSION);
    let lignes = composants["components"].as_array().unwrap();
    assert_eq!(lignes[0]["id"], "llama");
    assert_eq!(
        (lignes[0]["state"].clone(), lignes[0]["detail"].clone()),
        (json!("missing"), json!("Aucun moteur choisi."))
    );
    assert!(lignes.iter().any(|ligne| ligne["id"] == "python"));
    arreter(lance).await;
}

#[tokio::test]
async fn les_liens_et_les_dossiers_refuses() {
    let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let cle = cle(&lance);
    let entetes = [("Authorization", cle.as_str()), ("Content-Type", "application/json")];
    for corps in [
        r#"{"url":"file:///C:/Windows"}"#,
        r#"{"url":"javascript:alert(1)"}"#,
        "{}",
    ] {
        let refus = demander(&lance, "POST /api/links/open", &entetes, corps).await;
        assert_eq!(
            (refus.statut, refus.json()["error"].clone()),
            (400, json!("Ce lien ne s’ouvre pas dans le navigateur."))
        );
    }
    let ailleurs = format!(r#"{{"path":{}}}"#, json!(donnees.path().to_string_lossy()));
    let refus = demander(&lance, "POST /api/files/open", &entetes, &ailleurs).await;
    assert_eq!(
        (refus.statut, refus.json()["error"].clone()),
        (400, json!("Seuls les dossiers des modèles s’ouvrent d’ici."))
    );
    let modeles = format!(
        r#"{{"path":{}}}"#,
        json!(donnees.path().join("models").join("LLMs").to_string_lossy())
    );
    let absent = demander(&lance, "POST /api/files/open", &entetes, &modeles).await;
    assert_eq!(
        (absent.statut, absent.json()["error"].clone()),
        (404, json!("Ce dossier n’existe pas encore sur cet ordinateur."))
    );
    let vide = demander(&lance, "POST /api/files/open", &entetes, "{}").await;
    assert_eq!(vide.json()["error"], "Aucun dossier à ouvrir.");
    let genre = demander(&lance, "POST /api/files/choose", &entetes, r#"{"kind":"workflow"}"#).await;
    assert_eq!(
        (genre.statut, genre.json()["error"].clone()),
        (400, json!("Type de fichier invalide."))
    );
    // Une fenêtre de choix déjà ouverte : la seconde est refusée.
    let _ouverte = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::ChoixFichier, &[(Lieu::ChoixFichier, Acces::Seul)], false),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    let seconde = demander(&lance, "POST /api/files/choose", &entetes, r#"{"kind":"model"}"#).await;
    assert_eq!(
        (seconde.statut, seconde.json()["error"].clone()),
        (
            409,
            json!("Un choix de fichier ou un enregistrement est déjà en cours.")
        )
    );
    drop(_ouverte);
    arreter(lance).await;
}

#[tokio::test]
async fn llama_cpp_et_le_llm_conseille() {
    let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let cle = cle(&lance);
    let entetes = [("Authorization", cle.as_str())];
    assert_eq!(
        demander(&lance, "GET /api/llama", &entetes, "").await.json(),
        json!({ "state": "idle", "ours": false })
    );
    // Un modèle qui tient partout : il est proposé, avec la phrase qui prévient quand il ne demande pas de carte.
    *lance.etat.llama.table.lock().unwrap() = vec![json!({
        "id": "essai", "name": "Essai", "folder": "Essai",
        "variants": [{ "quant": "Q8_0", "card": 0, "ram": 0, "model": { "path": "essai.gguf", "size": 12 } }]
    })];
    let conseil = demander(&lance, "GET /api/llm/advice", &entetes, "").await.json();
    assert_eq!(
        (&conseil["advice"]["id"], &conseil["advice"]["present"]),
        (&json!("essai"), &json!(false))
    );
    assert!(conseil["advice"]["lenteur"].is_string());
    // Une table qui ne conseille rien ici : pas de bloc.
    lance.etat.llama.table.lock().unwrap().clear();
    assert_eq!(
        demander(&lance, "GET /api/llm/advice", &entetes, "").await.json(),
        json!({ "advice": null, "job": { "state": "idle", "received": 0, "total": 0, "current": "", "error": "" } })
    );
    // Rien à télécharger, ni à arrêter.
    let refus = demander(&lance, "POST /api/llm/advice/download", &entetes, "").await;
    assert_eq!(
        (refus.statut, refus.json()["error"].clone()),
        (404, json!("Aucun LLM conseillé pour cet ordinateur."))
    );
    assert_eq!(
        demander(&lance, "POST /api/llm/advice/cancel", &entetes, "")
            .await
            .json(),
        json!({ "advice": null, "job": { "state": "idle", "received": 0, "total": 0, "current": "", "error": "" } })
    );
    // Une version qui n'en est pas une est refusée, sans rien demander à GitHub.
    let json_ = [("Authorization", cle.as_str()), ("Content-Type", "application/json")];
    let refus = demander(&lance, "POST /api/llama/install", &json_, r#"{ "tag": "../b1" }"#).await;
    assert_eq!(
        (refus.statut, refus.json()["error"].clone()),
        (502, json!("Le nom de la version de nuit de llama.cpp est illisible."))
    );
    assert_eq!(
        demander(&lance, "GET /api/llama", &entetes, "").await.json()["state"],
        "idle"
    );
    // Une installation déjà en cours (son état le dit) : la seconde aussi.
    lance.etat.llama.builds.poser(&[("state", json!("downloading"))]);
    let refus = demander(&lance, "POST /api/llama/install", &json_, "{}").await;
    assert_eq!(
        (refus.statut, refus.json()["error"].clone()),
        (409, json!("Une installation de llama.cpp est déjà en cours."))
    );
    arreter(lance).await;
}
