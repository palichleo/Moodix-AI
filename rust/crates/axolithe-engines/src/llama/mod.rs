//! Un llama-server lancé par Axolithe (lib/engine.mjs) : celui du chat, et ceux de la dictée et de la voix, chacun
//! le sien. Il se lance avec ses arguments, se dit en train de charger jusqu'à répondre `/health`, s'arrête sans
//! attendre une réponse en cours, et se relance avec plus de modèle sur le processeur quand la mémoire manque.
//!
//! Un modèle de chat trop gros pour la carte s'ouvre : ceux qu'Axolithe compte sont placés d'après leurs tenseurs,
//! les autres laissés à l'ajustement de llama.cpp (`--fit`) avec la marge d'Axolithe, et c'est dit. Après un manque
//! de mémoire, tout modèle laissé à « toutes les couches » est relancé un cran plus bas, deux fois au plus ; un
//! nombre de couches choisi à la main est suivi tel quel pour un modèle qu'Axolithe ne compte pas.
//!
//! - `start` rend la main dès le programme lancé (l'état dit `loading`) ; le chargement est suivi à part.
//! - `arreter` rend la main quand le programme est fini (et la carte rendue avec lui), un démarrage en cours compris.
//! - Le programme est lié à Axolithe (`axolithe-machine::processus`) : le serveur mort, il meurt avec lui.

mod ajustement;
mod arguments;
mod arret;
mod carnet;
pub mod carte;
pub mod choix;
mod comptes;
pub mod constats;
mod consultation;
mod conversation;
mod debut;
mod devine;
mod devineur;
mod ecoute;
pub mod environnement;
pub mod garde;
mod invites;
mod journal;
mod lancement;
mod lecture;
pub mod occupee;
mod options;
mod ouverture;
pub mod part;
mod patience;
mod places;
mod porte;
mod preparation;
mod reprise;
mod reserve;
pub mod retenues;
pub mod sonde;
mod suffisance;
mod suivi;
mod veille;
pub mod verifier;

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Instant;

use axolithe_core::Annulation;
use axolithe_machine::affectation::Peripheriques;
use axolithe_machine::processus::Enfant;
use axolithe_models::effort::Effort;
use axolithe_models::gguf::Disposition;
use axolithe_models::placement::Savoir;
use axolithe_models::profils::{Architecture, Dense, Profil};
use serde_json::{Map, Value};
use tokio::sync::watch;

pub use arguments::{Entrees, arguments, cle_placee};
pub use arret::Raison;
pub use consultation::{Adresse, Pose};
pub use debut::Pour;
pub use options::{Cartes, Completer, Lancement, LireDisque, Options};
pub use reserve::Depart;

use carnet::Carnet;
use comptes::Comptes;
use constats::Suivi;
use debut::Debuts;
use devineur::Devineur;
use environnement::Variables;
use invites::Invites;
use lecture::Facon;
use reprise::{Ouvert, Reprise};
use reserve::Reserve;

use crate::etat::EtatModele;

/// Le réglage « toutes les couches sur la carte » ; un autre nombre a été choisi à la main.
const TOUTES_LES_COUCHES: i64 = 999;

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
    /// Ce que ses places se partagent, compté avant chaque départ.
    reserve: Arc<Reserve>,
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
    /// Les tenseurs d'après lesquels Axolithe compte son placement (`profils::disposition_comptee`).
    compte: Option<Disposition>,
    /// Un modèle de chat qu'Axolithe ne compte pas, laissé à « toutes les couches ».
    dense: Option<Dense>,
    /// Ce que son moteur sait faire des experts en mémoire vive.
    savoir: Savoir,
    /// Son moteur sait garder une conversation sur le disque.
    garde: bool,
    /// Son moteur sait lire un fichier directement du disque, et n'y a pas échoué à ce démarrage.
    directe: bool,
    /// Ses couches (`block_count` de l'en-tête), quand il les dit.
    blocs: Option<u32>,
    /// Son moteur refuse ce modèle avec un contexte en 8 bits : il s'ouvre en 16.
    seize: bool,
    /// Son moteur sait tenir plusieurs places.
    plusieurs_places: bool,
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
        let disque = || options.lire_disque.clone();
        let reprise = options.reprise.clone().map(|dossier| Reprise::new(dossier, disque()));
        let debuts = options.reprise.clone();
        let debuts = debuts.map(|dossier| Arc::new(Debuts::new(dossier, disque())));
        let reserve = Reserve::new(options.lire_memoire.clone(), options.lire_prise.clone());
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
            reserve,
            client: axolithe_net::client_local().map_err(|probleme| probleme.to_string()),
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

    /// La clé que le programme lancé demande ; vide tant qu'il n'y en a pas.
    fn cle_du_programme(&self) -> String {
        self.verrou()
            .adresse
            .as_ref()
            .map(|(_, cle)| cle.clone())
            .unwrap_or_default()
    }
}

impl Interieur {
    /// Le programme `id` est-il celui qui tourne ? Ce qui vient d'un autre ne compte plus.
    fn est_le_sien(&self, id: u64) -> bool {
        self.enfant.as_ref().is_some_and(|(sien, _)| *sien == id)
    }

    /// Une phrase de plus sous le modèle.
    fn ajouter_a_l_avis(&mut self, avis: &str) {
        self.avis = format!("{} {avis}", self.avis).trim_start().to_string();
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
