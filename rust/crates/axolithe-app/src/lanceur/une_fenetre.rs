//! Une seule fenêtre d'Axolithe par dossier de données : un port de cet ordinateur seulement, celui du serveur moins un, pris
//! dès le lancement, avant tout le reste. Déjà pris par la fenêtre de ce dossier, Axolithe tourne : il lui est demandé de
//! remettre sa fenêtre devant, même encore en train de démarrer. Il se ferme (il rend la carte) : il est attendu, puis sa
//! place est reprise. Pris par un autre programme, ou par un Axolithe d'un autre dossier : Axolithe s'ouvre sur le port
//! suivant (`port::PORTS`) ; sur un port donné, il démarre sans cette place, et le serveur qui tourne est repris tel quel,
//! jamais un second lancé à côté.

use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::time::{Duration, Instant};

use axolithe_core::ancien_nom::avant;

use super::http::ecoute;
use super::{Cible, instance, port};

/// Ce qu'une fenêtre lancée demande à celle qui tourne (suivi de l'empreinte de son dossier), ce qu'elle répond. Une fenêtre
/// restée ouverte sous l'ancien nom parle avec ce nom-là : elle est comprise, et on lui répond de même.
const DEMANDE: &str = "axolithe ouvrir";
const OUVERTE: &str = "axolithe ouvert";
const FERMETURE: &str = "axolithe ferme";
const AILLEURS: &str = "axolithe ailleurs";
/// Le temps laissé à une fenêtre d'Axolithe qui se ferme ; puis à ce qui tient le port sans rien dire : une fenêtre d'Axolithe
/// répond aussitôt.
const DELAI: Duration = Duration::from_secs(30);
const SILENCE: Duration = Duration::from_secs(2);

/// Ce que la fenêtre qui démarre fait du port posé à côté de celui du serveur.
#[derive(Debug)]
pub enum Verrou {
    /// Le sien : elle est la seule, et répond à celles lancées après elle (`repondre`).
    Tenu(TcpListener),
    /// Celle qui tourne a remis sa fenêtre devant : celle-ci ne démarre rien.
    Montree,
    /// Rien de cet Axolithe n'y répond (un autre programme tient ce port, ou le système le refuse).
    Sans,
}

/// Où la fenêtre s'ouvre.
#[derive(Debug)]
pub enum Ouverture {
    /// Une autre du même dossier est revenue devant.
    Montree,
    Ici {
        cible: Cible,
        verrou: Option<TcpListener>,
        /// Quelque chose écoute déjà sur le port du serveur.
        ouvert: bool,
    },
}

/// Décidé avant tout le reste. `dossier` : l'empreinte du dossier des données. Tous les ports d'Axolithe sont regardés avant
/// d'en choisir un : la fenêtre de ce dossier est peut-être sur un autre que le premier.
pub fn placer(cible: &Cible, dossier: &str) -> Ouverture {
    let mut tenus = Vec::new();
    for port in &cible.ports {
        match reclamer(*port, dossier, SILENCE) {
            Verrou::Montree => return Ouverture::Montree,
            Verrou::Tenu(ecoute) => tenus.push((*port, ecoute)),
            Verrou::Sans => {}
        }
    }
    if let Some((port, verrou)) = tenus.into_iter().find(|(port, _)| port::libre(*port)) {
        if port != cible.port {
            tracing::info!("le port {} est pris : Axolithe s'ouvre sur le port {port}", cible.port);
        }
        return Ouverture::Ici {
            cible: Cible { port, ..cible.clone() },
            verrou: Some(verrou),
            ouvert: false,
        };
    }
    // Un port donné, ou celui du serveur de ce dossier : sa fenêtre, si elle tarde, est attendue plus longtemps.
    let le_sien = instance(&cible.donnees).is_some_and(|instance| instance.port == cible.port);
    let verrou = match reclamer(cible.port, dossier, if le_sien { DELAI } else { SILENCE }) {
        Verrou::Montree => return Ouverture::Montree,
        Verrou::Tenu(ecoute) => Some(ecoute),
        Verrou::Sans => None,
    };
    Ouverture::Ici {
        cible: cible.clone(),
        verrou,
        ouvert: ecoute(cible.port),
    }
}

/// Le port d'avant `port`, celui du serveur ; `silence` : le temps laissé à ce qui le tient sans répondre.
pub fn reclamer(port: u16, dossier: &str, silence: Duration) -> Verrou {
    reclamer_en(port, dossier, silence, DELAI)
}

fn reclamer_en(port: u16, dossier: &str, silence: Duration, delai: Duration) -> Verrou {
    let adresse = SocketAddr::from(([127, 0, 0, 1], port.wrapping_sub(1)));
    let debut = Instant::now();
    let demande = format!("{DEMANDE} {dossier}");
    // Raccroche à la première qui ne la connaît pas : une fenêtre d'avant, dont les premières ne disaient pas leur dossier.
    let demandes = [avant(&demande), avant(DEMANDE)];
    loop {
        match TcpListener::bind(adresse) {
            Ok(ecoute) => return Verrou::Tenu(ecoute),
            Err(erreur) if erreur.kind() != ErrorKind::AddrInUse => return Verrou::Sans,
            Err(_) => {}
        }
        let reponse = demandes
            .iter()
            .fold(frapper(adresse, &demande), |dite, suivante| match dite {
                Reponse::Raccroche => frapper(adresse, suivante),
                Reponse::Dit(_) | Reponse::Silence => dite,
            });
        let attente = match reponse {
            Reponse::Dit(ligne) if [OUVERTE, &avant(OUVERTE)].contains(&ligne.as_str()) => return Verrou::Montree,
            Reponse::Dit(ligne) if [FERMETURE, &avant(FERMETURE)].contains(&ligne.as_str()) => delai,
            Reponse::Dit(_) => return Verrou::Sans,
            Reponse::Raccroche | Reponse::Silence => silence,
        };
        if debut.elapsed() >= attente {
            return Verrou::Sans;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}

/// Ce que répond ce qui tient le port.
enum Reponse {
    Dit(String),
    /// Il a fermé la connexion sans un mot, ou n'est plus là.
    Raccroche,
    /// Il la garde sans rien dire.
    Silence,
}

fn frapper(adresse: SocketAddr, demande: &str) -> Reponse {
    let Ok(mut flux) = TcpStream::connect_timeout(&adresse, Duration::from_millis(800)) else {
        return Reponse::Raccroche;
    };
    if flux.set_read_timeout(Some(SILENCE)).is_err() || flux.write_all(format!("{demande}\n").as_bytes()).is_err() {
        return Reponse::Raccroche;
    }
    // (Fermé d'ici en premier : l'attente du système qui suit une connexion reste de ce côté, et le port de la
    // fenêtre qui se ferme est libre dès qu'elle part.)
    match lire_ligne(&mut flux) {
        Ok(ligne) if ligne.is_empty() => Reponse::Raccroche,
        Ok(ligne) => Reponse::Dit(ligne),
        Err(erreur) if matches!(erreur.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => Reponse::Silence,
        Err(_) => Reponse::Raccroche,
    }
}

/// Une ligne, de 64 octets au plus, sans son retour ; ce qui en est arrivé si la connexion se ferme avant.
fn lire_ligne(flux: &mut TcpStream) -> std::io::Result<String> {
    let (mut ligne, mut octet) = (Vec::new(), [0u8; 1]);
    while ligne.len() < 64 && flux.read(&mut octet)? == 1 && octet[0] != b'\n' {
        ligne.push(octet[0]);
    }
    Ok(String::from_utf8_lossy(&ligne).into_owned())
}

/// Les fenêtres lancées après celle-ci : la sienne revient devant (`rouvrir`), et elles s'arrêtent ; Axolithe se
/// fermant (`se_ferme`), elles attendent qu'il soit parti. Celles d'un autre dossier s'ouvrent ailleurs.
pub fn repondre(ecoute: TcpListener, dossier: &str, se_ferme: &dyn Fn() -> bool, rouvrir: &dyn Fn()) {
    for flux in ecoute.incoming() {
        let Ok(mut flux) = flux else { continue };
        let _ = flux.set_read_timeout(Some(SILENCE));
        let Ok(demande) = lire_ligne(&mut flux) else { continue };
        let ancienne = avant(DEMANDE);
        let Some(voulu) = demande
            .strip_prefix(DEMANDE)
            .or_else(|| demande.strip_prefix(&ancienne))
            .map(str::trim)
        else {
            continue;
        };
        let reponse = match voulu {
            // Sans dossier : une fenêtre des premières versions.
            _ if !voulu.is_empty() && voulu != dossier => AILLEURS,
            _ if se_ferme() => FERMETURE,
            _ => OUVERTE,
        };
        let dite = if demande.starts_with(DEMANDE) {
            reponse.to_string()
        } else {
            avant(reponse)
        };
        let _ = flux.write_all(format!("{dite}\n").as_bytes());
        if reponse == OUVERTE {
            rouvrir();
        }
        // Jusqu'à ce que l'autre ferme.
        let _ = flux.read(&mut [0u8; 1]);
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;

    use axolithe_essais::ports_libres;

    /// Une fenêtre d'Axolithe du dossier `dossier` sur `ecoute` : ce qui la remet devant, et ce qui la dit en train de se fermer.
    fn fenetre(ecoute: TcpListener, dossier: &'static str) -> (mpsc::Receiver<()>, Arc<AtomicBool>) {
        let (rouvrir, rouverte) = mpsc::channel();
        let ferme = Arc::new(AtomicBool::new(false));
        let dit = ferme.clone();
        std::thread::spawn(move || {
            repondre(ecoute, dossier, &|| dit.load(Ordering::SeqCst), &|| {
                rouvrir.send(()).unwrap()
            });
        });
        (rouverte, ferme)
    }

    /// Un autre programme sur `port` : il répond `dit` à qui se connecte, ou garde la connexion sans un mot.
    fn etranger(port: u16, dit: Option<&'static str>) {
        let ecoute = TcpListener::bind(("127.0.0.1", port)).unwrap();
        std::thread::spawn(move || {
            let mut gardees = Vec::new();
            for flux in ecoute.incoming() {
                let Ok(mut flux) = flux else { continue };
                match dit {
                    Some(dit) => drop(flux.write_all(dit.as_bytes())),
                    None => gardees.push(flux),
                }
            }
        });
    }

    fn cible(ports: &[u16], donnees: &std::path::Path) -> Cible {
        Cible {
            programme: "introuvable-axolithe".into(),
            port: ports[0],
            ports: ports.to_vec(),
            donnees: donnees.to_path_buf(),
            modeles: None,
            page: None,
        }
    }

    /// Deux ports de serveur, chacun avec celui de sa fenêtre.
    fn deux_ports() -> [u16; 2] {
        let dernier = ports_libres(4);
        [dernier - 2, dernier]
    }

    #[test]
    fn la_seconde_fenetre_remet_la_premiere_devant_et_ne_demarre_rien() {
        let port = ports_libres(2);
        let Verrou::Tenu(ecoute) = reclamer(port, "ici", SILENCE) else {
            panic!("la première fenêtre tient le port");
        };
        let (rouverte, ferme) = fenetre(ecoute, "ici");
        assert!(matches!(reclamer(port, "ici", SILENCE), Verrou::Montree));
        // La première répond avant de se remettre devant : c'est ce rappel qui est attendu.
        rouverte
            .recv_timeout(DELAI)
            .expect("la première fenêtre revient devant");
        // Elle se ferme : la suivante attend, puis démarre sans rien d'elle (ici, au bout de son attente).
        ferme.store(true, Ordering::SeqCst);
        let debut = Instant::now();
        let attente = Duration::from_millis(700);
        assert!(matches!(
            reclamer_en(port, "ici", Duration::ZERO, attente),
            Verrou::Sans
        ));
        assert!(debut.elapsed() >= attente);
        assert!(rouverte.try_recv().is_err(), "remise devant une seule fois");
    }

    #[test]
    fn un_autre_programme_sur_le_port_n_empeche_pas_de_demarrer() {
        for dit in [Some("HTTP/1.1 200 OK\r\n\r\n"), Some(""), None] {
            let port = ports_libres(2);
            etranger(port - 1, dit);
            let debut = Instant::now();
            assert!(matches!(reclamer(port, "ici", SILENCE), Verrou::Sans), "{dit:?}");
            assert!(debut.elapsed() < DELAI / 3, "{dit:?} : {:?}", debut.elapsed());
        }
    }

    /// Une fenêtre d'avant ne connaît que la demande sans dossier, sous l'ancien nom, et raccroche à toute autre ; elle la fait
    /// aussi, et la réponse est celle qu'elle connaît.
    #[test]
    fn une_fenetre_d_avant_est_comprise_et_comprend() {
        let port = ports_libres(2);
        let ecoute = TcpListener::bind(("127.0.0.1", port - 1)).unwrap();
        std::thread::spawn(move || {
            for flux in ecoute.incoming() {
                let mut flux = flux.unwrap();
                if lire_ligne(&mut flux).unwrap() == avant(DEMANDE) {
                    flux.write_all(format!("{}\n", avant(OUVERTE)).as_bytes()).unwrap();
                }
            }
        });
        assert!(matches!(reclamer(port, "ici", SILENCE), Verrou::Montree));
        let port = ports_libres(2);
        let (rouverte, _) = fenetre(TcpListener::bind(("127.0.0.1", port - 1)).unwrap(), "ici");
        let adresse = SocketAddr::from(([127, 0, 0, 1], port - 1));
        for demande in [avant(DEMANDE), avant(&format!("{DEMANDE} ici"))] {
            assert!(matches!(frapper(adresse, &demande), Reponse::Dit(ligne) if ligne == avant(OUVERTE)));
            rouverte.recv_timeout(DELAI).unwrap();
        }
        let ailleurs = avant(&format!("{DEMANDE} ailleurs"));
        assert!(matches!(frapper(adresse, &ailleurs), Reponse::Dit(ligne) if ligne == avant(AILLEURS)));
    }

    #[test]
    fn la_fenetre_s_ouvre_sur_le_port_suivant_et_revient_au_premier_des_qu_il_est_libre() {
        let donnees = tempfile::tempdir().unwrap();
        let [premier, second] = deux_ports();
        let cible = cible(&[premier, second], donnees.path());
        let ou = |cible: &Cible| match placer(cible, "ici") {
            Ouverture::Ici { cible, verrou, ouvert } => {
                assert!(verrou.is_some() && !ouvert);
                cible.port
            }
            Ouverture::Montree => panic!("aucune fenêtre ne tourne"),
        };
        assert_eq!(ou(&cible), premier);
        // Le port du serveur pris, puis celui de sa fenêtre.
        for pris in [premier, premier - 1] {
            let _autre = TcpListener::bind(("127.0.0.1", pris)).unwrap();
            assert_eq!(ou(&cible), second);
        }
        assert_eq!(ou(&cible), premier, "libre de nouveau");
        // Donné, il ne change pas.
        let autre = TcpListener::bind(("127.0.0.1", premier)).unwrap();
        let donne = Cible {
            ports: Vec::new(),
            ..cible
        };
        let Ouverture::Ici { cible, ouvert, .. } = placer(&donne, "ici") else {
            panic!("aucune fenêtre ne tourne");
        };
        assert_eq!((cible.port, ouvert), (premier, true));
        drop(autre);
    }

    #[test]
    fn la_fenetre_d_un_autre_dossier_reste_ou_elle_est_celle_de_ce_dossier_revient_meme_sur_un_autre_port() {
        let donnees = tempfile::tempdir().unwrap();
        let [premier, second] = deux_ports();
        let cible = cible(&[premier, second], donnees.path());
        let (dailleurs, _) = fenetre(TcpListener::bind(("127.0.0.1", premier - 1)).unwrap(), "ailleurs");
        let Ouverture::Ici {
            cible: la_mienne,
            verrou: Some(verrou),
            ..
        } = placer(&cible, "ici")
        else {
            panic!("elle s'ouvre à côté de l'autre");
        };
        assert_eq!(la_mienne.port, second);
        let (rouverte, _) = fenetre(verrou, "ici");
        assert!(matches!(placer(&cible, "ici"), Ouverture::Montree));
        rouverte.recv_timeout(DELAI).unwrap();
        assert!(
            dailleurs.try_recv().is_err(),
            "la fenêtre de l'autre dossier n'a pas bougé"
        );
    }
}
