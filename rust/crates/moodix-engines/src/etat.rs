//! L'état du modèle de chat, tel que `/api/status` le donne à la page (lib/engine.mjs `status()`, et
//! lib/chat-model.mjs pour un modèle distant).

use serde::Serialize;
use serde_json::Value;

/// Où en est le modèle de chat.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EtatModele {
    Stopped,
    Loading,
    Ready,
    Stopping,
    Error,
}

/// Les champs que la page lit, dans l'ordre de l'ancien serveur.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EtatModeleChat {
    pub state: EtatModele,
    pub vision: bool,
    /// Un modèle distant répond. Les réponses du modèle local se suivent par la file et par le fil : toujours faux.
    pub busy: bool,
    pub logs: Vec<String>,
    pub error: String,
    /// Pendant le chargement : la part déjà sur la carte, en pour cent (rien : inconnue).
    pub progress: Option<u8>,
    pub notice: String,
    /// La part de `notice` qui reste à lire une fois le modèle ouvert : un autre programme occupe sa carte.
    #[serde(rename = "cardTaken", skip_serializing_if = "Option::is_none")]
    pub carte_occupee: Option<String>,
    /// Le contexte plus petit qui éviterait à ce modèle de ralentir ; un clic l'accepte.
    #[serde(rename = "suggestedContext", skip_serializing_if = "Option::is_none")]
    pub contexte_propose: Option<u32>,
    /// Le modèle distant en service (ce que lib/chat-model.mjs `describe()` en dit), rien pour le modèle local.
    pub remote: Option<Value>,
}

impl EtatModeleChat {
    /// Aucun modèle lancé : ce que dit un serveur qui vient de démarrer.
    pub fn arrete() -> Self {
        EtatModeleChat {
            state: EtatModele::Stopped,
            vision: false,
            busy: false,
            logs: Vec::new(),
            error: String::new(),
            progress: None,
            notice: String::new(),
            carte_occupee: None,
            contexte_propose: None,
            remote: None,
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn arrete_se_dit_comme_l_ancien_serveur() {
        assert_eq!(
            serde_json::to_string(&EtatModeleChat::arrete()).unwrap(),
            r#"{"state":"stopped","vision":false,"busy":false,"logs":[],"error":"","progress":null,"notice":"","remote":null}"#
        );
    }
}
