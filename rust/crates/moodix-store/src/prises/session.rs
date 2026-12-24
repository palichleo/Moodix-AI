//! Ce que le serveur garde en mémoire seulement : les créations de l'historique désactivé, les copies d'analyse
//! pour le modèle, et le projet nommé pour une conversation pas encore enregistrée.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::{Map, Value, json};

use super::ecriture::sorties_mut;
use super::retiree;
use super::verification::Copies;

/// Ce que la session garde : les créations jamais écrites (l'historique désactivé), les copies d'analyse pour le
/// modèle, et le projet que la page a nommé pour une conversation pas encore enregistrée.
#[derive(Default)]
pub struct Session {
    pub(super) creations: Mutex<BTreeMap<(String, String), Map<String, Value>>>,
    pub(super) copies: Mutex<HashMap<(String, String), Copies>>,
    projets_nommes: Mutex<HashMap<String, String>>,
}

pub(super) fn tenir<T>(verrou: &Mutex<T>) -> MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Session {
    /// Le projet qu'une page a nommé pour une conversation qu'elle n'a pas encore enregistrée.
    pub fn nommer_projet(&self, conversation: &str, projet: &str) {
        tenir(&self.projets_nommes).insert(conversation.to_string(), projet.to_string());
    }

    pub(super) fn projet_nomme(&self, conversation: &str) -> Option<String> {
        tenir(&self.projets_nommes).get(conversation).cloned()
    }

    pub fn creation(&self, conversation: &str, creation: &str) -> Option<Map<String, Value>> {
        tenir(&self.creations)
            .get(&(conversation.to_string(), creation.to_string()))
            .cloned()
    }

    /// Les créations de la session, d'une conversation ou de toutes.
    pub fn creations(&self, conversation: Option<&str>) -> Vec<Map<String, Value>> {
        tenir(&self.creations)
            .iter()
            .filter(|((de, _), _)| conversation.is_none_or(|voulue| de == voulue))
            .map(|(_, creation)| creation.clone())
            .collect()
    }

    /// Oublie ce que la session tient d'une conversation (supprimée).
    pub fn oublier_conversation(&self, conversation: &str) {
        tenir(&self.creations).retain(|(de, _), _| de != conversation);
        tenir(&self.copies).retain(|(de, _), _| de != conversation);
    }

    /// Oublie tout (l'historique supprimé).
    pub fn vider(&self) {
        tenir(&self.creations).clear();
        tenir(&self.copies).clear();
    }

    /// Une création avec ses copies d'analyse de la session (`#withAnalysis`), quand on demande les images.
    pub fn avec_copies(&self, creation: &Map<String, Value>, images: bool, rang: Option<usize>) -> Map<String, Value> {
        let mut avec = creation.clone();
        if !images {
            return avec;
        }
        let cle = (
            creation
                .get("conversationId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            creation
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
        );
        let copies = tenir(&self.copies);
        let Some(copies) = copies.get(&cle) else {
            return avec;
        };
        if let Some(Value::Array(sorties)) = avec.get_mut("outputs") {
            for (ici, sortie) in sorties.iter_mut().enumerate() {
                if retiree(sortie) || rang.is_some_and(|rang| rang != ici) {
                    continue;
                }
                if let (Some(Some(copie)), Some(sortie)) = (copies.get(ici), sortie.as_object_mut()) {
                    for cle in ["analysisDataUrl", "analysisFrames"] {
                        if let Some(valeur) = copie.get(cle) {
                            sortie.insert(cle.into(), valeur.clone());
                        }
                    }
                }
            }
        }
        avec
    }
}

/// Une sortie retirée de la session (l'historique désactivé), ou la création entière.
pub fn retirer_de_la_session(session: &Session, conversation: &str, creation: &str, rang: Option<usize>) {
    let cle = (conversation.to_string(), creation.to_string());
    let mut creations = tenir(&session.creations);
    let entiere = match (rang, creations.get_mut(&cle)) {
        (Some(rang), Some(gardee)) => {
            let Some(sorties) = sorties_mut(gardee) else {
                return;
            };
            let autres = sorties
                .iter()
                .enumerate()
                .any(|(ici, sortie)| ici != rang && !retiree(sortie));
            if autres && let Some(sortie) = sorties.get_mut(rang) {
                *sortie = json!({ "removed": true });
            }
            !autres
        }
        (None, _) | (Some(_), None) => true,
    };
    if entiere {
        creations.remove(&cle);
        tenir(&session.copies).remove(&cle);
    } else if let (Some(rang), Some(copies)) = (rang, tenir(&session.copies).get_mut(&cle))
        && let Some(copie) = copies.get_mut(rang)
    {
        *copie = None;
    }
}
