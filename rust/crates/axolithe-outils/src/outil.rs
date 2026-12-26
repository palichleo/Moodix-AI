//! Un outil : ce qu'il dit au modèle (`Spec`, une fonction au format d'OpenAI) et ce qu'il rend (`Rendu`), ou
//! l'échec attendu que le modèle lit tel quel (`Echec`) pour se corriger.

use axolithe_core::textes::Raison;
use futures_util::future::BoxFuture;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};

use crate::accord::Contexte;
use crate::lignes::Lignes;
use crate::programmes::Acces;

/// Un échec attendu. Son message va au modèle sans changement : il dit ce qui s'est passé et quoi faire ensuite.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Echec(pub String);

impl Echec {
    pub fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl From<Raison> for Echec {
    fn from(raison: Raison) -> Self {
        Self(raison.au_modele)
    }
}

/// Ce qu'un outil rend au modèle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Rendu {
    Texte(String),
    /// Ce qu'une commande a écrit (le modèle ne lit que ce texte), et comment elle a fini, pour l'application.
    Commande {
        texte: String,
        fin: FinDeCommande,
    },
    /// Un fichier écrit (le modèle ne lit que ce texte), et ce qui y a changé, pour l'application.
    Ecriture {
        texte: String,
        /// Rien : l'ancien fichier ne se lisait pas.
        lignes: Option<Lignes>,
    },
    /// Une image à montrer : sa copie réduite en adresse `data:` et une ligne qui la nomme.
    Image {
        adresse: String,
        texte: String,
    },
    /// D'anciennes conversations (le modèle lit ce texte), pour l'application : ce que l'étape en montre, et le nom de celle qui a
    /// été ouverte.
    Conversations {
        texte: String,
        vue: Value,
        titre: String,
    },
    /// Une maquette montrée (le modèle lit ce texte, et en voit l'`image` s'il l'a demandée), pour l'application.
    Apercu {
        texte: String,
        image: Option<String>,
        montree: Box<crate::apercu::Montree>,
    },
}

impl Rendu {
    /// Ce que le modèle lit.
    pub fn texte(&self) -> &str {
        match self {
            Rendu::Texte(texte)
            | Rendu::Commande { texte, .. }
            | Rendu::Ecriture { texte, .. }
            | Rendu::Image { texte, .. }
            | Rendu::Conversations { texte, .. }
            | Rendu::Apercu { texte, .. } => texte,
        }
    }

    pub fn en_texte(self) -> String {
        match self {
            Rendu::Texte(texte)
            | Rendu::Commande { texte, .. }
            | Rendu::Ecriture { texte, .. }
            | Rendu::Image { texte, .. }
            | Rendu::Conversations { texte, .. }
            | Rendu::Apercu { texte, .. } => texte,
        }
    }
}

/// Comment une commande lancée a fini.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FinDeCommande {
    /// D'elle-même, avec ce code (inconnu quand le système ne le dit pas).
    Code(Option<i32>),
    /// Arrêtée au bout de son délai.
    Delai,
    /// Elle continue, sous ce numéro (`programmes`).
    Continue(u32),
}

/// Ce que le modèle sait d'un outil.
#[derive(Debug, Clone, PartialEq)]
pub struct Spec {
    pub nom: String,
    pub description: String,
    /// Le schéma JSON de ses arguments, clés rangées comme Agentix les envoyait.
    pub parametres: Value,
}

impl Spec {
    /// L'outil tel qu'il part dans la demande (`tools`). Agentix envoyait ses objets clés triées (`serde_json` sans
    /// `preserve_order`) : les mêmes octets partent d'ici.
    pub fn pour_le_modele(&self) -> Value {
        json!({
            "function": {
                "description": self.description,
                "name": self.nom,
                "parameters": self.parametres,
            },
            "type": "function",
        })
    }
}

/// Un paramètre : son nom, son type JSON, sa description, s'il est exigé.
pub type Parametre = (&'static str, &'static str, &'static str, bool);

/// La spec d'un outil aux paramètres plats, comme Agentix la faisait (`tools::spec`).
pub fn spec(nom: &str, description: String, parametres: &[Parametre]) -> Spec {
    let mut ranges: Vec<&Parametre> = parametres.iter().collect();
    ranges.sort_by_key(|p| p.0);
    let proprietes: Map<String, Value> = ranges
        .iter()
        .map(|(nom, genre, texte, _)| ((*nom).to_owned(), json!({"description": texte, "type": genre})))
        .collect();
    let exiges: Vec<&str> = parametres.iter().filter(|p| p.3).map(|p| p.0).collect();
    Spec {
        nom: nom.into(),
        description,
        parametres: json!({
            "additionalProperties": false,
            "properties": proprietes,
            "required": exiges,
            "type": "object",
        }),
    }
}

/// Les arguments, déjà réparés d'après le schéma, dans la forme que l'outil lit.
pub(crate) fn lire_arguments<T: DeserializeOwned>(arguments: &Value) -> Result<T, Echec> {
    serde_json::from_value(arguments.clone()).map_err(|erreur| Echec(format!("invalid input: {erreur}")))
}

/// Le texte d'un argument, vide s'il manque.
pub fn texte(arguments: &Value, cle: &str) -> String {
    arguments[cle].as_str().unwrap_or_default().to_owned()
}

pub trait Outil: Send + Sync {
    fn spec(&self) -> &Spec;
    /// L'outil tel qu'il part dans la demande.
    fn pour_le_modele(&self) -> Value {
        self.spec().pour_le_modele()
    }
    /// Une ligne pour la demande d'accord et le journal.
    fn decrire(&self, arguments: &Value) -> String;
    /// Lancé avec des arguments déjà réparés et vérifiés d'après le schéma.
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>>;
    /// Le même outil quand des programmes peuvent continuer après leur réponse (`programmes`) ; rien : il n'y change rien.
    fn qui_dure(&self, _acces: &Acces) -> Option<Box<dyn Outil>> {
        None
    }
}
