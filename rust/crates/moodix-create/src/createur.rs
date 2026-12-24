//! Le créateur : ce que les routes et la boucle de l'agent appellent pour proposer, réviser, accepter, refuser,
//! arrêter et suivre une création (lib/tool-runtime.mjs, `ToolRuntime`, découpé en types : ARCHITECTURE.md § 11).
//! Le travail d'une demande est dans `demande.rs` (proposer), `revision.rs` (réviser), `execution.rs` (lancer,
//! suivre, ranger), `entrees.rs` (les entrées résolues), `series.rs` (les séries) et `reprise.rs` (au lancement).

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use moodix_core::file::File;
use moodix_core::{Code, Probleme};
use moodix_machine::eveil::Eveil;
use moodix_store::Base;
use moodix_store::prises::Session;
use serde_json::{Map, Value};

use crate::monde::Monde;
use crate::proposition::{PROPOSITIONS_MAX, Proposition, Vie};
use crate::reglages::ReglagesGeneration;
use crate::travail::Travail;

/// Le temps que le moteur garde ses modèles sur la carte après une création du Studio quand aucune ne suit
/// (`KEEP_MS`) : assez pour essayer quelques prompts d'affilée, pas toute la soirée.
pub const GARDE: Duration = Duration::from_secs(5 * 60);
/// Le temps que le modèle de chat reste hors de la carte entre deux images d'une série quand la suivante ne part
/// pas (`SERIES_IDLE_MS`) : la page qui la faisait est partie.
pub const ENTRE_DEUX_IMAGES: Duration = Duration::from_secs(60);
/// Les créations faites, gardées pour « Relancer » (`ran`).
const FAITES_MAX: usize = 32;
/// Les tours comptés, au plus (`turns`).
const TOURS_MAX: usize = 256;

/// Ce dont le créateur a besoin.
pub struct OptionsCreateur {
    pub base: Base,
    pub session: Arc<Session>,
    pub file: Arc<File>,
    /// Retient la veille de l'ordinateur le temps d'une création.
    pub eveil: Eveil,
    /// Le dossier des données (les copies données au moteur : `runner-input/`, les références).
    pub donnees: PathBuf,
    /// Le dossier des créations.
    pub sorties: PathBuf,
    /// Le dossier des pièces jointes des conversations (`history/`).
    pub historique: PathBuf,
    /// La version du programme, écrite dans la fiche de chaque fichier.
    pub version: String,
    pub garde: Duration,
    pub entre_deux_images: Duration,
}

/// Une série d'images demandée en un appel : les prompts qui restent, ce qu'il faut pour proposer la suivante.
#[derive(Debug, Clone)]
pub(crate) struct Serie {
    pub id: String,
    pub appel: Value,
    pub conversation: String,
    pub tour: String,
    pub messages: Vec<Value>,
    pub styles: Vec<Value>,
    pub citees: Vec<Value>,
    pub gardes: bool,
    pub a_la_main: bool,
    pub prompts: VecDeque<String>,
    pub rang: usize,
    pub total: usize,
    pub creee: Instant,
    /// Sa première image est partie : les suivantes suivent seules (`agreed`).
    pub convenue: bool,
    /// La même création refaite, une graine par prise : aucun autre prompt.
    pub meme: bool,
}

impl Serie {
    /// Il lui reste une image à faire.
    pub fn reste(&self) -> bool {
        if self.meme {
            self.rang < self.total
        } else {
            !self.prompts.is_empty()
        }
    }
}

#[derive(Default)]
pub(crate) struct Etat {
    pub propositions: Vec<Proposition>,
    pub faites: Vec<Proposition>,
    pub series: Vec<Serie>,
    pub tours: Vec<(String, u32)>,
    pub travail: Option<Travail>,
    /// Les modèles d'une création laissés sur la carte pour la suivante (`kept`), et le numéro de leur minuteur.
    pub gardee: bool,
    pub garde_numero: u64,
    /// La série dont les images laissent le modèle de chat hors de la carte (`owed`), et son minuteur.
    pub du: Option<String>,
    pub du_numero: u64,
}

impl Etat {
    pub fn tours_de(&self, tour: &str) -> u32 {
        self.tours.iter().find(|(id, _)| id == tour).map_or(0, |(_, n)| *n)
    }

    pub fn compter_tour(&mut self, tour: &str) {
        match self.tours.iter_mut().find(|(id, _)| id == tour) {
            Some((_, n)) => *n += 1,
            None => {
                self.tours.push((tour.to_string(), 1));
                if self.tours.len() > TOURS_MAX {
                    self.tours.remove(0);
                }
            }
        }
    }

    /// Une proposition gardée : les expirées partent d'abord ; au-delà de 32, la plus ancienne, sauf celle qui attend un
    /// téléchargement.
    pub fn garder(&mut self, proposition: Proposition) {
        let maintenant = Instant::now();
        self.propositions.retain(|p| p.vivante(maintenant));
        if self.propositions.len() >= PROPOSITIONS_MAX {
            let rang = self
                .propositions
                .iter()
                .position(|p| p.vie == Vie::Proposee)
                .unwrap_or(0);
            self.propositions.remove(rang);
        }
        self.propositions.push(proposition);
    }

    pub fn proposition(&mut self, id: &str) -> Option<&mut Proposition> {
        self.propositions.iter_mut().find(|p| p.id == id)
    }

    pub fn retirer(&mut self, id: &str) -> Option<Proposition> {
        let rang = self.propositions.iter().position(|p| p.id == id)?;
        Some(self.propositions.remove(rang))
    }

    pub fn garder_faite(&mut self, proposition: Proposition) {
        self.faites.retain(|p| p.id != proposition.id);
        self.faites.push(proposition);
        if self.faites.len() > FAITES_MAX {
            self.faites.remove(0);
        }
    }

    /// Une création tient la carte (`active`) : elle se fait, ou sa carte n'a pas été rendue.
    pub fn active(&self) -> bool {
        self.travail.as_ref().is_some_and(Travail::active)
    }
}

pub(crate) struct Interieur {
    pub options: OptionsCreateur,
    pub monde: Arc<dyn Monde>,
    pub etat: Mutex<Etat>,
    pub fermeture: AtomicBool,
    /// Tenu le temps que le modèle de chat revient après une série arrêtée (`returning`) : l'image suivante l'attend.
    pub retour: tokio::sync::Mutex<()>,
}

/// Le créateur. Se clone : toutes les copies parlent du même.
#[derive(Clone)]
pub struct Createur(pub(crate) Arc<Interieur>);

impl Createur {
    pub fn new(options: OptionsCreateur, monde: Arc<dyn Monde>) -> Self {
        Createur(Arc::new(Interieur {
            options,
            monde,
            etat: Mutex::new(Etat::default()),
            fermeture: AtomicBool::new(false),
            retour: tokio::sync::Mutex::new(()),
        }))
    }

    pub(crate) fn etat(&self) -> MutexGuard<'_, Etat> {
        self.0.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn monde(&self) -> &dyn Monde {
        self.0.monde.as_ref()
    }

    pub(crate) fn options(&self) -> &OptionsCreateur {
        &self.0.options
    }

    /// La carte n'a pas été rendue : rien ne part avant « Reprendre ».
    pub fn carte_bloquee(&self) -> bool {
        self.etat().travail.as_ref().is_some_and(|t| t.bloque)
    }

    pub fn ferme(&self) -> bool {
        self.0.fermeture.load(Ordering::SeqCst)
    }

    /// Refusé pendant la fermeture.
    pub(crate) fn ouvert(&self) -> Result<(), Probleme> {
        if self.ferme() {
            return Err(Probleme::new(Code::ApplicationFermeture));
        }
        Ok(())
    }

    /// Les réglages de la génération (`getConfig`) : ceux gardés et vérifiés, sinon ceux par défaut.
    pub async fn reglages(&self) -> ReglagesGeneration {
        let garde = moodix_store::reglages::lire(&self.options().base, moodix_store::reglages::Cle::Generation)
            .await
            .ok()
            .flatten();
        garde
            .and_then(|valeur| crate::reglages::verifier(&valeur).ok())
            .and_then(|objet| serde_json::from_value(Value::Object(objet)).ok())
            .unwrap_or_default()
    }

    /// Garde les réglages de la génération (« Toujours » d'une image : la Création locale à « Tout autoriser »).
    pub(crate) async fn garder_reglages(&self, reglages: &ReglagesGeneration) -> Result<(), Probleme> {
        let valeur = serde_json::to_value(reglages).map_err(Probleme::interne)?;
        let ancienne = moodix_store::reglages::lire(&self.options().base, moodix_store::reglages::Cle::Generation)
            .await?
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        let mut fusion = ancienne;
        for (cle, v) in valeur.as_object().cloned().unwrap_or_default() {
            fusion.insert(cle, v);
        }
        let garde = crate::reglages::verifier(&Value::Object(fusion))?;
        moodix_store::reglages::ecrire(
            &self.options().base,
            moodix_store::reglages::Cle::Generation,
            &Value::Object(garde),
        )
        .await
    }

    /// Les générations comptées pour ce message (`turns`), cloud comprises.
    pub fn tours(&self, tour: &str) -> u32 {
        self.etat().tours_de(tour)
    }

    /// « Générer » d'une proposition cloud, sous la limite de générations de son message, comptée avec celles de cet
    /// ordinateur (100 par message, comme l'ancien `runtime.turns`) ; partie, elle compte.
    pub async fn generer_dans_le_cloud(
        &self,
        distant: &Arc<crate::distant::Distant>,
        mut demande: crate::distant::creation::Generer,
    ) -> Result<Value, Probleme> {
        let tour = distant.proposition(&demande.requete).and_then(|p| p.tour);
        if let Some(tour) = &tour {
            demande.tour_plein = self.tours(tour) >= self.reglages().await.max_iterations;
        }
        let vue = distant.generer(demande).await?;
        if let Some(tour) = &tour {
            self.etat().compter_tour(tour);
        }
        Ok(vue)
    }

    /// Une création tient la carte (`active`).
    pub fn active(&self) -> bool {
        self.etat().active()
    }

    /// La création en cours écrit sa prise dans la conversation `id` (`writes`).
    pub fn ecrit(&self, id: &str) -> bool {
        !id.is_empty()
            && self
                .etat()
                .travail
                .as_ref()
                .is_some_and(|t| t.en_cours() && t.conversation == id)
    }

    /// Les propositions et ce qui a été fait d'une conversation effacée sont oubliés (`forgetConversation`).
    pub fn oublier_conversation(&self, conversation: &str) {
        let du = {
            let mut etat = self.etat();
            etat.propositions.retain(|p| p.conversation != conversation);
            etat.faites.retain(|p| p.conversation != conversation);
            let parties: Vec<String> = etat
                .series
                .iter()
                .filter(|s| s.conversation == conversation)
                .map(|s| s.id.clone())
                .collect();
            etat.series.retain(|s| s.conversation != conversation);
            let active = etat.active();
            if !active
                && etat
                    .travail
                    .as_ref()
                    .and_then(|t| t.fiche.as_ref())
                    .and_then(|f| f.get("conversationId"))
                    .and_then(Value::as_str)
                    == Some(conversation)
            {
                etat.travail = None;
            }
            etat.du.as_ref().is_some_and(|d| parties.contains(d))
        };
        if du {
            let createur = self.clone();
            tokio::spawn(async move { createur.retour_du_chat().await });
        }
    }

    /// Tout est oublié (l'historique effacé, `clear`).
    pub fn vider(&self) {
        {
            let mut etat = self.etat();
            etat.propositions.clear();
            etat.faites.clear();
            etat.series.clear();
            etat.tours.clear();
            if !etat.active() {
                etat.travail = None;
            }
        }
        let createur = self.clone();
        tokio::spawn(async move { createur.retour_du_chat().await });
    }

    /// Garde le dossier des fiches de la page : l'onglet qui a lancé la création a parlé (`seen`).
    pub fn vu(&self, onglet: &str) {
        if onglet.is_empty() {
            return;
        }
        if let Some(travail) = self.etat().travail.as_mut()
            && travail.onglet.as_deref() == Some(onglet)
        {
            travail.onglet_vu = Some(Instant::now());
        }
    }

    /// L'onglet qui a lancé la création est fermé ou rechargé : un autre peut la suivre aussitôt (`left`).
    pub fn parti(&self, onglet: &str) {
        if onglet.is_empty() {
            return;
        }
        if let Some(travail) = self.etat().travail.as_mut()
            && travail.onglet.as_deref() == Some(onglet)
        {
            travail.onglet_vu = None;
        }
    }

    /// Ferme : la création en cours est arrêtée et attendue, la carte rendue.
    pub async fn fermer(&self) {
        self.0.fermeture.store(true, Ordering::SeqCst);
        {
            let mut etat = self.etat();
            etat.du = None;
            etat.du_numero += 1;
        }
        let _ = self.arreter(None, None);
        self.attendre_la_fin().await;
        self.rendre_la_carte().await;
    }

    /// Les arguments d'un appel en objet.
    pub(crate) fn arguments_de(appel: &Value) -> Result<Map<String, Value>, Probleme> {
        let texte = appel
            .get("function")
            .and_then(|f| f.get("arguments"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        match serde_json::from_str::<Value>(texte) {
            Ok(Value::Object(objet)) => Ok(objet),
            Ok(_) => Err(Probleme::new(Code::ParametresOutilInvalides).statut(502)),
            Err(_) => Err(Probleme::new(Code::ParametresOutilModeleInvalides).statut(502)),
        }
    }
}
