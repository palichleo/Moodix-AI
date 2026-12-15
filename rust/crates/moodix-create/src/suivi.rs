//! Ce que la boucle de l'agent lit du créateur pendant un tour : les créations acceptées dans ce tour (`turns`), les
//! prises d'un appel (retrouvées après un arrêt), et si un appel donne une consigne à un modèle qui retouche les
//! images (`readsInstruction`).

use serde_json::{Map, Value};

use crate::createur::Createur;
use crate::demande::Contexte;

impl Createur {
    /// Les créations acceptées dans le tour `tour` (`turns`).
    pub fn tours_du_tour(&self, tour: &str) -> u32 {
        self.etat().tours_de(tour)
    }

    /// Les prises rangées pour l'appel `appel` dans la conversation, la plus ancienne d'abord.
    pub async fn prises_de_l_appel_rangees(&self, conversation: &str, appel: &str) -> Vec<Map<String, Value>> {
        let mut fiches: Vec<Map<String, Value>> = self
            .fiches(conversation)
            .await
            .unwrap_or_default()
            .into_iter()
            .filter(|f| f.get("callId").and_then(Value::as_str) == Some(appel))
            .collect();
        fiches.sort_by(|a, b| {
            let date = |f: &Map<String, Value>| f.get("createdAt").and_then(Value::as_str).unwrap_or("").to_string();
            date(a).cmp(&date(b))
        });
        fiches
    }

    /// L'appel donne ses images à un modèle qui lit une consigne (Qwen-Image-Edit) : son prompt de une à trois phrases
    /// n'est pas trop mince (`readsInstruction`).
    pub async fn lit_une_consigne(&self, appel: &Value, conversation: &str) -> bool {
        let nom = appel
            .pointer("/function/name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let Ok(mut arguments) = Self::arguments_de(appel) else {
            return false;
        };
        let images = moodix_agent::catalogue::roles_d_image(&nom);
        if !images
            .iter()
            .any(|role| arguments.get(role).is_some_and(|v| moodix_store::js::vrai(Some(v))))
        {
            return false;
        }
        let contexte = Contexte {
            conversation: conversation.to_string(),
            ..Contexte::default()
        };
        let mut notes = Vec::new();
        let mut avant = Vec::new();
        match self
            .router(&nom, appel, &mut arguments, &contexte, &mut notes, &mut avant)
            .await
        {
            Ok(crate::demande::Routee::Faite(route)) => {
                let pipeline = route
                    .workflow
                    .get("pipeline")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let familles = self.monde().familles();
                !moodix_agent::politiques::prompt_de_famille(&familles, &pipeline, &nom).is_empty()
            }
            Ok(crate::demande::Routee::Manque(_) | crate::demande::Routee::Cloud(_)) | Err(_) => false,
        }
    }
}
