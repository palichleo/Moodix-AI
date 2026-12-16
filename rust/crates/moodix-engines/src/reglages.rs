//! Les réglages du modèle de chat local (`config.json` de l'ancien serveur, lib/engine.mjs `defaults` et
//! `normalizeConfig`).

use moodix_core::{Code, Probleme};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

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

/// Un entier au sens de JavaScript (`Number.isInteger`) : `8192.0` en est un.
fn entier(valeur: Option<&Value>) -> Option<i64> {
    let nombre = valeur?.as_f64()?;
    (nombre.fract() == 0.0 && nombre.abs() < 9_007_199_254_740_992.0).then_some(nombre as i64)
}

fn chemin(objet: &Map<String, Value>, cle: &'static str) -> Result<String, Probleme> {
    let invalide = || Probleme::new(Code::MoteurCheminInvalide).avec("cle", cle);
    let texte = objet.get(cle).and_then(Value::as_str).ok_or_else(invalide)?;
    if texte.encode_utf16().count() > 4096 || texte.contains(['\0', '\r', '\n']) {
        return Err(invalide());
    }
    let net = texte.trim();
    // Un chemin collé avec ses guillemets (« Copier en tant que chemin » de Windows).
    Ok(match net.strip_prefix('"').and_then(|reste| reste.strip_suffix('"')) {
        Some(dedans) => dedans.to_string(),
        None => net.to_string(),
    })
}

/// Les réglages reçus, vérifiés (`normalizeConfig`) ; ce qui n'en est pas est laissé.
pub fn normaliser(entree: &Value) -> Result<ConfigLlm, Probleme> {
    let Value::Object(objet) = entree else {
        return Err(Probleme::new(Code::MoteurConfigurationInvalide));
    };
    let engine_path = chemin(objet, "enginePath")?;
    let model_path = chemin(objet, "modelPath")?;
    let projector_path = chemin(objet, "projectorPath")?;
    let contexte = entier(objet.get("contextSize"))
        .filter(|contexte| (1024..=262_144).contains(contexte))
        .ok_or_else(|| Probleme::new(Code::MoteurContexteInvalide))?;
    let sortie = match objet.get("maxOutputTokens") {
        None | Some(Value::Null) => Some(contexte.min(4096)),
        donnee => entier(donnee),
    }
    .filter(|sortie| *sortie >= 128 && *sortie <= contexte.min(32768))
    .ok_or_else(|| Probleme::new(Code::MoteurSortieInvalide))?;
    let couches = entier(objet.get("gpuLayers"))
        .filter(|couches| (0..=999).contains(couches))
        .ok_or_else(|| Probleme::new(Code::MoteurCouchesInvalides))?;
    Ok(ConfigLlm {
        engine_path,
        model_path,
        projector_path,
        context_size: u32::try_from(contexte).map_err(Probleme::interne)?,
        max_output_tokens: u32::try_from(sortie).map_err(Probleme::interne)?,
        gpu_layers: u32::try_from(couches).map_err(Probleme::interne)?,
    })
}

/// Les réglages gardés, relus : chaque valeur absente ou invalide prend celle par défaut, les autres restent. (Une
/// seule valeur manquante faisait oublier le moteur et le modèle choisis avec elle.)
pub fn relire(garde: Option<&Value>) -> ConfigLlm {
    let defaut = ConfigLlm::default();
    let Some(Value::Object(objet)) = garde else {
        return defaut;
    };
    let nombre = |cle: &str, bornes: std::ops::RangeInclusive<i64>| {
        entier(objet.get(cle))
            .filter(|nombre| bornes.contains(nombre))
            .and_then(|nombre| u32::try_from(nombre).ok())
    };
    let context_size = nombre("contextSize", 1024..=262_144).unwrap_or(defaut.context_size);
    ConfigLlm {
        engine_path: chemin(objet, "enginePath").unwrap_or_default(),
        model_path: chemin(objet, "modelPath").unwrap_or_default(),
        projector_path: chemin(objet, "projectorPath").unwrap_or_default(),
        context_size,
        max_output_tokens: nombre("maxOutputTokens", 128..=i64::from(context_size.min(32_768)))
            .unwrap_or(defaut.max_output_tokens.min(context_size)),
        gpu_layers: nombre("gpuLayers", 0..=999).unwrap_or(defaut.gpu_layers),
    }
}

impl ConfigLlm {
    /// La forme JSON de `config.json`, ses clés dans l'ordre de l'ancien serveur.
    pub fn en_json(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn les_reglages_par_defaut_sont_ceux_de_l_ancien_serveur() {
        assert_eq!(
            serde_json::to_string(&ConfigLlm::default()).unwrap(),
            r#"{"enginePath":"","modelPath":"","projectorPath":"","contextSize":8192,"maxOutputTokens":4096,"gpuLayers":999}"#
        );
    }

    fn base() -> Value {
        json!({ "enginePath": " \"C:\\llama\\llama-server.exe\" ", "modelPath": "", "projectorPath": "", "contextSize": 8192.0, "gpuLayers": 0, "autre": 1 })
    }

    #[test]
    fn les_chemins_perdent_espaces_et_guillemets_la_sortie_suit_le_contexte() {
        let lu = normaliser(&base()).unwrap();
        assert_eq!(lu.engine_path, "C:\\llama\\llama-server.exe");
        assert_eq!(lu.max_output_tokens, 4096);
        let mut petit = base();
        petit["contextSize"] = json!(2048);
        assert_eq!(normaliser(&petit).unwrap().max_output_tokens, 2048);
        assert_eq!(
            normaliser(&base()).unwrap().en_json().to_string(),
            r#"{"enginePath":"C:\\llama\\llama-server.exe","modelPath":"","projectorPath":"","contextSize":8192,"maxOutputTokens":4096,"gpuLayers":0}"#
        );
    }

    /// Ce que l'installeur écrivait : le moteur seul, puis un modèle avec une mémoire vide.
    #[test]
    fn un_reglage_incomplet_garde_ce_qu_il_a_et_prend_le_reste_par_defaut() {
        let lu = relire(Some(&json!({
            "enginePath": "C:\\llama-server.exe", "modelPath": "C:\\m.gguf",
            "contextSize": null, "maxOutputTokens": null, "gpuLayers": null,
        })));
        assert_eq!(lu.engine_path, "C:\\llama-server.exe");
        assert_eq!(lu.model_path, "C:\\m.gguf");
        assert_eq!(
            (lu.context_size, lu.max_output_tokens, lu.gpu_layers),
            (8192, 4096, 999)
        );
        let lu = relire(Some(
            &json!({ "contextSize": 2048, "maxOutputTokens": 4096, "gpuLayers": 12 }),
        ));
        assert_eq!((lu.context_size, lu.max_output_tokens, lu.gpu_layers), (2048, 2048, 12));
        assert_eq!(relire(None), ConfigLlm::default());
        assert_eq!(relire(Some(&json!([]))), ConfigLlm::default());
    }

    #[test]
    fn les_refus_disent_la_phrase_d_origine() {
        let texte = |valeur: Value| normaliser(&valeur).unwrap_err().texte();
        assert_eq!(texte(json!([])), "Configuration invalide.");
        let mut sans = base();
        sans["modelPath"] = json!(3);
        assert_eq!(texte(sans), "Chemin invalide : modelPath.");
        let mut ligne = base();
        ligne["projectorPath"] = json!("a\nb");
        assert_eq!(texte(ligne), "Chemin invalide : projectorPath.");
        let mut contexte = base();
        contexte["contextSize"] = json!(512);
        assert_eq!(
            texte(contexte),
            "Le contexte doit être compris entre 1 024 et 262 144 tokens."
        );
        let mut sortie = base();
        sortie["maxOutputTokens"] = json!(9000);
        sortie["contextSize"] = json!(8192);
        assert_eq!(
            texte(sortie),
            "La sortie doit être comprise entre 128 tokens et le minimum du contexte et de 32 768 tokens."
        );
        let mut couches = base();
        couches["gpuLayers"] = json!(1.5);
        assert_eq!(
            texte(couches),
            "Le nombre de couches GPU doit être compris entre 0 et 999."
        );
    }
}
