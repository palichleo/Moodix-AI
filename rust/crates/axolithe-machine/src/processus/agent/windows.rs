//! Windows : le propriétaire d'une connexion locale, par la table TCP du système.
//!
//! La table nomme le processus qui a ouvert la connexion, même fini depuis : il a pu la léguer à un programme qu'il a
//! lancé (une poignée héritée), et son numéro peut même servir à un autre. Un propriétaire ne compte donc que s'il vit et
//! s'il est né avant la connexion ; sinon elle est à un héritier, et aucun programme de l'utilisateur n'en a : elle est
//! prise pour celle de la commande.

use std::io;
use std::mem;
use std::net::SocketAddrV4;
use std::ptr;
use std::time::{SystemTime, UNIX_EPOCH};

use windows_sys::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR};
use windows_sys::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCPROW_OWNER_MODULE, TCP_TABLE_OWNER_MODULE_CONNECTIONS,
};

use super::super::windows::{Naissance, naissance};
use super::{Arbre, Programme};

const AF_INET: u32 = 2;
/// Une seconde à l'horloge du système (`FILETIME` compte par centaines de nanosecondes).
const SECONDE: i64 = 10_000_000;
/// Cette horloge avance par pas de 16 ms : deux heures plus proches que cela sont la même.
const PAS: i64 = SECONDE / 20;

pub(super) fn au_bout_de(commandes: &[Arbre], client: SocketAddrV4, serveur: SocketAddrV4) -> Programme {
    let connexion = match connexion(client, serveur) {
        Ok(Some(connexion)) => connexion,
        Ok(None) => return Programme::Inconnu,
        Err(erreur) => {
            tracing::warn!("table des connexions illisible : {erreur}");
            return Programme::Inconnu;
        }
    };
    let mut doute = false;
    // Un Job déjà fermé a tué tout ce qu'il tenait.
    for travail in commandes.iter().filter_map(std::sync::Weak::upgrade) {
        match travail.contient(connexion.pid) {
            Ok(true) => return Programme::DeLAgent,
            Ok(false) => {}
            Err(erreur) => {
                tracing::warn!("Job d'une commande illisible : {erreur}");
                doute = true;
            }
        }
    }
    match naissance(connexion.pid) {
        Naissance::Le(ne) if a_pu_l_ouvrir(ne, connexion.ouverte, maintenant()) => {
            if doute {
                Programme::Inconnu
            } else {
                Programme::Autre
            }
        }
        Naissance::Le(_) | Naissance::Fini => Programme::DeLAgent,
        Naissance::Cachee => Programme::Inconnu,
    }
}

/// Un programme né à `ne` a-t-il pu ouvrir une connexion ouverte à `ouverte` ? Né après elle, il a seulement repris le numéro de
/// celui qui l'a ouverte. Né plus tard que `maintenant`, c'est l'horloge qui a reculé (l'ordinateur remis à l'heure après un
/// démarrage) : ces heures ne se comparent plus, et la page de l'utilisateur ne doit pas être refusée pour cela.
fn a_pu_l_ouvrir(ne: i64, ouverte: i64, maintenant: i64) -> bool {
    ne <= ouverte + PAS || ne > maintenant + PAS
}

/// L'heure du système, comme `FILETIME` : depuis 1601.
fn maintenant() -> i64 {
    const DE_1601_A_1970: i64 = 11_644_473_600 * SECONDE;
    let depuis = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    i64::try_from(depuis.as_nanos() / 100).map_or(i64::MAX, |centaines| centaines.saturating_add(DE_1601_A_1970))
}

/// Une connexion telle que le système la décrit.
struct Connexion {
    /// Le processus qui l'a ouverte.
    pid: u32,
    /// Quand, à l'horloge du système (`FILETIME`).
    ouverte: i64,
}

/// La table, telle que le système l'écrit : le nombre de lignes, puis les lignes, alignées sur 64 bits.
const DEBUT: usize = mem::align_of::<MIB_TCPROW_OWNER_MODULE>();

/// La connexion dont le bout de là-bas est `client` ; rien quand elle n'est plus à personne.
fn connexion(client: SocketAddrV4, serveur: SocketAddrV4) -> io::Result<Option<Connexion>> {
    let mut octets = 64 * 1024u32;
    let mots = loop {
        let mut mots = vec![0u64; (octets as usize).div_ceil(mem::size_of::<u64>())];
        octets = u32::try_from(mem::size_of_val(mots.as_slice())).map_err(io::Error::other)?;
        // SAFETY: le tampon est aligné pour la table et donné avec sa taille exacte ; trop petit, le système n'y écrit
        // rien et dit ce qu'il faut.
        let code = unsafe {
            GetExtendedTcpTable(
                mots.as_mut_ptr().cast(),
                ptr::from_mut(&mut octets),
                0,
                AF_INET,
                TCP_TABLE_OWNER_MODULE_CONNECTIONS,
                0,
            )
        };
        match code {
            NO_ERROR => break mots,
            // Des connexions s'ouvrent entre deux appels : un peu plus que demandé.
            ERROR_INSUFFICIENT_BUFFER => octets += 16 * 1024,
            autre => return Err(io::Error::from_raw_os_error(autre as i32)),
        }
    };
    let place = (mem::size_of_val(mots.as_slice()) - DEBUT) / mem::size_of::<MIB_TCPROW_OWNER_MODULE>();
    // SAFETY: le tampon commence par le nombre de lignes, un mot de 32 bits que le système vient d'écrire.
    let nombre = unsafe { *mots.as_ptr().cast::<u32>() } as usize;
    // SAFETY: les lignes suivent, à `DEBUT` octets, alignées ; pas plus que le tampon n'en contient, et faites de nombres.
    let lignes = unsafe {
        std::slice::from_raw_parts(
            mots.as_ptr().byte_add(DEBUT).cast::<MIB_TCPROW_OWNER_MODULE>(),
            nombre.min(place),
        )
    };
    let (client, serveur) = (bout(client), bout(serveur));
    Ok(lignes
        .iter()
        .find(|ligne| {
            (ligne.dwLocalAddr, ligne.dwLocalPort & 0xffff) == client
                && (ligne.dwRemoteAddr, ligne.dwRemotePort & 0xffff) == serveur
        })
        .filter(|ligne| ligne.dwOwningPid != 0)
        .map(|ligne| Connexion {
            pid: ligne.dwOwningPid,
            ouverte: ligne.liCreateTimestamp,
        }))
}

/// Une adresse comme la table l'écrit : dans l'ordre du réseau, le port dans les 16 bits du bas.
fn bout(adresse: SocketAddrV4) -> (u32, u32) {
    (
        u32::from_ne_bytes(adresse.ip().octets()),
        u32::from(adresse.port().to_be()),
    )
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_programme_ne_apres_la_connexion_ne_l_a_pas_ouverte() {
        let ouverte = 1_000 * SECONDE;
        for (ne, maintenant, attendu) in [
            // La page d'Axolithe, ouverte depuis longtemps.
            (900 * SECONDE, 1_001 * SECONDE, true),
            // Né et connecté dans le même pas de l'horloge.
            (ouverte + PAS / 2, 1_001 * SECONDE, true),
            // Le numéro de celui qui l'a ouverte, repris par un autre.
            (1_002 * SECONDE, 1_005 * SECONDE, false),
            (ouverte + 2 * PAS, ouverte + 3 * PAS, false),
            // L'horloge a reculé d'une heure depuis sa naissance.
            (4_600 * SECONDE, 1_001 * SECONDE, true),
        ] {
            assert_eq!(
                a_pu_l_ouvrir(ne, ouverte, maintenant),
                attendu,
                "né à {ne}, il est {maintenant}"
            );
        }
    }

    #[test]
    fn l_heure_du_systeme_est_celle_de_la_naissance_des_programmes() {
        let Naissance::Le(ne) = naissance(std::process::id()) else {
            panic!("ce programme vit");
        };
        let age = maintenant() - ne;
        assert!((-PAS..600 * SECONDE).contains(&age), "né il y a {age}");
    }
}
