//! Le bilan d'un tour pendant qu'il se fait (`moodix_store::bilan` dit ce qu'il est) : les vitesses que le moteur dit à
//! la fin de chaque passage (`timings` de llama.cpp, dans son dernier morceau), ajoutées d'un passage à l'autre ; puis,
//! à la fin du tour, ce qu'il a duré sans le temps passé à attendre l'utilisateur. Un modèle distant ne dit pas ses
//! vitesses : son bilan n'a que le temps.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use moodix_agent::valeur::role_est;
use moodix_store::bilan::{Bilan, CHAMP};
use moodix_store::etapes::{Etape, Genre};

/// Ce que le moteur a dit de ses vitesses depuis le début du tour : des jetons, et le temps qu'ils ont pris.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Vitesses {
    /// Les jetons lus (le texte envoyé au modèle) et leur temps, en millisecondes.
    #[serde(default)]
    pub lus: f64,
    #[serde(default)]
    pub lus_ms: f64,
    /// Les jetons écrits (sa réponse) et leur temps.
    #[serde(default)]
    pub ecrits: f64,
    #[serde(default)]
    pub ecrits_ms: f64,
}

impl Vitesses {
    /// Rien n'a été dit.
    pub fn vides(&self) -> bool {
        *self == Vitesses::default()
    }

    /// Ce que le moteur dit d'un passage (`timings` : `prompt_n`, `prompt_ms`, `predicted_n`, `predicted_ms`).
    pub fn compter(&mut self, timings: &Value) {
        let mesure = |jetons: &str, temps: &str| {
            let jetons = timings.get(jetons).and_then(Value::as_f64)?;
            let temps = timings.get(temps).and_then(Value::as_f64)?;
            (jetons > 0.0 && temps > 0.0 && jetons.is_finite() && temps.is_finite()).then_some((jetons, temps))
        };
        if let Some((jetons, temps)) = mesure("prompt_n", "prompt_ms") {
            self.lus += jetons;
            self.lus_ms += temps;
        }
        if let Some((jetons, temps)) = mesure("predicted_n", "predicted_ms") {
            self.ecrits += jetons;
            self.ecrits_ms += temps;
        }
    }

    /// Les jetons lus par seconde sur tout le tour ; rien quand le moteur ne l'a pas dit.
    pub fn lus_par_seconde(&self) -> Option<u64> {
        par_seconde(self.lus, self.lus_ms)
    }

    /// Les jetons écrits par seconde sur tout le tour.
    pub fn ecrits_par_seconde(&self) -> Option<u64> {
        par_seconde(self.ecrits, self.ecrits_ms)
    }
}

fn par_seconde(jetons: f64, ms: f64) -> Option<u64> {
    if jetons <= 0.0 || ms <= 0.0 {
        return None;
    }
    let vitesse = (jetons * 1000.0 / ms).round();
    // Un nombre entier, positif, bien en deçà de ce qu'un entier tient : la conversion ne perd rien.
    (vitesse.is_finite() && (1.0..1e12).contains(&vitesse)).then_some(vitesse as u64)
}

/// Le bilan d'un tour qui finit : `ecoule`, le temps depuis son message (rien pour un tour repris après un arrêt du
/// serveur, dont le début n'est plus connu), moins ce que ses étapes ont passé à attendre l'utilisateur.
pub fn du_tour(ecoule: Option<Duration>, etapes: &[Value], vitesses: &Vitesses) -> Bilan {
    let attendu: u64 = etapes
        .iter()
        .filter_map(Etape::lire)
        .filter(|etape| etape.genre == Genre::Attend)
        .map(|etape| etape.ms)
        .sum();
    Bilan {
        ms: ecoule.map(|ecoule| {
            u64::try_from(ecoule.as_millis())
                .unwrap_or(u64::MAX)
                .saturating_sub(attendu)
        }),
        lus: vitesses.lus_par_seconde(),
        ecrits: vitesses.ecrits_par_seconde(),
    }
}

/// Pose le bilan sur le dernier message de Moodix du tour ; sans un tel message (rien n'a été reçu), il n'est pas gardé.
pub fn poser(bilan: &Bilan, messages: &mut [Value]) {
    if bilan.vide() {
        return;
    }
    let debut = crate::etapes::debut_du_tour(messages);
    if let Some(message) = messages[debut..]
        .iter_mut()
        .rev()
        .find(|message| role_est(message, "assistant"))
        .and_then(Value::as_object_mut)
    {
        message.insert(CHAMP.into(), bilan.json());
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn les_vitesses_s_ajoutent_d_un_passage_a_l_autre() {
        let mut vitesses = Vitesses::default();
        assert!(vitesses.vides() && vitesses.lus_par_seconde().is_none());
        // Ce que llama.cpp dit à la fin d'une réponse.
        vitesses.compter(
            &json!({"cache_n": 0, "prompt_n": 880, "prompt_ms": 500.0, "prompt_per_second": 1760.0,
            "predicted_n": 29, "predicted_ms": 500.0, "predicted_per_second": 58.0}),
        );
        assert_eq!(vitesses.lus_par_seconde(), Some(1760));
        assert_eq!(vitesses.ecrits_par_seconde(), Some(58));
        // Un second passage, plus lent à écrire : la vitesse du tour est celle de tous ses jetons.
        vitesses.compter(&json!({"prompt_n": 120, "prompt_ms": 500.0, "predicted_n": 21, "predicted_ms": 1500.0}));
        assert_eq!(vitesses.lus_par_seconde(), Some(1000));
        assert_eq!(vitesses.ecrits_par_seconde(), Some(25));
        // Rien de lu (tout était déjà en mémoire), ou des mesures qui n'en sont pas : ignorées.
        let avant = vitesses.clone();
        vitesses.compter(&json!({"prompt_n": 0, "prompt_ms": 0.0, "predicted_n": "9", "predicted_ms": -1}));
        vitesses.compter(&json!("non"));
        assert_eq!(vitesses, avant);
        // Gardées dans la ligne du tour, relues telles quelles.
        let relues: Vitesses = serde_json::from_value(serde_json::to_value(&vitesses).unwrap()).unwrap();
        assert_eq!(relues, vitesses);
        assert_eq!(
            serde_json::from_value::<Vitesses>(json!({})).unwrap(),
            Vitesses::default()
        );
    }

    #[test]
    fn le_bilan_d_un_tour_ne_compte_pas_le_temps_passe_a_attendre_l_utilisateur() {
        let etapes = vec![
            json!({"genre": "pense", "ms": 4000, "resume": ""}),
            json!({"genre": "attend", "ms": 9000, "resume": "Krea 2"}),
            json!({"genre": "genere", "ms": 48000, "resume": "Krea 2"}),
            json!({"genre": "attend", "ms": 1000, "resume": ""}),
        ];
        let vitesses = Vitesses {
            lus: 880.0,
            lus_ms: 500.0,
            ..Vitesses::default()
        };
        let bilan = du_tour(Some(Duration::from_secs(72)), &etapes, &vitesses);
        assert_eq!(bilan.json(), json!({"ms": 62000, "lus": 1760}));
        // Repris après un arrêt du serveur : son début n'est plus connu, les vitesses restent.
        assert_eq!(du_tour(None, &etapes, &vitesses).json(), json!({"lus": 1760}));
        assert!(du_tour(None, &etapes, &Vitesses::default()).vide());
        // Plus de temps attendu que de temps écoulé ne donne jamais un temps négatif.
        assert_eq!(
            du_tour(Some(Duration::from_secs(5)), &etapes, &Vitesses::default()).ms,
            Some(0)
        );
    }

    #[test]
    fn le_bilan_se_pose_sur_le_dernier_message_de_moodix_du_tour() {
        let bilan = Bilan {
            ms: Some(4000),
            ..Bilan::default()
        };
        let mut messages = vec![
            json!({"role": "user", "content": "Avant."}),
            json!({"role": "assistant", "content": "Réponse d'avant."}),
            json!({"role": "user", "content": "Un phare."}),
        ];
        poser(&bilan, &mut messages);
        assert!(
            messages[1].get("bilan").is_none(),
            "pas sur le message d'un tour d'avant"
        );
        messages.push(json!({"role": "assistant", "content": "", "tool_calls": []}));
        messages.push(json!({"role": "tool", "tool_call_id": "a", "content": "{}"}));
        messages.push(json!({"role": "assistant", "content": "Voilà."}));
        poser(&bilan, &mut messages);
        assert!(messages[3].get("bilan").is_none());
        assert_eq!(messages[5]["bilan"], json!({"ms": 4000}));
        // Un bilan qui ne dit rien n'est pas posé.
        let mut autres = vec![json!({"role": "assistant", "content": "Seul."})];
        poser(&Bilan::default(), &mut autres);
        assert!(autres[0].get("bilan").is_none());
    }
}
