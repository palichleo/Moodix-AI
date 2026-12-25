//! Le serveur lancé pour de vrai, sur un port libre et un dossier de données vide : ce que la page et le lanceur
//! lisent, la protection, les routes pas encore portées, le fil d'événements, une seule instance, l'arrêt.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;
use std::time::Duration;

use moodix_core::chemins::Dossiers;
use moodix_core::evenements::Genre as Evenement;
use moodix_core::file::{Acces, Demande, Genre, Lieu, Politique};
use moodix_essais::AU_PLUS;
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
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

fn cle(lance: &Lance) -> String {
    format!("Bearer {}", lance.etat.jeton)
}

#[tokio::test]
async fn la_page_est_servie_avec_les_en_tetes_d_avant() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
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
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let port = lance.adresse.port();
    let hote = demander(&lance, "GET /", &[("Host", "exemple.com")], "").await;
    assert_eq!(
        (hote.statut, hote.json()["error"].clone()),
        (403, json!("Hôte refusé."))
    );
    // `localhost` ouvre la page à `127.0.0.1`, et n'obtient jamais la clé : un autre programme peut écouter sur ce port à
    // `::1`, et sa page passerait pour celle de Moodix.
    let par_localhost = [("Host", &*format!("localhost:{port}"))];
    let localhost = demander(&lance, "GET /?essai=1", &par_localhost, "").await;
    assert_eq!(localhost.statut, 307);
    assert_eq!(
        localhost.entete("location"),
        Some(&*format!("http://127.0.0.1:{port}/?essai=1"))
    );
    assert_eq!(demander(&lance, "GET /app.js", &par_localhost, "").await.statut, 200);
    for ligne in [
        "GET /api/bootstrap",
        "GET /api/bootstrap?brief=1",
        "HEAD /api/bootstrap",
    ] {
        let refusee = demander(&lance, ligne, &par_localhost, "").await;
        assert_eq!(refusee.statut, 403, "{ligne}");
        assert!(!refusee.corps.contains(&lance.etat.jeton));
    }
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
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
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
    assert_eq!(complet["config"]["contextSize"], 32768);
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
        r#"{"state":"stopped","vision":false,"busy":false,"logs":[],"error":"","progress":null,"notice":"","remote":null,"toolJob":null,"modelsFolderMissing":""}"#
    );
    // Le moteur des créations : arrêté ; sur une machine qui ne peut pas créer (sans carte NVIDIA, un Mac), il le
    // dit dès que le matériel est lu.
    let attendu = |etat: &str, erreur: &str| json!({ "state": etat, "error": erreur, "capabilities": {}, "busy": false, "recovering": false });
    let impossible = [
        moodix_core::Code::CreationLocaleSansNvidia,
        moodix_core::Code::CreationLocaleMac,
        moodix_core::Code::CreationLocaleProcesseur,
        moodix_core::Code::CreationLocaleCarteAncienne,
        moodix_core::Code::CreationLocalePiloteAncien,
    ]
    .map(|code| attendu("unavailable", &moodix_core::Probleme::new(code).texte()));
    assert!(
        moteur == attendu("stopped", "") || impossible.contains(&moteur),
        "{moteur}"
    );
    arreter(lance).await;
}

/// Un chemin concret pour un modèle de route : chaque `{nom}` devient un segment.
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

/// Les routes de l'ancien serveur qui agissent hors du dossier de données (une fenêtre de choix, le navigateur, un
/// installation, un téléchargement, la relance) : leur route est vérifiée dans le code, sans les appeler.
const HORS_DU_DOSSIER: [&str; 13] = [
    "POST /api/shutdown",
    "POST /api/relaunch",
    "POST /api/files/choose",
    "POST /api/files/open",
    "POST /api/links/open",
    "POST /api/llama/install",
    "POST /api/updates/install",
    "POST /api/remote/openrouter/start",
    "POST /api/remote/chatgpt/start",
    "POST /api/downloads/start",
    "POST /api/dictation/download",
    "POST /api/voice/download",
    "POST /api/llm/advice/download",
];

/// Le statut d'une réponse et ce qui est venu de son corps en quelques secondes (un flux ne finit pas).
async fn statut_et_debut(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &str) -> (u16, String) {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nContent-Length: {}\r\n",
        lance.adresse.port(),
        corps.len()
    );
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    texte.push_str("\r\n");
    texte.push_str(corps);
    flux.write_all(texte.as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    let mut morceau = [0u8; 4096];
    let fin = tokio::time::Instant::now() + AU_PLUS;
    loop {
        let reste = fin.saturating_duration_since(tokio::time::Instant::now());
        match tokio::time::timeout(reste.min(Duration::from_secs(3)), flux.read(&mut morceau)).await {
            Ok(Ok(0)) | Ok(Err(_)) => break,
            Ok(Ok(n)) => octets.extend_from_slice(&morceau[..n]),
            Err(_) if octets.windows(4).any(|f| f == b"\r\n\r\n") => break,
            Err(_) if reste.is_zero() => break,
            Err(_) => {}
        }
    }
    let texte = String::from_utf8_lossy(&octets).to_string();
    let statut = texte
        .lines()
        .next()
        .and_then(|l| l.split(' ').nth(1))
        .and_then(|s| s.parse().ok())
        .unwrap_or_else(|| panic!("{ligne} : pas de réponse"));
    (statut, texte)
}

#[tokio::test]
async fn les_191_routes_de_l_ancien_serveur_repondent_autre_chose_que_404() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let cle = cle(&lance);
    let entetes = [("Authorization", cle.as_str()), ("Content-Type", "application/json")];
    let anciennes: Vec<&str> = include_str!("anciennes-routes.txt")
        .lines()
        .filter(|l| !l.is_empty())
        .collect();
    assert_eq!(anciennes.len(), 179);
    let code = [
        include_str!("../src/routes/agent.rs"),
        include_str!("../src/routes/bobines.rs"),
        include_str!("../src/routes/capacites.rs"),
        include_str!("../src/routes/catalogue.rs"),
        include_str!("../src/routes/cloud.rs"),
        include_str!("../src/routes/creation.rs"),
        include_str!("../src/routes/distants.rs"),
        include_str!("../src/routes/donnees.rs"),
        include_str!("../src/routes/exports.rs"),
        include_str!("../src/routes/installation.rs"),
        include_str!("../src/routes/llama.rs"),
        include_str!("../src/routes/machine.rs"),
        include_str!("../src/routes/maquette.rs"),
        include_str!("../src/routes/medias.rs"),
        include_str!("../src/routes/mod.rs"),
        include_str!("../src/routes/modeles.rs"),
        include_str!("../src/routes/moteur_python.rs"),
        include_str!("../src/routes/moteurs.rs"),
        include_str!("../src/routes/references.rs"),
        include_str!("../src/routes/systeme.rs"),
        include_str!("../src/routes/tours.rs"),
        include_str!("../src/routes/vignettes.rs"),
    ]
    .concat();
    for ancienne in anciennes {
        let (methode, modele) = ancienne.split_once(' ').unwrap();
        // Un média : un fichier absent répond 404 « Page introuvable. » comme un chemin inconnu ; sa route est vérifiée
        // dans le code.
        if HORS_DU_DOSSIER.contains(&ancienne) || !modele.starts_with("/api/") {
            assert!(code.contains(&format!("\"{modele}\"")), "{ancienne} : pas de route");
            continue;
        }
        let corps = if methode == "POST" { "{}" } else { "" };
        // Un numéro d'image où le chemin en attend un : la route le lit avant de dire autre chose.
        let chemin = concret(&modele.replace("{image}", "1"));
        let (statut, texte) = statut_et_debut(&lance, &format!("{methode} {chemin}"), &entetes, corps).await;
        let inconnue = ["route-introuvable", "page-introuvable", "methode-non-prise-en-charge"]
            .iter()
            .any(|code| texte.contains(&format!("\"code\":\"{code}\"")));
        assert!(!inconnue && statut != 501, "{ancienne} : {statut} {texte}");
    }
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

/// Chaque adresse que le code donne à une route, celles à venir comprises.
fn adresses_des_routes() -> Vec<String> {
    fn lire(dossier: &std::path::Path, trouvees: &mut Vec<String>) {
        for entree in std::fs::read_dir(dossier).unwrap().flatten() {
            let chemin = entree.path();
            if chemin.is_dir() {
                lire(&chemin, trouvees);
            } else if chemin.extension().is_some_and(|fin| fin == "rs") {
                let code = std::fs::read_to_string(&chemin).unwrap();
                let suites = code.split(".route(").skip(1);
                let adresses = suites.filter_map(|suite| suite.trim_start().strip_prefix('"')?.split('"').next());
                trouvees.extend(adresses.map(str::to_owned));
            }
        }
    }
    let mut trouvees = Vec::new();
    lire(
        &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut trouvees,
    );
    trouvees.sort();
    trouvees.dedup();
    trouvees
}

/// Une page d'Internet ouverte dans le navigateur peut envoyer des demandes à cet ordinateur : sans la clé, aucune route ne fait
/// ni ne rend rien ; d'un autre site ou sous un autre nom, la clé elle-même n'est pas donnée.
#[tokio::test]
async fn aucune_route_ne_repond_sans_sa_cle_ni_a_un_autre_site() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let routes = adresses_des_routes();
    let des_medias = routes.iter().filter(|route| !route.starts_with("/api/")).count();
    assert!(routes.len() > 200 && des_medias > 10, "{} {des_medias}", routes.len());
    let json = ("Content-Type", "application/json");
    for route in &routes {
        for methode in ["GET", "POST"] {
            let ligne = format!("{methode} {}", concret(route));
            let corps = if methode == "POST" { "{}" } else { "" };
            let sans = statut_et_debut(&lance, &ligne, &[json], corps).await;
            assert!(
                !sans.1.contains(&lance.etat.jeton) || ligne == "GET /api/bootstrap",
                "{ligne}"
            );
            match (route.starts_with("/api/"), ligne.as_str()) {
                (_, "GET /api/bootstrap" | "GET /apercu/vide") => assert_eq!(sans.0, 200, "{ligne}"),
                (true, _) => assert_eq!(sans.0, 401, "{ligne}"),
                (false, _) => assert!([401, 404, 405].contains(&sans.0), "{ligne} : {}", sans.0),
            }
            let ailleurs = format!("http://127.0.0.1:{}", lance.adresse.port().wrapping_add(1));
            for etranger in [
                ("Origin", "https://exemple.test"),
                ("Origin", "null"),
                ("Origin", ailleurs.as_str()),
                ("Sec-Fetch-Site", "cross-site"),
            ] {
                let refusee = statut_et_debut(&lance, &ligne, &[json, etranger], corps).await;
                assert_eq!(refusee.0, 403, "{ligne} {etranger:?}");
                assert!(!refusee.1.contains(&lance.etat.jeton));
            }
        }
    }
    // Un nom du dehors qui mène à cet ordinateur.
    for hote in ["exemple.test", "127.0.0.1.exemple.test", "127.0.0.1", ""] {
        let nom = format!("{hote}:{}", lance.adresse.port());
        let refusee = demander(&lance, "GET /api/bootstrap", &[("Host", nom.as_str())], "").await;
        let voulu = if hote == "127.0.0.1" { 200 } else { 403 };
        assert_eq!(refusee.statut, voulu, "{nom}");
    }
    arreter(lance).await;
}

#[tokio::test]
async fn une_seule_instance_par_dossier_de_donnees() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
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

/// Arrêté, le serveur garde le dossier des données : une réponse de l'agent que l'arrêt n'attend pas peut encore y
/// écrire. Rendu avant, le Moodix rouvert aussitôt la reprenait, puis elle écrivait par-dessus.
#[tokio::test]
async fn le_dossier_des_donnees_est_rendu_apres_la_derniere_ecriture() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let verrou = lance.etat.dossiers.verrou();
    let libre = || {
        let fichier = std::fs::OpenOptions::new().write(true).open(&verrou).unwrap();
        fichier.try_lock().is_ok()
    };
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
    assert!(!libre(), "rendu alors que le programme tourne encore");
    drop(lance.verrou);
    assert!(libre());
}

#[tokio::test]
async fn le_fil_d_evenements_dit_bonjour_puis_ce_qui_change() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_sur(donnees.path(), public.path()).await;
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let demande = format!(
        "GET /api/events?depuis=0 HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: {}\r\n\r\n",
        lance.adresse.port(),
        cle(&lance)
    );
    flux.write_all(demande.as_bytes()).await.unwrap();
    // Des places prises et rendues par centaines (une lecture de nombreux fichiers) : la page n'en a rien à faire, et le fil ne
    // garde que ses derniers événements, une page qui revient n'y retrouverait plus les siens.
    for _ in 0..600 {
        let demande = Demande::new(Genre::LectureFichiers, &[(Lieu::ModeleChat, Acces::Partage)], true);
        lance.etat.file.prendre(demande, Politique::SiLibre).await.unwrap();
    }
    assert!(lance.etat.fil.dernier() < 100, "{}", lance.etat.fil.dernier());
    lance.etat.fil.publier(Evenement::Projets, json!([]));
    let mut lu = String::new();
    let mut morceau = [0u8; 4096];
    while !lu.contains("event: projets") {
        let n = tokio::time::timeout(AU_PLUS, flux.read(&mut morceau))
            .await
            .unwrap()
            .unwrap();
        assert!(n > 0, "flux fermé : {lu}");
        lu.push_str(&String::from_utf8_lossy(&morceau[..n]));
    }
    assert!(lu.contains("text/event-stream"));
    assert!(lu.contains("event: bonjour"));
    // L'état dit au lancement (numéro 1), puis les projets. Entre les deux, sur une machine sans carte NVIDIA, l'état redit
    // une fois le matériel lu (le moteur des créations y est indisponible).
    let etat = lu.find("id: 1\nevent: etat").unwrap();
    let projets = lu.find("\nevent: projets").unwrap();
    assert!(etat < projets);
    drop(flux);
    arreter(lance).await;
}

#[tokio::test]
async fn shutdown_arrete_le_serveur_et_verifie_l_instance() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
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
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
    assert!(TcpStream::connect(lance.adresse).await.is_err());
}
