//! Des ports que les autres essais ne prennent pas. Un port trouvé libre puis lâché va au premier qui en demande un : à
//! un autre essai, souvent, quand ils tournent ensemble.

use std::io;
use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::sync::atomic::{AtomicU16, Ordering};

use tokio::net::TcpSocket;

/// Un port libre où écouter plus tard, hors de la plage que le système donne d'office (49152 et plus sous Windows et
/// Mac, 32768 et plus sous Linux).
pub fn port_libre() -> u16 {
    ports_libres(1)
}

/// `combien` ports libres qui se suivent ; rend le dernier.
pub fn ports_libres(combien: u16) -> u16 {
    static SUIVANT: AtomicU16 = AtomicU16::new(0);
    let depart = std::process::id() % 10_000;
    loop {
        let rang = SUIVANT.fetch_add(combien, Ordering::Relaxed);
        let premier = 20_000 + ((depart + u32::from(rang)) % 10_000) as u16;
        let libre = |port| TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok();
        if (premier..premier + combien).all(libre) {
            return premier + combien - 1;
        }
    }
}

/// Un port où rien n'écoute, tenu tant que ceci vit : qui compte sur son silence ne reçoit jamais de réponse.
pub struct PortMuet {
    _tenu: TcpSocket,
    port: u16,
}

impl PortMuet {
    pub fn new() -> io::Result<PortMuet> {
        let tenu = TcpSocket::new_v4()?;
        tenu.bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))?;
        let port = tenu.local_addr()?.port();
        Ok(PortMuet { _tenu: tenu, port })
    }

    pub fn port(&self) -> u16 {
        self.port
    }
}
