//! Une création du Chat qui n'est pas allée au bout (refusée, arrêtée, ratée, restée sans réponse, une série coupée en
//! chemin) : ce qu'il faut pour la proposer de nouveau sans le modèle de chat, gardé à côté du résultat de son appel
//! (message `tool`), avec où elle en était (`part`). Le modèle de chat ne lit ni l'un ni l'autre.

use serde_json::{Map, Value, json};

use crate::js::longueur;

/// Les réglages à reprendre.
pub const CHAMP: &str = "reprise";
/// Où elle en était quand elle a été arrêtée, de 0 à 1.
pub const PART: &str = "part";
/// Ce que l'utilisateur a pu changer, au plus (`MODIFS_MAX` des propositions), et son poids.
const MODIFS_MAX: usize = 60;
const POIDS_MAX: usize = 200_000;

/// Ce qu'une création garde pour revenir.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Reprise {
    /// Ce qui se propose, quand ce n'est pas l'appel du modèle lui-même (le remplacement d'un personnage).
    pub appel: Option<Value>,
    /// Lancée à la main (le Studio, un bouton d'une prise) : ce que l'utilisateur avait demandé, tel que la file le garde.
    pub a_la_main: Option<Value>,
    /// Ce que l'utilisateur avait changé sur sa carte, dans l'ordre.
    pub modifs: Vec<Value>,
    /// Le modèle que sa carte montrait : un autre ne prend pas sa place sans se dire.
    pub modele: Option<String>,
    /// D'une série : combien sont faites, sur combien.
    pub faites: usize,
    pub total: usize,
}

impl Reprise {
    /// D'après sa proposition (`demande`). `faite` : celle-là est faite, c'est la suivante de sa série qui manque.
    pub fn de(demande: &Value, faite: bool) -> Reprise {
        let serie = |cle: &str| {
            demande
                .pointer(&format!("/series/{cle}"))
                .and_then(Value::as_u64)
                .map_or(1, |n| n as usize)
        };
        let (rang, total) = (serie("index").max(1), serie("total").max(1));
        let faites = if faite { rang } else { rang - 1 };
        let mut modifs: Vec<Value> = demande
            .get("modifs")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        // Le dernier prompt et la dernière graine suffisent.
        for cle in ["prompt", "seed"] {
            let dernier = modifs.iter().rposition(|modif| modif.get(cle).is_some());
            for modif in modifs[..dernier.unwrap_or(0)]
                .iter_mut()
                .filter_map(Value::as_object_mut)
            {
                modif.shift_remove(cle);
            }
        }
        for modif in modifs.iter_mut().filter_map(Value::as_object_mut) {
            // Le prompt et la graine sont ceux d'une seule image ; le nombre est celui qui manque.
            if faite {
                modif.shift_remove("prompt");
                modif.shift_remove("seed");
            }
            if faites > 0 {
                modif.shift_remove("nombre");
            }
        }
        modifs.retain(|modif| modif.as_object().is_some_and(|m| !m.is_empty()));
        let modele = demande.get("workflowName").and_then(Value::as_str);
        Reprise {
            modele: modele.filter(|nom| !nom.is_empty()).map(str::to_string),
            modifs,
            faites,
            total,
            ..Reprise::default()
        }
    }

    /// Celle d'un message, telle que la conversation la garde.
    pub fn lire(message: &Value) -> Reprise {
        let garde = message.as_object().and_then(garde).unwrap_or(Value::Null);
        let nombre = |cle: &str| garde.get(cle).and_then(Value::as_u64).unwrap_or(0) as usize;
        Reprise {
            appel: garde.get("appel").cloned(),
            a_la_main: garde.get("aLaMain").cloned(),
            modifs: garde
                .get("modifs")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
            modele: garde.get("modele").and_then(Value::as_str).map(str::to_string),
            faites: nombre("faites"),
            total: nombre("total").max(1),
        }
    }

    /// À sa place dans la création entière : `faites` l'étaient déjà, sur `total`.
    pub fn dans(mut self, faites: usize, total: usize) -> Reprise {
        (self.faites, self.total) = (faites, total.max(1));
        if faites > 0 {
            for modif in self.modifs.iter_mut().filter_map(Value::as_object_mut) {
                modif.shift_remove("nombre");
            }
            self.modifs
                .retain(|modif| modif.as_object().is_some_and(|m| !m.is_empty()));
        }
        self
    }

    pub fn json(&self) -> Value {
        let mut dite = Map::new();
        if let Some(appel) = &self.appel {
            dite.insert("appel".into(), appel.clone());
        }
        if let Some(demande) = &self.a_la_main {
            dite.insert("aLaMain".into(), demande.clone());
        }
        if !self.modifs.is_empty() {
            dite.insert("modifs".into(), json!(self.modifs));
        }
        if let Some(modele) = &self.modele {
            dite.insert("modele".into(), json!(modele));
        }
        if self.total > 1 {
            dite.insert("faites".into(), json!(self.faites));
            dite.insert("total".into(), json!(self.total));
        }
        Value::Object(dite)
    }

    /// Celle d'une création à la main, d'après ce que la file en garde.
    pub fn de_la_main(demande: &Value) -> Reprise {
        let mut demandee = demande.as_object().cloned().unwrap_or_default();
        demandee.shift_remove("proposition");
        let modifs = demandee.shift_remove("modifs").unwrap_or(Value::Null);
        Reprise {
            a_la_main: Some(Value::Object(demandee)),
            ..Reprise::de(&json!({ "modifs": modifs }), false)
        }
    }

    /// Celles qui manquent.
    pub fn manquent(&self) -> usize {
        self.total.saturating_sub(self.faites).max(1)
    }
}

fn est_un_resultat(message: &Map<String, Value>) -> bool {
    message.get("role").and_then(Value::as_str) == Some("tool")
}

/// Ce qu'un message en garde ; rien de mal formé, ni sur un autre rôle.
pub(crate) fn garde(message: &Map<String, Value>) -> Option<Value> {
    let reprise = message.get(CHAMP).filter(|_| est_un_resultat(message))?.as_object()?;
    let mut sure = Map::new();
    if let Some(appel) = reprise.get("appel") {
        let dit = |cle: &str| appel.get(cle)?.as_str().filter(|dit| !dit.is_empty());
        sure.insert(
            "appel".into(),
            json!({ "name": dit("name").filter(|nom| longueur(nom) <= 64)?, "arguments": dit("arguments")? }),
        );
    }
    if let Some(demande) = reprise.get("aLaMain") {
        sure.insert(
            "aLaMain".into(),
            demande
                .as_object()
                .filter(|d| d.get("name").is_some_and(Value::is_string))?
                .clone()
                .into(),
        );
    }
    if let Some(modifs) = reprise.get("modifs") {
        let modifs = modifs.as_array().filter(|m| m.len() <= MODIFS_MAX)?;
        if !modifs.iter().all(Value::is_object) {
            return None;
        }
        sure.insert("modifs".into(), json!(modifs));
    }
    let modele = reprise.get("modele").and_then(Value::as_str);
    if let Some(modele) = modele.filter(|nom| longueur(nom) <= 200) {
        sure.insert("modele".into(), json!(modele));
    }
    if let (Some(faites), Some(total)) = (
        reprise.get("faites").and_then(Value::as_u64),
        reprise.get("total").and_then(Value::as_u64),
    ) {
        if faites > total || total > 64 {
            return None;
        }
        sure.insert("faites".into(), json!(faites));
        sure.insert("total".into(), json!(total));
    }
    let sure = Value::Object(sure);
    (longueur(&sure.to_string()) <= POIDS_MAX).then_some(sure)
}

/// Où un message dit que sa création s'est arrêtée.
pub(crate) fn part(message: &Map<String, Value>) -> Option<Value> {
    let part = message.get(PART).filter(|_| est_un_resultat(message))?.as_f64()?;
    (0.0..=1.0).contains(&part).then(|| json!(part))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_serie_coupee_garde_ce_qui_manque_et_les_reglages_de_toutes() {
        let demande = json!({ "series": { "id": "s", "index": 2, "total": 4 },
            "modifs": [{ "prompt": "Un po" }, { "width": 768, "seed": 3 }, { "prompt": "Un port", "seed": 4 }, { "nombre": 4 }] });
        let refusee = Reprise::de(&demande, false);
        assert_eq!((refusee.faites, refusee.total, refusee.manquent()), (1, 4, 3));
        assert_eq!(
            refusee.modifs,
            [json!({ "width": 768 }), json!({ "prompt": "Un port", "seed": 4 })]
        );
        let faite = Reprise::de(&demande, true);
        assert_eq!((faite.manquent(), &faite.modifs), (2, &vec![json!({ "width": 768 })]));
        // Une seule, ou la première d'une série : tout ce que l'utilisateur avait choisi, le nombre compris.
        let premiere = Reprise::de(
            &json!({ "modifs": [{ "nombre": 3 }], "series": { "index": 1, "total": 3 } }),
            false,
        );
        assert_eq!((premiere.faites, premiere.modifs), (0, vec![json!({ "nombre": 3 })]));
        assert_eq!(Reprise::de(&json!({}), false).json(), json!({}));
        // Le modèle que la carte montrait.
        let sien = Reprise::de(&json!({ "workflowName": "Krea 2" }), false).json();
        let message = json!({ "role": "tool", "content": "{}", "reprise": sien });
        assert_eq!(Reprise::lire(&message).modele.as_deref(), Some("Krea 2"));
    }

    #[test]
    fn elle_se_garde_sur_un_resultat_seulement_et_bien_formee() {
        let message = |role: &str, reprise: Value, part: Value| {
            json!({ "role": role, "content": "{}", "reprise": reprise, "part": part })
                .as_object()
                .cloned()
                .unwrap_or_default()
        };
        let reprise = json!({ "appel": { "name": "replace_character", "arguments": "{}" }, "modifs": [{ "seed": 4 }],
            "faites": 1, "total": 3 });
        let sien = message("tool", reprise.clone(), json!(0.42));
        assert_eq!((garde(&sien), part(&sien)), (Some(reprise.clone()), Some(json!(0.42))));
        assert_eq!(Reprise::lire(&Value::Object(sien)).json(), reprise);
        let autre = message("assistant", reprise, json!(0.42));
        assert_eq!((garde(&autre), part(&autre)), (None, None));
        for mauvaise in [
            json!("x"),
            json!({ "modifs": ["x"] }),
            json!({ "faites": 3, "total": 2 }),
            json!({ "appel": { "name": "" } }),
        ] {
            let mal = message("tool", mauvaise.clone(), json!(42));
            assert_eq!((garde(&mal), part(&mal)), (None, None), "{mauvaise}");
        }
    }
}
