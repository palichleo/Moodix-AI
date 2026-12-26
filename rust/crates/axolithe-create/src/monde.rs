//! Ce que la création lit et fait hors d'elle-même : le catalogue des workflows et ses fichiers, le moteur Python,
//! le modèle de chat qui laisse la carte, le directeur des modèles, l'image d'une vidéo. Le serveur implémente
//! `Monde` ; les essais le remplacent.

use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;

use axolithe_core::{Annulation, Probleme};
use axolithe_media::image_fixe::{ImageFixe, Laquelle};
use axolithe_models::familles::Familles;
use axolithe_models::workflows::Workflow;
use axolithe_models::workflows::travail::Options;
use serde_json::{Map, Value};
use tokio::sync::mpsc;

use crate::Media;

/// Un futur qui se garde dans une boîte, pour un trait qui se tient derrière `dyn`.
pub type Futur<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Le monde vu de la création.
pub trait Monde: Send + Sync + 'static {
    /// Les workflows tels que le catalogue les liste maintenant (`catalog.list()`), avec ce que le moteur en dit.
    fn workflows(&self) -> Futur<'_, Result<Vec<Value>, Probleme>>;
    /// Le workflow `id` vérifié (`catalog.read`).
    fn lire_workflow(&self, id: String) -> Futur<'_, Result<Workflow, Probleme>>;
    /// Le travail que le moteur recevra pour ce workflow et ces arguments (`catalog.prepare`).
    fn preparer(&self, workflow: Workflow, arguments: Value, options: Options) -> Futur<'_, Result<Value, Probleme>>;
    fn familles(&self) -> Arc<Familles>;
    /// Le fichier de chaque LoRA des workflows, par son identifiant dans le registre (`#loraFiles`).
    fn noms_des_loras(&self) -> HashMap<String, String>;
    /// Ce qu'un workflow livré à qui manque un fichier téléchargerait (`offerOf`), rien sinon.
    fn offre(&self, workflow: Value) -> Futur<'_, Option<Value>>;
    /// Les dossiers des LoRA (`foldersOf('', 'lora')`).
    fn dossiers_lora(&self) -> Vec<PathBuf>;
    /// L'image d'une entrée que la page peut montrer (`previewOf`) : la pièce jointe, l'aperçu d'une référence, la vignette
    /// d'une prise (une prise image elle-même tant qu'elle n'en a pas) ; rien pour le reste.
    fn apercu(&self, reference: &Map<String, Value>, conversation: &str, media: &str) -> Option<String>;
    /// Le moteur Python des créations.
    fn moteur(&self) -> &dyn Moteur;
    /// Le modèle de chat local, vu de la création.
    fn chat(&self) -> &dyn ModeleDeChat;
    /// Le directeur des modèles (le modèle par défaut d'un usage, une création cloud) ; rien : rien ne change.
    fn directeur(&self) -> Option<&dyn Directeur> {
        None
    }
    /// La première ou la dernière image d'une vidéo, à sa taille (`extractStill`).
    fn image_de_video(&self, chemin: PathBuf, laquelle: Laquelle) -> Futur<'_, Result<ImageFixe, Probleme>>;
    /// Le LoRA « Layout to Render » de la maquette, s'il est dans les dossiers ; ce qui manque sinon.
    fn lora_de_la_maquette(&self) -> Futur<'_, Result<PathBuf, Probleme>> {
        Box::pin(async { Err(Probleme::new(axolithe_core::Code::MaquetteIndisponible)) })
    }
    /// Ce que la maquette n'a pas encore (`maquette.status()` : `lora`, `depth`), rien quand elle n'existe pas ici.
    fn etat_de_la_maquette(&self) -> Futur<'_, Option<Map<String, Value>>> {
        Box::pin(async { None })
    }
}

/// Ce qu'une création demande à une carte, pour que la sienne soit choisie.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Besoin {
    pub media: Media,
    /// Le plus gros de ses fichiers, en octets.
    pub octets: u64,
}

/// La carte d'une création.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CarteChoisie {
    /// Son rang parmi les cartes, pour la file (0 sur un ordinateur d'une carte).
    pub rang: u32,
    /// Son identifiant, sur un ordinateur qui en a plusieurs.
    pub id: Option<String>,
    /// Le modèle de chat, sur une autre, reste ouvert pendant la création.
    pub chat_reste: bool,
}

/// Le moteur Python, vu d'une création.
pub trait Moteur: Send + Sync {
    /// La carte que cette création prendrait maintenant.
    fn choisir(&self, _besoin: Besoin) -> Futur<'_, CarteChoisie> {
        Box::pin(async { CarteChoisie::default() })
    }
    /// La création a sa place dans la file : cette carte est la sienne, le moteur y passe à son `pret` suivant.
    fn prendre(&self, _carte: CarteChoisie) {}
    /// La plus grande carte, quand la création en cours en a pris une autre ; rien sinon.
    fn plus_grande(&self) -> Option<CarteChoisie> {
        None
    }
    /// Le moteur démarré s'il ne l'est pas ; vrai s'il ne fait rien d'autre (`client.status`).
    fn pret<'a>(&'a self, arret: &'a Annulation) -> Futur<'a, Result<bool, Probleme>>;
    /// Ce qui se vérifie sans la carte (`preflight`).
    fn verifier(&self, travail: Value, arret: Annulation) -> Futur<'_, Result<Value, Probleme>>;
    /// `generate`, sous la place que la création tient ; chaque avancée du moteur est envoyée telle qu'il la dit.
    fn generer(
        &self,
        travail: Value,
        arret: Annulation,
        progression: mpsc::UnboundedSender<Value>,
    ) -> Futur<'_, Result<Value, Probleme>>;
    /// La carte rendue ; `reserve` : ce que pèse le modèle de chat qui revient.
    fn liberer(&self, reserve: Option<u64>) -> Futur<'_, Result<Value, Probleme>>;
}

/// Le modèle de chat, vu d'une création : il laisse la carte, il revient.
pub trait ModeleDeChat: Send + Sync {
    /// Un modèle de cet ordinateur (un modèle distant ne tient rien sur la carte).
    fn local(&self) -> bool;
    /// Arrêté (rien à rendre, rien à attendre).
    fn arrete(&self) -> bool;
    /// Il reste où il est pendant une création : sur d'autres cartes que la sienne, tout entier.
    fn a_part(&self) -> bool {
        false
    }
    /// Il reste : la dictée et la voix seules laissent la carte de la création, quand elles y tournent.
    fn ceder_sans_lui(&self) -> Futur<'_, ()> {
        Box::pin(async {})
    }
    /// Il laisse la carte, avec la dictée et la voix qui y tournent ; vrai s'il était là.
    fn ceder(&self) -> Futur<'_, bool>;
    /// Il revient, s'il était là et que rien d'autre ne l'a remplacé.
    fn reprendre(&self, etait: bool) -> Futur<'_, Result<(), Probleme>>;
    /// Ce qu'il pèse une fois chargé (son fichier et celui de sa vision), en octets.
    fn octets(&self) -> u64;
}

/// Sans modèle de chat local : rien à rendre, rien à recharger (comme un modèle distant).
pub struct PasDeModeleLocal;

impl ModeleDeChat for PasDeModeleLocal {
    fn local(&self) -> bool {
        false
    }

    fn arrete(&self) -> bool {
        true
    }

    fn ceder(&self) -> Futur<'_, bool> {
        Box::pin(async { false })
    }

    fn reprendre(&self, _etait: bool) -> Futur<'_, Result<(), Probleme>> {
        Box::pin(async { Ok(()) })
    }

    fn octets(&self) -> u64 {
        0
    }
}

/// Ce qu'une demande devient avant d'être routée (`steer` de lib/model-director.mjs).
#[derive(Debug, Clone)]
pub enum Dirige {
    /// Le workflow local à prendre (`arguments.workflow`), ou les arguments inchangés avec une note.
    Local {
        arguments: Map<String, Value>,
        notes: Vec<String>,
    },
    /// Une création cloud : son entrée de la table des modèles.
    Cloud {
        entree: Value,
        arguments: Map<String, Value>,
        notes: Vec<String>,
    },
}

/// Ce qu'on demande au directeur des modèles.
#[derive(Debug, Clone, Copy)]
pub struct Dirigee<'a> {
    pub verbe: &'a str,
    pub arguments: &'a Map<String, Value>,
    pub a_la_main: bool,
    /// Les sources de l'appel par rôle du verbe, chacune avec son média (`givenOf`).
    pub donnees: &'a [(String, Vec<Map<String, Value>>)],
}

/// Le directeur des modèles : le modèle par défaut d'un usage, une création cloud, le garde-fou des entrées. Rien
/// (`Ok(None)`) quand l'utilisateur n'a rien choisi et qu'aucun compte ne crée : rien ne change.
pub trait Directeur: Send + Sync {
    fn diriger<'a>(&'a self, demande: Dirigee<'a>) -> Futur<'a, Result<Option<Dirige>, Probleme>>;
    /// La proposition d'une création cloud que `diriger` a choisie (`cloud.propose`) : son entrée de la table, la
    /// demande telle que l'appel la passe.
    fn proposer_cloud(
        &self,
        entree: Value,
        demande: crate::distant::creation::Proposer,
    ) -> Futur<'_, Result<Value, Probleme>>;
}
