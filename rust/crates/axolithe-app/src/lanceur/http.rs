//! Une demande au serveur d'Axolithe, sur cet ordinateur seulement, sans bibliothèque HTTP : la fenêtre et le
//! lanceur n'en font que quelques-unes, toutes courtes, sauf le flux du contrôle (`Flux`).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::time::Duration;

/// Une connexion acceptée par un serveur de cet ordinateur l'est aussitôt : au-delà, rien n'écoute (Windows, lui,
/// peut mettre une seconde à le dire).
pub const SONDE: Duration = Duration::from_millis(150);

fn adresse(port: u16) -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], port))
}

/// Quelque chose écoute sur ce port : une connexion, rien de plus.
pub fn ecoute(port: u16) -> bool {
    TcpStream::connect_timeout(&adresse(port), SONDE).is_ok()
}

/// Une réponse : son statut et son corps.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reponse {
    pub statut: u16,
    pub corps: String,
}

/// Ce qui empêche une réponse.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Silence {
    /// Rien n'écoute.
    Personne,
    /// Quelque chose écoute mais n'a pas répondu à temps.
    Muet,
}

fn demander(port: u16, requete: &str, attente: Duration) -> Result<Reponse, Silence> {
    let mut flux =
        TcpStream::connect_timeout(&adresse(port), Duration::from_millis(800)).map_err(|_| Silence::Personne)?;
    flux.set_read_timeout(Some(attente)).map_err(|_| Silence::Muet)?;
    flux.write_all(requete.as_bytes()).map_err(|_| Silence::Muet)?;
    let mut octets = Vec::new();
    if let Err(erreur) = flux.read_to_end(&mut octets) {
        // Rien reçu à temps : muet. Une connexion coupée après une réponse entière la laisse lire.
        if octets.is_empty()
            || matches!(
                erreur.kind(),
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
            )
        {
            return Err(Silence::Muet);
        }
    }
    let texte = String::from_utf8_lossy(&octets);
    let (tete, corps) = texte.split_once("\r\n\r\n").ok_or(Silence::Muet)?;
    let statut = tete
        .split_whitespace()
        .nth(1)
        .and_then(|statut| statut.parse().ok())
        .ok_or(Silence::Muet)?;
    let corps = if tete.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        morceaux(corps)
    } else {
        corps.to_string()
    };
    Ok(Reponse { statut, corps })
}

/// Une réponse envoyée par morceaux : leur taille en hexadécimal, puis leur contenu.
fn morceaux(corps: &str) -> String {
    let (mut reste, mut entier) = (corps, String::new());
    while let Some((taille, apres)) = reste.split_once("\r\n") {
        let Ok(longueur) = usize::from_str_radix(taille.trim(), 16) else {
            break;
        };
        if longueur == 0 || apres.len() < longueur {
            break;
        }
        entier.push_str(&apres[..longueur]);
        reste = apres[longueur..].trim_start_matches("\r\n");
    }
    entier
}

fn autorisation(jeton: Option<&str>) -> String {
    jeton
        .map(|jeton| format!("Authorization: Bearer {jeton}\r\n"))
        .unwrap_or_default()
}

pub fn get(port: u16, chemin: &str, jeton: Option<&str>, attente: Duration) -> Result<Reponse, Silence> {
    let autorisation = autorisation(jeton);
    demander(
        port,
        &format!("GET {chemin} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{autorisation}Connection: close\r\n\r\n"),
        attente,
    )
}

pub fn post(port: u16, chemin: &str, jeton: &str, corps: &str, attente: Duration) -> Result<Reponse, Silence> {
    let longueur = corps.len();
    demander(
        port,
        &format!(
            "POST {chemin} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {jeton}\r\n\
             Content-Type: application/json\r\nContent-Length: {longueur}\r\nConnection: close\r\n\r\n{corps}"
        ),
        attente,
    )
}

/// Un flux ouvert (`GET /api/lifecycle`), lu ligne par ligne au fil de ses morceaux.
pub struct Flux {
    lecteur: BufReader<TcpStream>,
    poignee: TcpStream,
    tampon: String,
    par_morceaux: bool,
    reste_du_morceau: usize,
}

impl Flux {
    /// Ouvre le flux ; son statut s'il n'est pas 200.
    pub fn ouvrir(port: u16, chemin: &str, jeton: &str, attente: Duration) -> Result<Flux, Result<u16, Silence>> {
        let mut flux = TcpStream::connect_timeout(&adresse(port), Duration::from_millis(800))
            .map_err(|_| Err(Silence::Personne))?;
        flux.set_read_timeout(Some(attente)).map_err(|_| Err(Silence::Muet))?;
        let requete =
            format!("GET {chemin} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {jeton}\r\n\r\n");
        flux.write_all(requete.as_bytes()).map_err(|_| Err(Silence::Muet))?;
        let poignee = flux.try_clone().map_err(|_| Err(Silence::Muet))?;
        let mut lecteur = BufReader::new(flux);
        let mut ligne = String::new();
        lecteur.read_line(&mut ligne).map_err(|_| Err(Silence::Muet))?;
        let statut: u16 = ligne
            .split_whitespace()
            .nth(1)
            .and_then(|statut| statut.parse().ok())
            .ok_or(Err(Silence::Muet))?;
        let mut par_morceaux = false;
        loop {
            ligne.clear();
            if lecteur.read_line(&mut ligne).map_err(|_| Err(Silence::Muet))? == 0 {
                return Err(Err(Silence::Muet));
            }
            if ligne == "\r\n" {
                break;
            }
            par_morceaux |= ligne.to_ascii_lowercase().starts_with("transfer-encoding: chunked");
        }
        if statut != 200 {
            return Err(Ok(statut));
        }
        Ok(Flux {
            lecteur,
            poignee,
            tampon: String::new(),
            par_morceaux,
            reste_du_morceau: 0,
        })
    }

    /// Ce qui coupe le flux depuis un autre fil (la fenêtre qui se ferme).
    pub fn coupure(&self) -> Option<TcpStream> {
        self.poignee.try_clone().ok()
    }

    /// La ligne suivante, sans son retour ; rien à la fin du flux, à sa coupure ou au bout de l'attente.
    pub fn ligne(&mut self) -> Option<String> {
        loop {
            if let Some(fin) = self.tampon.find('\n') {
                let ligne = self.tampon[..fin].trim_end_matches('\r').to_string();
                self.tampon.drain(..=fin);
                return Some(ligne);
            }
            if self.tampon.len() > 4096 {
                return None;
            }
            if !self.par_morceaux {
                let mut ligne = String::new();
                if self.lecteur.read_line(&mut ligne).ok()? == 0 {
                    return None;
                }
                self.tampon.push_str(&ligne);
                continue;
            }
            if self.reste_du_morceau == 0 {
                let mut taille = String::new();
                if self.lecteur.read_line(&mut taille).ok()? == 0 {
                    return None;
                }
                if taille.trim().is_empty() {
                    continue;
                }
                self.reste_du_morceau = usize::from_str_radix(taille.trim(), 16).ok()?;
                if self.reste_du_morceau == 0 {
                    return None;
                }
            }
            let mut octets = vec![0u8; self.reste_du_morceau];
            self.lecteur.read_exact(&mut octets).ok()?;
            self.reste_du_morceau = 0;
            self.tampon.push_str(&String::from_utf8_lossy(&octets));
        }
    }
}

impl Drop for Flux {
    fn drop(&mut self) {
        let _ = self.poignee.shutdown(Shutdown::Both);
    }
}
