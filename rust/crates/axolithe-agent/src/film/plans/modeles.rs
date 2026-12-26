//! Ce qu'un modèle vidéo fait d'un plan à créer : pourquoi il ne le ferait pas, et les longueurs qu'il lui donne.

use axolithe_core::textes::texte as phrase;
use axolithe_core::{Code, Probleme};
use axolithe_store::js;
use serde_json::{Value, json};

use super::{COURTE, LONGUE, Projet, au_plus, dixieme, longueur, nombre, texte};

/// Le plan continue la vidéo d'avant (« suite »), qu'elle soit déjà faite ou non.
fn suite(plan: &Value) -> bool {
    js::vrai(plan.pointer("/todo/suite")) && !js::vrai(plan.pointer("/photos/start"))
}

/// Ce qu'un plan demande à son modèle : un clip neuf, ou une suite.
pub fn verbe(plan: &Value) -> &'static str {
    if suite(plan) { "extend_video" } else { "create_video" }
}

/// Pourquoi ce modèle ne fait pas ce plan, tel que `demande` le refuse ; rien quand il le fait.
pub(super) fn refus(plan: &Value, modele: &Value, suite: bool) -> Option<Probleme> {
    let nom = texte(modele, "name");
    let Some(sien) = modele
        .get(if suite { "extend_video" } else { "create_video" })
        .filter(|v| v.is_object())
    else {
        return Some(Probleme::new(Code::PlanModeleNeProlongePas).avec("nom", nom));
    };
    if let Some(raison) = sien.get("unavailable").and_then(Value::as_str) {
        return Some(
            Probleme::new(Code::PlanModeleIndisponible)
                .avec("nom", nom)
                .avec("raison", raison),
        );
    }
    // Un modèle qui prolonge fait un long plan en plusieurs prises.
    if !suite
        && au_plus(Some(modele), "extend_video").is_none()
        && let Some(longue) = au_plus(Some(modele), "create_video")
        && longueur(plan) > longue + 1e-9
    {
        return Some(
            Probleme::new(Code::PlanTropLong)
                .avec("nom", nom)
                .avec("max", js::nombre_dit(dixieme(longue))),
        );
    }
    if !js::vrai(plan.pointer("/photos/start")) && js::vrai(sien.pointer("/roles/start_image/required")) {
        return Some(Probleme::new(Code::PlanSansImageDeDebut).avec("nom", nom));
    }
    None
}

/// Pourquoi ce plan ne peut pas passer à ce modèle, dit à l'utilisateur qui le choisit : ce que `demande` refuserait, un
/// modèle absent, et les images du plan qu'il laisserait de côté.
pub fn refus_en_mots(plan: &Value, modele: &Value) -> Option<String> {
    let suite = suite(plan);
    if let Some(probleme) = refus(plan, modele, suite) {
        return Some(probleme.texte());
    }
    let nom = || [("nom", texte(modele, "name").to_string())];
    let sien = modele.get(verbe(plan))?;
    if js::vrai(sien.get("missing")) {
        return Some(phrase(Code::ModeleAbsentIci, &nom()));
    }
    let places = |role: &str| {
        sien.pointer(&format!("/roles/{role}"))
            .filter(|r| r.get("lora") != Some(&json!(false)))
            .map_or(0.0, |r| nombre(r, "count"))
    };
    let a = |cote: &str| js::vrai(plan.pointer(&format!("/photos/{cote}")));
    let sujets = plan
        .pointer("/todo/subjects")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let laisse = (!suite && a("start") && places("start_image") < 1.0)
        || (a("end") && places("end_image") < 1.0)
        || sujets as f64 > places("reference");
    laisse.then(|| phrase(Code::ModeleSansCesEntrees, &nom()))
}

impl<'a> Projet<'a> {
    /// Le modèle avec lequel ce plan à créer se fera.
    pub fn modele_du_plan(&self, plan: &Value) -> Option<&'a Value> {
        self.modele(plan, verbe(plan))
    }
}

/// Les longueurs qu'un plan peut avoir avec ce modèle, en secondes : au-delà d'une prise, il le fait en plusieurs s'il
/// prolonge une vidéo.
pub fn durees(modele: Option<&Value>) -> (f64, f64) {
    let courte = modele
        .and_then(|m| m.get("create_video"))
        .map_or(COURTE, |v| nombre(v, "shortest").max(COURTE));
    let longue = if au_plus(modele, "extend_video").is_some() {
        LONGUE
    } else {
        au_plus(modele, "create_video").unwrap_or(LONGUE).min(LONGUE)
    };
    (courte.min(longue), longue)
}

/// La longueur que ce plan peut prendre, au plus près de `voulue` : une de celles du modèle (`possibles`, en secondes)
/// tant qu'il se fait en une prise, au dixième au-delà.
pub fn longueur_possible(plan: &Value, modele: Option<&Value>, possibles: &[f64], voulue: f64) -> f64 {
    let (_, longue) = durees(modele);
    let seule = au_plus(modele, verbe(plan)).unwrap_or(longue);
    let voulue = voulue.clamp(COURTE, longue);
    if voulue > seule + 1e-9 && au_plus(modele, "extend_video").is_some() {
        return dixieme(voulue);
    }
    possibles
        .iter()
        .copied()
        .filter(|s| (COURTE..=longue + 1e-9).contains(s))
        .reduce(|mieux, autre| {
            if (autre - voulue).abs() < (mieux - voulue).abs() {
                autre
            } else {
                mieux
            }
        })
        .map_or_else(|| dixieme(voulue), js::au_millieme)
}
