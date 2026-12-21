//! Ce qu'une adresse du web est, avant toute requête : son protocole, ses identifiants, son nom, son adresse IP. Des
//! fonctions pures. Le cœur de la sûreté de la lecture d'une page : rien sur cet ordinateur ni sur le réseau de la
//! maison n'est jamais lu, quel que soit le niveau d'Autorisations. Les noms sont aussi revérifiés après leur
//! résolution (`annuaire`), et chaque redirection repasse ici.

use std::fmt;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use url::{Host, Url};

/// Pourquoi une adresse n'est jamais lue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refus {
    /// Ni `http` ni `https` (`file:`, `ftp:`, `data:`, `javascript:`…).
    Protocole(String),
    /// Un identifiant ou un mot de passe dans l'adresse.
    Identifiants,
    /// Un nom de cet ordinateur ou du réseau de la maison (`localhost`, un nom sans point, `.local`…).
    NomLocal(String),
    /// Une adresse IP de cet ordinateur ou du réseau de la maison, écrite ou obtenue en résolvant le nom.
    AdresseLocale(IpAddr),
}

impl Refus {
    /// Ce que le modèle lit, tel quel. Les deux premiers sont ceux d'OpenCode (`webfetch`).
    pub fn pour_le_modele(&self) -> String {
        match self {
            Refus::Protocole(_) => "URL must use http:// or https://".into(),
            Refus::Identifiants => "URL must not include credentials".into(),
            Refus::NomLocal(nom) => format!(
                "Refused: {nom} is a name of this computer or its local network. Only public web addresses can be fetched."
            ),
            Refus::AdresseLocale(ip) => format!(
                "Refused: this address is on this computer or its local network ({ip}). Only public web addresses can be fetched."
            ),
        }
    }
}

impl fmt::Display for Refus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.pour_le_modele())
    }
}

impl std::error::Error for Refus {}

/// Les fins de nom qui ne désignent jamais un site d'Internet.
const FINS_LOCALES: [&str; 6] = [".localhost", ".local", ".internal", ".lan", ".home", ".home.arpa"];

/// `nom` (en minuscules, sans point final) désigne-t-il cet ordinateur ou le réseau de la maison ?
pub fn nom_local(nom: &str) -> bool {
    nom == "localhost" || !nom.contains('.') || FINS_LOCALES.iter().any(|fin| nom.ends_with(fin))
}

/// L'adresse IPv4 cachée dans une adresse IPv6 : `::ffff:a.b.c.d`, `::a.b.c.d`, NAT64 `64:ff9b::/96`, 6to4
/// `2002:AABB:CCDD::/48`.
fn ipv4_dans(ip: Ipv6Addr) -> Option<Ipv4Addr> {
    let s = ip.segments();
    let depuis = |haut: u16, bas: u16| Ipv4Addr::from((u32::from(haut) << 16) | u32::from(bas));
    if let Some(v4) = ip.to_ipv4_mapped() {
        return Some(v4);
    }
    match s {
        [0, 0, 0, 0, 0, 0, haut, bas] if haut != 0 || bas > 1 => Some(depuis(haut, bas)),
        [0x64, 0xff9b, 0, 0, 0, 0, haut, bas] => Some(depuis(haut, bas)),
        [0x2002, haut, bas, ..] => Some(depuis(haut, bas)),
        _ => None,
    }
}

fn ipv4_interdite(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        // 0.0.0.0/8 : « cet ordinateur ».
        || a == 0
        // 100.64.0.0/10 : le réseau partagé des opérateurs (CGNAT).
        || (a == 100 && (64..128).contains(&b))
        // 192.0.0.0/24 : les protocoles de l'IETF.
        || (a == 192 && b == 0 && c == 0)
        // 198.18.0.0/15 : les bancs d'essai.
        || (a == 198 && (b == 18 || b == 19))
        // 240.0.0.0/4 : réservé.
        || a >= 240
}

/// Une adresse IP de cet ordinateur, du réseau de la maison, ou qui ne mène pas à Internet.
pub fn ip_interdite(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => ipv4_interdite(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = ipv4_dans(v6) {
                return ipv4_interdite(v4);
            }
            let premier = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                // fc00::/7 : les adresses uniques locales.
                || (premier & 0xfe00) == 0xfc00
                // fe80::/10 et l'ancien fec0::/10 : le lien local et le site local.
                || (premier & 0xffc0) == 0xfe80
                || (premier & 0xffc0) == 0xfec0
                // 2001:db8::/32 : la documentation.
                || (premier == 0x2001 && v6.segments()[1] == 0x0db8)
        }
    }
}

/// `adresse` peut-elle être demandée ? `permises` : des adresses IP tenues pour publiques (le faux Internet des
/// essais ; vide en vrai). Un nom est revérifié après sa résolution.
pub fn verifier(adresse: &Url, permises: &[IpAddr]) -> Result<(), Refus> {
    if !matches!(adresse.scheme(), "http" | "https") {
        return Err(Refus::Protocole(adresse.scheme().to_string()));
    }
    if !adresse.username().is_empty() || adresse.password().is_some() {
        return Err(Refus::Identifiants);
    }
    let ip = match adresse.host() {
        Some(Host::Ipv4(v4)) => IpAddr::V4(v4),
        Some(Host::Ipv6(v6)) => IpAddr::V6(v6),
        Some(Host::Domain(nom)) => {
            let nom = nom.trim_end_matches('.').to_lowercase();
            return if nom_local(&nom) {
                Err(Refus::NomLocal(nom))
            } else {
                Ok(())
            };
        }
        None => return Err(Refus::NomLocal(String::new())),
    };
    if ip_interdite(ip) && !permises.contains(&ip) {
        Err(Refus::AdresseLocale(ip))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod essais;
