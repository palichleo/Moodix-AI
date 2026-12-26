//! Ce qu'un clic change au film (`POST /api/film`) : un `change` de ses réglages, tel qu'il a été proposé, ou la
//! longueur d'un plan encore à créer.

use axolithe_agent::film::plans::{self, modeles};
use axolithe_agent::passages::arrangeur::bobine::a_creer;
use axolithe_core::{Code, Probleme};
use serde_json::{Map, Value};

use super::{Film, texte};

impl Film<'_> {
    /// La bobine avec ce changement ; seul ce que la vue propose est accepté.
    pub fn changer(&self, change: &Map<String, Value>) -> Result<Value, Probleme> {
        if let (2, Some(plan), Some(secondes)) = (
            change.len(),
            change.get("plan").and_then(Value::as_str),
            change.get("secondes").and_then(Value::as_f64),
        ) {
            return self.changer_la_longueur(plan, secondes);
        }
        let change = Value::Object(change.clone());
        let propose = self
            .choix()
            .iter()
            .filter_map(|ligne| ligne["liste"].as_array())
            .flatten()
            .any(|possible| possible.get("change") == Some(&change));
        if !propose {
            return Err(Probleme::new(Code::ModificationsInvalides));
        }
        let mut bobine = self.bobine.clone();
        for cle in ["format", "width", "height"] {
            if let Some(valeur) = change.get(cle) {
                bobine[cle] = valeur.clone();
            }
        }
        if let Some(famille) = change.get("model") {
            for plan in bobine["plans"].as_array_mut().into_iter().flatten() {
                if a_creer(plan) && !self.se_cree(plan) {
                    plan["todo"]["model"] = famille.clone();
                }
            }
        }
        Ok(bobine)
    }

    fn changer_la_longueur(&self, id: &str, secondes: f64) -> Result<Value, Probleme> {
        let plans = self.plans();
        let plan = plans
            .iter()
            .find(|plan| texte(plan, "id") == id && a_creer(plan))
            .ok_or_else(|| Probleme::new(Code::PlanDejaFait))?;
        if self.se_cree(plan) {
            return Err(Probleme::new(Code::PlanSeCree));
        }
        if !secondes.is_finite() {
            return Err(Probleme::new(Code::ModificationsInvalides));
        }
        let modele = self.projet.modele_du_plan(plan);
        let verbe = modeles::verbe(plan);
        let possibles: Vec<f64> = modele
            .and_then(|modele| self.workflow(modele, verbe))
            .map(|workflow| self.catalogue.longueurs_en_images(workflow, verbe == "extend_video"))
            .unwrap_or_default()
            .into_iter()
            .map(|(_, secondes)| secondes)
            .collect();
        let longueur = modeles::longueur_possible(plan, modele, &possibles, secondes);
        plans::changer_la_longueur(self.bobine, id, longueur).ok_or_else(|| Probleme::new(Code::PlanDejaFait))
    }
}
