//! Le bilan d'un tour de conversation, gardé avec le dernier message d'Axolithe du tour (son champ `bilan`) : ce que
//! la réponse a pris de temps, et les vitesses moyennes du modèle. `axolithe-boucle` le fait à la fin du tour ; comme
//! les étapes, il ne part jamais au modèle.

use axolithe_core::Probleme;
use rusqlite::{Connection, params};
use serde_json::{Map, Value, json};

use crate::Sql;

/// Le champ d'un message d'Axolithe où le bilan de son tour est gardé.
pub const CHAMP: &str = "bilan";

/// Ce qu'un tour a pris.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Bilan {
    /// Ce que la réponse a duré, en millisecondes, sans le temps passé à attendre l'utilisateur.
    pub ms: Option<u64>,
    /// Les jetons lus, puis écrits, par seconde : la moyenne de ses passages, au dixième. Rien : pas su, jamais zéro.
    pub lus: Option<f64>,
    pub ecrits: Option<f64>,
    /// La réponse continue sous un message que l'utilisateur a écrit pendant elle : ce bilan est celui du bloc d'avant.
    pub suite: bool,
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
        self.ms.is_none() && self.lus.is_none() && self.ecrits.is_none() && !self.suite
    }

    /// Tel qu'il est gardé : `{ms, lus, ecrits, suite}`, ce qui en est su.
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
        if self.suite {
            objet.insert("suite".into(), json!(true));
        }
        Value::Object(objet)
    }

    /// Relu ; rien quand il n'a pas cette forme ou ne dit rien.
    pub fn lire(valeur: &Value) -> Option<Bilan> {
        let objet = valeur.as_object()?;
        let dite = |cle: &str| objet.get(cle).and_then(Value::as_f64);
        let bilan = Bilan {
            ms: objet.get("ms").and_then(Value::as_u64),
            suite: objet.get("suite") == Some(&Value::Bool(true)),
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

/// La réponse de ce message continue sous le message suivant de l'utilisateur.
pub fn continue_apres(message: &Value) -> bool {
    message
        .get(CHAMP)
        .and_then(Bilan::lire)
        .is_some_and(|bilan| bilan.suite)
}

/// Le bilan de la dernière réponse d'une conversation, lu sans ses images. Coupée par des messages écrits pendant elle,
/// son temps est celui de tous ses blocs ; ses vitesses ne sont pas dites, une moyenne de moyennes serait fausse.
pub fn dernier(connexion: &Connection, conversation: &str) -> Result<Option<Value>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT json FROM messages WHERE conversation = ?1 ORDER BY rang DESC")
        .sql()?;
    let mut lignes = requete.query(params![conversation]).sql()?;
    let mut lu: Option<Bilan> = None;
    while let Some(ligne) = lignes.next().sql()? {
        let texte: String = ligne.get(0).sql()?;
        let message = axolithe_core::json::lire(texte.as_bytes()).map_err(Probleme::interne)?;
        let Some(bilan) = message.get(CHAMP).and_then(Bilan::lire) else {
            continue;
        };
        lu = match lu {
            None => Some(bilan),
            Some(apres) if bilan.suite => Some(Bilan {
                ms: apres.ms.zip(bilan.ms).map(|(apres, avant)| apres + avant),
                ..Bilan::default()
            }),
            Some(_) => break,
        };
    }
    Ok(lu
        .map(|bilan| Bilan { suite: false, ..bilan })
        .filter(|bilan| !bilan.vide())
        .map(|bilan| bilan.json()))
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
        assert_eq!(axolithe_core::json::ecrire(&bilan.json()), r#"{"ms":72000}"#);
        assert_eq!(Bilan::lire(&bilan.json()), Some(bilan.clone()));
        // Avec les vitesses moyennes du modèle, au dixième ; un modèle distant ne dit pas ce qu'il lit.
        let local = bilan.clone().avec_vitesses(Some(1760.04), Some(3.4499));
        assert_eq!(
            axolithe_core::json::ecrire(&local.json()),
            r#"{"ms":72000,"lus":1760,"ecrits":3.4}"#
        );
        assert_eq!(Bilan::lire(&local.json()), Some(local));
        let distant = bilan.avec_vitesses(None, Some(58.0));
        assert_eq!(distant.json(), json!({"ms": 72000, "ecrits": 58}));
        // Un bloc dont la réponse continue plus bas le dit, même quand rien d'autre n'en est su.
        let bloc = Bilan {
            suite: true,
            ..Bilan::default()
        };
        assert_eq!(
            (bloc.json(), Bilan::lire(&bloc.json())),
            (json!({"suite": true}), Some(bloc))
        );
        // Pas su n'est jamais zéro.
        assert!(Bilan::default().avec_vitesses(Some(0.0), Some(f64::NAN)).vide());
    }

    #[test]
    fn le_dernier_bilan_reunit_les_blocs_de_la_derniere_reponse() {
        let connexion = Connection::open_in_memory().unwrap();
        connexion
            .execute_batch("CREATE TABLE messages (conversation TEXT, rang INTEGER, json TEXT)")
            .unwrap();
        let mut rang = 0;
        let mut dit = |bilan: Value| {
            rang += 1;
            let message = json!({"role": "assistant", "content": "", "bilan": bilan}).to_string();
            connexion
                .execute("INSERT INTO messages VALUES ('c', ?1, ?2)", params![rang, message])
                .unwrap();
            dernier(&connexion, "c").unwrap()
        };
        assert_eq!(dit(json!({"ms": 900, "suite": true})), Some(json!({"ms": 900})));
        // Gardée avant que les blocs n'aient le leur : son seul bilan, tel quel.
        assert_eq!(dit(json!({"ms": 50, "ecrits": 3})), Some(json!({"ms": 950})));
        assert_eq!(
            dit(json!({"ms": 70, "ecrits": 3})),
            Some(json!({"ms": 70, "ecrits": 3}))
        );
        assert_eq!(
            dit(json!({"ms": 5, "lus": 9, "suite": true})),
            Some(json!({"ms": 5, "lus": 9}))
        );
        assert_eq!(dit(json!({"ms": 6, "suite": true})), Some(json!({"ms": 11})));
        assert_eq!(dit(json!({"ms": 7, "lus": 9})), Some(json!({"ms": 18})));
        assert_eq!(dit(json!({"lus": 9})), Some(json!({"lus": 9})));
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
