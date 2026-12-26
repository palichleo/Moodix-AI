//! Les résultats des créations de la file arrivés pendant une réponse (23/12) : le serveur ne les écrit dans la conversation
//! qu'à la fin de cette réponse, avec leur fiche ; le modèle, lui, les lit dès sa demande suivante, à la place de « elle
//! attend son tour ». La conversation gardée ne change pas ici.

use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::Conduite;
use axolithe_agent::creation::est_en_file;

/// Le temps qu'a, depuis la fin d'une création attendue, son résultat pour arriver : il la suit pas à pas (250 ms).
const ARRIVEE_MAX: Duration = Duration::from_secs(1);
const REGARD: Duration = Duration::from_millis(25);

impl Conduite {
    /// Dans la demande au modèle, chaque résultat arrivé prend la place de celui de son appel.
    pub(super) fn dire_les_resultats(&self, demande: &mut Value) {
        let arrives = self.services.creations.resultats_arrives(&self.vivant.conversation);
        for (appel, contenu) in arrives {
            for cle in ["messages", axolithe_agent::corps::ENTIERE] {
                let messages = demande.get_mut(cle).and_then(Value::as_array_mut);
                for message in messages.into_iter().flatten().filter(|m| repond_a(m, &appel)) {
                    message["content"] = json!(contenu);
                }
            }
        }
    }

    /// Combien de créations de cette conversation attendent encore leur résultat.
    pub(super) fn sans_resultat(&self) -> usize {
        let en_file = |m: &&Value| m["role"] == "tool" && m["content"].as_str().is_some_and(est_en_file);
        let attendent: Vec<&Value> = self.messages.iter().filter(en_file).collect();
        if attendent.is_empty() {
            return 0;
        }
        let arrives = self.services.creations.resultats_arrives(&self.vivant.conversation);
        let venu = |m: &Value| arrives.iter().any(|(appel, _)| repond_a(m, appel));
        attendent.into_iter().filter(|m| !venu(m)).count()
    }

    /// La création attendue a fini à `depuis` : si elle était de cette conversation, son résultat arrive dans un instant.
    /// `avant` : combien en attendaient un pendant qu'elle se faisait. Le retour du modèle sur la carte compte dedans.
    pub(super) async fn laisser_arriver(&self, avant: usize, depuis: Instant) {
        while avant > 0
            && self.sans_resultat() == avant
            && depuis.elapsed() < ARRIVEE_MAX
            && !self.vivant.annulation.est_annulee()
        {
            tokio::time::sleep(REGARD).await;
        }
    }
}

fn repond_a(message: &Value, appel: &str) -> bool {
    message["role"] == "tool" && message["tool_call_id"] == appel
}
