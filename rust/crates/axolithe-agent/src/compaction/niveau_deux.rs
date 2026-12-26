//! Le niveau 2 de l'allègement : les vieux résultats d'outils, du plus ancien au plus récent, jusqu'à la cible. Le
//! modèle garde l'appel (ce qu'il a demandé) et lit à la place où retrouver le résultat : le fichier où il a été
//! gardé entier quand il y en a un, sinon l'appel à refaire.
//!
//! Seuls les outils de l'agent sont concernés, sauf le plan : un résultat de création porte des numéros de prise ou
//! de référence que le modèle doit garder. Un résultat n'est retiré que s'il pèse au moins le double de sa ligne.

use serde_json::Value;

use axolithe_store::allege::Allege;

use super::estimation;
use super::groupes::appels;

/// Le texte d'Agentix, quand le résultat n'a pas été gardé ailleurs.
pub const EFFACE: &str = "[Old tool output cleared to save context. Call the tool again if you still need it.]";

/// Ce que dit un résultat coupé dont le texte entier a été gardé (`axolithe_outils::taille`).
const GARDE_DANS: &str = "full output saved to ";

/// Le texte qui remplace un vieux résultat.
pub fn efface(contenu: &str) -> String {
    let garde = contenu.find(GARDE_DANS).map(|debut| {
        let reste = &contenu[debut + GARDE_DANS.len()..];
        let fin = reste.find([']', '\n']).unwrap_or(reste.len());
        reste[..fin].trim()
    });
    match garde.filter(|chemin| !chemin.is_empty()) {
        Some(chemin) => format!(
            "[Old tool output cleared to save context. The full output is saved to {chemin}; read it if you still need it.]"
        ),
        None => EFFACE.to_string(),
    }
}

/// Ce que le niveau 2 retire.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Niveau2 {
    pub marques: Vec<(usize, Allege)>,
    /// Les jetons gagnés, corrigés.
    pub gagne: u64,
}

/// Le niveau 2 : de quoi gagner `a_gagner` jetons. `effacables` : les outils dont un résultat peut partir ;
/// `protege` : le premier message qui ne s'allège jamais ; `corrige` : une estimation corrigée par le compte du
/// modèle ; `deja` : les messages que le niveau 1 vient de marquer.
pub fn niveau_deux(
    messages: &[Value],
    protege: usize,
    effacables: &[String],
    a_gagner: u64,
    corrige: &dyn Fn(u64) -> u64,
    deja: &[usize],
) -> Niveau2 {
    let mut fait = Niveau2::default();
    for appel in appels(messages) {
        if fait.gagne >= a_gagner {
            break;
        }
        let Some(rang) = appel.resultat else { continue };
        let message = &messages[rang];
        let marque = Allege::de(message);
        if rang >= protege || marque.texte.is_some() || deja.contains(&rang) || !effacables.contains(&appel.nom) {
            continue;
        }
        let contenu = message.get("content").and_then(Value::as_str).unwrap_or_default();
        let texte = efface(contenu);
        let mut remplace = message.clone();
        remplace["content"] = Value::String(texte.clone());
        let (avant, apres) = (
            corrige(estimation::message(message)),
            corrige(estimation::message(&remplace)),
        );
        if avant < 2 * apres {
            continue;
        }
        fait.gagne += avant - apres;
        fait.marques.push((
            rang,
            Allege {
                texte: Some(texte),
                ..marque
            },
        ));
    }
    fait
}

#[cfg(test)]
mod essais;
