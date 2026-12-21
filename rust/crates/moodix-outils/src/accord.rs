//! L'accord de l'utilisateur. Un outil ne montre rien : il demande à la pièce qu'on lui donne (`Accord`), qui
//! posera la question à l'écran, retiendra un « toujours », ou appliquera le réglage général. Sans elle (`Refus`),
//! tout ce qui demande un accord est refusé.
//!
//! Ce qui se demande (décisions de Léo, 20/12) : dans le Workspace, lire et écrire sont libres ; une écriture hors
//! du Workspace, ou sans Workspace, se demande ; une commande se demande toujours. Lire ne se demande jamais.

use std::path::PathBuf;

use futures_util::future::BoxFuture;
use moodix_core::Annulation;

use crate::outil::Echec;
use crate::workspace::Lieu;

/// Ce qu'un outil demande la permission de faire.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genre {
    /// Créer, remplacer ou modifier un fichier.
    Ecriture,
    /// Lancer une commande.
    Commande,
}

impl Genre {
    /// Le mot qu'Agentix disait au modèle pour ce genre (`Permission`, en minuscules).
    pub fn mot(self) -> &'static str {
        match self {
            Genre::Ecriture => "write",
            Genre::Commande => "execute",
        }
    }
}

/// Une demande d'accord : de quel outil, pour quoi, sur quoi.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Demande {
    /// Le nom de l'outil (`write`, `edit`, `shell`).
    pub outil: String,
    pub genre: Genre,
    /// Une ligne pour la demande : le chemin du fichier, ou la commande exacte.
    pub detail: String,
    /// Le fichier écrit, ou le dossier où la commande tourne.
    pub chemin: PathBuf,
    /// Où tombe `chemin`.
    pub lieu: Lieu,
    /// Une commande qui ne fait que lire (`commande::ne_fait_que_lire`, d'après l'interprète qui la lancera) :
    /// la règle des accords la laisse partir sans demande. Toujours faux pour une écriture.
    pub lecture_seule: bool,
}

/// À qui un outil demande son accord. Vrai : accordé.
pub trait Accord: Send + Sync {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool>;
}

/// Sans rien pour demander : refusé.
#[derive(Debug, Clone, Copy, Default)]
pub struct Refus;

impl Accord for Refus {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async { false })
    }
}

/// Une écriture à `lieu` se demande-t-elle ?
pub fn ecriture_demandee(lieu: Lieu) -> bool {
    match lieu {
        Lieu::Dedans => false,
        Lieu::Dehors | Lieu::SansWorkspace => true,
    }
}

/// Ce que l'outil reçoit pour un appel : à qui demander, et le signal d'arrêt de l'utilisateur.
pub struct Contexte<'a> {
    pub accord: &'a dyn Accord,
    pub annulation: &'a Annulation,
    /// Qui lance les sous-agents (`sous_agent`) : la boucle, pour la conversation principale seulement.
    pub lanceur: Option<&'a dyn crate::sous_agent::Lanceur>,
    /// Où va le message d'un sous-agent (`sous_agent::Message`) : la boucle, pour un sous-agent seulement.
    pub messager: Option<&'a dyn crate::sous_agent::Messager>,
}

impl Contexte<'_> {
    /// Demande l'accord ; refusé, l'échec que le modèle lit. Un arrêt pendant l'attente vaut un refus (l'appel est
    /// ensuite dit arrêté par `appel`).
    pub async fn obtenir(&self, demande: Demande) -> Result<(), Echec> {
        let accorde = tokio::select! {
            biased;
            () = self.annulation.annulee() => false,
            oui = self.accord.demander(&demande) => oui,
        };
        if accorde {
            Ok(())
        } else {
            Err(Echec(format!(
                "the user did not allow this {} call ({}). Do not retry it unchanged.",
                demande.outil,
                demande.genre.mot()
            )))
        }
    }
}
