//! L'arbre d'un allègement : le niveau 1 en entier, toujours ; puis les niveaux suivants seulement tant que la
//! demande dépasse la cible (2 : les vieux résultats d'outils ; 3 : les réflexions des anciennes réponses). Ce qui
//! est rendu, ce sont les marques à poser sur les messages : la conversation n'est jamais touchée ici.

use serde_json::Value;

use moodix_store::allege::Allege;

use super::estimation;
use super::groupes::passage_en_cours;
use super::niveau_deux::niveau_deux;
use super::niveau_trois::niveau_trois;
use super::niveau_un::niveau_un;

/// Ce qu'il faut pour alléger.
pub struct Entree<'a> {
    pub messages: &'a [Value],
    /// La taille de la demande maintenant (comptée, ou estimée puis corrigée).
    pub taille: u64,
    /// La cible (C).
    pub cible: u64,
    /// Les outils dont un vieux résultat peut partir (niveau 2).
    pub effacables: &'a [String],
    /// Une estimation corrigée par ce que le modèle a compté.
    pub corrige: &'a dyn Fn(u64) -> u64,
    /// Le modèle relit les réflexions passées (un modèle local) : le niveau 3 peut les retirer.
    pub reflexions: bool,
}

/// Un allègement : les marques à poser, la taille attendue après, ce qui a été retiré par niveau.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Allegement {
    pub marques: Vec<(usize, Allege)>,
    pub avant: u64,
    pub apres: u64,
    pub lectures: usize,
    pub images: usize,
    pub resultats: usize,
    pub reflexions: usize,
    /// Le début de la conversation a été remplacé par un résumé (niveau 4, fait par la boucle).
    pub resume: bool,
}

impl Allegement {
    pub fn vide(&self) -> bool {
        self.marques.is_empty()
    }
}

/// Ce qu'une marque fait gagner, en jetons corrigés.
fn gain(messages: &[Value], rang: usize, marque: &Allege, corrige: &dyn Fn(u64) -> u64) -> u64 {
    let message = &messages[rang];
    let mut marque_avec = message.clone();
    marque_avec["allege"] = marque.json();
    let apres = super::vue::vue(std::slice::from_ref(&marque_avec));
    corrige(estimation::message(message)).saturating_sub(corrige(estimation::messages(&apres)))
}

/// L'allègement de la conversation.
pub fn alleger(entree: &Entree<'_>) -> Allegement {
    let messages = entree.messages;
    let protege = passage_en_cours(messages);
    let un = niveau_un(messages, protege);
    let gagne_un: u64 = un
        .marques
        .iter()
        .map(|(rang, marque)| gain(messages, *rang, marque, entree.corrige))
        .sum();
    let mut fait = Allegement {
        avant: entree.taille,
        apres: entree.taille.saturating_sub(gagne_un),
        lectures: un.lectures,
        images: un.images,
        marques: un.marques,
        ..Allegement::default()
    };
    if fait.apres > entree.cible {
        let deja: Vec<usize> = fait.marques.iter().map(|(rang, _)| *rang).collect();
        let deux = niveau_deux(
            messages,
            protege,
            entree.effacables,
            fait.apres - entree.cible,
            entree.corrige,
            &deja,
        );
        fait.apres = fait.apres.saturating_sub(deux.gagne);
        fait.resultats = deux.marques.len();
        fait.marques.extend(deux.marques);
    }
    if fait.apres > entree.cible && entree.reflexions {
        let trois = niveau_trois(messages, protege, fait.apres - entree.cible, entree.corrige);
        fait.apres = fait.apres.saturating_sub(trois.gagne);
        fait.reflexions = trois.marques.len();
        fait.marques.extend(trois.marques);
    }
    fait.marques.sort_by_key(|(rang, _)| *rang);
    fait
}

#[cfg(test)]
mod essais;
