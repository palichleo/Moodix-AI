//! Ce que le serveur donne à la boucle (le modèle de chat, la base, la file, les créations), et ce que la page lui envoie : une
//! demande, puis des réponses à ce que le tour attend.

use std::path::PathBuf;
use std::sync::Arc;

use futures_util::future::BoxFuture;
use serde_json::{Map, Value};

use super::creation;
use crate::contexte::{CatalogueDuChat, VueDuModele};
use crate::creations::Creations;
use crate::tour::DemandeDuTour;
use axolithe_core::evenements::Fil;
use axolithe_core::file::{Acces, File, Lieu};
use axolithe_core::{Annulation, Probleme};
use axolithe_distants::Fournisseur;
use axolithe_outils::Boite;
use axolithe_store::Base;
use axolithe_store::prises::Session;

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
    /// Avant de prendre une case pour ce sous-agent : le modèle de cet ordinateur attend d'avoir la mémoire d'une conversation de plus.
    fn accueillir<'a>(&'a self, _conversation: &'a str, _annulation: &'a Annulation) -> BoxFuture<'a, ()> {
        Box::pin(async {})
    }
    /// Le sous-agent de cette conversation a rendu son travail : le modèle de cet ordinateur n'a plus à la garder.
    fn congedier(&self, _conversation: &str) {}
    /// Les outils d'agent d'un tour dans le projet `projet`, quand la capacité Agent est allumée : sur son
    /// Workspace, leurs résultats à la taille de la fenêtre du modèle choisi. Rien : éteinte (le défaut de ce trait, pour les essais).
    /// `conversation` : celle du tour, pour ce qu'elle a déjà lu de ses dossiers de travail (`axolithe_outils::dossiers`).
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
    /// L'ouvrir ferait demander quelque chose à Windows (Visual C++ manque) : aucune réponse ne part toute seule, ce
    /// qui l'aurait lancée attend le prochain message.
    fn ouvrir_demanderait_windows(&self) -> bool {
        false
    }
    /// Le modèle de cet ordinateur vient-il de s'arrêter tout seul en devinant les mots suivants, ou en écrivant plusieurs
    /// réponses à la fois ? Il se rouvrira sans : la réponse coupée se refait.
    fn tombe_en_devinant(&self) -> BoxFuture<'_, bool> {
        Box::pin(async { false })
    }
    /// Le modèle distant a refusé une réponse pour trop de demandes (429) : une case de moins (`axolithe_distants::cadence`).
    fn trop_de_demandes(&self) {}
    /// Une réponse du modèle reçue : assez de suite, une case de plus.
    fn reponse_reussie(&self) {}
    /// Un message de plus attend que la mémoire le lise (`axolithe_store::souvenirs::a_retenir`).
    fn a_retenir(&self) {}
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
    /// Le message jamais parti qui finit la conversation est dans le fil de cette page, pas dans sa saisie (celle d'une autre
    /// fenêtre l'a) : il y reste, celui-ci le suit.
    pub au_fil: bool,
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
