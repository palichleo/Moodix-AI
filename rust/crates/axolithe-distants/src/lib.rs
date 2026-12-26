//! Les modèles de chat distants : ChatGPT (le compte de l'utilisateur), Claude (la clé de sa Console), OpenRouter
//! (la clé que sa connexion fait) et « Autre service » (tout serveur « compatible OpenAI »).
//!
//! Tous répondent par la même interface, `Fournisseur`, que la boucle de l'agent utilise aussi pour le modèle
//! local : ses modèles, sa réponse (en flux ou entière, au format des « chat completions » que la page lit), ses
//! outils et ses images (dans le corps de la demande), sa réflexion, le compte de son contexte, ses erreurs.
//!
//! Les clés et le compte ChatGPT sont dans le coffre du système (`axolithe_core::coffre`) : jamais dans la base, un
//! journal, une erreur ou une réponse à la page. Le texte envoyé est celui de l'ancien serveur, au caractère près.
//!
//! Dépend d'`axolithe-core`, `axolithe-net`, `axolithe-store`, et d'`axolithe-agent` pour son JSON (`json`, `valeur`) :
//! `axolithe-agent` reste sans réseau ni base ouverte.

pub mod adresses;
pub mod cadence;
pub mod chatgpt;
pub mod claude;
pub mod compatible;
pub mod connexions;
pub mod ensemble;
pub mod flux;
pub mod js;
pub mod modele;
pub mod openrouter;
pub mod reseau;
pub mod retour;

#[cfg(test)]
mod essais;

use axolithe_core::file::Case;
use axolithe_core::{Annulation, Code, Probleme};
use futures_util::future::BoxFuture;
use serde::Serialize;
use serde_json::Value;

pub use flux::{Flux, Morceau};

/// Ce qui empêche une réponse.
#[derive(Debug, Clone)]
pub enum Echec {
    /// Arrêté par l'utilisateur : rien à dire.
    Arrete,
    /// Une erreur dite à l'utilisateur. `compte_perdu` : c'est le compte qui refuse, quoi qu'on lui demande (un
    /// abonnement fini, une session expirée, une clé refusée) ; la barre du chat grise alors son modèle.
    Dit { probleme: Probleme, compte_perdu: bool },
}

impl Echec {
    pub fn dit(probleme: Probleme) -> Self {
        Echec::Dit {
            probleme,
            compte_perdu: false,
        }
    }

    /// Un refus du compte lui-même.
    pub fn perdu(probleme: Probleme) -> Self {
        Echec::Dit {
            probleme,
            compte_perdu: true,
        }
    }

    pub fn compte_perdu(&self) -> bool {
        match self {
            Echec::Arrete => false,
            Echec::Dit { compte_perdu, .. } => *compte_perdu,
        }
    }

    /// L'erreur à dire (un arrêt : « Réponse interrompue. »).
    pub fn probleme(self) -> Probleme {
        match self {
            Echec::Arrete => Probleme::new(Code::DistantReponseInterrompue),
            Echec::Dit { probleme, .. } => probleme,
        }
    }
}

impl From<Probleme> for Echec {
    fn from(probleme: Probleme) -> Self {
        Echec::dit(probleme)
    }
}

/// Un modèle qu'un fournisseur propose, pour la barre du chat : `{ id, name, efforts, vision, context }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ModeleOffert {
    pub id: String,
    #[serde(rename = "name")]
    pub nom: String,
    /// Les forces de réflexion qu'il prend, de la plus faible à la plus forte.
    pub efforts: Vec<String>,
    /// S'il voit les images (inconnu : non dit).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vision: Option<bool>,
    /// Ce qu'il garde en tête, quand son fournisseur le dit.
    #[serde(rename = "context", skip_serializing_if = "Option::is_none")]
    pub contexte: Option<u64>,
}

/// Une demande au modèle : le corps au format des « chat completions » (ce que `chatPayload` fait, ou une demande
/// du Studio), et ce qui l'accompagne.
pub struct Demande {
    pub corps: Value,
    /// Quelques mots demandés à côté de la conversation (son nom) : une réponse courte, la réflexion la plus faible.
    pub breve: bool,
    /// La case qu'elle tient dans la file de travail : le modèle de cet ordinateur y a déjà lu le début de ce demandeur.
    pub case: Case,
    /// L'arrêt de l'utilisateur : la demande est coupée aussitôt.
    pub annulation: Annulation,
}

/// La réponse : son flux quand le corps demande `stream`, sinon son JSON entier.
pub enum Reponse {
    Flux(Flux),
    Entiere(Value),
}

/// Ce que le contexte compte : les jetons et la façon de les compter.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Compte {
    pub used: u64,
    pub precision: Precision,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Precision {
    /// Compté par le modèle lui-même.
    Exact,
    /// Le texte compté par le modèle, sans ses images.
    Estimated,
    /// Le texte seulement, des images n'étant pas comptées.
    TextOnly,
    /// Estimé d'après la longueur de ce qui est envoyé.
    Rough,
}

/// Un modèle de chat, d'où qu'il réponde. Les appels rendent la main dès que l'arrêt est donné.
pub trait Fournisseur: Send + Sync {
    /// Attend que le modèle ait de la place pour cette demande, sans la lui envoyer. Un service en a toujours.
    fn attendre<'a>(&'a self, _demande: &'a Demande) -> BoxFuture<'a, ()> {
        Box::pin(std::future::ready(()))
    }
    /// La réponse à une demande : ses mots, sa réflexion, son appel d'outil, sa fin et son usage.
    fn repondre(&self, demande: Demande) -> BoxFuture<'_, Result<Reponse, Echec>>;
    /// Ce que le corps occupe du contexte.
    fn compter<'a>(&'a self, corps: &'a Value) -> BoxFuture<'a, Result<Compte, Echec>>;
}
