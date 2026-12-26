//! Retrouver ce qui s'est dit dans une ancienne conversation (`recall`) : quelques passages d'après des mots, ou la conversation
//! entière d'un passage par son numéro. La recherche est celle de la base, donnée par la boucle (`Anciennes`).
//!
//! Avec un modèle en ligne, ce que l'outil rend part chez son service : l'accord est demandé avant (genre `Conversations`), une
//! fois par réponse. Un sous-agent n'a jamais cet outil.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use crate::accord::{Contexte, Demande, Genre};
use crate::outil::{Echec, Outil, Rendu, Spec};
use crate::taille::Limites;
use crate::workspace::Lieu;

pub const NOM: &str = "recall";
/// Aucune conversation n'a ce passage.
pub const INCONNU: &str = "No passage has this number.";

/// Ce que la recherche rend : ce que le modèle lit, et ce que l'étape montre (`conversations` ou `conversation`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Trouve {
    pub texte: String,
    pub vue: Value,
    /// Le nom de la conversation ouverte ; vide pour une recherche.
    pub titre: String,
}

/// Où chercher : les conversations de l'utilisateur, sauf celle en cours.
pub trait Anciennes: Send + Sync {
    fn chercher(&self, mots: String) -> BoxFuture<'_, Result<Trouve, Echec>>;
    /// Rien : aucune conversation n'a ce passage.
    fn ouvrir(&self, numero: i64) -> BoxFuture<'_, Result<Option<Trouve>, Echec>>;
}

pub struct Rappeler {
    spec: Spec,
    anciennes: Box<dyn Anciennes>,
    limites: Limites,
    /// L'utilisateur a dit oui pendant cette réponse.
    accorde: AtomicBool,
}

/// Le texte de la mesure du 25/12, dans son ordre : ne pas le changer sans mesurer de nouveau.
fn spec() -> Spec {
    Spec {
        nom: NOM.into(),
        description: "Search what was said with this user in earlier conversations. Use it as soon as the user refers to something \
                      you cannot see here: something you made, said or decided together before. Returns short dated passages, each \
                      with a number. If none is about it, try other words once, then say you did not find it: never guess."
            .into(),
        parametres: json!({
            "type": "object",
            "additionalProperties": false,
            "properties": {
                "words": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "About 10 single words the user or you may have written then: the names of things, their \
                                    synonyms, what the subject is usually called. All are looked for at once; a word that is not \
                                    there costs nothing.",
                },
                "open": {
                    "type": "integer",
                    "description": "The number of a passage, to read its whole conversation.",
                },
            },
        }),
    }
}

/// Le passage que l'appel ouvre ; rien : il cherche.
pub fn ouvre(arguments: &Value) -> Option<i64> {
    arguments["open"].as_i64()
}

fn mots(arguments: &Value) -> String {
    let mots = arguments["words"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str);
    mots.collect::<Vec<_>>().join(" ")
}

impl Rappeler {
    pub fn new(anciennes: Box<dyn Anciennes>, limites: Limites) -> Self {
        Rappeler {
            spec: spec(),
            anciennes,
            limites,
            accorde: AtomicBool::new(false),
        }
    }

    async fn obtenir(&self, ouvre: bool, detail: &str, contexte: &Contexte<'_>) -> Result<(), Echec> {
        if self.accorde.load(Ordering::Relaxed) {
            return Ok(());
        }
        let genre = Genre::Conversations { ouvre };
        contexte
            .obtenir(Demande::lecture(
                NOM,
                genre,
                detail.into(),
                PathBuf::new(),
                Lieu::Dehors,
            ))
            .await?;
        self.accorde.store(true, Ordering::Relaxed);
        Ok(())
    }

    async fn rappeler(&self, arguments: &Value, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let trouve = if let Some(numero) = ouvre(arguments) {
            // Lue ici d'abord, pour nommer la conversation dans la demande : rien n'en part sans l'accord.
            let Some(trouve) = self.anciennes.ouvrir(numero).await? else {
                return Ok(Rendu::Texte(INCONNU.into()));
            };
            self.obtenir(true, &trouve.titre, contexte).await?;
            trouve
        } else {
            let mots = mots(arguments);
            if mots.trim().is_empty() {
                return Err(Echec::new(
                    "give \"words\" to search for, or \"open\" with the number of a passage.",
                ));
            }
            self.obtenir(false, &mots, contexte).await?;
            self.anciennes.chercher(mots).await?
        };
        Ok(Rendu::Conversations {
            texte: self.limites.borner(&trouve.texte),
            vue: trouve.vue,
            titre: trouve.titre,
        })
    }
}

impl Outil for Rappeler {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn pour_le_modele(&self) -> Value {
        json!({
            "type": "function",
            "function": {
                "name": self.spec.nom,
                "description": self.spec.description,
                "parameters": self.spec.parametres,
            },
        })
    }
    fn decrire(&self, arguments: &Value) -> String {
        ouvre(arguments).map_or_else(|| mots(arguments), |numero| numero.to_string())
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(self.rappeler(arguments, contexte))
    }
}

#[cfg(test)]
mod essais;
