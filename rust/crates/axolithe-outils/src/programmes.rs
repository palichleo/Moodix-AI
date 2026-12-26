//! Les programmes que l'agent laisse tourner : une commande lancée pour durer (`background`), ou qui a dépassé son délai
//! et continue d'elle-même. Chacun a un numéro dans sa conversation, un fichier où va sa sortie (`journal`), que `read`
//! lit, et une tâche qui le suit jusqu'à sa fin ; elle se dit alors à la conversation.
//!
//! - Ils restent des commandes de l'agent (`processus::agent`) jusqu'à leur dernier souffle : le serveur ne leur répond
//!   pas, ni à ce qu'ils ont lancé.
//! - Rien ne leur survit, et ils ne survivent pas à Axolithe : la tâche tient l'`Enfant`, que le système tue avec le serveur.
//! - Un programme est fini quand sa commande l'est : ce qu'elle avait lancé s'arrête avec elle.
//! - `PLACES` à la fois. Un programme bavard est lu à un débit borné, et n'écrit qu'un peu sur le disque.
//! - Ce que la page et la base en savent passe par un `Carnet`, que le serveur donne.

mod adresse;
pub mod arreter;
mod epure;
mod journal;
pub(crate) mod textes;

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use axolithe_core::{Annulation, Probleme};
use axolithe_machine::processus::{Enfant, agent};
use futures_util::future::{BoxFuture, join_all};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, watch};
use tokio::task::JoinHandle;

use crate::commande::flux::{Ecrit, Tampon};
use crate::outil::Echec;
use crate::taille::coupure_apres;
use crate::workspace::{est_dans, plus_proche_reel};
use epure::Epure;
use journal::Journal;
pub use textes::{A_DIRE, avis_de_fin, dernieres_lignes};

/// Le modèle peut-il laisser tourner un programme ? Jamais là où le serveur ne reconnaît pas leurs demandes : une commande
/// s'y arrête au bout de son délai.
pub const OFFERTS: bool = agent::RECONNUES;
/// Les programmes qui tournent à la fois, toutes conversations comprises.
pub const PLACES: usize = 8;
/// Les programmes finis dont la commande reste connue, au plus.
const FINIS_CONNUS: usize = 64;
/// Le temps où Axolithe regarde un programme avant de rendre la main au modèle : une erreur immédiate se voit là. Une erreur
/// plus tardive se dit comme toute fin.
const OBSERVATION: Duration = Duration::from_secs(5);
/// Son adresse annoncée, il n'y a plus que cela à attendre.
const APRES_L_ADRESSE: Duration = Duration::from_secs(1);
/// Le temps entre deux regards sur ce qu'il écrit : pendant l'observation, ensuite, puis une fois très bavard.
const PAS_OBSERVE: Duration = Duration::from_millis(200);
const PAS: Duration = Duration::from_secs(1);
const PAS_BAVARD: Duration = Duration::from_secs(10);
const BAVARD: u64 = 100 * 1024 * 1024;
/// Entre deux nouvelles de sa dernière ligne.
const NOUVELLE: Duration = Duration::from_secs(1);
/// La fin de sa sortie gardée en mémoire, pour qui la regarde.
pub const FIN_GARDEE: usize = 64 * 1024;
/// Une ligne qui ne finit pas n'est pas gardée plus longue.
const LIGNE_MAX: usize = 4096;
/// Sa dernière ligne, dite au plus sur tant de signes.
const DERNIERE_MAX: usize = 300;
/// Après sa fin, le temps laissé à la lecture de ses dernières lignes.
const DERNIERES_LIGNES: Duration = Duration::from_secs(2);
/// Le temps qu'un programme a pour s'arrêter de lui-même (finir le film qu'il écrit) ; ensuite, il est coupé.
const ARRET_DOUX: Duration = Duration::from_secs(3);
/// Le temps qu'un arrêt attend, au plus.
const ARRET_MAX: Duration = if cfg!(test) {
    Duration::from_millis(50)
} else {
    Duration::from_secs(15)
};
/// Axolithe se ferme : un peu moins pour chacun, et jamais plus que cela pour tous ; ce qui reste s'arrête net avec lui.
const ARRET_DOUX_EN_FERMANT: Duration = Duration::from_secs(2);
const FERMETURE_MAX: Duration = Duration::from_secs(3);

/// Pourquoi un programme a été arrêté.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cause {
    Utilisateur,
    Modele,
    /// Axolithe fermé, redémarré, mis à jour ou planté.
    Axolithe,
    /// Sa conversation, supprimée.
    Conversation,
}

impl Cause {
    /// Le temps laissé au programme pour finir.
    fn delai(self) -> Duration {
        match self {
            Cause::Axolithe => ARRET_DOUX_EN_FERMANT,
            Cause::Utilisateur | Cause::Modele | Cause::Conversation => ARRET_DOUX,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Etat {
    EnCours,
    /// De lui-même, avec ce code (inconnu quand le système ne le dit pas).
    Fini(Option<i32>),
    Arrete(Cause),
}

/// Un programme tel qu'on le montre et qu'on le garde.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Vue {
    pub conversation: String,
    pub numero: u32,
    /// La commande exacte.
    pub commande: String,
    pub dossier: String,
    /// Quand il a été lancé, et quand il a fini (`2026-12-24T09:00:00.000Z`).
    pub depuis: String,
    pub fini: Option<String>,
    pub etat: Etat,
    /// Une commande ordinaire qui a dépassé son délai.
    pub automatique: bool,
    /// Sa dernière ligne écrite, coupée.
    pub derniere: String,
    /// L'adresse de cet ordinateur qu'il annonce.
    pub adresse: Option<String>,
}

/// Ce qu'un programme qui commence dit de lui.
#[derive(Debug, Clone)]
pub struct Neuf {
    pub conversation: String,
    pub commande: String,
    pub dossier: String,
    pub depuis: String,
    pub automatique: bool,
}

/// Qui garde les programmes, le dit à la page et à la conversation : le serveur.
pub trait Carnet: Send + Sync {
    /// Un programme commence : son numéro dans sa conversation, jamais redonné, et le fichier où va sa sortie.
    fn commencer<'a>(&'a self, neuf: &'a Neuf) -> BoxFuture<'a, Result<(u32, PathBuf), Probleme>>;
    /// Le dossier des sorties de `conversation`.
    fn dossier(&self, conversation: &str) -> Option<PathBuf>;
    /// Sa dernière ligne ou son adresse a changé ; une fois par seconde au plus.
    fn changer(&self, vue: &Vue);
    /// Il est fini. `avis` : ce que la conversation doit en apprendre ; rien quand le modèle le sait déjà.
    fn finir<'a>(&'a self, vue: &'a Vue, avis: Option<&'a str>) -> BoxFuture<'a, ()>;
}

/// Une partie de la sortie d'un programme, à la demande.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sortie {
    pub texte: String,
    /// Où finit `texte` dans tout ce que le programme a écrit : à redonner pour n'avoir que la suite.
    pub position: u64,
    /// Il manque quelque chose avant `texte`.
    pub coupee: bool,
}

/// L'heure, comme `toISOString`.
fn maintenant() -> String {
    jiff::Timestamp::now().strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn garde<T>(verrou: &Mutex<T>) -> MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Ce qui a été lu d'un programme.
#[derive(Default)]
struct Lu {
    /// Tout ce qu'il a écrit, en octets de texte (et ce qui n'a pas pu être suivi).
    total: u64,
    /// La fin de ce texte, `FIN_GARDEE` au plus, sans trou.
    queue: String,
    /// La ligne qui s'écrit.
    ligne: String,
    derniere: String,
    adresse: Option<(String, Instant)>,
    /// L'appel qui l'a lancé le regarde encore : il dira lui-même sa fin.
    observe: bool,
    fin: Option<(Etat, String)>,
}

impl Lu {
    fn ajouter(&mut self, texte: &str, perdus: u64, port: u16) {
        self.total += perdus + texte.len() as u64;
        if perdus > 0 {
            self.queue.clear();
            self.ligne.clear();
        }
        self.queue.push_str(texte);
        let trop = coupure_apres(&self.queue, self.queue.len().saturating_sub(FIN_GARDEE));
        self.queue.drain(..trop);
        let Some(fin) = texte.rfind('\n').map(|rang| rang + 1) else {
            self.ligne.push_str(texte);
            self.tenir_la_ligne();
            return;
        };
        let entieres = format!("{}{}", self.ligne, &texte[..fin]);
        self.annonce(&entieres, port);
        texte[fin..].clone_into(&mut self.ligne);
        self.tenir_la_ligne();
        if self.ligne.trim().is_empty()
            && let Some(derniere) = entieres.lines().rev().find(|ligne| !ligne.trim().is_empty())
        {
            self.derniere = ligne_dite(derniere);
        }
    }

    /// La ligne qui s'écrit, sa fin seulement si elle ne s'arrête pas.
    fn tenir_la_ligne(&mut self) {
        let trop = coupure_apres(&self.ligne, self.ligne.len().saturating_sub(LIGNE_MAX));
        self.ligne.drain(..trop);
        if !self.ligne.trim().is_empty() {
            self.derniere = ligne_dite(&self.ligne);
        }
    }

    fn annonce(&mut self, texte: &str, port: u16) {
        if self.adresse.is_none() {
            self.adresse = adresse::annoncee(texte, port).map(|adresse| (adresse, Instant::now()));
        }
    }
}

/// Une ligne telle qu'elle se montre : `DERNIERE_MAX` signes au plus.
pub fn ligne_dite(ligne: &str) -> String {
    let ligne = ligne.trim();
    match ligne.char_indices().nth(DERNIERE_MAX) {
        Some((rang, _)) => format!("{}…", &ligne[..rang]),
        None => ligne.to_owned(),
    }
}

/// Un programme qui tourne.
pub struct Programme {
    neuf: Neuf,
    pub numero: u32,
    /// Où va sa sortie.
    pub fichier: PathBuf,
    debut: Instant,
    lu: Mutex<Lu>,
    /// Demandé : la tâche qui le suit l'arrête.
    arret: watch::Sender<Option<Cause>>,
    /// Vrai une fois tout fini : arrêté, sa sortie écrite, sa fin gardée.
    fini: watch::Sender<bool>,
}

impl Programme {
    pub fn vue(&self) -> Vue {
        let lu = garde(&self.lu);
        let (etat, fini) = match &lu.fin {
            Some((etat, fini)) => (*etat, Some(fini.clone())),
            None => (Etat::EnCours, None),
        };
        Vue {
            conversation: self.neuf.conversation.clone(),
            numero: self.numero,
            commande: self.neuf.commande.clone(),
            dossier: self.neuf.dossier.clone(),
            depuis: self.neuf.depuis.clone(),
            fini,
            etat,
            automatique: self.neuf.automatique,
            derniere: lu.derniere.clone(),
            adresse: lu.adresse.as_ref().map(|(adresse, _)| adresse.clone()),
        }
    }

    /// La fin de sa sortie, ou ce qui a été écrit depuis `depuis`.
    pub fn sortie(&self, depuis: Option<u64>) -> Sortie {
        let lu = garde(&self.lu);
        let debut = lu.total - lu.queue.len() as u64;
        let voulu = depuis.unwrap_or(debut).min(lu.total);
        let rang = usize::try_from(voulu.saturating_sub(debut)).unwrap_or(usize::MAX);
        let texte = lu.queue[coupure_apres(&lu.queue, rang)..].to_owned();
        Sortie {
            coupee: voulu < debut || (depuis.is_none() && debut > 0),
            position: lu.total,
            texte,
        }
    }

    /// Depuis quand il tourne ; fini, le temps qu'il a pris n'est connu que de l'avis.
    pub(crate) fn age(&self) -> Duration {
        self.debut.elapsed()
    }

    async fn attendre_la_fin(&self) {
        // L'envoi vit autant que le programme : la seule erreur possible n'arrive pas.
        let _ = self.fini.subscribe().wait_for(|fini| *fini).await;
    }

    /// Demande son arrêt ; la première cause reste.
    fn demander_l_arret(&self, cause: Cause) {
        self.arret.send_if_modified(|demandee| {
            let premiere = demandee.is_none();
            if premiere {
                *demandee = Some(cause);
            }
            premiere
        });
    }

    async fn arreter(&self, cause: Cause) -> Vue {
        self.demander_l_arret(cause);
        if tokio::time::timeout(ARRET_MAX, self.attendre_la_fin()).await.is_err() {
            tracing::warn!("programme {} : arrêté sans que sa fin soit gardée", self.numero);
        }
        self.vue()
    }
}

/// Ce que l'appel qui a lancé un programme a vu de lui.
pub(crate) enum Vu {
    /// Il tourne : sa fin se dira.
    Continue,
    /// Déjà fini : l'appel le dit, et personne d'autre.
    Fini(Etat),
    /// L'utilisateur a arrêté la réponse : le programme aussi.
    Arrete,
}

struct Interieur {
    carnet: Arc<dyn Carnet>,
    places: Arc<Semaphore>,
    vivants: Mutex<Vec<Arc<Programme>>>,
    /// La conversation, le numéro et la commande des derniers finis : un appel peut encore les viser.
    finis: Mutex<VecDeque<(String, u32, String)>>,
    /// Axolithe s'arrête : plus rien ne commence.
    ferme: AtomicBool,
    port: AtomicU16,
}

/// Tous les programmes qui tournent.
#[derive(Clone)]
pub struct Programmes(Arc<Interieur>);

/// Une place parmi `PLACES`, rendue quand le programme finit.
pub(crate) struct Place(#[expect(dead_code, reason = "tenue, jamais lue")] OwnedSemaphorePermit);

/// Une commande partie, à suivre comme programme.
pub(crate) struct Partie {
    pub enfant: Enfant,
    pub ecrit: Ecrit,
    pub lecteurs: [JoinHandle<()>; 2],
    pub debut: Instant,
    /// La page de code de sa console.
    pub page: u32,
}

impl Programmes {
    pub fn new(carnet: Arc<dyn Carnet>) -> Self {
        Self(Arc::new(Interieur {
            carnet,
            places: Arc::new(Semaphore::new(PLACES)),
            vivants: Mutex::default(),
            finis: Mutex::default(),
            ferme: AtomicBool::new(false),
            port: AtomicU16::new(0),
        }))
    }

    /// Le port d'Axolithe : aucun programme ne s'y annonce.
    pub fn port_d_axolithe(&self, port: u16) {
        self.0.port.store(port, Ordering::Relaxed);
    }

    /// Ceux qui tournent, dans l'ordre où ils ont été lancés ; `conversation` : les siens seulement.
    pub fn en_cours(&self, conversation: Option<&str>) -> Vec<Arc<Programme>> {
        garde(&self.0.vivants)
            .iter()
            .filter(|un| conversation.is_none_or(|sienne| un.neuf.conversation == sienne))
            .cloned()
            .collect()
    }

    pub fn trouver(&self, conversation: &str, numero: u32) -> Option<Arc<Programme>> {
        self.en_cours(Some(conversation))
            .into_iter()
            .find(|un| un.numero == numero)
    }

    /// Arrête le programme `numero` de `conversation`, avec tout ce qu'il a lancé, et attend sa fin ; rien s'il ne tourne pas.
    pub async fn arreter(&self, conversation: &str, numero: u32, cause: Cause) -> Option<Vue> {
        let programme = self.trouver(conversation, numero)?;
        Some(programme.arreter(cause).await)
    }

    /// Arrête ceux de `conversation`, ou tous : prévenus ensemble, attendus ensemble.
    pub async fn arreter_ceux_de(&self, conversation: Option<&str>, cause: Cause) {
        let programmes = self.en_cours(conversation);
        join_all(programmes.iter().map(|programme| programme.arreter(cause))).await;
    }

    /// Axolithe s'arrête : plus rien ne commence, tout s'arrête, et la fin de chacun est gardée. Jamais plus de
    /// `FERMETURE_MAX` : une mise à jour ou un redémarrage n'attend pas un programme coincé, que le système tue avec Axolithe.
    pub async fn fermer(&self) {
        self.0.ferme.store(true, Ordering::SeqCst);
        let arrets = self.arreter_ceux_de(None, Cause::Axolithe);
        if tokio::time::timeout(FERMETURE_MAX, arrets).await.is_err() {
            tracing::warn!("des programmes ne sont pas arrêtés : Axolithe se ferme sans les attendre");
        }
    }

    pub fn pour(&self, conversation: &str) -> Acces {
        Acces {
            programmes: self.clone(),
            conversation: conversation.to_owned(),
        }
    }
}

/// Les programmes vus d'une conversation : ce que ses outils reçoivent.
#[derive(Clone)]
pub struct Acces {
    programmes: Programmes,
    conversation: String,
}

impl Acces {
    /// `absolu`, ses liens suivis, est-il parmi les sorties des programmes de cette conversation, ou les tableaux de ses
    /// lectures (`chaque_fichier`), rangés à côté ?
    pub(crate) fn ecrit_dans(&self, absolu: &Path) -> bool {
        let dossier = self.programmes.0.carnet.dossier(&self.conversation);
        dossier.is_some_and(|dossier| {
            [dossier.with_file_name("lectures"), dossier]
                .iter()
                .any(|dossier| est_dans(absolu, &plus_proche_reel(dossier)))
        })
    }

    /// Cette sortie, telle qu'écrite, annonce-t-elle un site ouvert sur cet ordinateur ?
    pub(crate) fn annonce_un_site(&self, octets: &[u8], page: u32) -> bool {
        let port = self.programmes.0.port.load(Ordering::Relaxed);
        adresse::annoncee(&Epure::new(page).lire(octets, true), port).is_some()
    }

    /// Une place pour un programme de plus, ou pourquoi il n'y en a pas.
    pub(crate) fn place(&self) -> Result<Place, Echec> {
        if self.programmes.0.ferme.load(Ordering::SeqCst) {
            return Err(Echec::new(textes::FERME));
        }
        match self.programmes.0.places.clone().try_acquire_owned() {
            Ok(permis) => Ok(Place(permis)),
            Err(_) => Err(Echec(textes::complet(&self.numeros()))),
        }
    }

    /// La commande du programme `numero` de cette conversation, qu'il tourne ou qu'il vienne de finir.
    fn commande(&self, numero: u32) -> Option<String> {
        if let Some(programme) = self.programmes.trouver(&self.conversation, numero) {
            return Some(programme.neuf.commande.clone());
        }
        garde(&self.programmes.0.finis)
            .iter()
            .find(|(conversation, sien, _)| *conversation == self.conversation && *sien == numero)
            .map(|(_, _, commande)| commande.clone())
    }

    /// Les numéros de ceux de cette conversation qui tournent.
    fn numeros(&self) -> Vec<u32> {
        let siens = self.programmes.en_cours(Some(&self.conversation));
        siens.iter().map(|un| un.numero).collect()
    }

    /// Suit `partie` comme un programme. Impossible à garder, elle est rendue avec la raison : à l'appelant de l'arrêter.
    /// `automatique` : elle a dépassé son délai ; sinon, l'appel la regarde encore (`observer`).
    pub(crate) async fn suivre(
        &self,
        place: Place,
        commande: &str,
        dossier: &Path,
        partie: Partie,
        automatique: bool,
    ) -> Result<Arc<Programme>, Box<(Echec, Partie)>> {
        let tout = &self.programmes.0;
        let neuf = Neuf {
            conversation: self.conversation.clone(),
            commande: commande.to_owned(),
            dossier: dossier.display().to_string(),
            depuis: depuis(partie.debut),
            automatique,
        };
        let (numero, fichier) = match tout.carnet.commencer(&neuf).await {
            Ok(garde) => garde,
            Err(probleme) => return Err(Box::new((Echec(textes::pas_garde(&probleme.texte())), partie))),
        };
        let chemin = fichier.clone();
        let ouvert = tokio::task::spawn_blocking(move || Journal::ouvrir(&chemin)).await;
        let programme = Arc::new(Programme {
            neuf,
            numero,
            fichier,
            debut: partie.debut,
            lu: Mutex::new(Lu {
                observe: !automatique,
                ..Lu::default()
            }),
            arret: watch::Sender::new(None),
            fini: watch::Sender::new(false),
        });
        let raison = match ouvert {
            Ok(Ok(journal)) => {
                partie.ecrit.lock().await.suivre();
                garde(&tout.vivants).push(programme.clone());
                // Fermé entre-temps : `fermer` ne l'a peut-être pas vu.
                if tout.ferme.load(Ordering::SeqCst) {
                    programme.demander_l_arret(Cause::Axolithe);
                }
                let atelier = Atelier {
                    epure: Epure::new(partie.page),
                    journal,
                };
                tokio::spawn(conduire(
                    self.programmes.clone(),
                    programme.clone(),
                    partie,
                    atelier,
                    place,
                ));
                return Ok(programme);
            }
            Ok(Err(erreur)) => erreur.to_string(),
            Err(erreur) => erreur.to_string(),
        };
        garde(&programme.lu).fin = Some((Etat::Arrete(Cause::Axolithe), maintenant()));
        tout.carnet.finir(&programme.vue(), None).await;
        Err(Box::new((Echec(textes::pas_garde(&raison)), partie)))
    }

    /// Regarde un programme qui vient de partir : une erreur immédiate se voit ici.
    pub(crate) async fn observer(&self, programme: &Programme, annulation: &Annulation) -> Vu {
        let limite = tokio::time::sleep(OBSERVATION);
        tokio::pin!(limite);
        loop {
            tokio::select! {
                biased;
                () = annulation.annulee() => {
                    programme.arreter(Cause::Utilisateur).await;
                    return Vu::Arrete;
                }
                () = programme.attendre_la_fin() => break,
                () = &mut limite => break,
                () = tokio::time::sleep(PAS_OBSERVE) => {
                    let lu = garde(&programme.lu);
                    if lu.adresse.as_ref().is_some_and(|(_, dite)| dite.elapsed() >= APRES_L_ADRESSE) {
                        break;
                    }
                }
            }
        }
        // Sous le même verrou que sa fin : l'un des deux la dit, jamais les deux, jamais personne.
        let fin = {
            let mut lu = garde(&programme.lu);
            lu.observe = false;
            lu.fin.clone()
        };
        match fin {
            Some((etat, _)) => {
                // Sa sortie est écrite jusqu'au bout.
                programme.attendre_la_fin().await;
                Vu::Fini(etat)
            }
            None => Vu::Continue,
        }
    }
}

/// L'heure de `debut`.
fn depuis(debut: Instant) -> String {
    let avant = jiff::SignedDuration::try_from(debut.elapsed()).unwrap_or_default();
    let alors = jiff::Timestamp::now()
        .checked_sub(avant)
        .unwrap_or(jiff::Timestamp::UNIX_EPOCH);
    alors.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// Ce qui fait un fichier de ce qu'un programme écrit, hors des tâches du serveur.
struct Atelier {
    epure: Epure,
    journal: Journal,
}

impl Atelier {
    /// Écrit `pris` à la suite ; son texte, ce qui manque avant sa fin, et le texte de sa fin.
    fn traiter(&mut self, pris: &Tampon, fini: bool) -> (String, u64, String) {
        let suite = pris.perdus > 0 || !pris.fin.is_empty();
        let debut = self.epure.lire(&pris.octets, fini && !suite);
        if pris.perdus > 0 {
            self.epure.oublier();
        }
        let perdus = pris.perdus as u64;
        let fin = if suite {
            self.epure.lire(&pris.fin, fini)
        } else {
            String::new()
        };
        let ecrits = self
            .journal
            .ecrire(&debut, 0)
            .and_then(|()| self.journal.ecrire(&fin, perdus));
        if let Err(erreur) = ecrits {
            // Disque plein, dossier effacé : le programme continue, sa fin se lira en mémoire.
            tracing::warn!("sortie d'un programme non gardée : {erreur}");
        }
        (debut, perdus, fin)
    }
}

/// Écrit et retient ce que le programme a dit depuis la fois d'avant. Vrai : il a dit quelque chose.
async fn vider(
    tout: &Programmes,
    programme: &Programme,
    ecrit: &Ecrit,
    atelier: &mut Option<Atelier>,
    fini: bool,
) -> bool {
    let pris = ecrit.lock().await.prendre();
    if pris.est_vide() && !fini {
        return false;
    }
    let Some(mut sien) = atelier.take() else { return false };
    let port = tout.0.port.load(Ordering::Relaxed);
    let fait = tokio::task::spawn_blocking(move || {
        let texte = sien.traiter(&pris, fini);
        (sien, texte)
    })
    .await;
    match fait {
        Ok((sien, (debut, perdus, fin))) => {
            *atelier = Some(sien);
            let mut lu = garde(&programme.lu);
            lu.ajouter(&debut, 0, port);
            lu.ajouter(&fin, perdus, port);
            true
        }
        Err(erreur) => {
            tracing::warn!("sortie d'un programme plus suivie : {erreur}");
            false
        }
    }
}

/// La cause de l'arrêt demandé, quand il l'est.
async fn arret_demande(arret: &mut watch::Receiver<Option<Cause>>) -> Cause {
    match arret.wait_for(Option::is_some).await {
        Ok(cause) => cause.unwrap_or(Cause::Axolithe),
        // L'envoi vit autant que le programme.
        Err(_) => Cause::Axolithe,
    }
}

/// Suit un programme jusqu'à sa fin. Lâchée (le serveur s'arrête net), elle le tue avec ce qu'il a lancé.
async fn conduire(tout: Programmes, programme: Arc<Programme>, partie: Partie, atelier: Atelier, place: Place) {
    let Partie {
        mut enfant,
        ecrit,
        lecteurs,
        ..
    } = partie;
    let mut atelier = Some(atelier);
    let mut arret = programme.arret.subscribe();
    let (mut dite, mut dite_le) = (programme.vue(), Instant::now());
    tout.0.carnet.changer(&dite);
    let etat = loop {
        let (observe, bavard) = {
            let lu = garde(&programme.lu);
            (lu.observe, lu.total > BAVARD)
        };
        let pas = match (observe, bavard) {
            (true, _) => PAS_OBSERVE,
            (false, false) => PAS,
            (false, true) => PAS_BAVARD,
        };
        tokio::select! {
            biased;
            cause = arret_demande(&mut arret) => {
                if let Err(erreur) = enfant.arreter_doucement(cause.delai()).await {
                    tracing::warn!("programme {} : arrêt : {erreur}", programme.numero);
                }
                break Etat::Arrete(cause);
            }
            fin = enfant.attendre() => break Etat::Fini(fin.ok().and_then(|fin| fin.code())),
            () = tokio::time::sleep(pas) => {}
        }
        let nouveau = vider(&tout, &programme, &ecrit, &mut atelier, false).await;
        if !nouveau {
            // Rien depuis tout un pas : la ligne qui s'écrit est peut-être une adresse, dite sans aller à la ligne.
            let mut lu = garde(&programme.lu);
            let ligne = lu.ligne.clone();
            lu.annonce(&ligne, tout.0.port.load(Ordering::Relaxed));
        }
        let vue = programme.vue();
        if vue != dite && dite_le.elapsed() >= NOUVELLE {
            tout.0.carnet.changer(&vue);
            (dite, dite_le) = (vue, Instant::now());
        }
    };
    for lecteur in lecteurs {
        let _ = tokio::time::timeout(DERNIERES_LIGNES, lecteur).await;
    }
    vider(&tout, &programme, &ecrit, &mut atelier, true).await;
    // Tant que l'un des siens vit, il reste reconnu du serveur ; ensuite seulement sa place est libre, son port aussi.
    if !enfant.attendre_arbre(DERNIERES_LIGNES).await {
        tracing::warn!("programme {} : ce qu'il a lancé tarde à s'arrêter", programme.numero);
    }
    drop(enfant);
    drop(place);
    let su = {
        let mut lu = garde(&programme.lu);
        let ligne = std::mem::take(&mut lu.ligne);
        lu.annonce(&ligne, tout.0.port.load(Ordering::Relaxed));
        lu.fin = Some((etat, maintenant()));
        lu.observe || etat == Etat::Arrete(Cause::Modele)
    };
    let vue = programme.vue();
    let avis = (!su).then(|| {
        let fin = dernieres_lignes(&garde(&programme.lu).queue).to_owned();
        avis_de_fin(&vue, Some(programme.debut.elapsed()), &programme.fichier, &fin)
    });
    tout.0.carnet.finir(&vue, avis.as_deref()).await;
    {
        let mut finis = garde(&tout.0.finis);
        finis.push_front((vue.conversation, vue.numero, vue.commande));
        finis.truncate(FINIS_CONNUS);
    }
    garde(&tout.0.vivants).retain(|un| !Arc::ptr_eq(un, &programme));
    programme.fini.send_replace(true);
}
