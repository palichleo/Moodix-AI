//! Où chaque sorte de fichier d'une famille est rangée (lib/generation-service.mjs : `modelsDir`, `foldersOf`,
//! `folderOf`, `searchFolders`). Le dossier des modèles est celui des réglages de la génération (`modelsDir`), sinon
//! celui de Moodix ; une sorte de fichier peut avoir un dossier à part (`modelRoot`, `loraRoot`…).

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::arbre::noms_pour;
use crate::familles::Familles;

/// Les dossiers des réglages de la génération (`generation.json`), tels qu'ils sont écrits (vides : pas choisis).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Racines {
    pub models_dir: String,
    pub model_root: String,
    pub vae_root: String,
    pub lora_root: String,
    pub text_encoder_root: String,
    pub tokenizer_root: String,
    pub upscale_root: String,
    pub latent_upscale_root: String,
}

impl Racines {
    /// Lus dans les réglages de la génération (`config` de `/api/generation`) ; un champ absent est vide.
    pub fn depuis_reglages(reglages: Option<&Value>) -> Self {
        let lire = |cle: &str| {
            reglages
                .and_then(|reglages| reglages.get(cle))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string()
        };
        Racines {
            models_dir: lire("modelsDir"),
            model_root: lire("modelRoot"),
            vae_root: lire("vaeRoot"),
            lora_root: lire("loraRoot"),
            text_encoder_root: lire("textEncoderRoot"),
            tokenizer_root: lire("tokenizerRoot"),
            upscale_root: lire("upscaleRoot"),
            latent_upscale_root: lire("latentUpscaleRoot"),
        }
    }

    /// Le dossier à part d'une sorte de fichier (`ROOT_OF`), vide sans choix.
    fn a_part(&self, dossier: &str) -> &str {
        match dossier {
            "diffusion_models" => &self.model_root,
            "vae" => &self.vae_root,
            "text_encoders" => &self.text_encoder_root,
            "loras" => &self.lora_root,
            "upscale_models" => &self.upscale_root,
            "latent_upscale_models" => &self.latent_upscale_root,
            _ => "",
        }
    }
}

/// Les dossiers des fichiers de génération : celui de Moodix (`propre`) et les choix de l'utilisateur.
#[derive(Debug, Clone)]
pub struct DossiersModeles {
    /// Le dossier des modèles de Moodix (`models/` des données, ou celui de l'installeur).
    pub propre: PathBuf,
    pub racines: Racines,
}

impl DossiersModeles {
    /// `modelsDir` : le dossier choisi, sinon celui de Moodix.
    pub fn dossier_des_modeles(&self) -> PathBuf {
        if self.racines.models_dir.is_empty() {
            self.propre.clone()
        } else {
            PathBuf::from(&self.racines.models_dir)
        }
    }

    /// Chaque dossier qui peut tenir les fichiers rangés sous `nom`, le premier étant celui où on les attend : le
    /// dossier à part, ou celui de ce nom dans le dossier des modèles ; puis les autres noms de ComfyUI et l'ancien
    /// nom de Moodix ; les mêmes dans le dossier de Moodix quand un autre est choisi. Chacun une fois.
    fn dossiers_nommes(&self, nom: &str, a_part: &str) -> Vec<PathBuf> {
        let mut dossiers: Vec<PathBuf> = Vec::new();
        if !a_part.is_empty() {
            dossiers.push(PathBuf::from(a_part));
        }
        for racine in [self.dossier_des_modeles(), self.propre.clone()] {
            for autre in noms_pour(nom) {
                dossiers.push(racine.join(autre));
            }
        }
        let mut uniques: Vec<PathBuf> = Vec::new();
        for dossier in dossiers {
            if !uniques.contains(&dossier) {
                uniques.push(dossier);
            }
        }
        uniques
    }

    /// Les dossiers d'un composant d'une famille (`foldersOf`) ; un tokenizer vit avec les encodeurs de texte sauf
    /// s'il a un dossier à part ; `lora` : les LoRA.
    pub fn dossiers_de(&self, familles: &Familles, famille: &str, role: &str) -> Vec<PathBuf> {
        if role == "lora" {
            return self.dossiers_nommes("loras", &self.racines.lora_root);
        }
        let Some(spec) = familles.get(famille).and_then(|famille| famille.components.get(role)) else {
            return Vec::new();
        };
        let tokenizer = spec.format.as_deref() == Some("tokenizer") && !self.racines.tokenizer_root.is_empty();
        let a_part = if tokenizer {
            self.racines.tokenizer_root.as_str()
        } else {
            self.racines.a_part(&spec.folder)
        };
        self.dossiers_nommes(&spec.folder, a_part)
    }

    /// Le dossier où les fichiers d'un composant sont attendus (`folderOf`) ; rien pour un rôle que la famille n'a pas.
    pub fn dossier_de(&self, familles: &Familles, famille: &str, role: &str) -> Option<PathBuf> {
        self.dossiers_de(familles, famille, role).into_iter().next()
    }
}

/// Deux chemins du même fichier : sous Windows, sans tenir compte de la casse.
pub fn meme_chemin(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    } else {
        a == b
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::familles;

    fn les_familles() -> Familles {
        familles::lire(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../runner/families")).unwrap()
    }

    #[test]
    fn un_composant_est_attendu_dans_le_dossier_de_sa_sorte_puis_ses_autres_noms() {
        let familles = les_familles();
        let propre = PathBuf::from("/moodix/models");
        let dossiers = DossiersModeles {
            propre: propre.clone(),
            racines: Racines::default(),
        };
        let (famille, role) = familles
            .familles
            .iter()
            .find_map(|(nom, famille)| {
                famille
                    .components
                    .iter()
                    .find(|(_, spec)| spec.folder == "diffusion_models")
                    .map(|(role, _)| (nom.clone(), role.clone()))
            })
            .unwrap();
        assert_eq!(
            dossiers.dossiers_de(&familles, &famille, &role),
            ["diffusion_models", "unet", "checkpoints"].map(|nom| propre.join(nom))
        );
        let choisis = DossiersModeles {
            propre: propre.clone(),
            racines: Racines {
                models_dir: "/comfy/models".into(),
                model_root: "/a/part".into(),
                ..Racines::default()
            },
        };
        let trouves = choisis.dossiers_de(&familles, &famille, &role);
        assert_eq!(trouves[0], PathBuf::from("/a/part"));
        assert_eq!(trouves[1], PathBuf::from("/comfy/models/diffusion_models"));
        assert_eq!(trouves.last(), Some(&propre.join("checkpoints")));
        assert_eq!(
            choisis.dossier_de(&familles, "", "lora"),
            Some(PathBuf::from("/comfy/models/loras"))
        );
        assert_eq!(choisis.dossier_de(&familles, &famille, "inconnu"), None);
    }
}
