//! Ce que Linux écrit dans `/proc`, lu : la connexion d'un client, le parent d'un processus.

use std::net::{Ipv4Addr, SocketAddrV4};

/// Le numéro (inode) de la connexion ouverte depuis `client` vers `serveur`, dans le texte de `/proc/net/tcp` ou de
/// `/proc/net/tcp6` (une prise IPv6 joint aussi une adresse IPv4). Rien quand elle n'est plus à personne (0).
pub(super) fn connexion(texte: &str, client: SocketAddrV4, serveur: SocketAddrV4) -> Option<u64> {
    let (clients, serveurs) = (bouts(client), bouts(serveur));
    texte.lines().skip(1).find_map(|ligne| {
        let mut mots = ligne.split_whitespace().skip(1);
        let (ici, la_bas) = (mots.next()?, mots.next()?);
        if !clients.iter().any(|bout| bout == ici) || !serveurs.iter().any(|bout| bout == la_bas) {
            return None;
        }
        // Après les deux adresses : l'état, les files, la minuterie, les renvois, l'utilisateur, l'attente, l'inode.
        mots.nth(6)?.parse().ok().filter(|inode| *inode != 0)
    })
}

/// Une adresse comme `/proc/net/tcp` et `/proc/net/tcp6` l'écrivent : des mots de 32 bits, dans l'ordre de la machine.
fn bouts(adresse: SocketAddrV4) -> [String; 2] {
    let mots = |octets: &[u8]| -> String {
        octets
            .as_chunks()
            .0
            .iter()
            .map(|mot| format!("{:08X}", u32::from_ne_bytes(*mot)))
            .collect()
    };
    let ip: Ipv4Addr = *adresse.ip();
    [mots(&ip.octets()), mots(&ip.to_ipv6_mapped().octets())].map(|ip| format!("{ip}:{:04X}", adresse.port()))
}

/// Le parent d'un processus et s'il tourne encore, dans `/proc/<pid>/stat` : « pid (nom) E parent … », où le nom peut
/// contenir des parenthèses.
pub(super) fn parent(stat: &str) -> Option<(u32, bool)> {
    let mut mots = stat.rsplit_once(')')?.1.split_whitespace();
    let vivant = !matches!(mots.next()?, "Z" | "X");
    Some((mots.next()?.parse().ok()?, vivant))
}

#[cfg(test)]
mod essais {
    use super::*;

    const TCP: &str = "\
  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:2253 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 41001 1 0000000000000000 100 0 0 10 0
   1: 0100007F:2253 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 41002 1 0000000000000000 20 4 30 10 -1
   2: 0100007F:C350 0100007F:2253 01 00000000:00000000 00:00000000 00000000  1000        0 41003 1 0000000000000000 20 4 30 10 -1
   3: 0100007F:C351 0100007F:2253 06 00000000:00000000 03:00000C1E 00000000     0        0 0 3 0000000000000000";
    const TCP6: &str = "\
  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0000000000000000FFFF00000100007F:C352 0000000000000000FFFF00000100007F:2253 01 00000000:00000000 00:00000000 00000000  1000        0 41004 1 0000000000000000 20 4 30 10 -1";

    fn adresse(port: u16) -> SocketAddrV4 {
        SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)
    }

    #[test]
    #[cfg(target_endian = "little")]
    fn la_connexion_d_un_client_se_trouve_de_son_cote() {
        let serveur = adresse(8787);
        assert_eq!(connexion(TCP, adresse(50000), serveur), Some(41003));
        assert_eq!(connexion(TCP6, adresse(50002), serveur), Some(41004));
        // Fermée, elle n'est plus à personne ; jamais ouverte, elle n'y est pas.
        assert_eq!(connexion(TCP, adresse(50001), serveur), None);
        assert_eq!(connexion(TCP, adresse(50009), serveur), None);
    }

    #[test]
    fn le_parent_se_lit_apres_un_nom_a_parentheses() {
        assert_eq!(parent("812 (sh) S 700 812 700 0 -1"), Some((700, true)));
        assert_eq!(parent("813 (a) R 1 (b)) Z 812 813 700"), Some((812, false)));
        assert_eq!(parent("rien"), None);
    }
}
