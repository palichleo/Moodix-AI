//! Les réglages du modèle de chat local (`config.json` de l'ancien serveur, lib/engine.mjs `defaults`). Leur
//! vérification (`normalizeConfig`) vient avec l'étape 4.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigLlm {
    pub engine_path: String,
    pub model_path: String,
    pub projector_path: String,
    pub context_size: u32,
    pub max_output_tokens: u32,
    pub gpu_layers: u32,
}

impl Default for ConfigLlm {
    fn default() -> Self {
        ConfigLlm {
            engine_path: String::new(),
            model_path: String::new(),
            projector_path: String::new(),
            context_size: 8192,
            max_output_tokens: 4096,
            gpu_layers: 999,
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_reglages_par_defaut_sont_ceux_de_l_ancien_serveur() {
        assert_eq!(
            serde_json::to_string(&ConfigLlm::default()).unwrap(),
            r#"{"enginePath":"","modelPath":"","projectorPath":"","contextSize":8192,"maxOutputTokens":4096,"gpuLayers":999}"#
        );
    }
}
