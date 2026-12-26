//! L'adresse qu'un programme annonce (« Local: http://localhost:5173/ »), pour l'ouvrir : sur cet ordinateur seulement.

use std::sync::LazyLock;

use regex::Regex;
use url::{Host, Url};

/// Une adresse plus longue n'en est pas une à montrer.
const ADRESSE_MAX: usize = 300;

/// La première adresse de cet ordinateur que dit `texte`, sauf au port `sauf` (celui d'Axolithe : un programme qui s'y
/// annonce, sur `::1`, voudrait passer pour lui).
pub(super) fn annoncee(texte: &str, sauf: u16) -> Option<String> {
    static ADRESSE: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r#"(?i)\bhttps?://[^\s"'`<>|\\^{}\u{2500}-\u{259f}]+"#).ok());
    ADRESSE
        .as_ref()?
        .find_iter(texte)
        .find_map(|trouvee| d_ici(trouvee.as_str(), sauf))
}

fn d_ici(ecrite: &str, sauf: u16) -> Option<String> {
    // La ponctuation d'une phrase ; une parenthèse fermante aussi, jamais ouverte dans une adresse locale.
    let ecrite = ecrite.trim_end_matches(['.', ',', ';', ':', '!', '?', ')', ']', '*', '…']);
    let ecrite = if ecrite.matches('[').count() > ecrite.matches(']').count() {
        // « http://[::1] » : le crochet fait partie de l'adresse.
        format!("{ecrite}]")
    } else {
        ecrite.to_owned()
    };
    if ecrite.len() > ADRESSE_MAX {
        return None;
    }
    let mut adresse = Url::parse(&ecrite).ok()?;
    if !adresse.username().is_empty() || adresse.password().is_some() || adresse.port_or_known_default() == Some(sauf) {
        return None;
    }
    let partout = match adresse.host()? {
        Host::Domain("localhost") => false,
        Host::Ipv4(ip) if ip.is_loopback() => false,
        Host::Ipv6(ip) if ip.is_loopback() => false,
        // Ouvert à toute la maison, il répond ici aussi ; ce nom-là, lui, ne s'ouvre pas dans un navigateur.
        Host::Ipv4(ip) if ip.is_unspecified() => true,
        Host::Ipv6(ip) if ip.is_unspecified() => true,
        Host::Domain(_) | Host::Ipv4(_) | Host::Ipv6(_) => return None,
    };
    if partout {
        adresse.set_host(Some("localhost")).ok()?;
    }
    Some(adresse.to_string())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn l_adresse_annoncee_est_celle_de_cet_ordinateur() {
        for (dit, attendue) in [
            (
                "  ➜  Local:   http://localhost:5173/\n  ➜  Network: http://192.168.1.5:5173/",
                Some("http://localhost:5173/"),
            ),
            (
                "  - Network: http://192.168.1.5:3000\n  - Local: http://localhost:3000",
                Some("http://localhost:3000/"),
            ),
            (
                "Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...",
                Some("http://localhost:8000/"),
            ),
            (
                "Serving HTTP on :: port 8000 (http://[::]:8000/) ...",
                Some("http://localhost:8000/"),
            ),
            ("Running on http://127.0.0.1:5000.", Some("http://127.0.0.1:5000/")),
            ("à http://[::1]:4173", Some("http://[::1]:4173/")),
            (
                "http://localhost:8888/tree?token=ab12",
                Some("http://localhost:8888/tree?token=ab12"),
            ),
            ("Ouvert : HTTPS://LOCALHOST:8443/a", Some("https://localhost:8443/a")),
            ("│ http://localhost:6006/│", Some("http://localhost:6006/")),
            // Ailleurs, ou qui ne fait que lui ressembler.
            ("https://vite.dev", None),
            ("http://localhost.exemple.test:80/", None),
            ("http://localhost@exemple.test/", None),
            ("http://192.168.1.5:3000", None),
            ("port 3000", None),
            // Axolithe lui-même.
            ("http://localhost:8787/", None),
            (
                "http://[::1]:8787/ puis http://localhost:3000",
                Some("http://localhost:3000/"),
            ),
        ] {
            assert_eq!(annoncee(dit, 8787).as_deref(), attendue, "{dit}");
        }
        assert_eq!(annoncee(&format!("http://localhost:1/{}", "a".repeat(400)), 8787), None);
    }
}
