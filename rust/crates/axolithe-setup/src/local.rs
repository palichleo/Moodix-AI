//! Parler au serveur d'Axolithe sur cet ordinateur (127.0.0.1), sans bibliothèque HTTP : le lanceur reste petit.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use serde_json::Value;

/// Une réponse entière.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reponse {
    pub statut: u16,
    pub corps: String,
}

/// Le port répond-il ?
pub fn repond(port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(300)).is_ok()
}

/// `methode chemin` sur 127.0.0.1 ; `None` : personne, ou pas de réponse lisible en `attente`.
pub fn demander(
    port: u16,
    methode: &str,
    chemin: &str,
    jeton: Option<&str>,
    corps: &str,
    attente: Duration,
) -> Option<Reponse> {
    let mut flux =
        TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(2)).ok()?;
    flux.set_read_timeout(Some(attente)).ok()?;
    let autorisation = jeton
        .map(|j| format!("Authorization: Bearer {j}\r\n"))
        .unwrap_or_default();
    // D'un seul envoi : le serveur lit la demande entière.
    let demande = format!(
        "{methode} {chemin} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\n{autorisation}\
         Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{corps}",
        corps.len()
    );
    flux.write_all(demande.as_bytes()).ok()?;
    let mut reponse = Vec::new();
    flux.take(4 << 20).read_to_end(&mut reponse).ok()?;
    lire(&String::from_utf8_lossy(&reponse))
}

fn lire(texte: &str) -> Option<Reponse> {
    let (entetes, corps) = texte.split_once("\r\n\r\n")?;
    let statut = entetes.split(' ').nth(1)?.parse().ok()?;
    let corps = if entetes.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        dechunker(corps)?
    } else {
        corps.to_string()
    };
    Some(Reponse { statut, corps })
}

/// `GET /api/bootstrap?brief=1` : ce qu'Axolithe dit de lui.
pub fn bootstrap(port: u16) -> Option<Value> {
    let reponse = demander(port, "GET", "/api/bootstrap?brief=1", None, "", Duration::from_secs(5))?;
    (reponse.statut == 200)
        .then(|| serde_json::from_str(&reponse.corps).ok())
        .flatten()
}

fn dechunker(mut reste: &str) -> Option<String> {
    let mut corps = String::new();
    loop {
        let (taille, apres) = reste.split_once("\r\n")?;
        let taille = usize::from_str_radix(taille.split(';').next()?.trim(), 16).ok()?;
        if taille == 0 {
            return Some(corps);
        }
        corps.push_str(apres.get(..taille)?);
        reste = apres.get(taille + 2..)?;
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_corps_en_morceaux_se_relit() {
        assert_eq!(
            dechunker("5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n").as_deref(),
            Some("hello world")
        );
        assert_eq!(dechunker("zz\r\n"), None);
    }

    #[test]
    fn une_reponse_se_lit_avec_son_statut() {
        let lue = lire("HTTP/1.1 202 Accepted\r\nContent-Length: 2\r\n\r\n{}").unwrap();
        assert_eq!((lue.statut, lue.corps.as_str()), (202, "{}"));
        assert_eq!(lire("n'importe quoi"), None);
    }
}
