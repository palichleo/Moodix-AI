//! Les réglages de la génération (`generation.json`, lib/generation-service.mjs `defaults` et
//! `generationConfig`). Leur vérification et leur enregistrement viennent avec l'étape 5.

use serde::{Deserialize, Serialize};

/// Les créations d'un message, au plus : imposé par le serveur, écrit nulle part dans la page.
pub const CREATIONS_PAR_MESSAGE: u32 = 100;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReglagesGeneration {
    pub enabled: bool,
    pub auto_allow: bool,
    pub auto_allow_videos: bool,
    pub confirm_replacements: bool,
    pub max_iterations: u32,
    pub review_videos: bool,
    pub review_images: bool,
    pub smart_enrich: bool,
    pub warm_engine: bool,
    pub python_path: String,
    pub models_dir: String,
    pub model_root: String,
    pub vae_root: String,
    pub lora_root: String,
    pub text_encoder_root: String,
    pub tokenizer_root: String,
    pub upscale_root: String,
    pub latent_upscale_root: String,
}

impl Default for ReglagesGeneration {
    fn default() -> Self {
        ReglagesGeneration {
            enabled: true,
            auto_allow: false,
            auto_allow_videos: true,
            confirm_replacements: false,
            max_iterations: CREATIONS_PAR_MESSAGE,
            review_videos: false,
            review_images: false,
            smart_enrich: true,
            warm_engine: true,
            python_path: String::new(),
            models_dir: String::new(),
            model_root: String::new(),
            vae_root: String::new(),
            lora_root: String::new(),
            text_encoder_root: String::new(),
            tokenizer_root: String::new(),
            upscale_root: String::new(),
            latent_upscale_root: String::new(),
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_reglages_par_defaut_sont_ceux_de_l_ancien_serveur() {
        assert_eq!(
            serde_json::to_string(&ReglagesGeneration::default()).unwrap(),
            concat!(
                r#"{"enabled":true,"autoAllow":false,"autoAllowVideos":true,"confirmReplacements":false,"#,
                r#""maxIterations":100,"reviewVideos":false,"reviewImages":false,"smartEnrich":true,"warmEngine":true,"#,
                r#""pythonPath":"","modelsDir":"","modelRoot":"","vaeRoot":"","loraRoot":"","textEncoderRoot":"","#,
                r#""tokenizerRoot":"","upscaleRoot":"","latentUpscaleRoot":""}"#
            )
        );
    }
}
