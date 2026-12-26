//! L'accord de l'utilisateur. Un outil ne montre rien et ne décide rien : il demande à la pièce qu'on lui donne
//! (`Accord`), qui appliquera le niveau du fournisseur et ce qui est retenu pour le projet, ou posera la question à
//! l'écran. Sans elle (`Refus`), tout ce qui demande un accord est refusé.
//!
//! Ce que les outils demandent (21/12, les Autorisations) : une lecture hors du Workspace (ou sans Workspace) ; toute
//! écriture, dans le Workspace compris ; toute commande ; toute page du web lue ; toute recherche sur le web, ou dans les autres
//! conversations. Lire dans le Workspace ne se demande
//! jamais : le choisir, c'est l'autoriser.

use std::path::PathBuf;
use std::sync::{Arc, MutexGuard};

use axolithe_core::Annulation;
use futures_util::future::BoxFuture;

use crate::changements::Temoin;
use crate::deplacer::Deplacements;
use crate::ecrit::Ecrit;
use crate::empreintes::seul_a_ecrire;
use crate::outil::Echec;
use crate::workspace::{Chemin, Lieu, Workspace};

/// Ce qu'un outil demande la permission de faire.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genre {
    /// Lire un fichier ou la liste d'un dossier, ou y chercher.
    Lecture,
    /// Créer, remplacer ou modifier un fichier.
    Ecriture,
    /// Lancer une commande.
    Commande,
    /// Lire une page du web (`webfetch`) : `detail` est son adresse.
    Web,
    /// Chercher sur le web (`websearch`) : `detail` est la requête, qui part chez le service de recherche.
    Recherche,
    /// Lire tous ces fichiers par le modèle en ligne qui répond (`ask_each_file`) : ils partent chez lui. `detail` est leur
    /// dossier.
    Envoi { fichiers: usize },
    /// Chercher dans les autres conversations de l'utilisateur (`recall`), ou en ouvrir une : ce qu'elles disent part chez le
    /// modèle qui répond. `detail` : les mots cherchés, ou le nom de la conversation.
    Conversations { ouvre: bool },
}

impl Genre {
    /// Le mot qu'Agentix disait au modèle pour ce genre (`Permission`, en minuscules).
    pub fn mot(self) -> &'static str {
        match self {
            Genre::Lecture => "read",
            Genre::Ecriture => "write",
            Genre::Commande => "execute",
            Genre::Web => "fetch",
            Genre::Recherche => "search",
            Genre::Envoi { .. } | Genre::Conversations { ouvre: true } => "read",
            Genre::Conversations { ouvre: false } => "search",
        }
    }
}

/// Une demande d'accord : de quel outil, pour quoi, sur quoi.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Demande {
    /// Le nom de l'outil (`write`, `edit`, `shell`, `webfetch`).
    pub outil: String,
    pub genre: Genre,
    /// Une ligne pour la demande : le chemin du fichier, la commande exacte, ou l'adresse de la page.
    pub detail: String,
    /// Le fichier écrit, ou le dossier où la commande tourne.
    pub chemin: PathBuf,
    /// Où tombe `chemin`.
    pub lieu: Lieu,
    /// Une commande qui ne fait que lire (`commande::ne_fait_que_lire`, d'après l'interprète qui la lancera et son dossier),
    /// ou une lecture, d'un fichier ou d'une page. Toujours faux pour une écriture.
    pub lecture_seule: bool,
    /// Une commande qui peut effacer des fichiers (`commande::peut_effacer`) : la demande le dit. Dans le doute, faux.
    pub supprime: bool,
    /// Une commande lancée pour durer : elle continuera après la réponse, jusqu'à ce qu'elle finisse, qu'on l'arrête ou
    /// qu'Axolithe se ferme.
    pub continue_: bool,
    /// Ce qu’une écriture mettra dans le fichier, montré avec la demande ; rien pour un autre genre.
    pub ecrit: Option<Box<Ecrit>>,
    /// Une liste de déplacements : les endroits qu'elle touche, `chemin` et `lieu` étant le plus exigeant (l'accord doit valoir
    /// pour chacun), et ce qui n'y bougera pas. Rien pour tout autre outil.
    pub deplacements: Option<Box<Deplacements>>,
}

impl Demande {
    /// Une demande qui ne fait que lire ou chercher.
    pub fn lecture(outil: &str, genre: Genre, detail: String, chemin: PathBuf, lieu: Lieu) -> Demande {
        Demande {
            outil: outil.to_owned(),
            genre,
            detail,
            chemin,
            lieu,
            lecture_seule: true,
            supprime: false,
            continue_: false,
            ecrit: None,
            deplacements: None,
        }
    }

    /// Ce que le modèle lit quand elle est refusée.
    pub fn refus(&self) -> Echec {
        Echec(format!(
            "the user did not allow this {} call ({}). Do not retry it unchanged.",
            self.outil,
            self.genre.mot()
        ))
    }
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

/// Une lecture à `lieu` se demande-t-elle ? Jamais dans le Workspace.
pub fn lecture_demandee(lieu: Lieu) -> bool {
    lieu != Lieu::Dedans
}

/// Ce que l'outil reçoit pour un appel : à qui demander, et le signal d'arrêt de l'utilisateur.
pub struct Contexte<'a> {
    pub accord: &'a dyn Accord,
    pub annulation: &'a Annulation,
    /// Qui lance les sous-agents (`sous_agent`) : la boucle, pour la conversation principale seulement.
    pub lanceur: Option<&'a dyn crate::sous_agent::Lanceur>,
    /// Où va le message d'un sous-agent (`sous_agent::Message`) : la boucle, pour un sous-agent seulement.
    pub messager: Option<&'a dyn crate::sous_agent::Messager>,
    /// Qui suit ce qu'une commande écrit pendant qu'elle tourne ; rien : elle ne se lit qu'à sa fin.
    pub ecoute: Option<&'a dyn Ecoute>,
    /// Qui garde de quoi défaire ce que l'appel change ; rien : il ne se défait pas.
    pub temoin: Option<Arc<dyn Temoin>>,
}

/// Ce qu'une commande écrit, dit au fur et à mesure (`commande::direct`). Le modèle n'en reçoit rien.
pub trait Ecoute: Send + Sync {
    /// Le texte ajouté depuis la fois d'avant, jamais vide.
    fn sortie(&self, texte: &str);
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
        if accorde { Ok(()) } else { Err(demande.refus()) }
    }

    /// Demande l'accord pour `chemin`, que `demande` dit d'après où il mène. Le temps de la réponse, un dossier a pu devenir un
    /// lien : accordé, il est regardé de nouveau, et redemandé s'il mène ailleurs. Rend de quoi être seul à écrire, à garder
    /// jusqu'à la fin de l'écriture.
    pub(crate) async fn obtenir_a(
        &self,
        workspace: &Workspace,
        chemin: &Chemin,
        mut demande: impl FnMut(&Chemin) -> Demande,
    ) -> Result<MutexGuard<'static, ()>, Echec> {
        let mut chemin = chemin.clone();
        loop {
            self.obtenir(demande(&chemin)).await?;
            let seul = seul_a_ecrire();
            match workspace.detourne(&chemin)? {
                None => return Ok(seul),
                Some(ailleurs) => chemin = ailleurs,
            }
        }
    }

    /// L'accord de lire `chemin` avec `outil`, `detail` dans la demande. Dans le Workspace, rien ne se demande.
    pub(crate) async fn obtenir_la_lecture(
        &self,
        workspace: &Workspace,
        chemin: &Chemin,
        outil: &str,
        detail: &str,
    ) -> Result<(), Echec> {
        if !lecture_demandee(chemin.lieu) {
            return Ok(());
        }
        let demande = |chemin: &Chemin| {
            let (absolu, lieu) = (chemin.absolu.clone(), chemin.lieu);
            Demande::lecture(outil, Genre::Lecture, workspace.dit(detail, chemin), absolu, lieu)
        };
        self.obtenir_a(workspace, chemin, demande).await.map(drop)
    }
}
