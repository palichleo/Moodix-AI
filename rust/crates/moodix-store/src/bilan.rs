//! Le bilan d'un tour de conversation, gardé avec le dernier message de Moodix du tour (son champ `bilan`) : ce que
//! la réponse a pris de temps, et les vitesses moyennes du modèle. `moodix-boucle` le fait à la fin du tour ; comme
//! les étapes, il ne part jamais au modèle.

use moodix_core::Probleme;
use rusqlite::{Connection, params};
use serde_json::{Map, Value, json};

use crate::Sql;

/// Le champ d'un message de Moodix où le bilan de son tour est gardé.
pub const CHAMP: &str = "bilan";

/// Ce qu'un tour a pris.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Bilan {
    /// Ce que la réponse a duré, en millisecondes, sans le temps passé à attendre l'utilisateur.
    pub ms: Option<u64>,
    /// Les jetons lus, puis écrits, par seconde : la moyenne de ses passages, au dixième. Rien : pas su, jamais zéro.
    pub lus: Option<f64>,
    pub ecrits: Option<f64>,
}

/// Une vitesse au dixième ; rien quand elle n'en est pas une.
fn vitesse(valeur: f64) -> Option<f64> {
    let dite = crate::js::arrondi(valeur * 10.0) / 10.0;
    (dite.is_finite() && dite > 0.0).then_some(dite)
}

impl Bilan {
    /// Avec les vitesses moyennes du modèle.
    pub fn avec_vitesses(mut self, lus: Option<f64>, ecrits: Option<f64>) -> Bilan {
        self.lus = lus.and_then(vitesse);
        self.ecrits = ecrits.and_then(vitesse);
        self
    }

    /// Rien n'est su de ce tour.
    pub fn vide(&self) -> bool {
        self.ms.is_none() && self.lus.is_none() && self.ecrits.is_none()
    }

    /// Tel qu'il est gardé : `{ms, lus, ecrits}`, ce qui en est su.
    pub fn json(&self) -> Value {
        let mut objet = Map::new();
        if let Some(ms) = self.ms {
            objet.insert("ms".into(), json!(ms));
        }
        for (cle, dite) in [("lus", self.lus), ("ecrits", self.ecrits)] {
            if let Some(dite) = dite {
                objet.insert(cle.into(), crate::js::nombre(dite));
            }
        }
        Value::Object(objet)
    }

    /// Relu ; rien quand il n'a pas cette forme ou ne dit rien.
    pub fn lire(valeur: &Value) -> Option<Bilan> {
        let objet = valeur.as_object()?;
        let dite = |cle: &str| objet.get(cle).and_then(Value::as_f64);
        let bilan = Bilan {
            ms: objet.get("ms").and_then(Value::as_u64),
            ..Bilan::default()
        }
        .avec_vitesses(dite("lus"), dite("ecrits"));
        (!bilan.vide()).then_some(bilan)
    }
}

/// Le bilan d'un message tel qu'il se garde ; rien quand il n'en a pas qui ait sa forme.
pub fn garde(message: &Map<String, Value>) -> Option<Value> {
    Bilan::lire(message.get(CHAMP)?).map(|bilan| bilan.json())
}

/// Le dernier bilan d'une conversation : celui de son dernier message qui en a un, lu sans ses images.
pub fn dernier(connexion: &Connection, conversation: &str) -> Result<Option<Value>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT json FROM messages WHERE conversation = ?1 ORDER BY rang DESC")
        .sql()?;
    let mut lignes = requete.query(params![conversation]).sql()?;
    while let Some(ligne) = lignes.next().sql()? {
        let texte: String = ligne.get(0).sql()?;
        let message = moodix_core::json::lire(texte.as_bytes()).map_err(Probleme::interne)?;
        if let Some(bilan) = message.as_object().and_then(garde) {
            return Ok(Some(bilan));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_bilan_s_ecrit_et_se_relit() {
        let bilan = Bilan {
            ms: Some(72_000),
            ..Bilan::default()
        };
        assert_eq!(moodix_core::json::ecrire(&bilan.json()), r#"{"ms":72000}"#);
        assert_eq!(Bilan::lire(&bilan.json()), Some(bilan.clone()));
        // Avec les vitesses moyennes du modèle, au dixième ; un modèle distant ne dit pas ce qu'il lit.
        let local = bilan.clone().avec_vitesses(Some(1760.04), Some(3.4499));
        assert_eq!(
            moodix_core::json::ecrire(&local.json()),
            r#"{"ms":72000,"lus":1760,"ecrits":3.4}"#
        );
        assert_eq!(Bilan::lire(&local.json()), Some(local));
        let distant = bilan.avec_vitesses(None, Some(58.0));
        assert_eq!(distant.json(), json!({"ms": 72000, "ecrits": 58}));
        // Pas su n'est jamais zéro.
        assert!(Bilan::default().avec_vitesses(Some(0.0), Some(f64::NAN)).vide());
    }

    #[test]
    fn seul_un_bilan_bien_forme_est_garde() {
        let message = json!({"role": "assistant", "bilan": {"ms": 4000, "lus": -3, "ecrits": "58", "plus": true}});
        assert_eq!(garde(message.as_object().unwrap()), Some(json!({"ms": 4000})));
        for sans in [
            json!({"role": "assistant"}),
            json!({"bilan": {}}),
            json!({"bilan": "non"}),
            json!({"bilan": {"ms": "4"}}),
            json!({"bilan": {"lus": 0}}),
            json!({"bilan": [1]}),
        ] {
            assert!(garde(sans.as_object().unwrap()).is_none());
        }
    }
}
