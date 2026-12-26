//! Les règles qu'une proposition et sa révision partagent.

use axolithe_agent::camera::{self, Camera};
use axolithe_core::{Code, Probleme};
use axolithe_models::workflows::Workflow;
use serde_json::{Map, Value, json};

use crate::createur::Createur;

/// Le workflow laisse-t-il ce réglage au modèle (`policy`) ?
pub(crate) fn libre_au_modele(workflow: &Workflow, cle: &str) -> bool {
    workflow
        .parametres()
        .get(cle)
        .and_then(|p| p.get("policy"))
        .and_then(Value::as_str)
        == Some("model")
}

/// Un prompt avec la phrase de sa caméra (ou de sa distribution) reste un prompt que le moteur lit (`cameraFits`).
pub(crate) fn tient_avec_la_camera(
    workflow: &axolithe_models::workflows::Workflow,
    familles: &axolithe_models::familles::Familles,
    prompt: &str,
    camera: Option<&Camera>,
) -> Result<(), Probleme> {
    let plus_long = workflow
        .parametres()
        .get("prompt")
        .and_then(|p| p.get("maxLength"))
        .and_then(Value::as_f64)
        .or_else(|| {
            familles
                .manifestes
                .get(workflow.pipeline())
                .and_then(|m| m.get("parameters"))
                .and_then(|p| p.get("prompt"))
                .and_then(|p| p.get("maxLength"))
                .and_then(Value::as_f64)
        })
        .unwrap_or(8000.0);
    let avec = match camera {
        Some(camera) => camera::avec_camera(prompt, camera),
        None => prompt.to_string(),
    };
    let depasse = axolithe_core::json::longueur(&avec) as f64 - plus_long;
    if depasse > 0.0 {
        let n = depasse as u64;
        let s = if n > 1 { "s" } else { "" };
        return Err(Probleme::new(if camera.is_some() {
            Code::PromptTropLongCamera
        } else {
            Code::PromptTropLongDistribution
        })
        .avec("n", n)
        .avec("s", s));
    }
    Ok(())
}

/// « 24 » ou « 23,98 » (`fpsText`).
fn cadence_dite(valeur: f64) -> String {
    axolithe_agent::json::nombre_js((valeur * 100.0).round() / 100.0).replacen('.', ",", 1)
}

/// La taille de la source telle que le travail la lit.
pub(crate) fn taille_du_travail(taille: Option<(f64, f64)>) -> Option<axolithe_core::formats::Taille> {
    taille.map(|(l, h)| axolithe_core::formats::Taille {
        largeur: l as i64,
        hauteur: h as i64,
    })
}

/// Une maquette part d'une image de début.
pub(crate) fn verifier_l_image_de_debut(entrees: &[Map<String, Value>]) -> Result<(), Probleme> {
    if entrees
        .iter()
        .any(|e| e.get("role").and_then(Value::as_str) == Some("start_image"))
    {
        Ok(())
    } else {
        Err(Probleme::new(Code::MaquetteImageDeDebut))
    }
}

/// La version finale d'un brouillon se fait avec les composants qui l'ont fait (`avant`).
pub(crate) fn verifier_les_composants(travail: &Value, avant: Option<&Value>) -> Result<(), Probleme> {
    let ecrits = |composants: Option<&Value>| axolithe_core::json::ecrire(composants.unwrap_or(&Value::Null));
    if ecrits(travail.get("components")) != ecrits(avant) {
        return Err(Probleme::new(Code::ComposantsDuBrouillonChanges));
    }
    Ok(())
}

/// Ce que la page lit d'un téléchargement à faire.
pub(crate) fn dire_le_telechargement(dans: &mut Map<String, Value>, offre: &Value) {
    for cle in ["files", "bytes", "left"] {
        dans.insert(cle.into(), offre.get(cle).cloned().unwrap_or(Value::Null));
    }
    dans.insert(
        "needsToken".into(),
        json!(offre.get("needsToken") == Some(&Value::Bool(true))),
    );
    dans.insert(
        "page".into(),
        json!(
            offre
                .get("page")
                .and_then(Value::as_str)
                .filter(|p| !p.is_empty())
                .unwrap_or("")
        ),
    );
}

impl Createur {
    /// Une suite prend la cadence de la vidéo qu'elle continue.
    pub(crate) async fn verifier_la_cadence(
        &self,
        source: &Map<String, Value>,
        conversation: &str,
        fps: Option<&Value>,
        nom: &str,
    ) -> Result<(), Probleme> {
        if let Some((_, _, Some(cadence))) = self.format_video(source, conversation).await
            && let Some(fps) = axolithe_agent::valeur::fini(fps)
            && (cadence - fps).abs() > 0.01
        {
            return Err(Probleme::new(Code::CadenceDeLaSuite)
                .avec("cadence", cadence_dite(cadence))
                .avec("nom", nom)
                .avec("fps", cadence_dite(fps)));
        }
        Ok(())
    }
}
