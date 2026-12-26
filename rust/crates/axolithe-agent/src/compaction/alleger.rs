//! L'arbre d'un allègement : le niveau 1 en entier, toujours ; puis les niveaux suivants seulement tant que la
//! demande dépasse la cible (2 : les vieux résultats d'outils ; 3 : les réflexions des anciennes réponses). Ce qui
//! est rendu, ce sont les marques à poser sur les messages : la conversation n'est jamais touchée ici.
//! Les niveaux 2 et 3 laissent d'abord le travail en cours : le modèle relirait ce qu'il vient de lire, qui partirait
//! encore. Un résumé (niveau 4) recopie ce qu'il y a trouvé ; ils n'y touchent que s'il n'y en a pas.

use serde_json::Value;

use axolithe_store::allege::Allege;

use super::groupes::{passage_en_cours, travail_en_cours};
use super::niveau_deux::niveau_deux;
use super::niveau_quatre::dernier_resume;
use super::niveau_trois::niveau_trois;
use super::niveau_un::{Niveau1, niveau_un};
use super::vue::taille;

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
    /// Le travail en cours part aussi (niveaux 2 et 3) : aucun résumé n'en gardera ce qu'il a trouvé.
    pub travail: bool,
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
    corrige(taille(message)).saturating_sub(corrige(taille(&marque_avec)))
}

/// Où commence ce que le modèle relit message par message. Ce qu'un résumé remplace n'est plus dans la demande : l'alléger encore
/// ne lui rendrait aucune place.
fn debut(messages: &[Value]) -> usize {
    dernier_resume(messages).unwrap_or(0)
}

/// Le niveau 1 seul, sur ce que le modèle relit.
pub fn sans_perte(messages: &[Value]) -> Niveau1 {
    let debut = debut(messages);
    let suite = &messages[debut..];
    let mut fait = niveau_un(suite, passage_en_cours(suite));
    fait.marques.iter_mut().for_each(|(rang, _)| *rang += debut);
    fait
}

/// L'allègement de la conversation.
pub fn alleger(entree: &Entree<'_>) -> Allegement {
    let debut = debut(entree.messages);
    let mut fait = alleger_la_suite(&Entree {
        messages: &entree.messages[debut..],
        ..*entree
    });
    fait.marques.iter_mut().for_each(|(rang, _)| *rang += debut);
    fait
}

fn alleger_la_suite(entree: &Entree<'_>) -> Allegement {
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
    let protege = if entree.travail {
        protege
    } else {
        protege.min(travail_en_cours(messages))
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
