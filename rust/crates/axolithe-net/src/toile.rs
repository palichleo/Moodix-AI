//! Le web lu pour l'agent (l'outil `webfetch` d'`axolithe-outils`) : une page demandée par son adresse, rendue en
//! octets avec son type, ou l'erreur exacte que le modèle lira.
//!
//! La sûreté d'abord (elle ne dépend d'aucun réglage) :
//! - `http` ou `https` seulement, sans identifiants dans l'adresse (`adresse`) ;
//! - jamais cet ordinateur ni le réseau de la maison : l'adresse écrite (`adresse::verifier`), puis les adresses du
//!   nom une fois résolu (`annuaire`, avant toute connexion), à chaque requête ;
//! - les redirections sont suivies à la main, dix au plus, chacune revérifiée ;
//! - sans le proxy du système : avec lui, la résolution du nom échapperait à ce contrôle ;
//! - une taille et un délai : ce qui dépasse s'arrête net ; l'arrêt de l'utilisateur aussi ;
//! - une page qui demande de prouver qu'on est une personne (« challenge ») est dite telle quelle : jamais de
//!   nouvel essai déguisé.

mod adresse;
mod annuaire;
mod charge;

use std::net::IpAddr;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use axolithe_core::Probleme;
use reqwest::Url;

pub use adresse::{Refus, ip_interdite, nom_local, verifier};
pub use annuaire::{Annuaire, Faux, Ipv4Seulement, Systeme};

/// La plus grande page lue, comme OpenCode : 5 Mio.
pub const MAX_OCTETS: usize = 5 * 1024 * 1024;
/// Les redirections suivies au plus, comme OpenCode.
pub const REDIRECTIONS: usize = 10;
/// Le délai d'une page quand le modèle n'en dit pas, et le plus long qu'il peut demander (OpenCode).
pub const DELAI: Duration = Duration::from_secs(30);
pub const DELAI_MAX: Duration = Duration::from_secs(120);
/// Comment Axolithe se présente aux sites : franchement, avec le début que les sites attendent d'un navigateur.
pub const AGENT: &str = concat!(
    "Mozilla/5.0 (compatible; Axolithe-User/",
    env!("CARGO_PKG_VERSION"),
    ")"
);

/// Une page à lire.
#[derive(Debug, Clone)]
pub struct Demande<'a> {
    pub adresse: &'a str,
    /// L'en-tête `Accept` : ce que l'outil préfère recevoir.
    pub accept: &'a str,
    pub delai: Duration,
    pub max_octets: usize,
}

/// Une demande envoyée (`POST`) à un service du web, comme le service de recherche : jamais redirigée.
#[derive(Debug, Clone)]
pub struct Envoi<'a> {
    pub adresse: &'a str,
    pub accept: &'a str,
    pub content_type: &'a str,
    /// Des en-têtes en plus (la clé d'un service : jamais dans l'adresse, qui peut finir dans un message d'erreur).
    pub entetes: &'a [(&'a str, &'a str)],
    pub corps: &'a [u8],
    pub delai: Duration,
    pub max_octets: usize,
}

/// Une page reçue (statut 2xx).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reponse {
    /// L'adresse finale, après les redirections.
    pub adresse: Url,
    pub statut: u16,
    /// Le type sans ses paramètres, en minuscules (`text/html`) ; vide s'il n'est pas dit.
    pub type_contenu: String,
    /// Le jeu de caractères dit par l'en-tête (`charset`), en minuscules.
    pub jeu: Option<String>,
    pub corps: Vec<u8>,
}

/// Pourquoi une page n'a pas été lue. `pour_le_modele` est ce que le modèle lit, tel quel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ErreurWeb {
    AdresseInvalide(String),
    Refus(Refus),
    Delai(Duration),
    TropGros(usize),
    TropDeRedirections,
    /// Un statut qui n'est pas un succès.
    Statut(u16),
    /// Le site demande de prouver qu'on est une personne.
    Defi(u16),
    /// Le site n'a pas pu être joint, ou la connexion a été coupée.
    Reseau(String),
    /// L'utilisateur a arrêté.
    Arrete,
}

impl ErreurWeb {
    pub fn pour_le_modele(&self) -> String {
        match self {
            ErreurWeb::AdresseInvalide(detail) => format!("Invalid URL: {detail}"),
            ErreurWeb::Refus(refus) => refus.pour_le_modele(),
            ErreurWeb::Delai(delai) => format!("Request timed out after {} s", delai.as_secs()),
            ErreurWeb::TropGros(max) => format!("Response too large (exceeds {max} byte limit)"),
            ErreurWeb::TropDeRedirections => format!("Too many redirects (more than {REDIRECTIONS})"),
            ErreurWeb::Statut(code) => {
                let raison = reqwest::StatusCode::from_u16(*code)
                    .ok()
                    .and_then(|statut| statut.canonical_reason())
                    .map(|raison| format!(" ({raison})"))
                    .unwrap_or_default();
                format!("Request failed with status code: {code}{raison}")
            }
            ErreurWeb::Defi(code) => format!(
                "The site answered with a bot check (HTTP {code}): only a person in a browser can open this page. Do not retry it; use another source."
            ),
            ErreurWeb::Reseau(detail) => format!("Unable to fetch the URL: {detail}"),
            ErreurWeb::Arrete => "The user stopped this request.".into(),
        }
    }

    /// Le mot que la page lit pour dire, en français, pourquoi un site est grisé.
    pub fn code(&self) -> &'static str {
        match self {
            ErreurWeb::AdresseInvalide(_) => "adresse",
            ErreurWeb::Refus(_) => "local",
            ErreurWeb::Delai(_) => "delai",
            ErreurWeb::TropGros(_) => "trop-gros",
            ErreurWeb::TropDeRedirections => "redirections",
            ErreurWeb::Statut(_) => "statut",
            ErreurWeb::Defi(_) => "defi",
            ErreurWeb::Reseau(_) => "reseau",
            ErreurWeb::Arrete => "arrete",
        }
    }
}

/// Le client du web de l'agent.
#[derive(Clone)]
pub struct Toile {
    client: reqwest::Client,
    permises: Arc<[IpAddr]>,
}

impl Toile {
    /// Le client du web, avec l'annuaire du système ; construit une fois, ses connexions servent à tous.
    pub fn new() -> Result<Toile, Probleme> {
        static TOILE: OnceLock<Result<Toile, String>> = OnceLock::new();
        TOILE
            .get_or_init(|| Toile::construire(Arc::new(Systeme), Vec::new()).map_err(|p| p.texte()))
            .clone()
            .map_err(Probleme::interne)
    }

    /// Le client du web qui ne joint un nom que par ses adresses IPv4 (le service de recherche sans clé).
    pub fn ipv4() -> Result<Toile, Probleme> {
        static TOILE: OnceLock<Result<Toile, String>> = OnceLock::new();
        TOILE
            .get_or_init(|| {
                Toile::construire(Arc::new(Ipv4Seulement(Arc::new(Systeme))), Vec::new()).map_err(|p| p.texte())
            })
            .clone()
            .map_err(Probleme::interne)
    }

    /// Pour les essais : un faux annuaire, et les adresses de cet ordinateur tenues pour publiques (le faux
    /// Internet où écoutent les faux sites). Jamais employé par Axolithe lui-même.
    pub fn pour_essais(noms: &[(&str, IpAddr)], permises: &[IpAddr]) -> Result<Toile, Probleme> {
        let mut table = std::collections::HashMap::<String, Vec<IpAddr>>::new();
        for (nom, ip) in noms {
            table.entry(nom.to_lowercase()).or_default().push(*ip);
        }
        Toile::construire(Arc::new(Faux(table)), permises.to_vec())
    }

    fn construire(annuaire: Arc<dyn Annuaire>, permises: Vec<IpAddr>) -> Result<Toile, Probleme> {
        crate::installer_ring();
        let permises: Arc<[IpAddr]> = permises.into();
        let garde = annuaire::Garde {
            annuaire,
            permises: permises.clone(),
        };
        let client = reqwest::Client::builder()
            .user_agent(AGENT)
            .no_proxy()
            .connect_timeout(Duration::from_secs(15))
            .pool_idle_timeout(crate::CONNEXION_GARDEE)
            .redirect(reqwest::redirect::Policy::none())
            .dns_resolver(Arc::new(garde))
            .build()
            .map_err(|erreur| Probleme::interne(erreur.to_string()))?;
        Ok(Toile { client, permises })
    }

    /// `adresse` lue et vérifiée comme elle le serait avant sa requête (sans la résolution de son nom) : de quoi la
    /// refuser avant même de demander l'accord de l'utilisateur.
    pub fn verifier(&self, adresse: &str) -> Result<Url, ErreurWeb> {
        let url = Url::parse(adresse.trim()).map_err(|erreur| ErreurWeb::AdresseInvalide(erreur.to_string()))?;
        adresse::verifier(&url, &self.permises).map_err(ErreurWeb::Refus)?;
        Ok(url)
    }

    /// Envoie `envoi` (un `POST`), aux mêmes refus qu'une page lue ; une redirection n'est pas suivie.
    pub async fn envoyer(
        &self,
        envoi: &Envoi<'_>,
        annulation: &axolithe_core::Annulation,
    ) -> Result<Reponse, ErreurWeb> {
        let delai = envoi.delai;
        tokio::select! {
            biased;
            () = annulation.annulee() => Err(ErreurWeb::Arrete),
            fini = tokio::time::timeout(delai, charge::envoyer(&self.client, &self.permises, envoi)) => {
                fini.unwrap_or(Err(ErreurWeb::Delai(delai)))
            }
        }
    }

    /// Lit `demande.adresse` (voir l'en-tête du module).
    pub async fn charger(
        &self,
        demande: &Demande<'_>,
        annulation: &axolithe_core::Annulation,
    ) -> Result<Reponse, ErreurWeb> {
        let delai = demande.delai;
        tokio::select! {
            biased;
            () = annulation.annulee() => Err(ErreurWeb::Arrete),
            fini = tokio::time::timeout(delai, charge::charger(&self.client, &self.permises, demande)) => {
                fini.unwrap_or(Err(ErreurWeb::Delai(delai)))
            }
        }
    }
}
