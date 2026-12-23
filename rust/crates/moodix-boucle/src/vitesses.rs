//! Les vitesses moyennes du modèle pendant un tour : les jetons lus, puis écrits, sur le temps passé à les lire et à
//! les écrire, tous passages réunis. llama.cpp dit les deux dans ses `timings` (ce qu'il reprend de son cache n'est ni
//! lu ni compté). Un service en ligne ne dit que ses jetons écrits, à la fin : le temps est celui entre son premier et
//! son dernier morceau, et ce qu'il lit reste inconnu.

use std::time::{Duration, Instant};

use serde_json::Value;

/// En dessous, une réponse venue d'un bloc ne dit rien de la vitesse d'un service.
const ECRITURE_MIN: Duration = Duration::from_millis(100);

/// Des jetons, et les millisecondes qu'ils ont pris.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Compte {
    jetons: f64,
    ms: f64,
}

impl Compte {
    fn plus(self, autre: Option<Compte>) -> Compte {
        autre.map_or(self, |autre| Compte {
            jetons: self.jetons + autre.jetons,
            ms: self.ms + autre.ms,
        })
    }

    fn moins(self, avant: Compte) -> Compte {
        Compte {
            jetons: self.jetons - avant.jetons,
            ms: self.ms - avant.ms,
        }
    }

    fn par_seconde(self) -> Option<f64> {
        (self.jetons > 0.0 && self.ms > 0.0).then(|| self.jetons * 1000.0 / self.ms)
    }
}

/// Le passage en cours : ce que ses morceaux ont dit jusqu'ici.
#[derive(Debug, Clone, Default)]
struct Passage {
    lus: Option<Compte>,
    ecrits: Option<Compte>,
    /// Le premier et le dernier morceau qui portaient quelque chose.
    porte: Option<(Instant, Instant)>,
    /// Les jetons écrits que le service compte, et ceux de sa réflexion parmi eux ; l'a-t-il montrée ?
    comptes: Option<(f64, f64)>,
    pense: bool,
}

impl Passage {
    fn ecrits(&self) -> Option<Compte> {
        if self.ecrits.is_some() {
            return self.ecrits;
        }
        let ((tous, reflexion), (premier, dernier)) = self.comptes.zip(self.porte)?;
        let duree = dernier.duration_since(premier);
        // Une réflexion jamais montrée s'est écrite avant le premier morceau : elle n'est pas dans ce temps.
        let jetons = if self.pense { tous } else { tous - reflexion };
        (duree >= ECRITURE_MIN && jetons > 0.0).then_some(Compte {
            jetons,
            ms: duree.as_secs_f64() * 1000.0,
        })
    }
}

/// Les vitesses d'un tour, passage après passage.
#[derive(Debug, Clone, Default)]
pub struct Vitesses {
    lus: Compte,
    ecrits: Compte,
    passage: Passage,
    /// Ce qu'il avait lu, puis écrit, quand le bloc en cours a commencé.
    avant: (Compte, Compte),
}

impl Vitesses {
    /// Un bloc finit, le suivant commence.
    pub fn nouveau_bloc(&mut self) {
        self.nouveau_passage();
        self.avant = (self.lus, self.ecrits);
    }

    /// Les moyennes du bloc en cours, comme `moyennes`.
    pub fn du_bloc(&self) -> (Option<f64>, Option<f64>) {
        let (lus, ecrits) = self.avant;
        (
            self.lus.plus(self.passage.lus).moins(lus).par_seconde(),
            self.ecrits.plus(self.passage.ecrits()).moins(ecrits).par_seconde(),
        )
    }

    /// Un passage commence : celui d'avant, fini ou coupé, rejoint la moyenne.
    pub fn nouveau_passage(&mut self) {
        let avant = std::mem::take(&mut self.passage);
        self.lus = self.lus.plus(avant.lus);
        self.ecrits = self.ecrits.plus(avant.ecrits());
    }

    /// Un morceau du modèle, reçu à `quand`.
    pub fn lire(&mut self, morceau: &Value, quand: Instant) {
        let passage = &mut self.passage;
        if let Some(timings) = morceau.get("timings") {
            let compte = |jetons: &str, ms: &str| {
                let lu = |cle: &str| timings.get(cle).and_then(Value::as_f64).filter(|n| *n > 0.0);
                Some(Compte {
                    jetons: lu(jetons)?,
                    ms: lu(ms)?,
                })
            };
            passage.lus = compte("prompt_n", "prompt_ms").or(passage.lus);
            // Le temps d'écriture part du premier jeton : un seul n'a pas de vitesse (un million par seconde).
            passage.ecrits = compte("predicted_n", "predicted_ms")
                .filter(|ecrits| ecrits.jetons > 1.0)
                .or(passage.ecrits);
        } else if let Some(avancee) = morceau.get("prompt_progress") {
            // Il lit encore : arrêté là, ce qu'il a lu se dit quand même.
            let lu = |cle: &str| avancee.get(cle).and_then(Value::as_f64).unwrap_or_default();
            let (jetons, ms) = (lu("processed") - lu("cache"), lu("time_ms"));
            if jetons > 0.0 && ms > 0.0 {
                passage.lus = Some(Compte { jetons, ms });
            }
        }
        if let Some(usage) = morceau.get("usage")
            && let Some(tous) = usage.get("completion_tokens").and_then(Value::as_f64)
        {
            let reflexion = usage
                .pointer("/completion_tokens_details/reasoning_tokens")
                .and_then(Value::as_f64);
            passage.comptes = Some((tous, reflexion.unwrap_or_default()));
        }
        let Some(delta) = morceau.pointer("/choices/0/delta") else {
            return;
        };
        let dit = |cle: &str| {
            delta
                .get(cle)
                .and_then(Value::as_str)
                .is_some_and(|mots| !mots.is_empty())
        };
        let pense = dit("reasoning_content");
        passage.pense |= pense;
        if pense || dit("content") || delta.get("tool_calls").is_some_and(Value::is_array) {
            let premier = passage.porte.map_or(quand, |(premier, _)| premier);
            passage.porte = Some((premier, quand));
        }
    }

    /// Les jetons lus, puis écrits, par seconde, jusqu'ici ; rien pour ce qui n'est pas su.
    pub fn moyennes(&self) -> (Option<f64>, Option<f64>) {
        (
            self.lus.plus(self.passage.lus).par_seconde(),
            self.ecrits.plus(self.passage.ecrits()).par_seconde(),
        )
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    fn timings(prompt_n: u64, prompt_ms: f64, predicted_n: u64, predicted_ms: f64) -> Value {
        json!({"choices": [{"delta": {"content": "a"}}], "timings": {
            "cache_n": 9000, "prompt_n": prompt_n, "prompt_ms": prompt_ms, "predicted_n": predicted_n,
            "predicted_ms": predicted_ms
        }})
    }

    #[test]
    fn la_moyenne_du_moteur_local_compte_ce_que_chaque_passage_a_vraiment_lu_et_ecrit() {
        let (mut vitesses, t) = (Vitesses::default(), Instant::now());
        assert_eq!(vitesses.moyennes(), (None, None));
        vitesses.nouveau_passage();
        vitesses.lire(&timings(2000, 1000.0, 1, 0.0), t);
        // Le dernier morceau d'un passage dit ses totaux.
        vitesses.lire(&timings(2000, 1000.0, 50, 1000.0), t);
        vitesses.lire(&json!({"choices": [], "usage": {"completion_tokens": 50}}), t);
        assert_eq!(vitesses.moyennes(), (Some(2000.0), Some(50.0)));
        // Le suivant, presque tout en cache, pèse le peu qu'il a lu : pas la moyenne de deux vitesses.
        vitesses.nouveau_passage();
        vitesses.lire(&timings(20, 100.0, 150, 1000.0), t);
        assert_eq!(vitesses.moyennes(), (Some(2020.0 * 1000.0 / 1100.0), Some(100.0)));
        // Un bloc ne compte que ses passages ; le tour, tous.
        assert_eq!(vitesses.du_bloc(), vitesses.moyennes());
        let mut coupees = vitesses.clone();
        coupees.nouveau_bloc();
        assert_eq!(coupees.du_bloc(), (None, None));
        coupees.nouveau_passage();
        coupees.lire(&timings(300, 1000.0, 7, 1000.0), t);
        assert_eq!(coupees.du_bloc(), (Some(300.0), Some(7.0)));
        assert_eq!(coupees.moyennes().1, Some(69.0));
        // Coupé avant son premier morceau, un passage ne change rien.
        vitesses.nouveau_passage();
        vitesses.nouveau_passage();
        assert_eq!(vitesses.moyennes(), (Some(2020.0 * 1000.0 / 1100.0), Some(100.0)));
    }

    #[test]
    fn arrete_pendant_sa_lecture_il_garde_sa_vitesse_et_un_seul_jeton_n_en_a_pas() {
        let (mut vitesses, t) = (Vitesses::default(), Instant::now());
        let avancee = |lus: u64, ms: u64| json!({"choices": [{"delta": {}}], "prompt_progress": {"total": 9000, "cache": 1000, "processed": lus, "time_ms": ms}});
        vitesses.lire(&avancee(1000, 0), t);
        assert_eq!(vitesses.moyennes(), (None, None));
        vitesses.lire(&avancee(3000, 1000), t);
        assert_eq!(vitesses.moyennes(), (Some(2000.0), None));
        vitesses.lire(&timings(8000, 2000.0, 1, 0.001), t);
        assert_eq!(vitesses.moyennes(), (Some(4000.0), None));
    }

    #[test]
    fn un_service_en_ligne_dit_ce_qu_il_ecrit_jamais_ce_qu_il_lit() {
        let (t, ms) = (Instant::now(), Duration::from_millis);
        let mots = |texte: &str| json!({"choices": [{"delta": {"content": texte}}]});
        let usage = |tous: u64, reflexion: u64| {
            json!({"choices": [], "usage": {"prompt_tokens": 900, "completion_tokens": tous,
                "completion_tokens_details": {"reasoning_tokens": reflexion}}})
        };
        let mut vitesses = Vitesses::default();
        // Un morceau vide n'est pas son premier.
        vitesses.lire(
            &json!({"choices": [{"delta": {"role": "assistant", "content": ""}}]}),
            t,
        );
        vitesses.lire(&mots("Un"), t + ms(1000));
        vitesses.lire(&mots(" phare"), t + ms(3000));
        vitesses.lire(&usage(100, 0), t + ms(3500));
        assert_eq!(vitesses.moyennes(), (None, Some(50.0)));
        // Une réflexion cachée n'est pas comptée sur le temps des mots ; montrée, elle l'est.
        let mut cachee = Vitesses::default();
        cachee.lire(&mots("Un"), t);
        cachee.lire(&mots("."), t + ms(1000));
        cachee.lire(&usage(1030, 1000), t + ms(1000));
        assert_eq!(cachee.moyennes().1, Some(30.0));
        let mut montree = Vitesses::default();
        montree.lire(&json!({"choices": [{"delta": {"reasoning_content": "Hm"}}]}), t);
        montree.lire(&mots("Un"), t + ms(1000));
        montree.lire(&usage(1030, 1000), t + ms(1000));
        assert_eq!(montree.moyennes().1, Some(1030.0));
        // Venue d'un bloc, ou sans compte : rien n'est dit.
        let mut bloc = Vitesses::default();
        bloc.lire(&mots("Tout."), t);
        assert_eq!(bloc.moyennes(), (None, None));
        bloc.lire(&usage(40, 0), t + ms(5));
        assert_eq!(bloc.moyennes(), (None, None));
    }
}
