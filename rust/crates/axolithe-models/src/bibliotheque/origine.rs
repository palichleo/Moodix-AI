//! Le défaut de la sortie maximale est passé de 4 096 à automatique (23/12). Un 4 096 gardé peut être l'ancien défaut ou un
//! choix. On ne le sait que d'un LLM jamais réglé : il n'a pas de valeurs à lui (`settings`), et ses trois valeurs sont
//! celles d'origine. Celui-là suit le nouveau défaut ; tous les autres gardent leur nombre.

use serde_json::{Value, json};

use super::{Donnees, Memoire, identifiant};
use crate::contexte;
use crate::sortie::Sortie;

/// L'ancien défaut, et le contexte d'origine de l'ancien serveur (monté depuis à `contexte::MIN`).
const SORTIE: u64 = 4096;
const CONTEXTE_D_AVANT: u64 = 8192;
const COUCHES: u64 = 999;

/// Les trois valeurs d'origine, telles que config.json les garde.
fn d_origine(config: &Value) -> bool {
    let nombre = |cle: &str| config.get(cle).and_then(Value::as_f64);
    let vaut = |cle: &str, voulu: u64| nombre(cle) == Some(voulu as f64);
    vaut("maxOutputTokens", SORTIE)
        && vaut("gpuLayers", COUCHES)
        && [CONTEXTE_D_AVANT, u64::from(contexte::MIN)]
            .iter()
            .any(|c| vaut("contextSize", *c))
}

/// Rend automatique l'ancien défaut que personne n'a choisi : dans config.json quand son LLM n'a pas été réglé, et dans les
/// valeurs des LLM jamais réglés (`initial`). Rend ce qui a changé : `(la bibliothèque, config.json)`. Refait, il ne
/// change rien : un 4 096 choisi depuis a sa place dans `settings`.
pub fn sortie_automatique(donnees: &mut Donnees, config: &mut Value) -> (bool, bool) {
    let chemin = |cle: &str| config.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
    let actif = identifiant(&chemin("modelPath"), &chemin("projectorPath"));
    let sienne = !donnees.settings.contains_key(&actif) && d_origine(config);
    if sienne {
        config["maxOutputTokens"] = Value::Null;
    }
    let initiale = donnees.initial.filter(|initial: &Memoire| d_origine(&json!(initial)));
    if let Some(initial) = initiale {
        donnees.initial = Some(Memoire {
            max_output_tokens: Sortie::Automatique,
            ..initial
        });
    }
    (initiale.is_some(), sienne)
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::bibliotheque::Bibliotheque;

    fn config(contexte: u64, sortie: u64, couches: u64) -> Value {
        json!({ "modelPath": "C:/a.gguf", "projectorPath": "", "contextSize": contexte, "maxOutputTokens": sortie, "gpuLayers": couches })
    }

    #[test]
    fn seul_un_llm_jamais_regle_quitte_l_ancien_defaut() {
        for (contexte, sortie, couches, attendu) in [
            (32_768, 4096, 999, true),
            (8192, 4096, 999, true),
            // Une des trois a été choisie : rien ne dit que l'autre ne l'a pas été.
            (65_536, 4096, 999, false),
            (32_768, 4096, 20, false),
            (32_768, 8192, 999, false),
        ] {
            let mut gardee = config(contexte, sortie, couches);
            let change = sortie_automatique(&mut Donnees::default(), &mut gardee);
            assert_eq!(change, (false, attendu), "{contexte} {sortie} {couches}");
            assert_eq!(
                gardee["maxOutputTokens"],
                if attendu { Value::Null } else { json!(sortie) }
            );
            assert_eq!(gardee["contextSize"], json!(contexte));
        }
    }

    #[test]
    fn un_4096_choisi_depuis_reste_et_les_autres_llm_suivent_le_defaut() {
        let mut gardee = config(32_768, 4096, 999);
        let mut donnees = Donnees::default();
        assert_eq!(sortie_automatique(&mut donnees, &mut gardee), (false, true));
        // Il le choisit exprès : le LLM a ses valeurs, et `initial` retient ce qu'avaient les autres.
        let id = identifiant("C:/a.gguf", "");
        let choix = json!({ &id: { "contextSize": 32_768, "maxOutputTokens": 4096, "gpuLayers": 999 } });
        assert!(Bibliotheque::retenir(&mut donnees, &choix, &gardee).unwrap().0);
        let mut suivante = config(32_768, 4096, 999);
        assert_eq!(sortie_automatique(&mut donnees, &mut suivante), (false, false));
        assert_eq!(suivante["maxOutputTokens"], json!(4096));
        assert_eq!(donnees.settings[&id].max_output_tokens, Sortie::Choisie(4096));
        assert_eq!(donnees.initial.unwrap().max_output_tokens, Sortie::Automatique);
    }

    #[test]
    fn les_valeurs_des_llm_jamais_regles_suivent_celles_d_un_llm_regle_non() {
        let regle = Memoire {
            context_size: 65_536,
            max_output_tokens: Sortie::Choisie(4096),
            gpu_layers: 999,
            options: Default::default(),
        };
        let id = identifiant("C:/a.gguf", "");
        let mut donnees = Donnees {
            initial: Some(Memoire {
                context_size: 32_768,
                ..regle
            }),
            ..Default::default()
        };
        donnees.settings.insert(id.clone(), regle);
        let mut gardee = config(65_536, 4096, 999);
        assert_eq!(sortie_automatique(&mut donnees, &mut gardee), (true, false));
        assert_eq!(donnees.initial.unwrap().max_output_tokens, Sortie::Automatique);
        assert_eq!(donnees.settings[&id], regle);
        assert_eq!(gardee["maxOutputTokens"], json!(4096));
    }
}
