//! Le port d'Axolithe, décidé ici et nulle part ailleurs. Donné (`--port`), celui du serveur de ce dossier s'il tourne, puis
//! `AXOLITHE_PORT` : c'est celui-là, jamais un autre. Sinon le premier libre de `PORTS` : un autre programme sur 8787 (ou
//! un Axolithe d'un autre dossier) n'empêche plus Axolithe de s'ouvrir.

use std::net::{Ipv4Addr, TcpListener};
use std::path::Path;
use std::time::{Duration, Instant};

use super::http::ecoute;
use super::{Cible, instance};

pub use axolithe_core::PORTS;

/// Le code de sortie d'`axolithe serve` quand son port est pris : qui l'a lancé en essaie un autre.
pub const PORT_PRIS: u8 = 3;
/// Le temps laissé au serveur qui tient le dossier sans encore dire son port (il démarre), ou sans plus le dire (il finit).
const SERVEUR_DIT_EN: Duration = Duration::from_secs(10);

/// Le port, et ceux où s'ouvrir à la place s'il est pris (aucun quand il est donné : c'est un choix).
pub fn decider(donne: Option<u16>, environnement: Option<u16>, donnees: &Path) -> (u16, Vec<u16>) {
    match donne.or_else(|| du_serveur(donnees)).or(environnement) {
        Some(port) => (port, Vec::new()),
        None => (PORTS[0], PORTS.to_vec()),
    }
}

/// Le port du serveur de ce dossier, s'il tourne : le verrou du dossier dit qu'il vit, `axolithe.instance` où. Un serveur qui
/// s'arrête n'écoute plus : il n'y a plus rien à y reprendre.
fn du_serveur(donnees: &Path) -> Option<u16> {
    let fin = Instant::now() + SERVEUR_DIT_EN;
    while axolithe_core::verrous::tenu(donnees) && Instant::now() < fin {
        if let Some(instance) = instance(donnees) {
            return ecoute(instance.port).then_some(instance.port);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    None
}

/// Axolithe peut y écouter : ni pris, ni réservé par Windows. Un programme qui écoute partout (`0.0.0.0`) n'empêche pas
/// Windows de donner 127.0.0.1 : il est cherché aussi par une connexion.
pub fn libre(port: u16) -> bool {
    prenable(port) && !ecoute(port)
}

fn prenable(port: u16) -> bool {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok()
}

/// `cible` sur le premier de ses ports qui soit libre avec celui de sa fenêtre, juste avant ; telle quelle s'il est donné,
/// ou si tous sont pris (l'échec le dira).
pub fn choisir(cible: &Cible) -> Cible {
    let libre = cible.ports.iter().find(|port| prenable(**port - 1) && libre(**port));
    let port = libre.copied().unwrap_or(cible.port);
    if port != cible.port {
        tracing::info!("le port {} est pris : Axolithe s'ouvre sur le port {port}", cible.port);
    }
    Cible { port, ..cible.clone() }
}

/// Le port de `cible` a été pris entre le choix et l'écoute : la même sur un autre, ou rien s'il n'en reste pas.
pub fn suivante(cible: &Cible) -> Option<Cible> {
    let mut reste = cible.clone();
    reste.ports.retain(|port| *port != cible.port);
    let suivante = choisir(&reste);
    (suivante.port != cible.port).then_some(suivante)
}
