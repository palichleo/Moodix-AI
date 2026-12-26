//! Ce que le bloc « Compact » d'un allègement du contexte montre, gardé avec son étape (son champ `compact`) pour
//! revenir identique après un rechargement et dans une conversation rouverte : la taille de la demande avant et
//! après, la fenêtre du modèle quand elle est connue, ce qui a été gardé et ce qui a été retiré (une ligne chacun), et
//! le texte du résumé quand le modèle en a écrit un. Rien n'est inventé : sans taille d'après (un résumé qui s'écrit
//! encore), il n'y en a pas.

use serde_json::{Map, Value, json};

use crate::js::{espaces_reduits, longueur};
use crate::texte::debut;

/// Les lignes gardées ou retirées, au plus chacune.
pub const LIGNES_MAX: usize = 20;
/// Une ligne, au plus (en unités UTF-16).
pub const LIGNE_MAX: usize = 200;
/// Le texte d'un résumé, au plus (en unités UTF-16).
pub const RESUME_MAX: usize = 60_000;

/// Les données d'un bloc « Compact ».
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Compact {
    /// La taille de la demande avant l'allègement, en jetons.
    pub avant: u64,
    /// Après ; rien tant qu'elle n'est pas connue.
    pub apres: Option<u64>,
    /// Pendant un résumé, avant que la taille d'après soit connue : ce qui est gardé à coup sûr (la suite gardée telle
    /// quelle et ce qui ne s'allège jamais).
    pub sur: Option<u64>,
    /// La fenêtre du modèle ; rien quand elle n'est pas connue.
    pub fenetre: Option<u64>,
    pub gardes: Vec<String>,
    pub retires: Vec<String>,
    /// Le texte du résumé écrit par le modèle.
    pub resume: Option<String>,
}

fn lignes(valeur: Option<&Value>) -> Vec<String> {
    valeur
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|ligne| debut(&espaces_reduits(ligne), LIGNE_MAX).to_string())
        .filter(|ligne| !ligne.is_empty())
        .take(LIGNES_MAX)
        .collect()
}

impl Compact {
    /// Tel qu'il se garde.
    pub fn json(&self) -> Value {
        let mut objet = Map::new();
        objet.insert("avant".into(), json!(self.avant));
        if let Some(apres) = self.apres {
            objet.insert("apres".into(), json!(apres));
        }
        if let Some(sur) = self.sur.filter(|_| self.apres.is_none()) {
            objet.insert("sur".into(), json!(sur));
        }
        if let Some(fenetre) = self.fenetre {
            objet.insert("fenetre".into(), json!(fenetre));
        }
        objet.insert("gardes".into(), json!(self.gardes));
        objet.insert("retires".into(), json!(self.retires));
        if let Some(resume) = &self.resume {
            objet.insert("resume".into(), json!(resume));
        }
        Value::Object(objet)
    }

    /// Relu ; rien quand il n'a pas sa forme (une taille d'avant au moins).
    pub fn lire(valeur: &Value) -> Option<Compact> {
        let avant = valeur.get("avant")?.as_u64()?;
        Some(Compact {
            avant,
            apres: valeur.get("apres").and_then(Value::as_u64),
            sur: valeur.get("sur").and_then(Value::as_u64),
            fenetre: valeur.get("fenetre").and_then(Value::as_u64).filter(|f| *f > 0),
            gardes: lignes(valeur.get("gardes")),
            retires: lignes(valeur.get("retires")),
            resume: valeur
                .get("resume")
                .and_then(Value::as_str)
                .filter(|t| !t.trim().is_empty())
                .map(|t| {
                    if longueur(t) <= RESUME_MAX {
                        t.to_string()
                    } else {
                        debut(t, RESUME_MAX).to_string()
                    }
                }),
        })
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_bloc_s_ecrit_et_se_relit() {
        let bloc = Compact {
            avant: 118_000,
            apres: Some(31_000),
            sur: None,
            fenetre: Some(128_000),
            gardes: vec!["Vos 6 messages".into(), "Le plan et l'étape en cours".into()],
            retires: vec!["14 anciens résultats d'outils".into()],
            resume: Some("## Goal\nExport WebP.".into()),
        };
        assert_eq!(Compact::lire(&bloc.json()), Some(bloc));
        // Sans taille d'après ni fenêtre : rien d'inventé.
        let en_cours = Compact {
            avant: 90_000,
            ..Compact::default()
        };
        assert_eq!(
            axolithe_core::json::ecrire(&en_cours.json()),
            r#"{"avant":90000,"gardes":[],"retires":[]}"#
        );
        assert_eq!(Compact::lire(&en_cours.json()), Some(en_cours));
        // Pendant un résumé, ce qui est gardé à coup sûr ; plus dit une fois la taille d'après connue.
        let sur = Compact {
            avant: 90_000,
            sur: Some(30_000),
            ..Compact::default()
        };
        assert_eq!(Compact::lire(&sur.json()), Some(sur.clone()));
        let finie = Compact {
            apres: Some(20_000),
            ..sur
        };
        assert!(finie.json().get("sur").is_none());
    }

    #[test]
    fn seul_ce_qui_a_sa_forme_est_garde() {
        assert_eq!(Compact::lire(&json!({"apres": 3})), None);
        let lu = Compact::lire(&json!({"avant": 10, "fenetre": 0, "gardes": ["  a \n b ", 3, ""], "resume": "  "}))
            .expect("relu");
        assert_eq!(lu.gardes, vec!["a b".to_string()]);
        assert_eq!((lu.fenetre, lu.resume), (None, None));
        let trop: Vec<String> = (0..LIGNES_MAX + 3).map(|i| format!("ligne {i}")).collect();
        assert_eq!(
            Compact::lire(&json!({"avant": 1, "retires": trop}))
                .expect("relu")
                .retires
                .len(),
            LIGNES_MAX
        );
    }
}
