//! Les demandes aux services distants (les créations cloud, et les modèles de chat distants s'ils en ont besoin) : une
//! requête, sa réponse lue (JSON, texte, octets, ou un fichier écrit à mesure), un délai entier, l'arrêt.
//!
//! - Jamais de clé dans une erreur ni au journal : seuls l'adresse sans ses paramètres et le code de réponse en sortent.
//! - Aucune redirection suivie d'elle-même : la demande (prompt, images, clé) partirait vers l'hôte que la réponse
//!   nomme. Chez le même service, la même demande ; ailleurs, seulement une lecture sans clé ni corps, vers une adresse
//!   publique en https (`adresse_de_fichier`). Trois au plus.
//! - Un fichier : 512 Mio au plus, refusé avant d'être gardé ; une redirection n'est suivie que vers une adresse
//!   publique, et sans la clé.
//! - Une erreur qui n'est pas une réponse du service, une fois la demande partie (délai, connexion coupée, réponse
//!   illisible), dit que la demande « a pu partir » : elle a pu être faite et facturée. Seule une connexion jamais
//!   établie dit le contraire (`ErreurService::a_pu_partir`).

use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use futures_util::StreamExt;
use moodix_core::{Annulation, Probleme};
use reqwest::header::{self, HeaderMap, HeaderName, HeaderValue};
use reqwest::{Method, StatusCode, Url};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

use crate::adresse_permise;

/// Un fichier rendu par un service : au plus.
pub const LIMITE_FICHIER: u64 = 512 * 1024 * 1024;
/// Les redirections suivies au plus.
const SAUTS: u8 = 3;

/// Le client sans redirection : chacune est vérifiée ici avant d'être suivie.
fn client() -> Result<reqwest::Client, Probleme> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            crate::installer_ring();
            reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(30))
                .pool_idle_timeout(crate::CONNEXION_GARDEE)
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|erreur| erreur.to_string())
        })
        .clone()
        .map_err(Probleme::interne)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verbe {
    Get,
    Post,
}

/// Ce qu'on attend de la réponse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Lecture {
    Json,
    Texte,
    /// Les octets, gardés en mémoire (`LIMITE_FICHIER` au plus).
    Octets,
    /// Du JSON s'il en est, sinon les octets.
    LesDeux,
    /// Les octets écrits à mesure dans ce fichier (créé ou remplacé), `LIMITE_FICHIER` au plus.
    Fichier(PathBuf),
}

/// Une demande.
#[derive(Debug, Clone)]
pub struct Appel {
    pub verbe: Verbe,
    pub adresse: String,
    /// `Authorization: Bearer <clé>`.
    pub cle: Option<String>,
    pub entetes: Vec<(String, String)>,
    /// Le corps, envoyé en JSON tel qu'il est écrit (ses clés dans leur ordre).
    pub json: Option<Value>,
    pub lecture: Lecture,
    /// Le délai de la demande entière, réponse lue comprise.
    pub delai: Duration,
}

impl Appel {
    /// Une lecture en JSON, sans clé, en 60 s.
    pub fn lire(adresse: impl Into<String>) -> Appel {
        Appel {
            verbe: Verbe::Get,
            adresse: adresse.into(),
            cle: None,
            entetes: Vec::new(),
            json: None,
            lecture: Lecture::Json,
            delai: Duration::from_secs(60),
        }
    }

    pub fn envoyer(adresse: impl Into<String>, json: Value) -> Appel {
        Appel {
            verbe: Verbe::Post,
            json: Some(json),
            ..Appel::lire(adresse)
        }
    }

    pub fn cle(mut self, cle: &str) -> Appel {
        self.cle = Some(cle.to_owned());
        self
    }

    pub fn lecture(mut self, lecture: Lecture) -> Appel {
        self.lecture = lecture;
        self
    }

    pub fn delai(mut self, delai: Duration) -> Appel {
        self.delai = delai;
        self
    }

    pub fn entete(mut self, nom: &str, valeur: &str) -> Appel {
        self.entetes.push((nom.to_owned(), valeur.to_owned()));
        self
    }
}

/// Ce que le service a rendu.
#[derive(Debug, Clone, PartialEq)]
pub enum Reponse {
    Json(Value),
    Texte(String),
    Octets {
        octets: Vec<u8>,
        /// Le type annoncé, sans ses paramètres (`video/mp4`).
        mime: String,
        /// Les en-têtes de la réponse, noms en minuscules.
        entetes: Vec<(String, String)>,
    },
    Fichier {
        chemin: PathBuf,
        octets: u64,
        mime: String,
        sha256: String,
    },
}

impl Reponse {
    pub fn json(self) -> Option<Value> {
        match self {
            Reponse::Json(valeur) => Some(valeur),
            Reponse::Texte(_) | Reponse::Octets { .. } | Reponse::Fichier { .. } => None,
        }
    }

    /// Un en-tête d'une réponse en octets.
    pub fn entete(&self, nom: &str) -> Option<&str> {
        match self {
            Reponse::Octets { entetes, .. } => entetes
                .iter()
                .find(|(sien, _)| sien.eq_ignore_ascii_case(nom))
                .map(|(_, valeur)| valeur.as_str()),
            Reponse::Json(_) | Reponse::Texte(_) | Reponse::Fichier { .. } => None,
        }
    }
}

/// Ce qui a empêché une réponse lisible.
#[derive(Debug, Clone, PartialEq)]
pub enum ErreurService {
    /// Le service a répondu par une erreur : son code, son corps (JSON, ou son texte, 2 000 caractères au plus), et
    /// l'adresse sans ses paramètres.
    Http {
        statut: u16,
        corps: Option<Value>,
        ou: String,
    },
    /// La connexion n'a jamais été établie : rien n'est parti.
    JamaisParti(String),
    /// La connexion coupée après l'envoi, ou une réponse illisible.
    Coupe(String),
    /// Le délai dépassé.
    Delai,
    /// Arrêtée par l'appelant.
    Arrete,
    /// Une redirection qui n'est pas suivie (la phrase de l'ancien serveur).
    Redirection(&'static str),
    /// Le fichier dépasse la limite.
    TropVolumineux,
    /// L'adresse elle-même n'est pas permise (ni https, ni cette machine).
    AdresseRefusee,
    /// Le fichier n'a pas pu être écrit sur le disque.
    Disque(String),
}

impl ErreurService {
    /// La demande a pu partir (et être faite, et facturée) : tout sauf une connexion jamais établie ou une adresse
    /// refusée avant l'envoi.
    pub fn a_pu_partir(&self) -> bool {
        match self {
            ErreurService::JamaisParti(_) | ErreurService::AdresseRefusee => false,
            ErreurService::Http { .. }
            | ErreurService::Coupe(_)
            | ErreurService::Delai
            | ErreurService::Arrete
            | ErreurService::Redirection(_)
            | ErreurService::TropVolumineux
            | ErreurService::Disque(_) => true,
        }
    }

    /// Le code de réponse d'une erreur du service.
    pub fn statut(&self) -> Option<u16> {
        match self {
            ErreurService::Http { statut, .. } => Some(*statut),
            ErreurService::JamaisParti(_)
            | ErreurService::Coupe(_)
            | ErreurService::Delai
            | ErreurService::Arrete
            | ErreurService::Redirection(_)
            | ErreurService::TropVolumineux
            | ErreurService::AdresseRefusee
            | ErreurService::Disque(_) => None,
        }
    }

    /// Ce que l'ancien serveur disait de cette erreur (`error.message`).
    pub fn message(&self) -> String {
        match self {
            ErreurService::Http { statut, .. } => format!("HTTP {statut}"),
            ErreurService::JamaisParti(raison) | ErreurService::Coupe(raison) | ErreurService::Disque(raison) => {
                raison.clone()
            }
            ErreurService::Delai => "The operation was aborted due to timeout".into(),
            ErreurService::Arrete => "This operation was aborted".into(),
            ErreurService::Redirection(phrase) => (*phrase).into(),
            ErreurService::TropVolumineux => "Fichier trop volumineux.".into(),
            ErreurService::AdresseRefusee => "Adresse refusée.".into(),
        }
    }
}

/// La phrase d'une redirection refusée pour une demande.
pub const REDIRECTION_DEMANDE: &str = "Le service renvoie la demande vers une autre adresse : elle n’est pas suivie.";
/// La phrase d'une redirection refusée pour un fichier.
pub const REDIRECTION_FICHIER: &str = "Le service renvoie le fichier vers une adresse refusée.";

/// Une adresse de fichier donnée par un service, qui peut être téléchargée sans clé : en https, vers un nom public (ni
/// cette machine, ni le réseau de la maison, ni une adresse interne) ; ou l'adresse du service lui-même (`confiance`,
/// celle que Moodix lui donne).
pub fn adresse_de_fichier(adresse: &str, confiance: Option<&str>) -> bool {
    let Ok(lue) = Url::parse(adresse) else {
        return false;
    };
    if let Some(confiance) = confiance.and_then(|confiance| Url::parse(confiance).ok())
        && lue.origin() == confiance.origin()
    {
        return true;
    }
    if lue.scheme() != "https" || !lue.username().is_empty() || lue.password().is_some() {
        return false;
    }
    match lue.host() {
        None => false,
        Some(url::Host::Domain(nom)) => {
            let nom = nom.to_ascii_lowercase();
            !(nom == "localhost"
                || nom.ends_with(".localhost")
                || nom.ends_with(".local")
                || nom.ends_with(".internal"))
                && nom.contains('.')
        }
        Some(url::Host::Ipv4(ip)) => ipv4_publique(ip),
        Some(url::Host::Ipv6(ip)) => ipv6_publique(ip),
    }
}

fn ipv4_publique(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    !(a == 0
        || a == 10
        || a == 127
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 100 && (64..=127).contains(&b)))
}

fn ipv6_publique(ip: Ipv6Addr) -> bool {
    let segments = ip.segments();
    !(ip.is_loopback()
        || ip.is_unspecified()
        || segments[0] == 0xfe80
        || (segments[0] & 0xfe00) == 0xfc00
        || ip.to_ipv4_mapped().is_some())
}

/// L'adresse sans ses paramètres, pour une erreur.
fn sans_parametres(adresse: &str) -> String {
    adresse.split('?').next().unwrap_or_default().to_owned()
}

/// Fait la demande, avec ses redirections permises.
pub async fn appeler(appel: Appel, annulation: Option<&Annulation>) -> Result<Reponse, ErreurService> {
    let delai = appel.delai;
    let travail = suivre(appel);
    let jamais = Annulation::new();
    let annulation = annulation.unwrap_or(&jamais);
    tokio::select! {
        biased;
        () = annulation.annulee() => Err(ErreurService::Arrete),
        fini = tokio::time::timeout(delai, travail) => fini.unwrap_or(Err(ErreurService::Delai)),
    }
}

async fn suivre(mut appel: Appel) -> Result<Reponse, ErreurService> {
    let client = client().map_err(|probleme| ErreurService::Coupe(probleme.to_string()))?;
    let mut sauts = 0;
    loop {
        let adresse = Url::parse(&appel.adresse)
            .ok()
            .filter(adresse_permise)
            .ok_or(ErreurService::AdresseRefusee)?;
        let reponse = envoyer(&client, &appel, adresse.clone()).await?;
        let statut = reponse.status();
        if statut.is_redirection() {
            let suivante = reponse
                .headers()
                .get(header::LOCATION)
                .and_then(|valeur| valeur.to_str().ok())
                .and_then(|lieu| adresse.join(lieu).ok());
            appel = redirige(appel, &adresse, statut, suivante, sauts)?;
            sauts += 1;
            continue;
        }
        return lire(reponse, &appel).await;
    }
}

/// La demande suivante après une redirection, ou son refus.
fn redirige(
    appel: Appel,
    adresse: &Url,
    statut: StatusCode,
    suivante: Option<Url>,
    sauts: u8,
) -> Result<Appel, ErreurService> {
    let fichier = matches!(appel.lecture, Lecture::Octets | Lecture::Fichier(_));
    let refus = if fichier {
        REDIRECTION_FICHIER
    } else {
        REDIRECTION_DEMANDE
    };
    let Some(suivante) = suivante else {
        return Err(ErreurService::Redirection(refus));
    };
    if fichier {
        // Un fichier : seulement vers une adresse publique, et sans la clé ni rien d'autre.
        if sauts >= SAUTS || !adresse_de_fichier(suivante.as_str(), None) {
            return Err(ErreurService::Redirection(refus));
        }
        return Ok(Appel {
            verbe: Verbe::Get,
            adresse: suivante.into(),
            cle: None,
            entetes: Vec::new(),
            json: None,
            ..appel
        });
    }
    // Comme fetch : 307 et 308 gardent la demande ; les autres deviennent une lecture, sans corps.
    let garde = matches!(statut, StatusCode::TEMPORARY_REDIRECT | StatusCode::PERMANENT_REDIRECT);
    let meme = suivante.origin() == adresse.origin();
    let verbe = if garde { appel.verbe } else { Verbe::Get };
    let nue = verbe == Verbe::Get && appel.cle.is_none() && !(garde && appel.json.is_some());
    if sauts >= SAUTS || !(meme || (nue && adresse_de_fichier(suivante.as_str(), None))) {
        return Err(ErreurService::Redirection(refus));
    }
    Ok(Appel {
        verbe,
        adresse: suivante.into(),
        json: if garde { appel.json } else { None },
        ..appel
    })
}

async fn envoyer(client: &reqwest::Client, appel: &Appel, adresse: Url) -> Result<reqwest::Response, ErreurService> {
    let methode = match appel.verbe {
        Verbe::Get => Method::GET,
        Verbe::Post => Method::POST,
    };
    let mut entetes = HeaderMap::new();
    if let Some(cle) = &appel.cle {
        let mut valeur = HeaderValue::from_str(&format!("Bearer {cle}"))
            .map_err(|_| ErreurService::JamaisParti("Clé invalide.".into()))?;
        valeur.set_sensitive(true);
        entetes.insert(header::AUTHORIZATION, valeur);
    }
    if appel.json.is_some() {
        entetes.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    }
    // Rien qui nomme l'utilisateur : le nom de l'application seulement.
    entetes.insert(header::USER_AGENT, HeaderValue::from_static("Moodix"));
    for (nom, valeur) in &appel.entetes {
        let (Ok(nom), Ok(valeur)) = (HeaderName::from_bytes(nom.as_bytes()), HeaderValue::from_str(valeur)) else {
            return Err(ErreurService::JamaisParti("En-tête invalide.".into()));
        };
        entetes.insert(nom, valeur);
    }
    let mut requete = client.request(methode, adresse).headers(entetes);
    if let Some(json) = &appel.json {
        requete = requete.body(json.to_string());
    }
    requete.send().await.map_err(classer)
}

/// Une erreur du réseau : jamais partie si la connexion ne s'est jamais faite.
fn classer(erreur: reqwest::Error) -> ErreurService {
    let (connexion, delai) = (erreur.is_connect(), erreur.is_timeout());
    let raison = erreur.without_url().to_string();
    if connexion {
        ErreurService::JamaisParti(raison)
    } else if delai {
        ErreurService::Delai
    } else {
        ErreurService::Coupe(raison)
    }
}

fn type_de(reponse: &reqwest::Response) -> String {
    reponse
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|valeur| valeur.to_str().ok())
        .unwrap_or_default()
        .to_owned()
}

fn mime_de(type_contenu: &str) -> String {
    type_contenu.split(';').next().unwrap_or_default().trim().to_owned()
}

async fn lire(reponse: reqwest::Response, appel: &Appel) -> Result<Reponse, ErreurService> {
    let type_contenu = type_de(&reponse);
    if !reponse.status().is_success() {
        let statut = reponse.status().as_u16();
        let corps = match reponse.bytes().await {
            Ok(octets) if type_contenu.contains("json") => serde_json::from_slice(&octets).ok(),
            Ok(octets) => Some(Value::String(
                String::from_utf8_lossy(&octets).chars().take(2000).collect(),
            )),
            Err(_) => None,
        };
        return Err(ErreurService::Http {
            statut,
            corps,
            ou: sans_parametres(&appel.adresse),
        });
    }
    match &appel.lecture {
        Lecture::Json => json_de(reponse).await.map(Reponse::Json),
        Lecture::Texte => reponse
            .text()
            .await
            .map(Reponse::Texte)
            .map_err(|erreur| ErreurService::Coupe(erreur.without_url().to_string())),
        Lecture::LesDeux if type_contenu.contains("json") => json_de(reponse).await.map(Reponse::Json),
        Lecture::Octets | Lecture::LesDeux => {
            let entetes = reponse
                .headers()
                .iter()
                .filter_map(|(nom, valeur)| Some((nom.as_str().to_owned(), valeur.to_str().ok()?.to_owned())))
                .collect();
            let octets = octets_bornes(reponse).await?;
            Ok(Reponse::Octets {
                octets,
                mime: mime_de(&type_contenu),
                entetes,
            })
        }
        Lecture::Fichier(chemin) => {
            let (octets, sha256) = vers_le_fichier(reponse, chemin).await?;
            Ok(Reponse::Fichier {
                chemin: chemin.clone(),
                octets,
                mime: mime_de(&type_contenu),
                sha256,
            })
        }
    }
}

async fn json_de(reponse: reqwest::Response) -> Result<Value, ErreurService> {
    let octets = reponse
        .bytes()
        .await
        .map_err(|erreur| ErreurService::Coupe(erreur.without_url().to_string()))?;
    moodix_core::json::lire(&octets).map_err(|erreur| ErreurService::Coupe(erreur.to_string()))
}

fn annoncee_trop_grande(reponse: &reqwest::Response) -> bool {
    reponse.content_length().is_some_and(|taille| taille > LIMITE_FICHIER)
}

async fn octets_bornes(reponse: reqwest::Response) -> Result<Vec<u8>, ErreurService> {
    if annoncee_trop_grande(&reponse) {
        return Err(ErreurService::TropVolumineux);
    }
    let mut flux = reponse.bytes_stream();
    let mut octets = Vec::new();
    while let Some(morceau) = flux.next().await {
        let morceau = morceau.map_err(|erreur| ErreurService::Coupe(erreur.without_url().to_string()))?;
        if (octets.len() + morceau.len()) as u64 > LIMITE_FICHIER {
            return Err(ErreurService::TropVolumineux);
        }
        octets.extend_from_slice(&morceau);
    }
    Ok(octets)
}

/// Écrit la réponse dans `chemin` à mesure ; un fichier entamé est retiré si la lecture échoue.
async fn vers_le_fichier(reponse: reqwest::Response, chemin: &Path) -> Result<(u64, String), ErreurService> {
    if annoncee_trop_grande(&reponse) {
        return Err(ErreurService::TropVolumineux);
    }
    let disque = |erreur: io::Error| ErreurService::Disque(erreur.to_string());
    let mut fichier = tokio::fs::File::create(chemin).await.map_err(disque)?;
    let ecrit = async {
        let mut flux = reponse.bytes_stream();
        let mut empreinte = Sha256::new();
        let mut taille: u64 = 0;
        while let Some(morceau) = flux.next().await {
            let morceau = morceau.map_err(|erreur| ErreurService::Coupe(erreur.without_url().to_string()))?;
            taille += morceau.len() as u64;
            if taille > LIMITE_FICHIER {
                return Err(ErreurService::TropVolumineux);
            }
            fichier.write_all(&morceau).await.map_err(disque)?;
            empreinte.update(&morceau);
        }
        fichier.flush().await.map_err(disque)?;
        fichier.sync_all().await.map_err(disque)?;
        Ok((taille, hex::encode(empreinte.finalize())))
    }
    .await;
    if ecrit.is_err() {
        let _ = tokio::fs::remove_file(chemin).await;
    }
    ecrit
}

/// La variable de développement qui fait viser un faux fournisseur, le même pour tous les services distants (les
/// modèles de chat distants la lisent aussi, sous la même forme).
pub const VARIABLE_FAUX_FOURNISSEUR: &str = "MOODIX_FOURNISSEURS";

/// Le faux fournisseur de la mise au point : `MOODIX_FOURNISSEURS=http://127.0.0.1:<port>`, chaque service sous son
/// chemin (`/openrouter/api/v1`, `/runware/v1`…). Lu seulement dans une compilation de mise au point, et seulement
/// cette forme ; une compilation livrée ne parle qu'aux vrais services.
pub fn faux_fournisseur() -> Option<String> {
    #[cfg(debug_assertions)]
    {
        let base = std::env::var(VARIABLE_FAUX_FOURNISSEUR).ok()?;
        if !base_du_faux(&base) {
            tracing::warn!(
                "{VARIABLE_FAUX_FOURNISSEUR} ignorée : seule une adresse http://127.0.0.1:<port> est acceptée"
            );
            return None;
        }
        // (Sans « http:// » : le lanceur lit la première adresse de 127.0.0.1 que le serveur écrit.)
        let ou = base.trim_start_matches("http://").trim_end_matches('/');
        tracing::warn!("Services distants : le faux fournisseur, sur {ou} ({VARIABLE_FAUX_FOURNISSEUR})");
        Some(base.trim_end_matches('/').to_owned())
    }
    #[cfg(not(debug_assertions))]
    {
        None
    }
}

/// `http://127.0.0.1:<port>`, sans chemin, paramètres ni nom d'utilisateur : rien d'autre.
pub fn base_du_faux(base: &str) -> bool {
    Url::parse(base).is_ok_and(|adresse| {
        adresse.scheme() == "http"
            && adresse.host_str() == Some("127.0.0.1")
            && adresse.port().is_some()
            && adresse.path() == "/"
            && adresse.query().is_none()
            && adresse.username().is_empty()
            && adresse.password().is_none()
    })
}

/// Une adresse IP de cette machine ou du réseau de la maison (pour les essais de `adresse_de_fichier`).
pub fn est_publique(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ipv4_publique(ip),
        IpAddr::V6(ip) => ipv6_publique(ip),
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_fichier_n_est_pris_qu_a_une_adresse_publique_en_https() {
        assert!(adresse_de_fichier("https://cdn.example.com/v.mp4", None));
        for refusee in [
            "http://cdn.example.com/v.mp4",
            "https://192.168.1.5/v.mp4",
            "https://127.0.0.1/v",
            "https://localhost/v",
            "https://169.254.169.254/latest",
            "https://10.0.0.1/x",
            "https://172.16.0.1/x",
            "https://100.64.0.1/x",
            "https://[::1]/x",
            "https://[fe80::1]/x",
            "https://[fd00::1]/x",
            "https://[::ffff:8.8.8.8]/x",
            "https://intranet/x",
            "https://imprimante.local/x",
            "https://a:b@cdn.example.com/x",
            "pas une adresse",
        ] {
            assert!(!adresse_de_fichier(refusee, None), "{refusee}");
        }
        assert!(adresse_de_fichier("https://8.8.8.8/x", None));
        assert!(adresse_de_fichier("https://172.32.0.1/x", None));
        // L'adresse du service lui-même : les faux services des essais y sont.
        assert!(adresse_de_fichier(
            "http://127.0.0.1:9/files/v.mp4",
            Some("http://127.0.0.1:9/v1")
        ));
        assert!(!adresse_de_fichier(
            "http://127.0.0.1:8/files/v.mp4",
            Some("http://127.0.0.1:9/v1")
        ));
        assert!(est_publique("8.8.4.4".parse().unwrap()));
        assert!(!est_publique("192.168.0.2".parse().unwrap()));
    }

    #[test]
    fn seul_le_faux_sur_cette_machine_se_regle() {
        assert!(base_du_faux("http://127.0.0.1:4567"));
        assert!(base_du_faux("http://127.0.0.1:4567/"));
        for refusee in [
            "https://127.0.0.1:4567",
            "http://localhost:4567",
            "http://127.0.0.2:4567",
            "http://example.com:80",
            "http://127.0.0.1",
            "http://127.0.0.1:4567/ailleurs",
            "http://127.0.0.1:4567/?a=b",
            "http://a:b@127.0.0.1:4567",
        ] {
            assert!(!base_du_faux(refusee), "{refusee}");
        }
    }

    #[test]
    fn ce_qui_a_pu_partir() {
        assert!(!ErreurService::JamaisParti("refusée".into()).a_pu_partir());
        assert!(ErreurService::Delai.a_pu_partir());
        assert!(ErreurService::Coupe("reset".into()).a_pu_partir());
        assert!(
            ErreurService::Http {
                statut: 502,
                corps: None,
                ou: String::new()
            }
            .a_pu_partir()
        );
    }
}
