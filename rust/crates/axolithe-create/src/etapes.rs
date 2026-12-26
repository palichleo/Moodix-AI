//! Ce que le moteur fait, dans les mots de l'utilisateur (`STAGE_LABELS`, `progressLabel` de lib/tool-runtime.mjs) :
//! une longue étape n'est pas une barre figée.

use serde_json::Value;

use crate::Media;

const ETAPES: [(&str, &str); 40] = [
    ("loading video prompt encoder", "Chargement de l’encodeur de texte…"),
    ("encoding video prompt", "Lecture du prompt…"),
    ("video prompt encoded", "Chargement du modèle vidéo…"),
    ("encoding references", "Préparation des images…"),
    ("encoding source audio", "Préparation du son de la vidéo source…"),
    ("finding subjects", "Repérage des personnages dans la vidéo…"),
    ("subjects found", "Préparation des images…"),
    ("references encoded", "Chargement du modèle vidéo…"),
    (
        "retrying with a smaller share of the model",
        "Mémoire vidéo insuffisante : nouvel essai, plus lent…",
    ),
    (
        "decoding video again without the model",
        "Décodage de la vidéo, avec toute la carte…",
    ),
    ("loading video model", "Chargement du modèle vidéo…"),
    ("sampling video", "Chargement du modèle vidéo…"),
    ("upscaling video latents", "Agrandissement de la première passe…"),
    ("refining video", "Affinage en pleine taille…"),
    ("video sampled", "Décodage de la vidéo…"),
    ("decoding video", "Décodage de la vidéo…"),
    ("video decoded", "Décodage du son…"),
    ("decoding audio", "Décodage du son…"),
    ("audio decoded", "Enregistrement de la vidéo…"),
    ("saving video", "Enregistrement de la vidéo…"),
    ("loading text encoder", "Chargement de l’encodeur de texte…"),
    ("encoding prompt", "Lecture du prompt…"),
    ("preparing transformer", "Chargement du modèle…"),
    ("decoding image", "Décodage de l’image…"),
    ("decoded", "Enregistrement de l’image…"),
    ("loading upscaler", "Chargement du modèle d’agrandissement…"),
    ("loading interpolator", "Chargement du modèle d’interpolation…"),
    ("loading music model", "Chargement du modèle de musique…"),
    ("generating music", "Composition…"),
    ("loading sound model", "Chargement du modèle de bruitages…"),
    ("encoding sound prompt", "Lecture du prompt…"),
    ("generating sound", "Génération du son…"),
    ("decoding sound", "Décodage du son…"),
    ("saving audio", "Enregistrement du son…"),
    (
        "retrying without the video memory ceiling",
        "Mémoire vidéo insuffisante : nouvel essai, plus lent…",
    ),
    (
        "decoding video again without the video memory ceiling",
        "Décodage de la vidéo, avec toute la carte…",
    ),
    ("reading video to refilm", "Lecture de la vidéo à refilmer…"),
    ("estimating depth", "Profondeur de la vidéo…"),
    ("drawing new camera", "Dessin de la vidéo vue de la nouvelle caméra…"),
    ("encoding reference video", "Préparation de la vidéo à refilmer…"),
];

/// Les étapes qui disent combien d'images elles ont faites : « Profondeur de la vidéo · 30/121 ».
const COMPTEES: [&str; 2] = ["estimating depth", "drawing new camera"];

fn mots(etape: &str) -> Option<&'static str> {
    ETAPES.iter().find(|(nom, _)| *nom == etape).map(|(_, mots)| *mots)
}

/// Ce que la carte dit d'une avancée du moteur (`progressLabel`).
pub fn libelle(valeur: &Value, media: Media) -> String {
    if let Some(texte) = valeur.as_str() {
        return texte.to_string();
    }
    let pas = valeur.get("step");
    if pas.is_some_and(|p| axolithe_store::js::vrai(Some(p))) {
        return format!(
            "Génération · {}/{}",
            axolithe_agent::valeur::dit(pas),
            axolithe_agent::valeur::dit(valeur.get("total"))
        );
    }
    let etape = valeur.get("stage").and_then(Value::as_str).unwrap_or_default();
    let image = valeur.get("frame").and_then(Value::as_i64);
    let images = valeur.get("frames").and_then(Value::as_i64);
    if COMPTEES.contains(&etape)
        && let (Some(image), Some(images)) = (image, images)
        && image > 0
        && let Some(dits) = mots(etape)
    {
        return format!("{} · {image}/{images}", dits.trim_end_matches('…'));
    }
    if let Some(dits) = mots(etape) {
        return dits.to_string();
    }
    match media {
        Media::Video => "Génération de la vidéo…",
        Media::Audio => "Génération du son…",
        Media::Objet => "Génération de l’objet 3D…",
        Media::Image => "Génération de l’image…",
    }
    .to_string()
}

/// Où en est la création elle-même (`phase`) : la page dit « Chargement », puis montre le pourcentage.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Phase {
    /// Le moteur part, charge ses fichiers, lit le prompt et les images : rien n'est encore fait.
    #[default]
    Chargement,
    /// Sa première étape est commencée.
    Creation,
    /// Décodage, enregistrement.
    Fin,
}

impl Phase {
    pub fn nom(self) -> &'static str {
        match self {
            Phase::Chargement => "chargement",
            Phase::Creation => "creation",
            Phase::Fin => "fin",
        }
    }

    /// La phase après cette avancée du moteur, quelle que soit sa famille : une étape comptée crée ; un nouvel essai
    /// repart de rien ; ce qui décode ou enregistre finit. Le reste ne la change pas.
    pub fn apres(self, valeur: &Value) -> Phase {
        let etape = valeur
            .as_str()
            .or_else(|| valeur.get("stage").and_then(Value::as_str))
            .unwrap_or_default();
        if etape.starts_with("retrying") {
            Phase::Chargement
        } else if valeur.get("step").is_some_and(Value::is_number) || etape == "denoising ready" {
            Phase::Creation
        } else if ["decoding", "saving"].iter().any(|debut| etape.starts_with(debut))
            || etape.ends_with("decoded")
            || etape == "video sampled"
        {
            Phase::Fin
        } else {
            self
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn la_phase_suit_le_moteur_quelle_que_soit_la_famille() {
        let mut phase = Phase::default();
        for (avancee, voulue) in [
            (json!("loading text encoder"), "chargement"),
            (
                json!({ "stage": "estimating depth", "frame": 3, "frames": 9 }),
                "chargement",
            ),
            (json!({ "stage": "sampling video" }), "chargement"),
            (
                json!({ "stage": "generating video", "step": 1, "total": 8 }),
                "creation",
            ),
            (json!({ "stage": "upscaling video latents" }), "creation"),
            (
                json!({ "stage": "retrying with a smaller share of the model" }),
                "chargement",
            ),
            (
                json!({ "stage": "generating music", "step": 0, "total": 8 }),
                "creation",
            ),
            (json!({ "stage": "video sampled" }), "fin"),
            (json!({ "stage": "decoding audio" }), "fin"),
            (json!("denoising ready"), "creation"),
            (json!("decoded"), "fin"),
        ] {
            phase = phase.apres(&avancee);
            assert_eq!(phase.nom(), voulue, "{avancee}");
        }
    }

    #[test]
    fn une_etape_se_dit_en_mots() {
        assert_eq!(
            libelle(&json!({ "step": 3, "total": 8 }), Media::Image),
            "Génération · 3/8"
        );
        assert_eq!(
            libelle(&json!({ "stage": "decoding video" }), Media::Video),
            "Décodage de la vidéo…"
        );
        assert_eq!(
            libelle(
                &json!({ "stage": "estimating depth", "frame": 30, "frames": 121 }),
                Media::Video
            ),
            "Profondeur de la vidéo · 30/121"
        );
        assert_eq!(
            libelle(&json!({ "stage": "?" }), Media::Objet),
            "Génération de l’objet 3D…"
        );
        assert_eq!(
            libelle(&json!({ "stage": "?" }), Media::Image),
            "Génération de l’image…"
        );
        assert_eq!(libelle(&json!("Tel quel"), Media::Image), "Tel quel");
    }
}
