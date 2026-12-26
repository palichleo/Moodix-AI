//! La résolution des noms du web, gardée : reqwest demande ici les adresses d'un nom, et un nom qui mène, même en
//! partie, à cet ordinateur ou au réseau de la maison est refusé avant toute connexion. Comme chaque requête (et donc
//! chaque redirection) résout son nom ici, un site ne peut pas renvoyer vers la maison par un nom qui y pointe.
//!
//! L'annuaire est le système (`Systeme`) ; en essai, une table (`Faux`).

use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

use futures_util::future::BoxFuture;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};

use super::adresse::{Refus, ip_interdite};

/// Qui donne les adresses d'un nom.
pub trait Annuaire: Send + Sync {
    fn chercher<'a>(&'a self, nom: &'a str) -> BoxFuture<'a, io::Result<Vec<IpAddr>>>;
}

/// L'annuaire du système.
#[derive(Debug, Clone, Copy, Default)]
pub struct Systeme;

impl Annuaire for Systeme {
    fn chercher<'a>(&'a self, nom: &'a str) -> BoxFuture<'a, io::Result<Vec<IpAddr>>> {
        Box::pin(async move { Ok(tokio::net::lookup_host((nom, 0)).await?.map(|a| a.ip()).collect()) })
    }
}

/// Un annuaire d'essai : chaque nom a ses adresses ; un nom absent n'existe pas.
#[derive(Debug, Clone, Default)]
pub struct Faux(pub HashMap<String, Vec<IpAddr>>);

impl Annuaire for Faux {
    fn chercher<'a>(&'a self, nom: &'a str) -> BoxFuture<'a, io::Result<Vec<IpAddr>>> {
        let trouve = self.0.get(&nom.to_lowercase()).cloned();
        Box::pin(async move { trouve.ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no such host is known")) })
    }
}

/// Un annuaire qui ne rend que les adresses IPv4 d'un nom (Exa refuse une recherche sans clé venue d'IPv6).
pub struct Ipv4Seulement(pub Arc<dyn Annuaire>);

impl Annuaire for Ipv4Seulement {
    fn chercher<'a>(&'a self, nom: &'a str) -> BoxFuture<'a, io::Result<Vec<IpAddr>>> {
        Box::pin(async move {
            Ok(self
                .0
                .chercher(nom)
                .await?
                .into_iter()
                .filter(IpAddr::is_ipv4)
                .collect())
        })
    }
}

/// Le résolveur donné à reqwest : l'annuaire, puis le refus de toute adresse locale (sauf `permises`, le faux
/// Internet des essais).
pub(super) struct Garde {
    pub annuaire: Arc<dyn Annuaire>,
    pub permises: Arc<[IpAddr]>,
}

impl Resolve for Garde {
    fn resolve(&self, nom: Name) -> Resolving {
        let annuaire = self.annuaire.clone();
        let permises = self.permises.clone();
        let nom = nom.as_str().to_owned();
        Box::pin(async move {
            let adresses = annuaire.chercher(&nom).await?;
            if let Some(locale) = adresses.iter().find(|ip| ip_interdite(**ip) && !permises.contains(ip)) {
                return Err(Box::new(Refus::AdresseLocale(*locale)) as Box<dyn std::error::Error + Send + Sync>);
            }
            let adresses: Addrs = Box::new(adresses.into_iter().map(|ip| SocketAddr::new(ip, 0)));
            Ok(adresses)
        })
    }
}
