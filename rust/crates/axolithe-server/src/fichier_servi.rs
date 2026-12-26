//! Un fichier des données servi à la page (lib/resource-media.mjs `sendResourceMedia`) : en entier, ou la partie
//! qu'elle demande (`Range: bytes=…`, pour qu'une vidéo se lise d'où l'on veut), lu au fil de l'envoi.

use std::io::SeekFrom;
use std::path::Path;

use axolithe_core::Probleme;
use axum::body::Body;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::Response;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

/// La partie demandée d'un fichier de `taille` octets : `(debut, fin)` comprise, rien pour le fichier entier, ou
/// un refus (416).
fn partie(entetes: &HeaderMap, taille: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(demande) = entetes.get(header::RANGE) else {
        return Ok(None);
    };
    let demande = demande.to_str().map_err(|_| ())?;
    let (debut, fin) = demande
        .strip_prefix("bytes=")
        .and_then(|reste| reste.split_once('-'))
        .ok_or(())?;
    let chiffres = |texte: &str| texte.bytes().all(|octet| octet.is_ascii_digit());
    if !chiffres(debut) || !chiffres(fin) || (debut.is_empty() && fin.is_empty()) {
        return Err(());
    }
    // Des nombres trop grands pour être exacts sont refusés, comme `Number.isSafeInteger` le faisait.
    let nombre = |texte: &str| texte.parse::<u64>().ok().filter(|n| *n < (1 << 53)).ok_or(());
    let derniere = taille.checked_sub(1).ok_or(())?;
    let (debut, fin) = if debut.is_empty() {
        (taille.saturating_sub(nombre(fin)?), derniere)
    } else if fin.is_empty() {
        (nombre(debut)?, derniere)
    } else {
        (nombre(debut)?, derniere.min(nombre(fin)?))
    };
    if debut > fin || debut >= taille {
        return Err(());
    }
    Ok(Some((debut, fin)))
}

/// Le fichier `chemin`, de type `mime`.
pub async fn servir(chemin: &Path, mime: &str, entetes: &HeaderMap) -> Result<Response, Probleme> {
    let mut fichier = tokio::fs::File::open(chemin).await.map_err(Probleme::interne)?;
    let taille = fichier.metadata().await.map_err(Probleme::interne)?.len();
    let mut reponse = Response::new(Body::empty());
    let (debut, fin) = match partie(entetes, taille) {
        Ok(Some(partie)) => {
            *reponse.status_mut() = StatusCode::PARTIAL_CONTENT;
            partie
        }
        Ok(None) => (0, taille.saturating_sub(1)),
        Err(()) => {
            *reponse.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            let etendue = HeaderValue::from_str(&format!("bytes */{taille}")).map_err(Probleme::interne)?;
            reponse.headers_mut().insert(header::CONTENT_RANGE, etendue);
            return Ok(reponse);
        }
    };
    let longueur = if taille == 0 { 0 } else { fin - debut + 1 };
    let entetes_reponse = reponse.headers_mut();
    entetes_reponse.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime).map_err(Probleme::interne)?,
    );
    entetes_reponse.insert(header::CONTENT_LENGTH, HeaderValue::from(longueur));
    entetes_reponse.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if reponse.status() == StatusCode::PARTIAL_CONTENT {
        let etendue = HeaderValue::from_str(&format!("bytes {debut}-{fin}/{taille}")).map_err(Probleme::interne)?;
        reponse.headers_mut().insert(header::CONTENT_RANGE, etendue);
    }
    fichier.seek(SeekFrom::Start(debut)).await.map_err(Probleme::interne)?;
    *reponse.body_mut() = Body::from_stream(ReaderStream::new(fichier.take(longueur)));
    Ok(reponse)
}

/// La clé `?key=` d'une adresse de média.
pub fn cle_donnee(requete: Option<&str>) -> &str {
    requete
        .unwrap_or_default()
        .split('&')
        .find_map(|paire| paire.strip_prefix("key="))
        .unwrap_or_default()
}

#[cfg(test)]
mod essais {
    use super::*;

    fn demande(etendue: &str) -> HeaderMap {
        let mut entetes = HeaderMap::new();
        entetes.insert(header::RANGE, HeaderValue::from_str(etendue).unwrap());
        entetes
    }

    #[test]
    fn une_partie_se_lit_comme_avant() {
        assert_eq!(partie(&HeaderMap::new(), 10), Ok(None));
        assert_eq!(partie(&demande("bytes=1-4"), 10), Ok(Some((1, 4))));
        assert_eq!(partie(&demande("bytes=5-"), 10), Ok(Some((5, 9))));
        assert_eq!(partie(&demande("bytes=-3"), 10), Ok(Some((7, 9))));
        assert_eq!(partie(&demande("bytes=-30"), 10), Ok(Some((0, 9))));
        assert_eq!(partie(&demande("bytes=2-99"), 10), Ok(Some((2, 9))));
        for refusee in [
            "bytes=9999-",
            "bytes=-",
            "bytes=4-1",
            "octets=1-2",
            "bytes=a-1",
            "bytes=1-2,4-5",
        ] {
            assert_eq!(partie(&demande(refusee), 10), Err(()), "{refusee}");
        }
        assert_eq!(cle_donnee(Some("v=1&key=abc")), "abc");
        assert_eq!(cle_donnee(None), "");
    }
}
