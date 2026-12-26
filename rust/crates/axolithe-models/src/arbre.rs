//! Les dossiers d'un dossier de modèles (lib/model-tree.mjs). Axolithe range ses fichiers de génération comme ComfyUI,
//! sous les mêmes noms : un seul dossier sert aux deux, et les réglages n'ont qu'un chemin à donner. Les modèles de
//! chat gardent leurs dossiers à eux à côté (`LLMs`, `vision`), que ComfyUI n'a pas.

/// Les dossiers qu'un dossier de modèles tient, un par sorte de fichier lue. Aucun n'est fait d'avance : un
/// téléchargement fait celui qu'il remplit.
pub const ARBRE: &[&str] = &[
    "diffusion_models",
    "text_encoders",
    "vae",
    "loras",
    "upscale_models",
    "latent_upscale_models",
    "frame_interpolation",
    // Le modèle de profondeur de « Changer la caméra » (MoGe-2, famille ltx25_refilm).
    "geometry_estimation",
    "diffusers",
    "checkpoints",
    "clip_vision",
];

/// Les autres dossiers où ComfyUI lit la même sorte de fichier.
pub fn alias(nom: &str) -> &'static [&'static str] {
    match nom {
        "diffusion_models" => &["unet", "checkpoints"],
        "text_encoders" => &["clip"],
        _ => &[],
    }
}

/// Le nom qu'Axolithe donnait à ces dossiers avant de prendre ceux de ComfyUI : les fichiers laissés là sont trouvés.
pub fn ancien(nom: &str) -> Option<&'static str> {
    match nom {
        "diffusion_models" => Some("checkpoints"),
        "text_encoders" => Some("LLMs"),
        "vae" => Some("VAE"),
        "loras" => Some("LoRa"),
        "diffusers" => Some("audio"),
        "latent_upscale_models" => Some("upscale_models"),
        _ => None,
    }
}

/// Tous les noms qui ont un alias ou un ancien nom (`ALIASES`, `FORMER`).
const AVEC_AUTRES_NOMS: &[&str] = &[
    "diffusion_models",
    "text_encoders",
    "vae",
    "loras",
    "diffusers",
    "latent_upscale_models",
];

/// Chaque nom sous lequel une sorte de fichier peut être rangée, celui attendu d'abord (`namesFor`).
pub fn noms_pour(nom: &str) -> Vec<String> {
    let mut noms: Vec<String> = vec![nom.to_string()];
    for autre in alias(nom).iter().copied().chain(ancien(nom)) {
        if !noms.iter().any(|deja| deja == autre) {
            noms.push(autre.to_string());
        }
    }
    noms
}

/// Tous les noms de l'arbre, de ses alias et de ses anciens noms (ce que la recherche des LLM saute).
pub fn tous_les_noms() -> Vec<&'static str> {
    let mut noms: Vec<&'static str> = ARBRE.to_vec();
    for nom in AVEC_AUTRES_NOMS {
        noms.extend(alias(nom));
        noms.extend(ancien(nom));
    }
    noms
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_noms_d_une_sorte_viennent_dans_l_ordre_de_l_ancien_code() {
        assert_eq!(
            noms_pour("diffusion_models"),
            ["diffusion_models", "unet", "checkpoints"]
        );
        assert_eq!(noms_pour("text_encoders"), ["text_encoders", "clip", "LLMs"]);
        assert_eq!(
            noms_pour("latent_upscale_models"),
            ["latent_upscale_models", "upscale_models"]
        );
        assert_eq!(noms_pour("frame_interpolation"), ["frame_interpolation"]);
    }

    #[test]
    fn tous_les_noms_comptent_les_alias_et_les_anciens() {
        let noms = tous_les_noms();
        for attendu in ["unet", "clip", "VAE", "LoRa", "audio", "LLMs", "clip_vision"] {
            assert!(noms.contains(&attendu), "{attendu}");
        }
    }
}
