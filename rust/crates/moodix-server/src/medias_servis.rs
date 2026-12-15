//! Un fichier servi tel quel (lib/resource-media.mjs `sendResourceMedia`) : entier ou par plages d'octets
//! (`Range: bytes=…`, 206 ; une plage impossible : 416), `HEAD` sans corps, lu en morceaux. Les originaux des
//! prises se gardent pour de bon dans le navigateur (`immuable`), sauf dans la minute qui suit leur écriture.

use std::path::Path;
use std::time::{Duration, SystemTime};

use axum::body::Body;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::Response;
use bytes::Bytes;
use futures_util::stream;
use moodix_core::Probleme;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

/// Ce que dit `Cache-Control` d'un original de prise (adresse qui ne change jamais de contenu).
const IMMUABLE: &str = "private, max-age=31536000, immutable";
const MORCEAU: usize = 256 * 1024;

/// La plage demandée d'un fichier de `taille` octets : `Ok(None)` le fichier entier, `Err(())` une plage
/// impossible (416).
fn plage(entetes: &HeaderMap, taille: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(demande) = entetes.get(header::RANGE) else {
        return Ok(None);
    };
    let demande = demande.to_str().map_err(|_| ())?;
    let reste = demande.strip_prefix("bytes=").ok_or(())?;
    let (debut, fin) = reste.split_once('-').ok_or(())?;
    let chiffres = |texte: &str| texte.bytes().all(|octet| octet.is_ascii_digit());
    if !chiffres(debut) || !chiffres(fin) || (debut.is_empty() && fin.is_empty()) {
        return Err(());
    }
    let nombre = |texte: &str| texte.parse::<u64>().map_err(|_| ());
    let mut de = 0;
    let mut a = taille.saturating_sub(1);
    if debut.is_empty() {
        de = taille.saturating_sub(nombre(fin)?);
    } else {
        de = de.max(nombre(debut)?);
        if !fin.is_empty() {
            a = a.min(nombre(fin)?);
        }
    }
    if taille == 0 || de > a || de >= taille {
        return Err(());
    }
    Ok(Some((de, a)))
}

/// Sert le fichier `chemin` (déjà vérifié par son domaine), de type `mime`.
pub async fn servir(
    methode: &Method,
    entetes: &HeaderMap,
    chemin: &Path,
    mime: &str,
    immuable: bool,
) -> Result<Response, Probleme> {
    let mut fichier = tokio::fs::File::open(chemin).await.map_err(Probleme::interne)?;
    let info = fichier.metadata().await.map_err(Probleme::interne)?;
    let taille = info.len();
    let (statut, de, a) = match plage(entetes, taille) {
        Ok(None) => (StatusCode::OK, 0, taille.saturating_sub(1)),
        Ok(Some((de, a))) => (StatusCode::PARTIAL_CONTENT, de, a),
        Err(()) => {
            let mut reponse = Response::new(Body::empty());
            *reponse.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            if let Ok(valeur) = HeaderValue::from_str(&format!("bytes */{taille}")) {
                reponse.headers_mut().insert(header::CONTENT_RANGE, valeur);
            }
            return Ok(reponse);
        }
    };
    let longueur = if taille == 0 { 0 } else { a - de + 1 };
    // Pas dans la minute qui suit son écriture : sa fiche y entre juste après la création.
    let pose = info
        .modified()
        .ok()
        .and_then(|quand| SystemTime::now().duration_since(quand).ok())
        .is_some_and(|age| age > Duration::from_secs(60));
    let corps = if methode == Method::HEAD || longueur == 0 {
        Body::empty()
    } else {
        fichier
            .seek(std::io::SeekFrom::Start(de))
            .await
            .map_err(Probleme::interne)?;
        let flux = stream::unfold((fichier, longueur), |(mut fichier, reste)| async move {
            if reste == 0 {
                return None;
            }
            let voulu = usize::try_from(reste).unwrap_or(MORCEAU).min(MORCEAU);
            let mut morceau = vec![0u8; voulu];
            match fichier.read(&mut morceau).await {
                Ok(0) => None,
                Ok(lu) => {
                    morceau.truncate(lu);
                    Some((
                        Ok::<Bytes, std::io::Error>(Bytes::from(morceau)),
                        (fichier, reste - lu as u64),
                    ))
                }
                Err(erreur) => Some((Err(erreur), (fichier, 0))),
            }
        });
        Body::from_stream(flux)
    };
    let mut reponse = Response::new(corps);
    *reponse.status_mut() = statut;
    let entetes = reponse.headers_mut();
    if let Ok(valeur) = HeaderValue::from_str(mime) {
        entetes.insert(header::CONTENT_TYPE, valeur);
    }
    entetes.insert(header::CONTENT_LENGTH, HeaderValue::from(longueur));
    entetes.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if statut == StatusCode::PARTIAL_CONTENT
        && let Ok(valeur) = HeaderValue::from_str(&format!("bytes {de}-{a}/{taille}"))
    {
        entetes.insert(header::CONTENT_RANGE, valeur);
    }
    if immuable && pose {
        entetes.insert(header::CACHE_CONTROL, HeaderValue::from_static(IMMUABLE));
    }
    Ok(reponse)
}

/// Des octets déjà lus, servis entiers (la couverture d'une conversation).
pub fn octets(methode: &Method, contenu: Vec<u8>, mime: &str) -> Response {
    let longueur = contenu.len();
    let mut reponse = Response::new(if methode == Method::HEAD {
        Body::empty()
    } else {
        Body::from(contenu)
    });
    if let Ok(valeur) = HeaderValue::from_str(mime) {
        reponse.headers_mut().insert(header::CONTENT_TYPE, valeur);
    }
    reponse
        .headers_mut()
        .insert(header::CONTENT_LENGTH, HeaderValue::from(longueur));
    reponse
}

#[cfg(test)]
mod essais {
    use super::*;

    fn avec(valeur: &str) -> HeaderMap {
        let mut entetes = HeaderMap::new();
        entetes.insert(header::RANGE, HeaderValue::from_str(valeur).unwrap());
        entetes
    }

    #[test]
    fn les_plages_se_lisent_comme_avant() {
        assert_eq!(plage(&HeaderMap::new(), 10), Ok(None));
        assert_eq!(plage(&avec("bytes=2-5"), 10), Ok(Some((2, 5))));
        assert_eq!(plage(&avec("bytes=2-"), 10), Ok(Some((2, 9))));
        assert_eq!(plage(&avec("bytes=-3"), 10), Ok(Some((7, 9))));
        assert_eq!(plage(&avec("bytes=5-100"), 10), Ok(Some((5, 9))));
        assert_eq!(plage(&avec("bytes=-"), 10), Err(()));
        assert_eq!(plage(&avec("bytes=10-"), 10), Err(()));
        assert_eq!(plage(&avec("bytes=6-2"), 10), Err(()));
        assert_eq!(plage(&avec("octets=1-2"), 10), Err(()));
        assert_eq!(plage(&avec("bytes=1-2,4-5"), 10), Err(()));
    }
}
