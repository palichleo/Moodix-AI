//! La conduite d'un tour (`sendMessage` de public/app.js) : les passages au modèle les uns après les autres, chaque
//! appel lu et fait, la conversation écrite avant chaque effet et après chaque résultat, ce que la page doit montrer
//! dit sur le fil (`tour`). La page peut se fermer, se recharger ou s'ouvrir deux fois : le tour continue ici.

mod a_reprendre;
mod agent;
mod anciennes;
mod appel_ecrit;
mod arrivees;
mod au_lancement;
mod compaction;
mod coupee;
pub mod creation;
mod debut;
mod demande;
mod demandes;
mod ecriture;
mod en_rond;
mod etape;
mod film;
mod fin;
mod manque;
mod memoire;
mod muet;
mod passages;
mod pause;
mod personnage;
mod prises;
mod programmes;
mod references;
pub(crate) mod regard;
mod registre;
mod relais;
mod remise;
mod repartir;
mod reponses;
mod reprise;
mod resultats;
mod services;
mod sous_agents;
mod suite;
mod vivant;

pub use arrivees::Commence;
pub use compaction::Suivis;
pub use ecriture::a_garder;
pub use passages::trop_de_demandes;
pub use registre::Boucle;
pub use repartir::Reprise as Modifier;
pub use services::{ModeleActuel, Modeles, Nouveau, PASSAGES_MAX, Reponse, Services, Verdict};
pub use vivant::Vivant;

use fin::Arret;

use std::sync::Arc;

use serde_json::Value;
use tokio::sync::{Mutex as MutexAsync, mpsc};

use crate::etapes::Carnet;
use crate::evenement::EvenementTour;
use crate::tour::Donnees;
use crate::vitesses::Vitesses;
use axolithe_agent::compaction::suivi::Suivi;
use axolithe_outils::Boite;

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
    revu: Option<Arc<axolithe_outils::Workspace>>,
    /// Une création faite dans ce tour : le modèle de chat revient de la carte avant ses mots suivants.
    apres_creation: bool,
    /// Où en était la création que l'utilisateur vient d'arrêter, de 0 à 1.
    part: Option<f64>,
    /// La création qui se demande peut être laissée à la file (`Confiee`), avec les résultats de sa série déjà faits : rien
    /// ne la suit dans ce tour.
    confiable: Option<Vec<String>>,
    /// Les outils d'agent du tour (la capacité Agent allumée), lus au début de sa boucle.
    agent: Option<Arc<Boite>>,
    /// Ce que le tour sait des anciennes conversations, lu avec ses outils.
    memoire: crate::anciennes::Memoire,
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
    /// Ce qui a été rappelé au modèle dans la conversation, et ce que son prochain passage doit en lire.
    rappels: Vec<axolithe_store::souvenirs::rappels::Rappel>,
    a_rappeler: memoire::ARappeler,
    /// Un sous-agent : sa conversation principale, son genre, son nom ; rien pour une conversation de l'utilisateur.
    famille: Option<sous_agents::Famille>,
    /// Les tours vivants du serveur : un sous-agent y prend sa place comme tout tour.
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
}

impl Conduite {
    /// La conduite d'un tour où rien n'a encore eu lieu ; ce qui la distingue (sa conversation, d'où elle vient) se pose par-dessus.
    fn neuve(
        services: &Arc<Services>,
        (vivant, reponses): (Arc<Vivant>, mpsc::Receiver<Reponse>),
        vivants: &Arc<MutexAsync<Vec<Arc<Vivant>>>>,
        suivis: &Suivis,
    ) -> Conduite {
        let famille = vivant.famille.clone();
        Conduite {
            services: services.clone(),
            reponses,
            historique: false,
            projet: vivant.donnees().projet,
            consignes: None,
            messages: Vec::new(),
            revision: None,
            cree_le: axolithe_store::instants::maintenant(),
            reflexion: None,
            carnet: Carnet::default(),
            vitesses: vivant.vitesses.clone(),
            avant_le_bloc: None,
            livres: false,
            appele: false,
            rendu: false,
            repris: false,
            silencieux: false,
            regardees: Vec::new(),
            regard: None,
            trop_petit: None,
            revu: None,
            apres_creation: false,
            part: None,
            confiable: None,
            agent: None,
            memoire: crate::anciennes::Memoire::default(),
            en_cours: None,
            deja: reprise::Deja::default(),
            // Le compte des réponses du message : celui de la conversation principale pour un sous-agent.
            reponses_du_tour: famille
                .as_ref()
                .map(|famille| famille.reponses.clone())
                .unwrap_or_else(|| Arc::new(reponses::Reponses::new(services.modeles.passages_max()))),
            suivi: suivis.lire(&vivant.conversation),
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
            rappels: Vec::new(),
            a_rappeler: memoire::ARappeler::Relire,
            famille,
            vivants: vivants.clone(),
            vivant,
        }
    }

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
}
