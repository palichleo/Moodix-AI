//! Ce que le serveur garde en mémoire seulement : les créations de l'historique désactivé, les copies d'analyse
//! pour le modèle, et le projet nommé pour une conversation pas encore enregistrée.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::{Map, Value, json};

use super::ecriture::sorties_mut;
use super::retiree;
use super::verification::Copies;

/// Les copies gardées ensemble, au plus : Axolithe reste ouvert des jours, et chaque prise que le modèle regarde en laisse.
/// Celles d'une prise partie d'ici se refont d'après son fichier (`Creations::refaire_les_copies`).
const COPIES_MAX: usize = 32 * 1024 * 1024;

/// Les copies d'analyse de chaque prise, de la première gardée à la dernière.
#[derive(Default)]
pub(super) struct Gardees(VecDeque<((String, String), Copies)>);

impl Gardees {
    pub(super) fn est_vide(&self) -> bool {
        self.0.is_empty()
    }

    fn de(&self, cle: &(String, String)) -> Option<&Copies> {
        self.0
            .iter()
            .find(|(sienne, _)| sienne == cle)
            .map(|(_, copies)| copies)
    }

    /// Celles de `cle`, qui partent d'ici.
    pub(super) fn prendre(&mut self, cle: &(String, String)) -> Copies {
        let rang = self.0.iter().position(|(sienne, _)| sienne == cle);
        rang.and_then(|rang| self.0.remove(rang))
            .map(|(_, copies)| copies)
            .unwrap_or_default()
    }

    /// Garde `copies`, s'il y en a ; les plus anciennes partent au-delà de `COPIES_MAX`, jamais celles-ci.
    pub(super) fn garder(&mut self, cle: (String, String), copies: Copies) {
        if copies.iter().all(Option::is_none) {
            return;
        }
        self.0.push_back((cle, copies));
        let mut poids: usize = self.0.iter().map(|(_, copies)| pese(copies)).sum();
        while poids > COPIES_MAX && self.0.len() > 1 {
            poids -= self.0.pop_front().map_or(0, |(_, copies)| pese(&copies));
        }
    }
}

/// La place des images de `copies`.
fn pese(copies: &Copies) -> usize {
    fn texte(valeur: &Value) -> usize {
        match valeur {
            Value::String(texte) => texte.len(),
            Value::Array(liste) => liste.iter().map(texte).sum(),
            Value::Object(objet) => objet.values().map(texte).sum(),
            Value::Null | Value::Bool(_) | Value::Number(_) => 0,
        }
    }
    copies.iter().flatten().flat_map(Map::values).map(texte).sum()
}

/// Ce que la session garde : les créations jamais écrites (l'historique désactivé), les copies d'analyse pour le
/// modèle, et le projet que la page a nommé pour une conversation pas encore enregistrée.
#[derive(Default)]
pub struct Session {
    pub(super) creations: Mutex<BTreeMap<(String, String), Map<String, Value>>>,
    pub(super) copies: Mutex<Gardees>,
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
        tenir(&self.copies).0.retain(|((de, _), _)| de != conversation);
    }

    /// Oublie tout (l'historique supprimé).
    pub fn vider(&self) {
        tenir(&self.creations).clear();
        tenir(&self.copies).0.clear();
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
        let Some(copies) = copies.de(&cle) else {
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
        tenir(&session.copies).prendre(&cle);
    } else if let Some(rang) = rang {
        let mut gardees = tenir(&session.copies);
        let mut copies = gardees.prendre(&cle);
        if let Some(copie) = copies.get_mut(rang) {
            *copie = None;
        }
        gardees.garder(cle, copies);
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Des jours sans fermer Axolithe : chaque prise que le modèle regarde laisse sa copie.
    #[test]
    fn les_copies_les_plus_anciennes_partent_et_la_derniere_reste() {
        let cle = |rang: usize| ("une".to_string(), rang.to_string());
        let copies = |poids: usize| -> Copies {
            let copie = json!({"analysisDataUrl": "x".repeat(poids), "analysisFrames": [{"time": 0, "url": "x".repeat(poids)}]});
            vec![None, copie.as_object().cloned()]
        };
        let mut gardees = Gardees::default();
        for rang in 0..100 {
            gardees.garder(cle(rang), copies(1024 * 1024));
        }
        assert_eq!(gardees.0.len(), 16);
        assert!(gardees.de(&cle(83)).is_none() && gardees.de(&cle(84)).is_some());
        // Regardée de nouveau, une ancienne redevient la dernière.
        let relues = gardees.prendre(&cle(84));
        gardees.garder(cle(84), relues);
        gardees.garder(cle(100), copies(1024 * 1024));
        assert!(gardees.de(&cle(85)).is_none() && gardees.de(&cle(84)).is_some());
        // Plus grande que toute la place, la dernière est gardée quand même : on va la lire.
        gardees.garder(cle(101), copies(COPIES_MAX));
        assert_eq!(gardees.0.len(), 1);
        assert!(gardees.de(&cle(101)).is_some());
        gardees.garder(cle(102), vec![None]);
        assert!(gardees.de(&cle(102)).is_none());
    }
}
