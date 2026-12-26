//! Qui demande : le programme au bout de la connexion. Une commande que le modèle a lancée n'a rien à demander à Axolithe,
//! ni la clé de la page, ni un accord, ni une création : même avec la clé, elle est refusée partout sous `/api/`.
//!
//! Cherché seulement quand une commande ou un programme de l'agent tourne, une fois par connexion. Dans le doute (la
//! connexion se ferme, un programme se cache), on cherche une seconde fois, puis seul ce qui donne la clé, un droit, un
//! service ou une création est refusé : le reste de la page marche.

use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use axolithe_core::{Code, Probleme};
use axolithe_machine::processus::agent::{self, Programme};
use axum::extract::Request;
use axum::http::Method;

/// Entre les deux recherches.
const ENCORE: Duration = Duration::from_millis(50);

/// Une connexion reçue, posée dans chacune de ses demandes.
#[derive(Debug)]
pub struct Client {
    lui: SocketAddr,
    serveur: SocketAddr,
    /// Son programme, une fois reconnu.
    reconnu: OnceLock<Programme>,
}

impl Client {
    pub fn new(lui: SocketAddr, serveur: SocketAddr) -> Self {
        Client {
            lui,
            serveur,
            reconnu: OnceLock::new(),
        }
    }

    async fn programme(&self) -> Programme {
        if let Some(programme) = self.reconnu.get() {
            return *programme;
        }
        if !agent::commandes_en_cours() {
            return Programme::Autre;
        }
        for essai in 0..2 {
            if essai > 0 {
                tokio::time::sleep(ENCORE).await;
            }
            let (lui, serveur) = (self.lui, self.serveur);
            match tokio::task::spawn_blocking(move || agent::au_bout_de(lui, serveur)).await {
                Ok(Programme::Inconnu) | Err(_) => {}
                Ok(programme) => return *self.reconnu.get_or_init(|| programme),
            }
        }
        tracing::info!(
            "une demande arrive d'un programme que le système ne nomme pas ({})",
            self.lui
        );
        Programme::Inconnu
    }
}

/// Ce qui se lit et ne se donne qu'à un programme connu : la clé de la page, les services et leurs comptes.
const LECTURES: [&str; 4] = ["/api/bootstrap", "/api/remote", "/api/cloud", "/api/web/exa"];

/// Ce qui ne se change que par un programme connu : les autorisations, les services et leurs clés, les créations.
const CHANGEMENTS: [&str; 11] = [
    "/api/agent",
    "/api/auto-launch",
    "/api/remote",
    "/api/cloud",
    "/api/web/exa",
    "/api/downloads/token",
    "/api/tools",
    "/api/file",
    "/api/film",
    "/api/generation/test",
    "/api/voice/speak",
];

fn sensible(methode: &Method, chemin: &str) -> bool {
    let sous = |debut: &&str| {
        chemin
            .strip_prefix(*debut)
            .is_some_and(|reste| reste.is_empty() || reste.starts_with('/'))
    };
    if matches!(*methode, Method::GET | Method::HEAD) {
        return LECTURES.iter().any(sous);
    }
    // La réponse à un accord : `/api/tours/<tour>/reponse`.
    CHANGEMENTS.iter().any(sous) || (chemin.starts_with("/api/tours/") && chemin.ends_with("/reponse"))
}

/// Qui fait une demande sous `/api/`, et si elle est de celles que le doute refuse.
pub struct Demandeur {
    client: Option<Arc<Client>>,
    sensible: bool,
}

impl Demandeur {
    /// Rien pour ce qui n'est pas sous `/api/` : la page elle-même, les médias.
    pub fn de(requete: &Request) -> Option<Self> {
        let chemin = requete.uri().path();
        chemin.starts_with("/api/").then(|| Demandeur {
            client: requete.extensions().get::<Arc<Client>>().cloned(),
            sensible: sensible(requete.method(), chemin),
        })
    }

    /// Ce qui refuse la demande d'après son programme, ou rien.
    pub async fn refus(self) -> Option<Probleme> {
        let programme = match self.client {
            Some(client) => client.programme().await,
            None => Programme::Inconnu,
        };
        match programme {
            Programme::DeLAgent => Some(Probleme::new(Code::DemandeDUneCommande)),
            Programme::Inconnu if self.sensible => Some(Probleme::new(Code::ProgrammeInconnu)),
            Programme::Inconnu | Programme::Autre => None,
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn dans_le_doute_seul_ce_qui_donne_un_droit_ou_depense_est_refuse() {
        let (lire, changer) = (Method::GET, Method::POST);
        for chemin in [
            "/api/bootstrap",
            "/api/remote",
            "/api/remote/options",
            "/api/cloud/spending",
        ] {
            assert!(sensible(&lire, chemin), "{chemin}");
        }
        for chemin in [
            "/api/tours/un-tour/reponse",
            "/api/agent/settings",
            "/api/agent/workspace",
            "/api/auto-launch",
            "/api/cloud/key",
            "/api/remote/save",
            "/api/web/exa/cle",
            "/api/downloads/token",
            "/api/tools/execute",
            "/api/file",
            "/api/file/film",
        ] {
            assert!(sensible(&changer, chemin), "{chemin}");
        }
        for chemin in [
            "/api/status",
            "/api/events",
            "/api/history",
            "/api/agent",
            "/api/tools/job",
            "/api/file",
        ] {
            assert!(!sensible(&lire, chemin), "{chemin}");
        }
        for chemin in ["/api/tours", "/api/history/save", "/api/files/open", "/api/preferences"] {
            assert!(!sensible(&changer, chemin), "{chemin}");
        }
    }
}
