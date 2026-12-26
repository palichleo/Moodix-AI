//! Les réglages de la génération (`generation.json`, lib/generation-service.mjs `defaults` et
//! `generationConfig`).

use axolithe_core::json::{longueur, sans_espaces_autour};
use axolithe_core::{Code, Probleme};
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

/// Ce qu'Axolithe fait d'une création avant de la lancer (les Autorisations, onglet Création).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Niveau {
    /// Chaque création attend votre accord.
    #[default]
    Demander,
    /// Elle part sans rien demander.
    ToutAutoriser,
}

impl Niveau {
    /// Le niveau que la page nomme (`toujours-demander` : son nom d'avant).
    pub fn depuis(nom: &str) -> Option<Niveau> {
        match nom {
            "demander" | "toujours-demander" => Some(Niveau::Demander),
            "tout-autoriser" => Some(Niveau::ToutAutoriser),
            _ => None,
        }
    }
}

/// Le niveau de chaque fournisseur. Seul cet ordinateur se règle : une création cloud est payante, elle demande toujours.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Niveaux {
    pub local: Niveau,
}

/// La clé des niveaux dans les réglages gardés.
pub const NIVEAUX: &str = "niveauxCreation";

/// Vérifie les réglages de la génération (`generationConfig`) et les rend comme ils se gardent : la génération allumée,
/// 100 créations par message, un chemin absent vide. Ce qui n'est plus un réglage (l'enrichissement et la préparation du
/// moteur, toujours faits ; le regard sur chaque création, retiré le 22/12) est laissé de côté, quoi qu'un vieux fichier
/// en dise.
///
/// Sans niveau gardé : « Demander », quoi que disent les deux clés d'avant (`autoAllow`, `autoAllowVideos`). Leur « Tout
/// autoriser » demandait encore pour une vidéo nouvelle, un son et un objet 3D ; celui d'aujourd'hui ne demande plus rien,
/// et personne ne doit y passer sans l'avoir choisi. Les deux clés restent écrites d'après le niveau, pour la page qui les
/// lit encore.
pub fn verifier(valeur: &Value) -> Result<Map<String, Value>, Probleme> {
    let invalide = || Probleme::new(Code::ParametresGenerationInvalides);
    let Some(objet) = valeur.as_object() else {
        return Err(invalide());
    };
    let iterations = objet
        .get("maxIterations")
        .is_none_or(|n| axolithe_core::json::entier(Some(n)).is_some_and(|n| (1..=10_000).contains(&n)));
    if !objet.get("enabled").is_none_or(Value::is_boolean) || !iterations {
        return Err(invalide());
    }
    let local = objet
        .get(NIVEAUX)
        .and_then(|n| n.get("local"))
        .and_then(Value::as_str)
        .and_then(Niveau::depuis)
        .unwrap_or_default();
    let lance_seul = local == Niveau::ToutAutoriser;
    let mut garde = Map::new();
    garde.insert("enabled".into(), json!(true));
    garde.insert("autoAllow".into(), json!(lance_seul));
    garde.insert("maxIterations".into(), json!(CREATIONS_PAR_MESSAGE));
    garde.insert("autoAllowVideos".into(), json!(lance_seul));
    garde.insert(NIVEAUX.into(), json!(Niveaux { local }));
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
    pub max_iterations: u32,
    #[serde(default)]
    pub niveaux_creation: Niveaux,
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
            max_iterations: CREATIONS_PAR_MESSAGE,
            niveaux_creation: Niveaux::default(),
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
    fn les_reglages_par_defaut_demandent_avant_chaque_creation() {
        assert_eq!(
            serde_json::to_string(&ReglagesGeneration::default()).unwrap(),
            concat!(
                r#"{"enabled":true,"maxIterations":100,"niveauxCreation":{"local":"demander"},"#,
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
        let garde = verifier(&json!({ "pythonPath": format!(" \"{python}\" "), "maxIterations": 3, "enabled": false }))
            .unwrap();
        assert_eq!(garde["enabled"], true);
        assert_eq!(garde["maxIterations"], 100);
        assert_eq!(garde["pythonPath"], python);
        assert_eq!(garde["modelsDir"], "");
        assert_eq!(garde.keys().next().map(String::as_str), Some("enabled"));
        for (valeur, phrase) in [
            (
                json!({ "enabled": "oui", "pythonPath": "" }),
                "Paramètres de génération invalides.",
            ),
            (json!({}), "Chemin de génération invalide."),
            (
                json!({ "pythonPath": "", "modelsDir": "relatif" }),
                "Un chemin absolu est requis.",
            ),
            (
                json!({ "pythonPath": "", "maxIterations": 0 }),
                "Paramètres de génération invalides.",
            ),
        ] {
            assert_eq!(verifier(&valeur).unwrap_err().texte(), phrase, "{valeur}");
        }
    }

    #[test]
    fn personne_ne_passe_a_tout_autoriser_sans_l_avoir_choisi() {
        let niveau = |mut valeur: Value| {
            valeur["pythonPath"] = json!("");
            let garde = verifier(&valeur).unwrap();
            // La page d'aujourd'hui lit encore les deux clés d'avant : elles suivent le niveau.
            assert_eq!(garde["autoAllow"], garde["autoAllowVideos"], "{valeur}");
            assert_eq!(
                garde["autoAllow"],
                garde[NIVEAUX]["local"] == "tout-autoriser",
                "{valeur}"
            );
            garde[NIVEAUX]["local"].as_str().unwrap().to_string()
        };
        assert_eq!(
            niveau(json!({ "niveauxCreation": { "local": "tout-autoriser" } })),
            "tout-autoriser"
        );
        assert_eq!(
            niveau(json!({ "niveauxCreation": { "local": "demander" } })),
            "demander"
        );
        // Les choix d'avant, tous : l'ancien « Tout autoriser » demandait encore pour une vidéo nouvelle et un son.
        for (images, videos) in [(true, true), (true, false), (false, true), (false, false)] {
            assert_eq!(
                niveau(json!({ "autoAllow": images, "autoAllowVideos": videos })),
                "demander"
            );
        }
        // Rien d'écrit, ou un niveau qui ne se lit pas.
        assert_eq!(niveau(json!({})), "demander");
        assert_eq!(niveau(json!({ "niveauxCreation": { "local": "partout" } })), "demander");
        assert_eq!(niveau(json!({ "niveauxCreation": 3 })), "demander");
        // Le choix fait depuis l'emporte sur les deux clés d'avant.
        assert_eq!(
            niveau(json!({ "autoAllow": true, "autoAllowVideos": true, "niveauxCreation": { "local": "demander" } })),
            "demander"
        );
    }

    #[test]
    fn un_vieux_fichier_se_relit_sans_perte_et_sans_ce_qui_n_est_plus_un_reglage() {
        let modeles = if cfg!(windows) { "D:\\Modèles" } else { "/modeles" };
        let garde = verifier(&json!({
            "enabled": true, "autoAllow": true, "maxIterations": 100, "reviewVideos": true, "reviewImages": true,
            "smartEnrich": false, "autoAllowVideos": true, "confirmReplacements": true, "warmEngine": false,
            "pythonPath": "", "modelsDir": modeles, "loraRoot": modeles,
        }))
        .unwrap();
        assert_eq!(garde["modelsDir"], modeles);
        assert_eq!(garde["loraRoot"], modeles);
        for partie in [
            "reviewVideos",
            "reviewImages",
            "smartEnrich",
            "warmEngine",
            "confirmReplacements",
        ] {
            assert!(!garde.contains_key(partie), "{partie}");
        }
        // Un ancien réglage abîmé ne fait plus perdre les autres.
        assert_eq!(
            verifier(&json!({ "smartEnrich": "non", "pythonPath": "", "modelsDir": modeles })).unwrap()["modelsDir"],
            modeles
        );
        let relus: ReglagesGeneration = serde_json::from_value(Value::Object(garde)).unwrap();
        assert_eq!(relus.models_dir, modeles);
    }
}
