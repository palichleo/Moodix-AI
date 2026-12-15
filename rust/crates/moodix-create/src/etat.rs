//! L'état du moteur des créations tel que `/api/status` le donne (`runner`, lib/generation-worker.mjs `status()`).

use serde::Serialize;
use serde_json::{Map, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EtatMoteur {
    Stopped,
    Starting,
    Ready,
    Stopping,
    Unavailable,
    Installing,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EtatMoteurCreation {
    pub state: EtatMoteur,
    pub error: String,
    /// Ce que le moteur dit de chaque famille de modèles quand il est prêt.
    pub capabilities: Map<String, Value>,
    /// Une création ou un montage en cours.
    pub busy: bool,
    /// Arrêté exprès (une création annulée) et en train de revenir.
    pub recovering: bool,
}

impl EtatMoteurCreation {
    /// Le moteur n'est pas lancé : ce que dit un serveur qui vient de démarrer.
    pub fn arrete() -> Self {
        EtatMoteurCreation {
            state: EtatMoteur::Stopped,
            error: String::new(),
            capabilities: Map::new(),
            busy: false,
            recovering: false,
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn arrete_se_dit_comme_l_ancien_serveur() {
        assert_eq!(
            serde_json::to_string(&EtatMoteurCreation::arrete()).unwrap(),
            r#"{"state":"stopped","error":"","capabilities":{},"busy":false,"recovering":false}"#
        );
    }
}
