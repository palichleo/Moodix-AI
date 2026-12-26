//! Ce que les fournisseurs partagent pour parler au réseau : l'échec d'un service dit à l'utilisateur
//! (`networkFailure`), l'envoi qu'un arrêt coupe aussitôt, le temps donné, et la lecture d'un flux
//! `text/event-stream` par blocs entiers, un caractère accentué coupé entre deux paquets compris.

use std::error::Error as _;
use std::future::Future;
use std::io;
use std::pin::Pin;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use bytes::Bytes;
use futures_util::{Stream, StreamExt};

use super::Echec;

/// Le temps donné à une demande qui doit répondre vite (une liste de modèles, un essai, une connexion).
pub const TRENTE_SECONDES: Duration = Duration::from_secs(30);

/// Un service hors d'atteinte, dit en clair : pas de réseau, une adresse fausse, un serveur pas démarré.
/// Le journal garde sa cause sans l'adresse entière, où un service peut vouloir une clé.
pub fn echec_reseau(erreur: reqwest::Error, hote: &str) -> Probleme {
    let erreur = erreur.without_url();
    let code = if erreur.is_timeout() {
        Code::DistantLent
    } else if refusee(&erreur) {
        Code::DistantNeRepondPas
    } else if introuvable(&erreur) {
        Code::DistantIntrouvable
    } else if certificat_refuse(&erreur) {
        Code::DistantCertificatRefuse
    } else {
        Code::DistantSansReponse
    };
    Probleme::new(code).avec("hote", hote).cause(erreur)
}

/// Trop lent : le temps donné est passé.
pub fn lent(hote: &str) -> Probleme {
    Probleme::new(Code::DistantLent).avec("hote", hote)
}

/// La connexion refusée ou fermée par l'autre bout (`ECONNREFUSED`, `ECONNRESET`).
fn refusee(erreur: &reqwest::Error) -> bool {
    let mut cause = erreur.source();
    while let Some(sienne) = cause {
        if let Some(io) = sienne.downcast_ref::<io::Error>()
            && matches!(
                io.kind(),
                io::ErrorKind::ConnectionRefused | io::ErrorKind::ConnectionReset | io::ErrorKind::ConnectionAborted
            )
        {
            return true;
        }
        cause = sienne.source();
    }
    false
}

/// Le nom de l'hôte ne se résout pas (`ENOTFOUND`, `EAI_AGAIN`).
fn introuvable(erreur: &reqwest::Error) -> bool {
    let mut cause: Option<&dyn std::error::Error> = Some(erreur);
    while let Some(sienne) = cause {
        let dit = sienne.to_string().to_lowercase();
        if dit.contains("dns error") || dit.contains("failed to lookup") || dit.contains("no such host") {
            return true;
        }
        cause = sienne.source();
    }
    false
}

/// Le certificat du serveur n'est pas accepté : périmé, d'un autre nom, signé par un inconnu (rustls,
/// `Error::InvalidCertificate`).
fn certificat_refuse(erreur: &(dyn std::error::Error + 'static)) -> bool {
    let mut cause = Some(erreur);
    while let Some(sienne) = cause {
        if sienne.to_string().contains("invalid peer certificate") {
            return true;
        }
        cause = sienne.source();
    }
    false
}

/// `travail`, coupé net par l'arrêt de l'utilisateur, et par le temps donné s'il y en a un (dit « ne répond pas à
/// temps », jamais comme un arrêt).
pub async fn borne<T>(
    travail: impl Future<Output = Result<T, Echec>>,
    annulation: &Annulation,
    delai: Option<Duration>,
    hote: &str,
) -> Result<T, Echec> {
    let travail = async {
        match delai {
            Some(delai) => tokio::time::timeout(delai, travail)
                .await
                .unwrap_or_else(|_| Err(Echec::dit(lent(hote)))),
            None => travail.await,
        }
    };
    tokio::select! {
        biased;
        () = annulation.annulee() => Err(Echec::Arrete),
        fait = travail => fait,
    }
}

/// Envoie la demande et attend ses en-têtes ; un échec du réseau dit en clair.
pub async fn envoyer(requete: reqwest::RequestBuilder, hote: &str) -> Result<reqwest::Response, Echec> {
    requete
        .send()
        .await
        .map_err(|erreur| Echec::dit(echec_reseau(erreur, hote)))
}

/// Le corps entier d'une réponse, en texte (`response.text()`, illisible : vide).
pub async fn texte(reponse: reqwest::Response) -> String {
    match reponse.bytes().await {
        Ok(octets) => String::from_utf8_lossy(&octets).into_owned(),
        Err(_) => String::new(),
    }
}

type Octets = Pin<Box<dyn Stream<Item = reqwest::Result<Bytes>> + Send>>;

/// Ce que la lecture d'un flux a trouvé.
pub enum Lu {
    /// Un bloc entier (entre deux lignes vides), décodé.
    Bloc(String),
    /// Le flux est fini ; ce qui restait sans ligne vide après lui.
    Fin(String),
    /// La connexion s'est coupée au milieu.
    Coupe(reqwest::Error),
    /// Un bloc plus grand que permis.
    TropGrand,
}

/// Les blocs d'un `text/event-stream`, séparés par une ligne vide (`\r?\n\r?\n`). Les octets sont gardés tels
/// qu'arrivés jusqu'à la fin d'un bloc : un caractère coupé entre deux paquets se recolle avant d'être décodé.
pub struct LecteurSse {
    flux: Octets,
    tampon: Vec<u8>,
    limite: Option<usize>,
    fini: bool,
}

impl LecteurSse {
    pub fn new(reponse: reqwest::Response, limite: Option<usize>) -> Self {
        LecteurSse {
            flux: Box::pin(reponse.bytes_stream()),
            tampon: Vec::new(),
            limite,
            fini: false,
        }
    }

    /// Des octets déjà là, pour les essais.
    #[cfg(test)]
    pub fn de(paquets: Vec<reqwest::Result<Bytes>>, limite: Option<usize>) -> Self {
        LecteurSse {
            flux: Box::pin(futures_util::stream::iter(paquets)),
            tampon: Vec::new(),
            limite,
            fini: false,
        }
    }

    /// Le bloc suivant.
    pub async fn suivant(&mut self) -> Lu {
        loop {
            if let Some((debut, fin)) = separation(&self.tampon) {
                let bloc = String::from_utf8_lossy(&self.tampon[..debut]).into_owned();
                self.tampon.drain(..fin);
                return Lu::Bloc(bloc);
            }
            if self.limite.is_some_and(|limite| self.tampon.len() > limite) {
                return Lu::TropGrand;
            }
            if self.fini {
                let reste = String::from_utf8_lossy(&self.tampon).into_owned();
                self.tampon.clear();
                return Lu::Fin(reste);
            }
            match self.flux.next().await {
                Some(Ok(paquet)) => self.tampon.extend_from_slice(&paquet),
                Some(Err(erreur)) => return Lu::Coupe(erreur),
                None => self.fini = true,
            }
        }
    }
}

/// La première ligne vide : où le bloc finit, et où le suivant commence.
fn separation(octets: &[u8]) -> Option<(usize, usize)> {
    let mut position = 0;
    while let Some(trouve) = octets[position..].iter().position(|octet| *octet == b'\n') {
        let saut = position + trouve;
        let suite = &octets[saut + 1..];
        let fin = if suite.starts_with(b"\n") {
            Some(saut + 2)
        } else if suite.starts_with(b"\r\n") {
            Some(saut + 3)
        } else {
            None
        };
        if let Some(fin) = fin {
            let debut = if saut > 0 && octets[saut - 1] == b'\r' {
                saut - 1
            } else {
                saut
            };
            return Some((debut, fin));
        }
        position = saut + 1;
    }
    None
}

/// Les lignes `data:` d'un bloc, jointes comme l'ancien serveur les lisait (`slice(5).trimStart()`).
pub fn donnees(bloc: &str) -> String {
    lignes(bloc)
        .filter_map(|ligne| ligne.strip_prefix("data:"))
        .map(|reste| reste.trim_start_matches(super::js::blanc))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Un événement d'un bloc comme un lecteur SSE ordinaire le lit (celui de la bibliothèque de Claude) : son nom
/// (`event:`) et ses données (`data:`, une espace retirée au début de chaque ligne).
pub fn evenement(bloc: &str) -> (Option<String>, String) {
    let mut nom = None;
    let mut donnees: Vec<&str> = Vec::new();
    for ligne in lignes(bloc) {
        if ligne.starts_with(':') {
            continue;
        }
        let (champ, valeur) = match ligne.split_once(':') {
            Some((champ, valeur)) => (champ, valeur.strip_prefix(' ').unwrap_or(valeur)),
            None => (ligne, ""),
        };
        match champ {
            "event" => nom = Some(valeur.to_string()),
            "data" => donnees.push(valeur),
            _ => {}
        }
    }
    (nom, donnees.join("\n"))
}

fn lignes(bloc: &str) -> impl Iterator<Item = &str> {
    bloc.split('\n').map(|ligne| ligne.strip_suffix('\r').unwrap_or(ligne))
}

#[cfg(test)]
mod essais {
    use super::*;

    fn paquets(morceaux: &[&[u8]]) -> Vec<reqwest::Result<Bytes>> {
        morceaux
            .iter()
            .map(|morceau| Ok(Bytes::copy_from_slice(morceau)))
            .collect()
    }

    #[tokio::test]
    async fn un_accent_coupe_entre_deux_paquets_se_recolle() {
        let texte = "data: {\"t\":\"été\"}\n\ndata: [DONE]\r\n\r\n".as_bytes();
        // « é » fait deux octets : coupé après le premier.
        let coupe = texte.iter().position(|octet| *octet == 0xc3).unwrap() + 1;
        let mut lecteur = LecteurSse::de(paquets(&[&texte[..coupe], &texte[coupe..]]), None);
        let Lu::Bloc(bloc) = lecteur.suivant().await else {
            panic!()
        };
        assert_eq!(donnees(&bloc), "{\"t\":\"été\"}");
        let Lu::Bloc(bloc) = lecteur.suivant().await else {
            panic!()
        };
        assert_eq!(donnees(&bloc), "[DONE]");
        assert!(matches!(lecteur.suivant().await, Lu::Fin(reste) if reste.is_empty()));
    }

    #[test]
    fn un_certificat_refuse_se_reconnait() {
        let tls = io::Error::new(io::ErrorKind::InvalidData, "invalid peer certificate: UnknownIssuer");
        assert!(certificat_refuse(&io::Error::other(tls)));
        assert!(!certificat_refuse(&io::Error::other("connection closed")));
    }

    #[tokio::test]
    async fn un_bloc_trop_grand_est_dit() {
        let mut lecteur = LecteurSse::de(paquets(&[&[b'a'; 64]]), Some(32));
        assert!(matches!(lecteur.suivant().await, Lu::TropGrand));
    }

    #[test]
    fn les_separations_de_l_ancien_serveur() {
        assert_eq!(separation(b"a\n\nb"), Some((1, 3)));
        assert_eq!(separation(b"a\r\n\r\nb"), Some((1, 5)));
        assert_eq!(separation(b"a\n\r\nb"), Some((1, 4)));
        assert_eq!(separation(b"a\r\n\nb"), Some((1, 4)));
        assert_eq!(separation(b"a\nb\n"), None);
        let (nom, donnees) = evenement("event: message_start\r\ndata: {\"a\":1}\n: commentaire\ndata:  deux");
        assert_eq!(
            (nom.as_deref(), donnees.as_str()),
            (Some("message_start"), "{\"a\":1}\n deux")
        );
    }
}
