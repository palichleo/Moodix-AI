//! Le plan de travail du modèle, gardé avec le dernier message d'Axolithe de son tour (son champ `taches`) : la liste
//! que l'outil de plan (`axolithe_outils::plan`, `todowrite`) a acceptée en dernier, pour la montrer de nouveau quand la
//! page revient. Comme les étapes, il ne part jamais au modèle, qui relit ses appels au plan dans la conversation.
//! Il ne dépend d'aucune capacité : il est gardé quel que soit ce qui a offert l'outil.

use serde_json::{Map, Value, json};

use crate::js::{espaces_reduits, longueur};

/// Le champ d'un message d'Axolithe où le plan de son tour est gardé.
pub const CHAMP: &str = "taches";
/// Les étapes d'un plan, au plus (celles de l'outil).
pub const TACHES_MAX: usize = 50;
/// Le texte d'une étape, au plus (en unités UTF-16 : un caractère de l'outil en vaut au plus deux).
pub const TEXTE_MAX: usize = 600;

/// Où en est une étape du plan.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Etat {
    AFaire,
    EnCours,
    Faite,
}

impl Etat {
    pub const TOUS: [Etat; 3] = [Etat::AFaire, Etat::EnCours, Etat::Faite];

    pub fn nom(self) -> &'static str {
        match self {
            Etat::AFaire => "a-faire",
            Etat::EnCours => "en-cours",
            Etat::Faite => "faite",
        }
    }

    pub fn depuis(nom: &str) -> Option<Etat> {
        Etat::TOUS.into_iter().find(|etat| etat.nom() == nom)
    }
}

/// Une étape du plan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tache {
    pub texte: String,
    pub etat: Etat,
}

impl Tache {
    /// Telle qu'elle est gardée : `{texte, etat}`.
    pub fn json(&self) -> Value {
        json!({ "texte": self.texte, "etat": self.etat.nom() })
    }

    /// Relue ; rien quand elle n'a pas cette forme.
    pub fn lire(valeur: &Value) -> Option<Tache> {
        let objet = valeur.as_object()?;
        let texte = espaces_reduits(objet.get("texte")?.as_str()?);
        let etat = Etat::depuis(objet.get("etat")?.as_str()?)?;
        (!texte.is_empty() && longueur(&texte) <= TEXTE_MAX).then_some(Tache { texte, etat })
    }
}

/// Un plan relu : ses étapes qui ont leur forme, une seule en cours au plus (la première). Rien quand il n'en a
/// aucune.
pub fn lire(valeur: &Value) -> Vec<Tache> {
    let mut en_cours = false;
    valeur
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Tache::lire)
        .filter(|tache| {
            let garde = !(tache.etat == Etat::EnCours && en_cours);
            en_cours |= tache.etat == Etat::EnCours;
            garde
        })
        .take(TACHES_MAX)
        .collect()
}

/// Le plan d'un message tel qu'il se garde ; rien quand il n'en a pas, ou aucune étape qui ait sa forme.
pub fn gardees(message: &Map<String, Value>) -> Option<Value> {
    let taches = lire(message.get(CHAMP)?);
    (!taches.is_empty()).then(|| Value::Array(taches.iter().map(Tache::json).collect()))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_plan_s_ecrit_et_se_relit() {
        let plan = json!([
            {"texte": "Créer l'image", "etat": "faite"},
            {"texte": "L'animer", "etat": "en-cours"},
            {"texte": "Ajouter le son", "etat": "a-faire"},
        ]);
        let message = json!({"role": "assistant", "taches": plan});
        assert_eq!(gardees(message.as_object().unwrap()), Some(plan.clone()));
        assert_eq!(
            lire(&plan)[1],
            Tache {
                texte: "L'animer".into(),
                etat: Etat::EnCours
            }
        );
    }

    #[test]
    fn seul_ce_qui_a_sa_forme_est_garde() {
        let message = json!({"taches": [
            {"texte": "  Lire \n le code ", "etat": "faite", "intrus": 1},
            {"texte": "", "etat": "a-faire"},
            {"texte": "Annulée", "etat": "cancelled"},
            {"texte": "Corriger", "etat": "en-cours"},
            {"texte": "Deux en cours", "etat": "en-cours"},
            "texte seul",
            {"texte": "x".repeat(TEXTE_MAX + 1), "etat": "a-faire"},
        ]});
        assert_eq!(
            gardees(message.as_object().unwrap()),
            Some(json!([{"texte": "Lire le code", "etat": "faite"}, {"texte": "Corriger", "etat": "en-cours"}]))
        );
        for sans in [
            json!({}),
            json!({"taches": []}),
            json!({"taches": "plan"}),
            json!({"taches": [{"etat": "faite"}]}),
        ] {
            assert!(gardees(sans.as_object().unwrap()).is_none(), "{sans}");
        }
        let long: Vec<Value> = (0..TACHES_MAX + 5)
            .map(|rang| json!({"texte": format!("Étape {rang}"), "etat": "a-faire"}))
            .collect();
        assert_eq!(lire(&Value::Array(long)).len(), TACHES_MAX);
    }
}
