//! Ce que le modèle ne relit plus d'un message, gardé avec lui (son champ `allege`) : l'allègement du contexte
//! (`axolithe_agent::compaction`) le pose quand la fenêtre du modèle va déborder. Le message lui-même ne change jamais :
//! l'écran le montre entier, et la vue du modèle se recalcule à l'identique d'un passage à l'autre, après un
//! rechargement compris. Les décisions sont cumulatives : ce qui est retiré le reste.
//!
//! Sa forme : `{texte?, reflexion?, resume?, images?}`.
//! - `texte` : ce que le modèle lit à la place du contenu (un vieux résultat d'outil, une image lue) ;
//! - `reflexion: false` : la réflexion de ce message n'est plus relue ;
//! - `resume` : tout ce qui précède ce message est remplacé, pour le modèle, par ce résumé ;
//! - `images` : combien des images jointes à ce début il relit encore, les plus récentes ; rien : toutes.

use serde_json::{Map, Value, json};

use crate::js::longueur;

/// Le champ d'un message où son allègement est gardé.
pub const CHAMP: &str = "allege";
/// Le texte qui remplace un contenu, au plus (en unités UTF-16).
pub const TEXTE_MAX: usize = 4_000;
/// Un résumé, au plus (en unités UTF-16) : le dernier message de l'utilisateur y est entier, avec ce que le cadre garde du reste
/// (`axolithe_agent::compaction::cadre::PART_MAX`). Un plus long serait perdu en silence, et la conversation résumée sans fin.
pub const RESUME_MAX: usize = 3 * crate::messages::TEXTE_MAX;

/// L'allègement d'un message.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Allege {
    pub texte: Option<String>,
    /// La réflexion n'est plus relue.
    pub sans_reflexion: bool,
    pub resume: Option<String>,
    pub images: Option<usize>,
}

impl Allege {
    /// Relu ; ce qui n'a pas sa forme est laissé de côté.
    pub fn lire(valeur: &Value) -> Allege {
        let texte_de = |cle: &str, max: usize| {
            valeur
                .get(cle)
                .and_then(Value::as_str)
                .filter(|t| !t.trim().is_empty() && longueur(t) <= max)
                .map(str::to_string)
        };
        let resume = texte_de("resume", RESUME_MAX);
        let images = valeur.get("images").and_then(Value::as_u64);
        Allege {
            texte: texte_de("texte", TEXTE_MAX),
            sans_reflexion: valeur.get("reflexion") == Some(&Value::Bool(false)),
            images: images
                .filter(|_| resume.is_some())
                .and_then(|n| usize::try_from(n).ok()),
            resume,
        }
    }

    /// Celui d'un message ; vide quand il n'en a pas.
    pub fn de(message: &Value) -> Allege {
        message.get(CHAMP).map(Allege::lire).unwrap_or_default()
    }

    pub fn vide(&self) -> bool {
        self == &Allege::default()
    }

    /// Tel qu'il se garde.
    pub fn json(&self) -> Value {
        let mut objet = Map::new();
        if let Some(texte) = &self.texte {
            objet.insert("texte".into(), json!(texte));
        }
        if self.sans_reflexion {
            objet.insert("reflexion".into(), json!(false));
        }
        if let Some(resume) = &self.resume {
            objet.insert("resume".into(), json!(resume));
        }
        if let Some(images) = self.images {
            objet.insert("images".into(), json!(images));
        }
        Value::Object(objet)
    }
}

/// L'allègement d'un message tel qu'il se garde ; rien quand il n'en a pas.
pub fn garde(message: &Map<String, Value>) -> Option<Value> {
    let allege = Allege::lire(message.get(CHAMP)?);
    (!allege.vide()).then(|| allege.json())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_allegement_s_ecrit_et_se_relit() {
        let message = json!({"role": "tool", "allege": {"texte": "[Old tool output cleared.]", "reflexion": false}});
        assert_eq!(
            garde(message.as_object().unwrap()),
            Some(json!({"texte": "[Old tool output cleared.]", "reflexion": false}))
        );
        let resume = json!({"allege": {"resume": "## Goal\nUn phare."}});
        assert_eq!(
            Allege::de(&resume),
            Allege {
                resume: Some("## Goal\nUn phare.".into()),
                ..Allege::default()
            }
        );
    }

    #[test]
    fn seul_ce_qui_a_sa_forme_est_garde() {
        let message = json!({"allege": {"texte": "  ", "reflexion": true, "resume": 3, "intrus": "x"}});
        assert!(garde(message.as_object().unwrap()).is_none());
        let trop = json!({"allege": {"texte": "x".repeat(TEXTE_MAX + 1)}});
        assert!(garde(trop.as_object().unwrap()).is_none());
        for sans in [json!({}), json!({"allege": "tout"}), json!({"allege": {}})] {
            assert!(garde(sans.as_object().unwrap()).is_none(), "{sans}");
            assert!(Allege::de(&sans).vide());
        }
    }
}
