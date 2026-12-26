//! Rien n'attend plus : le tour est dit interrompu. L'effet commencé est retrouvé s'il a laissé sa trace.

use serde_json::Value;

use crate::conduite::Conduite;
use crate::tour::{Effet, EtatTour, Fin};

impl Conduite {
    pub(super) async fn finir_interrompu(&mut self, effet: Option<Effet>) {
        if let Some(Effet::Avis {
            appel,
            prises,
            changement,
            resultat,
        }) = effet
            && self.avis_retrouve(&prises, &changement).await
            && self.messages.last().is_some_and(|m| {
                m.get("tool_calls")
                    .and_then(Value::as_array)
                    .is_some_and(|appels| appels.iter().any(|a| a["id"] == appel.as_str()))
            })
        {
            self.resultat(&appel, resultat);
        }
        self.changer(|d| d.attente = None);
        self.finir(EtatTour::Interrompu, Fin::default()).await;
    }

    /// Chaque prise a-t-elle l'avis demandé ?
    pub(super) async fn avis_retrouve(&self, prises: &[Value], changement: &Value) -> bool {
        let session = self.services.session.clone();
        let prises = prises.to_vec();
        let changement = changement.clone();
        self.services
            .base
            .faire(move |connexion| {
                Ok(prises.iter().all(|prise| {
                    let fiche = axolithe_store::prises::obtenir(
                        connexion,
                        &session,
                        prise["conversationId"].as_str().unwrap_or_default(),
                        prise["id"].as_str().unwrap_or_default(),
                        false,
                    );
                    let rang = prise["index"].as_u64().unwrap_or(0) as usize;
                    fiche
                        .ok()
                        .and_then(|f| f.get("outputs").and_then(|s| s.get(rang)).cloned())
                        .is_some_and(|sortie| {
                            changement.as_object().is_some_and(|voulu| {
                                voulu.iter().all(|(cle, valeur)| match (cle.as_str(), valeur) {
                                    ("favorite", Value::Bool(false)) => {
                                        sortie.get("favorite") != Some(&Value::Bool(true))
                                    }
                                    (_, Value::Null) => sortie.get(cle).is_none_or(Value::is_null),
                                    _ => sortie.get(cle) == Some(valeur),
                                })
                            })
                        })
                }))
            })
            .await
            .unwrap_or(false)
    }
}
