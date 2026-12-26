//! Ce que l'utilisateur avait changé sur la carte, repris par la proposition refaite de son appel.

use serde_json::{Value, json};

use crate::createur::Createur;
use crate::proposition::{Depart, Proposition};

/// Un prompt qui a du texte.
pub(super) fn prompt_ecrit(prompt: &Value) -> Option<&str> {
    prompt
        .as_str()
        .filter(|t| !t.trim_matches(axolithe_core::json::espace).is_empty())
}

impl Createur {
    /// Une proposition refaite de son appel (écartée, ou Axolithe relancé) reprend ce que l'utilisateur avait changé sur
    /// sa carte (`modifs` de celle d'avant). La suivante d'une série ne la recommence pas. Faux : l'un d'eux ne se fait
    /// plus, elle est rendue telle qu'avant lui.
    pub async fn reprendre_les_modifs(&self, refaite: Value, avant: &Value) -> (Value, bool) {
        let suivante = avant.pointer("/series/index").and_then(Value::as_u64).unwrap_or(1) > 1;
        let mut refaite = refaite;
        for modif in avant.get("modifs").and_then(Value::as_array).into_iter().flatten() {
            let mut modif = modif.as_object().cloned().unwrap_or_default();
            if suivante {
                modif.shift_remove("nombre");
            }
            if modif.is_empty() {
                continue;
            }
            let demande = json!({
                "requestId": refaite.get("requestId"),
                "approvalToken": refaite.get("approvalToken"),
                "edits": modif,
            });
            match self.reviser(&demande).await {
                Ok(revue) => refaite = revue,
                Err(probleme) => {
                    tracing::warn!("Un réglage de la carte n'est pas repris : {probleme}");
                    return (refaite, false);
                }
            }
        }
        (refaite, true)
    }

    /// Le départ d'une proposition refaite : celui qu'elle avait, sauf une proposition seule dont le réglage a changé.
    pub(crate) async fn depart_de(&self, proposition: &Proposition) -> bool {
        match proposition.depart {
            Depart::Retenue | Depart::ParClic => false,
            Depart::Suit => true,
            Depart::Seule => crate::execution::part_seule(&self.reglages().await),
        }
    }
}
