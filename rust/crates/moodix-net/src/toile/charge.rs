//! Une page demandée : les redirections suivies à la main et revérifiées, le corps lu jusqu'à sa taille permise, le
//! défi anti-robot reconnu, l'erreur de réseau ramenée à sa cause (un refus de l'annuaire en premier).

use std::error::Error as _;
use std::io::Read;
use std::net::IpAddr;

use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_TYPE, LOCATION};
use reqwest::{StatusCode, Url};

use super::adresse::{Refus, verifier};
use super::{Demande, Envoi, ErreurWeb, REDIRECTIONS, Reponse};

/// Ce qu'on lit d'une réponse en erreur pour savoir si c'est un défi anti-robot.
const DEBUT_D_ERREUR: usize = 64 * 1024;

pub(super) async fn charger(
    client: &reqwest::Client,
    permises: &[IpAddr],
    demande: &Demande<'_>,
) -> Result<Reponse, ErreurWeb> {
    let mut adresse =
        Url::parse(demande.adresse.trim()).map_err(|erreur| ErreurWeb::AdresseInvalide(erreur.to_string()))?;
    for _ in 0..=REDIRECTIONS {
        verifier(&adresse, permises).map_err(ErreurWeb::Refus)?;
        let mut reponse = client
            .get(adresse.clone())
            .header(ACCEPT, demande.accept)
            .header(ACCEPT_LANGUAGE, "en-US,en;q=0.9")
            .send()
            .await
            .map_err(reseau)?;
        let statut = reponse.status();
        if statut.is_redirection()
            && let Some(vers) = reponse.headers().get(LOCATION)
        {
            adresse = adresse
                .join(&String::from_utf8_lossy(vers.as_bytes()))
                .map_err(|erreur| ErreurWeb::AdresseInvalide(erreur.to_string()))?;
            continue;
        }
        let defi_annonce = reponse
            .headers()
            .get("cf-mitigated")
            .is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"challenge"));
        if !statut.is_success() {
            let debut = lire(&mut reponse, DEBUT_D_ERREUR, false).await?;
            return Err(if defi_annonce || est_un_defi(statut, &debut) {
                ErreurWeb::Defi(statut.as_u16())
            } else {
                ErreurWeb::Statut(statut.as_u16())
            });
        }
        if defi_annonce {
            return Err(ErreurWeb::Defi(statut.as_u16()));
        }
        let (type_contenu, jeu) = type_de(&reponse);
        if reponse
            .headers()
            .get(CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok()?.parse::<u64>().ok())
            .is_some_and(|annonce| annonce > demande.max_octets as u64)
        {
            return Err(ErreurWeb::TropGros(demande.max_octets));
        }
        let corps = lire(&mut reponse, demande.max_octets, true).await?;
        let corps = deplier(corps, &reponse, demande.max_octets)?;
        return Ok(Reponse {
            adresse,
            statut: statut.as_u16(),
            type_contenu,
            jeu,
            corps,
        });
    }
    Err(ErreurWeb::TropDeRedirections)
}

/// Un `POST` : une seule demande, jamais redirigée ; un statut qui n'est pas un succès est dit tel quel.
pub(super) async fn envoyer(
    client: &reqwest::Client,
    permises: &[IpAddr],
    envoi: &Envoi<'_>,
) -> Result<Reponse, ErreurWeb> {
    let adresse = Url::parse(envoi.adresse.trim()).map_err(|erreur| ErreurWeb::AdresseInvalide(erreur.to_string()))?;
    verifier(&adresse, permises).map_err(ErreurWeb::Refus)?;
    let mut requete = client
        .post(adresse.clone())
        .header(ACCEPT, envoi.accept)
        .header(CONTENT_TYPE, envoi.content_type);
    for (nom, valeur) in envoi.entetes {
        requete = requete.header(*nom, *valeur);
    }
    let mut reponse = requete.body(envoi.corps.to_vec()).send().await.map_err(reseau)?;
    let statut = reponse.status();
    if !statut.is_success() {
        return Err(ErreurWeb::Statut(statut.as_u16()));
    }
    let (type_contenu, jeu) = type_de(&reponse);
    let corps = lire(&mut reponse, envoi.max_octets, true).await?;
    Ok(Reponse {
        adresse,
        statut: statut.as_u16(),
        type_contenu,
        jeu,
        corps,
    })
}

/// Le corps, jusqu'à `max` octets ; au-delà : trop gros (`strict`), ou simplement coupé.
async fn lire(reponse: &mut reqwest::Response, max: usize, strict: bool) -> Result<Vec<u8>, ErreurWeb> {
    let mut corps = Vec::new();
    while let Some(morceau) = reponse.chunk().await.map_err(reseau)? {
        if corps.len() + morceau.len() > max {
            if strict {
                return Err(ErreurWeb::TropGros(max));
            }
            corps.extend_from_slice(&morceau[..max - corps.len()]);
            break;
        }
        corps.extend_from_slice(&morceau);
    }
    Ok(corps)
}

/// Une page que son site compresse sans qu'on l'ait demandé, dépliée jusqu'à `max` octets.
fn deplier(corps: Vec<u8>, reponse: &reqwest::Response, max: usize) -> Result<Vec<u8>, ErreurWeb> {
    let codage = reponse.headers().get(CONTENT_ENCODING).and_then(|v| v.to_str().ok());
    match codage.unwrap_or_default().trim().to_ascii_lowercase().as_str() {
        "" | "identity" => Ok(corps),
        "gzip" | "x-gzip" => {
            let mut deplie = Vec::new();
            flate2::read::MultiGzDecoder::new(corps.as_slice())
                .take(max as u64 + 1)
                .read_to_end(&mut deplie)
                .map_err(|erreur| ErreurWeb::Reseau(erreur.to_string()))?;
            if deplie.len() > max {
                return Err(ErreurWeb::TropGros(max));
            }
            Ok(deplie)
        }
        autre => Err(ErreurWeb::Reseau(format!("unsupported content encoding: {autre}"))),
    }
}

/// Le type (`text/html`) et le jeu de caractères dits par `Content-Type`.
fn type_de(reponse: &reqwest::Response) -> (String, Option<String>) {
    let dit = reponse
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_lowercase();
    let mut parties = dit.split(';');
    let genre = parties.next().unwrap_or_default().trim().to_string();
    let jeu = parties
        .filter_map(|p| p.trim().strip_prefix("charset="))
        .map(|j| j.trim_matches(|c| c == '"' || c == '\'').to_string())
        .find(|j| !j.is_empty());
    (genre, jeu)
}

/// Une page d'erreur qui demande de prouver qu'on est une personne.
fn est_un_defi(statut: StatusCode, debut: &[u8]) -> bool {
    if !matches!(statut.as_u16(), 403 | 429 | 503) {
        return false;
    }
    let texte = String::from_utf8_lossy(debut).to_lowercase();
    [
        "captcha",
        "cf-challenge",
        "challenge-platform",
        "verify you are human",
        "are you a robot",
    ]
    .iter()
    .any(|signe| texte.contains(signe))
}

/// Une erreur de reqwest ramenée à sa cause : le refus de l'annuaire, sinon la cause la plus profonde.
fn reseau(erreur: reqwest::Error) -> ErreurWeb {
    let mut cause: Option<&(dyn std::error::Error + 'static)> = erreur.source();
    let mut derniere = erreur.to_string();
    while let Some(c) = cause {
        if let Some(refus) = c.downcast_ref::<Refus>() {
            return ErreurWeb::Refus(refus.clone());
        }
        derniere = c.to_string();
        cause = c.source();
    }
    ErreurWeb::Reseau(derniere)
}
