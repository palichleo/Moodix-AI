//! Une création qui n'est pas allée au bout (refusée, arrêtée, ratée, restée sans réponse) garde à côté de son résultat
//! ce qu'il faut pour revenir telle quelle, sans redemander au modèle, qui n'en lit rien (`axolithe_store::a_reprendre`).

use serde_json::Value;

use super::Conduite;
use axolithe_agent::transcription;
use axolithe_store::a_reprendre::{CHAMP, PART, Reprise};

impl Conduite {
    /// Ce que son résultat garde. `part` : où elle en était, arrêtée en route.
    pub(super) fn laisser_a_reprendre(&mut self, appel: &str, reprise: &Reprise, part: Option<f64>) {
        let sien = self
            .messages
            .iter_mut()
            .rev()
            .find(|m| m["role"] == "tool" && m["tool_call_id"] == appel);
        if let Some(message) = sien.and_then(Value::as_object_mut) {
            message.insert(CHAMP.into(), reprise.json());
            if let Some(part) = part {
                message.insert(PART.into(), part.into());
            }
        }
    }

    /// Restée sans réponse : son appel prend le résultat qu'il a dans ce cas, avec ses réglages.
    pub(super) fn sans_reponse(&mut self, appel: &str, demande: &Value) {
        self.messages = transcription::appels_fermes(&self.messages);
        self.laisser_a_reprendre(appel, &Reprise::de(demande, false), None);
    }
}
