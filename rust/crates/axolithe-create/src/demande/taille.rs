//! La taille qu'une proposition reçoit d'office, quand ce n'est pas son image d'entrée qui la donne.

use axolithe_models::workflows::travail::Aspect;
use serde_json::{Map, Value};

use super::Refaite;

/// Le format demandé, sinon la taille du brouillon, de la prise refaite ou de la suite que personne n'avait demandée ;
/// rien : l'image d'entrée la donne.
pub(super) fn taille_posee(
    nom: &str,
    format: &Option<String>,
    reprise: &Option<Map<String, Value>>,
    refaire: &Option<(Map<String, Value>, usize)>,
    refaite: &Option<Refaite>,
) -> Option<Aspect> {
    let taille_de = |fiche: &Map<String, Value>| {
        let p = fiche.get("parameters");
        match (
            axolithe_agent::valeur::entier(p.and_then(|p| p.get("width"))),
            axolithe_agent::valeur::entier(p.and_then(|p| p.get("height"))),
        ) {
            (Some(l), Some(h)) => Some(Aspect {
                format: None,
                largeur: Some(l as f64),
                hauteur: Some(h as f64),
            }),
            _ => None,
        }
    };
    let est_transformation = nom == "upscale" || nom == "interpolate";
    let posee: Option<Aspect> = if let Some(format) = &format {
        Some(Aspect {
            format: Some(format.clone()),
            largeur: None,
            hauteur: None,
        })
    } else if let Some(taille) = reprise.as_ref().and_then(taille_de) {
        Some(taille)
    } else if let Some(taille) = refaire
        .as_ref()
        .filter(|_| !est_transformation)
        .and_then(|(f, _)| taille_de(f))
    {
        Some(taille)
    } else {
        refaite.as_ref().and_then(|r| r.taille).map(|(l, h)| Aspect {
            format: None,
            largeur: Some(l),
            hauteur: Some(h),
        })
    };
    posee
}
