//! Le serveur lancé pour de vrai, sur un port libre et un dossier de données vide : ce que la page et le lanceur
//! lisent, la protection, les routes pas encore portées, le fil d'événements, une seule instance, l'arrêt.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;
use std::time::Duration;

use moodix_core::chemins::Dossiers;
use moodix_core::file::{Acces, Demande, Genre, Lieu, Politique};
use moodix_server::{ChoixCoffre, Lance, Options, lancer};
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
    tokio::time::timeout(Duration::from_secs(5), flux.read_to_end(&mut octets))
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
    std::fs::write(dossier.join("index.html"), "<!doctype html><title>Moodix</title>").unwrap();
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
    tokio::time::timeout(Duration::from_secs(10), lance.fini)
        .await
        .unwrap()
        .unwrap();
}

fn cle(lance: &Lance) -> String {
    format!("Bearer {}", lance.etat.jeton)
}

#[tokio::test]
async fn la_page_est_servie_avec_les_en_tetes_d_avant() {
    let (donnees, public) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let index = demander(&lance, "GET /", &[], "").await;
    assert_eq!(index.statut, 200);
    assert_eq!(index.entete("content-type"), Some("text/html; charset=utf-8"));
    assert_eq!(index.entete("cache-control"), Some("no-store"));
    assert_eq!(index.entete("x-content-type-options"), Some("nosniff"));
    assert_eq!(index.entete("referrer-policy"), Some("no-referrer"));
    assert!(
        index
            .entete("content-security-policy")
            .unwrap()
            .starts_with("default-src 'self'; script-src 'self';")
    );
    let script = demander(&lance, "GET /app.js", &[], "").await;
    assert_eq!((script.statut, script.corps.as_str()), (200, "console.log('été');"));
    for absent in ["/index.html", "/fonts/OFL-Jost.txt", "/rien.js"] {
        let reponse = demander(&lance, &format!("GET {absent}"), &[], "").await;
        assert_eq!(reponse.statut, 404, "{absent}");
        assert_eq!(reponse.json()["error"], "Page introuvable.");
    }
    arreter(lance).await;
}

#[tokio::test]
async fn la_protection_refuse_ce_qu_elle_refusait() {
    let (donnees, public) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let port = lance.adresse.port();
    let hote = demander(&lance, "GET /", &[("Host", "exemple.com")], "").await;
    assert_eq!(
        (hote.statut, hote.json()["error"].clone()),
        (403, json!("Hôte refusé."))
    );
    let localhost = demander(&lance, "GET /", &[("Host", &format!("localhost:{port}"))], "").await;
    assert_eq!(localhost.statut, 200);
    let origine = demander(&lance, "GET /", &[("Origin", "http://exemple.com")], "").await;
    assert_eq!(
        (origine.statut, origine.json()["error"].clone()),
        (403, json!("Origine refusée."))
    );
    let externe = demander(&lance, "GET /", &[("Sec-Fetch-Site", "cross-site")], "").await;
    assert_eq!(externe.json()["error"], "Requête externe refusée.");
    let sans_cle = demander(&lance, "GET /api/status", &[], "").await;
    assert_eq!(
        (sans_cle.statut, sans_cle.json()["error"].clone()),
        (401, json!("Accès refusé. Rechargez la page."))
    );
    let mauvaise = demander(&lance, "GET /api/status", &[("Authorization", "Bearer 00")], "").await;
    assert_eq!(mauvaise.statut, 401);
    let erreur = demander(&lance, "GET /api/status", &[("Authorization", "Bearer 00")], "").await;
    assert!(erreur.entete("content-security-policy").is_some());
    arreter(lance).await;
}

#[tokio::test]
async fn bootstrap_et_status_ont_la_forme_d_avant_sur_un_dossier_vide() {
    let (donnees, public) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let bref = demander(&lance, "GET /api/bootstrap?brief=1", &[], "").await.json();
    let cles: Vec<&str> = bref.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        cles,
        [
            "application",
            "installationId",
            "sourceRevision",
            "controlled",
            "token",
            "status",
            "version",
            "updateNonce",
            "updating",
            "pid"
        ]
    );
    assert_eq!(bref["application"], "atelier-local");
    assert_eq!(bref["token"], lance.etat.jeton.as_str());
    let complet = demander(&lance, "GET /api/bootstrap", &[], "").await;
    assert_eq!(complet.entete("content-type"), Some("application/json; charset=utf-8"));
    let complet = complet.json();
    let cles: Vec<&str> = complet.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        cles,
        [
            "application",
            "installationId",
            "sourceRevision",
            "controlled",
            "token",
            "config",
            "instructions",
            "models",
            "modelName",
            "preferences",
            "status",
            "generation",
            "runner",
            "platform",
            "warning",
            "version",
            "updateNonce",
            "updating",
            // La boucle de l’agent est conduite par ce serveur : la page prend le chemin des tours.
            "tours"
        ]
    );
    assert_eq!(complet["tours"], true);
    assert_eq!(complet["config"]["contextSize"], 8192);
    assert_eq!(complet["preferences"], json!({ "saveHistory": true }));
    assert_eq!(complet["generation"]["maxIterations"], 100);
    assert_eq!(complet["instructions"], "");
    assert_eq!(complet["models"], json!([]));
    let statut = demander(&lance, "GET /api/status", &[("Authorization", &cle(&lance))], "").await;
    assert_eq!(statut.statut, 200);
    let mut corps = statut.json();
    let moteur = corps.as_object_mut().unwrap().remove("runner").unwrap();
    assert_eq!(
        corps.to_string(),
        r#"{"state":"stopped","vision":false,"busy":false,"logs":[],"error":"","progress":null,"notice":"","remote":null,"toolJob":null}"#
    );
    // Le moteur des créations : arrêté ; sur une machine qui ne peut pas créer (sans carte NVIDIA, un Mac), il le
    // dit dès que le matériel est lu.
    let attendu = |etat: &str, erreur: &str| json!({ "state": etat, "error": erreur, "capabilities": {}, "busy": false, "recovering": false });
    let impossible = [
        moodix_core::Code::CreationLocaleSansNvidia,
        moodix_core::Code::CreationLocaleMac,
        moodix_core::Code::CreationLocaleProcesseur,
    ]
    .map(|code| attendu("unavailable", &moodix_core::Probleme::new(code).texte()));
    assert!(
        moteur == attendu("stopped", "") || impossible.contains(&moteur),
        "{moteur}"
    );
    arreter(lance).await;
}

/// Un chemin concret pour un modèle d'inventaire : chaque `{nom}` devient un segment.
fn concret(modele: &str) -> String {
    modele
        .split('/')
        .map(|segment| {
            if segment.starts_with('{') {
                "00000000-0000-4000-8000-000000000000"
            } else {
                segment
            }
        })
        .collect::<Vec<_>>()
        .join("/")
}

#[tokio::test]
async fn chaque_route_pas_encore_portee_repond_501_et_les_autres_comme_avant() {
    let (donnees, public) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let cle = cle(&lance);
    let entetes = [("Authorization", cle.as_str()), ("Content-Type", "application/json")];
    let inventaire = include_str!("../src/routes/donnees.rs").to_string()
        + include_str!("../src/routes/machine.rs")
        + include_str!("../src/routes/llama.rs")
        + include_str!("../src/routes/modeles.rs")
        + include_str!("../src/routes/capacites.rs")
        + include_str!("../src/routes/moteurs.rs")
        + include_str!("../src/routes/catalogue.rs")
        + include_str!("../src/routes/creation.rs")
        + include_str!("../src/routes/maquette.rs")
        + include_str!("../src/routes/cloud.rs")
        + include_str!("../src/routes/agent.rs")
        + include_str!("../src/routes/tours.rs")
        + include_str!("../src/routes/distants.rs")
        + include_str!("../src/routes/medias.rs")
        + include_str!("../src/routes/exports.rs")
        + include_str!("../src/routes/installation.rs")
        + include_str!("../src/routes/systeme.rs")
        + include_str!("../src/routes/bobines.rs")
        + include_str!("../src/routes/vignettes.rs")
        + include_str!("../src/routes/references.rs");
    let mut vues = 0;
    for ligne in inventaire.lines().map(str::trim) {
        let (methode, reste) = match ligne.split_once("(\"") {
            Some(("post", reste)) => ("POST", reste),
            Some(_) | None => continue,
        };
        let modele = reste.split('"').next().unwrap();
        let reponse = demander(&lance, &format!("{methode} {}", concret(modele)), &entetes, "{}").await;
        assert_eq!(reponse.statut, 501, "{methode} {modele} : {}", reponse.corps);
        assert_eq!(reponse.json()["code"], "route-non-portee");
        vues += 1;
    }
    // L'inventaire couvre toujours tout l'ancien serveur : les routes portées (`.route(` suivi de son chemin, sur sa
    // ligne ou celle d'après quand rustfmt la coupe) et celles qui ne le sont pas.
    let portees = inventaire
        .split(".route(")
        .skip(1)
        .filter(|suite| suite.trim_start().starts_with('"'))
        .count();
    assert!(
        vues + portees > 180,
        "{vues} routes pas portées et {portees} portées seulement"
    );
    let inconnue = demander(&lance, "GET /api/inconnue", &entetes, "").await;
    assert_eq!(
        (inconnue.statut, inconnue.json()["error"].clone()),
        (405, json!("Méthode non prise en charge."))
    );
    let introuvable = demander(&lance, "POST /api/inconnue", &entetes, "{}").await;
    assert_eq!(
        (introuvable.statut, introuvable.json()["error"].clone()),
        (404, json!("Route introuvable."))
    );
    let texte = [("Authorization", cle.as_str()), ("Content-Type", "text/plain")];
    let pas_json = demander(&lance, "POST /api/inconnue", &texte, "{}").await;
    assert_eq!(
        (pas_json.statut, pas_json.json()["error"].clone()),
        (415, json!("Le format JSON est attendu."))
    );
    let tableau = demander(&lance, "POST /api/inconnue", &entetes, "[]").await;
    assert_eq!(tableau.json()["error"], "Un objet JSON est attendu.");
    arreter(lance).await;
}

#[tokio::test]
async fn une_seule_instance_par_dossier_de_donnees() {
    let (donnees, public) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let instance: Value =
        serde_json::from_str(&std::fs::read_to_string(donnees.path().join("moodix.instance")).unwrap()).unwrap();
    assert_eq!(instance["port"], lance.adresse.port());
    let dossiers = Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf());
    let seconde = lancer(Options {
        port: 0,
        dossiers: dossiers.clone(),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await;
    assert_eq!(
        seconde.err().map(|erreur| erreur.code.cle()),
        Some("instance-deja-ouverte")
    );
    arreter(lance).await;
    assert!(!donnees.path().join("moodix.instance").exists());
    let reprise = lancer(Options {
        port: 0,
        dossiers,
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap();
    arreter(reprise).await;
}

#[tokio::test]
async fn le_fil_d_evenements_dit_bonjour_puis_la_file() {
    let (donnees, public) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let demande = format!(
        "GET /api/events?depuis=0 HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: {}\r\n\r\n",
        lance.adresse.port(),
        cle(&lance)
    );
    flux.write_all(demande.as_bytes()).await.unwrap();
    let place = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Lieu::Carte(0), Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    let mut lu = String::new();
    let mut morceau = [0u8; 4096];
    while !lu.contains("event: file") {
        let n = tokio::time::timeout(Duration::from_secs(5), flux.read(&mut morceau))
            .await
            .unwrap()
            .unwrap();
        assert!(n > 0, "flux fermé : {lu}");
        lu.push_str(&String::from_utf8_lossy(&morceau[..n]));
    }
    assert!(lu.contains("text/event-stream"));
    assert!(lu.contains("event: bonjour"));
    // L'état dit au lancement (numéro 1), puis la création prise. Entre les deux, sur une machine sans carte NVIDIA,
    // l'état redit une fois le matériel lu (le moteur des créations y est indisponible).
    let etat = lu.find("id: 1\nevent: etat").unwrap();
    let file = lu.find("\nevent: file").unwrap();
    assert!(etat < file);
    let entre = &lu[etat + 1..file];
    assert!(entre.matches("event: etat").count() <= 2, "{entre}");
    assert!(lu.contains(r#""genre":"creation""#));
    drop(place);
    drop(flux);
    arreter(lance).await;
}

#[tokio::test]
async fn shutdown_arrete_le_serveur_et_verifie_l_instance() {
    let (donnees, public) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let cle = cle(&lance);
    let entetes = [("Authorization", cle.as_str()), ("Content-Type", "application/json")];
    let autre = demander(
        &lance,
        "POST /api/shutdown",
        &entetes,
        r#"{"onlyIfIdle":true,"installationId":"x"}"#,
    )
    .await;
    assert_eq!(
        (autre.statut, autre.json()["error"].clone()),
        (409, json!("L’instance à relancer a changé."))
    );
    let place = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Lieu::Carte(0), Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    let corps =
        json!({ "onlyIfIdle": true, "installationId": lance.etat.installation, "sourceRevision": lance.etat.revision });
    let occupe = demander(&lance, "POST /api/shutdown", &entetes, &corps.to_string()).await;
    assert_eq!(occupe.statut, 409);
    drop(place);
    let arret = demander(&lance, "POST /api/shutdown", &entetes, &corps.to_string()).await;
    assert_eq!((arret.statut, arret.json()), (202, json!({ "stopping": true })));
    tokio::time::timeout(Duration::from_secs(10), lance.fini)
        .await
        .unwrap()
        .unwrap();
    assert!(TcpStream::connect(lance.adresse).await.is_err());
}

#[tokio::test]
async fn le_premier_lancement_dit_python_et_le_dossier_des_modeles() {
    let (donnees, public) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let reponse = demander(&lance, "GET /api/setup", &[("Authorization", &cle(&lance))], "").await;
    assert_eq!(reponse.statut, 200);
    let vue = reponse.json();
    let cles = |objet: &Value| objet.as_object().unwrap().keys().cloned().collect::<Vec<_>>();
    assert_eq!(cles(&vue), ["python", "folder"]);
    assert_eq!(
        cles(&vue["python"]),
        ["available", "state", "progress", "error", "bytes"]
    );
    assert_eq!(cles(&vue["folder"]), ["path", "free", "total", "disk"]);
    // Rien n'est préparé dans un dossier neuf, et rien ne l'a été en le demandant.
    assert_eq!(vue["python"]["state"], "idle");
    assert!(!donnees.path().join("runtime").exists());
    assert_eq!(
        vue["folder"]["path"],
        donnees.path().join("models").to_string_lossy().as_ref()
    );
    assert!(vue["folder"]["free"].as_u64().is_some());
    arreter(lance).await;
}
