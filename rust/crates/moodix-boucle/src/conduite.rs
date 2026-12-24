//! La conduite d'un tour (`sendMessage` de public/app.js) : les passages au modèle les uns après les autres, chaque
//! appel lu et fait, la conversation écrite avant chaque effet et après chaque résultat, ce que la page doit montrer
//! dit sur le fil (`tour`). La page peut se fermer, se recharger ou s'ouvrir deux fois : le tour continue ici.

mod agent;
mod compaction;
pub use compaction::Suivis;
mod appel_ecrit;
mod arrivees;
pub use arrivees::Commence;
mod a_reprendre;
mod coupee;
pub mod creation;
mod en_rond;
mod film;
mod manque;
mod muet;
mod pause;
mod personnage;
mod programmes;
pub(crate) mod regard;
mod remise;
mod repartir;
pub use repartir::Reprise as Modifier;
mod reponses;
mod reprise;
mod resultats;
mod sous_agents;
mod suite;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use futures_util::future::BoxFuture;
use serde_json::{Map, Value, json};
use tokio::sync::{Mutex as MutexAsync, mpsc};

use crate::contexte::{CatalogueDuChat, VueDuModele};
use crate::creations::Creations;
use crate::etapes::{Carnet, Ouverte, debut_de_pensee, premiere_ligne};
use crate::evenement::EvenementTour;
use crate::lectures;
use crate::notes;
use crate::passage::{self, Demande, Manque, Raison, Relais};
use crate::tour::{Attente, Compteurs, DemandeDuTour, Donnees, Effet, EtatTour, Fin};
use crate::vitesses::Vitesses;
use manque::Coupure;
use moodix_agent::appel_en_texte::texte_dit;
use moodix_agent::compaction::suivi::Suivi;
use moodix_agent::corps::{LECTURES_PAR_TOUR, PLAFOND_DES_LECTURES};
use moodix_agent::reflexion::Reflexion;
use moodix_agent::transcription;
use moodix_core::evenements::{Fil, Genre as GenreEvenement};
use moodix_core::file::{Acces, File, Lieu, Politique, Rang};
use moodix_core::{Annulation, Code, Probleme};
use moodix_distants::Fournisseur;
use moodix_outils::Boite;
use moodix_store::a_reprendre::Reprise;
use moodix_store::etapes::{Genre, Issue, Lignes};
use moodix_store::prises::Session;
use moodix_store::{Base, Sql, conversations, tours};

/// Les réponses du modèle dans un tour, au plus : le garde-fou d'une boucle qui ne finirait pas. Assez pour cent
/// créations, chacune suivie de ce que le modèle en dit.
pub const PASSAGES_MAX: u32 = 400;

/// Le modèle qui répond maintenant, et ce que le texte en sait.
pub type ModeleActuel = (Arc<dyn Fournisseur>, VueDuModele);

/// Le modèle de chat et ce qui l'entoure, vus de la boucle : le serveur les donne.
pub trait Modeles: Send + Sync {
    /// Le modèle choisi, prêt ou non (local : son moteur ; distant : sa connexion).
    fn actuel(&self) -> BoxFuture<'_, Result<ModeleActuel, Probleme>>;
    /// Le modèle prêt à répondre, démarré s'il le faut (`waitForModel`) ; `en_attente` est appelé tant qu'il se
    /// charge.
    fn attendre_pret<'a>(
        &'a self,
        annulation: &'a Annulation,
        en_attente: &'a (dyn Fn() + Send + Sync),
    ) -> BoxFuture<'a, Result<(), Probleme>>;
    /// Un modèle distant répond (la réflexion du modèle local ne le concerne pas).
    fn distant(&self) -> bool;
    /// Prêt à répondre maintenant, sans rien attendre (`state.status.state === 'ready'`).
    fn pret(&self) -> bool;
    /// Ce que le catalogue des créations donne aux outils.
    fn catalogue(&self) -> BoxFuture<'_, Result<CatalogueDuChat, Probleme>>;
    /// Les lieux qu'une réponse tient dans la file de travail, quel que soit son rang.
    fn lieux_d_une_reponse(&self) -> Vec<(Lieu, Acces)>;
    /// Les outils d'agent d'un tour dans le projet `projet`, quand la capacité Agent est allumée : sur son
    /// Workspace, leurs résultats à la taille de la fenêtre du modèle choisi. Rien : éteinte (le défaut de ce trait, pour les essais).
    /// `conversation` : celle du tour, pour ce qu'elle a déjà lu de ses dossiers de travail (`moodix_outils::dossiers`).
    fn agent<'a>(&'a self, _projet: &'a str, _conversation: &'a str) -> BoxFuture<'a, Result<Option<Boite>, Probleme>> {
        Box::pin(async { Ok(None) })
    }
    /// Les réponses du modèle dans un tour, au plus (`PASSAGES_MAX`). Le fusible des modèles payants (« Continuer ? »
    /// au lieu de s'arrêter) se branchera ici, d'après le modèle choisi.
    fn passages_max(&self) -> u32 {
        PASSAGES_MAX
    }
    /// Le plus grand contexte que le modèle de chat local accepte, en jetons. Rien : un modèle distant, ou pas su.
    fn contexte_max(&self) -> BoxFuture<'_, Option<u64>> {
        Box::pin(async { None })
    }
    /// Une création tient la carte du modèle de chat local (elle l'a déchargé, ou va le faire) : les réponses
    /// attendent sa fin (`conduite/pause.rs`). Faux pour un modèle distant ou tout entier sur une autre carte.
    fn creation_tient_le_chat(&self) -> bool {
        false
    }
    /// Prêt, et il le reste pendant une création de cet ordinateur (distant, ou tout entier sur une autre carte) : un message
    /// écrit pendant qu'elle se fait reçoit sa réponse sans attendre sa fin.
    fn repond_pendant_une_creation(&self) -> bool {
        false
    }
    /// Un programme laissé en marche finit pendant que sa conversation ne répond pas : le modèle est-il rappelé pour le dire ?
    /// Pas allumé (`conduite/programmes.rs`).
    fn repond_a_la_fin_d_un_programme(&self) -> bool {
        false
    }
    /// Le modèle de cet ordinateur vient-il de s'arrêter tout seul en devinant les mots suivants, ou en écrivant plusieurs
    /// réponses à la fois ? Il se rouvrira sans : la réponse coupée se refait.
    fn tombe_en_devinant(&self) -> BoxFuture<'_, bool> {
        Box::pin(async { false })
    }
    /// Le modèle distant a refusé une réponse pour trop de demandes (429) : une case de moins (`moodix_distants::cadence`).
    fn trop_de_demandes(&self) {}
    /// Une réponse du modèle reçue : assez de suite, une case de plus.
    fn reponse_reussie(&self) {}
    /// L'attente avant de redemander une réponse refusée pour trop de demandes, multipliée par les refus de suite.
    fn attente_apres_trop(&self) -> std::time::Duration {
        std::time::Duration::from_secs(2)
    }
}

/// Ce que la boucle partage avec le serveur.
pub struct Services {
    pub base: Base,
    /// Le dossier des données (les références y sont).
    pub donnees: PathBuf,
    /// Le dossier des pièces jointes des conversations.
    pub historique_dossier: PathBuf,
    pub session: Arc<Session>,
    pub fil: Arc<Fil>,
    pub file: Arc<File>,
    pub modeles: Arc<dyn Modeles>,
    pub creations: Arc<dyn Creations>,
}

/// Une demande de la page pour un tour.
#[derive(Debug, Clone)]
pub struct Nouveau {
    pub conversation: String,
    pub projet: String,
    /// Le message de l'utilisateur, tel que la page le fait (`userContent`) ; ses images jointes ont leur copie
    /// réduite (`image_url`) et leur fichier (`file`).
    pub message: Value,
    /// Les copies réduites des images déjà jointes à la conversation, par nom de fichier (`fillCopies`).
    pub copies: Map<String, Value>,
    pub demande: DemandeDuTour,
    /// Les consignes de l'utilisateur pour une conversation qui commence.
    pub consignes: Option<String>,
    /// La révision de la conversation que la page tient : une autre, et le message ne part pas.
    pub revision: Option<i64>,
    /// L'historique est gardé (`preferences.saveHistory`).
    pub historique: bool,
    /// Éteint, la conversation n'est que dans la page, qui la donne avec chaque message ; rien quand elle ne le fait pas
    /// (un message qui attendait dans la boîte) : ce que la dernière réponse en gardait.
    pub messages: Option<Vec<Value>>,
    /// Les consignes de tous (`globalInstructions`), pour une conversation sans message.
    pub consignes_globales: String,
    /// « Régénérer » : le dernier échange retiré, son message renvoyé (`repartir`). `message` est celui que la page montre.
    pub regenerer: bool,
}

/// Ce que l'utilisateur répond à ce que le tour attend.
#[derive(Debug)]
pub enum Reponse {
    /// Le résultat d'une question sur des prises (`askTakes`) : ce que la page écrivait tel quel.
    SurPrises(Value),
    /// La décision sur une proposition de création.
    Decision(Box<creation::Decidee>),
    /// Un réglage changé sur la carte de la proposition qui attend : celle qui la remplace, telle que la page la reçoit.
    Revue(Box<Value>),
    /// L'image d'un personnage vérifiée dans le Studio (`checkCharacter`), et le prompt de son écran.
    Personnage { verdict: Verdict, prompt: String },
    /// La réponse à une demande d'accord (`id` : celle de la demande montrée).
    Accord { id: String, choix: crate::accords::Choix },
}

/// Ce que l'utilisateur dit de l'image d'un personnage.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// « OK » : le remplacement se fait avec elle.
    Garder,
    /// « Autre image » : une autre, d'après le prompt de l'écran.
    Autre,
    /// « Annuler » : rien de plus.
    Annuler,
}

impl Verdict {
    /// La décision telle que la page la dit (`ok`, `again`, `cancel`).
    pub fn depuis(dit: &str) -> Option<Verdict> {
        match dit {
            "ok" => Some(Verdict::Garder),
            "again" => Some(Verdict::Autre),
            "cancel" => Some(Verdict::Annuler),
            _ => None,
        }
    }
}

/// Un tour qui tourne : ce que les routes en touchent.
pub struct Vivant {
    pub id: String,
    pub conversation: String,
    pub annulation: Annulation,
    reponses: mpsc::Sender<Reponse>,
    etat: std::sync::Mutex<(EtatTour, Donnees)>,
    /// Un sous-agent qui a dit ses derniers mots : on ne lui écrit plus (`clore`).
    close: AtomicBool,
    /// Un message a été mis dans la boîte de sa conversation pendant qu'il tourne.
    message_depose: AtomicBool,
    /// « Interrompre » demandé, ici ou d'une autre fenêtre : sa fin le dit, un arrêt du serveur ne le pose pas.
    arret_demande: AtomicBool,
    /// Un sous-agent : la conversation qui l'a lancé, et ce qui le tient à la réponse qui l'attend.
    famille: Option<sous_agents::Famille>,
    /// L'étape en cours (il pense, lit, attend, génère) : dite à la page avec la vue du tour.
    etape: std::sync::Mutex<Option<Ouverte>>,
    /// Quand son message est arrivé ; rien pour un tour repris après un arrêt du serveur.
    debut: Option<Instant>,
    /// Les vitesses du modèle, passage après passage : dites à la page qui revient, et au bilan du tour.
    vitesses: Arc<std::sync::Mutex<Vitesses>>,
    /// Ses appels d'outil et ce que le modèle en a lu, pour qui les relit pendant qu'il tourne.
    appels: std::sync::Mutex<crate::relire::Appels>,
    /// Sans historique, la conversation telle qu'il l'aurait écrite : la page la lit à sa fin, elle n'est nulle part ailleurs.
    gardee: std::sync::Mutex<Option<Value>>,
}

/// Le temps qu'un réglage changé sur une carte attend que le tour prenne celui d'avant.
const REVUE_MAX: std::time::Duration = std::time::Duration::from_secs(5);

impl Vivant {
    /// Où il en est, pour une page qui revient (`GET /api/tours/{id}`), lu d'un seul tenant : sur un ordinateur chargé,
    /// une question déjà posée se montrait encore sous l'étape d'avant.
    pub fn vue(&self) -> Value {
        let (etat, donnees) = &*self.etat.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        self.vue_de(*etat, donnees)
    }

    /// La vue du tour dans cet état : `ms`, ce que la réponse a pris jusqu'ici, comme son bilan le comptera. Son temps
    /// est lu avant celui de son étape : l'instant entre les deux passerait sinon pour du travail pendant qu'il vous
    /// attend.
    fn vue_de(&self, etat: EtatTour, donnees: &Donnees) -> Value {
        let ecoule = self.debut.map(|debut| debut.elapsed());
        let en_cours = self.etape_en_cours();
        let ms = if etat.fini() {
            ms_du_bilan(donnees)
        } else {
            let etapes = donnees.etapes.iter().chain(en_cours.as_ref());
            crate::bilan::du_tour(ecoule, etapes).ms
        };
        let mut vue = vue_du_tour(&self.id, &self.conversation, etat, donnees, en_cours, ms);
        if !etat.fini()
            && let Some(objet) = vue.as_object_mut()
            && let Some(vitesses) = self.vitesses_dites()
        {
            objet.insert("vitesses".into(), vitesses);
        }
        vue
    }

    /// Les vitesses moyennes du bloc en cours (`{lus, ecrits}`), ce qui en est su.
    fn vitesses_dites(&self) -> Option<Value> {
        let (lus, ecrits) = self
            .vitesses
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .du_bloc();
        let bilan = moodix_store::bilan::Bilan::default().avec_vitesses(lus, ecrits);
        (!bilan.vide()).then(|| bilan.json())
    }

    fn donnees(&self) -> Donnees {
        self.etat
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .1
            .clone()
    }

    /// Ses appels d'outil.
    fn appels(&self) -> std::sync::MutexGuard<'_, crate::relire::Appels> {
        self.appels.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Ajoute `message` à la conversation que ce tour tient, l'historique éteint.
    fn garder_aussi(&self, message: &Value) {
        let mut gardee = self.gardee.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let messages = gardee.as_mut().and_then(|gardee| gardee.get_mut("messages"));
        if let Some(messages) = messages.and_then(Value::as_array_mut) {
            messages.push(message.clone());
        }
    }

    /// Remplace la conversation qu'il tient, l'historique éteint.
    fn garder_ceci(&self, conversation: Value) {
        *self.gardee.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(conversation);
    }

    /// La conversation qu'il tient en mémoire, l'historique éteint.
    fn gardee(&self) -> Option<Value> {
        self.gardee
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// L'étape en cours, comme la page la lit ; rien entre deux étapes.
    fn etape_en_cours(&self) -> Option<Value> {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .map(Ouverte::json)
    }

    /// Une étape est en cours.
    fn etape_ouverte(&self) -> bool {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .is_some()
    }

    /// Une étape commence maintenant.
    fn etape_commence(&self, genre: Genre, resume: &str) {
        *self.etape.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(Ouverte::new(genre, resume));
    }

    /// L'étape de l'appel d'outil `appel` commence maintenant.
    fn etape_de_l_appel(&self, genre: Genre, resume: &str, appel: &str) {
        self.etape_reprise(Some(Ouverte::new(genre, resume).de_l_appel(appel)));
    }

    /// La même, avec la page du web qu'elle lit ou ce qu'elle y cherche : son bloc le montre dès maintenant.
    fn etape_de_l_outil(&self, (nom, genre): (&str, Genre), vise: &str, appel: &str) {
        self.etape_de_l_appel(genre, vise, appel);
        if nom == moodix_outils::web::lire::NOM {
            self.etape_web(crate::agent::page_en_cours(vise));
        }
        if nom == moodix_outils::web::chercher::NOM {
            self.etape_recherche(crate::agent::recherche_en_cours(vise));
        }
    }

    /// Le modèle écrit cet appel : son étape se montre déjà ; `suite` : le même appel, dont on sait maintenant plus.
    fn etape_qui_s_ecrit(&self, ecrit: &appel_ecrit::Ecrit, suite: bool) {
        let depuis = self.etape_suspendue().filter(|_| suite).map(|avant| avant.depuis);
        let Some((nom, genre)) = &ecrit.outil else { return };
        self.etape_de_l_outil((nom, *genre), &ecrit.vise, &ecrit.appel);
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.s_ecrit = true;
            ouverte.appel = Some(ecrit.appel.clone()).filter(|appel| !appel.is_empty());
            ouverte.depuis = depuis.unwrap_or(ouverte.depuis);
        }
    }

    /// L'attente de l'accord de l'utilisateur commence ; `demande` : ce qui est demandé ; `appel` : l'appel qui
    /// l'attend.
    fn etape_attend_l_accord(&self, demande: &str, appel: Option<&str>) {
        let mut ouverte = Ouverte::new(Genre::Attend, &premiere_ligne(demande));
        ouverte.accord = true;
        ouverte.appel = appel.map(str::to_string);
        *self.etape.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(ouverte);
    }

    /// L'étape en cours, mise de côté le temps d'une autre (`etape_reprise`).
    fn etape_suspendue(&self) -> Option<Ouverte> {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
            .map(Ouverte::de_cote)
    }

    /// L'étape mise de côté redevient celle en cours.
    fn etape_reprise(&self, suspendue: Option<Ouverte>) {
        *self.etape.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = suspendue.map(Ouverte::reprise);
    }

    /// Les sous-agents de la réponse sont l'étape en cours.
    fn etape_delegue(&self) -> bool {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .is_some_and(|ouverte| ouverte.genre == Genre::Delegue)
    }

    /// Ce que l'écriture en cours a changé.
    fn etape_lignes(&self, lignes: Option<Lignes>) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.lignes = lignes;
        }
    }

    /// Ce que la commande de l'appel `appel` vient d'écrire.
    fn etape_sortie(&self, appel: &str, texte: &str) -> bool {
        let mut etape = self.etape.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let sienne = etape
            .as_mut()
            .filter(|ouverte| ouverte.genre == Genre::Commande && ouverte.appel.as_deref() == Some(appel));
        sienne.map(|ouverte| ouverte.ecrit(texte)).is_some()
    }

    /// L'étape en cours finit : elle rejoint celles du tour. `resume` : ce qu'elle était, quand on ne le sait qu'à
    /// sa fin ; une réflexion se résume par sa première ligne. Un appel qui s'écrivait n'est pas une étape : rien n'en reste.
    fn etape_finie(&self, resume: Option<&str>) {
        // Sous le verrou de l'état : qui lit le tour la voit en cours ou finie, jamais ni l'une ni l'autre.
        let mut etat = self.etat.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let ouverte = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        let Some(ouverte) = ouverte.filter(|ouverte| !ouverte.s_ecrit) else {
            return;
        };
        let finie = if ouverte.genre == Genre::Pense && resume.is_none() {
            ouverte.finie(Some(debut_de_pensee(&etat.1.raisonnement)))
        } else {
            ouverte.finie(resume)
        };
        etat.1.etapes.push(finie.json());
    }

    /// Ce que l'étape en cours (un allègement) montre maintenant dans son bloc, et sa ligne.
    fn etape_detail(&self, resume: &str, compact: moodix_store::compact::Compact) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.resume = resume.to_string();
            ouverte.compact = Some(compact);
        }
    }

    /// Ce que l'étape en cours (une page du web qui se lit) montre maintenant dans son bloc.
    fn etape_web(&self, page: moodix_store::web::PageLue) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.web = Some(page.tenue());
        }
    }

    /// Ce que l'étape en cours (une recherche sur le web) montre maintenant dans son bloc.
    fn etape_recherche(&self, recherche: moodix_store::web::Recherche) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.recherche = Some(recherche.tenue());
        }
    }

    /// Ce que l'étape en cours (une maquette) a montré.
    fn etape_apercu(&self, apercu: moodix_store::apercus::vue::Vue) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.apercu = Some(apercu);
        }
    }

    /// L'étape en cours finit sans avoir fait ce qu'elle devait ; `code` : celui d'une commande.
    fn etape_issue(&self, issue: Issue, code: Option<i32>) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.issue = Some((issue, code));
        }
    }

    /// L'étape en cours n'a pas eu lieu (une création que le créateur n'a pas lancée) : rien n'en reste.
    fn etape_oubliee(&self) {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
    }

    pub fn etat(&self) -> EtatTour {
        self.etat.lock().unwrap_or_else(std::sync::PoisonError::into_inner).0
    }

    /// Un sous-agent : la conversation qui l'a lancé.
    fn parent(&self) -> Option<&str> {
        self.famille.as_ref().map(|famille| famille.parent.as_str())
    }

    /// Le tour de `conversation` ou d'un de ses sous-agents (sans elle : n'importe lequel).
    fn est_de(&self, conversation: Option<&str>) -> bool {
        conversation.is_none_or(|id| self.conversation == id || self.parent() == Some(id))
    }

    /// Donne la réponse de l'utilisateur ; rendue si le tour n'attendait rien.
    pub fn repondre(&self, reponse: Reponse) -> Result<(), Reponse> {
        if !self.etat().attend() {
            return Err(reponse);
        }
        self.reponses.try_send(reponse).map_err(|erreur| match erreur {
            mpsc::error::TrySendError::Full(reponse) | mpsc::error::TrySendError::Closed(reponse) => reponse,
        })
    }

    /// Ce que le tour attend.
    pub fn attente(&self) -> Option<Attente> {
        self.etat
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .1
            .attente
            .clone()
    }
}

/// Ce que la page lit d'un tour ; `en_cours` : son étape en cours (`{genre, ms, resume}`), s'il est vivant. Son plan
/// (`taches`) n'y est que s'il en a un : un tour sans plan se lit comme avant. Ce qu'il attend n'y est que dans l'état
/// où l'on peut y répondre (`Vivant::repondre`) : préparée, la demande n'est pas encore posée. `ms` : ce qu'il a pris
/// jusqu'ici, quand c'est su.
fn vue_du_tour(
    id: &str,
    conversation: &str,
    etat: EtatTour,
    donnees: &Donnees,
    en_cours: Option<Value>,
    ms: Option<u64>,
) -> Value {
    let mut vue = json!({
        "id": id,
        "conversationId": conversation,
        "etat": etat.nom(),
        "texte": donnees.texte,
        "raisonnement": donnees.raisonnement,
        "note": donnees.note,
        "attente": donnees.attente.as_ref().filter(|_| etat == EtatTour::Attente).map(attente_json),
        "creation": donnees.creation,
        "fin": donnees.fin,
        "etapes": donnees.etapes,
        "etape": en_cours,
        "bilan": donnees.bilan,
    });
    if !donnees.taches.is_empty()
        && let Some(objet) = vue.as_object_mut()
    {
        objet.insert("taches".into(), json!(donnees.taches));
    }
    // Il n'est pas la réponse à un message : la page qui ne le suit pas encore apprend par là qu'il commence.
    if let (true, Some(objet)) = (donnees.rappel || !donnees.suites.is_empty(), vue.as_object_mut()) {
        objet.insert("suite".into(), json!(true));
    }
    if let (Some(fond), Some(objet)) = (&donnees.fond, vue.as_object_mut()) {
        objet.insert("fond".into(), json!(fond));
    }
    if let (Some(bloc), Some(objet)) = (&donnees.bloc, vue.as_object_mut()) {
        objet.insert("bloc".into(), bloc.clone());
    }
    if let (Some(ms), Some(objet)) = (ms, vue.as_object_mut()) {
        objet.insert("ms".into(), json!(ms));
    }
    vue
}

/// Ce que le bilan d'un tour fini dit de son temps.
fn ms_du_bilan(donnees: &Donnees) -> Option<u64> {
    donnees.bilan.as_ref()?.get("ms")?.as_u64()
}

fn attente_json(attente: &Attente) -> Value {
    match attente {
        Attente::SurPrises { demande, .. } | Attente::Creation { demande, .. } | Attente::Accord { demande, .. } => {
            demande.clone()
        }
        Attente::Personnage { fiche, .. } => json!({ "verifier": fiche }),
    }
}

/// Le tour à conduire : tout ce qui change pendant qu'il tourne.
struct Conduite {
    services: Arc<Services>,
    vivant: Arc<Vivant>,
    reponses: mpsc::Receiver<Reponse>,
    historique: bool,
    projet: String,
    consignes: Option<String>,
    /// La conversation telle que le modèle la lit, pixels compris (les copies de ce tour, jamais écrites).
    messages: Vec<Value>,
    revision: Option<i64>,
    cree_le: String,
    /// Ce que la réflexion du dernier passage a duré, en secondes (`reasoning_seconds`).
    reflexion: Option<f64>,
    /// Les étapes du tour déjà posées sur ses messages : les autres le sont à l'écriture suivante.
    carnet: Carnet,
    /// Les vitesses du modèle, passage après passage, pour le bilan du tour.
    vitesses: Arc<std::sync::Mutex<Vitesses>>,
    /// Ce que le tour avait pris quand son bloc en cours a commencé ; rien : aucun message ne l'a coupé.
    avant_le_bloc: Option<u64>,
    /// Des messages écrits pendant ce tour ont rejoint la conversation : ils ne sont plus nulle part ailleurs.
    livres: bool,
    /// Un outil a été donné dans ce tour (`usedTool`).
    appele: bool,
    /// Rien n.a été reçu : le message, revenu dans la boîte de la page, reste le dernier et pas parti.
    rendu: bool,
    /// Repris après un arrêt du serveur : ce qui ne s'est pas fini n'attend plus rien.
    repris: bool,
    /// Après une prise que le modèle n'a pas vue, il ne peut qu'enchaîner un autre outil (`silent`).
    silencieux: bool,
    /// Les prises dont ses mots suivants sont l'analyse (`reviewed`).
    regardees: Vec<Value>,
    /// Ce qui a été créé depuis le message précédent, joint à celui-ci.
    regard: Option<regard::Regard>,
    /// La conversation ne tient plus dans le contexte du modèle : ce contexte, et le plus grand qu'il accepte.
    trop_petit: Option<(Option<u64>, Option<u64>)>,
    /// Le Workspace choisi pendant le tour (`Choix::Revoir`), qui juge les demandes d'accord depuis.
    revu: Option<Arc<moodix_outils::Workspace>>,
    /// Une création faite dans ce tour : le modèle de chat revient de la carte avant ses mots suivants.
    apres_creation: bool,
    /// Où en était la création que l'utilisateur vient d'arrêter, de 0 à 1.
    part: Option<f64>,
    /// La création qui se demande peut être laissée à la file (`Confiee`), avec les résultats de sa série déjà faits : rien
    /// ne la suit dans ce tour.
    confiable: Option<Vec<String>>,
    /// Les outils d'agent du tour (la capacité Agent allumée), lus au début de sa boucle.
    agent: Option<Arc<Boite>>,
    /// La réponse dont les appels se font, à garder avec l'accord que l'un d'eux attend.
    en_cours: Option<crate::tour::EnCours>,
    /// Ce qu'une réponse reprise après un arrêt sait déjà.
    deja: reprise::Deja,
    /// Les réponses demandées au modèle pour ce message, comptées pour toute la famille du tour (`PASSAGES_MAX`).
    reponses_du_tour: Arc<reponses::Reponses>,
    /// Ce que les comptes du modèle apprennent de cette conversation, pour alléger son contexte au bon moment.
    suivi: Suivi,
    /// Où ce suivi est gardé entre deux messages de la conversation.
    suivis: Suivis,
    /// Ce que le niveau 1 a retiré à chaque passage (rythme continu) depuis la dernière étape « Allège » : lectures,
    /// images.
    nettoyes: (usize, usize),
    /// Le passage suivant part tel quel, sans contrôle de sa taille : l'allègement n'a rien trouvé à retirer.
    sans_controle: bool,
    /// Un allègement forcé vient d'être fait après un refus du modèle (« contexte dépassé ») : un second refus arrête.
    force: bool,
    /// Une réponse coupée par le contexte plein vient d'être redemandée, la conversation allégée : une seule fois.
    allegee_pour_finir: bool,
    /// Les appels d'outil illisibles ou coupés, et ce que le modèle doit en apprendre.
    manques: manque::Manques,
    /// Les refus de suite du modèle distant pour trop de demandes (429) : la réponse est redemandée, trois fois au plus.
    trop: u32,
    /// Les passages envoyés depuis le dernier allègement (deux allègements à un passage d'écart sont notés au journal).
    envoyes_depuis: Option<u32>,
    /// La taille d'après du dernier bloc « Compact » est une estimation : le compte du passage suivant la corrige.
    compact_a_corriger: bool,
    /// Les messages de la boîte d'arrivée écrits dans la conversation : effacés de la boîte dans la même écriture.
    a_effacer: Vec<i64>,
    /// Un sous-agent : sa conversation principale, son genre, son nom ; rien pour une conversation de l'utilisateur.
    famille: Option<sous_agents::Famille>,
    /// Les tours vivants du serveur : un sous-agent y prend sa place comme tout tour.
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
}

/// Démarre un tour, ou met le message en attente quand une réponse tourne déjà dans sa conversation. Le message est
/// écrit avec le tour, dans une seule transaction.
pub async fn commencer(
    services: Arc<Services>,
    nouveau: Nouveau,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
) -> Result<Commence, Probleme> {
    commencer_avec(services, nouveau, vivants, suivis, None, None).await
}

/// `commencer`, avec les messages déjà pris dans la boîte quand c'est elle qui lance la réponse (`boite`). Une réponse
/// qui finit peut en lancer une autre par ici : le type nommé rompt ce cercle.
fn commencer_avec(
    services: Arc<Services>,
    nouveau: Nouveau,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    boite: Option<arrivees::DeLaBoite>,
    famille: Option<sous_agents::Famille>,
) -> BoxFuture<'static, Result<Commence, Probleme>> {
    Box::pin(async move {
        let mut pris: Vec<i64> = boite.as_ref().map(|boite| boite.ids.clone()).unwrap_or_default();
        let commence = commencer_dedans(services.clone(), nouveau, vivants, suivis, boite, famille, &mut pris).await;
        // Rien n'a commencé : les messages pris dans la boîte y retournent.
        if commence.is_err() {
            arrivees::remettre(&services, pris).await;
        }
        commence
    })
}

/// `pris` : les messages pris dans la boîte, à y remettre si rien ne commence.
async fn commencer_dedans(
    services: Arc<Services>,
    nouveau: Nouveau,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    boite: Option<arrivees::DeLaBoite>,
    famille: Option<sous_agents::Famille>,
    pris: &mut Vec<i64>,
) -> Result<Commence, Probleme> {
    if let Some(famille) = &famille {
        tracing::info!(
            "Sous-agent « {} » ({}) de la conversation {}",
            famille.nom,
            famille.genre.nom(),
            famille.parent
        );
    }
    let mut gardes = remise::vivants_libres(&services, &vivants, &nouveau.conversation).await;
    let suite = boite.as_ref().and_then(|boite| boite.suite.clone());
    if let Some(suite) = &suite {
        let occupee = gardes
            .iter()
            .any(|vivant| vivant.conversation == nouveau.conversation && !vivant.etat().fini());
        if occupee || !suite::encore_dues(&services.base, &nouveau.conversation, suite).await? {
            return Err(Probleme::new(Code::BoucleTourEnCours));
        }
    }
    let mut en_memoire = oublier_les_finis(&mut gardes, &nouveau.conversation);
    // Un message sur une conversation dont la proposition attend « Générer » : elle est refusée, son tour finit,
    // et le message part (la page le faisait par « Refuser » du Studio) ; acceptée, et qui attend son tour dans la
    // file, elle y garde sa place et se fera seule. L'image d'un personnage qui attend d'être
    // vérifiée : le remplacement est annulé (`decline` du Studio).
    let en_attente = gardes
        .iter()
        .find(|vivant| vivant.conversation == nouveau.conversation)
        .filter(|vivant| {
            matches!(
                vivant.attente(),
                Some(Attente::Creation { .. } | Attente::Personnage { .. })
            )
        })
        .cloned();
    if let Some(ancien) = en_attente {
        drop(gardes);
        let mut retour_de_la_creation = None;
        let reponse = match ancien.attente() {
            Some(Attente::Personnage { .. }) => Reponse::Personnage {
                verdict: Verdict::Annuler,
                prompt: String::new(),
            },
            Some(Attente::Creation { demande, .. }) => {
                let (retour, recu) = tokio::sync::oneshot::channel();
                retour_de_la_creation = Some(recu);
                Reponse::Decision(Box::new(creation::Decidee {
                    proposition: demande
                        .get("requestId")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    decision: creation::Decision::Laisser,
                    retour,
                }))
            }
            Some(Attente::SurPrises { .. } | Attente::Accord { .. }) | None => {
                let (retour, _recu) = tokio::sync::oneshot::channel();
                Reponse::Decision(Box::new(creation::Decidee {
                    proposition: String::new(),
                    decision: creation::Decision::Refuser { carte: false },
                    retour,
                }))
            }
        };
        let _ = ancien.repondre(reponse);
        for _ in 0..200 {
            // Elle garde son tour (une série commencée, une étape d'un personnage) : le message attend dans la boîte.
            let reste = retour_de_la_creation
                .as_mut()
                .is_some_and(|recu| matches!(recu.try_recv(), Ok(Err(_))));
            if reste || ancien.etat().fini() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        gardes = vivants.lock().await;
        en_memoire = oublier_les_finis(&mut gardes, &nouveau.conversation).or(en_memoire);
    }
    // Ici, d'où les tours vivants ne sont plus lâchés : la proposition refusée plus haut a pu faire partir une suite.
    if suite.is_none() {
        en_memoire = suite::ceder(&mut gardes, &nouveau.conversation).or(en_memoire);
    }
    let en_cours = gardes.iter().find(|vivant| vivant.conversation == nouveau.conversation);
    if let Some(en_cours) = en_cours {
        // Une réponse tourne : le message attend dans la boîte de la conversation (la régénération, elle, attend la
        // fin). Lancée par la boîte et devancée par un autre message : ses messages y retournent.
        // Régénérer attend la fin ; un sous-agent qui travaille encore ne se reprend pas.
        if boite.is_some() || nouveau.regenerer || famille.is_some() {
            return Err(Probleme::new(Code::BoucleTourEnCours));
        }
        // Un sous-agent qui a dit ses derniers mots ne lira plus rien.
        if en_cours.close.load(Ordering::SeqCst) {
            return Err(Probleme::new(Code::SousAgentFini));
        }
        let conversation = nouveau.conversation.clone();
        let depose = arrivees::a_deposer(&nouveau);
        let arrivee = services
            .base
            .faire(move |connexion| moodix_store::arrivees::deposer(connexion, &conversation, &depose))
            .await?;
        // Dans la boîte d'abord : sa création, que le tour peut laisser à la file, ne le fait plus attendre (`suivre`), ni ses
        // sous-agents.
        en_cours.message_depose.store(true, Ordering::SeqCst);
        sous_agents::laisser_en_fond(&services.fil, &gardes, &nouveau.conversation);
        return Ok(Commence::EnAttente(arrivee));
    }
    // La conversation d'un sous-agent qui a fini ne repart pas seule (son genre et ses outils sont ceux que la
    // conversation principale lui a donnés) : la principale peut le reprendre par `task_id`.
    if famille.is_none() && !nouveau.regenerer {
        let conversation = nouveau.conversation.clone();
        let parente = services
            .base
            .faire(move |connexion| moodix_store::sous_agents::parente(connexion, &conversation))
            .await?;
        if parente.is_some() {
            return Err(Probleme::new(Code::SousAgentFini));
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let conversation = nouveau.conversation.clone();
    let historique = nouveau.historique;
    let lue = match historique {
        true => repartir::lue(&services, &conversation, suite.is_none() && famille.is_none()).await?,
        false => None,
    };
    // Effacée pendant que la suite se préparait : elle ne revient pas.
    if suite.is_some() && historique && lue.is_none() {
        return Err(Probleme::new(Code::ConversationOuImageIntrouvable));
    }
    // Commencée par un avis : personne n'a de message à reprendre si elle s'arrête, et elle est à part dans le fil.
    let rappel = suite.is_none() && !nouveau.regenerer && nouveau.message["internal"] == true;
    let incomplete = lue.as_ref().is_some_and(|lue| lue["incomplete"] == true);
    let (mut messages, revision, consignes) = match &lue {
        Some(lue) => {
            if repartir::a_change(lue, nouveau.revision) {
                return Err(repartir::perimee(Code::BoucleConversationChangee));
            }
            let mut messages = repartir::messages_de(lue);
            // Son dernier message jamais parti attend dans la boîte de la page : c'est lui qui repart. Celui d'un
            // sous-agent n'attend nulle part ailleurs : il reste ; de même quand Moodix reprend seul, personne ne le renvoie.
            if famille.is_none()
                && !rappel
                && !nouveau.regenerer
                && incomplete
                && moodix_store::messages::attend_sa_reponse(&messages)
            {
                messages.pop();
            }
            (
                messages,
                lue.get("revision").and_then(Value::as_i64),
                lue.get("instructions").and_then(Value::as_str).map(str::to_string),
            )
        }
        None => {
            let messages = nouveau.messages.clone().or(en_memoire).filter(|_| !historique);
            (transcription::appels_fermes(&messages.unwrap_or_default()), None, None)
        }
    };
    let message = if nouveau.regenerer {
        let depart = repartir::couper(messages, incomplete, &nouveau.message)?;
        messages = depart.restent;
        depart.message
    } else {
        nouveau.message.clone()
    };
    let consignes = consignes.or_else(|| {
        // (Sans historique, seule la page les tient : elle les redonne à chaque message.)
        if messages.is_empty() || !historique {
            Some(
                nouveau
                    .consignes
                    .clone()
                    .unwrap_or_else(|| nouveau.consignes_globales.clone()),
            )
        } else {
            None
        }
    });
    // Les messages qui attendaient dans la boîte (écrits pendant la réponse d'avant) passent avant celui-ci.
    let boite = match boite {
        Some(boite) => boite,
        None if nouveau.regenerer => arrivees::DeLaBoite {
            avant: Vec::new(),
            ids: Vec::new(),
            suite: None,
        },
        None => {
            let conversation = conversation.clone();
            let avant = services
                .base
                .faire(move |connexion| moodix_store::arrivees::prendre(connexion, &conversation, usize::MAX))
                .await?;
            let ids: Vec<i64> = avant.iter().map(|a| a.id).collect();
            pris.clone_from(&ids);
            arrivees::DeLaBoite {
                avant: arrivees::messages_de(&avant),
                ids,
                suite: None,
            }
        }
    };
    crate::bilan::clore(&mut messages);
    let mut message = message;
    if rappel {
        message[moodix_store::suite::CHAMP] = json!(true);
    }
    messages.extend(boite.avant);
    messages.push(message);
    remettre_les_copies(&mut messages, &nouveau.copies);
    suite::poser_le_venu(&mut messages, suite.as_ref().and_then(|suite| suite.venu.as_ref()));
    let vu_depuis = if famille.is_none() && suite.is_none() {
        regard::depuis(&services.base, &conversation, nouveau.regenerer).await?
    } else {
        None
    };
    let essais = suite.as_ref().map_or(0, |suite| suite.essais);
    let donnees = Donnees {
        projet: nouveau.projet.clone(),
        demande: nouveau.demande.clone(),
        // Un sous-agent n'a jamais les outils de création : ceux de l'agent seuls.
        compteurs: Compteurs {
            creations: famille.is_none(),
            iterations: suite.as_ref().map_or(0, |suite| suite.iterations),
            ..Compteurs::default()
        },
        texte: String::new(),
        raisonnement: String::new(),
        note: String::new(),
        attente: None,
        fin: None,
        creation: None,
        plan: None,
        personnage: None,
        etapes: Vec::new(),
        bilan: None,
        bloc: None,
        taches: Vec::new(),
        vu_depuis,
        message_le: None,
        suite_due: None,
        cachee: suite.is_some(),
        suites: suite.map(|suite| suite.appels).unwrap_or_default(),
        rappel,
        fond: None,
    };
    let (envoi, reception) = mpsc::channel(1);
    let vivant = Arc::new(Vivant {
        id: id.clone(),
        conversation: conversation.clone(),
        annulation: Annulation::new(),
        reponses: envoi,
        etat: std::sync::Mutex::new((EtatTour::Recu, donnees)),
        close: AtomicBool::new(false),
        message_depose: AtomicBool::new(false),
        arret_demande: AtomicBool::new(false),
        famille: famille.clone(),
        etape: std::sync::Mutex::new(None),
        debut: Some(Instant::now()),
        vitesses: Arc::default(),
        appels: std::sync::Mutex::default(),
        gardee: std::sync::Mutex::default(),
    });
    let mut conduite = Conduite {
        services: services.clone(),
        vivant: vivant.clone(),
        reponses: reception,
        historique,
        projet: nouveau.projet,
        consignes,
        messages,
        revision,
        cree_le: moodix_store::instants::maintenant(),
        reflexion: None,
        carnet: Carnet::default(),
        vitesses: vivant.vitesses.clone(),
        avant_le_bloc: None,
        livres: rappel,
        appele: false,
        rendu: false,
        repris: false,
        silencieux: false,
        regard: None,
        trop_petit: None,
        revu: None,
        regardees: Vec::new(),
        apres_creation: false,
        part: None,
        confiable: None,
        agent: None,
        en_cours: None,
        deja: reprise::Deja::default(),
        // Le compte des réponses du message : celui de la conversation principale pour un sous-agent.
        reponses_du_tour: famille
            .as_ref()
            .map(|f| f.reponses.clone())
            .unwrap_or_else(|| Arc::new(reponses::Reponses::new(services.modeles.passages_max()))),
        suivi: suivis.lire(&conversation),
        suivis: suivis.clone(),
        nettoyes: (0, 0),
        sans_controle: false,
        force: false,
        allegee_pour_finir: false,
        manques: manque::Manques::default(),
        trop: 0,
        envoyes_depuis: None,
        compact_a_corriger: false,
        a_effacer: Vec::new(),
        famille,
        vivants: vivants.clone(),
    };
    // Le message et le tour écrits ensemble : le tour existe dès que le message est gardé.
    conduite.a_effacer = boite.ids;
    conduite.ecrire(EtatTour::Recu, None, true).await?;
    sous_agents::suivre(&gardes, &conversation, &conduite.messages);
    let repartie = nouveau.regenerer.then(|| a_garder(&conduite.messages));
    gardes.push(vivant.clone());
    drop(gardes);
    let relance = (services, vivants.clone(), suivis, conversation, vivant.clone());
    tokio::spawn(async move {
        let etat = conduite.conduire().await;
        let (services, vivants, suivis, conversation, vivant) = relance;
        arrivees::relancer(services, vivants, suivis, conversation, etat, vivant, essais).await;
    });
    Ok(Commence::Tour(vivant, repartie))
}

/// Les tours finis s'en vont. Rend les messages que celui de `conversation` tenait, l'historique éteint.
fn oublier_les_finis(vivants: &mut Vec<Arc<Vivant>>, conversation: &str) -> Option<Vec<Value>> {
    let gardee = vivants
        .iter()
        .find(|vivant| vivant.conversation == conversation && vivant.etat().fini())
        .and_then(|vivant| vivant.gardee());
    vivants.retain(|vivant| !vivant.etat().fini());
    gardee?.get("messages")?.as_array().cloned()
}

/// Les copies réduites données par la page, posées sur les images qui n'en ont pas.
fn remettre_les_copies(messages: &mut [Value], copies: &Map<String, Value>) {
    for message in messages {
        let Some(parties) = message.get_mut("content").and_then(Value::as_array_mut) else {
            continue;
        };
        for partie in parties {
            if partie.get("type").and_then(Value::as_str) != Some("image_url") || partie.get("image_url").is_some() {
                continue;
            }
            let copie = partie
                .get("file")
                .and_then(Value::as_str)
                .and_then(|fichier| copies.get(fichier))
                .cloned();
            if let (Some(copie), Some(objet)) = (copie, partie.as_object_mut()) {
                objet.insert("image_url".into(), json!({"url": copie}));
            }
        }
    }
}

/// Ce que la conversation garde (`archiveMessages` puis `withoutCopies`) : sans les images lues pour ce tour, chaque
/// appel suivi de son résultat, une image jointe par son seul fichier.
pub fn a_garder(messages: &[Value]) -> Vec<Value> {
    let gardes: Vec<Value> = messages
        .iter()
        .filter(|m| {
            m.get("resourceId").is_none() && m.get("outputId").is_none() && m.get(crate::agent::IMAGE_LUE).is_none()
        })
        .map(|m| {
            let copie = |partie: &Value| {
                partie.get("type").and_then(Value::as_str) == Some("image_url") && partie.get("file").is_none()
            };
            let interne = m.get("internal") == Some(&Value::Bool(true));
            match m.get("content").and_then(Value::as_array) {
                Some(parties) if interne && parties.iter().any(copie) => {
                    let mut nouveau = m.clone();
                    nouveau["content"] = Value::Array(parties.iter().filter(|p| !copie(p)).cloned().collect());
                    nouveau
                }
                _ => m.clone(),
            }
        })
        .collect();
    transcription::appels_fermes(&gardes)
        .into_iter()
        .map(|mut message| {
            if let Some(parties) = message.get_mut("content").and_then(Value::as_array_mut) {
                for partie in parties {
                    if partie.get("type").and_then(Value::as_str) == Some("image_url")
                        && let Some(fichier) = partie.get("file").cloned()
                        && let Some(objet) = partie.as_object()
                    {
                        let mut garde = Map::new();
                        garde.insert("type".into(), json!("image_url"));
                        garde.insert("file".into(), fichier);
                        garde.extend(moodix_store::messages::reference_d_image(objet));
                        *partie = Value::Object(garde);
                    }
                }
            }
            message
        })
        .collect()
}

/// Pendant qu'un passage répond : la ligne du tour réécrite toutes les deux secondes avec ce qui est reçu.
/// `assez` l'arrête ENTRE deux écritures, jamais pendant : coupée, une écriture déjà partie passait après celle de la
/// suite, et le tour fini redevenait « en cours » dans la base.
async fn garder_en_route(services: Arc<Services>, vivant: Arc<Vivant>, cree_le: String, assez: Annulation) {
    let mut deja = (0, 0);
    loop {
        tokio::select! {
            () = tokio::time::sleep(std::time::Duration::from_secs(2)) => {}
            () = assez.annulee() => return,
        }
        let (etat, donnees) = vivant
            .etat
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        let maintenant = (donnees.texte.len(), donnees.raisonnement.len());
        if maintenant == deja {
            continue;
        }
        deja = maintenant;
        let Ok(json) = serde_json::to_value(&donnees) else {
            continue;
        };
        let ligne = tours::Ligne {
            id: vivant.id.clone(),
            conversation: vivant.conversation.clone(),
            etat: etat.nom().into(),
            cree_le: cree_le.clone(),
            modifie_le: String::new(),
            en_cours: None,
            json,
        };
        if let Err(probleme) = services
            .base
            .faire(move |connexion| tours::ecrire(connexion, &ligne))
            .await
        {
            tracing::warn!("Réponse en cours non gardée : {probleme}");
        }
    }
}

/// Ce qu'un passage relaie : chaque morceau du modèle, sur le fil, pour les pages qui suivent ce tour.
struct RelaisDuFil {
    fil: Arc<Fil>,
    id: String,
    conversation: String,
    vivant: Arc<Vivant>,
    vitesses: Arc<std::sync::Mutex<Vitesses>>,
    reflexion: Option<Instant>,
    reflexion_finie: Option<f64>,
    /// L'appel d'outil que le modèle écrit.
    ecriture: appel_ecrit::Ecriture,
    /// Un passage retenu : ce qu'il pense quand même, et de quoi l'arrêter.
    retenue: Option<(muet::Retenue, Annulation)>,
    /// Un passage qui réfléchit : de quoi voir qu'il tourne en rond, et l'arrêter.
    en_rond: Option<(en_rond::EnRond, Annulation)>,
    /// De quoi voir que sa réponse n'est plus qu'un motif sans fin, et l'arrêter.
    sans_fin: (en_rond::EnRond, Annulation),
}

impl RelaisDuFil {
    fn a_deborde(&self) -> bool {
        self.retenue.as_ref().is_some_and(|(retenue, _)| retenue.a_deborde())
    }

    fn tourne_en_rond(&self) -> bool {
        self.en_rond.as_ref().is_some_and(|(en_rond, _)| en_rond.constate())
    }
}

impl Relais for RelaisDuFil {
    fn morceau(&mut self, valeur: &Value) {
        self.vitesses
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .lire(valeur, Instant::now());
        let delta = valeur.pointer("/choices/0/delta");
        let raison = delta
            .and_then(|d| d.get("reasoning_content"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let mots = delta
            .and_then(|d| d.get("content"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        if let Some((retenue, arret)) = &mut self.retenue
            && retenue.deborde(raison)
        {
            arret.annuler();
        }
        if !raison.is_empty() && self.reflexion.is_none() {
            self.reflexion = Some(Instant::now());
            self.vivant.etape_commence(Genre::Pense, "");
        }
        let rang = self.ecriture.rang();
        let ecrit = delta.and_then(|delta| self.ecriture.lire(delta));
        let finie = (!mots.is_empty() || ecrit.is_some()) && self.reflexion.is_some() && self.reflexion_finie.is_none();
        if let (true, Some(depuis)) = (finie, self.reflexion) {
            self.reflexion_finie = Some(depuis.elapsed().as_secs_f64());
        }
        {
            let mut etat = self
                .vivant
                .etat
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            etat.1.texte.push_str(mots);
            etat.1.raisonnement.push_str(raison);
            if let Some((en_rond, arret)) = &mut self.en_rond
                && !raison.is_empty()
                && en_rond.lire(&etat.1.raisonnement)
            {
                arret.annuler();
            }
            let (sans_fin, arret) = &mut self.sans_fin;
            if !mots.is_empty() && sans_fin.lire_la_reponse(&etat.1.texte) {
                arret.annuler();
            }
        }
        // Ses mots commencent, ou l'appel d'un outil : sa réflexion est une étape finie.
        if finie {
            self.vivant.etape_finie(None);
        }
        if let Some(ecrit) = &ecrit {
            self.vivant.etape_qui_s_ecrit(ecrit, rang == Some(ecrit.rang));
        }
        if self.vivant.cachee() {
            return;
        }
        crate::evenement::publier(
            &self.fil,
            &self.id,
            &self.conversation,
            &EvenementTour::Morceau {
                morceau: valeur.clone(),
            },
        );
        if ecrit.is_some() {
            let tour = self.vivant.vue();
            crate::evenement::publier(&self.fil, &self.id, &self.conversation, &EvenementTour::Etape { tour });
        }
    }
}

impl Conduite {
    fn publier(&self, evenement: EvenementTour) {
        if self.vivant.cachee() {
            return;
        }
        crate::evenement::publier(
            &self.services.fil,
            &self.vivant.id,
            &self.vivant.conversation,
            &evenement,
        );
    }

    /// La note dit que la réponse d'avant est redemandée.
    fn redemandee(&self) -> bool {
        let note = self.donnees().note;
        [notes::REFLEXION_TROP_LONGUE, notes::REFLEXION_EN_ROND].contains(&note.as_str())
            || note == moodix_core::textes::texte(Code::BoucleContextePlein, &[])
    }

    /// La réponse refaite sans réflexion, une fois par tour.
    fn redemander_sans_reflexion(&self, note: &str) {
        self.changer(|d| d.compteurs.redemande = true);
        self.redemander(note, true);
    }

    fn donnees(&self) -> Donnees {
        self.vivant.donnees()
    }

    fn changer(&self, changement: impl FnOnce(&mut Donnees)) {
        let mut etat = self
            .vivant
            .etat
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        changement(&mut etat.1);
    }

    /// Écrit le tour (son état, l'effet commencé) et, s'il le faut, la conversation : dans une transaction.
    async fn ecrire(&mut self, etat: EtatTour, en_cours: Option<&Effet>, conversation: bool) -> Result<(), Probleme> {
        let rapport = self.rapport_a_deposer(etat);
        let donnees = self.donnees();
        if conversation {
            // Les étapes finies depuis la dernière écriture rejoignent le message de Moodix, gardées avec lui.
            let debut = suite::debut(&self.messages);
            self.carnet.poser(&donnees.etapes, &mut self.messages[debut..]);
            // Le plan du tour aussi, sur son dernier message de Moodix.
            crate::taches::poser(&donnees.taches, &mut self.messages[debut..]);
        }
        let ligne = tours::Ligne {
            id: self.vivant.id.clone(),
            conversation: self.vivant.conversation.clone(),
            etat: etat.nom().into(),
            cree_le: self.cree_le.clone(),
            modifie_le: String::new(),
            en_cours: en_cours
                .map(serde_json::to_value)
                .transpose()
                .map_err(Probleme::interne)?,
            json: serde_json::to_value(&donnees).map_err(Probleme::interne)?,
        };
        let gardee = conversation.then(|| {
            let mut entree = Map::new();
            entree.insert("id".into(), json!(self.vivant.conversation));
            let messages = if donnees.cachee {
                suite::sans_la_note(&self.messages)
            } else {
                &self.messages
            };
            entree.insert("messages".into(), Value::Array(a_garder(messages)));
            // Comme la page : une réponse qui n'a pas fini (arrêtée, en échec) reste « incomplète », sauf le modèle
            // jamais venu et le message resté sans réponse ; reprise après un arrêt du serveur, elle n'attend plus rien.
            let pas_finie = match &donnees.fin {
                Some(fin) if etat.fini() && !self.repris => !fin.complet && !fin.modele_absent && !fin.sans_reponse,
                Some(_) | None => !etat.fini(),
            };
            // Finie sur un message livré, resté sans réponse : il reste là, la page ne l'a plus pour le renvoyer.
            let livre = etat.fini()
                && self.livres
                && self
                    .messages
                    .last()
                    .is_some_and(moodix_agent::valeur::ecrit_par_l_utilisateur);
            entree.insert("incomplete".into(), json!((pas_finie && !livre) || self.rendu));
            entree.insert("instructions".into(), json!(self.consignes.clone().unwrap_or_default()));
            entree.insert("projectId".into(), json!(self.projet));
            if let Some(revision) = self.revision {
                entree.insert("revision".into(), json!(revision));
            }
            entree
        });
        if let (false, Some(entree)) = (self.historique, &gardee) {
            self.vivant.garder_ceci(Value::Object(entree.clone()));
        }
        let a_ecrire = gardee.filter(|_| self.historique && !donnees.cachee);
        let dossier = self.services.historique_dossier.clone();
        // Les messages de la boîte que cette écriture met dans la conversation : ils partent de la boîte avec elle.
        let effaces = if conversation {
            self.a_effacer.clone()
        } else {
            Vec::new()
        };
        // La conversation d'un sous-agent dit sa parenté dès qu'elle est écrite : jamais montrée seule.
        let parente = self.famille.as_ref().map(|f| (f.parent.clone(), f.appel.clone()));
        let sous_agent = parente.is_some();
        // Aucun message ne l'a lancée : une suite ne fait jamais revenir une conversation effacée.
        let de_suite = !donnees.suites.is_empty();
        let ecrite = self
            .services
            .base
            .faire(move |connexion| {
                let transaction = connexion.transaction().sql()?;
                let resume = match a_ecrire {
                    Some(_) if de_suite && conversations::resume_de(&transaction, &ligne.conversation)?.is_none() => {
                        return Err(Probleme::new(Code::ConversationOuImageIntrouvable));
                    }
                    Some(mut entree) => {
                        let options = conversations::Options {
                            onglet: "serveur".into(),
                            exiger_projet: true,
                            ..conversations::Options::default()
                        };
                        match conversations::enregistrer_dans(&transaction, &dossier, &entree, &options) {
                            // Enregistrée ailleurs pendant le tour (un autre onglet) : le tour, qui la conduit, l'écrit
                            // quand même. Ce qu'il remplace reste dans les versions gardées si des messages en partent.
                            Err(probleme) if probleme.code == Code::ConversationPerimee => {
                                tracing::warn!("Conversation écrite ailleurs pendant un tour : le tour la récrit.");
                                entree.remove("revision");
                                Some(conversations::enregistrer_dans(
                                    &transaction,
                                    &dossier,
                                    &entree,
                                    &options,
                                )?)
                            }
                            ecrite => Some(ecrite?),
                        }
                    }
                    None => None,
                };
                if let (Some((parent, appel)), Some(_)) = (&parente, &resume) {
                    moodix_store::sous_agents::poser(&transaction, &ligne.conversation, parent, appel)?;
                }
                tours::ecrire(&transaction, &ligne)?;
                moodix_store::arrivees::effacer(&transaction, &effaces)?;
                if let Some(depot) = rapport {
                    let (la, agent) = (&depot.principale, &ligne.conversation);
                    moodix_store::arrivees::deposer_un_rapport(
                        &transaction,
                        la,
                        agent,
                        &depot.rapport,
                        depot.rappelle,
                    )?;
                }
                transaction.commit().sql()?;
                Ok(resume)
            })
            .await;
        // L'état ne se dit qu'une fois écrit : « fini » annoncé avant, le message suivant repartait d'une conversation
        // sans la dernière réponse. Un tour qui finit finit quand même si la base refuse.
        if ecrite.is_ok() || etat.fini() {
            self.vivant
                .etat
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .0 = etat;
        }
        let ecrite = ecrite?;
        if conversation {
            self.a_effacer.clear();
        }
        if let Some(resume) = &ecrite {
            self.revision = resume.get("revision").and_then(Value::as_i64);
        }
        if let Some(resume) = ecrite.as_ref().filter(|_| !sous_agent) {
            self.services.fil.publier(
                GenreEvenement::Conversation,
                json!({
                    "id": self.vivant.conversation,
                    "revision": self.revision,
                    "title": resume.get("title"),
                    "echec": resume.get("echec"),
                }),
            );
        }
        self.publier(EvenementTour::Etat {
            etat,
            tour: self.vivant.vue_de(etat, &donnees),
        });
        Ok(())
    }

    /// Le tour entier ; ce qui ne s'est pas fait est dit sur le fil.
    /// Conduit le tour jusqu'à sa fin ; l'état où il finit.
    async fn conduire(mut self) -> EtatTour {
        let fin = self.boucle().await;
        let (etat, fin) = self.fin_de(fin);
        self.finir(etat, fin).await;
        etat
    }

    /// L'état où un tour finit, et ce qui s'en dit.
    fn fin_de(&self, fin: Result<(), Arret>) -> (EtatTour, Fin) {
        match fin {
            Ok(()) => (
                EtatTour::Fini,
                Fin {
                    complet: true,
                    ..Fin::default()
                },
            ),
            Err(Arret::Arrete) => (EtatTour::Interrompu, Fin::default()),
            Err(Arret::Probleme {
                probleme,
                modele_absent,
            }) => {
                let trop_petit = self.trop_petit.filter(|_| probleme.code == Code::CompactionImpossible);
                let fin = Fin {
                    modele_absent,
                    contexte: trop_petit.and_then(|(contexte, _)| contexte),
                    maximum: trop_petit.and_then(|(_, maximum)| maximum),
                    ..Fin::ratee(&probleme)
                };
                (EtatTour::Echec, fin)
            }
        }
    }

    /// La fin d'un tour (`finally` de sendMessage) : ce qui a été reçu est gardé, sinon le message revient à la page.
    async fn finir(&mut self, etat: EtatTour, mut fin: Fin) {
        self.ranger_les_dossiers();
        fin.arrete = etat == EtatTour::Interrompu && self.vivant.arret_demande.load(Ordering::SeqCst);
        if self.vivant.cachee() {
            return self.finir_cachee(etat, &fin).await;
        }
        // L'étape en cours quand le tour s'arrête (une attente, une lecture) finit avec lui, et le dit.
        if etat == EtatTour::Interrompu {
            self.vivant.etape_issue(Issue::Arrete, None);
        } else if etat == EtatTour::Echec {
            self.vivant.etape_issue(Issue::Echec, None);
        }
        self.vivant.etape_finie(None);
        // Arrêtée pendant les mots de Moodix au-dessus d'une carte : la carte n'est jamais venue.
        self.plan_jamais_montre();
        let donnees = self.donnees();
        let a_appele = self.appele;
        let rien = fin.complet && donnees.texte.is_empty() && donnees.raisonnement.is_empty() && !a_appele;
        if !donnees.texte.is_empty() || !donnees.raisonnement.is_empty() || rien {
            let mut message = Map::new();
            message.insert("role".into(), json!("assistant"));
            message.insert("content".into(), json!(donnees.texte));
            if !donnees.raisonnement.is_empty() {
                message.insert("reasoning_content".into(), json!(donnees.raisonnement));
                if let Some(secondes) = self.reflexion {
                    message.insert("reasoning_seconds".into(), json!(secondes));
                }
            }
            self.messages.push(Value::Object(message));
        } else if !a_appele && etat == EtatTour::Interrompu && !self.livres {
            // Arrêté avant le premier mot : le message revient dans la boîte de la page, et reste gardé comme le dernier,
            // pas parti.
            fin.rendu = true;
            self.rendu = true;
        } else if !a_appele && etat == EtatTour::Echec {
            fin.sans_reponse = true;
        }
        // Le bilan du tour : ce qu'il a duré, les vitesses du modèle ; dit à la page, gardé avec son dernier message. Coupé
        // en blocs, ce message garde celui du sien.
        let (lus, ecrits) = self
            .vitesses
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .moyennes();
        let bilan = crate::bilan::du_tour(self.vivant.debut.map(|debut| debut.elapsed()), &donnees.etapes)
            .avec_vitesses(lus, ecrits);
        let bloc = self.avant_le_bloc.map(|_| self.bilan_du_bloc(bilan.ms));
        let debut = suite::debut(&self.messages);
        crate::bilan::poser(bloc.as_ref().unwrap_or(&bilan), &mut self.messages[debut..]);
        self.changer(|donnees| {
            donnees.fin = Some(fin.clone());
            donnees.attente = None;
            donnees.bilan = (!bilan.vide()).then(|| bilan.json());
            donnees.bloc = bloc.filter(|bloc| !bloc.vide()).map(|bloc| bloc.json());
        });
        if let Err(probleme) = self.ecrire(etat, None, true).await {
            tracing::warn!("Tour {} non écrit à sa fin : {probleme}", self.vivant.id);
            self.finir_sans_la_conversation(probleme).await;
        }
    }

    /// La conversation n'a pas pu être écrite à la fin du tour : il finit quand même, en échec, sa raison dite. Sa
    /// ligne est écrite seule ; si même elle ne l'est pas, la page apprend la fin par le fil.
    async fn finir_sans_la_conversation(&mut self, probleme: Probleme) {
        let fin = Fin::ratee(&probleme);
        self.changer(|donnees| donnees.fin = Some(fin));
        // Les messages de la boîte que la conversation n'a pas pu garder y retournent.
        arrivees::remettre(&self.services, std::mem::take(&mut self.a_effacer)).await;
        if let Err(probleme) = self.ecrire(EtatTour::Echec, None, false).await {
            tracing::warn!("Tour {} non écrit à sa fin : {probleme}", self.vivant.id);
            let donnees = self.donnees();
            self.publier(EvenementTour::Etat {
                etat: EtatTour::Echec,
                tour: self.vivant.vue_de(EtatTour::Echec, &donnees),
            });
        }
    }

    /// Sa place pour demander quelque chose au modèle. Un sous-agent passe après ce que l'utilisateur attend, que la réponse
    /// qui l'a lancé dure encore ou non ; chacun retrouve la case où sa conversation est déjà lue.
    fn demande_de_place(&self) -> moodix_core::file::Demande {
        let lieux = self.services.modeles.lieux_d_une_reponse();
        let rang = match self.vivant.parent() {
            Some(_) => Rang::Agent,
            None => Rang::Utilisateur,
        };
        moodix_core::file::Demande::new(moodix_core::file::Genre::ReponseChat, &lieux, true)
            .de_rang(rang)
            .de(&self.vivant.conversation)
    }

    /// La boucle de `sendMessage`, un passage au modèle à la fois.
    async fn boucle(&mut self) -> Result<(), Arret> {
        let annulation = self.vivant.annulation.clone();
        self.ecrire(EtatTour::Contexte, None, false).await?;
        // Une création tient la carte du modèle : la réponse attend sa fin avant de le faire revenir.
        self.attendre_la_creation().await?;
        self.attendre_le_modele().await?;
        self.lire_l_agent().await;
        if let Some(depuis) = self.donnees().vu_depuis {
            let jusqu_a = self.donnees().message_le.unwrap_or_else(|| self.cree_le.clone());
            self.regard = self.regarder(&depuis, &jusqu_a).await;
        }
        loop {
            if annulation.est_annulee() {
                return Err(Arret::Arrete);
            }
            // Ce que l'utilisateur a écrit pendant la réponse part avant la prochaine réponse du modèle.
            self.livrer().await?;
            if self.suite_a_taire() {
                self.silencieux = true;
            }
            // Le garde-fou d'un message qui ne finirait pas : passé chaque bloc de réponses, l'utilisateur dit s'il
            // faut continuer.
            if self.reponses_du_tour.compter() {
                self.continuer_ou_arreter().await?;
            }
            // Après une création, le modèle de chat revient de la carte (5 minutes au plus) ; pas revenu, le tour
            // finit là sans un mot, ses prises gardées.
            if self.apres_creation && !self.modele_revenu().await? {
                self.fin_discrete(false);
                return Ok(());
            }
            let compteurs = self.donnees().compteurs;
            let (fournisseur, vue) = self.services.modeles.actuel().await?;
            // Ce que l'allègement sait de cette conversation vaut pour ce modèle. Le moteur relit tout de toute façon
            // (rythme continu) : ce qui ne fait rien perdre est retiré avant chaque passage.
            self.suivi.pour(&vue.nom);
            if self.suivi.continu() {
                self.nettoyer();
            }
            let distant = self.services.modeles.distant();
            let sans_reflexion = compteurs.sans_reflexion;
            let briefing = self.donnees().plan.is_some();
            let muet = self.silencieux || briefing || sans_reflexion;
            let reflechit = !muet && !distant && self.donnees().demande.thinking.reflechit();
            self.changer(|d| {
                d.compteurs.sans_reflexion = false;
                d.texte.clear();
                d.raisonnement.clear();
            });
            // L'annonce d'une vidéo n'appelle rien : à un modèle local, ses outils restent écrits, sans qu'il puisse les
            // appeler. Retirés, la demande commence autrement : le moteur oublie la conversation, puis la relit en entier.
            let mut compteurs = compteurs;
            let annonce = self.donnees().plan.filter(|_| !distant);
            if let Some(plan) = &annonce {
                compteurs.outils = plan.outils;
                compteurs.lectures_coupees = plan.lectures_coupees;
            }
            // Une réflexion trop longue, redemandée : coupée pour de bon.
            let coupee = muet.then(|| {
                if sans_reflexion {
                    Reflexion::Aucune
                } else {
                    self.reflexion_muette(distant)
                }
            });
            let retenue = coupee == Some(Reflexion::Retenue);
            let mut demande = self.demande_au_modele(&compteurs, coupee, distant);
            if let Some(regard) = &self.regard {
                regard.poser(&mut demande, vue.vision && vue.copies);
            }
            // Les images que le modèle peut encore aller chercher dans ce message : autant que la place sous le seuil
            // de l'allègement en laisse.
            if let Some(objet) = demande.as_object_mut() {
                let plafond = self.plafond_des_lectures(&compteurs, self.budget(&vue));
                objet.insert(PLAFOND_DES_LECTURES.into(), json!(plafond));
            }
            if annonce.is_some() {
                demande[crate::passage::SANS_APPEL] = json!(true);
            }
            let catalogue = self.services.modeles.catalogue().await?;
            // Une création a pris la carte du modèle depuis le passage d'avant : la réponse attend qu'elle la rende.
            self.attendre_la_creation().await?;
            self.ecrire(EtatTour::Modele, None, false).await?;
            // Sa place attendue derrière la réponse d'une autre conversation : « Arrêter » la quitte aussitôt. Pas libre
            // tout de suite, l'étape le dit (« Attend · son tour ») : la page le montre sur le bloc d'un sous-agent.
            let demande_de_place = self.demande_de_place();
            let place = match self
                .services
                .file
                .prendre(demande_de_place.clone(), Politique::SiLibre)
                .await
            {
                Ok(place) => place,
                Err(_) => {
                    self.vivant.etape_commence(
                        Genre::Attend,
                        &moodix_core::textes::texte(Code::BoucleAttendSonTour, &[]),
                    );
                    self.ecrire(EtatTour::Modele, None, false).await?;
                    let file = self.services.file.clone();
                    let prise = tokio::select! {
                        prise = file.prendre(demande_de_place, Politique::Attendre) => {
                            prise.map_err(|_| Arret::Arrete)
                        }
                        () = annulation.annulee() => Err(Arret::Arrete),
                    };
                    self.vivant.etape_finie(None);
                    let prise = prise?;
                    // La page garde ce qu'on lui a dit en dernier : elle apprend que l'attente est finie dès que la place
                    // est prise, sans attendre les premiers mots du modèle.
                    self.ecrire(EtatTour::Modele, None, false).await?;
                    prise
                }
            };
            // Sa place venue juste après une création qui a pris la carte : le modèle revient d'abord.
            self.modele_rendu().await?;
            // Ce qui est arrivé pendant ces attentes se lit aussi.
            self.dire_les_resultats(&mut demande);
            let mut lectures = compteurs.lectures_comptees;
            let mut repete = compteurs.repete.clone();
            let passage_seul = muet::ArretDuPassage::du_tour(&annulation);
            let mut relais = RelaisDuFil {
                fil: self.services.fil.clone(),
                id: self.vivant.id.clone(),
                conversation: self.vivant.conversation.clone(),
                vivant: self.vivant.clone(),
                vitesses: self.vitesses.clone(),
                reflexion: None,
                reflexion_finie: None,
                ecriture: appel_ecrit::Ecriture::new(self.agent.clone()),
                retenue: retenue.then(|| (muet::Retenue::default(), passage_seul.arret.clone())),
                en_rond: reflechit.then(|| (en_rond::EnRond::default(), passage_seul.arret.clone())),
                sans_fin: (en_rond::EnRond::default(), passage_seul.arret.clone()),
            };
            self.vitesses
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .nouveau_passage();
            let arret = annulation.clone();
            let place_arret = place.annulation().clone();
            let suivi = tokio::spawn(async move {
                place_arret.annulee().await;
                arret.annuler();
            });
            // Ce que le modèle a écrit jusque-là est gardé toutes les deux secondes (la page le gardait ainsi) : le
            // serveur coupé net, la reprise le retrouve dans la ligne du tour.
            let assez = Annulation::new();
            let garde = tokio::spawn(garder_en_route(
                self.services.clone(),
                self.vivant.clone(),
                self.cree_le.clone(),
                assez.clone(),
            ));
            // La taille de la demande est contrôlée avant qu'elle parte, quand la fenêtre du modèle est connue.
            let budget = self.budget(&vue);
            let controle = budget.filter(|_| !self.sans_controle).map(|budget| passage::Controle {
                suivi: &self.suivi,
                seuil: budget.seuil,
            });
            self.sans_controle = false;
            let resultat = passage::passer(
                passage::Entree {
                    base: &self.services.base,
                    donnees: &self.services.donnees,
                    session: &self.services.session,
                    historique: self.historique,
                    demande,
                    vue: &vue,
                    catalogue: &catalogue,
                    fournisseur: fournisseur.as_ref(),
                    creations: self.services.creations.as_ref(),
                    tours: self.services.creations.tours(&self.vivant.id),
                    lectures: &mut lectures,
                    case: place.case(),
                    annulation: passage_seul.arret.clone(),
                    agent: self.agent.as_deref(),
                    repete: &mut repete,
                    controle,
                },
                &mut relais,
            )
            .await;
            suivi.abort();
            assez.annuler();
            let _ = garde.await;
            drop(place);
            // Une réflexion que ses mots n'ont pas finie (un appel aussitôt, la fin) finit avec le passage. Elle reste
            // une étape quoi que devienne ce passage : gardé, redemandé ou sans un mot, il a pris ce temps.
            self.vivant.etape_finie(None);
            self.reflexion = relais.reflexion.map(|depuis| {
                let secondes = relais.reflexion_finie.unwrap_or_else(|| depuis.elapsed().as_secs_f64());
                // Comme la page la comptait (reflection.mjs) : en secondes entières, une au moins.
                secondes.round().max(1.0)
            });
            // La cadence du modèle distant : une case de moins à chaque refus pour trop de demandes, une de plus après
            // assez de réponses (moodix_distants::cadence).
            match &resultat {
                Ok(_) => {
                    self.trop = 0;
                    self.services.modeles.reponse_reussie();
                }
                Err(probleme) if trop_de_demandes(probleme) => self.services.modeles.trop_de_demandes(),
                Err(_) => {}
            }
            if relais.a_deborde() && !annulation.est_annulee() {
                self.ne_plus_retenir();
                continue;
            }
            // Finie d'elle-même au même instant, sa réponse vaut.
            if relais.tourne_en_rond() && resultat.is_err() && !annulation.est_annulee() {
                tracing::warn!(
                    "Réflexion qui tourne en rond dans la conversation {} : la réponse est redemandée sans réflexion.",
                    self.vivant.conversation
                );
                self.redemander_sans_reflexion(notes::REFLEXION_EN_ROND);
                continue;
            }
            if relais.sans_fin.0.constate() && resultat.is_err() && !annulation.est_annulee() {
                tracing::warn!(
                    "Réponse arrêtée dans la conversation {} : le modèle n'écrivait plus qu'un même motif, sans fin.",
                    self.vivant.conversation
                );
                if self.silencieux {
                    self.se_taire();
                    return Ok(());
                }
                return Err(Probleme::new(Code::BoucleErreurInattendue).into());
            }
            let coupee_en_route = resultat.as_ref().is_err_and(|probleme| {
                matches!(
                    probleme.code,
                    Code::BoucleConnexionCoupee | Code::BoucleConnexionInterrompue
                )
            });
            if coupee_en_route
                && !distant
                && !annulation.est_annulee()
                && self.services.modeles.tombe_en_devinant().await
            {
                self.refaire_sans_deviner(sans_reflexion).await?;
                continue;
            }
            let mut sortie = match resultat {
                Ok(sortie) => sortie,
                Err(_) if annulation.est_annulee() => return Err(Arret::Arrete),
                // Trop de demandes à la fois pour le service : la même réponse est redemandée un peu plus tard, avec
                // une case de moins ; refusée encore après trois essais, le tour s'arrête et le dit.
                Err(probleme) if trop_de_demandes(&probleme) && self.trop < TROP_MAX => {
                    tracing::warn!("Trop de demandes au modèle : {}", probleme.texte());
                    self.trop += 1;
                    self.reponses_du_tour.rendre();
                    // Refusée après ses premiers mots (ChatGPT le dit dans son flux) : ils ne se répètent pas.
                    let donnees = self.donnees();
                    if !(donnees.texte.is_empty() && donnees.raisonnement.is_empty()) {
                        self.changer(|d| {
                            d.texte.clear();
                            d.raisonnement.clear();
                        });
                        self.publier(EvenementTour::Redemande { note: String::new() });
                    }
                    tokio::select! {
                        () = tokio::time::sleep(self.services.modeles.attente_apres_trop() * self.trop) => {}
                        () = annulation.annulee() => return Err(Arret::Arrete),
                    }
                    continue;
                }
                // Le modèle dit que la demande ne tient pas dans sa fenêtre : un allègement forcé, une fois, puis
                // un nouvel essai ; refusée de nouveau, ou rien à alléger, le tour s'arrête et le dit.
                Err(probleme) if crate::compaction::depassement::depasse(&probleme) => {
                    tracing::warn!("Contexte dépassé : {}", probleme.texte());
                    self.reponses_du_tour.rendre();
                    // La même demande repart : sans réflexion si elle lui avait été retirée.
                    self.changer(|d| d.compteurs.sans_reflexion = sans_reflexion);
                    // Les copies jointes d'office partent les premières : la conversation n'y perd rien.
                    if self.regard.take().is_some() {
                        continue;
                    }
                    if self.force
                        || !self
                            .alleger_de_force(
                                budget,
                                &compaction::Modele {
                                    fournisseur: fournisseur.as_ref(),
                                    vue: &vue,
                                    catalogue: &catalogue,
                                    resumer: false,
                                },
                            )
                            .await?
                    {
                        self.trop_petit = Some((vue.fenetre, self.services.modeles.contexte_max().await));
                        return Err(Probleme::new(Code::CompactionImpossible).into());
                    }
                    self.force = true;
                    continue;
                }
                Err(probleme) => {
                    // Le texte reçu jusque-là reste (la page le gardait), la ligne dit l'erreur.
                    return Err(Arret::Probleme {
                        probleme,
                        modele_absent: false,
                    });
                }
            };
            // La demande dépassait le seuil, elle n'est pas partie : la conversation est allégée, puis le passage
            // recommence (il ne compte pas dans la limite des réponses).
            if let Some(taille) = sortie.trop_plein {
                self.reponses_du_tour.rendre();
                self.changer(|d| d.compteurs.sans_reflexion = sans_reflexion);
                if let Some(budget) = budget {
                    self.alleger(
                        taille,
                        budget,
                        &compaction::Modele {
                            fournisseur: fournisseur.as_ref(),
                            vue: &vue,
                            catalogue: &catalogue,
                            resumer: true,
                        },
                    )
                    .await?;
                }
                continue;
            }
            self.force = false;
            self.manques.repondu();
            self.envoyes_depuis = self.envoyes_depuis.map(|n| n + 1);
            self.suivi
                .passage(sortie.estime, sortie.fixe_estime, sortie.mesure.entree);
            self.corriger_le_compact(sortie.mesure.entree);
            self.suivi.cache(
                std::mem::take(&mut sortie.empreintes),
                sortie.mesure.entree,
                sortie.mesure.repris,
            );
            self.garder_le_suivi();
            tracing::info!(
                "Contexte, passage {} de la conversation {} : {}",
                self.reponses_du_tour.faites(),
                self.vivant.conversation,
                sortie.mesure.ligne()
            );
            self.changer(|d| {
                d.compteurs.lectures_comptees = lectures;
                d.compteurs.repete = repete;
                d.texte = sortie.texte.clone();
                d.raisonnement = sortie.raisonnement.clone();
            });
            if !sortie.retirees.is_empty() {
                self.publier(EvenementTour::ReferencesRetirees {
                    references: sortie.retirees.clone(),
                });
            }
            // Un appel manqué se redemande au modèle de cet ordinateur : une réponse d'un service en ligne se paie, et son
            // erreur se dit tout de suite.
            let reprend = !distant && !self.silencieux && !briefing;
            // Un appel coupé par la longueur maximale : rien n'en est lancé ni gardé.
            if let Some(Manque {
                outil,
                raison: Raison::Coupe,
            }) = &sortie.manque
            {
                let explique = reprend
                    && self
                        .manques
                        .coupure(&Coupure::Appel(outil.as_deref()), sortie.mesure.sortie);
                if reflechit && !compteurs.redemande {
                    self.redemander_sans_reflexion(notes::REFLEXION_TROP_LONGUE);
                    continue;
                }
                // Le contexte était plein : une fois, la conversation est allégée, et la même réponse redemandée avec la place
                // rendue.
                if coupee::contexte_plein(&vue, sortie.mesure.sortie)
                    && !std::mem::replace(&mut self.allegee_pour_finir, true)
                    && self
                        .alleger_de_force(
                            budget,
                            &compaction::Modele {
                                fournisseur: fournisseur.as_ref(),
                                vue: &vue,
                                catalogue: &catalogue,
                                resumer: false,
                            },
                        )
                        .await?
                {
                    self.reponses_du_tour.rendre();
                    let note = moodix_core::textes::texte(Code::BoucleContextePlein, &[]);
                    self.redemander(&note, self.donnees().compteurs.redemande);
                    continue;
                }
                if explique {
                    self.redemander("", self.donnees().compteurs.redemande);
                    continue;
                }
                return Err(coupee::appel(&vue, sortie.mesure.sortie).into());
            }
            // Un appel que rien n'a pu lire : le modèle apprend pourquoi et recommence.
            let mut perdu = false;
            if let Some(manque) = sortie.manque.take() {
                if reprend && self.manques.illisible(manque.outil.as_deref()) {
                    self.redemander("", sans_reflexion);
                    continue;
                }
                if let Raison::Illisible(code) = manque.raison {
                    return Err(Probleme::new(code).into());
                }
                perdu = true;
            } else {
                self.manques.lisible();
            }
            if sortie.coupe && !briefing {
                if sortie.demande.is_none() && (perdu || sortie.texte.is_empty()) {
                    let dit = if compteurs.outils && compteurs.creations {
                        notes::OUTIL_PAS_LANCE
                    } else {
                        notes::PLUS_DE_GENERATION
                    };
                    sortie.texte = format!("{}\n\n{dit}", sortie.texte).trim_start().into();
                }
                self.changer(|d| d.texte = sortie.texte.clone());
                self.publier(EvenementTour::Texte {
                    texte: sortie.texte.clone(),
                });
            }
            if self.silencieux && sortie.demande.is_none() {
                self.se_taire();
                return Ok(());
            }
            // Une annonce vide sous un budget nul : ce modèle s'arrête là au lieu de répondre.
            if retenue && !self.silencieux && sortie.demande.is_none() && sortie.texte.trim().is_empty() {
                self.ne_plus_retenir();
                continue;
            }
            self.silencieux = false;
            self.garder_les_analyses(&sortie).await;
            // Moodix vient de dire ce que sera la vidéo qu'il propose : ses mots rejoignent l'appel, la carte vient.
            if sortie.demande.is_none()
                && let Some(plan) = self.donnees().plan
            {
                self.changer(|d| d.plan = None);
                let demande = self.apres_le_plan(plan, &sortie.texte).await?;
                match self.creer(demande).await? {
                    creation::Apres::Suite => continue,
                    creation::Apres::Fin => return Ok(()),
                }
            }
            let seulement_reflechi =
                sortie.fin == "length" && sortie.texte.trim().is_empty() && !sortie.raisonnement.trim().is_empty();
            if sortie.demande.is_none() && reflechit && !compteurs.redemande && !sortie.coupe && seulement_reflechi {
                self.manques.coupure(&Coupure::Reflexion, sortie.mesure.sortie);
                self.redemander_sans_reflexion(notes::REFLEXION_TROP_LONGUE);
                continue;
            }
            let Some(demande) = sortie.demande.take() else {
                let redemande = self.donnees().compteurs.redemande;
                let note = if sortie.fin == "length" {
                    coupee::reponse(&vue, sortie.mesure.sortie).texte()
                } else if redemande {
                    notes::SANS_REFLEXION.to_string()
                } else {
                    String::new()
                };
                self.changer(|d| d.note = note.clone());
                // Un message écrit à un sous-agent pendant ses derniers mots : son rapport est gardé, et il répond
                // encore.
                if let Some(famille) = self.famille.clone()
                    && !self.clore().await
                {
                    famille
                        .rapports
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .push(sortie.texte.trim().to_string());
                    self.garder_la_reponse(&sortie, Vec::new());
                    self.vue_suivante(EtatTour::Contexte).await?;
                    continue;
                }
                self.publier(EvenementTour::FinDeReponse {
                    note,
                    fin: sortie.fin.clone(),
                });
                return Ok(());
            };
            self.allegee_pour_finir = false;
            if self.redemandee() {
                self.changer(|d| d.note.clear());
            }
            // L'appel écrit dans la conversation, avant tout effet ; la réflexion est finie.
            // Un outil non offert n'est pas gardé comme un appel : sa réponse reste, sans appel.
            self.montrer_la_suite().await?;
            self.garder_la_reponse(&sortie, demande.appels());
            self.ecrire(EtatTour::Outil, None, true).await?;
            self.publier(EvenementTour::Appel {
                demande: demande.json(),
            });
            let id = demande.id();
            match demande {
                Demande::Invalide { message, .. } => {
                    // Refusé : le modèle lit l'erreur exacte et garde ses outils pour corriger son appel.
                    self.changer(|d| d.note = notes::ligne_de_refus(&message));
                    self.resultat(
                        &id,
                        json!({"status": "error", "message": message, "note": notes::NOTE_REFUS}),
                    );
                    self.vue_suivante(EtatTour::Outil).await?;
                }
                Demande::Inconnu { message, .. } => {
                    // Un outil non offert : pas fait ; le modèle lit l'erreur exacte dans une note interne, avec
                    // ses outils, et peut se corriger.
                    self.changer(|d| d.note = notes::ligne_de_refus(&message));
                    self.messages
                        .push(json!({"role": "user", "internal": true, "content": message}));
                    self.vue_suivante(EtatTour::Outil).await?;
                }
                Demande::Repete { message, .. } => {
                    // Le même appel une troisième fois de suite, pas fait : le modèle lit pourquoi, mot pour mot.
                    self.changer(|d| d.note = notes::ligne_de_refus(&message));
                    self.resultat_texte(&id, message);
                    self.vue_suivante(EtatTour::Outil).await?;
                }
                Demande::SurPrises { json, .. } => {
                    self.changer(|d| {
                        d.compteurs.iterations += 1;
                        d.attente = Some(Attente::SurPrises {
                            appel: id.clone(),
                            demande: json.clone(),
                        });
                    });
                    self.vivant.etape_de_l_appel(Genre::Attend, question_de(&json), &id);
                    self.ecrire(EtatTour::Attente, None, false).await?;
                    let dit = self.reponse_sur_prises().await?;
                    self.changer(|d| d.attente = None);
                    self.resultat_texte(&id, moodix_core::json::ecrire(&dit));
                    self.vue_suivante(EtatTour::Outil).await?;
                }
                Demande::Avis { json, .. } => {
                    self.changer(|d| d.compteurs.iterations += 1);
                    let resultat = self.poser_l_avis(&id, &json).await?;
                    let note = notes::ligne_d_avis(&resultat);
                    self.changer(|d| d.note = note);
                    self.resultat(&id, resultat);
                    self.vue_suivante(EtatTour::Outil).await?;
                }
                Demande::Film { json, .. } => {
                    self.changer(|d| d.compteurs.iterations += 1);
                    let propre = json.get("own") == Some(&Value::Bool(true));
                    let demande_du_film = json
                        .get("request")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    let rang = self.messages.len() - 1;
                    let dit = self.messages[rang]["content"].as_str().unwrap_or_default().to_string();
                    // Pour la bobine ouverte : la page y pose ses plans, rien de neuf n'est écrit.
                    let ici = self.donnees().demande.film && json.get("here") != Some(&Value::Bool(true));
                    if ici {
                        // Il se fait sous les yeux de l'utilisateur : rien ne l'envoie dans la Bobine.
                        if propre {
                            self.messages[rang]["content"] = json!("");
                        }
                        return self.ecrire_le_film(&id, &demande_du_film).await;
                    }
                    if propre || texte_dit(&dit).is_empty() {
                        self.messages[rang]["content"] =
                            json!(if propre { notes::FILM_DIT } else { notes::BOBINE_DIT });
                    }
                    let garde = notes::film_propose(&demande_du_film);
                    self.resultat(&id, garde.clone());
                    self.ecrire(EtatTour::Outil, None, true).await?;
                    self.publier(EvenementTour::Film {
                        demande: json,
                        garde: self.messages.last().cloned().unwrap_or(Value::Null),
                        mots: self.messages[rang]["content"].clone(),
                    });
                    return Ok(());
                }
                Demande::Sortie(prise) => {
                    let crate::passage::PriseDemandee {
                        run_id,
                        index,
                        conversation,
                        ..
                    } = *prise;
                    self.lire_une_prise(&id, run_id, index, conversation).await?;
                    self.vue_suivante(EtatTour::Outil).await?;
                }
                Demande::Sorties { prises, .. } => {
                    self.lire_des_prises(&id, &prises).await?;
                    self.vue_suivante(EtatTour::Outil).await?;
                }
                Demande::Ressources { ids, note, .. } => {
                    self.lire_des_references(&id, &ids, note.as_deref()).await?;
                    self.vue_suivante(EtatTour::Outil).await?;
                }
                Demande::Relance { message, .. } => {
                    // Renvoyée avant toute création avec ce qu'il faut améliorer : le modèle refait son appel.
                    self.resultat_texte(&id, moodix_agent::creation::rien_de_cree(&message));
                    self.ecrire(EtatTour::Outil, None, true).await?;
                }
                Demande::Creation { json, .. } => {
                    if json.get("missing").is_some_and(|m| !m.is_null()) {
                        // Il manque un fichier : la carte propose de le télécharger, puis la demande repart.
                        let workflow = json.get("workflowName").cloned().unwrap_or(Value::Null);
                        self.resultat_texte(&id, moodix_agent::creation::fichier_manquant(&workflow));
                        self.ecrire(EtatTour::Outil, None, true).await?;
                        return Ok(());
                    }
                    if self.annoncer(json.clone()).await? {
                        continue;
                    }
                    match self.creer(json).await? {
                        creation::Apres::Suite => {}
                        creation::Apres::Fin => return Ok(()),
                    }
                }
                Demande::Personnage { json, .. } => {
                    // Son image faite, vérifiée, puis le remplacement : le tour finit là, sans un mot de plus.
                    return self.mettre_le_personnage(id, json).await;
                }
                Demande::Agent {
                    appels,
                    ecrits,
                    laisses,
                } => {
                    self.appels_d_agent(&appels, &ecrits, &laisses).await?;
                    self.vue_suivante(EtatTour::Outil).await?;
                }
            }
        }
    }

    /// Un passage qui ne pouvait qu'enchaîner un outil n'en a appelé aucun : rien de ce qu'il a écrit ne reste.
    fn se_taire(&self) {
        self.changer(|d| {
            d.texte.clear();
            d.raisonnement.clear();
        });
        self.publier(EvenementTour::Silence {});
    }

    /// Une réponse du modèle que d'autres suivront dans ce tour, et ses appels, ajoutés à la conversation.
    fn garder_la_reponse(&mut self, sortie: &passage::Sortie, appels: Vec<Value>) {
        let mut message = Map::new();
        message.insert("role".into(), json!("assistant"));
        message.insert("content".into(), json!(sortie.texte));
        if !sortie.raisonnement.is_empty() {
            message.insert("reasoning_content".into(), json!(sortie.raisonnement));
            if let Some(secondes) = self.reflexion {
                message.insert("reasoning_seconds".into(), json!(secondes));
            }
        }
        if !appels.is_empty() {
            self.vivant.appels().faits(&appels);
            message.insert("tool_calls".into(), json!(appels));
        }
        self.messages.push(Value::Object(message));
        self.reflexion = None;
        self.appele = true;
        self.changer(|d| {
            d.texte.clear();
            d.raisonnement.clear();
        });
    }

    /// Les lectures d'images que ce message peut avoir faites au plus, celles déjà faites comprises
    /// (`lectures_comptees`). Coupées : celles déjà faites. Fenêtre connue : autant d'images de plus que la place sous
    /// le seuil de l'allègement en laisse (une image comptée comme le modèle l'a corrigée) ; le niveau 1 retire les
    /// images déjà vues, ce qui en libère pour les suivantes. Fenêtre inconnue : `LECTURES_PAR_TOUR`, comme avant.
    fn plafond_des_lectures(
        &self,
        compteurs: &Compteurs,
        budget: Option<moodix_agent::compaction::budget::Budget>,
    ) -> i64 {
        let faites = compteurs.lectures_comptees;
        if compteurs.lectures_coupees {
            return faites;
        }
        let Some(budget) = budget else {
            return LECTURES_PAR_TOUR;
        };
        let estimation = moodix_agent::compaction::estimation::messages(&self.messages);
        let taille = self.suivi.corrige(estimation) + self.suivi.fixe();
        let image = self
            .suivi
            .corrige(moodix_agent::compaction::estimation::JETONS_PAR_IMAGE)
            .max(1);
        let places = budget.images_en_place(taille, image);
        faites.saturating_add(i64::try_from(places).unwrap_or(i64::MAX))
    }

    /// La demande comme la page l'envoyait à `/api/chat` : `chatRequest` et ce qui l'accompagne.
    /// `coupee` : la réflexion d'un passage muet, à la place de celle du tour.
    fn demande_au_modele(&self, compteurs: &Compteurs, coupee: Option<Reflexion>, distant: bool) -> Value {
        let explique = self.manques.expliquer(&self.messages);
        self.demande_sur(
            explique.as_deref().unwrap_or(&self.messages),
            compteurs,
            coupee,
            distant,
        )
    }

    /// La même demande, sur `messages` (le début de la conversation, pour un résumé).
    fn demande_sur(
        &self,
        messages: &[Value],
        compteurs: &Compteurs,
        coupee: Option<Reflexion>,
        distant: bool,
    ) -> Value {
        let donnees = self.donnees();
        let consignes = self.consignes.clone().unwrap_or_default();
        // Ce que le modèle relit : la conversation, allégée là où elle l'a été (identique sinon).
        let vus = moodix_agent::compaction::vue::vue(messages);
        let mut demande = Map::new();
        // Les consignes d'un sous-agent sont celles de l'agent et de son genre, ajoutées avec ses outils
        // (`agent::ajouter`) : rien de celles de la création.
        let messages = if self.famille.is_some() {
            demande.insert("sousAgent".into(), json!(true));
            let mut tous = vec![json!({"role": "system", "content": ""})];
            tous.extend(vus.iter().cloned());
            tous
        } else {
            transcription::messages_de_la_page(&vus, Some(&consignes), false, "")
        };
        demande.insert("messages".into(), Value::Array(messages));
        // Un modèle distant a sa propre force (celle de sa connexion) : le niveau du modèle local ne le concerne pas.
        let reflexion = if distant {
            json!(true)
        } else {
            donnees.demande.thinking.en_json()
        };
        if !distant {
            demande.insert(moodix_agent::corps::REFLEXION_DU_TOUR.into(), reflexion.clone());
        }
        demande.insert("thinking".into(), reflexion);
        demande.insert("tools".into(), json!(compteurs.outils && compteurs.creations));
        // Les outils de création retirés seuls (l'Agent allumé) : ceux de l'agent restent offerts.
        if compteurs.outils && !compteurs.creations {
            demande.insert("agentTools".into(), json!(true));
        }
        demande.insert("resources".into(), json!(!compteurs.lectures_coupees));
        demande.insert("project".into(), json!(self.projet));
        if let Some(coupee) = coupee {
            demande.insert("thinking".into(), coupee.en_json());
        }
        if let Some(ecran) = &donnees.demande.screen {
            demande.insert("screen".into(), ecran.clone());
        }
        if let Some(avant) = &donnees.demande.looked_before {
            demande.insert("lookedBefore".into(), avant.clone());
        }
        if donnees.demande.in_studio {
            demande.insert("inStudio".into(), json!(true));
        }
        demande.insert("conversationId".into(), json!(self.vivant.conversation));
        demande.insert("turnId".into(), json!(self.vivant.id));
        let mut demande = Value::Object(demande);
        self.dire_les_resultats(&mut demande);
        demande
    }

    /// Le résultat d'un appel, après lui (`JSON.stringify`).
    fn resultat(&mut self, appel: &str, resultat: Value) {
        self.resultat_texte(appel, moodix_core::json::ecrire(&resultat));
    }

    fn resultat_texte(&mut self, appel: &str, contenu: String) {
        self.vivant.appels().resultat(appel, &contenu);
        self.messages
            .push(json!({"role": "tool", "tool_call_id": appel, "content": contenu}));
    }

    /// Le résultat écrit, puis le passage suivant sous un nouveau bloc de la réponse (`assistantMessage(view)`).
    async fn vue_suivante(&mut self, etat: EtatTour) -> Result<(), Probleme> {
        self.ecrire(etat, None, true).await?;
        let note = self.donnees().note;
        self.publier(EvenementTour::Suite { note });
        self.changer(|d| d.note.clear());
        Ok(())
    }

    /// Un avis posé sur des prises (`keepMark`, comme sur une vignette) ; écrit comme effet avant de partir.
    async fn poser_l_avis(&mut self, appel: &str, demande: &Value) -> Result<Value, Probleme> {
        let prises = demande
            .get("takes")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let changement = demande.get("change").cloned().unwrap_or(Value::Null);
        let reussi = |gardees: &[Value]| {
            if gardees.is_empty() {
                json!({"status": "error", "message": "L’avis n’a pas pu être gardé."})
            } else {
                let mut objet = Map::new();
                objet.insert("status".into(), json!("marked"));
                objet.insert("takes".into(), json!(gardees));
                objet.insert("mark".into(), demande.get("mark").cloned().unwrap_or(Value::Null));
                if demande.get("remove") == Some(&Value::Bool(true)) {
                    objet.insert("removed".into(), json!(true));
                }
                objet.insert(
                    "message".into(),
                    json!("C’est fait : dis-le à l’utilisateur en une phrase."),
                );
                Value::Object(objet)
            }
        };
        let toutes: Vec<Value> = prises.iter().filter_map(|p| p.get("take").cloned()).collect();
        let effet = Effet::Avis {
            appel: appel.to_string(),
            prises: prises.clone(),
            changement: changement.clone(),
            resultat: reussi(&toutes),
        };
        self.ecrire(EtatTour::Effet, Some(&effet), false).await?;
        let mut gardees = Vec::new();
        for prise in &prises {
            let mut entree = Map::new();
            entree.insert(
                "conversationId".into(),
                prise.get("conversationId").cloned().unwrap_or(Value::Null),
            );
            entree.insert("id".into(), prise.get("id").cloned().unwrap_or(Value::Null));
            entree.insert("index".into(), prise.get("index").cloned().unwrap_or(Value::Null));
            if let Some(objet) = changement.as_object() {
                entree.extend(objet.clone());
            }
            let session = self.services.session.clone();
            let posee = self
                .services
                .base
                .faire(move |connexion| moodix_store::prises::marquer(connexion, &session, &entree))
                .await;
            match posee {
                Ok(creation) => {
                    gardees.push(prise.get("take").cloned().unwrap_or(Value::Null));
                    self.services.fil.publier(
                        GenreEvenement::Prise,
                        json!({"conversationId": prise.get("conversationId"), "id": prise.get("id"), "index": prise.get("index"), "change": changement, "creation": creation}),
                    );
                }
                Err(probleme) => tracing::warn!("Avis non gardé : {probleme}"),
            }
        }
        Ok(reussi(&gardees))
    }

    /// Une prise lue (`output`) : ses copies jointes au tour, ce qu'elle est dit au modèle.
    async fn lire_une_prise(
        &mut self,
        appel: &str,
        run_id: Value,
        index: Value,
        conversation: Option<Value>,
    ) -> Result<(), Probleme> {
        let id_sortie = format!(
            "{}/{}",
            moodix_agent::valeur::dit(Some(&run_id)),
            moodix_agent::valeur::dit(Some(&index))
        );
        if self
            .messages
            .iter()
            .any(|m| m.get("outputId").and_then(Value::as_str) == Some(&id_sortie))
        {
            self.resultat(
                appel,
                json!({"status": "already_loaded", "run_id": run_id, "output_index": index,
                    "note": "Les images de cette sortie sont déjà jointes à ce tour. Réponds à l’utilisateur à partir d’elles, sans la relire."}),
            );
            self.changer(|d| d.compteurs.lectures_coupees = true);
            return Ok(());
        }
        self.publier(EvenementTour::Note {
            note: "Consultation de la sortie…".into(),
        });
        let ici = conversation
            .as_ref()
            .and_then(Value::as_str)
            .unwrap_or(&self.vivant.conversation)
            .to_string();
        let sienne = ici.clone();
        let effet = Effet::Lecture { appel: appel.into() };
        self.vivant.etape_de_l_appel(Genre::Lit, "", appel);
        self.ecrire(EtatTour::Effet, Some(&effet), false).await?;
        let arguments = json!({"run_id": run_id, "output_index": index});
        let lue = self.lire_avec_copie(ici, arguments, true).await;
        // L'étape dit le modèle qui avait fait cette prise.
        let faite_par = lue
            .as_ref()
            .ok()
            .and_then(|lue| lue.metadonnees.get("workflow"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        // « Prise » : la page dit qu'il l'a regardée, pas lue.
        let dite = if faite_par.is_empty() {
            "Prise".to_string()
        } else {
            format!("Prise · {faite_par}")
        };
        self.vivant.etape_finie(Some(&dite));
        match lue {
            Ok(lue) => {
                self.resultat(appel, lue.metadonnees.clone());
                if !lue.images.is_empty() {
                    // Ses mots suivants sont l'analyse de cette prise (`reviewed`).
                    self.regardees = vec![json!({"id": run_id, "conversationId": sienne})];
                    let note = lue.metadonnees.get("note").and_then(Value::as_str).unwrap_or_default();
                    let mut parties = vec![
                        json!({"type": "text", "text": format!("Copie compressée de la sortie {id_sortie}. {note} Pixels temporaires pour ce tour uniquement.")}),
                    ];
                    parties.extend(
                        lue.images
                            .iter()
                            .map(|url| json!({"type": "image_url", "image_url": {"url": url}})),
                    );
                    self.messages
                        .push(json!({"role": "user", "internal": true, "outputId": id_sortie, "content": parties}));
                }
                let note = if lue.images.is_empty() {
                    "Copie visuelle indisponible."
                } else {
                    "Sortie consultée."
                };
                self.changer(|d| d.note = note.into());
            }
            Err(probleme) => {
                self.resultat(appel, json!({"status": "error", "message": probleme.texte()}));
                self.changer(|d| {
                    d.compteurs.lectures_coupees = true;
                    d.note = probleme.texte();
                });
            }
        }
        Ok(())
    }

    /// Une prise lue pour le modèle ; sa copie d'une session d'avant, refaite d'après son fichier
    /// (`remakeOutputCopy`).
    async fn lire_avec_copie(&mut self, ici: String, arguments: Value, dire: bool) -> Result<lectures::Lue, Probleme> {
        let lire = |ici: String, arguments: Value| {
            let session = self.services.session.clone();
            self.services
                .base
                .faire(move |connexion| lectures::lire_sortie(connexion, &session, &ici, &arguments, true))
        };
        let lue = lire(ici.clone(), arguments.clone()).await?;
        if !lue.images.is_empty() || lue.metadonnees.get("status").and_then(Value::as_str) != Some("unavailable") {
            return Ok(lue);
        }
        if dire {
            self.publier(EvenementTour::Note {
                note: "Préparation d’une copie compressée de la sortie…".into(),
            });
        }
        let id = arguments
            .get("run_id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        self.services.creations.refaire_les_copies(&ici, &id).await;
        lire(ici, arguments).await
    }

    /// Plusieurs prises lues ensemble (`outputs`) : ce que chacune est, et une image de toutes, chacune sous son numéro
    /// (`contactSheet`, dessinée par le serveur) ; quand elle ne se dessine pas, leurs images suivent une à une, comme
    /// la page le faisait.
    async fn lire_des_prises(&mut self, appel: &str, prises: &[Value]) -> Result<(), Probleme> {
        let numeros: Vec<String> = prises
            .iter()
            .map(|p| moodix_agent::valeur::dit(p.get("take")))
            .collect();
        let id_sortie = format!("takes/{}", numeros.join(","));
        if self
            .messages
            .iter()
            .any(|m| m.get("outputId").and_then(Value::as_str) == Some(&id_sortie))
        {
            let numeros: Vec<Value> = prises.iter().filter_map(|p| p.get("take").cloned()).collect();
            self.resultat(
                appel,
                json!({"status": "already_loaded", "takes": numeros,
                    "note": "L’image de ces prises est déjà jointe à ce tour. Réponds à l’utilisateur à partir d’elle, sans les relire."}),
            );
            self.changer(|d| d.compteurs.lectures_coupees = true);
            return Ok(());
        }
        self.publier(EvenementTour::Note {
            note: "Consultation des prises…".into(),
        });
        let nommees = numeros
            .iter()
            .map(|n| format!("PRISE {n}"))
            .collect::<Vec<_>>()
            .join(", ");
        self.vivant.etape_de_l_appel(Genre::Lit, &nommees, appel);
        self.ecrire(EtatTour::Effet, Some(&Effet::Lecture { appel: appel.into() }), false)
            .await?;
        let mut regardees: Vec<(Value, lectures::Lue)> = Vec::new();
        for prise in prises {
            let ici = prise
                .get("conversationId")
                .and_then(Value::as_str)
                .unwrap_or(&self.vivant.conversation)
                .to_string();
            let arguments = json!({"run_id": prise.get("runId"), "output_index": prise.get("outputIndex")});
            let lue = self
                .lire_avec_copie(ici, arguments, false)
                .await
                .unwrap_or_else(|probleme| lectures::Lue {
                    metadonnees: json!({"status": "error", "message": probleme.texte()}),
                    images: Vec::new(),
                });
            regardees.push((prise.clone(), lue));
        }
        let vues: Vec<&(Value, lectures::Lue)> = regardees.iter().filter(|(_, lue)| !lue.images.is_empty()).collect();
        let dites: Vec<Value> = regardees
            .iter()
            .map(|(prise, lue)| {
                let mut objet = Map::new();
                objet.insert("take".into(), prise.get("take").cloned().unwrap_or(Value::Null));
                if let Some(faits) = lue.metadonnees.as_object() {
                    for (cle, valeur) in faits {
                        if !["status", "run_id", "output_index", "note"].contains(&cle.as_str()) {
                            objet.insert(cle.clone(), valeur.clone());
                        }
                    }
                }
                if lue.images.is_empty() {
                    objet.insert("picture".into(), json!("unavailable"));
                }
                Value::Object(objet)
            })
            .collect();
        let note = if vues.is_empty() {
            "No picture of these takes is available: only their settings are known."
        } else {
            "One picture follows: these takes side by side, each under its number (« PRISE n »). Compressed copies; a video is shown by its first sampled frame, without motion or audio. Do not infer what a take shows from its prompt alone."
        };
        self.resultat(
            appel,
            json!({"status": if vues.is_empty() { "unavailable" } else { "loaded" }, "takes": dites, "note": note}),
        );
        if !vues.is_empty() {
            let numeros_vus: Vec<String> = vues
                .iter()
                .map(|(p, _)| moodix_agent::valeur::dit(p.get("take")))
                .collect();
            let mut parties = vec![
                json!({"type": "text", "text": format!("Planche des prises {} : chaque image sous son numéro. Copies compressées, pixels temporaires pour ce tour uniquement.", numeros_vus.join(", "))}),
            ];
            let planche = self
                .services
                .creations
                .planche(
                    vues.iter()
                        .map(|(p, lue)| {
                            (
                                format!("PRISE {}", moodix_agent::valeur::dit(p.get("take"))),
                                lue.images[0].clone(),
                            )
                        })
                        .collect(),
                )
                .await;
            let images: Vec<String> = match planche {
                Some(planche) => vec![planche],
                None => vues.iter().map(|(_, lue)| lue.images[0].clone()).collect(),
            };
            parties.extend(
                images
                    .iter()
                    .map(|url| json!({"type": "image_url", "image_url": {"url": url}})),
            );
            self.messages
                .push(json!({"role": "user", "internal": true, "outputId": id_sortie, "content": parties}));
        }
        let note = if vues.is_empty() {
            "Copies visuelles indisponibles.".to_string()
        } else {
            format!("Prises consultées · {nommees}")
        };
        self.vivant.etape_finie(None);
        self.changer(|d| d.note = note);
        Ok(())
    }

    /// Des références regardées (`resource`) : ce que chacune est, puis ses images.
    async fn lire_des_references(&mut self, appel: &str, ids: &[String], note: Option<&str>) -> Result<(), Probleme> {
        self.publier(EvenementTour::Note {
            note: "Consultation des références…".into(),
        });
        self.vivant.etape_de_l_appel(Genre::Lit, "", appel);
        self.ecrire(EtatTour::Effet, Some(&Effet::References { appel: appel.into() }), false)
            .await?;
        let mut choisies = Vec::new();
        for id in ids {
            match moodix_store::references::lire_active(&self.services.base, &self.services.donnees, id).await {
                Ok(fiche) => choisies.push(fiche),
                Err(probleme) => {
                    self.vivant.etape_finie(None);
                    self.resultat(appel, json!({"status": "error", "message": probleme.texte()}));
                    self.changer(|d| {
                        d.compteurs.lectures_coupees = true;
                        d.note = probleme.texte();
                    });
                    return Ok(());
                }
            }
        }
        let fiches: Vec<Value> = choisies
            .iter()
            .map(|r| {
                let mut objet = Map::new();
                for (cle, nom) in [
                    ("id", "id"),
                    ("label", "label"),
                    ("name", "name"),
                    ("description", "description"),
                    ("type", "mime"),
                    ("width", "width"),
                    ("height", "height"),
                    ("duration", "duration"),
                ] {
                    if let Some(valeur) = r.get(nom) {
                        objet.insert(cle.into(), valeur.clone());
                    }
                }
                let temps: Vec<Value> = r
                    .get("frames")
                    .and_then(Value::as_array)
                    .map(|f| {
                        f.iter()
                            .map(|f| f.get("time").cloned().unwrap_or(Value::Null))
                            .collect()
                    })
                    .unwrap_or_default();
                objet.insert("frameTimes".into(), Value::Array(temps));
                Value::Object(objet)
            })
            .collect();
        let mut resultat = Map::new();
        match note {
            Some(note) => {
                resultat.insert("status".into(), json!("nothing_generated"));
                resultat.insert("message".into(), json!(note));
            }
            None => {
                resultat.insert("status".into(), json!("loaded"));
            }
        }
        resultat.insert("resources".into(), json!(fiches));
        resultat.insert(
            "note".into(),
            json!("Pixels disponibles uniquement dans ce tour. Relire les ressources pour une comparaison visuelle ultérieure."),
        );
        self.resultat(appel, Value::Object(resultat));
        for (rang, reference) in choisies.iter().enumerate() {
            let id = reference.get("id").cloned().unwrap_or(Value::Null);
            if self.messages.iter().any(|m| m.get("resourceId") == Some(&id)) {
                continue;
            }
            let mut parties = vec![
                json!({"type": "text", "text": format!("Référence visuelle {}. Les images suivantes appartiennent uniquement à cette référence. Copies temporaires pour ce tour ; pour une vidéo, images représentatives sans audio.", moodix_core::json::ecrire(&fiches[rang]))}),
            ];
            parties.extend(
                reference
                    .get("frames")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|f| json!({"type": "image_url", "image_url": {"url": f.get("url")}})),
            );
            self.messages
                .push(json!({"role": "user", "internal": true, "resourceId": id, "content": parties}));
        }
        let noms: Vec<String> = choisies
            .iter()
            .map(|r| {
                let etiquette = moodix_agent::valeur::dit(r.get("label"));
                if etiquette.is_empty() {
                    moodix_agent::valeur::dit(r.get("name"))
                } else {
                    etiquette
                }
            })
            .collect();
        let nommees = noms.join(", ");
        self.vivant.etape_finie(Some(&nommees));
        self.changer(|d| d.note = format!("Références consultées · {nommees}"));
        Ok(())
    }
}

/// La question posée à l'utilisateur sur des prises, quand il y en a une : ce que dit l'étape qui l'attend.
fn question_de(demande: &Value) -> &str {
    demande.get("question").and_then(Value::as_str).unwrap_or_default()
}

/// Pourquoi un tour s'est arrêté avant sa fin.
enum Arret {
    Arrete,
    Probleme { probleme: Probleme, modele_absent: bool },
}

impl From<Probleme> for Arret {
    fn from(probleme: Probleme) -> Self {
        Arret::Probleme {
            probleme,
            modele_absent: false,
        }
    }
}

/// Les refus de suite pour trop de demandes après lesquels le tour s'arrête.
const TROP_MAX: u32 = 3;

/// Un refus d'un service distant pour trop de demandes à la fois (429). La limite d'un abonnement ChatGPT n'en est pas
/// un : elle dure des heures, et se dit tout de suite.
pub fn trop_de_demandes(probleme: &Probleme) -> bool {
    matches!(
        probleme.code,
        Code::ClaudeLimiteAtteinte | Code::ChatgptTropDeDemandes | Code::DistantLimiteAtteinte
    )
}

/// Les tours vivants du serveur : un par conversation au plus.
/// Ces tours arrêtés, puis attendus cinq secondes au plus : chacun écrit sa fin.
async fn arreter_et_attendre(vivants: &[Arc<Vivant>]) {
    for vivant in vivants {
        vivant.annulation.annuler();
    }
    for _ in 0..100 {
        if vivants.iter().all(|v| v.etat().fini()) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}

#[derive(Clone)]
pub struct Boucle {
    services: Arc<Services>,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    /// Ce que l'allègement du contexte a appris de chaque conversation, d'un message à l'autre.
    suivis: Suivis,
}

impl Boucle {
    pub fn new(services: Arc<Services>) -> Self {
        Boucle {
            services,
            vivants: Arc::default(),
            suivis: Suivis::default(),
        }
    }

    pub fn services(&self) -> &Arc<Services> {
        &self.services
    }

    /// Un tour neuf ; ce que la page en lit aussitôt.
    /// La vue du tour qui commence (régénérée, avec ce que la conversation garde : `conversation: {id, messages}`, son message le
    /// dernier) ; ou, une réponse tournant déjà dans la conversation, le message mis en attente
    /// (`{enAttente: {id, conversationId, message, deposeLe}}`).
    pub async fn commencer(&self, nouveau: Nouveau) -> Result<Value, Probleme> {
        let commence = commencer(
            self.services.clone(),
            nouveau,
            self.vivants.clone(),
            self.suivis.clone(),
        )
        .await?;
        Ok(match commence {
            Commence::Tour(vivant, None) => vivant.vue(),
            Commence::Tour(vivant, Some(messages)) => {
                let mut vue = vivant.vue();
                vue["conversation"] = json!({ "id": vivant.conversation, "messages": messages });
                vue
            }
            Commence::EnAttente(arrivee) => json!({ "enAttente": arrivee.json() }),
        })
    }

    /// Une réponse, autre que celle de `sauf`, a encore à écrire : aucune création de la file ne commence avant sa fin.
    /// Celle qui attend l'utilisateur, ou son tour dans la file (elle-même ou un sous-agent qu'elle attend), ne retient rien ; un
    /// sous-agent en fond non plus : il laisse la carte entre deux réponses.
    pub async fn une_reponse_avance(&self, sauf: &str) -> bool {
        let vivants = self.vivants.lock().await;
        let attend = |conversation: &str| {
            vivants
                .iter()
                .any(|v| v.attendu_par() == Some(conversation) && v.etat().attend())
        };
        vivants.iter().any(|v| {
            let etat = v.etat();
            !etat.fini() && !etat.attend() && !v.en_fond() && v.conversation != sauf && !attend(&v.conversation)
        })
    }

    async fn vivant(&self, id: &str) -> Option<Arc<Vivant>> {
        self.vivants.lock().await.iter().find(|v| v.id == id).cloned()
    }

    /// Une conversation dont l'historique est éteint, telle que sa réponse la tient, jusqu'à la suivante.
    pub async fn gardee(&self, conversation: &str) -> Option<Value> {
        let vivants = self.vivants.lock().await;
        vivants.iter().find(|v| v.conversation == conversation)?.gardee()
    }

    /// Un appel d'outil d'une conversation, relu : `{nom, arguments, resultat}`. Le dernier tour d'abord, à jour dès que
    /// l'appel finit ; puis la conversation gardée, quand l'historique l'est (`historique`).
    pub async fn appel(&self, conversation: &str, appel: &str, historique: bool) -> Result<Value, Probleme> {
        let sien = {
            let vivants = self.vivants.lock().await;
            vivants.iter().find(|v| v.conversation == conversation).cloned()
        };
        if let Some(relu) = sien.as_ref().and_then(|vivant| vivant.appels().lire(appel)) {
            return Ok(relu.json());
        }
        let absent = || Probleme::new(Code::AppelAbsent);
        if !historique {
            return Err(absent());
        }
        let id = conversation.to_string();
        let messages = self
            .services
            .base
            .faire(move |connexion| {
                Ok(match conversations::resume_de(connexion, &id)? {
                    Some(_) => conversations::messages_de(connexion, &id)?,
                    None => Vec::new(),
                })
            })
            .await?;
        crate::relire::dans(&messages, appel)
            .map(|relu| relu.json())
            .ok_or_else(absent)
    }

    /// Le tour qui tourne dans une conversation, s'il y en a un.
    pub async fn de_la_conversation(&self, conversation: &str) -> Option<Value> {
        let vivants = self.vivants.lock().await;
        vivants
            .iter()
            .find(|v| v.conversation == conversation && !v.etat().fini() && !v.cachee())
            .map(|v| v.vue())
    }

    /// Tous les tours qui tournent : où, et sous quelle conversation (`racine` : celle qui a lancé ce sous-agent, ou
    /// elle-même) ; `fond` : un sous-agent que plus aucune réponse n'attend.
    pub async fn en_cours(&self) -> Value {
        let vivants = self.vivants.lock().await;
        let tours: Vec<Value> = vivants
            .iter()
            .map(|v| (v, v.etat()))
            .filter(|(v, etat)| !etat.fini() && !v.cachee())
            .map(|(v, etat)| {
                let mut dit = json!({
                    "id": v.id,
                    "conversationId": v.conversation,
                    "racine": v.parent().unwrap_or(&v.conversation),
                    "etat": etat.nom(),
                });
                if let Some(fond) = v.donnees().fond {
                    dit["fond"] = json!(fond);
                }
                dit
            })
            .collect();
        json!({ "tours": tours })
    }

    /// Le dernier message d'une conversation est resté sans réponse, son tour en échec avant le premier mot : sa fin, qui
    /// dit pourquoi.
    pub async fn bloque(&self, conversation: &str) -> Result<Option<Value>, Probleme> {
        let id = conversation.to_string();
        self.services
            .base
            .faire(move |connexion| {
                let Some(mut tour) = tours::dernier_de(connexion, &id)? else {
                    return Ok(None);
                };
                let fin = tour.json["fin"].take();
                if fin["sansReponse"] != true || conversations::resume_de(connexion, &id)?.is_none() {
                    return Ok(None);
                }
                let messages = conversations::messages_de(connexion, &id)?;
                let attend = moodix_store::messages::attend_sa_reponse(&messages);
                Ok(attend.then(|| json!({ "fin": fin })))
            })
            .await
    }

    /// Où en est un tour : vivant, ou relu dans la base.
    pub async fn lire(&self, id: &str) -> Result<Value, Probleme> {
        if let Some(vivant) = self.vivant(id).await {
            return Ok(vivant.vue());
        }
        let id = id.to_string();
        let ligne = self
            .services
            .base
            .faire(move |connexion| tours::lire(connexion, &id))
            .await?
            .ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))?;
        let etat = EtatTour::depuis(&ligne.etat).ok_or_else(|| Probleme::interne("état de tour inconnu"))?;
        let donnees: Donnees = serde_json::from_value(ligne.json).map_err(Probleme::interne)?;
        let ms = ms_du_bilan(&donnees);
        Ok(vue_du_tour(&ligne.id, &ligne.conversation, etat, &donnees, None, ms))
    }

    /// « Interrompre » : le tour s'arrête aussitôt (la réponse en cours coupée, l'attente levée). Il venait de finir : ce
    /// qui devait le suivre ne part pas.
    pub async fn arreter(&self, id: &str) -> Result<Value, Probleme> {
        let vivant = self.vivant(id).await;
        if let Some(vivant) = &vivant {
            vivant.arret_demande.store(true, Ordering::SeqCst);
            vivant.annulation.annuler();
        }
        if vivant.as_ref().is_none_or(|vivant| vivant.etat().fini()) {
            self.renoncer_a_la_suite(id).await?;
        }
        vivant
            .map(|vivant| vivant.vue())
            .ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))
    }

    /// La réponse de l'utilisateur à ce que le tour attend.
    pub async fn repondre(&self, id: &str, reponse: Reponse) -> Result<Value, Probleme> {
        let vivant = if let Reponse::Accord { id: demande, .. } = &reponse {
            self.qui_pose(id, demande).await
        } else {
            self.vivant(id).await
        };
        let vivant = vivant.ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))?;
        // Chaque réponse à ce qu'elle concerne : le verdict d'un personnage à sa vérification, une réponse sur des
        // prises à sa question.
        let attendue = match (&reponse, vivant.attente()) {
            (Reponse::Personnage { .. }, Some(attente)) => matches!(attente, Attente::Personnage { .. }),
            (Reponse::SurPrises(_), Some(attente)) => matches!(attente, Attente::SurPrises { .. }),
            // Un accord, à la demande montrée seulement : une page d'avant ne répond pas à une autre.
            (Reponse::Accord { id, choix }, Some(attente)) => {
                // « Revoir » ne vaut que pour un accord : « Continuer ? » n'a rien à juger de nouveau.
                matches!(&attente, Attente::Accord { demande, .. } if demande["id"].as_str() == Some(id.as_str())
                    && (*choix != crate::accords::Choix::Revoir || demande["kind"] == "accord"))
            }
            (Reponse::Decision(_), Some(_)) => true,
            (Reponse::Revue(revue), Some(attente)) => {
                matches!(attente, Attente::Creation { ref appel, .. } if revue.pointer("/call/id").and_then(Value::as_str) == Some(appel))
            }
            (_, None) => false,
        };
        if !attendue || vivant.repondre(reponse).is_err() {
            return Err(Probleme::new(Code::BoucleTourSansAttente));
        }
        Ok(vivant.vue())
    }

    /// Une proposition changée sur sa carte : le tour qui l'attend prend celle qui la remplace (sa taille, son nombre,
    /// son modèle), et la garde. Rien à faire quand aucun ne l'attend (le Studio).
    pub async fn revue(&self, revue: &Value) {
        let appel = revue.pointer("/call/id").and_then(Value::as_str);
        let vivants = self.vivants.lock().await.clone();
        let attend = |vivant: &Vivant| {
            vivant.etat() == EtatTour::Attente
                && matches!(vivant.attente(), Some(Attente::Creation { appel: sien, .. }) if Some(sien.as_str()) == appel)
        };
        let Some(vivant) = vivants.iter().find(|vivant| attend(vivant)) else {
            return;
        };
        // Deux réglages changés coup sur coup : le second attend que le tour ait pris le premier, il ne se perd pas.
        let prise = vivant.reponses.send(Reponse::Revue(Box::new(revue.clone())));
        if tokio::time::timeout(REVUE_MAX, prise).await.is_err() {
            tracing::warn!("réglage changé que le tour n'a pas pris : {}", vivant.id);
        }
    }

    /// La décision de la page sur une proposition du tour : l'état de la création qui part (comme
    /// `/api/tools/execute`), ou le refus gardé. Partie seule entre-temps, c'est cette création qui est rendue.
    pub async fn decider(
        &self,
        id: &str,
        proposition: String,
        decision: creation::Decision,
    ) -> Result<Value, Probleme> {
        let vivant = self
            .vivant(id)
            .await
            .ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))?;
        let (retour, recu) = tokio::sync::oneshot::channel();
        let refus = matches!(decision, creation::Decision::Refuser { .. });
        match vivant.repondre(Reponse::Decision(Box::new(creation::Decidee {
            proposition,
            decision,
            retour,
        }))) {
            Ok(()) => recu.await.map_err(|_| Probleme::new(Code::BoucleTourSansAttente))?,
            Err(_) => {
                let travail =
                    self.services.creations.travail().filter(|t| {
                        t.get("conversationId").and_then(Value::as_str) == Some(vivant.conversation.as_str())
                    });
                match travail {
                    Some(travail) if !refus => Ok(travail),
                    Some(_) | None => Err(Probleme::new(Code::BoucleTourSansAttente)),
                }
            }
        }
    }

    /// L'arrêt du serveur : chaque tour qui attend le modèle ou sa réponse est arrêté, puis attendu (il écrit sa fin).
    /// Les autres (une question, une création, un outil) sont repris au lancement (`au_lancement`).
    pub async fn fermer(&self) {
        let mut vivants = self.vivants.lock().await.clone();
        vivants.retain(|v| matches!(v.etat(), EtatTour::Recu | EtatTour::Contexte | EtatTour::Modele));
        arreter_et_attendre(&vivants).await;
    }

    /// Un tour travaille, sans attendre l'utilisateur ni la file (lui-même ou un sous-agent qu'il attend) : dans
    /// `conversation`, ou n'importe où. Entre deux réponses du modèle aussi : la file de travail, elle, n'en dit rien.
    pub async fn travaille(&self, conversation: Option<&str>) -> bool {
        self.au_travail(conversation, |_| true).await
    }

    /// De même, sans les sous-agents en fond : supprimer leur conversation les arrête, ils ne la retiennent pas.
    pub async fn repond(&self, conversation: Option<&str>) -> bool {
        self.au_travail(conversation, |vivant| !vivant.en_fond()).await
    }

    /// Une autre conversation que `conversation` est au modèle, sa réponse ou l'un de ses sous-agents.
    pub async fn au_modele_ailleurs(&self, conversation: &str) -> bool {
        let ailleurs = |vivant: &Vivant| !vivant.est_de(Some(conversation)) && vivant.etat() == EtatTour::Modele;
        self.au_travail(None, ailleurs).await
    }

    async fn au_travail(&self, conversation: Option<&str>, compte: impl Fn(&Vivant) -> bool) -> bool {
        let vivants = self.vivants.lock().await;
        let attend = |v: &Vivant| {
            v.etat().attend()
                || vivants
                    .iter()
                    .any(|fils| fils.attendu_par() == Some(v.conversation.as_str()) && fils.etat().attend())
        };
        vivants
            .iter()
            .any(|v| v.est_de(conversation) && !v.etat().fini() && !attend(v) && compte(v))
    }

    /// Un tour de `conversation` (ou d'un de ses sous-agents) n'est pas fini, qu'il travaille ou qu'il attende.
    pub async fn pas_fini(&self, conversation: &str) -> bool {
        let vivants = self.vivants.lock().await;
        vivants.iter().any(|v| v.est_de(Some(conversation)) && !v.etat().fini())
    }

    /// `conversation` (ou toutes) part à la corbeille : son tour qui attend une réponse finit d'abord. Il la
    /// réécrivait à sa fin, et elle en revenait.
    pub async fn arreter_avant_la_corbeille(&self, conversation: Option<&str>) {
        let mut vivants = self.vivants.lock().await.clone();
        vivants.retain(|v| v.est_de(conversation) && !v.etat().fini());
        arreter_et_attendre(&vivants).await;
    }

    /// Au lancement, chaque tour laissé ouvert par un arrêt ou un plantage : l'effet commencé retrouvé par sa trace
    /// (sinon son appel reçoit « restée sans suite »), ce qui avait été reçu gardé, le tour dit interrompu. Une
    /// question qui attendait l'utilisateur attend encore. Rend le nombre de tours repris.
    pub async fn au_lancement(&self) -> Result<usize, Probleme> {
        // Un message pris dans la boîte mais jamais écrit (le serveur coupé entre les deux) attend de nouveau.
        self.services
            .base
            .faire(|connexion| moodix_store::arrivees::remettre(connexion))
            .await?;
        let lignes = self.services.base.faire(|connexion| tours::ouverts(connexion)).await?;
        let nombre = lignes.len();
        for ligne in &lignes {
            // Ce qu'un sous-agent changeait est gardé avec la réponse qui l'a lancé.
            let la = sous_agents::principale_de(&self.services, &ligne.conversation).await;
            self.regler_les_changements(&la).await;
        }
        let coupes = lignes.iter().map(|ligne| ligne.conversation.clone()).collect();
        for ligne in lignes {
            if let Err(probleme) = self.reprendre(ligne, &coupes).await {
                tracing::warn!("Tour non repris : {probleme}");
            }
        }
        Ok(nombre)
    }

    async fn reprendre(&self, ligne: tours::Ligne, coupes: &HashSet<String>) -> Result<(), Probleme> {
        let etat = EtatTour::depuis(&ligne.etat).unwrap_or(EtatTour::Interrompu);
        let dossier = self.services.historique_dossier.clone();
        let conversation = ligne.conversation.clone();
        let lue = self
            .services
            .base
            .faire(
                move |connexion| match conversations::lire(connexion, &dossier, &conversation) {
                    Ok(lue) => Ok(Some(lue)),
                    Err(probleme) if probleme.code == Code::ConversationOuImageIntrouvable => Ok(None),
                    Err(probleme) => Err(probleme),
                },
            )
            .await?;
        // Une ligne abîmée ne se reprend pas ; elle finit quand même, sans quoi elle resterait ouverte pour toujours.
        let mut donnees: Donnees = serde_json::from_value(ligne.json.clone()).unwrap_or_else(|erreur| {
            tracing::warn!("Tour illisible, dit interrompu : {erreur}");
            let projet = lue.as_ref().and_then(|lue| lue["projectId"].as_str());
            Donnees {
                projet: projet.unwrap_or(moodix_store::projets::INBOX).to_string(),
                ..Donnees::default()
            }
        });
        let mut messages: Vec<Value> = lue
            .as_ref()
            .and_then(|lue| lue.get("messages"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if let Err(probleme) = sous_agents::rendre_les_coupes(&self.services, &ligne, coupes, &mut messages).await {
            tracing::warn!("Sous-agents non relus après un arrêt : {probleme}");
        }
        let famille = sous_agents::reprendre_en_fond(&self.services, &ligne, &mut donnees, &messages)
            .await
            .unwrap_or_else(|probleme| {
                tracing::warn!("Sous-agent en fond non relu après un arrêt : {probleme}");
                None
            });
        let dernier = messages
            .iter()
            .rposition(moodix_store::messages::ecrit_par_l_utilisateur);
        let appele = dernier.is_some_and(|rang| messages[rang..].iter().any(|m| m.get("tool_calls").is_some()));
        let (envoi, reception) = mpsc::channel(1);
        let vivant = Arc::new(Vivant {
            id: ligne.id.clone(),
            conversation: ligne.conversation.clone(),
            annulation: Annulation::new(),
            reponses: envoi,
            etat: std::sync::Mutex::new((etat, donnees.clone())),
            close: AtomicBool::new(false),
            message_depose: AtomicBool::new(false),
            arret_demande: AtomicBool::new(false),
            famille: famille.clone(),
            etape: std::sync::Mutex::new(None),
            debut: None,
            vitesses: Arc::default(),
            appels: std::sync::Mutex::default(),
            gardee: std::sync::Mutex::default(),
        });
        let carnet = Carnet::repris(&donnees.etapes, &messages[suite::debut(&messages)..]);
        let mut conduite = Conduite {
            services: self.services.clone(),
            vivant: vivant.clone(),
            reponses: reception,
            historique: lue.is_some(),
            projet: donnees.projet.clone(),
            consignes: lue
                .as_ref()
                .and_then(|lue| lue.get("instructions"))
                .and_then(Value::as_str)
                .map(str::to_string),
            messages,
            revision: lue.as_ref().and_then(|lue| lue.get("revision")).and_then(Value::as_i64),
            cree_le: ligne.cree_le.clone(),
            reflexion: None,
            carnet,
            vitesses: vivant.vitesses.clone(),
            avant_le_bloc: None,
            livres: false,
            appele,
            rendu: false,
            repris: true,
            silencieux: false,
            regard: None,
            trop_petit: None,
            revu: None,
            regardees: Vec::new(),
            apres_creation: false,
            part: None,
            confiable: None,
            agent: None,
            en_cours: None,
            deja: reprise::Deja::default(),
            reponses_du_tour: famille
                .as_ref()
                .map(|famille| famille.reponses.clone())
                .unwrap_or_else(|| Arc::new(reponses::Reponses::new(self.services.modeles.passages_max()))),
            suivi: self.suivis.lire(&ligne.conversation),
            suivis: self.suivis.clone(),
            nettoyes: (0, 0),
            sans_controle: false,
            force: false,
            allegee_pour_finir: false,
            manques: manque::Manques::default(),
            trop: 0,
            envoyes_depuis: None,
            compact_a_corriger: false,
            a_effacer: Vec::new(),
            famille,
            vivants: self.vivants.clone(),
        };
        let sans_suite = |messages: &mut Vec<Value>, appel: &str| {
            messages.retain(|message| {
                !(message["role"] == "tool"
                    && message["tool_call_id"] == appel
                    && message["content"]
                        .as_str()
                        .is_some_and(transcription::reste_sans_reponse))
            });
        };
        // Un personnage mis dans une vidéo : il reprend à son étape (son image à vérifier, sa proposition refaite) ; la
        // prise faite avant l'arrêt est retrouvée par son appel.
        if let Some(personnage) = donnees.personnage.clone() {
            let effet = ligne
                .en_cours
                .clone()
                .and_then(|e| serde_json::from_value::<Effet>(e).ok());
            let depart = conduite
                .personnage_a_reprendre(&personnage, etat, donnees.attente.clone(), effet)
                .await;
            if let Some(depart) = depart {
                sans_suite(&mut conduite.messages, &personnage.appel);
                self.vivants.lock().await.push(vivant);
                tokio::spawn(async move {
                    let fin = conduite.reprendre_le_personnage(personnage, depart).await;
                    conduite.finir_par(fin).await;
                });
                return Ok(());
            }
        }
        // Une proposition qui attendait « Générer » attend encore : proposée de nouveau (un nouveau jeton), elle
        // reprend où elle était.
        // L'image suivante d'une série n'est jamais reproposée : ce serait une série neuve.
        let suite_de_serie = |demande: &Value| {
            demande
                .pointer("/series/index")
                .and_then(Value::as_u64)
                .is_some_and(|rang| rang > 1)
        };
        if etat.attend()
            && let Some(Attente::Creation { appel, demande }) = donnees.attente.clone()
            && !suite_de_serie(&demande)
        {
            sans_suite(&mut conduite.messages, &appel);
            self.vivants.lock().await.push(vivant);
            tokio::spawn(async move {
                let fin = match conduite.reproposer(&demande).await {
                    Some(nouvelle) => match conduite.creer(nouvelle).await {
                        Ok(creation::Apres::Suite) => conduite.boucle().await,
                        Ok(creation::Apres::Fin) => Ok(()),
                        Err(arret) => Err(arret),
                    },
                    None => {
                        conduite.sans_reponse(&appel, &demande);
                        Err(Arret::Arrete)
                    }
                };
                conduite.finir_par(fin).await;
            });
            return Ok(());
        }
        // Une création acceptée avant l'arrêt : sa prise, rangée au lancement, est retrouvée par son appel ; le
        // tour finit là, son résultat écrit.
        let creation = match (
            ligne
                .en_cours
                .clone()
                .and_then(|e| serde_json::from_value::<Effet>(e).ok()),
            donnees.attente.clone(),
        ) {
            (Some(Effet::Creation { appel, demande, .. }), _) => Some((appel, demande)),
            (_, Some(Attente::Creation { appel, demande })) => Some((appel, demande)),
            _ => None,
        };
        if let Some((appel, demande)) = creation {
            let prises = self
                .services
                .creations
                .prises_de_l_appel(&ligne.conversation, &appel)
                .await;
            if !prises.is_empty() {
                sans_suite(&mut conduite.messages, &appel);
                conduite.repondre_a(&appel, creation::contenu_retrouve(&demande, &prises, false));
                let mut reprise = Reprise::de(&demande, true);
                reprise.faites = prises.len();
                if reprise.faites < reprise.total {
                    conduite.laisser_a_reprendre(&appel, &reprise, None);
                }
                conduite.changer(|d| d.attente = None);
                conduite
                    .finir(
                        EtatTour::Fini,
                        Fin {
                            complet: true,
                            ..Fin::default()
                        },
                    )
                    .await;
                return Ok(());
            }
            conduite.sans_reponse(&appel, &demande);
        }
        // Une question qui attendait l'utilisateur attend encore : le tour reprend à sa réponse.
        if etat == EtatTour::Attente
            && let Some(Attente::SurPrises { appel, .. }) = donnees.attente.clone()
        {
            // La conversation gardée pendant l'attente donnait à son appel ouvert le résultat « resté sans suite »
            // (`closedCalls`) : il part, la réponse de l'utilisateur prend sa place.
            sans_suite(&mut conduite.messages, &appel);
            self.vivants.lock().await.push(vivant);
            tokio::spawn(async move {
                let fin = conduite.reprendre_l_attente(&appel).await;
                conduite.finir_par(fin).await;
            });
            return Ok(());
        }
        // Un accord, ou « Continuer ? », attend encore : la question se remontre, rien d'autre ne se fait.
        if etat == EtatTour::Attente
            && conduite.historique
            && conduite.famille.as_ref().is_none_or(|famille| !famille.lien.renvoye())
            && let Some(attente) = &donnees.attente
            && let Some((question, en_cours)) = reprise::a_remontrer(attente, &conduite.messages)
        {
            let appel = attente.appel().to_string();
            conduite.changer(|d| {
                d.attente = Some(Attente::Accord {
                    appel: appel.clone(),
                    demande: question.clone(),
                    reprise: None,
                });
            });
            self.vivants.lock().await.push(vivant);
            tokio::spawn(async move {
                let fin = conduite.reprendre_l_accord(appel, question, en_cours).await;
                conduite.finir_par(fin).await;
            });
            return Ok(());
        }
        // L'effet commencé : retrouvé s'il a laissé sa trace.
        if let Some(Effet::Avis {
            appel,
            prises,
            changement,
            resultat,
        }) = ligne
            .en_cours
            .clone()
            .and_then(|e| serde_json::from_value::<Effet>(e).ok())
            && conduite.avis_retrouve(&prises, &changement).await
            && conduite.messages.last().is_some_and(|m| {
                m.get("tool_calls")
                    .and_then(Value::as_array)
                    .is_some_and(|appels| appels.iter().any(|a| a["id"] == appel.as_str()))
            })
        {
            conduite.resultat(&appel, resultat);
        }
        conduite.changer(|d| d.attente = None);
        conduite.finir(EtatTour::Interrompu, Fin::default()).await;
        Ok(())
    }
}

impl Conduite {
    /// La fin d'une conduite reprise.
    async fn finir_par(mut self, fin: Result<(), Arret>) {
        let (etat, fin) = self.fin_de(fin);
        self.finir(etat, fin).await;
        let (services, vivants, suivis) = (self.services.clone(), self.vivants.clone(), self.suivis.clone());
        sous_agents::apres_la_fin(services, vivants, suivis, &self.vivant).await;
    }

    /// Une question reprise après un redémarrage : sa réponse écrite, puis le modèle reprend.
    async fn reprendre_l_attente(&mut self, appel: &str) -> Result<(), Arret> {
        let dit = self.reponse_sur_prises().await?;
        self.changer(|d| d.attente = None);
        self.resultat_texte(appel, moodix_core::json::ecrire(&dit));
        self.vue_suivante(EtatTour::Outil).await?;
        self.boucle().await
    }

    /// La réponse de l'utilisateur à une question sur des prises. Une décision sur une proposition qui arrive là (une
    /// carte d'avant restée dans un autre onglet) lui est refusée ; la question attend encore.
    async fn reponse_sur_prises(&mut self) -> Result<Value, Arret> {
        let annulation = self.vivant.annulation.clone();
        // Reprise après un arrêt du serveur, la question attend de nouveau : une étape du tour, depuis là.
        if !self.vivant.etape_ouverte() {
            let (question, appel) = match self.donnees().attente {
                Some(Attente::SurPrises { demande, appel }) => (question_de(&demande).to_string(), appel),
                Some(Attente::Creation { .. } | Attente::Personnage { .. } | Attente::Accord { .. }) | None => {
                    Default::default()
                }
            };
            self.vivant.etape_de_l_appel(Genre::Attend, &question, &appel);
        }
        loop {
            let recue = tokio::select! {
                reponse = self.reponses.recv() => reponse,
                () = annulation.annulee() => None,
            };
            match recue {
                Some(Reponse::SurPrises(dit)) => {
                    self.vivant.etape_finie(None);
                    return Ok(dit);
                }
                Some(Reponse::Decision(decidee)) => {
                    let _ = decidee.retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                }
                Some(Reponse::Personnage { .. } | Reponse::Accord { .. } | Reponse::Revue(_)) => {}
                None => return Err(Arret::Arrete),
            }
        }
    }

    /// Chaque prise a-t-elle l'avis demandé ?
    async fn avis_retrouve(&self, prises: &[Value], changement: &Value) -> bool {
        let session = self.services.session.clone();
        let prises = prises.to_vec();
        let changement = changement.clone();
        self.services
            .base
            .faire(move |connexion| {
                Ok(prises.iter().all(|prise| {
                    let fiche = moodix_store::prises::obtenir(
                        connexion,
                        &session,
                        prise["conversationId"].as_str().unwrap_or_default(),
                        prise["id"].as_str().unwrap_or_default(),
                        false,
                    );
                    let rang = prise["index"].as_u64().unwrap_or(0) as usize;
                    fiche
                        .ok()
                        .and_then(|f| f.get("outputs").and_then(|s| s.get(rang)).cloned())
                        .is_some_and(|sortie| {
                            changement.as_object().is_some_and(|voulu| {
                                voulu.iter().all(|(cle, valeur)| match (cle.as_str(), valeur) {
                                    ("favorite", Value::Bool(false)) => {
                                        sortie.get("favorite") != Some(&Value::Bool(true))
                                    }
                                    (_, Value::Null) => sortie.get(cle).is_none_or(Value::is_null),
                                    _ => sortie.get(cle) == Some(valeur),
                                })
                            })
                        })
                }))
            })
            .await
            .unwrap_or(false)
    }
}
