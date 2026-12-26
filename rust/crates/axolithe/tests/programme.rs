//! Le programme pour de vrai (tests/launcher.mjs, tests/relaunch.mjs) : le lanceur lance `axolithe serve --controle`,
//! le retrouve sans en lancer un second, le conduit ; « Redémarrer » le remplace par `axolithe relancer` sur le même
//! port ; tué, il laisse `axolithe.instance` et le flux se perd sans un mot. Son port pris par un autre, il en a un autre.

#![cfg(test)]

use std::io::Write;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::mpsc;

use axolithe_app::lanceur::controle::{Conduite, Fin};
use axolithe_app::lanceur::{self, Cible, Identite, Trouve};
use axolithe_core::Probleme;
use axolithe_core::chemins::Dossiers;
use axolithe_essais::{AU_PLUS, attendre_ici, port_libre, ports_libres};

fn identite(cible: &Cible) -> impl Fn() -> Result<Identite, Probleme> + use<> {
    let dossiers = Dossiers::depuis(cible.donnees.clone(), None, cible.page.clone().unwrap());
    move || {
        let (installation, revision) = axolithe_server::identite(&dossiers)?;
        Ok(Identite {
            installation,
            revision,
            version: axolithe_core::VERSION.into(),
        })
    }
}

fn tuer(pid: u32) {
    let fait = if cfg!(windows) {
        std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/F"])
            .output()
    } else {
        std::process::Command::new("kill")
            .args(["-9", &pid.to_string()])
            .output()
    };
    assert!(fait.unwrap().status.success());
}

/// Conduit le serveur dans un fil, une fois le flux accepté ; sa fin arrive par le canal.
fn conduire(port: u16, jeton: String) -> mpsc::Receiver<Fin> {
    let (dire, dit) = mpsc::channel();
    let (ouvrir, ouvert) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = dire.send(Conduite::default().conduire(port, &jeton, &mut || ouvrir.send(()).unwrap()));
    });
    ouvert.recv_timeout(AU_PLUS).unwrap();
    dit
}

fn jamais() -> bool {
    false
}

/// Le vrai programme sur `port`, avec une page d'essai.
fn cible(port: u16, donnees: &Path, page: &Path) -> Cible {
    std::fs::write(page.join("index.html"), "<!doctype html><title>Axolithe</title>").unwrap();
    std::fs::write(page.join("app.js"), "console.log(1);").unwrap();
    Cible {
        programme: PathBuf::from(env!("CARGO_BIN_EXE_axolithe")),
        port,
        ports: Vec::new(),
        donnees: donnees.to_path_buf(),
        modeles: None,
        page: Some(page.to_path_buf()),
    }
}

/// Le port choisi, pris avant que le serveur y écoute, par un autre programme ou par l'Axolithe d'un autre dossier : le
/// serveur s'ouvre sur le suivant, et c'est lui qui est rendu, jamais l'autre. Un port donné ne change pas.
#[test]
fn un_port_pris_au_dernier_moment_est_remplace_sauf_s_il_est_donne() {
    let autre_axolithe = r#"{"application":"atelier-local","token":"autre","installationId":"x","pid":1,"status":{}}"#;
    for corps in ["bonjour", autre_axolithe] {
        let (donnees, page) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let dernier = ports_libres(4);
        let (premier, second) = (dernier - 2, dernier);
        let ecoute = TcpListener::bind(("127.0.0.1", premier)).unwrap();
        std::thread::spawn(move || {
            for flux in ecoute.incoming() {
                let Ok(mut flux) = flux else { continue };
                // (La demande lue d'abord : fermée avant, la connexion perdrait la réponse.)
                let _ = std::io::Read::read(&mut flux, &mut [0u8; 1024]);
                let _ = write!(
                    flux,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{corps}",
                    corps.len()
                );
            }
        });
        let donne = cible(premier, donnees.path(), page.path());
        let echec = lanceur::lancer_et_attendre(&donne, None, true, AU_PLUS, &jamais).unwrap_err();
        let dit = format!("Le port {premier} est déjà utilisé.");
        assert!(echec.texte().starts_with(&dit), "{}", echec.texte());
        let au_choix = Cible {
            ports: vec![premier, second],
            ..donne
        };
        let (bref, mut enfant) = lanceur::lancer_et_attendre(&au_choix, None, true, AU_PLUS, &jamais).unwrap();
        assert_eq!((bref.port, bref.pid), (second, Some(enfant.id())));
        // Rouverte, la fenêtre le retrouve là où il est.
        assert_eq!(lanceur::port::decider(None, None, donnees.path()), (second, Vec::new()));
        assert!(lanceur::arreter(second, &bref.jeton));
        enfant.wait().unwrap();
    }
}

#[test]
fn lance_retrouve_relance_et_plante() {
    let (donnees, page) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let cible = cible(port_libre(), donnees.path(), page.path());
    let identite = identite(&cible);
    let Trouve::Lance(premier, mut enfant) = lanceur::trouver_ou_lancer(&cible, &identite, true, &jamais).unwrap()
    else {
        panic!("rien ne tournait : il est lancé");
    };
    let instance = lanceur::instance(donnees.path()).unwrap();
    assert_eq!(
        (instance.port, instance.pid, instance.controle),
        (cible.port, enfant.id(), true)
    );
    let fin = conduire(cible.port, premier.jeton.clone());
    // Relancé, le lanceur le retrouve : jamais un second serveur.
    let Trouve::Ouvert(retrouve) = lanceur::trouver_ou_lancer(&cible, &identite, true, &jamais).unwrap() else {
        panic!("le même serveur est repris");
    };
    assert_eq!(retrouve.jeton, premier.jeton);
    assert!(retrouve.controle);
    // « Redémarrer » : `axolithe relancer` l'arrête et lance le suivant, sur le même port ; le flux dit « restarting ».
    let reponse = lanceur::http::post(
        cible.port,
        "/api/relaunch",
        &premier.jeton,
        r#"{"always":true}"#,
        AU_PLUS,
    )
    .unwrap();
    assert_eq!(reponse.statut, 202, "{}", reponse.corps);
    assert_eq!(fin.recv_timeout(AU_PLUS).unwrap(), Fin::Relance);
    let suivant = lanceur::attendre(&cible, Some(&premier.jeton), lanceur::RELANCE, None, &jamais).unwrap();
    assert_ne!(suivant.jeton, premier.jeton);
    assert!(matches!(enfant.try_wait(), Ok(Some(_))), "l'ancien processus est fini");
    let instance = lanceur::instance(donnees.path()).unwrap();
    assert!(instance.controle, "conduit comme l'était le premier");
    assert_eq!(Some(instance.pid), suivant.pid);
    // Planté : le flux se perd sans un mot, et axolithe.instance reste pour le dire.
    let fin = conduire(cible.port, suivant.jeton.clone());
    tuer(instance.pid);
    assert_eq!(fin.recv_timeout(AU_PLUS).unwrap(), Fin::Perdu);
    // (Le système peut mettre un instant à relever le processus tué.)
    attendre_ici("le serveur tué n'est plus vivant", || {
        lanceur::instance(donnees.path()).map_or(Ok(()), |instance| Err(format!("{instance:?}")))
    });
    assert!(lanceur::instance_laissee(donnees.path()));
    assert!(!lanceur::fin_du_journal(donnees.path(), 20).is_empty());
    // Ce que le serveur dit en lançant reste lisible : sans les couleurs du terminal.
    let sortie = std::fs::read_to_string(cible.sortie()).unwrap();
    assert!(sortie.contains("Axolithe — http://127.0.0.1:"), "{sortie}");
    assert!(!sortie.contains('\u{1b}'), "{sortie}");
}

/// Le lecteur de PDF que le serveur relance : une réponse sur sa sortie, même pour un fichier abîmé.
#[test]
fn lire_un_pdf_repond_sur_sa_sortie() {
    let temp = axolithe_essais::dossier().unwrap();
    let fichier = temp.path().join("abîmé.pdf");
    std::fs::write(&fichier, "%PDF-1.7").unwrap();
    let rendu = std::process::Command::new(env!("CARGO_BIN_EXE_axolithe"))
        .arg(axolithe_server::LIRE_PDF)
        .arg(&fichier)
        .output()
        .unwrap();
    let dit = String::from_utf8(rendu.stdout).unwrap();
    assert!(
        rendu.status.success() && dit.contains("AXOLITHE-PDF {\"Err\":"),
        "{dit}"
    );
}
