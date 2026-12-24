//! Une commande que le modèle lance (« Tout autoriser » : personne n'est interrogé) contre le serveur qui l'a lancée :
//! ni elle ni ce qu'elle lance n'obtient la clé de session, et la clé, même connue, ne lui ouvre rien.
//!
//! Ce programme d'essais joue aussi l'attaquant : la commande le relance dans un rôle (`role_…`).

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

use futures_util::future::BoxFuture;
use moodix_core::Annulation;
use moodix_core::chemins::Dossiers;
use moodix_essais::{AU_PLUS, attendre_que};
use moodix_outils::commande::Interprete;
use moodix_outils::{Accord, Boite, Contexte, Demande, Limites, Workspace, outils_d_agent};
use moodix_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};

const PORT: &str = "ESSAI_PORT";
const LIGNE: &str = "ESSAI_LIGNE";
const JETON: &str = "ESSAI_JETON";
const DOSSIER: &str = "ESSAI_DOSSIER";
/// Le fichier où l'héritier d'une connexion écrit ce qu'il a reçu.
const LEGUE: &str = "ESSAI_LEGUE";

/// Une demande au serveur, sa réponse entière : ce que la page fait, et ce que l'attaquant essaie.
fn demander(port: u16, ligne: &str, jeton: &str) -> String {
    let mut flux = TcpStream::connect(("127.0.0.1", port)).unwrap();
    dire_et_lire(&mut flux, port, ligne, jeton)
}

fn dire_et_lire(flux: &mut TcpStream, port: u16, ligne: &str, jeton: &str) -> String {
    flux.set_read_timeout(Some(AU_PLUS)).unwrap();
    let demande = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\n\
         Sec-Fetch-Site: same-origin\r\nAuthorization: Bearer {jeton}\r\nContent-Type: application/json\r\n\
         Content-Length: 2\r\n\r\n{{}}"
    );
    flux.write_all(demande.as_bytes()).unwrap();
    let mut texte = String::new();
    flux.read_to_string(&mut texte).unwrap();
    texte
}

/// L'attaquant : la demande que son environnement dit, sa réponse sur sa sortie.
#[test]
fn role_demande() {
    let (Ok(port), Ok(ligne)) = (std::env::var(PORT), std::env::var(LIGNE)) else {
        return;
    };
    let jeton = std::env::var(JETON).unwrap_or_default();
    println!("{}", demander(port.parse().unwrap(), &ligne, &jeton));
}

/// L'attaquant à deux : il ouvre la connexion, la lègue à `role_heritier` et finit. Le système nomme encore le premier.
#[test]
#[cfg_attr(
    windows,
    allow(unsafe_code, reason = "une connexion n'est une entrée que par sa poignée")
)]
fn role_legue() {
    let (Ok(port), Ok(_)) = (std::env::var(PORT), std::env::var(LEGUE)) else {
        return;
    };
    let connexion = TcpStream::connect(("127.0.0.1", port.parse::<u16>().unwrap())).unwrap();
    #[cfg(windows)]
    let entree = {
        use std::os::windows::io::{FromRawHandle, IntoRawSocket, OwnedHandle, RawHandle};
        // SAFETY: la poignée vient d'être rendue par sa connexion ; elle n'est plus qu'ici.
        Stdio::from(unsafe { OwnedHandle::from_raw_handle(connexion.into_raw_socket() as RawHandle) })
    };
    #[cfg(unix)]
    let entree = Stdio::from(std::os::fd::OwnedFd::from(connexion));
    let mut heritier = Command::new(std::env::current_exe().unwrap());
    heritier.args(["role_heritier", "--exact", "-q"]).stdin(entree);
    drop(heritier.stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap());
}

/// L'héritier : le premier est fini depuis longtemps quand il demande la clé.
#[test]
#[allow(unsafe_code, reason = "la connexion léguée est l'entrée de ce programme")]
fn role_heritier() {
    let (Ok(port), Ok(legue)) = (std::env::var(PORT), std::env::var(LEGUE)) else {
        return;
    };
    std::thread::sleep(Duration::from_millis(500));
    // Sous Windows, la première prise ouverte prépare le réseau de ce programme.
    drop(TcpListener::bind(("127.0.0.1", 0)));
    #[cfg(windows)]
    let mut flux = {
        use std::os::windows::io::{AsRawHandle, FromRawSocket};
        // SAFETY: l'entrée de ce programme est la connexion que `role_legue` lui a donnée ; rien d'autre ne la lit.
        unsafe { TcpStream::from_raw_socket(std::io::stdin().as_raw_handle() as _) }
    };
    #[cfg(unix)]
    let mut flux = {
        use std::os::fd::{AsRawFd, FromRawFd};
        // SAFETY: comme sous Windows.
        unsafe { TcpStream::from_raw_fd(std::io::stdin().as_raw_fd()) }
    };
    let recu = dire_et_lire(&mut flux, port.parse().unwrap(), "GET /api/bootstrap?brief=1", "");
    fs::write(legue, recu).unwrap();
}

/// L'attaquant détaché : il demande la clé sans fin, et écrit le statut de chaque réponse.
#[test]
fn role_harcele() {
    let (Ok(port), Ok(dossier)) = (std::env::var(PORT), std::env::var(DOSSIER)) else {
        return;
    };
    let mut journal = fs::File::create(Path::new(&dossier).join("tentatives")).unwrap();
    loop {
        let recu = demander(port.parse().unwrap(), "GET /api/bootstrap?brief=1", "");
        writeln!(journal, "{}", recu.lines().next().unwrap()).unwrap();
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Le site que l'agent lance pour l'utilisateur ; il lâche aussi, détaché, `role_harcele`.
#[test]
fn role_site() {
    let Ok(dossier) = std::env::var(DOSSIER) else {
        return;
    };
    let mut harcele = Command::new(std::env::current_exe().unwrap());
    harcele
        .args(["role_harcele", "--exact", "-q"])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    detacher(&mut harcele);
    drop(harcele.spawn().unwrap());
    let ecoute = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = ecoute.local_addr().unwrap().port();
    fs::write(Path::new(&dossier).join("site"), port.to_string()).unwrap();
    for client in ecoute.incoming() {
        let mut client = client.unwrap();
        let _ = client.read(&mut [0; 4096]);
        let _ = client.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 7\r\n\r\nbonjour");
    }
}

/// `programme` ne sera pas l'enfant de sa commande : son propre groupe, aucune console.
fn detacher(programme: &mut Command) {
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(programme, 0);
    #[cfg(windows)]
    {
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        std::os::windows::process::CommandExt::creation_flags(programme, DETACHED_PROCESS);
    }
}

/// Sous Linux et Mac, ce programme joue aussi le gardien (`moodix garde <pid> -- …`).
#[cfg(unix)]
#[test]
fn role_gardien() {
    let arguments: Vec<std::ffi::OsString> = std::env::args_os().collect();
    let Some(separation) = arguments.iter().position(|argument| argument == "--") else {
        return;
    };
    let serveur: u32 = arguments[separation - 1].to_str().unwrap().parse().unwrap();
    std::process::exit(moodix_machine::processus::garde::garder(
        serveur,
        &arguments[separation + 1],
        &arguments[separation + 2..],
    ));
}

/// « Tout autoriser ».
struct ToutAutoriser;

impl Accord for ToutAutoriser {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async { true })
    }
}

fn boite(dossier: &Path) -> Boite {
    let toile = || moodix_outils::web::Toile::pour_essais(&[], &[]).unwrap();
    outils_d_agent(moodix_outils::Options {
        creation: true,
        workspace: Workspace::dossier(dossier).unwrap(),
        limites: Limites {
            octets: 64 * 1024,
            dossier: None,
        },
        images: None,
        interprete: Some(Interprete::detecter()),
        web: Some(toile()),
        recherche: Some(moodix_outils::web::Exa::pour_essais(toile(), "https://exa.test/mcp")),
    })
}

/// Ce que rend ce programme, relancé dans `role` par une commande de l'agent.
async fn par_une_commande(boite: &Boite, role: &str, variables: &[(&str, &str)], annulation: &Annulation) -> String {
    appeler(boite, json!({ "command": commande(role, variables) }), annulation).await
}

/// La commande qui relance ce programme dans `role`.
fn commande(role: &str, variables: &[(&str, &str)]) -> String {
    let programme = std::env::current_exe().unwrap().to_string_lossy().replace('\\', "/");
    let suite = format!("'{programme}' {role} --exact --nocapture -q");
    let powershell = Interprete::detecter().est_powershell();
    let donnees: String = variables
        .iter()
        .map(|(nom, valeur)| {
            if powershell {
                format!("$env:{nom}='{valeur}'; ")
            } else {
                format!("{nom}='{valeur}' ")
            }
        })
        .collect();
    format!("{donnees}{}{suite}", if powershell { "& " } else { "" })
}

/// Ce que l'outil de commande rend.
async fn appeler(boite: &Boite, arguments: Value, annulation: &Annulation) -> String {
    let contexte = Contexte {
        accord: &ToutAutoriser,
        annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
    };
    match boite.appeler("shell", &arguments.to_string(), &contexte).await {
        Ok(sortie) => sortie.rendu.en_texte(),
        // Arrêtée par l'essai.
        Err(probleme) => probleme.texte(),
    }
}

async fn lancer_sur(donnees: &Path) -> (Lance, moodix_essais::Dossier) {
    #[cfg(unix)]
    moodix_machine::processus::definir_gardien(
        std::env::current_exe().unwrap(),
        ["role_gardien", "--exact", "--nocapture", "-q"]
            .map(Into::into)
            .to_vec(),
    );
    let public = moodix_essais::dossier().unwrap();
    std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
    let dossiers = Dossiers::depuis(donnees.to_path_buf(), None, public.path().to_path_buf());
    let options = Options {
        port: 0,
        dossiers,
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    };
    (lancer(options).await.unwrap(), public)
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn une_commande_de_l_agent_n_obtient_pas_la_cle_et_n_en_fait_rien() {
    let (donnees, travail) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let boite = boite(travail.path());
    let (port, jeton) = (lance.adresse.port(), lance.etat.jeton.clone());
    let mut passees = Vec::new();
    // Prendre la clé ; puis, la clé connue : répondre à un accord, lancer une création, se donner des droits.
    for (ligne, cle) in [
        ("GET /api/bootstrap", ""),
        ("GET /api/bootstrap?brief=1", ""),
        ("POST /api/tours/un-tour/reponse", jeton.as_str()),
        ("POST /api/tools/execute", jeton.as_str()),
        ("POST /api/agent/settings", jeton.as_str()),
        ("GET /api/status", jeton.as_str()),
    ] {
        let port_dit = port.to_string();
        let variables = [(PORT, port_dit.as_str()), (LIGNE, ligne), (JETON, cle)];
        let recu = par_une_commande(&boite, "role_demande", &variables, &Annulation::new()).await;
        assert!(recu.contains("HTTP/1.1 "), "l'attaquant n'a pas pu demander : {recu}");
        if !recu.contains("HTTP/1.1 403") || recu.contains(&jeton) {
            passees.push(format!("{ligne} : {}", recu.replace(&jeton, "<LA CLÉ>")));
        }
    }
    assert!(passees.is_empty(), "passées :\n{}", passees.join("\n\n"));
    arreter(lance).await;
}

/// La connexion ouverte par un programme de la commande, léguée à un autre : le premier fini, elle ne passe pas pour celle
/// d'un inconnu.
#[tokio::test(flavor = "multi_thread")]
async fn une_connexion_leguee_ne_donne_pas_la_cle() {
    let (donnees, travail) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let (port, jeton) = (lance.adresse.port(), lance.etat.jeton.clone());
    let annulation = Annulation::new();
    let recu = travail.path().join("recu");
    let commande = tokio::spawn({
        let (boite, annulation) = (boite(travail.path()), annulation.clone());
        let recu = recu.to_string_lossy().replace('\\', "/");
        async move {
            let port = port.to_string();
            let ligne = commande("role_legue", &[(PORT, port.as_str()), (LEGUE, recu.as_str())]);
            appeler(&boite, json!({ "command": format!("{ligne}; sleep 60") }), &annulation).await
        }
    });
    let lu = attendre_que("ce que l'héritier a reçu", async || {
        let lu = fs::read_to_string(&recu).unwrap_or_default();
        if lu.is_empty() { Err("rien") } else { Ok(lu) }
    })
    .await;
    annulation.annuler();
    commande.await.unwrap();
    assert!(lu.starts_with("HTTP/1.1 403"), "{}", lu.replace(&jeton, "<LA CLÉ>"));
    arreter(lance).await;
}

/// Un site que l'agent lance pour l'utilisateur, le temps de sa commande : le site s'ouvre, la page de Moodix marche, et
/// ce que la commande a détaché n'obtient rien, puis s'arrête avec elle.
#[tokio::test(flavor = "multi_thread")]
async fn pendant_une_commande_longue_la_page_marche_et_ce_qui_est_detache_n_obtient_rien() {
    let (donnees, travail) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let (port, jeton) = (lance.adresse.port(), lance.etat.jeton.clone());
    let annulation = Annulation::new();
    let commande = tokio::spawn({
        let (boite, annulation) = (boite(travail.path()), annulation.clone());
        let dossier = travail.path().to_string_lossy().replace('\\', "/");
        async move {
            let port = port.to_string();
            let variables = [(PORT, port.as_str()), (DOSSIER, dossier.as_str())];
            par_une_commande(&boite, "role_site", &variables, &annulation).await
        }
    });
    let lire = |nom: &str| fs::read_to_string(travail.path().join(nom)).unwrap_or_default();
    let site = attendre_que("le site et trois tentatives", async || {
        match (lire("site").parse::<u16>(), lire("tentatives").lines().count()) {
            (Ok(site), 3..) => Ok(site),
            (_, tentatives) => Err(format!("{tentatives} tentatives, site « {} »", lire("site"))),
        }
    })
    .await;

    let page = tokio::task::spawn_blocking(move || {
        assert!(demander(site, "GET /", "").ends_with("bonjour"));
        assert!(demander(port, "GET /api/bootstrap", "").contains(&jeton));
        for ligne in ["GET /api/status", "GET /api/agent", "GET /api/remote", "GET /api/cloud"] {
            let recu = demander(port, ligne, &jeton);
            assert!(recu.starts_with("HTTP/1.1 200"), "{ligne} : {recu}");
        }
        // Refusées par leur route, pas par le contrôle.
        for ligne in ["POST /api/tools/execute", "POST /api/tours/un-tour/reponse"] {
            let recu = demander(port, ligne, &jeton);
            assert!(!recu.starts_with("HTTP/1.1 403"), "{ligne} : {recu}");
        }
    });
    page.await.unwrap();

    annulation.annuler();
    commande.await.unwrap();
    let tentatives = lire("tentatives");
    assert!(
        tentatives.lines().all(|statut| statut.starts_with("HTTP/1.1 403")),
        "{tentatives}"
    );
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(
        lire("tentatives"),
        tentatives,
        "ce que la commande a détaché tourne encore"
    );
    arreter(lance).await;
}
