//! Ce qu'il y a à retenir du dernier message de l'utilisateur : de petites questions à part, posées au modèle de chat après sa
//! réponse, une seule chose à la fois, puis vérifiées ici. Le modèle propose, le programme décide.
//!
//! - `demande` : ce que le message dit de neuf, au caractère près comme la question a été mesurée ;
//! - `cacher` : ce que l'utilisateur n'a pas écrit lui-même (collé, cité) n'y entre pas ;
//! - `lire` : la réponse du modèle ;
//! - `verifier` : ce qui en est gardé ;
//! - `depart` : ce que le message rend faux, ou que l'utilisateur veut voir oublié ;
//! - `secrets` : ce qui n'est jamais retenu.

pub mod cacher;
pub mod demande;
mod depart;
pub mod lire;
mod mots;
pub mod secrets;
pub mod verifier;

use std::time::Duration;

use axolithe_core::Annulation;
use axolithe_store::souvenirs::Souvenir;
use axolithe_store::souvenirs::a_retenir::{ALire, Trouve};
use serde_json::Value;

use self::demande::Question;
use super::demande::{Demander, Echec, Reponse, contenu, demander};

/// Une question de quelques mots : bien plus long, le modèle ne répond plus.
const DELAI: Duration = Duration::from_secs(120);

/// Ce que `lu` donne à retenir, et la panne qui a coupé les questions : ce qui était déjà trouvé reste bon.
pub async fn retenir<M: Demander>(modele: &M, lu: &ALire, arret: Option<&Annulation>) -> (Vec<Trouve>, Option<Echec>) {
    let mut trouves = Vec::new();
    let message = cacher::dernier_message(&lu.message);
    // Des images seules, un collage seul : l'utilisateur n'a rien dit.
    if cacher::sans_les_caches(&message).trim().is_empty() {
        return (trouves, None);
    }
    let coupe = chercher(modele, lu, &message, &mut trouves, arret).await.err();
    (trouves, coupe)
}

async fn chercher<M: Demander>(
    modele: &M,
    lu: &ALire,
    message: &str,
    trouves: &mut Vec<Trouve>,
    arret: Option<&Annulation>,
) -> Result<(), Echec> {
    let schema = modele.etat().local;
    let mut question = Question::new(lu, message);
    let texte = dire(modele, question.corps(schema), arret).await?;
    let proposes = lire::proposes(&texte).ok_or_else(|| Echec::Autre("réponse illisible".into()))?;
    *trouves = verifier::verifier(&question, lu, &proposes);
    // Une ligne après l'autre, tant qu'il en tombe une.
    while !question.gardes.is_empty() {
        let texte = dire(modele, depart::laquelle(&question, schema), arret).await?;
        let Some(ancien) = depart::designee(&question, &texte) else {
            break;
        };
        let Some(devient) = relire(modele, &question, ancien, arret).await? else {
            break;
        };
        verifier::remplacer(message, trouves, ancien, &devient);
        question.gardes.retain(|garde| garde.id != ancien.id);
    }
    Ok(())
}

/// Ce que devient la ligne `ancien`, relue seule ; vide, elle est à oublier. `None` : elle tient, ou une réponse ne se lit pas.
async fn relire<M: Demander>(
    modele: &M,
    question: &Question<'_>,
    ancien: &Souvenir,
    arret: Option<&Annulation>,
) -> Result<Option<String>, Echec> {
    let schema = modele.etat().local;
    let oui = async |corps: Value| Ok::<_, Echec>(depart::reponse(&dire(modele, corps, arret).await?));
    if oui(depart::dite_changee(question, ancien, schema)).await? != Some(true)
        || oui(depart::tient(question, ancien, schema)).await? != Some(false)
    {
        return Ok(None);
    }
    // C'est ce message qui la fait tomber : après un message qui ne dit rien, elle tient. Un modèle qui répond toujours pareil
    // n'efface donc rien.
    if oui(depart::tient(&Question::rien(), ancien, schema)).await? != Some(true) {
        return Ok(None);
    }
    match oui(depart::autre(question, ancien, schema)).await? {
        Some(true) => {
            let texte = dire(modele, depart::devient(question, ancien, schema), arret).await?;
            Ok(depart::ses_mots(&texte).filter(|mots| !mots.is_empty()))
        }
        Some(false) => Ok(Some(String::new())),
        None => Ok(None),
    }
}

/// Ce que le modèle répond à une de ces questions.
async fn dire<M: Demander>(modele: &M, corps: Value, arret: Option<&Annulation>) -> Result<String, Echec> {
    match demander(modele, corps, true, DELAI, arret).await? {
        Reponse::Corps(corps) => Ok(contenu(&corps).and_then(Value::as_str).unwrap_or_default().to_string()),
        Reponse::Refusee { statut, texte } => Err(Echec::Autre(format!("refusée ({statut}) : {texte}"))),
    }
}

#[cfg(test)]
mod essais;
