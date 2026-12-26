//! Les formats et les tailles qu'un modèle sait faire autour de la taille d'une création, et la version (brouillon ou
//! finale) qui va avec chacune.

use axolithe_core::formats::{FORMATS, Taille, format_de, format_le_plus_proche, taille_la_plus_proche, tailles_pour};
use serde_json::Value;

/// Au-delà de cette part de points de plus que son brouillon, une vidéo se fait en version finale (la règle du Studio).
const PART_DE_FINALE: f64 = 1.5;

/// Une taille telle que l'interface l'écrit (« 1344 × 768 »).
pub fn mot(taille: Taille) -> String {
    format!("{} × {}", taille.largeur, taille.hauteur)
}

fn points(taille: Taille) -> f64 {
    (taille.largeur * taille.hauteur) as f64
}

/// Ce qu'un modèle laisse régler d'une taille : ses bornes, et sa famille quand elle a ses listes à elle.
#[derive(Debug, Clone, Copy)]
pub struct Bornes<'a> {
    pub largeur: Option<&'a Value>,
    pub hauteur: Option<&'a Value>,
    pub famille: &'a str,
}

/// Chaque format que le modèle prend, à la surface la plus proche de `actuelle`.
pub fn formats(actuelle: Taille, bornes: Bornes<'_>) -> Vec<(&'static str, Taille)> {
    FORMATS
        .iter()
        .filter_map(|format| {
            let tailles = tailles_pour(format, bornes.largeur, bornes.hauteur, Some(bornes.famille));
            taille_la_plus_proche(&tailles, points(actuelle)).map(|taille| (format.id, taille))
        })
        .collect()
}

/// Le format d'une taille, quand elle en a un.
pub fn format(actuelle: Taille) -> Option<&'static str> {
    format_de(actuelle.largeur as f64, actuelle.hauteur as f64).map(|format| format.id)
}

/// Les tailles du même format, de la plus petite à la plus grande, `actuelle` comprise.
pub fn tailles(actuelle: Taille, bornes: Bornes<'_>) -> Vec<Taille> {
    let mut liste = du_format(actuelle, bornes);
    if !liste.contains(&actuelle) {
        liste.push(actuelle);
        liste.sort_by(|a, b| points(*a).total_cmp(&points(*b)));
    }
    liste
}

fn du_format(actuelle: Taille, bornes: Bornes<'_>) -> Vec<Taille> {
    format_le_plus_proche(actuelle.largeur as f64, actuelle.hauteur as f64)
        .map(|format| tailles_pour(format, bornes.largeur, bornes.hauteur, Some(bornes.famille)))
        .unwrap_or_default()
}

/// Une taille plus petite du même format, que le modèle fait bien : celle d'où il part (`depart`, en points) quand
/// elle est plus petite, sinon celle juste en dessous ; rien quand il n'y en a pas.
pub fn plus_petite(actuelle: Taille, depart: Option<f64>, bornes: Bornes<'_>) -> Option<Taille> {
    en_dessous(&du_format(actuelle, bornes), actuelle, depart)
}

/// `plus_petite`, dans cette liste (de la plus petite à la plus grande).
pub fn en_dessous(liste: &[Taille], actuelle: Taille, depart: Option<f64>) -> Option<Taille> {
    let dessous: Vec<Taille> = liste
        .iter()
        .copied()
        .filter(|taille| points(*taille) < points(actuelle))
        .collect();
    depart
        .filter(|depart| *depart < points(actuelle))
        .and_then(|depart| taille_la_plus_proche(&dessous, depart))
        .or_else(|| dessous.last().copied())
}

/// Les points du brouillon d'un modèle, quand il en a un et que sa version se choisit.
pub fn brouillon(workflow: &Value) -> Option<f64> {
    let cote = |cle: &str| {
        workflow
            .pointer(&format!("/profiles/draft/parameters/{cle}"))
            .and_then(Value::as_f64)
    };
    let libre = workflow.pointer("/parameters/stage/policy").and_then(Value::as_str) == Some("model")
        && workflow.pointer("/profiles/final").is_some();
    libre.then_some(())?;
    Some(cote("width")? * cote("height")?)
}

/// Les points d'où part un modèle : son brouillon, ou sa taille ordinaire.
pub fn points_de_depart(workflow: &Value) -> Option<f64> {
    let cote = |cle: &str| {
        let politique = workflow.pointer(&format!("/parameters/{cle}"))?;
        politique
            .get("default")
            .or_else(|| politique.get("value"))
            .and_then(Value::as_f64)
    };
    brouillon(workflow).or_else(|| cote("width").zip(cote("height")).map(|(l, h)| l * h))
}

/// La version qu'une taille demande (`draft`, `final`), d'après la taille de brouillon du modèle.
pub fn version(taille: Taille, brouillon: Option<f64>) -> Option<&'static str> {
    brouillon.map(|brouillon| {
        if points(taille) > brouillon * PART_DE_FINALE {
            "final"
        } else {
            "draft"
        }
    })
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    const fn t(largeur: i64, hauteur: i64) -> Taille {
        Taille { largeur, hauteur }
    }

    #[test]
    fn un_format_garde_la_surface_et_une_taille_le_format() {
        let bornes = json!({"min": 256, "max": 2048, "multipleOf": 32});
        let bornes = Bornes {
            largeur: Some(&bornes),
            hauteur: Some(&bornes),
            famille: "un-modele-de-demain",
        };
        let formats = formats(t(1344, 768), bornes);
        assert_eq!(formats.len(), 8);
        assert!(formats.contains(&("9:16", t(768, 1344))));
        assert!(formats.contains(&("1:1", t(1024, 1024))));
        let tailles = tailles(t(1344, 768), bornes);
        assert!(tailles.iter().all(|taille| format(*taille) == Some("16:9")));
        assert_eq!(
            plus_petite(t(1344, 768), Some(768.0 * 448.0), bornes),
            Some(t(768, 448))
        );
        assert_eq!(plus_petite(t(1344, 768), None, bornes), Some(t(1024, 576)));
        assert_eq!(plus_petite(t(512, 288), None, bornes), None);
        assert_eq!(version(t(1344, 768), Some(768.0 * 448.0)), Some("final"));
        assert_eq!(version(t(1344, 768), None), None);
    }
}
