//! Ce que le serveur tient pour toute sa vie : ses dossiers, sa base, sa page, sa clé, son fil d'événements et
//! sa file de travail. Partagé par toutes les routes.

use std::collections::HashMap;
use std::ops::Deref;
use std::sync::{Arc, Mutex, OnceLock, PoisonError, Weak};

use axolithe_core::Annulation;
use axolithe_core::chemins::Dossiers;
use axolithe_core::evenements::Fil;
use axolithe_core::file::File;
use axolithe_engines::python::MoteurPython;
use axolithe_store::Base;
use axolithe_store::prises::Session;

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
    /// La veille de l'ordinateur, retenue pendant les créations (axolithe-machine).
    pub eveil: axolithe_machine::eveil::Eveil,
    /// FFmpeg, trouvé la première fois qu'un média en a besoin (axolithe-media).
    pub ffmpeg: Arc<axolithe_media::ffmpeg::Outil>,
    /// Les films des prises gardés avec leur vignette, lus une prise à la fois (axolithe-media).
    pub films: Arc<axolithe_media::film::gardes::Gardes>,
    /// Les archives de prises demandées (POST /api/takes/zip), servies à leur adresse quelques minutes.
    pub zips: axolithe_media::zip::Archives,
    /// Les fichiers que chaque bobine garde d'elle-même (axolithe-media).
    pub bobines: std::sync::Arc<crate::routes::exports::FichiersDesBobines>,
    /// Le moteur Python des créations et son environnement.
    pub moteur_python: MoteurPython,
    /// Donné pour arrêter le serveur proprement.
    pub arret: Annulation,
    /// Les modèles : familles, bibliothèque, téléchargements.
    pub modeles: Arc<crate::routes::modeles::Modeles>,
    /// Le dossier des modèles introuvable, tel qu'il a été vu la dernière fois.
    pub dossier_modeles: crate::routes::dossier_modeles::Veille,
    /// La conversion des modèles que le moteur ne lit pas tels quels.
    pub conversions: axolithe_models::conversion::Conversions,
    /// La machine : l'ordinateur en direct (axolithe-machine).
    pub machine: crate::routes::machine::Machine,
    /// Les builds de llama.cpp (axolithe-models).
    pub llama: crate::routes::llama::Llama,
    /// Les créations cloud : comptes, prix, accord, registre des dépenses (axolithe-create).
    pub distant: Arc<axolithe_create::distant::Distant>,
    /// Les moteurs : le modèle de chat, la dictée, la voix (axolithe-engines).
    pub moteurs: Arc<crate::routes::moteurs::Moteurs>,
    /// La création sur cet ordinateur : propositions, créations, séries, reprises (axolithe-create).
    pub createur: axolithe_create::Createur,
    /// Le catalogue des workflows et le registre des fichiers des modèles (axolithe-models), lus au premier besoin.
    pub catalogue: crate::routes::catalogue::CatalogueServeur,
    /// Les mises à jour et le raccourci (axolithe-setup).
    pub mises_a_jour: crate::routes::installation::Installation,
    /// Le coffre des clés et des comptes.
    pub coffre: Arc<dyn axolithe_core::coffre::Coffre>,
    /// Les modèles de chat distants et les comptes de l'utilisateur (axolithe-distants).
    pub distants: Arc<crate::routes::distants::Distants>,
    /// Les tours de l’agent conduits par le serveur (axolithe-boucle), posés au premier besoin.
    pub boucle: OnceLock<axolithe_boucle::conduite::Boucle>,
    /// Les lectures d’images faites par tour de l’ancienne page (`readsOf(turnId)` de `/api/chat`).
    pub lectures: Mutex<HashMap<String, i64>>,
    /// Combien de fois le modèle a été demandé pour nommer chaque conversation (`titleTries`).
    pub essais_de_nom: Mutex<HashMap<String, u32>>,
    /// Laquelle des deux créations, celle de cet ordinateur ou la cloud, est venue la dernière.
    pub derniere_creation: Mutex<crate::routes::creation::DerniereCreation>,
    /// La file des créations : ce qu'elle tient en mémoire (`axolithe_store::file_creations` a le reste).
    pub a_creer: crate::routes::file::billets::ACreer,
    /// Ce que chaque conversation et chaque sous-agent a lu des fichiers.
    pub empreintes: axolithe_outils::empreintes::Registre,
    /// Les maquettes que le modèle attend de voir vérifiées par une page ouverte.
    pub dessins: crate::routes::apercus::dessins::Dessins,
    /// Les programmes que l'agent laisse tourner (axolithe-outils).
    pub programmes: axolithe_outils::programmes::Programmes,
    /// Les lectures qui avancent : la même question posée à chaque fichier.
    pub lectures_en_fond: crate::routes::lectures::Suivies,
    /// Un message de plus à lire pour la mémoire, ou un modèle qui peut le lire.
    pub a_retenir: crate::routes::memoire::Reveil,
    /// Les résultats de créations que leur conversation attend de recevoir, une réponse s'y faisant.
    pub(crate) arrives: Arc<crate::routes::traces::arrives::Arrives>,
}

impl Etat {
    pub fn new(interieur: Interieur) -> Self {
        Etat(Arc::new(interieur))
    }

    /// L'état sans le tenir en vie (ce que la création et la boucle de l'agent gardent de lui : elles sont dedans).
    pub fn faible(&self) -> Weak<Interieur> {
        Arc::downgrade(&self.0)
    }

    pub fn depuis(faible: &Weak<Interieur>) -> Option<Etat> {
        faible.upgrade().map(Etat)
    }

    /// La boucle de l'agent, faite au premier besoin.
    pub fn boucle(&self) -> axolithe_boucle::conduite::Boucle {
        self.boucle.get_or_init(|| crate::routes::tours::boucle(self)).clone()
    }

    /// Les lectures d'images faites dans un tour de l'ancienne page.
    pub fn lectures_du_tour(&self, tour: &str) -> i64 {
        self.lectures
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(tour)
            .copied()
            .unwrap_or(0)
    }

    pub fn compter_les_lectures(&self, tour: &str, lectures: i64) {
        if tour.is_empty() {
            return;
        }
        let mut toutes = self.lectures.lock().unwrap_or_else(PoisonError::into_inner);
        if toutes.len() >= 256 && !toutes.contains_key(tour) {
            toutes.clear();
        }
        toutes.insert(tour.to_string(), lectures);
    }

    /// Celle qui vient d'être comptée a été coupée : elle n'a rien essayé.
    pub fn rendre_l_essai_de_nom(&self, id: &str) {
        let mut essais = self.essais_de_nom.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(faits) = essais.get_mut(id) {
            *faits = faits.saturating_sub(1);
        }
    }

    pub fn oublier_les_essais_de_nom(&self, id: &str) {
        let mut essais = self.essais_de_nom.lock().unwrap_or_else(PoisonError::into_inner);
        essais.remove(id);
    }

    /// Les demandes de nom déjà faites pour une conversation ; celle-ci comptée (deux au plus).
    pub fn essais_de_nom(&self, id: &str) -> u32 {
        let mut essais = self.essais_de_nom.lock().unwrap_or_else(PoisonError::into_inner);
        let faits = essais.get(id).copied().unwrap_or(0);
        if faits < 2 {
            if essais.len() >= 256 && !essais.contains_key(id) {
                essais.clear();
            }
            essais.insert(id.to_string(), faits + 1);
        }
        faits
    }
}

impl Deref for Etat {
    type Target = Interieur;

    fn deref(&self) -> &Interieur {
        &self.0
    }
}
