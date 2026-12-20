//! Les étapes d'un tour, notées pendant qu'il se fait (`moodix_store::etapes` dit ce qu'est une étape) : chaque étape
//! finie attend dans le carnet, puis est posée sur le message de Moodix du tour à la prochaine écriture de la
//! conversation. Rouverte, la conversation les retrouve ; repris après un arrêt du serveur, le tour continue à la
//! suite de celles qui étaient déjà gardées. L'étape en cours au moment d'un arrêt net n'est pas gardée.

use std::time::{Duration, Instant};

use serde_json::Value;

use moodix_agent::valeur::{ecrit_par_l_utilisateur, role_est};
use moodix_store::etapes::{CHAMP, ETAPES_MAX, Etape, Genre};

/// Les étapes finies d'un tour qui ne sont pas encore sur un message.
#[derive(Debug, Default)]
pub struct Carnet {
    finies: Vec<Etape>,
}

impl Carnet {
    /// Une étape qui finit maintenant, commencée à `depuis`.
    pub fn noter(&mut self, genre: Genre, depuis: Instant, resume: &str) {
        self.noter_la_duree(genre, depuis.elapsed(), resume);
    }

    /// Une étape dont la durée est déjà mesurée.
    pub fn noter_la_duree(&mut self, genre: Genre, duree: Duration, resume: &str) {
        let ms = u64::try_from(duree.as_millis()).unwrap_or(u64::MAX);
        self.finies.push(Etape::new(genre, ms, resume));
    }

    /// Pose les étapes notées sur le dernier message de Moodix du tour (ceux d'après le dernier message de
    /// l'utilisateur), à la suite de celles qu'il a déjà. Sans un tel message, elles attendent le suivant.
    pub fn poser(&mut self, messages: &mut [Value]) {
        if self.finies.is_empty() {
            return;
        }
        let debut = messages
            .iter()
            .rposition(ecrit_par_l_utilisateur)
            .map_or(0, |rang| rang + 1);
        let Some(message) = messages[debut..]
            .iter_mut()
            .rev()
            .find(|message| role_est(message, "assistant"))
            .and_then(Value::as_object_mut)
        else {
            return;
        };
        let mut etapes = match message.get(CHAMP) {
            Some(Value::Array(deja)) => deja.clone(),
            Some(_) | None => Vec::new(),
        };
        let place = ETAPES_MAX.saturating_sub(etapes.len());
        etapes.extend(self.finies.drain(..).take(place).map(|etape| etape.json()));
        message.insert(CHAMP.into(), Value::Array(etapes));
    }
}

/// Le résumé d'une réflexion : sa première ligne qui dit quelque chose.
pub fn debut_de_pensee(reflexion: &str) -> &str {
    reflexion
        .lines()
        .map(str::trim)
        .find(|ligne| !ligne.is_empty())
        .unwrap_or_default()
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    fn genres(message: &Value) -> Vec<&'static str> {
        moodix_store::etapes::lire(message)
            .iter()
            .map(|etape| etape.genre.nom())
            .collect()
    }

    #[test]
    fn les_etapes_attendent_un_message_de_moodix_puis_s_y_posent_dans_l_ordre() {
        let mut carnet = Carnet::default();
        carnet.noter_la_duree(Genre::Pense, Duration::from_millis(4200), "Un phare.\nPuis la mer.");
        // Rien de Moodix encore dans ce tour : le message d'un tour d'avant ne les reçoit pas.
        let mut messages = vec![
            json!({"role": "user", "content": "Avant."}),
            json!({"role": "assistant", "content": "Réponse d'avant."}),
            json!({"role": "user", "content": "Un phare."}),
        ];
        carnet.poser(&mut messages);
        assert!(messages[1].get("etapes").is_none());
        // Son appel écrit : elles s'y posent ; ce qui suit s'y ajoute, même après une image lue pour lui.
        messages.push(json!({"role": "assistant", "content": "", "tool_calls": []}));
        carnet.poser(&mut messages);
        assert_eq!(
            messages[3]["etapes"],
            json!([{"genre": "pense", "ms": 4200, "resume": "Un phare. Puis la mer."}])
        );
        carnet.noter_la_duree(Genre::Attend, Duration::from_millis(900), "Krea 2");
        carnet.noter_la_duree(Genre::Genere, Duration::from_secs(48), "Krea 2");
        messages.push(json!({"role": "tool", "tool_call_id": "a", "content": "{}"}));
        messages.push(json!({"role": "user", "internal": true, "content": "Copies."}));
        carnet.poser(&mut messages);
        assert_eq!(genres(&messages[3]), ["pense", "attend", "genere"]);
        // Sa réponse écrite : les suivantes vont sur elle. Posées, elles ne le sont pas deux fois.
        messages.push(json!({"role": "assistant", "content": "Voilà."}));
        carnet.noter_la_duree(Genre::Pense, Duration::from_secs(2), "");
        carnet.poser(&mut messages);
        carnet.poser(&mut messages);
        assert_eq!(genres(&messages[3]), ["pense", "attend", "genere"]);
        assert_eq!(genres(&messages[6]), ["pense"]);
    }

    #[test]
    fn une_reflexion_se_resume_par_sa_premiere_ligne() {
        assert_eq!(debut_de_pensee("\n  \n Horizon bas. \nLa suite."), "Horizon bas.");
        assert_eq!(debut_de_pensee("  "), "");
    }
}
