//! Le lanceur face à de faux serveurs (tests/launcher.mjs) : un autre service, une instance muette, lente, ancienne,
//! d'un autre dossier, occupée, qui se ferme lentement ; le flux du contrôle coupé puis repris.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axolithe_essais::{AU_PLUS, attendre_ici, port_libre, ports_libres};
use serde_json::json;

use super::controle::{Conduite, Fin};
use super::*;

/// Un faux serveur : `repondre(chemin, flux)` écrit la réponse (ou rien). Les chemins demandés sont notés.
struct Faux {
    port: u16,
    demandes: Arc<Mutex<Vec<String>>>,
    arret: Arc<AtomicBool>,
}

impl Faux {
    fn new(repondre: impl Fn(&str, &mut TcpStream) + Send + Sync + 'static) -> Faux {
        let ecoute = TcpListener::bind("127.0.0.1:0").unwrap();
        Faux::sur(ecoute, repondre)
    }

    fn sur(ecoute: TcpListener, repondre: impl Fn(&str, &mut TcpStream) + Send + Sync + 'static) -> Faux {
        let port = ecoute.local_addr().unwrap().port();
        let demandes = Arc::new(Mutex::new(Vec::new()));
        let arret = Arc::new(AtomicBool::new(false));
        let repondre = Arc::new(repondre);
        {
            let (demandes, arret) = (demandes.clone(), arret.clone());
            std::thread::spawn(move || {
                for flux in ecoute.incoming() {
                    if arret.load(Ordering::SeqCst) {
                        return;
                    }
                    let Ok(mut flux) = flux else { continue };
                    let (demandes, repondre) = (demandes.clone(), repondre.clone());
                    std::thread::spawn(move || {
                        let mut tete = Vec::new();
                        let mut octet = [0u8; 1];
                        while !tete.ends_with(b"\r\n\r\n") && flux.read(&mut octet).is_ok_and(|n| n == 1) {
                            tete.push(octet[0]);
                        }
                        let tete = String::from_utf8_lossy(&tete).into_owned();
                        let longueur = tete
                            .lines()
                            .find_map(|ligne| {
                                ligne
                                    .to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(str::to_string)
                            })
                            .and_then(|valeur| valeur.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        let mut corps = vec![0u8; longueur];
                        let _ = flux.read_exact(&mut corps);
                        let chemin = tete.split_whitespace().nth(1).unwrap_or_default().to_string();
                        demandes.lock().unwrap().push(chemin.clone());
                        repondre(&chemin, &mut flux);
                    });
                }
            });
        }
        Faux { port, demandes, arret }
    }

    fn demandes(&self) -> Vec<String> {
        self.demandes.lock().unwrap().clone()
    }
}

impl Drop for Faux {
    fn drop(&mut self) {
        self.arret.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(("127.0.0.1", self.port));
    }
}

fn json_ecrit(flux: &mut TcpStream, statut: u16, corps: &serde_json::Value) {
    let corps = corps.to_string();
    let _ = write!(
        flux,
        "HTTP/1.1 {statut} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{corps}",
        corps.len()
    );
}

fn identite() -> Identite {
    Identite {
        installation: "dossier".into(),
        revision: "page".into(),
        version: axolithe_core::VERSION.into(),
    }
}

fn bref(controle: bool) -> serde_json::Value {
    json!({
        "application": "atelier-local",
        "token": "jeton",
        "installationId": "dossier",
        "sourceRevision": "page",
        "version": axolithe_core::VERSION,
        "controlled": controle,
        "status": { "state": "stopped", "busy": false, "toolJob": null },
        "updating": false,
    })
}

fn cible(port: u16, donnees: &Path) -> Cible {
    Cible {
        // Jamais lancé dans ces essais, sauf là où c'est dit.
        programme: PathBuf::from("introuvable-axolithe"),
        port,
        ports: Vec::new(),
        donnees: donnees.to_path_buf(),
        modeles: None,
        page: None,
    }
}

fn jamais() -> bool {
    false
}

#[test]
fn un_autre_service_sur_le_port_est_dit_et_rien_n_est_arrete() {
    let faux = Faux::new(|_, flux| json_ecrit(flux, 200, &json!({ "application": "different-service" })));
    let donnees = tempfile::tempdir().unwrap();
    let echec = trouver_ou_lancer(&cible(faux.port, donnees.path()), &|| Ok(identite()), true, &jamais).unwrap_err();
    assert!(echec.texte().contains("autre service"), "{}", echec.texte());
    assert_eq!(faux.demandes(), ["/api/bootstrap?brief=1"]);
}

#[test]
fn un_port_tenu_par_un_programme_muet_est_dit_et_rien_n_est_lance() {
    let faux = Faux::new(|_, _| std::thread::sleep(Duration::from_secs(30)));
    assert_eq!(present(faux.port, Duration::from_millis(300)).unwrap(), Present::Muet);
    attendre_ici("la demande arrivée", || {
        let demandes = faux.demandes().len();
        if demandes == 1 { Ok(()) } else { Err(demandes) }
    });
}

#[test]
fn une_instance_lente_a_dire_qui_elle_est_est_trouvee_sans_en_lancer_une_seconde() {
    let faux = Faux::new(|_, flux| {
        std::thread::sleep(Duration::from_millis(1300));
        json_ecrit(flux, 200, &bref(true));
    });
    let donnees = tempfile::tempdir().unwrap();
    let trouve = trouver_ou_lancer(&cible(faux.port, donnees.path()), &|| Ok(identite()), true, &jamais).unwrap();
    assert!(matches!(trouve, Trouve::Ouvert(ref bref) if bref.controle && bref.jeton == "jeton"));
    assert_eq!(faux.demandes(), ["/api/bootstrap?brief=1"]);
}

#[test]
fn une_ancienne_instance_ou_un_autre_dossier_est_dit_sans_rien_arreter() {
    let donnees = tempfile::tempdir().unwrap();
    let ancienne = Faux::new(|_, flux| {
        json_ecrit(
            flux,
            200,
            &json!({ "application": "atelier-local", "token": "t", "version": "0.0.0", "controlled": true }),
        )
    });
    let echec =
        trouver_ou_lancer(&cible(ancienne.port, donnees.path()), &|| Ok(identite()), true, &jamais).unwrap_err();
    assert!(
        echec
            .texte()
            .starts_with("Une ancienne instance v0.0.0 est encore ouverte"),
        "{}",
        echec.texte()
    );
    assert_eq!(ancienne.demandes().len(), 1, "ni arrêt ni reprise");
    let autre = Faux::new(|_, flux| json_ecrit(flux, 200, &bref(true)));
    let ailleurs = || {
        Ok(Identite {
            installation: "ailleurs-encore".into(),
            ..identite()
        })
    };
    let echec = trouver_ou_lancer(&cible(autre.port, donnees.path()), &ailleurs, true, &jamais).unwrap_err();
    assert_eq!(
        echec.texte(),
        "Le port est utilisé par Axolithe dans un autre dossier. Aucun processus n’a été arrêté."
    );
    assert_eq!(autre.demandes().len(), 1);
}

#[test]
fn une_instance_occupee_n_est_jamais_arretee() {
    let arrets = Arc::new(AtomicUsize::new(0));
    let faux = {
        let arrets = arrets.clone();
        Faux::new(move |chemin, flux| {
            if chemin == "/api/shutdown" {
                arrets.fetch_add(1, Ordering::SeqCst);
                return json_ecrit(flux, 409, &json!({ "error": "Une génération est en cours." }));
            }
            let mut occupe = bref(true);
            occupe["sourceRevision"] = json!("ancienne");
            occupe["status"]["busy"] = json!(true);
            json_ecrit(flux, 200, &occupe);
        })
    };
    let donnees = tempfile::tempdir().unwrap();
    let echec = trouver_ou_lancer(&cible(faux.port, donnees.path()), &|| Ok(identite()), true, &jamais).unwrap_err();
    assert_eq!(
        echec.texte(),
        "Terminez la génération ou l’opération en cours, puis relancez pour charger les derniers fichiers."
    );
    assert_eq!(arrets.load(Ordering::SeqCst), 0);
}

#[test]
fn le_remplacant_part_une_fois_le_processus_de_l_ancienne_fini() {
    // L'ancienne instance : un vrai processus, qui vit encore une seconde après son arrêt demandé.
    let mut processus = if cfg!(windows) {
        std::process::Command::new("ping")
            .args(["-n", "600", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap()
    } else {
        std::process::Command::new("sleep").arg("600").spawn().unwrap()
    };
    let pid = processus.id();
    let ecoute = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = ecoute.local_addr().unwrap().port();
    let fermee = Arc::new(AtomicBool::new(false));
    let faux = {
        let fermee = fermee.clone();
        Faux::sur(ecoute, move |chemin, flux| {
            if fermee.load(Ordering::SeqCst) {
                // Son port fermé : plus personne ne répond (la connexion est coupée sans un mot).
                return;
            }
            if chemin == "/api/shutdown" {
                fermee.store(true, Ordering::SeqCst);
                return json_ecrit(flux, 202, &json!({ "stopping": true }));
            }
            let mut dit = bref(false);
            dit["pid"] = json!(pid);
            json_ecrit(flux, 200, &dit);
        })
    };
    let Present::Axolithe(ancienne) = present(port, REPONSE).unwrap() else {
        panic!("l'ancienne instance répond");
    };
    // Plus rien n'écoute une fois arrêtée : le faux serveur se ferme.
    let attente = std::thread::spawn({
        let fermee = fermee.clone();
        move || {
            while !fermee.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(20));
            }
            drop(faux);
            std::thread::sleep(Duration::from_secs(1));
            processus.kill().unwrap();
            processus.wait().unwrap();
        }
    });
    let debut = Instant::now();
    remplacer(port, *ancienne, Duration::ZERO).unwrap();
    assert!(
        !axolithe_machine::processus::vivant(pid),
        "remplacée avant la fin de son processus"
    );
    assert!(debut.elapsed() >= Duration::from_secs(1));
    attente.join().unwrap();
}

#[test]
fn un_serveur_lent_a_ecouter_est_attendu_le_temps_donne() {
    let port = port_libre();
    let donnees = tempfile::tempdir().unwrap();
    let cible = cible(port, donnees.path());
    // Il n'écoute qu'une fois la première attente finie, puis encore un peu après : jamais d'avance sur elle, même
    // quand la machine est chargée.
    let (finie, premiere_attente) = std::sync::mpsc::channel::<()>();
    let lance = std::thread::spawn(move || {
        let _ = premiere_attente.recv();
        std::thread::sleep(Duration::from_millis(400));
        Faux::sur(TcpListener::bind(("127.0.0.1", port)).unwrap(), |_, flux| {
            json_ecrit(flux, 200, &bref(false))
        })
    });
    let echec = attendre(&cible, None, Duration::from_millis(300), None, &jamais).unwrap_err();
    assert_eq!(echec.texte(), "Le démarrage de l’application n’a pas pu être confirmé.");
    finie.send(()).unwrap();
    let trouve = attendre(&cible, None, AU_PLUS, None, &jamais).unwrap();
    assert_eq!(trouve.jeton, "jeton");
    drop(lance.join().unwrap());
}

#[test]
fn un_serveur_qui_s_arrete_au_lancement_dit_sa_derniere_ligne() {
    let port = port_libre();
    let donnees = tempfile::tempdir().unwrap();
    let cible = cible(port, donnees.path());
    std::fs::create_dir_all(donnees.path().join("journaux")).unwrap();
    std::fs::write(
        cible.sortie(),
        "\nAxolithe est déjà ouvert sur ce dossier de données (D:\\x).\n\n",
    )
    .unwrap();
    let mut fini = if cfg!(windows) {
        std::process::Command::new("cmd.exe")
            .args(["/d", "/c", "exit 1"])
            .spawn()
            .unwrap()
    } else {
        std::process::Command::new("false").spawn().unwrap()
    };
    let _ = fini.wait();
    let echec = attendre(&cible, None, AU_PLUS, Some(&mut fini), &jamais).unwrap_err();
    assert_eq!(
        echec.texte(),
        "Axolithe est déjà ouvert sur ce dossier de données (D:\\x)."
    );
}

/// Un faux flux du contrôle : le premier coupé sans un mot, le second fini par `derniere`.
fn faux_controle(derniere: &'static str) -> (Faux, Arc<AtomicUsize>) {
    let flux_ouverts = Arc::new(AtomicUsize::new(0));
    let faux = {
        let flux_ouverts = flux_ouverts.clone();
        Faux::new(move |chemin, flux| {
            if chemin != "/api/lifecycle" {
                return json_ecrit(flux, 200, &bref(false));
            }
            let tour = flux_ouverts.fetch_add(1, Ordering::SeqCst);
            let _ = flux.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nTransfer-Encoding: chunked\r\n\r\n",
            );
            let morceau = |flux: &mut TcpStream, texte: &str| {
                let _ = write!(flux, "{:x}\r\n{texte}\r\n", texte.len());
            };
            morceau(flux, "{\"state\":\"running\"}\n");
            std::thread::sleep(Duration::from_millis(40));
            if tour == 0 {
                let _ = flux.shutdown(std::net::Shutdown::Both);
                return;
            }
            // Une ligne coupée entre deux morceaux, puis la fin.
            morceau(flux, "{\"state\":");
            morceau(flux, &format!("\"{derniere}\"}}\n"));
            let _ = flux.write_all(b"0\r\n\r\n");
        })
    };
    (faux, flux_ouverts)
}

#[test]
fn le_flux_du_controle_coupe_est_perdu_puis_repris_jusqu_a_sa_fin() {
    for (derniere, attendue) in [("stopped", Fin::Arrete), ("restarting", Fin::Relance)] {
        let (faux, flux_ouverts) = faux_controle(derniere);
        let conduite = Conduite::default();
        let mut ouverts = 0;
        assert_eq!(conduite.conduire(faux.port, "jeton", &mut || ouverts += 1), Fin::Perdu);
        assert_eq!(conduite.conduire(faux.port, "jeton", &mut || ouverts += 1), attendue);
        assert_eq!((ouverts, flux_ouverts.load(Ordering::SeqCst)), (2, 2));
    }
    let tenu = Faux::new(|_, flux| {
        json_ecrit(
            flux,
            409,
            &json!({ "error": "Une fenêtre contrôle déjà cette application." }),
        )
    });
    assert_eq!(
        Conduite::default().conduire(tenu.port, "jeton", &mut || {}),
        Fin::DejaTenu
    );
}

/// Le flux coupé, puis redemandé avant que le serveur l'ait vu partir : « déjà conduit » deux fois, puis repris. Jamais
/// coupé d'ici, « déjà conduit » veut dire par un autre, tout de suite.
#[test]
fn le_flux_redemande_avant_que_le_serveur_l_ait_vu_partir_est_repris() {
    let demandes = AtomicUsize::new(0);
    let faux = Faux::new(move |_, flux| {
        let rang = demandes.fetch_add(1, Ordering::SeqCst);
        if rang == 1 || rang == 2 {
            return json_ecrit(
                flux,
                409,
                &json!({ "error": "Une fenêtre contrôle déjà cette application." }),
            );
        }
        let ligne = if rang == 0 { "running" } else { "stopped" };
        let _ = write!(
            flux,
            "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nConnection: close\r\n\r\n{{\"state\":\"{ligne}\"}}\n"
        );
    });
    let conduite = Conduite::default();
    assert_eq!(conduite.conduire(faux.port, "jeton", &mut || {}), Fin::Perdu);
    assert_eq!(conduite.conduire(faux.port, "jeton", &mut || {}), Fin::Arrete);
    assert_eq!(faux.demandes().len(), 4);
}

#[test]
fn navigateur_sur_une_instance_deja_conduite_ouvre_la_page_et_rend_la_main() {
    let faux = Faux::new(|_, flux| json_ecrit(flux, 200, &bref(true)));
    let donnees = tempfile::tempdir().unwrap();
    let ouvertes = Mutex::new(Vec::new());
    let ouvrir = |adresse: &str| ouvertes.lock().unwrap().push(adresse.to_string());
    navigateur::mener(
        &cible(faux.port, donnees.path()),
        &|| Ok(identite()),
        &ouvrir,
        &Arc::new(AtomicBool::new(false)),
        &Conduite::default(),
    )
    .unwrap();
    assert_eq!(*ouvertes.lock().unwrap(), [format!("http://127.0.0.1:{}/", faux.port)]);
}

#[test]
fn navigateur_conduit_le_serveur_et_finit_avec_lui() {
    let (faux, _) = faux_controle("stopped");
    let donnees = tempfile::tempdir().unwrap();
    let ouvertes = AtomicUsize::new(0);
    let ouvrir = |_: &str| {
        ouvertes.fetch_add(1, Ordering::SeqCst);
    };
    // Le premier flux coupé : le serveur répond toujours (même jeton), le flux est redemandé, puis « stopped ».
    navigateur::mener(
        &cible(faux.port, donnees.path()),
        &|| Ok(identite()),
        &ouvrir,
        &Arc::new(AtomicBool::new(false)),
        &Conduite::default(),
    )
    .unwrap();
    assert_eq!(ouvertes.load(Ordering::SeqCst), 1, "la page ouverte une fois");
}

/// Après la panne dite, seul un serveur de ce dossier qui répond est repris : ni un fichier laissé par un plantage, ni un
/// autre programme sur son port.
#[test]
fn un_serveur_revenu_de_lui_meme_est_reconnu() {
    let donnees = tempfile::tempdir().unwrap();
    let pid = std::process::id();
    let lui = Faux::new(move |_, flux| {
        let mut dit = bref(true);
        dit["pid"] = json!(pid);
        json_ecrit(flux, 200, &dit);
    });
    let dire = |pid: u32, port: u16| {
        let dite = json!({ "pid": pid, "port": port, "version": "1", "controle": true });
        std::fs::write(donnees.path().join("axolithe.instance"), dite.to_string()).unwrap();
    };
    assert_eq!(revenu(donnees.path()), None);
    dire(pid, port_libre());
    assert_eq!(revenu(donnees.path()), None, "personne sur son port");
    dire(pid, lui.port);
    assert_eq!(revenu(donnees.path()).map(|bref| bref.port), Some(lui.port));
    // Le port d'un autre Axolithe, qui n'est pas celui que le fichier nomme.
    let autre = Faux::new(|_, flux| {
        let mut dit = bref(true);
        dit["pid"] = json!(1);
        json_ecrit(flux, 200, &dit);
    });
    dire(pid, autre.port);
    assert_eq!(revenu(donnees.path()), None);
}

#[test]
fn axolithe_instance_dit_le_serveur_vivant_et_la_fin_du_journal_ses_dernieres_lignes() {
    let donnees = tempfile::tempdir().unwrap();
    assert_eq!(instance(donnees.path()), None);
    std::fs::write(
        donnees.path().join("axolithe.instance"),
        json!({ "pid": std::process::id(), "port": 8797, "version": "x", "controle": true }).to_string(),
    )
    .unwrap();
    assert_eq!(
        instance(donnees.path()),
        Some(Instance {
            pid: std::process::id(),
            port: 8797,
            version: "x".into(),
            controle: true
        })
    );
    // Un serveur planté laisse son fichier : il n'est plus vivant, mais le fichier le dit.
    let mut fini = if cfg!(windows) {
        std::process::Command::new("cmd.exe")
            .args(["/d", "/c", "exit 0"])
            .spawn()
            .unwrap()
    } else {
        std::process::Command::new("true").spawn().unwrap()
    };
    let mort = fini.id();
    fini.wait().unwrap();
    std::fs::write(
        donnees.path().join("axolithe.instance"),
        json!({ "pid": mort, "port": 8797, "version": "x" }).to_string(),
    )
    .unwrap();
    assert_eq!(instance(donnees.path()), None);
    assert!(instance_laissee(donnees.path()));
    let journaux = donnees.path().join("journaux");
    std::fs::create_dir_all(&journaux).unwrap();
    std::fs::write(journaux.join("axolithe.log.2026-12-14"), "ancien\n").unwrap();
    std::thread::sleep(Duration::from_millis(50));
    let lignes: Vec<String> = (1..=60).map(|n| format!("ligne {n}")).collect();
    std::fs::write(journaux.join(SORTIE_DU_SERVEUR), lignes.join("\n")).unwrap();
    let fin = fin_du_journal(donnees.path(), 3);
    assert_eq!(fin, "ligne 58\nligne 59\nligne 60");
    // Le journal du jour (`axolithe.<date>.log`), le plus récent, passe avant la sortie du serveur, même plus ancienne.
    std::fs::write(journaux.join("axolithe.2026-12-18.log"), "hier\n").unwrap();
    std::thread::sleep(Duration::from_millis(50));
    std::fs::write(
        journaux.join("axolithe.2026-12-19.log"),
        "un\ndeux\nplantage du serveur : x\n",
    )
    .unwrap();
    std::thread::sleep(Duration::from_millis(50));
    std::fs::write(journaux.join(SORTIE_DU_SERVEUR), lignes.join("\n")).unwrap();
    assert_eq!(fin_du_journal(donnees.path(), 2), "deux\nplantage du serveur : x");
}

/// Un autre programme sur le port : qui répond autre chose, n'importe quoi, ou rien ; Axolithe prend le suivant sans attendre
/// ce qu'il dirait. Libre de nouveau, le premier revient.
#[test]
fn un_port_pris_laisse_la_place_au_suivant_sans_attendre() {
    let donnees = tempfile::tempdir().unwrap();
    let dernier = ports_libres(4);
    let (premier, second) = (dernier - 2, dernier);
    let mut cible = cible(premier, donnees.path());
    cible.ports = vec![premier, second];
    let repondre: [fn(&mut TcpStream); 3] = [
        |flux| json_ecrit(flux, 200, &json!({ "application": "different-service" })),
        |flux| drop(flux.write_all(b"n'importe quoi")),
        |_| std::thread::sleep(Duration::from_secs(30)),
    ];
    for repondre in repondre {
        let autre = Faux::sur(TcpListener::bind(("127.0.0.1", premier)).unwrap(), move |_, flux| {
            repondre(flux)
        });
        let debut = Instant::now();
        assert_eq!(port::choisir(&cible).port, second);
        assert!(debut.elapsed() < REPONSE / 2, "{:?}", debut.elapsed());
        assert_eq!(autre.demandes(), [""; 0], "rien ne lui est demandé");
        drop(autre);
        attendre_ici("le premier port est libre", || {
            let port = port::choisir(&cible).port;
            if port == premier { Ok(()) } else { Err(port) }
        });
    }
    // Pris au dernier moment : un autre des siens, jamais le même ; donné, aucun.
    assert_eq!(port::suivante(&cible).map(|suivante| suivante.port), Some(second));
    cible.ports = Vec::new();
    assert!(port::suivante(&cible).is_none());
    let _autre = TcpListener::bind(("127.0.0.1", premier)).unwrap();
    assert_eq!(port::choisir(&cible).port, premier);
}

/// Windows réserve des ports (Hyper-V, WSL) : personne n'y écoute, et Axolithe n'y a pas droit.
#[cfg(windows)]
#[test]
fn un_port_reserve_par_windows_n_est_pas_libre() {
    let dit = std::process::Command::new("netsh")
        .args(["int", "ipv4", "show", "excludedportrange", "protocol=tcp"])
        .output()
        .unwrap();
    let dit = String::from_utf8_lossy(&dit.stdout).into_owned();
    // Les plages : deux nombres par ligne. (Un programme à qui un port est réservé peut y écouter : pas ceux-là.)
    let reserve = dit
        .lines()
        .filter_map(|ligne| {
            let mut mots = ligne.split_whitespace();
            let (debut, fin): (u16, u16) = (mots.next()?.parse().ok()?, mots.next()?.parse().ok()?);
            (debut < fin).then_some(debut + 1)
        })
        .find(|port| {
            TcpListener::bind(("127.0.0.1", *port))
                .is_err_and(|erreur| erreur.kind() == std::io::ErrorKind::PermissionDenied)
        });
    // (Un Windows sans plage réservée n'a rien à montrer.)
    if let Some(port) = reserve {
        assert!(!http::ecoute(port));
        assert!(!port::libre(port), "{port}");
    }
}

/// Le port : donné, celui du serveur qui tient ce dossier, `AXOLITHE_PORT`, puis ceux d'Axolithe.
#[test]
fn le_port_est_celui_donne_puis_celui_du_serveur_d_ici_puis_ceux_d_axolithe() {
    let donnees = tempfile::tempdir().unwrap();
    let ceux_d_axolithe = (port::PORTS[0], port::PORTS.to_vec());
    assert_eq!(port::decider(None, None, donnees.path()), ceux_d_axolithe);
    assert_eq!(port::decider(None, Some(4000), donnees.path()), (4000, Vec::new()));
    let serveur = TcpListener::bind("127.0.0.1:0").unwrap();
    let ici = serveur.local_addr().unwrap().port();
    std::fs::write(
        donnees.path().join("axolithe.instance"),
        json!({ "pid": std::process::id(), "port": ici, "version": "x" }).to_string(),
    )
    .unwrap();
    // Un serveur planté laisse son fichier, et son numéro va à un autre programme : le verrou dit qu'il n'est plus là.
    assert_eq!(port::decider(None, None, donnees.path()), ceux_d_axolithe);
    let verrou = std::fs::File::create(donnees.path().join("axolithe.verrou")).unwrap();
    verrou.try_lock().unwrap();
    assert_eq!(port::decider(None, None, donnees.path()), (ici, Vec::new()));
    assert_eq!(port::decider(None, Some(4000), donnees.path()), (ici, Vec::new()));
    assert_eq!(
        port::decider(Some(4001), Some(4000), donnees.path()),
        (4001, Vec::new())
    );
    // Il s'arrête : son port est fermé avant que le dossier soit rendu.
    drop(serveur);
    assert_eq!(port::decider(None, None, donnees.path()), ceux_d_axolithe);
}

#[test]
fn un_dossier_de_donnees_qui_ne_s_ouvre_pas_est_nomme() {
    let ici = tempfile::tempdir().unwrap();
    let donnees = ici.path().join("pas-un-dossier");
    std::fs::write(&donnees, "x").unwrap();
    let cible = Cible {
        programme: ici.path().join("axolithe"),
        port: 8798,
        ports: Vec::new(),
        donnees: donnees.clone(),
        modeles: None,
        page: None,
    };
    let dit = cible.lancer(true).unwrap_err().texte();
    assert!(dit.contains(&donnees.display().to_string()), "{dit}");
}

#[test]
fn un_lancement_garde_la_sortie_du_serveur_d_avant() {
    let donnees = tempfile::tempdir().unwrap();
    let cible = Cible {
        programme: donnees.path().join("absent").join("axolithe"),
        port: 8797,
        ports: Vec::new(),
        donnees: donnees.path().to_path_buf(),
        modeles: None,
        page: None,
    };
    let journaux = donnees.path().join("journaux");
    std::fs::create_dir_all(&journaux).unwrap();
    std::fs::write(cible.sortie(), "plantage d'avant\n").unwrap();
    // Le programme n'existe pas : le lancement échoue, mais la sortie d'avant a été mise de côté.
    assert!(cible.lancer(false).is_err());
    assert_eq!(
        std::fs::read_to_string(journaux.join(SORTIE_PRECEDENTE)).unwrap(),
        "plantage d'avant\n"
    );
}

#[test]
fn le_serveur_se_lance_avec_les_dossiers_donnes_et_conduit_s_il_le_faut() {
    let cible = Cible {
        programme: PathBuf::from("axolithe"),
        port: 8797,
        ports: Vec::new(),
        donnees: PathBuf::from("D:/données"),
        modeles: Some(PathBuf::from("D:/modèles")),
        page: None,
    };
    let arguments: Vec<String> = cible
        .arguments(true)
        .iter()
        .map(|argument| argument.to_string_lossy().into_owned())
        .collect();
    assert_eq!(
        arguments,
        [
            "serve",
            "--port",
            "8797",
            "--data-dir",
            "D:/données",
            "--models-dir",
            "D:/modèles",
            "--controle"
        ]
    );
    assert!(!cible.arguments(false).iter().any(|argument| argument == "--controle"));
}
