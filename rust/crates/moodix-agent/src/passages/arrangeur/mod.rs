//! L'arrangeur de la Bobine : une demande écrite dans la Bobine (« invente la suite »), posée au modèle de chat à
//! part (lib/arrange.mjs). Les messages sont ceux de `demande` (lib/arrange-prompt.mjs), la réponse est lue par
//! `lecture` (public/montage-arrange.mjs). Rien n'est posé ici : le plan lu est rendu à qui l'a demandé, pour la page
//! qui le pose sur la bobine.
//!
//! Une réponse, sans flux ni réflexion à voix haute, dans un délai à elle. Le modèle local lit la forme simple des
//! consignes, un autre modèle leur entier. Une réponse qui ne se lit pas comme un plan est redemandée une fois, avec
//! ce qu'elle disait et ce qui n'allait pas ; jamais plus : l'utilisateur l'attend.

pub mod au_fil;
pub mod bobine;
pub mod demande;
pub mod lecture;

use std::time::Duration;

use moodix_core::{Annulation, Code, Probleme};
use serde_json::{Value, json};

use super::demande::{self as appel, Demander, Echec, Reponse};
use lecture::Lu;

/// Le plan d'une demande, et combien de fois il a été demandé (1, ou 2 quand il l'a été de nouveau).
#[derive(Debug, Clone, PartialEq)]
pub struct Arrange {
    pub lu: Lu,
    pub essais: u8,
}

/// Pourquoi il n'y a pas de plan.
#[derive(Debug, Clone)]
pub enum PasDePlan {
    /// Dit dans les mots de l'utilisateur : un modèle pas prêt, un refus, deux réponses illisibles.
    Raison(Probleme),
    /// Trop lente ou arrêtée : dit par qui l'a demandée.
    Echec(Echec),
}

/// Une réponse : le plan, une raison de n'en pas avoir, ou ce qu'elle disait et pourquoi elle ne se lit pas.
enum Tour {
    Plan(Lu),
    Raison(Probleme),
    Illisible { dit: String, faute: String },
}

/// Ce qui est envoyé au modèle pour ces messages. (Un plan de quelques prises, chacune dite en une ou deux phrases, avec
/// de la place pour un film plus long.)
pub fn corps(messages: Value) -> Value {
    appel::corps(messages, 1500, 0.6)
}

/// Les messages d'une nouvelle demande quand la réponse `dit` ne se lit pas comme un plan : les mêmes, sa réponse, puis
/// ce qui n'allait pas et la forme du plan.
pub fn redemande(messages: &Value, dit: &str, faute: &str, simple: bool) -> Value {
    let mut encore = messages.as_array().cloned().unwrap_or_default();
    encore.push(json!({ "role": "assistant", "content": dit }));
    encore.push(demande::message_de_reprise(faute, simple));
    Value::Array(encore)
}

async fn demander<M: Demander>(
    modele: &M,
    messages: Value,
    delai: Duration,
    arret: Option<&Annulation>,
) -> Result<Tour, Echec> {
    match appel::demander(modele, corps(messages), false, delai, arret).await? {
        Reponse::Refusee { statut, .. } => Ok(Tour::Raison(
            Probleme::new(Code::ModeleChatRefuse).avec("statut", statut),
        )),
        Reponse::Corps(corps) => {
            let dit = appel::contenu(&corps).cloned().unwrap_or(Value::Null);
            Ok(match lecture::lire(&dit) {
                Ok(lu) => Tour::Plan(lu),
                Err(faute) => Tour::Illisible {
                    dit: dit.as_str().unwrap_or_default().to_string(),
                    faute: faute.texte(),
                },
            })
        }
    }
}

/// Le plan d'une demande (`arrangePlan`). Une demande vide en est une : « continue le film ».
pub async fn arranger<M: Demander>(
    demande: &demande::Demande<'_>,
    modele: &M,
    delai: Duration,
    arret: Option<&Annulation>,
) -> Result<Arrange, PasDePlan> {
    let etat = modele.etat();
    if !etat.pret {
        return Err(PasDePlan::Raison(Probleme::new(Code::ModeleChatPasPret)));
    }
    let simple = etat.local;
    let demande = demande::Demande { simple, ..*demande };
    let messages = demande::messages(&demande);
    let premier = demander(modele, messages.clone(), delai, arret)
        .await
        .map_err(PasDePlan::Echec)?;
    let (dit, faute) = match premier {
        Tour::Plan(lu) => return Ok(Arrange { lu, essais: 1 }),
        Tour::Raison(raison) => return Err(PasDePlan::Raison(raison)),
        Tour::Illisible { dit, faute } => (dit, faute),
    };
    // Redemandé une fois.
    match demander(modele, redemande(&messages, &dit, &faute, simple), delai, arret)
        .await
        .map_err(PasDePlan::Echec)?
    {
        Tour::Plan(lu) => Ok(Arrange { lu, essais: 2 }),
        Tour::Raison(raison) => Err(PasDePlan::Raison(raison)),
        Tour::Illisible { .. } => Err(PasDePlan::Raison(Probleme::new(Code::ArrangePasDePlan))),
    }
}

#[cfg(test)]
mod essais;
