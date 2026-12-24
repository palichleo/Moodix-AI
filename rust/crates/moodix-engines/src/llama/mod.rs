//! Un llama-server lancé par Moodix (lib/engine.mjs) : celui du chat, et ceux de la dictée et de la voix, chacun
//! le sien. Il se lance avec ses arguments, se dit en train de charger jusqu'à répondre `/health`, s'arrête sans
//! attendre une réponse en cours, et se relance avec plus de modèle sur le processeur quand la mémoire manque.
//!
//! Un modèle de chat trop gros pour la carte s'ouvre : ceux que Moodix compte sont placés d'après leurs tenseurs,
//! les autres laissés à l'ajustement de llama.cpp (`--fit`) avec la marge de Moodix, et c'est dit. Après un manque
//! de mémoire, tout modèle laissé à « toutes les couches » est relancé un cran plus bas, deux fois au plus ; un
//! nombre de couches choisi à la main est suivi tel quel pour un modèle que Moodix ne compte pas.
//!
//! - `start` rend la main dès le programme lancé (l'état dit `loading`) ; le chargement est suivi à part.
//! - `arreter` rend la main quand le programme est fini (et la carte rendue avec lui), un démarrage en cours compris.
//! - Le programme est lié à Moodix (`moodix-machine::processus`) : le serveur mort, il meurt avec lui.

mod arguments;
mod arret;
mod carnet;
pub mod carte;
pub mod choix;
mod comptes;
pub mod constats;
mod debut;
mod devine;
mod devineur;
mod ecoute;
pub mod environnement;
pub mod garde;
mod invites;
mod lecture;
pub mod occupee;
pub mod part;
mod patience;
mod places;
mod porte;
mod reprise;
pub mod retenues;
pub mod sonde;
mod suffisance;
mod veille;
pub mod verifier;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::ExitStatus;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use choix::AMesurer;
use futures_util::future::BoxFuture;
use moodix_core::{Annulation, Code, Probleme};
use moodix_machine::affectation::{Peripheriques, build_cuda, est_un_uuid};
use moodix_machine::processus::{self, Commande, Enfant, Lignes};
use moodix_models::effort::{self, Effort};
use moodix_models::gguf::Disposition;
use moodix_models::leger::{self, Ordinaire, Ou};
use moodix_models::moe::TypeContexte;
use moodix_models::moe::octets_projecteur;
use moodix_models::placement::{MIO, Memoire, Placement, Savoir, marge_de_carte, milliers};
use moodix_models::profils::{self, Architecture, Dense, Lancement as LancementProfil, Profil};
use moodix_models::reglages::{self as reglages_llm, Mtp};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::watch;

pub use arguments::{Entrees, arguments, cle_placee};
pub use arret::Raison;
use carnet::Carnet;
use carte::{EtatCarte, LireCarte, LireMemoire};
use comptes::Comptes;
use constats::{Constats, Note, Suivi};
use debut::Debuts;
pub use debut::Pour;
use devineur::{Devineur, avec_dflash, sait_dflash, tete_mtp};
use environnement::Variables;
use invites::Invites;
use lecture::Facon;
use patience::{Patience, Signes};
use places::EnCours;
use porte::Porte;
use reprise::{Ouvert, Reprise};
use veille::Veille;

use crate::etat::{EtatModele, EtatModeleChat};
use crate::texte::{debut, sans_couleurs};

/// Les lignes du journal gardées pour la page.
const LIGNES_GARDEES: usize = 70;
const LIGNE_MAX: usize = 1500;
/// Un chargement est regardé toutes ces secondes : avance-t-il encore (patience.rs) ?
const REGARD: Duration = Duration::from_secs(10);
/// Et sa place toutes ces secondes : tient-elle encore (veille.rs) ?
const REGARD_DE_LA_PLACE: Duration = Duration::from_secs(1);
/// Un arrêt demandé : le programme a ce temps pour finir de lui-même (Linux et Mac), puis il est tué.
const ARRET_DOUX: Duration = Duration::from_secs(3);
/// Les relances quand la mémoire manque (avec plus de modèle sur le processeur), et quand le port est pris.
const RELANCES_MEMOIRE: u32 = 2;
const RELANCES_PORT: u32 = 2;
/// Les ouvertures arrêtées avant leur fin parce que la place est partie (veille.rs) ; la suivante va au bout.
const ARRETS_AVANT_LA_FIN: u32 = 2;
/// Le réglage « toutes les couches sur la carte » ; un autre nombre a été choisi à la main.
const TOUTES_LES_COUCHES: i64 = 999;
/// La marge que llama.cpp garde de lui-même sur chaque carte (`--fit-target`).
const MARGE_DE_LLAMA: f64 = 1024.0 * MIO;

// Ce que le journal du moteur dit de lui (lu par l'utilisateur dans les journaux de la page).
const DIT_CHARGEMENT: &str = "Chargement des fichiers locaux…";
const DIT_PRET: &str = "Moteur prêt.";
const DIT_REPRISE: &str = "Conversation reprise où elle en était : rien à relire.";
const DIT_MEMOIRE: &str = "Mémoire insuffisante : nouvel essai avec une plus grande part du modèle sur le processeur.";
const DIT_CARTE: &str = "Erreur de la carte graphique : un seul nouvel essai, avec une plus grande marge.";
const DIT_PLACE: &str = "Un autre programme a pris la place pendant l’ouverture : nouvel essai avec celle qui reste, \
                         sans attendre l’échec.";
const DIT_PORT: &str = "Port déjà pris : nouvel essai sur un autre port.";
const DIT_PLUS_DE_PLACE: &str = "La carte avait débordé la dernière fois : une plus grande part en reste libre.";
/// Une carte à qui il reste moins que cette part de sa marge est pleine.
const CARTE_PLEINE: f64 = 0.25;
/// Un moteur tombé : le temps d'apprendre comment, une fois sa connexion coupée.
const CHUTE: Duration = Duration::from_secs(5);
const DIT_CORRIGE: &str =
    "Ce modèle annonce une couche MTP sans ses poids : elle est retirée au lancement. Son fichier reste inchangé.";
const DIT_PAS_CUDA: &str =
    "Ce llama.cpp n’est pas fait pour CUDA : le choix des cartes graphiques ne s’applique pas à lui.";

/// Ce qu'un lancement reçoit : les réglages du modèle, et ce que la dictée ajoute.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lancement {
    pub moteur: String,
    pub modele: String,
    pub projecteur: String,
    pub contexte: u32,
    pub couches_gpu: i64,
    pub threads: Option<u32>,
    pub threads_batch: Option<u32>,
    /// Faux : llama.cpp ne garde pas en mémoire les prompts déjà lus (la dictée : chaque son est neuf).
    pub cache_des_prompts: bool,
    /// Le modèle de chat : trop gros pour la carte, il s'ouvre avec une partie sur le processeur. La dictée et la
    /// voix, elles, comptent sur le refus de la carte pour passer au processeur.
    pub chat: bool,
    /// Ce que l'utilisateur a réglé pour ce modèle : la mémoire de la conversation, les mots devinés.
    pub options: reglages_llm::Options,
}

impl Lancement {
    pub fn depuis(config: &crate::reglages::ConfigLlm) -> Self {
        Lancement {
            moteur: config.engine_path.clone(),
            modele: config.model_path.clone(),
            projecteur: config.projector_path.clone(),
            contexte: config.context_size,
            couches_gpu: i64::from(config.gpu_layers),
            threads: None,
            threads_batch: None,
            cache_des_prompts: true,
            chat: true,
            options: config.options.du_lancement(),
        }
    }
}

/// Complète un build de Moodix à qui manquent ses bibliothèques de carte (`Builds::completer`).
/// Reçoit le build à compléter et le moteur réglé (qui reste celui du chat).
pub type Completer = Arc<dyn Fn(PathBuf, String) -> BoxFuture<'static, Result<(), Probleme>> + Send + Sync>;

/// Les cartes que ce llama-server reçoit, demandées à chaque démarrage (rien : lancé comme avant).
pub type Cartes = Arc<dyn Fn() -> BoxFuture<'static, Option<Peripheriques>> + Send + Sync>;

/// Ce que le moteur demande au monde : remplacé dans les essais.
#[derive(Clone)]
pub struct Options {
    pub cartes: Option<Cartes>,
    pub lire_carte: LireCarte,
    pub lire_memoire: LireMemoire,
    /// Ce qu'un programme a lu depuis son départ (son numéro donné), en octets.
    pub lire_lus: Arc<dyn Fn(u32) -> Option<u64> + Send + Sync>,
    /// Dit à qui écoute que l'état a changé (le fil d'événements).
    pub avertir: Option<Arc<dyn Fn() + Send + Sync>>,
    /// Ce que Moodix tient lui-même sur une carte, et son nom ; rien : un autre programme qui l'occupe n'est jamais dit.
    pub lire_tenue: Option<occupee::LireTenue>,
    /// Où Moodix installe les builds de llama.cpp du chat : le moteur est choisi parmi eux avant chaque lancement
    /// (choix.rs). Rien pour la dictée et la voix, lancées avec le leur.
    pub builds: Option<PathBuf>,
    /// Ce que les moteurs disent d'eux-mêmes (remplacé dans les essais).
    pub sondes: Arc<dyn choix::Sondes>,
    /// Complète un build incomplet ; rien : un build incomplet est refusé, avec sa raison.
    pub completer: Option<Completer>,
    /// Ce que les lancements d'avant ont montré.
    pub constats: Arc<Constats>,
    /// Une carte seule ou plusieurs : ce que cet ordinateur a mesuré.
    pub parts: Arc<part::Parts>,
    /// Une création est-elle en cours ? Rien : jamais.
    pub creation: Option<Arc<dyn Fn() -> bool + Send + Sync>>,
    /// Le dossier de son journal sur le disque ; rien : la page seule le montre.
    pub journaux: Option<PathBuf>,
    /// Le dossier où la conversation attend que le modèle revienne d'une création (reprise.rs), et où le début commun à toutes
    /// est gardé (debut.rs) ; rien : tout est relu.
    pub reprise: Option<PathBuf>,
    /// Dit, juste avant qu'il réponde, que toutes ses places sont vides, sauf celle où cette conversation l'attend.
    pub places_vides: Option<Arc<dyn Fn(Option<u16>) + Send + Sync>>,
    /// « Deviner les mots suivants : Automatique » essaie-t-il la tête MTP (devine.rs) ? Pas aujourd'hui : avec elle,
    /// llama.cpp peut s'arrêter au message qui suit une réponse vide (ggml-org/llama.cpp n° 35474, sans correction au
    /// 22/12/2026). À remettre avec une version corrigée. « Toujours » reste au choix de l'utilisateur. Un fichier DFLASH,
    /// lui, est essayé.
    pub mtp_essaye: bool,
}

impl Options {
    pub fn systeme() -> Self {
        Options {
            cartes: None,
            lire_carte: carte::carte_systeme(),
            lire_memoire: carte::memoire_systeme(),
            lire_lus: Arc::new(processus::lus),
            avertir: None,
            lire_tenue: None,
            builds: None,
            sondes: Arc::new(choix::Systeme),
            completer: None,
            constats: Arc::new(Constats::new(None)),
            parts: Arc::new(part::Parts::new(None)),
            creation: None,
            journaux: None,
            reprise: None,
            places_vides: None,
            mtp_essaye: false,
        }
    }
}

/// Ce que le dernier lancement a mis où, gardé après un arrêt : lu quand une création décide si le modèle doit
/// partir de la carte.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pose {
    pub cle: String,
    pub cartes: Option<Vec<String>>,
    /// Tout le modèle est sur sa carte : par le compte de Moodix, ou, pour un modèle sans profil seul sur une carte de
    /// plusieurs, ses fichiers tenant dans la mémoire libre de sa carte et llama.cpp disant y avoir mis toutes ses
    /// couches.
    pub entier: bool,
    /// Ses experts qui ne tiennent pas sur la carte sont copiés en mémoire vive, à lui seul (`--load-mode none`).
    pub reserve: bool,
    /// Les couches données à la carte (0 : le processeur seul).
    pub couches_gpu: i64,
    /// Ce que pèsent ses fichiers, en octets.
    pub fichiers: u64,
}

/// L'adresse du llama-server prêt, pour lui parler.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Adresse {
    pub base: String,
    pub cle: String,
    pub architecture: Option<Architecture>,
    /// Ce que son gabarit écoute de la réflexion, quand ce n'est pas `enable_thinking`.
    pub effort: Option<Effort>,
}

/// Un démarrage, du premier contrôle au dernier programme fini.
struct Demarrage {
    numero: u64,
    depuis: Instant,
    /// Dit à tout ce démarrage de s'arrêter (le `loadController` d'avant).
    arret: Annulation,
    /// Vrai quand plus rien de ce démarrage ne tourne.
    fini: watch::Receiver<bool>,
}

struct Interieur {
    etat: EtatModele,
    journal: VecDeque<String>,
    carnet: Carnet,
    /// Le lancement en cours, tel que les constats le suivent.
    constat: Suivi,
    /// Le même, quand ses réponses disent s'il lui faut une carte ou plusieurs.
    mesuree: Option<suffisance::Mesuree>,
    /// Comment il lit son fichier, tant qu'il le lit : sa clé dans les constats, et la façon (lecture.rs).
    lecture: Option<(String, Facon)>,
    /// Les lignes écrites depuis le démarrage, celles qui sont sorties du journal comprises.
    ecrites: u64,
    erreur: String,
    vision: bool,
    progression: Option<u8>,
    avis: String,
    /// Celui d'une carte qu'un autre programme occupe : il reste à lire une fois le modèle ouvert.
    carte_occupee: Option<String>,
    contexte_propose: Option<u32>,
    contexte: Option<u32>,
    /// Ce que ce lancement fait de sa conversation ; rien : elle ne peut pas être gardée.
    ouvert: Option<Ouvert>,
    architecture: Option<Architecture>,
    /// Le modèle de chat lancé, et le tirage que ses auteurs lui donnent ; rien pour la dictée et la voix.
    du_chat: Option<(String, Map<String, Value>)>,
    effort: Option<Effort>,
    pose: Option<Pose>,
    adresse: Option<(u16, String)>,
    demarrage: Option<Demarrage>,
    /// Le programme qui tourne (son numéro) et ce qui le tue.
    enfant: Option<(u64, Annulation)>,
    /// Le programme (son numéro) dont la ligne « offloaded N/N layers to GPU » dira que le modèle est entier sur sa
    /// carte.
    entier_si_dit: Option<u64>,
    /// Le programme (son numéro) dont cette même ligne dira qu'une partie du modèle est sur le processeur, quand
    /// personne n'a pu le calculer avant.
    partie_si_dit: Option<u64>,
    /// Le programme (son numéro) arrêté parce que ce qu'il doit encore prendre ne tient plus.
    a_l_etroit: Option<u64>,
    /// Les réponses qu'il peut écrire ensemble (places.rs).
    places: u16,
    /// Le modèle est ouvert d'une façon que son moteur n'essaiera plus s'il en tombe : il devine les mots suivants, ou tient
    /// plusieurs places.
    a_l_essai: bool,
    /// Il en est tombé, une fois prêt ; vrai jusqu'à ce qu'il soit rouvert.
    tombe: bool,
}

pub struct Moteur {
    options: Options,
    interieur: Mutex<Interieur>,
    numeros: AtomicU64,
    /// Les cartes qui suffisent à chaque réglage (suffisance.rs).
    suffisants: Mutex<HashMap<String, Option<suffisance::Groupes>>>,
    /// Les modèles dont le nombre de cartes se mesure, par réglage.
    en_vue: Mutex<HashMap<String, suffisance::EnVue>>,
    /// La dictée et la voix, qui viendront sur ses cartes ; rien : personne.
    invites: OnceLock<Invites>,
    /// La conversation que le modèle laisse quand une création prend sa carte.
    reprise: Option<Reprise>,
    /// Ce que toutes ses conversations lisent d'abord.
    debuts: Option<Arc<Debuts>>,
    client: Result<reqwest::Client, String>,
}

/// Le reste d'un démarrage, passé au suivi du programme.
struct Contexte {
    lancement: Lancement,
    /// Tel qu'il a été demandé, avant le choix de son moteur (`suffisance::reglage`).
    reglage: String,
    modele: String,
    /// Les valeurs du modèle remplacées au lancement (`--override-kv`) ; vide : lancé tel quel.
    remplacement: String,
    /// Celles à essayer si le moteur refuse le modèle tel quel.
    correction: Option<String>,
    profil: Option<Profil>,
    /// Les tenseurs d'après lesquels Moodix compte son placement (`profils::disposition_comptee`).
    compte: Option<Disposition>,
    /// Un modèle de chat que Moodix ne compte pas, laissé à « toutes les couches ».
    dense: Option<Dense>,
    /// Ce que son moteur sait faire des experts en mémoire vive.
    savoir: Savoir,
    /// Son moteur sait garder une conversation sur le disque.
    garde: bool,
    /// Son moteur sait lire un fichier directement du disque, et n'y a pas échoué à ce démarrage.
    directe: bool,
    /// Ses couches (`block_count` de l'en-tête), quand il les dit.
    blocs: Option<u32>,
    /// Ce que son moteur a compté.
    comptes: Comptes,
    /// De quoi deviner les mots suivants, que son moteur sait faire ; rien : toujours lancé sans.
    devineur: Option<Devineur>,
    /// Ce qui est dit de ce démarrage : un moteur choisi à la place de celui réglé, un réglage qui ne peut pas être
    /// suivi.
    avis_moteur: Option<String>,
    projecteur: f64,
    /// Ce que pèsent ses fichiers : chaque morceau du modèle et le projecteur, en octets.
    fichiers: f64,
    variables: Variables,
    arret: Annulation,
    peripheriques: Option<Peripheriques>,
    /// Envoyé (vrai) quand le dernier programme de ce démarrage est fini, ou qu'il ne sera jamais lancé.
    _fin: Fin,
}

struct Fin(watch::Sender<bool>);

impl Drop for Fin {
    fn drop(&mut self) {
        let _ = self.0.send(true);
    }
}

impl Contexte {
    /// Des couches choisies à la main pour le chat : suivies telles quelles, et ce qui ne va pas les nomme.
    fn a_la_main(&self) -> Option<i64> {
        let couches = self.lancement.couches_gpu;
        (self.lancement.chat && self.compte.is_none() && (1..TOUTES_LES_COUCHES).contains(&couches)).then_some(couches)
    }
}

/// Un programme lancé, à suivre.
struct Lance {
    enfant: Enfant,
    id: u64,
    tuer: Annulation,
    depuis: u64,
    lecteurs: Vec<tokio::task::JoinHandle<()>>,
    /// Il devine les mots suivants.
    devine: bool,
    places: u16,
}

fn lire_variable(nom: &str) -> Option<std::ffi::OsString> {
    std::env::var_os(nom)
}

impl Moteur {
    pub fn new(options: Options) -> Arc<Self> {
        let carnet = Carnet::new(options.journaux.clone());
        let reprise = options.reprise.clone().map(Reprise::new);
        let debuts = options.reprise.clone().map(|dossier| Arc::new(Debuts::new(dossier)));
        Arc::new(Moteur {
            options,
            interieur: Mutex::new(Interieur {
                etat: EtatModele::Stopped,
                journal: VecDeque::new(),
                carnet,
                constat: Suivi::default(),
                mesuree: None,
                lecture: None,
                ecrites: 0,
                erreur: String::new(),
                vision: false,
                progression: None,
                avis: String::new(),
                carte_occupee: None,
                contexte_propose: None,
                contexte: None,
                ouvert: None,
                architecture: None,
                du_chat: None,
                effort: None,
                pose: None,
                adresse: None,
                demarrage: None,
                enfant: None,
                entier_si_dit: None,
                partie_si_dit: None,
                a_l_etroit: None,
                places: 1,
                a_l_essai: false,
                tombe: false,
            }),
            numeros: AtomicU64::new(1),
            suffisants: Mutex::default(),
            en_vue: Mutex::default(),
            invites: OnceLock::new(),
            reprise,
            debuts,
            client: moodix_net::client_local().map_err(|probleme| probleme.to_string()),
        })
    }

    fn verrou(&self) -> MutexGuard<'_, Interieur> {
        self.interieur.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn avertir(&self) {
        if let Some(avertir) = &self.options.avertir {
            avertir();
        }
    }

    /// Ce que `/api/status` dit du modèle local (`status()`).
    pub fn etat(&self) -> EtatModeleChat {
        let interieur = self.verrou();
        let la = matches!(interieur.etat, EtatModele::Loading | EtatModele::Ready);
        EtatModeleChat {
            state: interieur.etat,
            vision: interieur.vision,
            busy: false,
            logs: interieur.journal.iter().cloned().collect(),
            error: interieur.erreur.clone(),
            progress: if interieur.etat == EtatModele::Loading {
                interieur.progression
            } else {
                None
            },
            notice: if la { interieur.avis.clone() } else { String::new() },
            carte_occupee: interieur.carte_occupee.clone().filter(|_| la),
            contexte_propose: interieur.contexte_propose.filter(|_| la),
            remote: None,
        }
    }

    pub fn etat_seul(&self) -> EtatModele {
        self.verrou().etat
    }

    /// Combien de réponses le modèle ouvert peut écrire ensemble (places.rs) ; une seule tant qu'il n'est pas prêt.
    pub fn places(&self) -> u16 {
        let interieur = self.verrou();
        if interieur.etat == EtatModele::Ready {
            interieur.places
        } else {
            1
        }
    }

    /// Vient-il de s'arrêter tout seul, prêt, en devinant les mots suivants ou avec plusieurs places ? Il se rouvrira sans :
    /// ce qu'il écrivait est à refaire. Demandé dès que sa connexion est coupée, avant que sa fin soit lue.
    pub async fn tombe_en_devinant(&self) -> bool {
        let fin = Instant::now() + CHUTE;
        loop {
            {
                let interieur = self.verrou();
                let attendue = interieur.a_l_essai && interieur.etat == EtatModele::Ready;
                if interieur.tombe || !attendue || Instant::now() >= fin {
                    return interieur.tombe;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    pub fn erreur(&self) -> String {
        self.verrou().erreur.clone()
    }

    pub fn journal(&self) -> Vec<String> {
        self.verrou().journal.iter().cloned().collect()
    }

    /// Un programme tourne (`engine.child`).
    pub fn tourne(&self) -> bool {
        self.verrou().enfant.is_some()
    }

    /// Le contexte avec lequel le modèle tourne, celui de ses réglages quand il a été lancé.
    pub fn contexte(&self) -> Option<u32> {
        self.verrou().contexte
    }

    pub fn pose(&self) -> Option<Pose> {
        self.verrou().pose.clone()
    }

    /// Où lui parler, une fois prêt.
    pub fn adresse(&self) -> Option<Adresse> {
        let interieur = self.verrou();
        if interieur.etat != EtatModele::Ready {
            return None;
        }
        interieur.adresse.as_ref().map(|(port, cle)| Adresse {
            base: format!("http://127.0.0.1:{port}"),
            cle: cle.clone(),
            architecture: interieur.architecture,
            effort: interieur.effort.clone(),
        })
    }

    /// La température que ses auteurs donnent au modèle `chemin`, quand il est ouvert et que ses réponses la prennent.
    pub fn temperature_du_fichier(&self, chemin: &str) -> Option<f64> {
        let interieur = self.verrou();
        interieur.du_chat.as_ref().filter(|(ouvert, _)| ouvert == chemin)?;
        interieur.effort.as_ref()?.tirage.get("temperature")?.as_f64()
    }

    pub fn client(&self) -> Result<&reqwest::Client, Probleme> {
        self.client.as_ref().map_err(Probleme::interne)
    }

    /// Une ligne (ou plusieurs) du journal du moteur.
    pub fn ecrire(&self, texte: &str) {
        let propre = sans_couleurs(texte);
        let mut interieur = self.verrou();
        for ligne in propre.split('\n').map(|ligne| ligne.trim_end_matches('\r')) {
            if ligne.trim().is_empty() {
                continue;
            }
            let ligne = debut(ligne, LIGNE_MAX);
            interieur.carnet.ecrire(&ligne);
            interieur.journal.push_back(ligne);
            interieur.ecrites += 1;
        }
        while interieur.journal.len() > LIGNES_GARDEES {
            interieur.journal.pop_front();
        }
        // Ses derniers mots peuvent venir après sa fin : une architecture qu'il ne connaît pas est dite quand même.
        if interieur.etat == EtatModele::Error && interieur.enfant.is_none() {
            let lignes: Vec<String> = propre.lines().map(String::from).collect();
            let illisible = profils::modele_illisible(&lignes);
            if !illisible.is_empty() {
                interieur.erreur = illisible;
            }
        }
    }

    /// Démarre le modèle (`start`) : rend la main une fois le programme lancé, ou ce qui l'en empêche.
    pub async fn demarrer(self: &Arc<Self>, lancement: Lancement) -> Result<(), Probleme> {
        let numero = self.numeros.fetch_add(1, Ordering::Relaxed);
        let arret = Annulation::new();
        let (envoi, fini) = watch::channel(false);
        {
            let mut interieur = self.verrou();
            if interieur.enfant.is_some() || matches!(interieur.etat, EtatModele::Loading | EtatModele::Stopping) {
                return Err(Probleme::new(Code::MoteurDejaDemarre));
            }
            interieur.etat = EtatModele::Loading;
            interieur.erreur.clear();
            interieur.journal.clear();
            interieur.vision = false;
            interieur.architecture = None;
            interieur.du_chat = None;
            interieur.effort = None;
            interieur.contexte = None;
            interieur.contexte_propose = None;
            interieur.ouvert = None;
            interieur.places = 1;
            interieur.a_l_essai = false;
            interieur.avis.clear();
            interieur.carte_occupee = None;
            interieur.progression = None;
            interieur.ecrites = 0;
            interieur.pose = None;
            interieur.demarrage = Some(Demarrage {
                numero,
                depuis: Instant::now(),
                arret: arret.clone(),
                fini,
            });
        }
        self.avertir();
        let fin = Fin(envoi);
        let resultat = self.preparer(lancement, arret.clone(), fin).await;
        if let Err(probleme) = &resultat {
            let mut interieur = self.verrou();
            let le_meme = interieur.demarrage.as_ref().is_some_and(|d| d.numero == numero);
            if le_meme && !arret.est_annulee() && !matches!(interieur.etat, EtatModele::Stopping | EtatModele::Stopped)
            {
                interieur.etat = EtatModele::Error;
                interieur.erreur = probleme.texte();
            }
            drop(interieur);
            self.avertir();
        }
        resultat
    }

    async fn preparer(self: &Arc<Self>, mut lancement: Lancement, arret: Annulation, fin: Fin) -> Result<(), Probleme> {
        self.recompter_les_cartes();
        let peripheriques = match &self.options.cartes {
            Some(cartes) => cartes().await,
            None => None,
        };
        let reglage = suffisance::reglage(&lancement);
        if let Some(peripheriques) = peripheriques.as_ref().filter(|p| !p.cpu) {
            self.ouvrir_l_essai(&reglage, peripheriques.cards.len());
        }
        // « Processeur » choisi dans le bloc des cartes : aucune couche sur une carte.
        if peripheriques.as_ref().is_some_and(|p| p.cpu) && lancement.couches_gpu != 0 {
            lancement.couches_gpu = 0;
        }
        verifier::fichier(&lancement.moteur, "Moteur llama-server", false)?;
        if cfg!(windows) && !lancement.moteur.to_ascii_lowercase().ends_with(".exe") {
            return Err(Probleme::new(Code::MoteurExeWindows));
        }
        if !lancement.projecteur.is_empty() {
            verifier::fichier(&lancement.projecteur, "Projecteur de vision", true)?;
            let absolu = |chemin: &str| std::path::absolute(chemin).unwrap_or_else(|_| PathBuf::from(chemin));
            if absolu(&lancement.projecteur) == absolu(&lancement.modele) {
                return Err(Probleme::new(Code::MoteurProjecteurIdentique));
            }
        }
        // Un modèle coupé en plusieurs fichiers : chaque morceau doit être là, et llama.cpp reçoit le premier.
        let morceaux = moodix_models::gguf::morceaux(Path::new(&lancement.modele));
        for (rang, morceau) in morceaux.iter().enumerate() {
            let etiquette = if morceaux.len() > 1 {
                format!("Modèle (partie {} sur {})", rang + 1, morceaux.len())
            } else {
                "Modèle".to_string()
            };
            verifier::fichier(&morceau.to_string_lossy(), &etiquette, true)?;
        }
        let fichiers: f64 = morceaux
            .iter()
            .map(PathBuf::as_path)
            .chain((!lancement.projecteur.is_empty()).then(|| Path::new(&lancement.projecteur)))
            .filter_map(|chemin| std::fs::metadata(chemin).ok())
            .map(|infos| infos.len() as f64)
            .sum();
        let premier = morceaux
            .first()
            .cloned()
            .unwrap_or_else(|| PathBuf::from(&lancement.modele));
        // L'en-tête entier : ce qu'est le modèle, et ce qui peut s'y remplacer.
        let lu = premier.clone();
        let (disposition, discute) = tokio::task::spawn_blocking(move || {
            (
                moodix_models::gguf::disposition(&lu, moodix_models::gguf::LIMITE_DISPOSITION),
                moodix_models::bibliotheque::discute(&lu),
            )
        })
        .await
        .map_err(Probleme::interne)?;
        if lancement.chat {
            discute?;
        }
        let mut correction = disposition.as_ref().and_then(moodix_models::gguf::mtp::remplacement);
        let mut remplacement = String::new();
        // Le llama.cpp qui ouvre ce modèle et voit la carte quand il est prévu pour elle (choix.rs).
        let mut avis_moteur = (lancement.chat && disposition.as_ref().is_some_and(sans_gabarit))
            .then(|| Probleme::new(Code::MoteurSansGabarit).texte());
        let mut choisies = None;
        if let Some(racine) = &self.options.builds {
            let couches = lancement.couches_gpu;
            let variables = move |moteur: &Path| environnement::natif(moteur, couches, &lire_variable);
            // Pendant un téléchargement des bibliothèques d'un build : dit dans le journal et sous le modèle.
            let annoncer = |texte: &str| {
                self.ecrire(texte);
                self.verrou().avis = texte.to_string();
                self.avertir();
            };
            let carte = couches > 0 && peripheriques.as_ref().is_some_and(|p| !p.cpu && !p.cards.is_empty());
            let choisi = choix::choisir(
                &*self.options.sondes,
                &choix::Demande {
                    moteur: Path::new(&lancement.moteur),
                    modele: &premier,
                    architecture: disposition.as_ref().map(|lue| lue.architecture.as_str()),
                    racine,
                    carte,
                    corrigeable: correction.is_some(),
                    variables: &variables,
                    completer: self.options.completer.as_ref(),
                    annoncer: &annoncer,
                },
            )
            .await?;
            for dit in &choisi.dits {
                self.ecrire(dit);
            }
            lancement.moteur = choisi.moteur.to_string_lossy().into_owned();
            avis_moteur = joindre([choisi.avis, avis_moteur]);
            if choisi.corriger {
                remplacement = correction.take().unwrap_or_default();
            }
            choisies = Some(choisi.variables);
        }
        if arret.est_annulee() {
            return Err(Probleme::new(Code::MoteurDemarrageInterrompu));
        }
        let demande = lancement.contexte;
        let modele = premier.to_string_lossy().into_owned();
        let choix = lancement.options.mtp;
        // Des couches choisies à la main ne laissent pas sa place à un essai.
        let devinable = lancement.chat
            && (choix == Mtp::Always || (choix == Mtp::Auto && lancement.couches_gpu == TOUTES_LES_COUCHES));
        let moteur = lancement.moteur.clone();
        let (profil, compte, blocs, tirage, dflash) = tokio::task::spawn_blocking(move || {
            // Un contexte au-delà de ce que le modèle dit accepter est refusé.
            let entete = profils::entete(&premier);
            let accepte = entete.as_ref().and_then(moodix_models::contexte::du_modele);
            moodix_models::contexte::verifier(demande, accepte)?;
            // Ce que son fichier ne dit pas de son tirage, ses auteurs le disent ailleurs.
            let tirage = entete
                .as_ref()
                .map(|entete| {
                    let mut tirage = profils::tirage_conseille(&entete.architecture);
                    tirage.extend(effort::tirage_du_fichier(&entete.metadonnees));
                    tirage
                })
                .unwrap_or_default();
            let blocs = entete.and_then(|entete| {
                let cle = format!("{}.block_count", entete.architecture);
                entete
                    .metadonnees
                    .get(&cle)?
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok())
            });
            let profil = profils::profil(&premier);
            let compte = profils::disposition_comptee(&premier);
            let dflash = devinable.then(|| avec_dflash(&premier, &moteur, demande)).flatten();
            Ok::<_, Probleme>((profil, compte, blocs, tirage, dflash))
        })
        .await
        .map_err(Probleme::interne)??;
        // Le projecteur compte dans le placement de tout modèle du chat, et de ceux que Moodix place lui-même.
        let projecteur = if (lancement.chat || profil.is_some() || compte.is_some()) && !lancement.projecteur.is_empty()
        {
            std::fs::metadata(&lancement.projecteur)
                .map(|infos| infos.len() as f64)
                .unwrap_or(0.0)
        } else {
            0.0
        };
        let mut variables = choisies.unwrap_or_else(|| {
            environnement::natif(Path::new(&lancement.moteur), lancement.couches_gpu, &lire_variable)
        });
        // Les couches et le contexte sont toujours donnés ici : l'ajustement de llama.cpp (« --fit », qui ne change
        // que ce qui n'est pas donné) n'a rien à faire, et mesurait la carte à chaque démarrage. Dit par sa
        // variable, qu'un build sans elle ignore ; celle de l'utilisateur reste.
        environnement::par_defaut(&mut variables, "LLAMA_ARG_FIT", "off", &lire_variable);
        // La dictée ne garde que le prompt de son emplacement : le cache des autres (8 Gio au plus) gardait chaque
        // dictée, quelque 20 Mo chacune.
        if !lancement.cache_des_prompts {
            environnement::par_defaut(&mut variables, "LLAMA_ARG_CACHE_RAM", "0", &lire_variable);
        }
        let backend = environnement::valeur(&variables, "GGML_BACKEND_PATH", &lire_variable)
            .map(|valeur| valeur.to_string_lossy().into_owned());
        let cuda = build_cuda(&lancement.moteur, backend.as_deref()) != Some(false);
        if let Some(peripheriques) = peripheriques.as_ref().filter(|p| !p.env.is_empty()) {
            // `LLAMA_ARG_DEVICE` vaut pour tous les builds ; les variables de CUDA, pour les siens.
            let (de_cuda, a_tous): (Vec<_>, Vec<_>) =
                peripheriques.env.iter().partition(|(nom, _)| nom.starts_with("CUDA_"));
            for (nom, valeur) in a_tous.into_iter().chain(de_cuda.iter().copied().filter(|_| cuda)) {
                environnement::poser(&mut variables, nom, valeur);
            }
            if !cuda && !de_cuda.is_empty() && lancement.couches_gpu > 0 {
                self.ecrire(DIT_PAS_CUDA);
            }
        }
        // La dictée et la voix au processeur, avec le build que le chat fait tourner sur la carte.
        if !lancement.chat && lancement.couches_gpu == 0 {
            environnement::sans_carte(&mut variables);
        }
        if arret.est_annulee() {
            return Err(Probleme::new(Code::MoteurDemarrageInterrompu));
        }
        let version = verifier::moteur(&lancement.moteur, &variables, &arret).await?;
        // Arrêté pendant que le programme disait ce qu'il est : rien n'est lancé derrière l'arrêt.
        if arret.est_annulee() {
            return Err(Probleme::new(Code::MoteurDemarrageInterrompu));
        }
        let trop_ancien = profils::moteur_trop_ancien(profil.as_ref().map(|p| p.architecture), &version);
        if !trop_ancien.is_empty() {
            return Err(Probleme::new(Code::MoteurRefus).avec("raison", trop_ancien));
        }
        let a_ajuster = lancement.chat && lancement.couches_gpu == TOUTES_LES_COUCHES && compte.is_none();
        // Ce que ce moteur sait faire, demandé à lui-même.
        let mtp_voulu = devinable
            && (choix == Mtp::Always
                || (self.options.mtp_essaye && disposition.as_ref().is_some_and(moodix_models::gguf::mtp::present)));
        let sur_carte = lancement.couches_gpu > 0;
        let aide = if mtp_voulu || (sur_carte && (lancement.chat || compte.is_some())) {
            tokio::select! {
                aide = self.options.sondes.aide(Path::new(&lancement.moteur), &variables) => aide,
                () = arret.annulee() => return Err(Probleme::new(Code::MoteurDemarrageInterrompu)),
            }
        } else {
            None
        };
        // Un `LLAMA_ARG_FIT=off` de l'utilisateur reste.
        let coupe = lire_variable("LLAMA_ARG_FIT").is_some_and(|valeur| valeur == "off");
        let dense = a_ajuster.then(|| Dense {
            ajuste: !coupe && aide.as_ref().is_some_and(|aide| aide.connait("--fit")),
            blocs,
        });
        // Le fichier DFLASH d'abord : il ne sert qu'à cela, et ne se mesure que sur une carte.
        let a_un_dflash = dflash.is_some();
        let dflash = dflash.filter(|_| sur_carte && aide.as_deref().is_some_and(sait_dflash));
        let (devineur, sans) = match dflash {
            Some(dflash) => (Some(dflash), None),
            None if mtp_voulu => tete_mtp(disposition.as_ref(), aide.as_deref(), lancement.contexte),
            None => (None, None),
        };
        // Automatique : ce que Moodix essaie de lui-même ne se dit pas.
        let sans = sans.filter(|_| choix == Mtp::Always).map(|code| {
            if code != Code::MoteurMtpAbsent || !a_un_dflash {
                code
            } else if sur_carte {
                Code::MoteurMtpInconnu
            } else {
                Code::MoteurMtpSansPlace
            }
        });
        let avis_moteur = joindre([avis_moteur, sans.map(|code| Probleme::new(code).texte())]);
        let garde = lancement.chat && aide.as_ref().is_some_and(|aide| aide.connait("--slot-save-path"));
        let plusieurs_places = lancement.chat && aide.as_deref().is_some_and(places::sait);
        let directe = lancement.chat
            && aide
                .as_ref()
                .is_some_and(|aide| aide.connait_valeur("--load-mode", leger::DIRECT));
        let savoir = aide.map_or_else(Savoir::default, |aide| {
            // La façon de charger que l'utilisateur a donnée reste. Un Mac n'a qu'une mémoire : sa carte y lit le fichier.
            let allege = cfg!(not(target_os = "macos"))
                && lire_variable("LLAMA_ARG_LOAD_MODE").is_none()
                && aide.connait_valeur("--load-mode", "none");
            Savoir {
                cache: aide.connait("--moe-cache-mib"),
                reserve: cuda && allege,
                allege,
            }
        });
        // Ce que le modèle demande à ses cartes, compté par son moteur ; sinon, nos formules.
        let cartes = peripheriques.as_ref().filter(|p| !p.cpu).map_or(1, |p| p.cards.len());
        let comptes = if lancement.chat && lancement.couches_gpu > 0 && cartes > 0 {
            let mut variables = variables.clone();
            environnement::poser(&mut variables, "LLAMA_ARG_FIT", "on");
            let genres = lancement
                .options
                .kv_cache
                .genre()
                .map_or_else(|| vec![TypeContexte::F16, TypeContexte::Q8_0], |voulu| vec![voulu]);
            let a_compter = AMesurer {
                moteur: Path::new(&lancement.moteur),
                modele: &modele,
                contexte: lancement.contexte,
                places: 1,
                genre: TypeContexte::F16,
                remplacement: &remplacement,
                table: compte
                    .as_ref()
                    .is_some_and(|compte| compte.tenseurs.contains_key("per_layer_token_embd.weight")),
                cartes,
            };
            tokio::select! {
                comptes = Comptes::demander(&*self.options.sondes, a_compter, &genres, plusieurs_places, &variables) => comptes,
                () = arret.annulee() => return Err(Probleme::new(Code::MoteurDemarrageInterrompu)),
            }
        } else {
            Comptes::default()
        };
        let cle = hex::encode(rand::random::<[u8; 24]>());
        {
            let mut interieur = self.verrou();
            interieur.architecture = profil.as_ref().map(|p| p.architecture);
            interieur.du_chat = lancement.chat.then(|| (lancement.modele.clone(), tirage));
            interieur.adresse = Some((0, cle));
        }
        let contexte = Contexte {
            lancement,
            reglage,
            modele,
            remplacement,
            garde,
            directe,
            correction,
            profil,
            compte,
            dense,
            savoir,
            blocs,
            comptes,
            devineur,
            avis_moteur,
            projecteur,
            fichiers,
            variables,
            arret,
            peripheriques,
            _fin: fin,
        };
        let lance = self.lancer(&contexte, 0, true).await?;
        let moteur = self.clone();
        tokio::spawn(async move { moteur.suivre(contexte, lance).await });
        Ok(())
    }

    /// Un lancement de llama-server (`#launch`) ; `essai` : 1 et 2 après un manque de mémoire ; `veiller` : l'arrêter dès que
    /// ce qu'il doit encore prendre ne tient plus.
    async fn lancer(
        self: &Arc<Self>,
        contexte: &Contexte,
        essai: u32,
        veiller: bool,
    ) -> Result<Option<Lance>, Probleme> {
        let lancement = &contexte.lancement;
        let plusieurs = contexte.peripheriques.as_ref().is_some_and(|p| p.several);
        let carte_donnee = contexte.peripheriques.as_ref().and_then(|p| p.card.clone());
        // Un modèle sans profil, seul sur une carte de plusieurs : il sera dit entier si ses fichiers tiennent dans la
        // mémoire libre de sa carte, et que llama.cpp y met toutes ses couches. Sa carte n'est lue que dans ce cas ;
        // un ordinateur d'une carte ne reçoit pas de carte donnée.
        let compte = contexte.profil.is_some() || contexte.compte.is_some();
        let a_verifier = !compte
            && lancement.couches_gpu > 0
            && contexte
                .peripheriques
                .as_ref()
                .is_some_and(|p| !p.cpu && !p.several && p.card.is_some());
        // Un modèle dense laissé à llama.cpp : sa marge dépend de chaque carte.
        let ajustable = contexte.dense.is_some_and(|dense| dense.ajuste);
        let demandees = contexte.peripheriques.as_ref().map(|p| p.cards.clone());
        // Avec et sans les mots devinés, ce sont deux constats.
        let constat = |mtp| {
            json!([
                cle_placee(
                    &lancement.modele,
                    &lancement.projecteur,
                    lancement.contexte,
                    lancement.couches_gpu,
                    demandees.as_deref(),
                ),
                contexte.fichiers,
                lancement.moteur,
                reglages_llm::Options {
                    mtp,
                    ..lancement.options
                },
            ])
            .to_string()
        };
        let (sans, mut avec) = (constat(Mtp::Auto), constat(Mtp::Always));
        let automatique = lancement.options.mtp == Mtp::Auto;
        // Un fichier DFLASH a les siens ; il a fait tomber ce moteur une fois : plus jamais avec lui, à aucun réglage.
        let dflash = contexte
            .devineur
            .as_ref()
            .and_then(|devineur| devineur.dflash.as_deref());
        if let Some(dflash) = dflash {
            avec = json!([avec, dflash]).to_string();
        }
        let refuse = dflash.is_some_and(|dflash| self.options.constats.lire(dflash).refus >= constats::REFUSE);
        let mut sans_lui = (refuse && !automatique).then(|| Probleme::new(Code::MoteurMtpRefuse).texte());
        let (su_sans, su_avec) = (self.options.constats.lire(&sans), self.options.constats.lire(&avec));
        let mut devineur = contexte
            .devineur
            .as_ref()
            .filter(|_| !refuse && (!automatique || devine::voulu(&su_sans, &su_avec)));
        // Une carte qui a débordé la dernière fois garde plus de place libre, avec ce qui devine ou non.
        let en_plus = devineur.map_or(0, |_| su_avec.crans);
        let crans = f64::from(su_sans.crans.max(en_plus));
        let retrait = |totale: f64| crans * marge_de_carte(totale);
        // La carte telle qu'elle est maintenant : ce que le lancement d'avant en prenait est rendu.
        let carte: Option<EtatCarte> =
            if ((compte || ajustable) && lancement.couches_gpu > 0 && !plusieurs) || a_verifier {
                let lue = carte::au_calme(&self.options.lire_carte, std::slice::from_ref(&carte_donnee)).await;
                lue.and_then(|lue| lue.first().copied())
            } else {
                None
            };
        let (mut ordre, mut cartes) =
            if plusieurs && (contexte.compte.is_some() || ajustable) && lancement.couches_gpu > 0 {
                self.cartes_mesurees(contexte.peripheriques.as_ref()).await
            } else {
                (Vec::new(), Vec::new())
            };
        let ram = (self.options.lire_memoire)();
        // `prise` : ce que prend ce qui devine les mots, compté sur la carte de la dernière couche, où llama.cpp met la
        // tête MTP. Un fichier DFLASH, llama.cpp le répartit d'après la place qui reste : jamais plus que cela sur une carte.
        // `liberee` : le rang d'une carte, et ce qu'elle aurait de libre sans les autres programmes.
        let mesurees = cartes.clone();
        // Ses cartes, dans l'ordre où il les voit, et leur nom ; rien : la seule.
        let vues: Vec<(Option<String>, Memoire)> = match carte {
            Some(carte) => vec![(carte_donnee.clone(), carte.memoire())],
            None => ordre.iter().cloned().map(Some).zip(cartes.iter().copied()).collect(),
        };
        let demander = |places: u16, devineur: Option<&Devineur>, liberee: Option<(usize, f64)>| {
            let prise = devineur.map_or(0.0, |devineur| devineur.prise(places));
            let (mut cartes, mut carte) = (mesurees.clone(), carte);
            if let Some((rang, libre)) = liberee {
                if let Some(la_sienne) = cartes.get_mut(rang) {
                    la_sienne.libre = libre;
                } else {
                    carte = carte.map(|seule| EtatCarte { libre, ..seule });
                }
                cartes.sort_by(|a, b| b.libre.total_cmp(&a.libre));
            }
            for carte in &mut cartes {
                carte.libre = (carte.libre - retrait(carte.totale)).max(0.0);
            }
            let demande = LancementProfil {
                carte: carte.map(|c| c.totale),
                carte_libre: carte.map(|c| (c.libre - retrait(c.totale) - prise).max(0.0)),
                ram,
                contexte: places::total(lancement.contexte, places),
                projecteur: contexte.projecteur,
                couches_gpu: lancement.couches_gpu,
                essai,
                plusieurs,
                tete: prise,
                dense: contexte.dense,
                savoir: contexte.savoir,
                mesures: contexte.comptes.a(places),
                conversation: lancement.options.kv_cache.genre(),
            };
            (cartes, demande)
        };
        let placer_sur = |places: u16, devineur: Option<&Devineur>, liberee: Option<(usize, f64)>| {
            let (cartes, demande) = demander(places, devineur, liberee);
            let mut placement = profils::placer(contexte.compte.as_ref(), &cartes, &demande);
            if let Some(derniere) = placement.prises.last_mut() {
                *derniere += demande.tete;
            }
            placement
        };
        let placer = |devineur: Option<&Devineur>| placer_sur(1, devineur, None);
        let mut placement = placer(devineur);
        // Essayés d'eux-mêmes, les mots devinés ne doivent pas se sentir : jamais avec une part du modèle au processeur, où
        // chaque mot mal deviné coûte cher (mesuré le 22/12 sur un mélange d'experts : trois fois plus lent).
        if automatique && devineur.is_some() && !placement.entier {
            (devineur, placement) = (None, placer(None));
        }
        // La conversation et le modèle passent avant eux sur la carte ; avant un fichier DFLASH, le modèle entier.
        let chasse = |placement: &Placement| {
            (
                placement.conversation_en_vive,
                placement.couches_gpu == Some(0),
                dflash.is_some() && !placement.entier,
            )
        };
        if devineur.is_some() && chasse(&placement) != (false, false, false) {
            let sans = placer(None);
            if chasse(&sans) != chasse(&placement) {
                (devineur, placement) = (None, sans);
                sans_lui = Some(Probleme::new(Code::MoteurMtpSansPlace).texte());
            }
        }
        let devine = devineur.is_some();
        let prise = devineur.map_or(0.0, |devineur| devineur.prise(1));
        // Ralenti par un autre programme : le dire, plutôt qu'accuser l'ordinateur ou le modèle.
        let occupee = self
            .options
            .lire_tenue
            .as_ref()
            .filter(|_| lancement.chat)
            .and_then(|tenue| {
                occupee::dire(&vues, tenue, &placement, |rang, libre| {
                    placer_sur(1, devineur, Some((rang, libre)))
                })
            });
        // Ralenti faute de place : le contexte plus petit qui l'éviterait est dit, et seul l'utilisateur l'accepte.
        let propose = {
            let (cartes, demande) = demander(1, devineur, None);
            moodix_models::propose::contexte(contexte.compte.as_ref(), &cartes, &demande).filter(|_| lancement.chat)
        };
        let constat = if devine { avec } else { sans };
        // Ce qui reste encore sur ses cartes devient des places ; une carte qui a débordé garde d'abord la sienne.
        let refusees = self.options.constats.lire(&places::cle(&constat)).refus >= constats::REFUSE;
        let (places, mut placement) = if contexte.comptes.a_plusieurs() && crans == 0.0 && !refusees {
            let logis = self.logis(vues).await;
            places::choisir(placement, &logis, |places| placer_sur(places, devineur, None))
        } else {
            (1, placement)
        };
        // Les cartes qu'il laisse ne reçoivent rien, pas même la place qu'un programme y prend en les ouvrant.
        if let Some(gardees) = placement.cartes {
            ordre.truncate(gardees);
            cartes.truncate(gardees);
        }
        // Les mots devinés d'essai changent la vitesse : elle ne dit alors plus rien des cartes.
        let mesuree = demandees
            .as_ref()
            .filter(|_| essai == 0 && !(devine && automatique))
            .and_then(|cartes| self.mesuree(&contexte.reglage, cartes.len(), &placement));
        let siennes = demandees.clone().map(|mut cartes| {
            cartes.retain(|id| ordre.is_empty() || ordre.contains(id));
            cartes
        });
        let propose_dit = propose.map(|jetons| {
            Probleme::new(Code::MoteurContextePropose)
                .avec("contexte", milliers(f64::from(jetons)))
                .texte()
        });
        let port = port_libre().map_err(Probleme::interne)?;
        // Arrêté pendant que la carte était lue : rien n'est lancé derrière l'arrêt.
        if contexte.arret.est_annulee() {
            return Err(Probleme::new(Code::MoteurDemarrageInterrompu));
        }
        let cle = self
            .verrou()
            .adresse
            .as_ref()
            .map(|(_, cle)| cle.clone())
            .unwrap_or_default();
        let couches = placement.couches_gpu.unwrap_or(lancement.couches_gpu);
        // Un modèle que Moodix compte l'a déjà dans son placement.
        if contexte.compte.is_none() && couches > 0 {
            let vues = if plusieurs {
                cartes.clone()
            } else {
                carte.map(EtatCarte::memoire).into_iter().collect()
            };
            let ordinaire = Ordinaire {
                fichiers: contexte.fichiers,
                mesure: contexte
                    .comptes
                    .a(1)
                    .de(lancement.options.kv_cache.genre().unwrap_or(TypeContexte::F16)),
                ou: if placement.ajuste {
                    Ou::Ajuste {
                        cartes: &vues,
                        marges: f64::from(1 + essai) + crans,
                    }
                } else {
                    Ou::Donne {
                        couches,
                        blocs: contexte.blocs,
                    }
                },
            };
            placement.args.extend(ordinaire.alleger(contexte.savoir, ram, essai));
        }
        // Allégé, son fichier se lit de deux façons : la plus rapide ici (lecture.rs). Relancé avec moins de place, ou privé d'une
        // carte par un autre programme, son temps ne se compare pas : comme avant.
        let comparable = contexte.directe && essai == 0 && placement.cartes.is_none() && occupee.is_none();
        let lecture = leger::mode(&mut placement.args).filter(|_| comparable).map(|mode| {
            let fichiers = contexte.fichiers - contexte.projecteur;
            let cle = json!(["lecture", contexte.modele, fichiers, lancement.moteur]).to_string();
            let facon = self.options.constats.facon_de_lire(&cle);
            if facon != Facon::Cache {
                *mode = leger::DIRECT.into();
            }
            (cle, facon)
        });
        let ouvert = self.ouvert(contexte, &placement, devine);
        if let Some(debuts) = &self.debuts {
            debuts.ouvrir(ouvert.as_ref().map(|ouvert| ouvert.modele.clone()));
        }
        // Des couches choisies à la main : le modèle est entier quand elles y sont toutes et que sa carte les tient.
        let mesure = contexte
            .comptes
            .a(1)
            .de(lancement.options.kv_cache.genre().unwrap_or(TypeContexte::F16));
        let entier_a_la_main = a_verifier
            && !ajustable
            && contexte.blocs.is_some_and(|blocs| couches > i64::from(blocs))
            && mesure.zip(carte).is_some_and(|(mesure, carte)| {
                mesure.total() + octets_projecteur(contexte.projecteur) + prise + marge_de_carte(carte.totale)
                    <= carte.libre
            });
        // Son moteur ne compte pas : la ligne de son journal le dit, quand il l'écrit encore.
        let entier_si_dit = a_verifier
            && mesure.is_none()
            && couches > 0
            && carte.is_some_and(|carte| contexte.fichiers > 0.0 && contexte.fichiers + prise <= carte.libre);
        let mut args = arguments(&Entrees {
            modele: &contexte.modele,
            port,
            cle: &cle,
            contexte: lancement.contexte,
            places,
            une_carte: cartes.len() < 2,
            couches_gpu: couches,
            threads: lancement.threads,
            threads_batch: lancement.threads_batch,
            projecteur: &lancement.projecteur,
            remplacement: &contexte.remplacement,
            placement: &placement,
        });
        args.extend(devineur.iter().flat_map(|devineur| devineur.args.iter().cloned()));
        if let Some(dossier) = self
            .reprise
            .as_ref()
            .filter(|_| ouvert.is_some())
            .and_then(Reprise::dossier)
        {
            args.extend(["--slot-save-path".to_string(), dossier.to_string_lossy().into_owned()]);
        }
        if crans > 0.0 && couches > 0 {
            self.ecrire(DIT_PLUS_DE_PLACE);
        }
        if !contexte.remplacement.is_empty() {
            self.ecrire(DIT_CORRIGE);
        }
        let nom = contexte
            .profil
            .as_ref()
            .map(|profil| profil.architecture.nom().to_string())
            .or_else(|| contexte.compte.as_ref().map(|compte| compte.architecture.clone()))
            .or_else(|| (!placement.dit.is_empty()).then(|| "Modèle".to_string()));
        if let Some(nom) = nom
            && !placement.dit.is_empty()
        {
            self.ecrire(&format!("{nom} : {}.", placement.dit));
        }
        let mut variables = contexte.variables.clone();
        if placement.ajuste {
            environnement::poser(&mut variables, "LLAMA_ARG_FIT", "on");
        }
        // Les cartes dans l'ordre que le placement a compté : la plus libre d'abord.
        if !ordre.is_empty() {
            environnement::poser(&mut variables, "CUDA_VISIBLE_DEVICES", &ordre.join(","));
        }
        // La marge que llama.cpp laisse sur chaque carte, dans cet ordre : celle de Moodix, pas son Gio. Une carte que
        // personne n'a mesurée garde le sien ; celle que l'utilisateur a donnée reste.
        let mut marges: Vec<f64> = Vec::new();
        if ajustable && environnement::valeur(&variables, "LLAMA_ARG_FIT_TARGET", &lire_variable).is_none() {
            let totales: Vec<f64> = if plusieurs {
                cartes.iter().map(|carte| carte.totale).collect()
            } else {
                carte.iter().map(|carte| carte.totale).collect()
            };
            marges = totales.into_iter().map(marge_de_carte).collect();
            // Après un manque de mémoire : une marge double, puis triple.
            if marges.is_empty() && essai > 0 {
                marges.push(MARGE_DE_LLAMA);
            }
            for marge in &mut marges {
                *marge *= f64::from(1 + essai) + crans;
            }
            if !marges.is_empty() {
                environnement::poser(&mut variables, "LLAMA_ARG_FIT_TARGET", &en_mio(&marges));
            }
        }
        // Ce que llama.cpp mettra sur le processeur, pour le dire : il ne l'écrit pas dans son journal ordinaire.
        let prevues = match contexte
            .dense
            .and_then(|dense| dense.blocs)
            .filter(|_| ajustable && !placement.entier)
        {
            Some(blocs) => {
                let mut prevues = variables.clone();
                // Ce qui devine les mots, qu'il ne compte pas non plus, va sur la dernière.
                if let Some(derniere) = marges.last_mut().filter(|_| devine) {
                    *derniere += prise;
                    environnement::poser(&mut prevues, "LLAMA_ARG_FIT_TARGET", &en_mio(&marges));
                }
                // Le projecteur, que seul llama-server compte, va sur la première carte.
                let projecteur_sur_la_carte = !placement.args.iter().any(|a| a == "--no-mmproj-offload");
                if let Some(premiere) = marges.first_mut().filter(|_| projecteur_sur_la_carte) {
                    *premiere += octets_projecteur(contexte.projecteur);
                    environnement::poser(&mut prevues, "LLAMA_ARG_FIT_TARGET", &en_mio(&marges));
                }
                let demande = self.options.sondes.couches_sur_la_carte(
                    Path::new(&lancement.moteur),
                    &contexte.modele,
                    lancement.contexte,
                    &contexte.remplacement,
                    &prevues,
                );
                let mises = tokio::select! {
                    mises = demande => mises,
                    () = contexte.arret.annulee() => return Err(Probleme::new(Code::MoteurDemarrageInterrompu)),
                };
                // Ses couches et celle de sortie ; -1 : toutes.
                let toutes = u64::from(blocs) + 1;
                mises.map(|mises| (u64::try_from(mises).unwrap_or(toutes), toutes))
            }
            None => None,
        };
        // Relancé plus bas sans l'ajustement : ce que Moodix a mis sur le processeur est dit aussi.
        let en_partie = match (prevues, placement.couches_gpu) {
            (Some((mises, toutes)), _) => dire_en_partie(mises, toutes),
            (None, Some(0)) if essai > 0 && contexte.compte.is_none() => {
                Some(Probleme::new(Code::MoteurTropGrosProcesseur).texte())
            }
            (None, Some(mises)) if essai > 0 => contexte
                .dense
                .and_then(|dense| dense.blocs)
                .zip(u64::try_from(mises).ok())
                .and_then(|(blocs, mises)| dire_en_partie(mises, u64::from(blocs) + 1)),
            (None, _) => None,
        };
        let lent = if occupee.is_some() {
            occupee.clone()
        } else {
            joindre([placement.avis.clone(), en_partie])
        };
        let avis = joindre([
            contexte.avis_moteur.clone(),
            sans_lui.clone(),
            lent.clone(),
            propose_dit.clone(),
        ])
        .unwrap_or_default();
        {
            let mut interieur = self.verrou();
            interieur.adresse = Some((port, cle));
            interieur.contexte = Some(lancement.contexte);
            interieur.ouvert = ouvert;
            interieur.pose = Some(Pose {
                cle: cle_placee(
                    &lancement.modele,
                    &lancement.projecteur,
                    lancement.contexte,
                    lancement.couches_gpu,
                    demandees.as_deref(),
                ),
                cartes: siennes.clone(),
                entier: couches > 0 && (placement.entier || entier_a_la_main),
                reserve: couches > 0 && placement.hors.is_some(),
                couches_gpu: couches,
                fichiers: contexte.fichiers as u64,
            });
            interieur.avis.clone_from(&avis);
            interieur.carte_occupee.clone_from(&occupee);
            interieur.contexte_propose = propose;
            interieur.places = places;
            interieur.a_l_essai =
                places > 1 || devineur.is_some_and(|devineur| automatique || devineur.dflash.is_some());
            interieur.constat = Suivi::new(constat);
            interieur.constat.en_cours = EnCours::new(places);
            interieur.constat.sans_une_carte = placement.cartes.is_some();
            interieur.mesuree = mesuree;
            interieur.lecture = lecture;
            interieur.progression = None;
            interieur.entier_si_dit = None;
            interieur.partie_si_dit = None;
            interieur.a_l_etroit = None;
        }
        for avis in [&sans_lui, &lent, &propose_dit].into_iter().flatten() {
            if !avis.is_empty() {
                self.ecrire(avis);
            }
        }
        let depuis = self.verrou().ecrites;
        let mut commande = Commande::new(&lancement.moteur).arguments(&args);
        for (nom, valeur) in &variables {
            commande = commande.variable(nom, valeur);
        }
        let mut enfant = match processus::lancer(commande).await {
            Ok(enfant) => enfant,
            Err(erreur) => {
                let mut interieur = self.verrou();
                interieur.erreur = Probleme::new(Code::MoteurLancementImpossible)
                    .avec("cause", erreur)
                    .texte();
                if interieur.etat != EtatModele::Stopping {
                    interieur.etat = EtatModele::Error;
                }
                interieur.vision = false;
                drop(interieur);
                self.avertir();
                return Ok(None);
            }
        };
        let id = self.numeros.fetch_add(1, Ordering::Relaxed);
        let tuer = Annulation::new();
        {
            let mut interieur = self.verrou();
            interieur.enfant = Some((id, tuer.clone()));
            interieur.entier_si_dit = entier_si_dit.then_some(id);
            interieur.partie_si_dit =
                (ajustable && prevues.is_none() && !placement.entier && occupee.is_none()).then_some(id);
        }
        self.ecrire(DIT_CHARGEMENT);
        let mut lecteurs = Vec::new();
        if let Some(sortie) = enfant.sortie() {
            lecteurs.push(self.lire(sortie, id));
        }
        if let Some(erreurs) = enfant.erreurs() {
            lecteurs.push(self.lire(erreurs, id));
        }
        let moteur = self.clone();
        let (arret, vision) = (contexte.arret.clone(), !lancement.projecteur.is_empty());
        let pret = tuer.clone();
        let (fichier, programme) = (contexte.modele.clone(), lancement.moteur.clone());
        let (chat, a_la_main) = (lancement.chat && couches > 0, contexte.a_la_main().is_some());
        tokio::spawn(async move {
            if moteur.clone().attendre_pret(id, port, arret, pret, vision).await {
                let constat = moteur.verrou().constat.cle.clone();
                moteur.options.constats.ouvert(&constat, &fichier, &programme);
                if chat {
                    moteur.regarder_la_carte(id, siennes, a_la_main).await;
                }
            }
        });
        // Sans le chargement allégé, le fichier est lu à travers la mémoire vive et cette lecture ne se compte pas : rien
        // ne dirait que le modèle a déjà pris la suite. Lu directement du disque, il se compte comme par le cache.
        let lecture_vue = args.iter().any(|arg| arg == "--load-mode");
        if let Some(suite) = placement
            .suite
            .clone()
            .filter(|_| veiller && couches > 0 && lecture_vue)
        {
            let lues = if ordre.is_empty() {
                vec![carte_donnee.clone()]
            } else {
                ordre.into_iter().map(Some).collect()
            };
            let (moteur, pid) = (self.clone(), enfant.pid());
            let tuer = tuer.clone();
            tokio::spawn(async move { moteur.veiller(id, pid, tuer, lues, Veille::new(suite)).await });
        }
        if let (Some(attendu), Some(carte)) = (placement.attendu.filter(|a| *a > 0.0), carte) {
            let moteur = self.clone();
            tokio::spawn(async move { moteur.suivre_chargement(id, carte.prise, attendu, carte_donnee).await });
        }
        self.avertir();
        Ok(Some(Lance {
            enfant,
            id,
            tuer,
            depuis,
            lecteurs,
            devine,
            places,
        }))
    }

    /// La mémoire de chaque carte du modèle, la plus libre d'abord, et l'ordre où llama.cpp doit les voir
    /// (`CUDA_VISIBLE_DEVICES`) ; rien quand une carte ne se lit pas ou ne se nomme pas par son UUID : llama.cpp les
    /// remplit alors lui-même.
    async fn cartes_mesurees(&self, peripheriques: Option<&Peripheriques>) -> (Vec<String>, Vec<Memoire>) {
        let Some(peripheriques) = peripheriques.filter(|p| p.cards.len() > 1) else {
            return (Vec::new(), Vec::new());
        };
        let siennes: Vec<Option<String>> = peripheriques.cards.iter().cloned().map(Some).collect();
        let lues = if peripheriques.cards.iter().all(|id| est_un_uuid(id)) {
            carte::au_calme(&self.options.lire_carte, &siennes).await
        } else {
            None
        };
        let mut lues: Vec<_> = peripheriques
            .cards
            .iter()
            .cloned()
            .zip(lues.unwrap_or_default())
            .collect();
        lues.sort_by(|a, b| b.1.libre.total_cmp(&a.1.libre));
        lues.into_iter().map(|(id, carte)| (id, carte.memoire())).unzip()
    }

    /// Ce que le programme `id` écrit, dans le journal ; lu au fil de l'eau pour ce qu'il dit de ses couches.
    fn lire<R: tokio::io::AsyncRead + Unpin + Send + 'static>(
        self: &Arc<Self>,
        flux: R,
        id: u64,
    ) -> tokio::task::JoinHandle<()> {
        let moteur = self.clone();
        tokio::spawn(async move {
            let mut lignes = Lignes::new(flux);
            while let Ok(Some(ligne)) = lignes.suivante().await {
                moteur.ecrire(&ligne);
                moteur.noter_les_couches(id, &ligne);
                moteur.noter_la_lecture(id, &ligne);
                moteur.noter_la_mesure(id, &ligne);
                if let Some(debuts) = &moteur.debuts {
                    debuts.entendre(&ligne);
                }
            }
        })
    }

    /// La ligne « offloaded N/M layers to GPU » du programme `id`, quand elle est attendue : toutes ses couches sur
    /// sa carte, le modèle y est entier ; il en manque, c'est dit. Lue une fois, pour le programme qui tourne
    /// seulement.
    fn noter_les_couches(&self, id: u64, ligne: &str) {
        let propre = sans_couleurs(ligne);
        let Some((mises, toutes)) = profils::couches_mises(&propre) else {
            return;
        };
        let mut interieur = self.verrou();
        if interieur.enfant.as_ref().is_none_or(|(sien, _)| *sien != id) {
            return;
        }
        if interieur.entier_si_dit == Some(id) {
            interieur.entier_si_dit = None;
            if profils::tout_sur_la_carte(&propre) == Some(true)
                && let Some(pose) = interieur.pose.as_mut()
            {
                pose.entier = true;
            }
        }
        if interieur.partie_si_dit != Some(id) {
            return;
        }
        interieur.partie_si_dit = None;
        let Some(avis) = dire_en_partie(mises, toutes) else {
            return;
        };
        interieur.avis = format!("{} {avis}", interieur.avis).trim_start().to_string();
        drop(interieur);
        self.ecrire(&avis);
        self.avertir();
    }

    /// La ligne du programme `id` qui dit ses poids lus : ce que leur lecture a pris, gardé pour les ouvertures suivantes. Pas à
    /// côté d'une création, qui la ralentit.
    fn noter_la_lecture(&self, id: u64, ligne: &str) {
        let Some(secondes) = lecture::poids_lus(&sans_couleurs(ligne)) else {
            return;
        };
        let mut interieur = self.verrou();
        if interieur.enfant.as_ref().is_none_or(|(sien, _)| *sien != id) {
            return;
        }
        let lecture = interieur.lecture.take();
        drop(interieur);
        if let Some((cle, facon)) = lecture.filter(|_| !self.creation_en_cours()) {
            self.options.constats.fichier_lu(&cle, facon, secondes);
        }
    }

    /// Une vitesse, ou des mots devinés, que le programme `id` vient d'écrire : gardés pour les prochains lancements, quand
    /// ils viennent d'une réponse écrite seule.
    fn noter_la_mesure(&self, id: u64, ligne: &str) {
        let (mesure, commence) = (constats::mesure(ligne), places::commence(ligne));
        let creation = (commence || mesure.is_some()) && self.creation_en_cours();
        let mut interieur = self.verrou();
        if interieur.enfant.as_ref().is_some_and(|(sien, _)| *sien == id) {
            if let Some(mesuree) = interieur.mesuree.as_mut().filter(|_| commence) {
                mesuree.creation = creation;
            }
            let seule = interieur.constat.en_cours.seule(ligne);
            let Some(mesure) = mesure.filter(|_| seule) else { return };
            let note = interieur.constat.noter(mesure);
            let cle = interieur.constat.cle.clone();
            let mesuree = match &note {
                Some(Note::Reponse { passage, .. }) => {
                    let mesuree = interieur
                        .mesuree
                        .as_mut()
                        .and_then(|mesuree| mesuree.avec(passage, creation));
                    mesuree.map(|mesuree| (mesuree, *passage))
                }
                Some(Note::Devines { .. }) | None => None,
            };
            drop(interieur);
            if let Some((mesuree, passage)) = mesuree {
                self.mesurer(&mesuree, passage);
            }
            if let Some(note) = note {
                self.options.constats.garder(&cle, note);
            }
        }
    }

    /// Le modèle est prêt : reste-t-il de la place sur ses cartes ? Sous Windows, une carte NVIDIA pleine ne refuse
    /// rien : son pilote met la suite en mémoire vive, et le modèle devient lent sans que llama.cpp le sache.
    async fn regarder_la_carte(&self, id: u64, cartes: Option<Vec<String>>, a_la_main: bool) {
        let cartes: Vec<Option<String>> = match cartes {
            Some(cartes) if !cartes.is_empty() => cartes.into_iter().map(Some).collect(),
            Some(_) | None => vec![None],
        };
        let mut lues = Vec::new();
        for carte in cartes {
            lues.extend((self.options.lire_carte)(carte).await);
        }
        if lues.is_empty() {
            return;
        }
        let marges = |carte: &EtatCarte| carte.libre / marge_de_carte(carte.totale);
        let deborde = lues.iter().any(|carte| marges(carte) < CARTE_PLEINE);
        let mut interieur = self.verrou();
        if interieur.enfant.as_ref().is_none_or(|(sien, _)| *sien != id) {
            return;
        }
        interieur.constat.deborde = deborde;
        let (constat, places) = (interieur.constat.cle.clone(), interieur.places);
        let avis = deborde.then(|| {
            // Des couches choisies à la main le restent : à l'utilisateur de les baisser.
            Probleme::new(if a_la_main {
                Code::MoteurCartePleineCouches
            } else {
                Code::MoteurCartePleine
            })
            .texte()
        });
        if let Some(avis) = &avis {
            interieur.avis = format!("{} {avis}", interieur.avis).trim_start().to_string();
        }
        drop(interieur);
        let crans = f64::from(self.options.constats.lire(&constat).crans);
        let a_l_aise = lues.iter().all(|carte| marges(carte) >= crans + 2.0);
        if deborde && places > 1 {
            // Ses places s'en vont, dès la première fois : la marge de ce réglage ne bouge pas.
            self.options.constats.refuser(&places::cle(&constat), false);
        } else {
            self.options.constats.carte(&constat, deborde && !a_la_main, a_l_aise);
        }
        if let Some(avis) = avis {
            self.ecrire(&avis);
            self.avertir();
        }
    }

    /// Suit les programmes d'un démarrage jusqu'au dernier : relancé quand la mémoire manque, que le port est pris, ou
    /// que le moteur refuse un modèle dont des valeurs peuvent être remplacées.
    async fn suivre(self: Arc<Self>, mut contexte: Contexte, premier: Option<Lance>) {
        let compte = contexte.compte.is_some();
        // Peut descendre d'un cran : ce que Moodix compte, et un modèle de chat laissé à « toutes les couches ».
        let baissable = compte || contexte.dense.is_some();
        let a_la_main = contexte.a_la_main();
        let (mut essai, mut ports, mut arretes) = (0, 0, 0);
        let mut carte_reessayee = false;
        let mut courant = premier;
        while let Some(mut lance) = courant.take() {
            let fin = tokio::select! {
                fin = lance.enfant.attendre() => fin.ok(),
                () = contexte.arret.annulee() => arreter(&mut lance.enfant).await,
                () = lance.tuer.annulee() => lance.enfant.tuer().await.ok(),
            };
            // Ses derniers mots arrivent parfois un instant après sa fin : lus avant de dire ce qui s'est passé.
            for lecteur in lance.lecteurs.drain(..) {
                let _ = tokio::time::timeout(Duration::from_secs(1), lecteur).await;
            }
            let (manque, port_pris, chargeait, sur_la_carte, refuse, a_l_etroit, erreur_de_carte, lecture) = {
                let mut interieur = self.verrou();
                if interieur.enfant.as_ref().is_none_or(|(id, _)| *id != lance.id) {
                    break;
                }
                interieur.enfant = None;
                let a_l_etroit = interieur.a_l_etroit.take() == Some(lance.id);
                let dites = usize::try_from(interieur.ecrites.saturating_sub(lance.depuis)).unwrap_or(usize::MAX);
                let recentes: Vec<String> = interieur
                    .journal
                    .iter()
                    .skip(interieur.journal.len().saturating_sub(dites))
                    .cloned()
                    .collect();
                (
                    dites > 0 && profils::manque_de_memoire(&recentes),
                    dites > 0 && port_deja_pris(&recentes),
                    interieur.etat == EtatModele::Loading && !contexte.arret.est_annulee(),
                    interieur.pose.as_ref().is_some_and(|pose| pose.couches_gpu > 0),
                    dites > 0 && profils::cause_dite(&recentes).is_some(),
                    a_l_etroit,
                    profils::erreur_de_la_carte(&recentes).filter(|_| dites > 0),
                    interieur.lecture.take(),
                )
            };
            // Il s'est arrêté en lisant son fichier directement du disque : refait aussitôt par le cache, au même endroit. Ce qui
            // l'arrête encore suit son chemin de toujours.
            let directe = lecture.filter(|(_, facon)| *facon != Facon::Cache && !a_l_etroit && !port_pris);
            // Arrêté ici même : ni le modèle ni le moteur n'y sont pour rien.
            if (a_l_etroit || directe.is_some()) && chargeait {
                if a_l_etroit {
                    arretes += 1;
                    self.ecrire(DIT_PLACE);
                }
                if let Some((cle, _)) = directe {
                    contexte.directe = false;
                    // Une mémoire ou une carte qui manque ne dit rien de cette lecture.
                    if !manque && erreur_de_carte.is_none() {
                        self.options.constats.lecture_ratee(&cle);
                    }
                }
                match self.lancer(&contexte, essai, arretes < ARRETS_AVANT_LA_FIN).await {
                    Ok(suivant) => {
                        courant = suivant;
                        continue;
                    }
                    Err(probleme) => {
                        self.echouer(&contexte, &probleme);
                        break;
                    }
                }
            }
            // Arrêté tout seul en s'ouvrant : ce qui était su de ce modèle avec ce moteur est à redemander.
            if chargeait && !manque && !port_pris && erreur_de_carte.is_none() {
                self.options
                    .sondes
                    .oublier(Path::new(&contexte.lancement.moteur), Path::new(&contexte.modele));
            }
            // Rien à descendre quand rien n'était plus sur la carte.
            let relance_memoire = baissable && manque && sur_la_carte && essai < RELANCES_MEMOIRE;
            // Une erreur de la carte ne dit pas sa cause : un seul nouvel essai, un cran plus bas.
            let relance_carte = baissable
                && !manque
                && erreur_de_carte.is_some()
                && sur_la_carte
                && !carte_reessayee
                && essai < RELANCES_MEMOIRE;
            let correction = if refuse && !manque && !port_pris {
                contexte.correction.take()
            } else {
                None
            };
            // Avec plusieurs places, elles cèdent les premières : ni ce qui devine les mots, ni les couches n'y perdent.
            let sans_places = lance.places > 1 && !port_pris && correction.is_none() && !contexte.arret.est_annulee();
            if sans_places {
                contexte.comptes.une_seule();
                let cle = places::cle(&self.verrou().constat.cle);
                self.options.constats.refuser(&cle, manque && chargeait);
            }
            let devinait = lance.devine && !sans_places;
            // Un essai arrêté tout seul : ce moteur et ces réglages s'en souviennent. Un fichier DFLASH, même choisi :
            // ce moteur s'en souvient à tous les réglages. La mémoire qui manque à l'ouverture a droit à un autre essai ; en
            // pleine réponse, non : la réponse se refait, et retomberait.
            let automatique = contexte.lancement.options.mtp == Mtp::Auto;
            let dflash = contexte.devineur.as_ref().and_then(|devineur| devineur.dflash.clone());
            let essai_mtp = devinait && !port_pris && correction.is_none() && (automatique || dflash.is_some());
            let sans_mtp = devinait
                && chargeait
                && (essai_mtp || manque || (refuse && correction.is_none()))
                && contexte.devineur.take().is_some();
            if essai_mtp && !contexte.arret.est_annulee() {
                let cle = self.verrou().constat.cle.clone();
                let manque = manque && chargeait;
                self.options.constats.refuser(&cle, manque);
                if let Some(dflash) = dflash.filter(|_| !manque) {
                    self.options.constats.refuser(&dflash, false);
                }
            }
            if chargeait
                && (sans_places
                    || relance_memoire
                    || relance_carte
                    || sans_mtp
                    || correction.is_some()
                    || (port_pris && ports < RELANCES_PORT))
            {
                if sans_mtp {
                    let avis = Probleme::new(Code::MoteurMtpRefuse).texte();
                    self.ecrire(&avis);
                    let dit = (!automatique).then_some(avis);
                    contexte.avis_moteur = joindre([contexte.avis_moteur.take(), dit]);
                } else if let Some(correction) = correction {
                    contexte.remplacement = correction;
                } else if sans_places {
                    tracing::info!(
                        "Le modèle ne s'ouvre pas avec {} places : rouvert avec une.",
                        lance.places
                    );
                } else if relance_memoire {
                    essai += 1;
                    self.ecrire(DIT_MEMOIRE);
                } else if relance_carte {
                    essai += 1;
                    carte_reessayee = true;
                    self.ecrire(DIT_CARTE);
                } else {
                    ports += 1;
                    self.ecrire(DIT_PORT);
                }
                match self.lancer(&contexte, essai, arretes < ARRETS_AVANT_LA_FIN).await {
                    Ok(suivant) => {
                        courant = suivant;
                        continue;
                    }
                    Err(probleme) => {
                        self.echouer(&contexte, &probleme);
                        break;
                    }
                }
            }
            if chargeait {
                self.rater_l_essai(&contexte.reglage);
            }
            let mut interieur = self.verrou();
            contexte.arret.annuler();
            interieur.vision = false;
            interieur.progression = None;
            if interieur.etat != EtatModele::Stopping {
                interieur.tombe = (essai_mtp || sans_places) && interieur.etat == EtatModele::Ready;
                interieur.etat = EtatModele::Error;
                // Un build qui ne connaît pas l'architecture du modèle (la copie d'Ollama, un ancien llama.cpp) :
                // quoi faire, plutôt qu'un code.
                if interieur.erreur.is_empty() {
                    let journal: Vec<String> = interieur.journal.iter().cloned().collect();
                    interieur.erreur = profils::modele_illisible(&journal);
                }
                if manque && interieur.erreur.is_empty() && (compte || sur_la_carte || essai > 0) {
                    // Un modèle que Moodix compte, ou relancé : une partie était déjà sur le processeur. Un autre : la
                    // carte manque de place (un autre programme la tient, ou le modèle est trop gros pour elle).
                    let plusieurs_cartes = contexte
                        .peripheriques
                        .as_ref()
                        .is_some_and(|p| p.several || p.card.is_some());
                    let probleme = match a_la_main {
                        _ if compte || essai > 0 => Probleme::new(Code::MoteurMemoireManque),
                        Some(couches) => Probleme::new(Code::MoteurMemoireCouches).avec("couches", couches),
                        None if plusieurs_cartes => Probleme::new(Code::MoteurMemoireCarteAutre),
                        None => Probleme::new(Code::MoteurMemoireCarte),
                    };
                    interieur.erreur = probleme.texte();
                }
                let fin = fin.map_or_else(|| "code null".to_string(), dire_la_fin);
                if let Some(dit) = erreur_de_carte.filter(|_| interieur.erreur.is_empty() && chargeait && !manque) {
                    interieur.erreur = Probleme::new(Code::MoteurErreurDeCarte)
                        .avec("dit", dit)
                        .avec("fin", &fin)
                        .texte();
                }
                if interieur.erreur.is_empty() && chargeait && !manque {
                    let journal: Vec<String> = interieur.journal.iter().cloned().collect();
                    if let Some(cause) = profils::cause_dite(&journal) {
                        interieur.erreur = profils::modele_illisible_par(&cause);
                    }
                }
                if interieur.erreur.is_empty() {
                    interieur.erreur = Probleme::new(Code::MoteurArrete).avec("fin", fin).texte();
                }
            }
            break;
        }
        drop(contexte);
        self.avertir();
    }

    /// Un nouvel essai qui n'a pas pu être lancé : pourquoi, sauf quand l'utilisateur a tout arrêté.
    fn echouer(&self, contexte: &Contexte, probleme: &Probleme) {
        let mut interieur = self.verrou();
        if !contexte.arret.est_annulee() && interieur.etat == EtatModele::Loading {
            interieur.etat = EtatModele::Error;
            interieur.erreur = probleme.texte();
        }
    }

    /// Le programme `id` s'ouvre encore.
    fn s_ouvre(&self, id: u64) -> bool {
        let interieur = self.verrou();
        interieur.etat == EtatModele::Loading && interieur.enfant.as_ref().is_some_and(|(sien, _)| *sien == id)
    }

    /// Regarde chaque seconde la place des cartes et de la mémoire vive pendant que le programme `id` lit ses poids, et
    /// l'arrête quand la suite ne peut plus tenir (veille.rs).
    async fn veiller(
        self: Arc<Self>,
        id: u64,
        pid: u32,
        tuer: Annulation,
        cartes: Vec<Option<String>>,
        mut veille: Veille,
    ) {
        while self.s_ouvre(id) {
            tokio::time::sleep(REGARD_DE_LA_PLACE).await;
            let lire_lus = self.options.lire_lus.clone();
            let Ok(Some(lus)) = tokio::task::spawn_blocking(move || lire_lus(pid)).await else {
                return;
            };
            if veille.finie(lus as f64) {
                return;
            }
            let lues = cartes.iter().map(|carte| (self.options.lire_carte)(carte.clone()));
            let libres: Vec<Option<f64>> = futures_util::future::join_all(lues)
                .await
                .into_iter()
                .map(|carte| carte.map(|carte| carte.libre))
                .collect();
            let vive = (self.options.lire_memoire)().libre;
            if veille.arreter(lus as f64, &libres, vive) && self.s_ouvre(id) {
                self.verrou().a_l_etroit = Some(id);
                tuer.annuler();
                return;
            }
        }
    }

    /// Ce qu'un chargement fait bouger, tel qu'il est maintenant.
    async fn signes(&self) -> Signes {
        let carte = {
            let interieur = self.verrou();
            let cartes = interieur.pose.as_ref().and_then(|pose| pose.cartes.as_ref());
            cartes.and_then(|cartes| cartes.first().cloned())
        };
        let carte = (self.options.lire_carte)(carte).await;
        Signes {
            lignes: self.verrou().ecrites,
            vive: (self.options.lire_memoire)().libre,
            carte: carte.map_or(0.0, |carte| carte.prise),
        }
    }

    /// Les moteurs dont un modèle encore là se sert.
    pub fn moteurs_utiles(&self) -> Vec<String> {
        self.options.constats.moteurs_utiles()
    }

    /// Attend que le modèle réponde (`waitForReady`), tant que son chargement avance : vrai quand il répond.
    async fn attendre_pret(
        self: Arc<Self>,
        id: u64,
        port: u16,
        arret: Annulation,
        tuer: Annulation,
        vision: bool,
    ) -> bool {
        let mut regard = Instant::now() + REGARD;
        let mut patience: Option<Patience> = None;
        let adresse = format!("http://127.0.0.1:{port}/health");
        let le_meme = |moteur: &Moteur| moteur.verrou().enfant.as_ref().is_some_and(|(sien, _)| *sien == id);
        while !arret.est_annulee() && le_meme(&self) {
            let cle = self
                .verrou()
                .adresse
                .as_ref()
                .map(|(_, cle)| cle.clone())
                .unwrap_or_default();
            let Ok(client) = self.client() else {
                break;
            };
            let demande = client
                .get(&adresse)
                .bearer_auth(cle)
                .timeout(Duration::from_secs(2))
                .send();
            let pret = tokio::select! {
                reponse = demande => match reponse {
                    Ok(reponse) if reponse.status().is_success() => crate::lire_json(reponse)
                        .await
                        .is_ok_and(|corps| corps.get("status").and_then(Value::as_str) == Some("ok")),
                    // Le port n'écoute pas encore pendant le chargement.
                    Ok(_) | Err(_) => false,
                },
                () = arret.annulee() => return false,
            };
            if pret {
                let sa_place = self.reprise.as_ref().and_then(Reprise::place_gardee);
                let reprise = self.rendre_la_conversation(&arret).await;
                // (Rendue à une autre place, la 0, celui qui la tenait ne la reconnaîtrait pas.)
                let rendue = sa_place.filter(|place| reprise && *place < self.verrou().places);
                if let (Some(debuts), Some(porte)) = (&self.debuts, self.porte()) {
                    let prise = reprise.then(|| rendue.unwrap_or(0));
                    debuts.au_depart(&porte, prise, self.lecture(), &arret).await;
                }
                let effort = self.ecouter(&arret).await;
                let mut interieur = self.verrou();
                if arret.est_annulee() || interieur.enfant.as_ref().is_none_or(|(sien, _)| *sien != id) {
                    return false;
                }
                if let Some(vides) = &self.options.places_vides {
                    vides(rendue);
                }
                interieur.etat = EtatModele::Ready;
                interieur.tombe = false;
                interieur.effort = effort;
                interieur.vision = vision;
                drop(interieur);
                if reprise {
                    self.ecrire(DIT_REPRISE);
                }
                self.ecrire(DIT_PRET);
                self.avertir();
                self.dire_le_debut_qui_manque();
                return true;
            }
            let maintenant = Instant::now();
            let bloque = if maintenant < regard {
                false
            } else {
                regard = maintenant + REGARD;
                let signes = self.signes().await;
                !patience
                    .get_or_insert_with(|| Patience::new(maintenant, signes))
                    .encore(maintenant, signes)
            };
            if bloque {
                let mut interieur = self.verrou();
                if arret.est_annulee() || interieur.enfant.as_ref().is_none_or(|(sien, _)| *sien != id) {
                    return false;
                }
                interieur.erreur = Probleme::new(Code::MoteurChargementTropLong).texte();
                interieur.etat = EtatModele::Error;
                drop(interieur);
                tuer.annuler();
                self.avertir();
                return false;
            }
            tokio::select! {
                () = tokio::time::sleep(Duration::from_millis(500)) => {}
                () = arret.annulee() => return false,
            }
        }
        false
    }

    /// Où en est le chargement d'un modèle dont le placement dit ce qu'il prend sur la carte : ce que la carte tient
    /// de plus qu'avant le lancement, sur ce qui est attendu, demandé chaque seconde jusqu'à ce qu'il soit prêt.
    async fn suivre_chargement(self: Arc<Self>, id: u64, avant: f64, attendu: f64, carte: Option<String>) {
        while self.s_ouvre(id) {
            let lue = (self.options.lire_carte)(carte.clone()).await;
            if !self.s_ouvre(id) {
                break;
            }
            if let Some(lue) = lue {
                let part = (((lue.prise - avant) / attendu) * 100.0).round().min(99.0);
                let mut interieur = self.verrou();
                // Jamais en arrière : un autre programme rend parfois de la carte pendant le chargement.
                let avant = f64::from(interieur.progression.unwrap_or(0));
                interieur.progression = Some(part.max(avant).clamp(0.0, 99.0) as u8);
                drop(interieur);
                self.avertir();
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        let mut interieur = self.verrou();
        if interieur.enfant.as_ref().is_none_or(|(sien, _)| *sien == id) {
            interieur.progression = None;
        }
    }

    /// Laisse la carte à une création. Ce que le modèle a lu à la place `garder` est gardé pour son retour quand il y gagne
    /// (reprise.rs) ; rien : l'utilisateur ne garde pas ses conversations.
    pub async fn ceder(&self, garder: Option<u16>) {
        let etait_pret = self.etat_seul() == EtatModele::Ready;
        let gardee = match garder.filter(|_| etait_pret) {
            Some(place) => self.garder_la_conversation(place).await,
            None => false,
        };
        self.arreter_pour(Raison::Creation).await;
        if etait_pret && !gardee {
            self.oublier_la_reprise();
        }
    }

    /// La conversation gardée pour le retour du modèle n'est plus sur le disque.
    pub fn oublier_la_reprise(&self) {
        if let Some(reprise) = &self.reprise {
            reprise.oublier();
        }
    }

    /// Elle, et tout ce que l'utilisateur a écrit : les débuts où sont ses consignes.
    pub fn oublier_la_conversation(&self) {
        self.oublier_la_reprise();
        if let Some(debuts) = &self.debuts {
            debuts.oublier_les_consignes();
        }
    }

    /// À appeler avant d'envoyer `corps` à cette place : vide, elle reçoit le début que le modèle a déjà lu (debut.rs).
    pub async fn preparer_la_place(&self, place: u16, corps: &Value, pour: Pour, arret: &Annulation) {
        if let (Some(debuts), Some(porte)) = (&self.debuts, self.porte()) {
            let lecture = self.lecture();
            debuts.preparer(&porte, place, corps, pour, lecture, arret).await;
        }
    }

    /// À appeler dès qu'il répond : un début manque peut-être.
    pub fn dire_le_debut_qui_manque(&self) {
        if let Some(debuts) = &self.debuts {
            debuts.dire_ce_qui_manque();
        }
    }

    /// Attend qu'un début soit à lire, pour `lire_le_debut`.
    pub async fn debut_voulu(&self) {
        match &self.debuts {
            Some(debuts) => debuts.voulu().await,
            None => std::future::pending().await,
        }
    }

    /// Lit d'avance, à cette place vide, le début qui manque, et le garde ; à lâcher dès que quelqu'un lui demande autre chose.
    pub async fn lire_le_debut(&self, place: u16) {
        let (par_jeton, ferme) = {
            let interieur = self.verrou();
            let par_jeton = interieur.ouvert.as_ref().map(|ouvert| ouvert.par_jeton);
            let ferme = interieur.demarrage.as_ref().map(|demarrage| demarrage.arret.clone());
            (par_jeton, ferme)
        };
        let (Some(debuts), Some(porte), Some(par_jeton), Some(ferme)) = (&self.debuts, self.porte(), par_jeton, ferme)
        else {
            return;
        };
        tokio::select! {
            () = debuts.lire(&porte, place, self.lecture(), par_jeton) => {}
            () = ferme.annulee() => {}
        }
    }

    /// De quoi parler au programme lancé.
    fn porte(&self) -> Option<Porte> {
        let (port, cle) = self.verrou().adresse.clone()?;
        let client = self.client().ok()?.clone();
        Some(Porte { client, port, cle })
    }

    /// Les jetons qu'il lit par seconde, au mieux de ce qu'il a montré.
    fn lecture(&self) -> Option<f64> {
        let (constat, vue) = {
            let interieur = self.verrou();
            (interieur.constat.cle.clone(), interieur.constat.lecture)
        };
        reprise::lecture(&self.options.constats.lire(&constat).reponses, vue)
    }

    /// Ce que ce lancement fera de sa conversation, d'après ce que son moteur sait garder et ce qu'elle pèse.
    fn ouvert(&self, contexte: &Contexte, placement: &Placement, devine: bool) -> Option<Ouvert> {
        self.reprise.as_ref().filter(|_| contexte.garde)?;
        let lancement = &contexte.lancement;
        let jetons = f64::from(lancement.contexte);
        let genre = [TypeContexte::Q8_0, TypeContexte::Q4_0]
            .into_iter()
            .find(|genre| placement.args.iter().any(|arg| arg == genre.nom()))
            .unwrap_or(TypeContexte::F16);
        let mesure = contexte.comptes.a(1).de(genre);
        let mesure = mesure.or_else(|| moodix_models::moe::estimer(contexte.compte.as_ref()?, jetons, genre))?;
        // Le même fichier au même endroit : un modèle ou un moteur remplacé ne reprend rien.
        let fichier = |chemin: &str| {
            let infos = std::fs::metadata(chemin).ok();
            infos.map(|infos| (infos.len(), infos.modified().ok()))
        };
        let distinguer = |lancement: &Lancement| {
            format!(
                "{lancement:?} {} {} {:?} {:?}",
                contexte.remplacement,
                genre.nom(),
                fichier(&contexte.modele),
                fichier(&lancement.moteur)
            )
        };
        // Un début vaut à toutes les tailles de contexte ; pas quand ce qui devine les mots n'en a pas lu autant.
        let sans_contexte = Lancement {
            contexte: 0,
            ..lancement.clone()
        };
        let modele = Sha256::digest(format!("{} {devine}", distinguer(&sans_contexte)));
        Some(Ouvert {
            cle: distinguer(lancement),
            modele: hex::encode(&modele[..8]),
            par_jeton: mesure.contexte / jetons,
        })
    }

    async fn garder_la_conversation(&self, place: u16) -> bool {
        let ouvert = self.verrou().ouvert.clone();
        let (Some(reprise), Some(ouvert), Some(porte), Some(lecture)) =
            (&self.reprise, ouvert, self.porte(), self.lecture())
        else {
            return false;
        };
        reprise.garder(&porte, place, &ouvert, lecture).await
    }

    /// Avant d'être dit prêt, le modèle qui revient d'une création reprend sa conversation.
    async fn rendre_la_conversation(&self, arret: &Annulation) -> bool {
        let (ouvert, places) = {
            let interieur = self.verrou();
            (interieur.ouvert.clone(), interieur.places)
        };
        let (Some(reprise), Some(porte)) = (&self.reprise, self.porte()) else {
            return false;
        };
        reprise.rendre(&porte, places, ouvert.as_ref(), arret).await
    }

    /// Ce que le gabarit du modèle de chat écoute de la réflexion (ecoute.rs), demandé avant sa première réponse.
    async fn ecouter(&self, arret: &Annulation) -> Option<Effort> {
        let tirage = self.verrou().du_chat.clone()?.1;
        let porte = self.porte()?;
        tokio::select! {
            effort = porte.effort(tirage) => effort,
            () = arret.annulee() => None,
        }
    }

    /// Arrête le modèle (`stop`) : la réponse en cours est coupée, le démarrage en cours aussi ; rend la main quand
    /// plus rien de lui ne tourne.
    pub async fn arreter(&self) {
        self.arreter_pour(Raison::Demande).await;
    }

    /// Le même, pour cette raison : elle s'écrit dans son journal.
    pub async fn arreter_pour(&self, raison: Raison) {
        let (fini, dit) = {
            let mut interieur = self.verrou();
            interieur.vision = false;
            let depuis = interieur.demarrage.as_ref().map(|demarrage| demarrage.depuis.elapsed());
            let dit = match interieur.etat {
                EtatModele::Loading => Some(arret::dire(raison, Some(depuis.unwrap_or_default()))),
                EtatModele::Ready => Some(arret::dire(raison, None)),
                EtatModele::Stopped | EtatModele::Stopping | EtatModele::Error => None,
            };
            let en_cours = interieur
                .demarrage
                .as_ref()
                .filter(|demarrage| !*demarrage.fini.borrow())
                .map(|demarrage| {
                    demarrage.arret.annuler();
                    (demarrage.numero, demarrage.fini.clone())
                });
            let fini = match en_cours {
                None => {
                    interieur.etat = EtatModele::Stopped;
                    interieur.erreur.clear();
                    None
                }
                Some(fini) => {
                    interieur.etat = EtatModele::Stopping;
                    Some(fini)
                }
            };
            (fini, dit)
        };
        if let Some(dit) = dit {
            self.ecrire(&dit);
        }
        self.avertir();
        if let Some((numero, mut fini)) = fini {
            let _ = fini.wait_for(|fini| *fini).await;
            let mut interieur = self.verrou();
            // Un autre arrêt attendait le même programme, et le modèle suivant s'ouvre déjà : celui-là reste.
            if interieur.demarrage.as_ref().is_some_and(|d| d.numero != numero) {
                return;
            }
            interieur.etat = EtatModele::Stopped;
            interieur.erreur.clear();
            interieur.progression = None;
            drop(interieur);
            self.avertir();
        }
    }
}

/// Des phrases à la suite ; rien quand aucune n'est dite.
fn joindre<const N: usize>(phrases: [Option<String>; N]) -> Option<String> {
    phrases
        .into_iter()
        .flatten()
        .filter(|phrase| !phrase.is_empty())
        .reduce(|une, autre| format!("{une} {autre}"))
}

/// Le modèle a un vocabulaire, mais ne dit pas comment une conversation s'y écrit.
fn sans_gabarit(disposition: &Disposition) -> bool {
    let dit = |cle: &str| disposition.metadonnees.contains_key(cle);
    dit("tokenizer.ggml.model") && !dit("tokenizer.chat_template")
}

/// Des marges en Mio, une par carte, telles que `LLAMA_ARG_FIT_TARGET` les prend.
fn en_mio(marges: &[f64]) -> String {
    let mio: Vec<String> = marges.iter().map(|marge| format!("{:.0}", marge / MIO)).collect();
    mio.join(",")
}

/// Ce que l'utilisateur apprend quand des couches sont sur le processeur ; rien quand toutes sont sur la carte.
fn dire_en_partie(mises: u64, toutes: u64) -> Option<String> {
    (mises < toutes).then(|| {
        Probleme::new(Code::MoteurEnPartieSurLeProcesseur)
            .avec("processeur", toutes - mises)
            .avec("toutes", toutes)
            .texte()
    })
}

/// Un arrêt demandé : `SIGTERM` puis la force après trois secondes (Linux et Mac) ; Windows n'a pas de signal
/// doux pour un programme sans fenêtre, il est tué aussitôt comme avant.
async fn arreter(enfant: &mut Enfant) -> Option<ExitStatus> {
    if cfg!(windows) {
        enfant.tuer().await.ok()
    } else {
        enfant.arreter(ARRET_DOUX).await.ok()
    }
}

/// Ce que Node disait d'une fin : le signal (Linux et Mac), sinon « code N ».
fn dire_la_fin(fin: ExitStatus) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = fin.signal() {
            return match signal {
                libc_signal::SIGKILL => "SIGKILL".into(),
                libc_signal::SIGTERM => "SIGTERM".into(),
                libc_signal::SIGSEGV => "SIGSEGV".into(),
                libc_signal::SIGABRT => "SIGABRT".into(),
                libc_signal::SIGBUS => "SIGBUS".into(),
                libc_signal::SIGILL => "SIGILL".into(),
                autre => format!("signal {autre}"),
            };
        }
    }
    match fin.code() {
        Some(code) => format!("code {}", code_comme_node(code)),
        None => "code null".into(),
    }
}

/// Les numéros des signaux que la fin dit par leur nom (les mêmes sous Linux et Mac).
#[cfg(unix)]
mod libc_signal {
    pub const SIGILL: i32 = 4;
    pub const SIGABRT: i32 = 6;
    pub const SIGKILL: i32 = 9;
    pub const SIGSEGV: i32 = 11;
    pub const SIGTERM: i32 = 15;
    #[cfg(target_os = "linux")]
    pub const SIGBUS: i32 = 7;
    #[cfg(not(target_os = "linux"))]
    pub const SIGBUS: i32 = 10;
}

/// Sous Windows, Node dit le code de sortie sans signe (3221225477 pour un accès mémoire refusé).
fn code_comme_node(code: i32) -> String {
    if cfg!(windows) {
        (code as u32).to_string()
    } else {
        code.to_string()
    }
}

/// Un port libre de cette machine, à donner à llama-server.
fn port_libre() -> std::io::Result<u16> {
    let ecoute = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    Ok(ecoute.local_addr()?.port())
}

/// llama-server dit-il que son port est déjà pris ?
fn port_deja_pris(lignes: &[String]) -> bool {
    lignes.iter().any(|ligne| {
        let ligne = ligne.to_ascii_lowercase();
        ligne.contains("couldn't bind")
            || ligne.contains("address already in use")
            || ligne.contains("only one usage of each socket address")
    })
}
