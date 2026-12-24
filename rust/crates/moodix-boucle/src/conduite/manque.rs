//! Un appel d'outil manqué (`passage::Manque`) : illisible, ou coupé à la longueur maximale. Rien n'en est fait ni gardé ;
//! la réponse est redemandée, et le modèle lit une fois pourquoi, là où elle aurait été. Cette phrase n'est ni montrée ni
//! écrite dans la conversation : la réponse suivante venue, elle a servi.
//!
//! Pas dans un passage dont l'appel n'est pas attendu (une annonce, la suite muette d'une création, un résumé), ni pour un
//! texte coupé : il reste à l'écran.

use serde_json::{Value, json};

use super::Conduite;
use crate::evenement::EvenementTour;

/// Les réponses illisibles redemandées de suite, au plus ; une réponse lue remet le compte à zéro.
const ILLISIBLES_MAX: u32 = 3;
/// Les coupures expliquées au modèle dans un tour, au plus.
const COUPURES_MAX: u32 = 2;

/// Là où la longueur maximale a coupé une réponse sans mots à garder.
pub(super) enum Coupure<'a> {
    Reflexion,
    /// Dans les arguments de cet outil, quand son nom est su.
    Appel(Option<&'a str>),
}

/// Ce qu'un tour sait de ses appels manqués.
#[derive(Default)]
pub(super) struct Manques {
    illisibles: u32,
    coupures: u32,
    /// Ce que le modèle lira avec la demande suivante, et les messages arrivés depuis : ils viennent après.
    a_dire: Option<(String, usize)>,
}

impl Manques {
    /// La réponse du modèle est venue : ce qu'il a lu avec elle a servi.
    pub(super) fn repondu(&mut self) {
        self.a_dire = None;
    }

    /// Elle n'avait aucun appel illisible.
    pub(super) fn lisible(&mut self) {
        self.illisibles = 0;
    }

    /// Un appel de `outil` que rien n'a pu lire. Faux : trop de suite, la réponse finit là.
    pub(super) fn illisible(&mut self, outil: Option<&str>) -> bool {
        if self.illisibles >= ILLISIBLES_MAX {
            return false;
        }
        self.illisibles += 1;
        self.a_dire = Some((
            format!(
                "Your previous response was discarded because it contained {} written as text, which could not be read, so no tool ran. If you meant to call a tool, call it with its arguments as one valid JSON object that matches its input schema. If you meant to show tool-call syntax, put it in a code block.",
                un_appel(outil, "tool call")
            ),
            0,
        ));
        true
    }

    /// Une réponse coupée après `ecrits` jetons, quand le modèle les compte. Faux : assez expliqué dans ce tour.
    pub(super) fn coupure(&mut self, ou: &Coupure<'_>, ecrits: Option<u64>) -> bool {
        if self.coupures >= COUPURES_MAX {
            return false;
        }
        self.coupures += 1;
        let apres = ecrits
            .filter(|n| *n > 0)
            .map(|n| format!(" after {n} tokens"))
            .unwrap_or_default();
        let quoi_faire = match ou {
            Coupure::Reflexion => "Use what you already have. Choose one concrete next step, a tool call or your answer, and do not restart the analysis.".to_string(),
            Coupure::Appel(outil) => format!(
                "It stopped inside the arguments of {}, so no tool ran. Split long content or edits into several smaller tool calls.",
                un_appel(*outil, if outil.is_some() { "call" } else { "tool call" })
            ),
        };
        self.a_dire = Some((
            format!(
                "Your previous response was discarded because it reached the output token limit{apres}. {quoi_faire}"
            ),
            0,
        ));
        true
    }

    /// `combien` messages viennent d'être ajoutés à la fin de la conversation.
    pub(super) fn arrives(&mut self, combien: usize) {
        if let Some((_, depuis)) = &mut self.a_dire {
            *depuis += combien;
        }
    }

    /// La conversation telle que le modèle la lit avec ce qu'il doit apprendre ; rien : telle quelle.
    pub(super) fn expliquer(&self, messages: &[Value]) -> Option<Vec<Value>> {
        let (note, depuis) = self.a_dire.as_ref()?;
        let mut lus = messages.to_vec();
        lus.insert(
            lus.len().saturating_sub(*depuis),
            json!({"role": "user", "internal": true, "content": note}),
        );
        Some(lus)
    }
}

/// « a `write` call », « a tool call ».
fn un_appel(outil: Option<&str>, genre: &str) -> String {
    outil.map_or_else(|| format!("a {genre}"), |nom| format!("a `{nom}` {genre}"))
}

impl Conduite {
    /// La réponse refaite : rien de ce qui en a été reçu n'est gardé. `note` : pourquoi, dit à l'utilisateur pendant ce temps.
    pub(super) fn redemander(&self, note: &str, sans_reflexion: bool) {
        self.changer(|d| {
            d.compteurs.sans_reflexion = sans_reflexion;
            d.texte.clear();
            d.raisonnement.clear();
            d.note = note.into();
        });
        self.publier(EvenementTour::Redemande { note: note.into() });
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn dit(manques: &Manques) -> String {
        let lus = manques.expliquer(&[]).unwrap();
        assert_eq!((lus.len(), &lus[0]["internal"]), (1, &json!(true)));
        lus[0]["content"].as_str().unwrap().to_string()
    }

    #[test]
    fn trois_illisibles_de_suite_puis_une_reponse_lue_remet_a_zero() {
        let mut manques = Manques::default();
        for _ in 0..2 {
            assert!((0..3).all(|_| manques.illisible(None)));
            assert!(!manques.illisible(None));
            manques.lisible();
        }
        assert!(manques.illisible(Some("read")));
        assert!(dit(&manques).starts_with(
            "Your previous response was discarded because it contained a `read` tool call written as text,"
        ));
        manques.illisible(None);
        assert!(dit(&manques).contains("it contained a tool call written as text,"));
        manques.repondu();
        assert!(manques.expliquer(&[]).is_none());
    }

    #[test]
    fn deux_coupures_par_tour_disent_ou_et_quoi_faire() {
        let mut manques = Manques::default();
        assert!(manques.coupure(&Coupure::Appel(Some("write")), Some(8192)));
        assert_eq!(
            dit(&manques),
            "Your previous response was discarded because it reached the output token limit after 8192 tokens. It stopped inside the arguments of a `write` call, so no tool ran. Split long content or edits into several smaller tool calls."
        );
        manques.lisible();
        assert!(manques.coupure(&Coupure::Reflexion, None));
        assert_eq!(
            dit(&manques),
            "Your previous response was discarded because it reached the output token limit. Use what you already have. Choose one concrete next step, a tool call or your answer, and do not restart the analysis."
        );
        manques.repondu();
        assert!(!manques.coupure(&Coupure::Appel(None), None));
        assert!(manques.expliquer(&[]).is_none());
    }

    #[test]
    fn un_message_arrive_depuis_se_lit_apres() {
        let mut manques = Manques::default();
        manques.arrives(3);
        manques.illisible(None);
        manques.arrives(1);
        let lus = manques.expliquer(&[json!("avant"), json!("arrivé")]).unwrap();
        assert_eq!((&lus[0], &lus[2]), (&json!("avant"), &json!("arrivé")));
    }
}
