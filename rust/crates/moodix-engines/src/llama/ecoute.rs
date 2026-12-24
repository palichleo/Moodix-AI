//! Ce que le gabarit d'un modèle écoute de la réflexion, demandé à son moteur à l'ouverture (`/apply-template` : le texte
//! d'une demande, sans rien calculer sur la carte). Deux demandes pour un gabarit qui lit `enable_thinking`, la plupart ;
//! une par mot de plus pour les autres.

use std::time::Duration;

use moodix_models::effort::{Effort, INVENTE, MOTS};
use serde_json::{Map, Value, json};

/// Un moteur qui ne répond pas en ce temps : comme s'il ne savait pas le faire.
const DELAI: Duration = Duration::from_secs(2);

pub(super) struct Porte<'a> {
    pub client: &'a reqwest::Client,
    pub port: u16,
    pub cle: &'a str,
}

impl Porte<'_> {
    /// Une demande courte telle que le gabarit l'écrit avec ces options ; `Ok(None)` : il les refuse ; `Err` : pas de réponse.
    async fn ecrite(&self, options: Value) -> Result<Option<String>, ()> {
        let corps = json!({
            "messages": [{ "role": "system", "content": "Moodix" }, { "role": "user", "content": "Bonjour" }],
            "chat_template_kwargs": options,
        });
        let reponse = self
            .client
            .post(format!("http://127.0.0.1:{}/apply-template", self.port))
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .bearer_auth(self.cle)
            .timeout(DELAI)
            .body(corps.to_string())
            .send()
            .await
            .map_err(|_| ())?;
        if !reponse.status().is_success() {
            return Ok(None);
        }
        let lue = crate::lire_json(reponse).await.map_err(|_| ())?;
        lue.get("prompt")
            .and_then(Value::as_str)
            .map(|texte| Some(texte.to_string()))
            .ok_or(())
    }

    /// La force de réflexion que ce modèle écoute ; rien : son gabarit lit `enable_thinking`, ne lit ni l'un ni l'autre, ou
    /// son moteur ne le dit pas.
    pub(super) async fn effort(&self, tirage: Map<String, Value>) -> Option<Effort> {
        let sans = self.ecrite(json!({ "enable_thinking": true })).await.ok()??;
        if self.ecrite(json!({ "enable_thinking": false })).await.ok()?? != sans {
            return None;
        }
        let avec = |mot: &'static str| self.ecrite(json!({ "enable_thinking": true, "reasoning_effort": mot }));
        let invente = avec(INVENTE).await.ok()?;
        let mut rendus = Vec::with_capacity(MOTS.len());
        for mot in MOTS {
            rendus.push(avec(mot).await.ok()?);
        }
        Effort::d_apres(&sans, invente.as_deref(), &rendus, tirage)
    }
}
