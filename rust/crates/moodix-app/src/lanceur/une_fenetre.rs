//! Une seule fenêtre de Moodix : un port de cet ordinateur seulement, celui du serveur moins un, pris dès le lancement,
//! avant tout le reste. Déjà pris, Moodix tourne : il lui est demandé de remettre sa fenêtre devant, même encore en
//! train de démarrer (il répond dès que sa fenêtre existe). Il se ferme (il rend la carte) : il est attendu, puis sa
//! place est reprise. Sans réponse au bout de trente secondes, la fenêtre démarre comme avant : le serveur qui tourne
//! est alors repris tel quel, jamais un second lancé à côté.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::time::{Duration, Instant};

/// Ce qu'une fenêtre lancée demande à celle qui tourne, ce qu'elle répond.
const DEMANDE: &str = "moodix ouvrir";
const OUVERTE: &str = "moodix ouvert";
const FERMETURE: &str = "moodix ferme";
const DELAI: Duration = Duration::from_secs(30);

/// Ce que la fenêtre qui démarre fait du port posé à côté de celui du serveur.
#[derive(Debug)]
pub enum Verrou {
    /// Le sien : elle est la seule, et répond à celles lancées après elle (`repondre`).
    Tenu(TcpListener),
    /// Celle qui tourne a remis sa fenêtre devant : celle-ci ne démarre rien.
    Montree,
    /// Rien de Moodix n'y répond (un autre programme tient ce port, ou le système le refuse) : elle démarre.
    Sans,
}

/// Décidé avant tout le reste : `port` est celui du serveur.
pub fn reclamer(port: u16) -> Verrou {
    reclamer_en(port, DELAI)
}

fn reclamer_en(port: u16, delai: Duration) -> Verrou {
    let adresse = SocketAddr::from(([127, 0, 0, 1], port.wrapping_sub(1)));
    let debut = Instant::now();
    loop {
        match TcpListener::bind(adresse) {
            Ok(ecoute) => return Verrou::Tenu(ecoute),
            Err(erreur) if erreur.kind() != std::io::ErrorKind::AddrInUse => return Verrou::Sans,
            Err(_) => {}
        }
        match frapper(adresse).as_deref() {
            Some(OUVERTE) => return Verrou::Montree,
            // Elle se ferme, ou ne répond pas encore : demandé de nouveau.
            Some(FERMETURE) | None => {}
            Some(_) => return Verrou::Sans,
        }
        if debut.elapsed() > delai {
            return Verrou::Sans;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}

/// Demandé à la fenêtre qui tient le port : sa réponse, ou rien si personne ne répond.
fn frapper(adresse: SocketAddr) -> Option<String> {
    let mut flux = TcpStream::connect_timeout(&adresse, Duration::from_millis(800)).ok()?;
    flux.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    flux.write_all(format!("{DEMANDE}\n").as_bytes()).ok()?;
    // (Fermé d'ici en premier : l'attente du système qui suit une connexion reste de ce côté, et le port de la
    // fenêtre qui se ferme est libre dès qu'elle part.)
    let ligne = lire_ligne(&mut flux);
    (!ligne.is_empty()).then_some(ligne)
}

/// Une ligne, de 64 octets au plus, sans son retour ; vide à la fin de la connexion ou au bout de son attente.
fn lire_ligne(flux: &mut TcpStream) -> String {
    let (mut ligne, mut octet) = (Vec::new(), [0u8; 1]);
    while ligne.len() < 64 && matches!(flux.read(&mut octet), Ok(1)) && octet[0] != b'\n' {
        ligne.push(octet[0]);
    }
    String::from_utf8_lossy(&ligne).into_owned()
}

/// Les fenêtres lancées après celle-ci : la sienne revient devant (`rouvrir`), et elles s'arrêtent ; Moodix se
/// fermant (`se_ferme`), elles attendent qu'il soit parti.
pub fn repondre(ecoute: TcpListener, se_ferme: &dyn Fn() -> bool, rouvrir: &dyn Fn()) {
    for flux in ecoute.incoming() {
        let Ok(mut flux) = flux else { continue };
        let _ = flux.set_read_timeout(Some(Duration::from_secs(2)));
        if lire_ligne(&mut flux) != DEMANDE {
            continue;
        }
        let ferme = se_ferme();
        let _ = flux.write_all(format!("{}\n", if ferme { FERMETURE } else { OUVERTE }).as_bytes());
        if !ferme {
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

    fn port_libre_par_paire() -> u16 {
        // Le port du serveur et celui d'à côté, libres tous deux.
        loop {
            let ecoute = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = ecoute.local_addr().unwrap().port();
            drop(ecoute);
            if port > 1 && TcpListener::bind(("127.0.0.1", port - 1)).is_ok() {
                return port;
            }
        }
    }

    #[test]
    fn la_seconde_fenetre_remet_la_premiere_devant_et_ne_demarre_rien() {
        let port = port_libre_par_paire();
        let Verrou::Tenu(ecoute) = reclamer(port) else {
            panic!("la première fenêtre tient le port");
        };
        let (rouvrir, rouverte) = mpsc::channel();
        let ferme = Arc::new(AtomicBool::new(false));
        {
            let ferme = ferme.clone();
            std::thread::spawn(move || {
                repondre(ecoute, &|| ferme.load(Ordering::SeqCst), &|| rouvrir.send(()).unwrap());
            });
        }
        assert!(matches!(reclamer(port), Verrou::Montree));
        // La première répond avant de se remettre devant : c'est ce rappel qui est attendu.
        rouverte
            .recv_timeout(DELAI)
            .expect("la première fenêtre revient devant");
        // Elle se ferme : la suivante attend, puis démarre sans rien d'elle (ici, au bout de son attente).
        ferme.store(true, Ordering::SeqCst);
        let debut = Instant::now();
        assert!(matches!(reclamer_en(port, Duration::from_millis(700)), Verrou::Sans));
        assert!(debut.elapsed() >= Duration::from_millis(700));
        assert!(rouverte.try_recv().is_err(), "remise devant une seule fois");
    }

    #[test]
    fn un_autre_programme_sur_le_port_n_empeche_pas_de_demarrer() {
        let port = port_libre_par_paire();
        let autre = TcpListener::bind(("127.0.0.1", port - 1)).unwrap();
        std::thread::spawn(move || {
            for flux in autre.incoming() {
                let Ok(mut flux) = flux else { continue };
                let _ = flux.write_all(b"HTTP/1.1 200 OK\r\n\r\n");
            }
        });
        assert!(matches!(reclamer(port), Verrou::Sans));
    }
}
