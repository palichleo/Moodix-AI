//! L'état du moteur des créations tel que `/api/status` le donne (`runner`) : celui du moteur (lib/generation-worker.mjs
//! `status()`), ou celui de la préparation de son environnement pendant qu'elle tourne ou après son échec
//! (lib/generation-service.mjs `status()`).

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
    /// Arrêté exprès (une création annulée, une autre carte à prendre) et en train de revenir.
    pub recovering: bool,
    /// Pendant la préparation de l'environnement (ou après son échec) : où elle en est.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<String>,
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
            progress: None,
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

    #[test]
    fn la_preparation_dit_ou_elle_en_est() {
        let etat = EtatMoteurCreation {
            state: EtatMoteur::Installing,
            progress: Some("Préparation du Python privé d’Axolithe…".into()),
            ..EtatMoteurCreation::arrete()
        };
        assert_eq!(
            serde_json::to_string(&etat).unwrap(),
            r#"{"state":"installing","error":"","capabilities":{},"busy":false,"recovering":false,"progress":"Préparation du Python privé d’Axolithe…"}"#
        );
    }
}
