//! Windows : le propriétaire d'une connexion locale, par la table TCP du système.

use std::io;
use std::mem;
use std::net::SocketAddrV4;
use std::ptr;

use windows_sys::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR};
use windows_sys::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_CONNECTIONS,
};

use super::{Arbre, Programme};

const AF_INET: u32 = 2;

pub(super) fn au_bout_de(commandes: &[Arbre], client: SocketAddrV4, serveur: SocketAddrV4) -> Programme {
    let pid = match proprietaire(client, serveur) {
        Ok(Some(pid)) => pid,
        Ok(None) => return Programme::Inconnu,
        Err(erreur) => {
            tracing::warn!("table des connexions illisible : {erreur}");
            return Programme::Inconnu;
        }
    };
    let mut doute = false;
    // Un Job déjà fermé a tué tout ce qu'il tenait.
    for travail in commandes.iter().filter_map(std::sync::Weak::upgrade) {
        match travail.contient(pid) {
            Ok(true) => return Programme::DeLAgent,
            Ok(false) => {}
            Err(erreur) => {
                tracing::warn!("Job d'une commande illisible : {erreur}");
                doute = true;
            }
        }
    }
    if doute { Programme::Inconnu } else { Programme::Autre }
}

/// Le processus qui tient le bout `client` de la connexion ; rien quand elle n'est plus à personne.
fn proprietaire(client: SocketAddrV4, serveur: SocketAddrV4) -> io::Result<Option<u32>> {
    // Des mots de 32 bits : le nombre de lignes, puis les lignes, elles-mêmes faites de mots de 32 bits.
    const LIGNE: usize = mem::size_of::<MIB_TCPROW_OWNER_PID>() / mem::size_of::<u32>();
    let mut octets = 32 * 1024u32;
    let mots = loop {
        let mut mots = vec![0u32; (octets as usize).div_ceil(mem::size_of::<u32>())];
        octets = u32::try_from(mem::size_of_val(mots.as_slice())).map_err(io::Error::other)?;
        // SAFETY: le tampon est aligné pour la table et donné avec sa taille exacte ; trop petit, le système n'y écrit
        // rien et dit ce qu'il faut.
        let code = unsafe {
            GetExtendedTcpTable(
                mots.as_mut_ptr().cast(),
                ptr::from_mut(&mut octets),
                0,
                AF_INET,
                TCP_TABLE_OWNER_PID_CONNECTIONS,
                0,
            )
        };
        match code {
            NO_ERROR => break mots,
            // Des connexions s'ouvrent entre deux appels : un peu plus que demandé.
            ERROR_INSUFFICIENT_BUFFER => octets += 4 * 1024,
            autre => return Err(io::Error::from_raw_os_error(autre as i32)),
        }
    };
    let nombre = mots.first().copied().unwrap_or_default() as usize;
    let (client, serveur) = (bout(client), bout(serveur));
    Ok(mots[1..]
        .as_chunks::<LIGNE>()
        .0
        .iter()
        .take(nombre)
        // État, adresse et port d'ici, adresse et port de là-bas, processus : l'ordre de `MIB_TCPROW_OWNER_PID`.
        .find(|ligne| (ligne[1], ligne[2] & 0xffff) == client && (ligne[3], ligne[4] & 0xffff) == serveur)
        .map(|ligne| ligne[5])
        .filter(|pid| *pid != 0))
}

/// Une adresse comme la table l'écrit : dans l'ordre du réseau, le port dans les 16 bits du bas.
fn bout(adresse: SocketAddrV4) -> (u32, u32) {
    (
        u32::from_ne_bytes(adresse.ip().octets()),
        u32::from(adresse.port().to_be()),
    )
}
