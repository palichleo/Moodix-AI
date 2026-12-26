//! Ce qu'un passage a coûté, lu dans les morceaux du modèle : les jetons d'entrée et de sortie, la part de l'entrée
//! que le moteur a reprise de son cache (au lieu de la relire), ses vitesses. Rien n'est demandé de plus au modèle :
//! llama.cpp le dit dans `timings` (demandés à chaque morceau) et dans l'`usage` de la fin ; les services, dans leur
//! `usage` (`prompt_tokens_details.cached_tokens`). Un service qui ne dit rien laisse la mesure vide.

use serde_json::Value;

/// La mesure d'un passage. Chaque valeur manque tant que le modèle ne l'a pas dite.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Mesure {
    /// Les jetons d'entrée (toute la demande).
    pub entree: Option<u64>,
    /// Les jetons écrits par le modèle.
    pub sortie: Option<u64>,
    /// Les jetons d'entrée repris du cache du moteur ou du service.
    pub repris: Option<u64>,
    /// Jetons lus par seconde (la lecture de l'entrée).
    pub lus_par_s: Option<f64>,
    /// Jetons écrits par seconde.
    pub ecrits_par_s: Option<f64>,
}

fn entier(valeur: Option<&Value>) -> Option<u64> {
    valeur.and_then(Value::as_u64)
}

fn vitesse(valeur: Option<&Value>) -> Option<f64> {
    valeur.and_then(Value::as_f64).filter(|v| v.is_finite() && *v > 0.0)
}

impl Mesure {
    /// Lit un morceau du modèle ; le dernier qui dit une valeur l'emporte.
    pub fn lire(&mut self, morceau: &Value) {
        if let Some(timings) = morceau.get("timings") {
            // llama.cpp : `cache_n` repris, `prompt_n` relus, `predicted_n` écrits.
            let repris = entier(timings.get("cache_n"));
            let relus = entier(timings.get("prompt_n"));
            if let (Some(repris), Some(relus)) = (repris, relus) {
                self.entree = Some(repris + relus);
            }
            self.repris = repris.or(self.repris);
            self.sortie = entier(timings.get("predicted_n")).or(self.sortie);
            self.lus_par_s = vitesse(timings.get("prompt_per_second")).or(self.lus_par_s);
            self.ecrits_par_s = vitesse(timings.get("predicted_per_second")).or(self.ecrits_par_s);
        }
        if let Some(usage) = morceau.get("usage").filter(|u| u.is_object()) {
            self.entree = entier(usage.get("prompt_tokens")).or(self.entree);
            self.sortie = entier(usage.get("completion_tokens")).or(self.sortie);
            // Les timings de llama.cpp disent mieux ce qui a été repris ; un service ne le dit que là.
            if self.repris.is_none() {
                self.repris = entier(usage.pointer("/prompt_tokens_details/cached_tokens"));
            }
        }
    }

    /// Les jetons relus (l'entrée moins ce qui a été repris).
    pub fn relus(&self) -> Option<u64> {
        Some(self.entree?.saturating_sub(self.repris?))
    }

    /// La ligne du journal : ce qui est connu, « ? » pour le reste.
    pub fn ligne(&self) -> String {
        let nombre = |valeur: Option<u64>| valeur.map_or_else(|| "?".to_string(), |n| n.to_string());
        let vitesse = |valeur: Option<f64>| valeur.map_or_else(|| "?".to_string(), |v| format!("{v:.0}"));
        format!(
            "entrée {} jetons (repris du cache {}, relus {}), sortie {} ; lus {}/s, écrits {}/s",
            nombre(self.entree),
            nombre(self.repris),
            nombre(self.relus()),
            nombre(self.sortie),
            vitesse(self.lus_par_s),
            vitesse(self.ecrits_par_s),
        )
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn la_mesure_de_llama_cpp_se_lit_dans_ses_timings_et_son_usage() {
        let mut mesure = Mesure::default();
        mesure.lire(&json!({"choices": [{"delta": {"content": "Un"}}], "timings": {
            "cache_n": 1200, "prompt_n": 300, "prompt_per_second": 1500.5, "predicted_n": 1, "predicted_per_second": 0.0
        }}));
        mesure.lire(&json!({"choices": [{"delta": {"content": " phare"}}], "timings": {
            "cache_n": 1200, "prompt_n": 300, "prompt_per_second": 1500.5, "predicted_n": 2, "predicted_per_second": 61.2
        }}));
        mesure.lire(
            &json!({"choices": [], "usage": {"prompt_tokens": 1500, "completion_tokens": 2, "total_tokens": 1502}}),
        );
        assert_eq!(
            mesure,
            Mesure {
                entree: Some(1500),
                sortie: Some(2),
                repris: Some(1200),
                lus_par_s: Some(1500.5),
                ecrits_par_s: Some(61.2),
            }
        );
        assert_eq!(mesure.relus(), Some(300));
        assert_eq!(
            mesure.ligne(),
            "entrée 1500 jetons (repris du cache 1200, relus 300), sortie 2 ; lus 1500/s, écrits 61/s"
        );
    }

    #[test]
    fn un_service_dit_son_cache_dans_son_usage_et_rien_ne_manque_en_silence() {
        let mut mesure = Mesure::default();
        mesure.lire(&json!({"choices": [{"delta": {"content": "Oui"}, "finish_reason": "stop"}]}));
        assert_eq!(mesure, Mesure::default());
        assert_eq!(
            mesure.ligne(),
            "entrée ? jetons (repris du cache ?, relus ?), sortie ? ; lus ?/s, écrits ?/s"
        );
        mesure.lire(&json!({"choices": [], "usage": {
            "prompt_tokens": 9000, "completion_tokens": 40, "prompt_tokens_details": {"cached_tokens": 8500}
        }}));
        assert_eq!(
            (mesure.entree, mesure.sortie, mesure.repris, mesure.relus()),
            (Some(9000), Some(40), Some(8500), Some(500))
        );
        // Un usage nul (certains services l'écrivent) ne compte pas.
        let mut nul = Mesure::default();
        nul.lire(&json!({"usage": null}));
        assert_eq!(nul, Mesure::default());
    }
}
