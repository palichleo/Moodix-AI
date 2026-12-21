//! Les réglages de la génération (`generation.json`, lib/generation-service.mjs `defaults` et
//! `generationConfig`).

use moodix_core::json::{longueur, sans_espaces_autour};
use moodix_core::{Code, Probleme};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// Chaque réglage de dossier : le dossier des modèles, puis les dossiers à part (`FOLDER_KEYS`).
pub const DOSSIERS: [&str; 8] = [
    "modelsDir",
    "modelRoot",
    "vaeRoot",
    "loraRoot",
    "textEncoderRoot",
    "tokenizerRoot",
    "upscaleRoot",
    "latentUpscaleRoot",
];

/// Vérifie les réglages de la génération (`generationConfig`) et les rend comme ils se gardent : deux réglages sortis
/// des Paramètres remis comme la mise à jour les trouve (génération allumée, remplacement d'un personnage sans
/// redemander), 100 créations par message, les absents à leur valeur d'avant leur existence.
///
/// Ce que Moodix AI lance seul sur cet ordinateur (les Autorisations, onglet Création, 21/12) est un seul niveau,
/// gardé dans les deux clés d'avant, toujours égales : `autoAllow` et `autoAllowVideos` vrais, « Tout autoriser »
/// (les images partent seules, et une vidéo déjà vue et à laquelle vous avez répondu) ; faux, « Toujours demander ».
/// Absentes toutes deux : « Tout autoriser », le défaut d'une installation neuve. Différentes (le réglage d'usine
/// d'avant, images non et vidéos oui, ou un choix d'une seule des deux) : « Toujours demander », pour ne jamais lancer
/// seul plus qu'avant.
pub fn verifier(valeur: &Value) -> Result<Map<String, Value>, Probleme> {
    let invalide = || Probleme::new(Code::ParametresGenerationInvalides);
    let Some(objet) = valeur.as_object() else {
        return Err(invalide());
    };
    let booleen_ou_absent = |cle: &str| objet.get(cle).is_none_or(Value::is_boolean);
    let iterations = objet
        .get("maxIterations")
        .is_none_or(|n| moodix_core::json::entier(Some(n)).is_some_and(|n| (1..=10_000).contains(&n)));
    let bons = booleen_ou_absent("enabled")
        && booleen_ou_absent("autoAllow")
        && iterations
        && [
            "reviewVideos",
            "reviewImages",
            "smartEnrich",
            "autoAllowVideos",
            "confirmReplacements",
            "warmEngine",
        ]
        .iter()
        .all(|cle| booleen_ou_absent(cle));
    if !bons {
        return Err(invalide());
    }
    let non_faux = |cle: &str| objet.get(cle) != Some(&Value::Bool(false));
    let lance_seul = match (
        objet.get("autoAllow").and_then(Value::as_bool),
        objet.get("autoAllowVideos").and_then(Value::as_bool),
    ) {
        (None, None) => true,
        // Absentes une à une, leurs valeurs d'avant leur existence : les images non, les vidéos oui.
        (images, videos) => images.unwrap_or(false) && videos.unwrap_or(true),
    };
    let mut garde = Map::new();
    garde.insert("enabled".into(), json!(true));
    garde.insert("autoAllow".into(), json!(lance_seul));
    garde.insert("maxIterations".into(), json!(CREATIONS_PAR_MESSAGE));
    garde.insert(
        "reviewVideos".into(),
        json!(objet.get("reviewVideos") == Some(&Value::Bool(true))),
    );
    garde.insert(
        "reviewImages".into(),
        json!(objet.get("reviewImages") == Some(&Value::Bool(true))),
    );
    garde.insert("smartEnrich".into(), json!(non_faux("smartEnrich")));
    garde.insert("autoAllowVideos".into(), json!(lance_seul));
    garde.insert("confirmReplacements".into(), json!(false));
    garde.insert("warmEngine".into(), json!(non_faux("warmEngine")));
    for cle in std::iter::once("pythonPath").chain(DOSSIERS) {
        if DOSSIERS.contains(&cle) && !objet.contains_key(cle) {
            garde.insert(cle.into(), json!(""));
            continue;
        }
        let Some(chemin) = objet
            .get(cle)
            .and_then(Value::as_str)
            .filter(|c| longueur(c) <= 4096 && !c.contains(['\0', '\r', '\n']))
        else {
            return Err(Probleme::new(Code::CheminGenerationInvalide));
        };
        let net = sans_espaces_autour(chemin);
        let net = net
            .strip_prefix('"')
            .and_then(|reste| reste.strip_suffix('"'))
            .unwrap_or(net);
        if !net.is_empty() && !std::path::Path::new(net).is_absolute() {
            return Err(Probleme::new(Code::CheminAbsoluRequis));
        }
        garde.insert(cle.into(), json!(net));
    }
    Ok(garde)
}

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
            auto_allow: true,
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
    fn les_reglages_par_defaut_sont_ceux_de_l_ancien_serveur_et_la_creation_locale_tout_autoriser() {
        assert_eq!(
            serde_json::to_string(&ReglagesGeneration::default()).unwrap(),
            concat!(
                r#"{"enabled":true,"autoAllow":true,"autoAllowVideos":true,"confirmReplacements":false,"#,
                r#""maxIterations":100,"reviewVideos":false,"reviewImages":false,"smartEnrich":true,"warmEngine":true,"#,
                r#""pythonPath":"","modelsDir":"","modelRoot":"","vaeRoot":"","loraRoot":"","textEncoderRoot":"","#,
                r#""tokenizerRoot":"","upscaleRoot":"","latentUpscaleRoot":""}"#
            )
        );
    }
}

#[cfg(test)]
mod essais_verifier {
    use super::*;

    #[test]
    fn les_reglages_de_la_generation_se_verifient_comme_avant() {
        // Un chemin absolu sur chaque système, entre guillemets et espaces comme un copier-coller.
        let python = if cfg!(windows) {
            "C:\\Python\\python.exe"
        } else {
            "/opt/python/bin/python3"
        };
        let garde = verifier(&json!({ "autoAllow": true, "pythonPath": format!(" \"{python}\" "), "maxIterations": 3, "enabled": false })).unwrap();
        assert_eq!(garde["enabled"], true);
        assert_eq!(garde["maxIterations"], 100);
        assert_eq!(garde["pythonPath"], python);
        assert_eq!(garde["modelsDir"], "");
        assert_eq!(garde.keys().next().map(String::as_str), Some("enabled"));
        for (valeur, phrase) in [
            (
                json!({ "autoAllow": "oui", "pythonPath": "" }),
                "Paramètres de génération invalides.",
            ),
            (
                json!({ "autoAllowVideos": 1, "pythonPath": "" }),
                "Paramètres de génération invalides.",
            ),
            (json!({ "autoAllow": false }), "Chemin de génération invalide."),
            (
                json!({ "autoAllow": false, "pythonPath": "", "modelsDir": "relatif" }),
                "Un chemin absolu est requis.",
            ),
            (
                json!({ "autoAllow": false, "pythonPath": "", "maxIterations": 0 }),
                "Paramètres de génération invalides.",
            ),
        ] {
            assert_eq!(verifier(&valeur).unwrap_err().texte(), phrase, "{valeur}");
        }
    }

    #[test]
    fn ce_que_moodix_ai_lance_seul_est_un_seul_niveau_et_un_melange_se_lit_toujours_demander() {
        let niveau = |valeur: Value| {
            let garde = verifier(&valeur).unwrap();
            assert_eq!(garde["autoAllow"], garde["autoAllowVideos"], "{valeur}");
            garde["autoAllow"].as_bool().unwrap()
        };
        let avec = |autres: Value| {
            let mut objet = json!({ "pythonPath": "" });
            objet
                .as_object_mut()
                .unwrap()
                .extend(autres.as_object().unwrap().clone());
            objet
        };
        // Choisis ensemble : gardés.
        assert!(niveau(avec(json!({ "autoAllow": true, "autoAllowVideos": true }))));
        assert!(!niveau(avec(json!({ "autoAllow": false, "autoAllowVideos": false }))));
        // Le réglage d'usine d'avant (images non, vidéos oui), ou l'inverse : jamais plus de lancements qu'avant.
        assert!(!niveau(avec(json!({ "autoAllow": false, "autoAllowVideos": true }))));
        assert!(!niveau(avec(json!({ "autoAllow": true, "autoAllowVideos": false }))));
        assert!(!niveau(avec(json!({ "autoAllow": false }))));
        // Les images choisies quand les vidéos n'existaient pas encore : les vidéos étaient permises, tout l'est.
        assert!(niveau(avec(json!({ "autoAllow": true }))));
        // Rien d'écrit : une installation neuve, « Tout autoriser ».
        assert!(niveau(avec(json!({}))));
    }
}
