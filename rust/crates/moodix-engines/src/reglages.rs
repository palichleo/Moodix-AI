//! Les réglages du modèle de chat local (`config.json` de l'ancien serveur, lib/engine.mjs `defaults` et
//! `normalizeConfig`).

use moodix_core::{Code, Probleme};
use moodix_models::contexte;
use moodix_models::reglages::Options;
use moodix_models::sortie::Sortie;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigLlm {
    pub engine_path: String,
    pub model_path: String,
    pub projector_path: String,
    pub context_size: u32,
    pub max_output_tokens: Sortie,
    pub gpu_layers: u32,
    /// La mémoire de la conversation, les mots devinés et la température de ce modèle.
    #[serde(flatten)]
    pub options: Options,
}

impl Default for ConfigLlm {
    fn default() -> Self {
        ConfigLlm {
            engine_path: String::new(),
            model_path: String::new(),
            projector_path: String::new(),
            context_size: contexte::MIN,
            max_output_tokens: Sortie::Automatique,
            gpu_layers: 999,
            options: Options::default(),
        }
    }
}

/// Un entier au sens de JavaScript (`Number.isInteger`) : `8192.0` en est un.
fn entier(valeur: Option<&Value>) -> Option<i64> {
    let nombre = valeur?.as_f64()?;
    (nombre.fract() == 0.0 && nombre.abs() < 9_007_199_254_740_992.0).then_some(nombre as i64)
}

/// Un contexte dans les bornes de tous les LLM.
fn contexte_permis(jetons: &i64) -> bool {
    (i64::from(contexte::MIN)..=i64::from(contexte::MAX)).contains(jetons)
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
    normaliser_depuis(entree, &ConfigLlm::default())
}

/// Ceux qu'une page enregistre d'elle-même : ce qu'elle n'envoie pas reste comme `avant`. Une autre fenêtre a pu le changer.
pub fn completer(entree: &Value, avant: &ConfigLlm) -> Value {
    let (Value::Object(donnes), Value::Object(mut tout)) = (entree, avant.en_json()) else {
        return entree.clone();
    };
    // (Les réglages propres à un modèle ne passent pas à un autre : `normaliser_depuis`.)
    tout.retain(|cle, _| AU_COMPLET.contains(&cle.as_str()));
    tout.extend(donnes.clone());
    Value::Object(tout)
}

/// Ce que `normaliser_depuis` attend toujours.
const AU_COMPLET: [&str; 6] = [
    "enginePath",
    "modelPath",
    "projectorPath",
    "contextSize",
    "maxOutputTokens",
    "gpuLayers",
];

/// Les mêmes ; un réglage facultatif que la page n'envoie pas garde sa valeur d'`avant`, pour le même modèle.
pub fn normaliser_depuis(entree: &Value, avant: &ConfigLlm) -> Result<ConfigLlm, Probleme> {
    let Value::Object(objet) = entree else {
        return Err(Probleme::new(Code::MoteurConfigurationInvalide));
    };
    let engine_path = chemin(objet, "enginePath")?;
    let model_path = chemin(objet, "modelPath")?;
    let projector_path = chemin(objet, "projectorPath")?;
    let contexte = entier(objet.get("contextSize"))
        .filter(contexte_permis)
        .ok_or_else(|| contexte::hors_bornes(Code::MoteurContexteInvalide))?;
    let context_size = u32::try_from(contexte).map_err(Probleme::interne)?;
    let sortie = Sortie::recue(objet.get("maxOutputTokens"), u64::from(context_size))
        .ok_or_else(|| Probleme::new(Code::MoteurSortieInvalide))?;
    let couches = entier(objet.get("gpuLayers"))
        .filter(|couches| (0..=999).contains(couches))
        .ok_or_else(|| Probleme::new(Code::MoteurCouchesInvalides))?;
    let siennes = if model_path == avant.model_path {
        avant.options
    } else {
        Options::default()
    };
    let options =
        Options::recevoir(objet, siennes).map_err(|cle| Probleme::new(Code::LlmReglageInconnu).avec("cle", cle))?;
    Ok(ConfigLlm {
        engine_path,
        model_path,
        projector_path,
        context_size,
        max_output_tokens: sortie,
        gpu_layers: u32::try_from(couches).map_err(Probleme::interne)?,
        options,
    })
}

/// Les réglages gardés, relus : chaque valeur absente ou invalide prend celle par défaut, les autres restent. (Une
/// seule valeur manquante faisait oublier le moteur et le modèle choisis avec elle.) Un contexte gardé par une
/// version d'avant, sous le minimum d'aujourd'hui, y est monté.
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
    let context_size = entier(Some(&contexte::releve(objet.get("contextSize"))))
        .filter(contexte_permis)
        .and_then(|jetons| u32::try_from(jetons).ok())
        .unwrap_or(defaut.context_size);
    ConfigLlm {
        engine_path: chemin(objet, "enginePath").unwrap_or_default(),
        model_path: chemin(objet, "modelPath").unwrap_or_default(),
        projector_path: chemin(objet, "projectorPath").unwrap_or_default(),
        context_size,
        max_output_tokens: Sortie::relue(objet.get("maxOutputTokens"), u64::from(context_size)),
        gpu_layers: nombre("gpuLayers", 0..=999).unwrap_or(defaut.gpu_layers),
        options: Options::relire(objet),
    }
}

impl ConfigLlm {
    /// Ce qu'un modèle ouvert ne peut pas changer en route : tout, sauf sa température.
    pub fn a_l_arret(&self) -> ConfigLlm {
        ConfigLlm {
            options: self.options.du_lancement(),
            ..self.clone()
        }
    }

    /// La forme JSON de `config.json`, ses clés dans l'ordre de l'ancien serveur.
    pub fn en_json(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    /// Ceux de l'ancien serveur, sauf le contexte (32 K au lieu de 8 K) et la sortie, automatique au lieu de 4 096.
    #[test]
    fn les_reglages_par_defaut() {
        assert_eq!(
            serde_json::to_string(&ConfigLlm::default()).unwrap(),
            r#"{"enginePath":"","modelPath":"","projectorPath":"","contextSize":32768,"maxOutputTokens":null,"gpuLayers":999}"#
        );
    }

    fn base() -> Value {
        json!({ "enginePath": " \"C:\\llama\\llama-server.exe\" ", "modelPath": "", "projectorPath": "", "contextSize": 32768.0, "gpuLayers": 0, "autre": 1 })
    }

    #[test]
    fn les_chemins_perdent_espaces_et_guillemets() {
        let lu = normaliser(&base()).unwrap();
        assert_eq!(lu.engine_path, "C:\\llama\\llama-server.exe");
        assert_eq!(lu.max_output_tokens, Sortie::Automatique);
        assert_eq!(
            normaliser(&base()).unwrap().en_json().to_string(),
            r#"{"enginePath":"C:\\llama\\llama-server.exe","modelPath":"","projectorPath":"","contextSize":32768,"maxOutputTokens":null,"gpuLayers":0}"#
        );
    }

    /// La règle de tous les LLM : rien sous 32 K. Demandé, un contexte plus petit est refusé ; gardé par une version
    /// d'avant, il est monté à 32 K, et un contexte plus grand ne bouge pas.
    #[test]
    fn un_contexte_sous_le_minimum_est_refuse_a_la_demande_et_monte_a_la_relecture() {
        for petit in [1024, 8192, 16384, 32767] {
            let mut demande = base();
            demande["contextSize"] = json!(petit);
            assert_eq!(
                normaliser(&demande).unwrap_err().texte(),
                "Le contexte doit être compris entre 32\u{202F}768 et 1\u{202F}048\u{202F}576 tokens.",
                "{petit}"
            );
            let garde = json!({ "contextSize": petit, "maxOutputTokens": 2048, "gpuLayers": 12 });
            let lu = relire(Some(&garde));
            assert_eq!(
                (lu.context_size, lu.max_output_tokens, lu.gpu_layers),
                (32_768, Sortie::Choisie(2048), 12),
                "{petit}"
            );
        }
        for grand in [32_768, 65_536, 262_144] {
            let garde = json!({ "contextSize": grand, "maxOutputTokens": 8192, "gpuLayers": 0 });
            assert_eq!(relire(Some(&garde)).context_size, grand);
        }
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
            (32_768, Sortie::Automatique, 999)
        );
        // Une sortie gardée plus grande que 32 K n'est pas lisible : elle prend celle par défaut, le reste est gardé.
        let lu = relire(Some(
            &json!({ "contextSize": 65536, "maxOutputTokens": 40000, "gpuLayers": 12 }),
        ));
        assert_eq!(
            (lu.context_size, lu.max_output_tokens, lu.gpu_layers),
            (65536, Sortie::Automatique, 12)
        );
        // Un nombre choisi reste, 4 096 compris.
        let lu = relire(Some(
            &json!({ "contextSize": 65536, "maxOutputTokens": 4096, "gpuLayers": 12 }),
        ));
        assert_eq!(lu.max_output_tokens, Sortie::Choisie(4096));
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
            "Le contexte doit être compris entre 32\u{202F}768 et 1\u{202F}048\u{202F}576 tokens."
        );
        let mut sortie = base();
        sortie["maxOutputTokens"] = json!(40000);
        sortie["contextSize"] = json!(65536);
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
