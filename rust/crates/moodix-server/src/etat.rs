//! Ce que le serveur tient pour toute sa vie : ses dossiers, sa base, sa page, sa clé, son fil d'événements et
//! sa file de travail. Partagé par toutes les routes.

use std::ops::Deref;
use std::sync::Arc;

use moodix_core::Annulation;
use moodix_core::chemins::Dossiers;
use moodix_core::evenements::Fil;
use moodix_core::file::File;
use moodix_engines::python::MoteurPython;
use moodix_store::Base;
use moodix_store::prises::Session;

use crate::page::Page;

#[derive(Clone)]
pub struct Etat(Arc<Interieur>);

pub struct Interieur {
    pub dossiers: Dossiers,
    pub base: Base,
    /// Ce que les fiches gardent pour la session : les prises jamais écrites, les copies pour le modèle.
    pub session: Arc<Session>,
    pub page: Page,
    /// La clé de la page, tirée à chaque lancement : `Authorization: Bearer …` sur `/api/`.
    pub jeton: String,
    /// Le secret des adresses des médias (`?key=`), gardé d'un lancement à l'autre.
    pub secret_medias: [u8; 32],
    pub port: u16,
    /// Qui répond sur ce port (`installationId`) : l'empreinte du dossier des données.
    pub installation: String,
    /// Ce qui tourne (`sourceRevision`) : la version et l'empreinte de la page.
    pub revision: String,
    pub fil: Arc<Fil>,
    /// Qui conduit le serveur (`/api/lifecycle`).
    pub controle: Arc<crate::controle::Controle>,
    pub file: Arc<File>,
    /// FFmpeg, trouvé la première fois qu'un média en a besoin (moodix-media).
    pub ffmpeg: Arc<moodix_media::ffmpeg::Outil>,
    /// Les films des prises gardés avec leur vignette, lus une prise à la fois (moodix-media).
    pub films: Arc<moodix_media::film::gardes::Gardes>,
    /// Les archives de prises demandées (POST /api/takes/zip), servies à leur adresse quelques minutes.
    pub zips: moodix_media::zip::Archives,
    /// Les fichiers que chaque bobine garde d'elle-même (moodix-media).
    pub bobines: std::sync::Arc<crate::routes::exports::FichiersDesBobines>,
    /// Le moteur Python des créations et son environnement.
    pub moteur_python: MoteurPython,
    /// Donné pour arrêter le serveur proprement.
    pub arret: Annulation,
    /// Les modèles : familles, bibliothèque, téléchargements.
    pub modeles: Arc<crate::routes::modeles::Modeles>,
    /// La machine : l'ordinateur en direct (moodix-machine).
    pub machine: crate::routes::machine::Machine,
    /// Les builds de llama.cpp (moodix-models).
    pub llama: crate::routes::llama::Llama,
    /// Les créations cloud : comptes, prix, accord, registre des dépenses (moodix-create).
    pub distant: Arc<moodix_create::distant::Distant>,
    /// Les moteurs : le modèle de chat, la dictée, la voix (moodix-engines).
    pub moteurs: Arc<crate::routes::moteurs::Moteurs>,
    /// La création sur cet ordinateur : propositions, créations, séries, reprises (moodix-create).
    pub createur: moodix_create::Createur,
    /// Le catalogue des workflows et le registre des fichiers des modèles (moodix-models), lus au premier besoin.
    pub catalogue: crate::routes::catalogue::CatalogueServeur,
    /// Les modèles de chat distants et les comptes de l'utilisateur (moodix-distants).
    pub distants: Arc<crate::routes::distants::Distants>,
}

impl Etat {
    pub fn new(interieur: Interieur) -> Self {
        Etat(Arc::new(interieur))
    }

    /// L'état sans le tenir en vie (ce que la création garde de lui : elle est dedans).
    pub fn faible(&self) -> std::sync::Weak<Interieur> {
        Arc::downgrade(&self.0)
    }

    pub fn depuis(faible: &std::sync::Weak<Interieur>) -> Option<Etat> {
        faible.upgrade().map(Etat)
    }
}

impl Deref for Etat {
    type Target = Interieur;

    fn deref(&self) -> &Interieur {
        &self.0
    }
}
