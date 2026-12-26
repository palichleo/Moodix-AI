//! La protection de chaque demande, comme l'ancien serveur la faisait, dans le même ordre :
//! 1. l'hôte (`Host`) est `127.0.0.1:<port>` ou `localhost:<port>` ; sous ce second nom, la page renvoie au premier et
//!    la clé n'est pas donnée (24/12) : `localhost` se lit aussi `::1`, où un autre programme peut écouter sur ce port,
//!    servir sa page, puis se taire ; pour le navigateur, elle et Axolithe sont le même site, et elle lirait la clé ;
//! 2. une origine (`Origin`) donnée est `http://127.0.0.1:<port>` ou `http://localhost:<port>` ;
//! 3. une demande d'un autre site (`Sec-Fetch-Site: cross-site`) est refusée ;
//! 4. sous `/api/`, sauf `GET /api/bootstrap`, la clé de la page (`Authorization: Bearer <jeton>`) ;
//!    et le programme qui demande n'est pas une commande de l'agent (`client`) ;
//! 5. les médias (`/media/`) portent leur clé signée (`?key=`, HMAC-SHA256 du secret des médias), vérifiée par
//!    leur route.
//!
//! Chaque réponse porte les mêmes en-têtes qu'avant (pas de devinette du type, pas de référent, politique de
//! contenu stricte) et `Cache-Control: no-store` quand sa route n'en dit pas d'autre. Une seule route a sa propre politique de
//! contenu : celle qui ouvre une maquette (`routes::apercus`), plus fermée encore.

use axolithe_core::{Code, Probleme};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use hmac::{Hmac, Mac};
use sha2::Sha256;

use crate::client::Demandeur;
use crate::etat::Etat;
use crate::reponse::Erreur;

pub const POLITIQUE_CONTENU: &str = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; \
media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

/// Deux textes égaux, comparés en un temps qui ne dépend pas de l'endroit où ils diffèrent.
pub fn egaux(un: &[u8], autre: &[u8]) -> bool {
    un.len() == autre.len()
        && un
            .iter()
            .zip(autre)
            .fold(0u8, |difference, (a, b)| difference | (a ^ b))
            == 0
}

/// La clé de l'adresse d'un média : HMAC-SHA256(secret, `id/partie`), en hexadécimal (`mediaKey` de server.mjs).
pub fn cle_media(secret: &[u8; 32], id: &str, partie: &str) -> String {
    // Une clé HMAC de 32 octets est toujours acceptée.
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(secret) else {
        return String::new();
    };
    mac.update(id.as_bytes());
    mac.update(b"/");
    mac.update(partie.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// La clé `?key=` d'une adresse de média est la bonne (64 chiffres hexadécimaux, comparés en temps constant).
pub fn cle_media_valide(secret: &[u8; 32], donnee: &str, id: &str, partie: &str) -> Result<(), Probleme> {
    let attendue = cle_media(secret, id, partie);
    let forme = donnee.len() == 64
        && donnee
            .bytes()
            .all(|octet| octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet));
    if forme && egaux(donnee.as_bytes(), attendue.as_bytes()) {
        Ok(())
    } else {
        Err(Probleme::new(Code::AccesRefuse))
    }
}

fn entete(entetes: &HeaderMap, nom: header::HeaderName) -> Option<&str> {
    entetes.get(nom).and_then(|valeur| valeur.to_str().ok())
}

/// Ce qui refuse la demande avant sa route, ou rien.
fn refus(etat: &Etat, requete: &Request) -> Option<Probleme> {
    let entetes = requete.headers();
    let port = etat.port;
    let hote = entete(entetes, header::HOST).unwrap_or_default();
    if hote != format!("127.0.0.1:{port}") && hote != format!("localhost:{port}") {
        return Some(Probleme::new(Code::HoteRefuse));
    }
    if let Some(origine) = entetes.get(header::ORIGIN) {
        let origine = origine.to_str().unwrap_or_default();
        if origine != format!("http://127.0.0.1:{port}") && origine != format!("http://localhost:{port}") {
            return Some(Probleme::new(Code::OrigineRefusee));
        }
    }
    if entete(entetes, header::HeaderName::from_static("sec-fetch-site")) == Some("cross-site") {
        return Some(Probleme::new(Code::RequeteExterneRefusee));
    }
    let chemin = requete.uri().path();
    let libre = requete.method() == Method::GET && chemin == "/api/bootstrap";
    if chemin == "/api/bootstrap" && hote.starts_with("localhost") {
        return Some(Probleme::new(Code::HoteRefuse));
    }
    if chemin.starts_with("/api/") && !libre {
        let donnee = entete(entetes, header::AUTHORIZATION).unwrap_or_default();
        let attendue = format!("Bearer {}", etat.jeton);
        if !egaux(donnee.as_bytes(), attendue.as_bytes()) {
            return Some(Probleme::new(Code::AccesRefuseRecharger));
        }
    }
    None
}

/// La page demandée au nom de `localhost` s'ouvre à `127.0.0.1`, comme Axolithe l'ouvre lui-même.
fn renvoi(etat: &Etat, requete: &Request) -> Option<Response> {
    let par_localhost = entete(requete.headers(), header::HOST).is_some_and(|hote| hote.starts_with("localhost"));
    if !par_localhost || requete.uri().path() != "/" {
        return None;
    }
    let question = requete.uri().query().map(|question| format!("?{question}"));
    let vers = format!("http://127.0.0.1:{}/{}", etat.port, question.unwrap_or_default());
    Some(Redirect::temporary(&vers).into_response())
}

/// Le garde de toutes les demandes : leurs refus, puis les en-têtes de toutes les réponses.
pub async fn garde(State(etat): State<Etat>, requete: Request, suivant: Next) -> Response {
    let mut refusee = refus(&etat, &requete);
    if refusee.is_none()
        && let Some(demandeur) = Demandeur::de(&requete)
    {
        refusee = demandeur.refus().await;
    }
    let mut reponse = match (refusee, renvoi(&etat, &requete)) {
        (Some(probleme), _) => Erreur(probleme).into_response(),
        (None, Some(renvoi)) => renvoi,
        (None, None) => suivant.run(requete).await,
    };
    let entetes = reponse.headers_mut();
    entetes.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    entetes.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    if !entetes.contains_key(header::CONTENT_SECURITY_POLICY) {
        entetes.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(POLITIQUE_CONTENU),
        );
    }
    if !entetes.contains_key(header::CACHE_CONTROL) {
        entetes.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    reponse
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_cle_d_un_media_est_celle_de_l_ancien_serveur() {
        // Calculée par Node : createHmac('sha256', Buffer.alloc(32, 7)).update('a/b' + '/' + 'thumb').digest('hex').
        let secret = [7u8; 32];
        assert_eq!(
            cle_media(&secret, "a/b", "thumb"),
            "cea91b28dbc42dd4706250b52ce28f1b7808cda386dd662f9efc0d3260fef46a"
        );
        assert!(cle_media_valide(&secret, &cle_media(&secret, "a/b", "thumb"), "a/b", "thumb").is_ok());
        assert!(cle_media_valide(&secret, &cle_media(&secret, "a/b", "film"), "a/b", "thumb").is_err());
        assert!(cle_media_valide(&secret, "abc", "a/b", "thumb").is_err());
    }

    #[test]
    fn la_comparaison_tient_compte_de_tout() {
        assert!(egaux(b"abc", b"abc"));
        assert!(!egaux(b"abc", b"abd"));
        assert!(!egaux(b"abc", b"abcd"));
    }
}
