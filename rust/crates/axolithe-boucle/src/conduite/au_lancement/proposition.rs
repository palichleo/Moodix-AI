//! Une proposition qui attendait « Générer » attend encore : proposée de nouveau (un nouveau jeton), elle reprend où elle
//! était.

use serde_json::Value;

use crate::conduite::creation::Apres;
use crate::conduite::{Arret, Conduite};

/// L'image suivante d'une série n'est jamais reproposée : ce serait une série neuve.
pub(super) fn suite_de_serie(demande: &Value) -> bool {
    demande
        .pointer("/series/index")
        .and_then(Value::as_u64)
        .is_some_and(|rang| rang > 1)
}

impl Conduite {
    pub(super) async fn reprendre_la_proposition(&mut self, appel: &str, demande: &Value) -> Result<(), Arret> {
        let Some(nouvelle) = self.reproposer(demande).await else {
            self.sans_reponse(appel, demande);
            return Err(Arret::Arrete);
        };
        match self.creer(nouvelle).await? {
            Apres::Suite => self.boucle().await,
            Apres::Fin => Ok(()),
        }
    }
}
