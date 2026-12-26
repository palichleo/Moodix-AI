//! Ce que l'étape « Montre » garde d'une maquette (son champ `apercu`), avec le message d'Axolithe : de quoi refaire son bloc
//! après un rechargement. L'adresse n'y est pas : elle porte une clé (`GET /api/apercus/{conversation}` la donne).

use serde_json::{Map, Value, json};

use crate::js::espaces_reduits;
use crate::texte::debut;

/// Un nom de fichier, au plus ; une erreur, au plus (en unités UTF-16).
const NOM_MAX: usize = 200;
const ERREUR_MAX: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Etat {
    /// Gardée, et montrée à l'utilisateur.
    Affichee,
    /// Et le modèle en a reçu l'image.
    Regardee,
    /// Son script tournait sans fin, ou elle a voulu ouvrir une autre page : elle ne se rouvre pas d'elle-même.
    Arretee,
    /// Rien n'a pu être montré.
    Erreur,
}

impl Etat {
    pub fn nom(self) -> &'static str {
        match self {
            Etat::Affichee => "affichee",
            Etat::Regardee => "regardee",
            Etat::Arretee => "arretee",
            Etat::Erreur => "erreur",
        }
    }

    fn depuis(nom: &str) -> Option<Etat> {
        [Etat::Affichee, Etat::Regardee, Etat::Arretee, Etat::Erreur]
            .into_iter()
            .find(|etat| etat.nom() == nom)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Vue {
    pub etat: Etat,
    /// Le nom du fichier.
    pub nom: String,
    /// Sa version, quand elle a été gardée : son numéro dans la conversation, son rang, et la taille de l'écran.
    pub version: Option<Gardee>,
    /// Combien de défauts le relevé a trouvés ; rien : il n'a pas pu se faire.
    pub defauts: Option<u32>,
    /// Pourquoi elle n'est pas montrée, ou pas vérifiée.
    pub erreur: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Gardee {
    pub numero: u32,
    pub version: u32,
    pub largeur: u32,
    pub hauteur: u32,
}

impl Vue {
    /// Tenue dans ses tailles.
    pub fn tenue(self) -> Vue {
        Vue {
            nom: debut(&espaces_reduits(&self.nom), NOM_MAX).to_string(),
            erreur: self
                .erreur
                .map(|erreur| debut(erreur.trim(), ERREUR_MAX).to_string())
                .filter(|erreur| !erreur.is_empty()),
            ..self
        }
    }

    pub fn json(&self) -> Value {
        let mut objet = Map::new();
        objet.insert("etat".into(), json!(self.etat.nom()));
        objet.insert("nom".into(), json!(self.nom));
        if let Some(gardee) = self.version {
            objet.insert("numero".into(), json!(gardee.numero));
            objet.insert("version".into(), json!(gardee.version));
            objet.insert("largeur".into(), json!(gardee.largeur));
            objet.insert("hauteur".into(), json!(gardee.hauteur));
        }
        if let Some(defauts) = self.defauts {
            objet.insert("defauts".into(), json!(defauts));
        }
        if let Some(erreur) = &self.erreur {
            objet.insert("erreur".into(), json!(erreur));
        }
        Value::Object(objet)
    }

    /// Relue ; rien quand elle n'a pas sa forme : une maquette montrée a une version.
    pub fn lire(valeur: &Value) -> Option<Vue> {
        let nombre = |cle: &str| {
            valeur
                .get(cle)
                .and_then(Value::as_u64)
                .and_then(|n| u32::try_from(n).ok())
        };
        let etat = Etat::depuis(valeur.get("etat")?.as_str()?)?;
        let version = (|| {
            Some(Gardee {
                numero: nombre("numero")?,
                version: nombre("version")?,
                largeur: nombre("largeur")?,
                hauteur: nombre("hauteur")?,
            })
        })();
        if version.is_none() && etat != Etat::Erreur {
            return None;
        }
        Some(
            Vue {
                etat,
                nom: valeur.get("nom")?.as_str()?.to_string(),
                version,
                defauts: nombre("defauts"),
                erreur: valeur.get("erreur").and_then(Value::as_str).map(str::to_string),
            }
            .tenue(),
        )
    }
}
