//! Le niveau 4 de l'allègement : le début de la conversation remplacé, pour le modèle, par un résumé (le cadre de
//! `cadre`, et le texte du modèle quand il en a écrit un). Ici, où couper : la suite gardée telle quelle commence à
//! une borne sûre (un message de l'utilisateur ou d'Axolithe, jamais un résultat d'outil), le plus tôt possible tant
//! qu'elle tient dans sa place, jamais après le passage en cours ni avant un résumé déjà fait.

use serde_json::Value;

use axolithe_store::allege::Allege;

use super::groupes::{de_l_utilisateur, passage_en_cours};
use super::vue::{images_de, taille};
use crate::valeur::role_est;

/// Le dernier message qui porte un résumé (tout ce qui le précède est déjà résumé) ; rien sans résumé.
pub fn dernier_resume(messages: &[Value]) -> Option<usize> {
    messages.iter().rposition(|m| Allege::de(m).resume.is_some())
}

/// Le premier message gardé tel quel, la suite tenant dans `place` jetons (corrigés) ; rien quand il n'y a rien de
/// nouveau à résumer.
pub fn coupe(messages: &[Value], place: u64, corrige: &dyn Fn(u64) -> u64) -> Option<usize> {
    let protege = passage_en_cours(messages);
    let deja = dernier_resume(messages).unwrap_or(0);
    let borne = |rang: &usize| {
        let message = &messages[*rang];
        de_l_utilisateur(message) || role_est(message, "assistant")
    };
    // En remontant depuis la fin, la suite pesée un message après l'autre : la dernière borne, puis chaque borne d'avant
    // tant que la suite tient.
    let fin = protege.min(messages.len().saturating_sub(1));
    let mut suite: u64 = messages.iter().skip(fin + 1).map(taille).sum();
    let mut trouvee = None;
    for rang in (deja + 1..=fin).rev() {
        suite += taille(&messages[rang]);
        if borne(&rang) {
            if trouvee.is_some() && corrige(suite) > place {
                break;
            }
            trouvee = Some(rang);
        }
    }
    trouvee
}

/// Les images jointes au début résumé que le modèle relit encore, quand elles ne tiennent pas toutes dans `place` jetons, à
/// `image` jetons chacune : les plus récentes, et toujours celles du dernier message quand il `attend` sa réponse. Rien :
/// toutes.
pub fn images_gardees(tete: &[Value], place: u64, image: u64, attend: bool) -> Option<usize> {
    let jointes = images_de(tete).count();
    let dernier = tete.iter().rposition(|m| attend && de_l_utilisateur(m));
    let siennes = dernier.map_or(0, |rang| images_de(&tete[rang..]).count());
    let tiennent = usize::try_from(place / image.max(1)).unwrap_or(usize::MAX);
    Some(tiennent.max(siennes)).filter(|gardees| *gardees < jointes)
}

#[cfg(test)]
mod essais;
