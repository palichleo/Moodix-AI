//! Le tour d'une demande : ses états fermés, l'effet commencé, ce qu'il attend de l'utilisateur, ses compteurs.
//! Tout est écrit dans sa ligne (`axolithe_store::tours`) avant chaque effet, pour le reprendre après un arrêt.

use axolithe_agent::reflexion::Reflexion;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Où en est un tour (ARCHITECTURE.md § 7).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EtatTour {
    /// La demande est reçue, son message écrit.
    Recu,
    /// Le texte envoyé au modèle se construit ; le modèle peut être attendu (il se charge).
    Contexte,
    /// Le modèle répond ; ses mots sont relayés.
    Modele,
    /// Un appel du modèle est lu et vérifié.
    Outil,
    /// Un effet de l'appel est en cours (une lecture, un avis, une création).
    Effet,
    /// Le tour attend l'utilisateur : une question sur des prises, une proposition, un accord.
    Attente,
    /// Sa création, acceptée, attend son tour derrière une autre : personne n'a à répondre.
    File,
    Fini,
    Interrompu,
    Echec,
}

impl EtatTour {
    pub fn nom(self) -> &'static str {
        match self {
            EtatTour::Recu => "recu",
            EtatTour::Contexte => "contexte",
            EtatTour::Modele => "modele",
            EtatTour::Outil => "outil",
            EtatTour::Effet => "effet",
            EtatTour::Attente => "attente",
            EtatTour::File => "file",
            EtatTour::Fini => "fini",
            EtatTour::Interrompu => "interrompu",
            EtatTour::Echec => "echec",
        }
    }

    pub fn depuis(nom: &str) -> Option<EtatTour> {
        [
            EtatTour::Recu,
            EtatTour::Contexte,
            EtatTour::Modele,
            EtatTour::Outil,
            EtatTour::Effet,
            EtatTour::Attente,
            EtatTour::File,
            EtatTour::Fini,
            EtatTour::Interrompu,
            EtatTour::Echec,
        ]
        .into_iter()
        .find(|etat| etat.nom() == nom)
    }

    /// Le tour est fini : plus rien ne s'y fait.
    pub fn fini(self) -> bool {
        match self {
            EtatTour::Fini | EtatTour::Interrompu | EtatTour::Echec => true,
            EtatTour::Recu
            | EtatTour::Contexte
            | EtatTour::Modele
            | EtatTour::Outil
            | EtatTour::Effet
            | EtatTour::Attente
            | EtatTour::File => false,
        }
    }

    /// Une décision y est encore reçue, et rien ne s'écrit : l'utilisateur ou la file est attendu.
    pub fn attend(self) -> bool {
        matches!(self, EtatTour::Attente | EtatTour::File)
    }
}

/// L'effet commencé, écrit avant qu'il ne parte (`tours.en_cours`) ; après un arrêt, sa trace est cherchée.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "genre", rename_all = "kebab-case")]
pub enum Effet {
    /// Une prise lue (ses copies jointes au tour) : rien à retrouver, son appel reçoit « interrompu ».
    Lecture { appel: String },
    /// Des références lues.
    References { appel: String },
    /// Un avis posé sur des prises : retrouvé si chaque prise l'a.
    Avis {
        appel: String,
        /// Les prises visées : `{take, id, index, conversationId}`.
        prises: Vec<Value>,
        /// Ce que chaque prise doit avoir : `{favorite}` ou `{opinion}`.
        changement: Value,
        /// Le résultat à écrire s'il est retrouvé.
        resultat: Value,
    },
    /// Une création acceptée : retrouvée par la prise de son appel.
    Creation {
        appel: String,
        proposition: String,
        /// La proposition telle que la page la montrait.
        demande: Value,
    },
    /// Un appel d'agent qui part (lire, chercher, écrire, une commande) : il n'est jamais refait après un arrêt ;
    /// sans son résultat, son appel reçoit « resté sans suite ».
    Agent { appel: String, outil: String },
}

impl Effet {
    pub fn appel(&self) -> &str {
        match self {
            Effet::Lecture { appel }
            | Effet::References { appel }
            | Effet::Avis { appel, .. }
            | Effet::Creation { appel, .. }
            | Effet::Agent { appel, .. } => appel,
        }
    }
}

/// Ce que le tour attend de l'utilisateur.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "genre", rename_all = "kebab-case")]
pub enum Attente {
    /// Des remarques sur des prises, ou une question entre deux (`remarks`, `choice`) : la réponse est le résultat de
    /// l'appel, puis le modèle reprend.
    SurPrises {
        appel: String,
        /// La demande telle que la page la montre (`local_tool_request`).
        demande: Value,
    },
    /// Une proposition de création : « Générer », « Refuser », ou partie seule. Gardée avec son jeton.
    Creation { appel: String, demande: Value },
    /// L'image d'un personnage faite pour un remplacement, à vérifier dans le Studio : « OK », « Autre image »,
    /// « Annuler ».
    Personnage { appel: String, fiche: Value },
    /// L'accord demandé par un outil d'agent (une commande, une écriture hors du Workspace) : « Autoriser »,
    /// « Refuser », « Toujours autoriser… ». `demande` : ce que la page montre (`kind: accord`, `crate::accords`).
    Accord {
        appel: String,
        demande: Value,
        /// La réponse à reprendre après un arrêt (`conduite::reprise`) ; jamais dite à la page ni au modèle.
        #[serde(default, deserialize_with = "si_lisible", skip_serializing_if = "Option::is_none")]
        reprise: Option<Box<EnCours>>,
    },
}

impl Attente {
    pub fn appel(&self) -> &str {
        match self {
            Attente::SurPrises { appel, .. }
            | Attente::Creation { appel, .. }
            | Attente::Personnage { appel, .. }
            | Attente::Accord { appel, .. } => appel,
        }
    }
}

/// Une réponse du modèle dont les appels se font, gardée avec l'accord que l'un d'eux attend.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct EnCours {
    /// Ses appels tels que la conversation les garde, les arguments que le modèle a écrits pour chacun, et ceux qui ne se
    /// font pas.
    pub appels: Vec<Value>,
    pub ecrits: Vec<String>,
    pub laisses: Vec<String>,
    /// Le compte des appels répétés, avant ceux-ci.
    pub repete: crate::repete::Repete,
    /// Ceux qui sont partis : jamais refaits.
    pub partis: Vec<String>,
    /// Ce que l'appel en attente demande, exactement ; rien : ce n'est pas lui qui demande.
    pub montree: Option<String>,
    /// Ce que le modèle lit d'un refus.
    pub refus: String,
    /// Ce que la conversation sait des fichiers (`axolithe_outils::empreintes`).
    pub connues: Vec<(String, u64)>,
}

/// Un personnage mis dans une vidéo sans son image (`replaceWithCharacter`), où il en est : gardé dans le tour pour
/// reprendre après un arrêt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Personnage {
    /// L'appel du modèle, et ce que la page en recevait (`kind: character`).
    pub appel: String,
    pub demande: Value,
    /// Le prompt de son image (« Autre image » le change).
    pub prompt: String,
    /// Les images faites jusque-là.
    pub essais: u32,
    /// L'image gardée (« OK ») : le remplacement se fait avec elle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// Le remplacement proposé, pas encore fait : de quoi le proposer de nouveau s'il est refusé ou arrêté.
    #[serde(skip)]
    pub reprise: Option<axolithe_store::a_reprendre::Reprise>,
}

/// Les compteurs et les drapeaux de la boucle (`allowTools`, `iterations`, `resourceReads`…).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Compteurs {
    /// Les outils encore offerts (`allowTools`). Retirés le temps d'un passage qui ne doit qu'écrire (les mots au-dessus
    /// d'une vidéo), après une création ratée ou arrêtée, et à la limite des créations du
    /// message ; jamais après un appel refusé : son erreur exacte est rendue au modèle.
    pub outils: bool,
    /// Les outils de création encore offerts, l'Agent allumé : retirés seuls après une création ratée ou arrêtée,
    /// et à la limite des créations du message ; ceux de l'agent restent. L'Agent éteint, ce sont tous les outils
    /// qui partent (`outils`), comme avant.
    #[serde(default = "vrai", skip_serializing_if = "est_vrai")]
    pub creations: bool,
    /// Les outils donnés dans ce tour (`iterations`).
    pub iterations: i64,
    /// Le dernier appel et combien de fois de suite : le troisième identique n'est pas fait.
    #[serde(default, skip_serializing_if = "crate::repete::Repete::vide")]
    pub repete: crate::repete::Repete,
    /// Les lectures d'images coupées pour la suite du message (une lecture ratée, une création ratée, le temps d'un
    /// passage qui ne doit qu'écrire). Sinon, le modèle lit autant d'images que la place sous le seuil de
    /// l'allègement le permet (`plafond_des_lectures`).
    #[serde(default, skip_serializing_if = "est_faux")]
    pub lectures_coupees: bool,
    /// Les lectures comptées par le serveur pour ce tour (`readsOf(turnId)`).
    pub lectures_comptees: i64,
    /// La demande redemandée sans réflexion, une fois par tour (`reasked`), et la suivante à faire ainsi.
    pub redemande: bool,
    pub sans_reflexion: bool,
}

fn vrai() -> bool {
    true
}

fn est_vrai(valeur: &bool) -> bool {
    *valeur
}

fn est_faux(valeur: &bool) -> bool {
    !*valeur
}

impl Default for Compteurs {
    fn default() -> Self {
        Compteurs {
            outils: true,
            creations: true,
            iterations: 0,
            repete: crate::repete::Repete::default(),
            lectures_coupees: false,
            lectures_comptees: 0,
            redemande: false,
            sans_reflexion: false,
        }
    }
}

/// La demande de la page, gardée pour tout le tour.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandeDuTour {
    /// La prise à l'écran du Studio ou regardée en dernier (`screen`), et celle d'avant (`lookedBefore`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub looked_before: Option<Value>,
    /// Demandée depuis le Studio (`inStudio`).
    #[serde(default)]
    pub in_studio: bool,
    /// La page suit un film que le serveur écrit plan par plan ; sinon elle le pose elle-même (`EvenementTour::Film`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub film: bool,
    /// Le niveau de réflexion du modèle local (`state.thinking`) ; absent : entière.
    #[serde(default)]
    pub thinking: Reflexion,
    /// Les verbes que le Studio de la page accepte (`setInStudio`) : une proposition y est posée.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub studio: Vec<String>,
}

/// Comment un tour a fini, pour la page qui revient.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fin {
    /// La phrase d'une erreur (rien : arrêté, ou fini).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erreur: Option<String>,
    /// Le code de cette phrase (`fr.toml`) : la page y lit ce qu'elle peut proposer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// La conversation ne tient plus dans le contexte du modèle : ce contexte, et le plus grand que le modèle accepte, en
    /// jetons ; rien de ce qui n'est pas su.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contexte: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maximum: Option<u64>,
    /// En échec avant le premier mot, sans qu'on l'ait arrêté : le message reste envoyé, sans réponse.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sans_reponse: bool,
    /// Le message est revenu dans la boîte : rien n'a été reçu.
    #[serde(default)]
    pub rendu: bool,
    /// « Interrompre » l'a arrêté, de n'importe quelle fenêtre (sans lui, le serveur s'est arrêté).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub arrete: bool,
    /// Le modèle n'est jamais venu : son message reste, la ligne dit pourquoi.
    #[serde(default)]
    pub modele_absent: bool,
    /// Le tour a fini sur une réponse (son nom peut être demandé).
    #[serde(default)]
    pub complet: bool,
}

impl Fin {
    /// La fin d'un tour sur cette erreur.
    pub fn ratee(probleme: &axolithe_core::Probleme) -> Fin {
        Fin {
            erreur: Some(probleme.texte()),
            code: Some(probleme.code.cle().to_string()),
            ..Fin::default()
        }
    }
}

/// Abîmé, ou incomplet : rien, comme s'il n'y était pas. Le tour finit alors interrompu.
fn si_lisible<'de, D: serde::Deserializer<'de>, T: serde::de::DeserializeOwned>(lu: D) -> Result<Option<T>, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(lu)?).ok())
}

/// Un sous-agent en fond (`conduite::sous_agents::fond`) : de qui il vient, pour la page comme après un arrêt.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fond {
    /// La conversation qui l'a lancé, l'appel qui l'a fait, et la réponse de cet appel.
    pub principale: String,
    pub appel: String,
    pub reponse: String,
    pub nom: String,
    pub genre: String,
}

/// Ce qu'une ligne de `tours` garde dans son JSON.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Donnees {
    pub projet: String,
    pub demande: DemandeDuTour,
    pub compteurs: Compteurs,
    /// Les mots du passage en cours, et sa réflexion (relus par une page qui revient).
    #[serde(default)]
    pub texte: String,
    #[serde(default)]
    pub raisonnement: String,
    /// La ligne sous le message (« Coupée à 4 096 tokens… », « Axolithe a revu sa demande. »…).
    #[serde(default)]
    pub note: String,
    #[serde(default, deserialize_with = "si_lisible", skip_serializing_if = "Option::is_none")]
    pub attente: Option<Attente>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fin: Option<Fin>,
    /// La proposition dont la création se fait maintenant : une page qui revient montre sa carte et la suit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub creation: Option<Value>,
    /// La vidéo dont Axolithe écrit les mots, sa carte à venir (`planFor`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<crate::conduite::creation::Plan>,
    /// Le personnage dont l'image se fait, se vérifie, ou qui se met dans la vidéo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub personnage: Option<Personnage>,
    /// Les étapes finies du tour, dans l'ordre (`axolithe_store::etapes`) : dites à la page avec chaque état, posées
    /// sur le message d'Axolithe à chaque écriture de la conversation.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub etapes: Vec<Value>,
    /// Le bilan du tour entier, fait à sa fin (`axolithe_store::bilan`) : dit à la page, gardé avec son dernier message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bilan: Option<Value>,
    /// Coupé en blocs par des messages écrits pendant lui : le bilan du dernier, gardé avec son dernier message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bloc: Option<Value>,
    /// Le plan de travail du modèle (`axolithe_store::taches`) : la dernière liste acceptée par l'outil de plan. Dit à
    /// la page avec chaque état, posé sur le dernier message d'Axolithe à chaque écriture de la conversation.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub taches: Vec<Value>,
    /// Ce que son message montre au modèle a été créé depuis cette date (`conduite::regard`) ; rien, il ne montre rien.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vu_depuis: Option<String>,
    /// La date du dernier message de l'utilisateur quand il l'a écrit pendant la réponse.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_le: Option<String>,
    /// La création, par son appel, que ce tour n'a pas pu enchaîner : un message attendait (`conduite::suite`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suite_due: Option<String>,
    /// Les créations dont ce tour est la suite.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub suites: Vec<String>,
    /// Ce tour de suite n'a encore rien fait : ni la conversation ni la page ne le connaissent.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cachee: bool,
    /// Un avis de la boîte a rappelé le modèle (`conduite::programmes`) : aucun message ne l'a commencé.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub rappel: bool,
    /// Un sous-agent que plus aucune réponse n'attend.
    #[serde(default, deserialize_with = "si_lisible", skip_serializing_if = "Option::is_none")]
    pub fond: Option<Fond>,
    /// Les messages que l'utilisateur a écrits dans ce tour : la mémoire les lira quand il finira.
    #[serde(default, skip_serializing_if = "aucun")]
    pub a_retenir: usize,
    /// Le service en ligne qui y a répondu (`accords::Fournisseur::dehors`) ; vide : rien n'a quitté la maison.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub dehors: String,
}

fn aucun(nombre: &usize) -> bool {
    *nombre == 0
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn les_etats_et_les_effets_s_ecrivent_et_se_relisent() {
        for etat in [EtatTour::Recu, EtatTour::Attente, EtatTour::Echec] {
            assert_eq!(EtatTour::depuis(etat.nom()), Some(etat));
        }
        assert!(EtatTour::Interrompu.fini() && !EtatTour::Attente.fini());
        let effet = Effet::Avis {
            appel: "call_1".into(),
            prises: vec![json!({"take": 2})],
            changement: json!({"favorite": true}),
            resultat: json!({"status": "marked"}),
        };
        let ecrit = serde_json::to_value(&effet).expect("écrit");
        assert_eq!(ecrit["genre"], "avis");
        assert_eq!(serde_json::from_value::<Effet>(ecrit).expect("relu"), effet);
        let donnees: Donnees = serde_json::from_value(json!({
            "projet": "inbox", "demande": {}, "compteurs": Compteurs::default()
        }))
        .expect("relu");
        assert!(donnees.demande.thinking == Reflexion::Entiere && donnees.compteurs.outils);
        // Un tour gardé par une version d'avant (`true`, `false`), et les niveaux d'aujourd'hui.
        for (garde, niveau) in [
            (json!(true), Reflexion::Entiere),
            (json!(false), Reflexion::Aucune),
            (json!("low"), Reflexion::Courte),
            (json!("medium"), Reflexion::Moyenne),
        ] {
            let demande: DemandeDuTour = serde_json::from_value(json!({ "thinking": garde })).expect("relu");
            assert_eq!(demande.thinking, niveau);
            assert_eq!(serde_json::to_value(&demande).expect("écrit")["thinking"], garde);
        }
    }
}
