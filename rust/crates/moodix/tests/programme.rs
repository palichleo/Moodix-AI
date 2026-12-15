//! Le programme pour de vrai (tests/launcher.mjs, tests/relaunch.mjs) : le lanceur lance `moodix serve --controle`,
//! le retrouve sans en lancer un second, le conduit ; « Redémarrer » le remplace par `moodix relancer` sur le même
//! port ; tué, il laisse `moodix.instance` et le flux se perd sans un mot.

#![cfg(test)]

use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;

use moodix_app::lanceur::controle::{Conduite, Fin};
use moodix_app::lanceur::{self, Cible, Identite, Trouve};
use moodix_core::Probleme;
use moodix_core::chemins::Dossiers;

fn port_libre() -> u16 {
    let ecoute = TcpListener::bind("127.0.0.1:0").unwrap();
    ecoute.local_addr().unwrap().port()
}

fn identite(cible: &Cible) -> impl Fn() -> Result<Identite, Probleme> + use<> {
    let dossiers = Dossiers::depuis(cible.donnees.clone(), None, cible.page.clone().unwrap());
    move || {
        let (installation, revision) = moodix_server::identite(&dossiers)?;
        Ok(Identite {
            installation,
            revision,
            version: moodix_core::VERSION.into(),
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

/// Conduit le serveur dans un fil ; sa fin arrive par le canal.
fn conduire(port: u16, jeton: String) -> mpsc::Receiver<Fin> {
    let (dire, dit) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = dire.send(Conduite::default().conduire(port, &jeton, &mut || {}));
    });
    dit
}

fn jamais() -> bool {
    false
}

#[test]
fn lance_retrouve_relance_et_plante() {
    let (donnees, page) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    std::fs::write(page.path().join("index.html"), "<!doctype html><title>Moodix</title>").unwrap();
    std::fs::write(page.path().join("app.js"), "console.log(1);").unwrap();
    let cible = Cible {
        programme: PathBuf::from(env!("CARGO_BIN_EXE_moodix")),
        port: port_libre(),
        donnees: donnees.path().to_path_buf(),
        modeles: None,
        page: Some(page.path().to_path_buf()),
    };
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
    std::thread::sleep(Duration::from_millis(300));
    // Relancé, le lanceur le retrouve : jamais un second serveur.
    let Trouve::Ouvert(retrouve) = lanceur::trouver_ou_lancer(&cible, &identite, true, &jamais).unwrap() else {
        panic!("le même serveur est repris");
    };
    assert_eq!(retrouve.jeton, premier.jeton);
    assert!(retrouve.controle);
    // « Redémarrer » : `moodix relancer` l'arrête et lance le suivant, sur le même port ; le flux dit « restarting ».
    let reponse = lanceur::http::post(
        cible.port,
        "/api/relaunch",
        &premier.jeton,
        r#"{"always":true}"#,
        Duration::from_secs(10),
    )
    .unwrap();
    assert_eq!(reponse.statut, 202, "{}", reponse.corps);
    assert_eq!(fin.recv_timeout(Duration::from_secs(60)).unwrap(), Fin::Relance);
    let suivant = lanceur::attendre(&cible, Some(&premier.jeton), lanceur::RELANCE, None, &jamais).unwrap();
    assert_ne!(suivant.jeton, premier.jeton);
    assert!(matches!(enfant.try_wait(), Ok(Some(_))), "l'ancien processus est fini");
    let instance = lanceur::instance(donnees.path()).unwrap();
    assert!(instance.controle, "conduit comme l'était le premier");
    assert_eq!(Some(instance.pid), suivant.pid);
    // Planté : le flux se perd sans un mot, et moodix.instance reste pour le dire.
    let fin = conduire(cible.port, suivant.jeton.clone());
    std::thread::sleep(Duration::from_millis(300));
    tuer(instance.pid);
    assert_eq!(fin.recv_timeout(Duration::from_secs(30)).unwrap(), Fin::Perdu);
    assert!(lanceur::instance_laissee(donnees.path()));
    // (Le système peut mettre un instant à relever le processus tué.)
    let fin = std::time::Instant::now() + Duration::from_secs(10);
    while lanceur::instance(donnees.path()).is_some() && std::time::Instant::now() < fin {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(lanceur::instance(donnees.path()), None);
    assert!(!lanceur::fin_du_journal(donnees.path(), 20).is_empty());
    // Ce que le serveur dit en lançant reste lisible : sans les couleurs du terminal.
    let sortie = std::fs::read_to_string(cible.sortie()).unwrap();
    assert!(sortie.contains("Moodix — http://127.0.0.1:"), "{sortie}");
    assert!(!sortie.contains('\u{1b}'), "{sortie}");
}
