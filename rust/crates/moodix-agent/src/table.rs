//! Les usages de la table des modèles et les mots des rôles (les constantes de lib/model-table.mjs). Le reste de la
//! table (ses entrées, les choix, le garde-fou, le directeur) n'est pas encore porté : voir rust/PORTAGE.md.

/// Une chose que Moodix sait faire, avec le verbe qui la fait et l'entrée qu'il faut savoir prendre.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Usage {
    pub id: &'static str,
    pub verb: &'static str,
    pub role: Option<&'static str>,
    pub from_text: bool,
    pub label: &'static str,
}

const fn usage(
    id: &'static str,
    verb: &'static str,
    role: Option<&'static str>,
    from_text: bool,
    label: &'static str,
) -> Usage {
    Usage {
        id,
        verb,
        role,
        from_text,
        label,
    }
}

/// `USAGES`, dans leur ordre. `music` et `sound` se distinguent par ce que leur modèle dit faire (`kind`).
pub const USAGES: [Usage; 12] = [
    usage("image", "create_image", None, true, "Créer une image"),
    usage(
        "image_edit",
        "create_image",
        Some("source"),
        false,
        "Retoucher une image",
    ),
    usage("video", "create_video", None, true, "Créer une vidéo"),
    usage(
        "animate",
        "create_video",
        Some("start_image"),
        false,
        "Animer une image",
    ),
    usage("extend", "extend_video", None, false, "Prolonger une vidéo"),
    usage("replace", "replace_character", None, false, "Remplacer un personnage"),
    usage("camera", "refilm_video", None, false, "Changer d’angle"),
    usage("music", "create_audio", None, false, "Musique"),
    usage("sound", "create_audio", None, false, "Bruitages"),
    usage("object", "create_object", None, false, "Objet 3D"),
    usage("upscale", "upscale", None, false, "Agrandir"),
    usage("interpolate", "interpolate", None, false, "Interpoler"),
];

/// `usageOf`.
pub fn usage_de(id: &str) -> Option<&'static Usage> {
    USAGES.iter().find(|usage| usage.id == id)
}

/// Le nom en français d'un rôle, pour l'utilisateur (`ROLE_WORDS`).
pub const ROLE_WORDS: [(&str, &str); 5] = [
    ("source", "une image ou une vidéo à reprendre"),
    ("start_image", "une image de début"),
    ("end_image", "une image de fin"),
    ("reference", "des sujets"),
    ("guide", "une vidéo guide"),
];

/// Les mêmes, dits au modèle de chat (`ROLE_ENGLISH`).
pub const ROLE_ENGLISH: [(&str, &str); 5] = [
    ("source", "a source"),
    ("start_image", "a start image"),
    ("end_image", "an end image"),
    ("reference", "reference images"),
    ("guide", "a guide video"),
];

/// Le mot d'un rôle dans une des deux listes.
pub fn mot_du_role(liste: &[(&'static str, &'static str)], role: &str) -> Option<&'static str> {
    liste.iter().find(|(sien, _)| *sien == role).map(|(_, mot)| *mot)
}
