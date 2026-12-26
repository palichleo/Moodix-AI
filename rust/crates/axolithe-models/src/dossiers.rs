//! Où chaque sorte de fichier d'une famille est rangée (lib/generation-service.mjs : `modelsDir`, `foldersOf`,
//! `folderOf`, `searchFolders`). Le dossier des modèles est celui des réglages de la génération (`modelsDir`), sinon
//! celui d'Axolithe ; une sorte de fichier peut avoir un dossier à part (`modelRoot`, `loraRoot`…).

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

/// Les dossiers des fichiers de génération : celui d'Axolithe (`propre`) et les choix de l'utilisateur.
#[derive(Debug, Clone, PartialEq)]
pub struct DossiersModeles {
    /// Le dossier des modèles d'Axolithe (`models/` des données, ou celui de l'installeur).
    pub propre: PathBuf,
    /// Ce dossier-là est attendu comme un choix : l'installeur l'a mis sur un autre disque que les données.
    pub propre_choisi: bool,
    pub racines: Racines,
}

impl DossiersModeles {
    /// `modelsDir` : le dossier choisi, sinon celui d'Axolithe.
    pub fn dossier_des_modeles(&self) -> PathBuf {
        if self.racines.models_dir.is_empty() {
            self.propre.clone()
        } else {
            PathBuf::from(&self.racines.models_dir)
        }
    }

    /// Le dossier des modèles s'il manque alors qu'il devrait être là : choisi (les réglages, `propre_choisi`), ou son
    /// disque absent. Celui d'une installation neuve, pas encore fait, ne manque pas. Lit le disque : un partage réseau
    /// coupé peut retenir longtemps.
    pub fn introuvable(&self) -> Option<PathBuf> {
        let dossier = self.dossier_des_modeles();
        if dossier.is_dir() {
            return None;
        }
        let choisi = !self.racines.models_dir.is_empty() || self.propre_choisi;
        let disque_absent = dossier
            .ancestors()
            .last()
            .is_some_and(|racine| !racine.as_os_str().is_empty() && !racine.is_dir());
        (choisi || disque_absent).then_some(dossier)
    }

    /// Le dossier choisi qui manque et où `cible` serait écrite (celui des modèles, ou un dossier à part) : rien ne s'y
    /// télécharge. Le recréer enverrait les fichiers ailleurs, sur une autre clé à la même lettre.
    pub fn absent_pour(&self, cible: &Path) -> Option<PathBuf> {
        let r = &self.racines;
        let a_part = [
            &r.model_root,
            &r.vae_root,
            &r.lora_root,
            &r.text_encoder_root,
            &r.tokenizer_root,
            &r.upscale_root,
            &r.latent_upscale_root,
        ];
        self.introuvable()
            .filter(|dossier| cible.starts_with(dossier))
            .or_else(|| {
                a_part
                    .into_iter()
                    .filter(|chemin| !chemin.is_empty())
                    .map(PathBuf::from)
                    .find(|dossier| cible.starts_with(dossier) && !dossier.is_dir())
            })
    }

    /// Chaque dossier qui peut tenir les fichiers rangés sous `nom`, le premier étant celui où on les attend : le
    /// dossier à part, ou celui de ce nom dans le dossier des modèles ; puis les autres noms de ComfyUI et l'ancien
    /// nom d'Axolithe ; les mêmes dans le dossier d'Axolithe quand un autre est choisi. Chacun une fois.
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

    /// Les dossiers des fichiers rangés sous `nom` (`foldersNamed`) : le modèle de profondeur de la maquette (« 3d »).
    pub fn dossiers_sous(&self, nom: &str) -> Vec<PathBuf> {
        self.dossiers_nommes(nom, self.racines.a_part(nom))
    }

    /// Le dossier où les fichiers d'un composant sont attendus (`folderOf`) ; rien pour un rôle que la famille n'a pas.
    pub fn dossier_de(&self, familles: &Familles, famille: &str, role: &str) -> Option<PathBuf> {
        self.dossiers_de(familles, famille, role).into_iter().next()
    }
}

impl DossiersModeles {
    /// Chaque dossier où un fichier de génération peut être (`searchFolders`) : ceux des LoRA, puis ceux de chaque
    /// composant de chaque famille, chacun une fois.
    pub fn dossiers_de_recherche(&self, familles: &Familles) -> Vec<PathBuf> {
        let mut dossiers = self.dossiers_de(familles, "", "lora");
        for (famille, manifeste) in &familles.familles {
            for role in manifeste.components.keys() {
                for dossier in self.dossiers_de(familles, famille, role) {
                    if !dossiers.contains(&dossier) {
                        dossiers.push(dossier);
                    }
                }
            }
        }
        dossiers
    }

    /// Le dossier de chaque sorte de fichier, comme les réglages le montrent (`folders`) : le dossier des modèles, les
    /// dossiers à part ou ceux du dossier des modèles, puis le premier dossier de chaque rôle des familles.
    pub fn dossiers_montres(&self, familles: &Familles) -> serde_json::Map<String, Value> {
        let modeles = self.dossier_des_modeles();
        let r = &self.racines;
        let ou = |a_part: &str, nom: &str| {
            if a_part.is_empty() {
                modeles.join(nom)
            } else {
                PathBuf::from(a_part)
            }
        };
        let tokenizer = if r.tokenizer_root.is_empty() {
            &r.text_encoder_root
        } else {
            &r.tokenizer_root
        };
        let mut dossiers = serde_json::Map::new();
        for (cle, chemin) in [
            ("models", modeles.clone()),
            ("model", ou(&r.model_root, "diffusion_models")),
            ("lora", ou(&r.lora_root, "loras")),
            ("textEncoder", ou(&r.text_encoder_root, "text_encoders")),
            ("tokenizer", ou(tokenizer, "text_encoders")),
            ("upscaler", ou(&r.upscale_root, "upscale_models")),
            ("latentUpscaler", ou(&r.latent_upscale_root, "latent_upscale_models")),
        ] {
            dossiers.insert(cle.into(), Value::String(chemin.to_string_lossy().into_owned()));
        }
        for (famille, manifeste) in &familles.familles {
            for role in manifeste.components.keys() {
                if !dossiers.contains_key(role) {
                    let dossier = self.dossier_de(familles, famille, role);
                    dossiers.insert(
                        role.clone(),
                        dossier.map_or(Value::Null, |d| Value::String(d.to_string_lossy().into_owned())),
                    );
                }
            }
        }
        dossiers
    }

    /// Le dossier de chaque sorte quand l'utilisateur n'en met aucun à part (`defaultFolders`) : chacun comme si son
    /// seul réglage était vide.
    pub fn dossiers_par_defaut(&self, familles: &Familles) -> serde_json::Map<String, Value> {
        let mut par_defaut = serde_json::Map::new();
        type Vider = fn(&mut Racines);
        let vider: [(&str, Vider); 7] = [
            ("model", |r| r.model_root.clear()),
            ("vae", |r| r.vae_root.clear()),
            ("lora", |r| r.lora_root.clear()),
            ("textEncoder", |r| r.text_encoder_root.clear()),
            ("tokenizer", |r| r.tokenizer_root.clear()),
            ("upscaler", |r| r.upscale_root.clear()),
            ("latentUpscaler", |r| r.latent_upscale_root.clear()),
        ];
        for (role, vide) in vider {
            let mut seul = self.clone();
            vide(&mut seul.racines);
            let montres = seul.dossiers_montres(familles);
            par_defaut.insert(role.into(), montres.get(role).cloned().unwrap_or(Value::Null));
        }
        par_defaut
    }

    /// Où chercher le fichier d'un workflow partagé par son nom (`roots` du registre) : les dossiers de recherche, le
    /// dossier des modèles, celui d'Axolithe, et ce qui est à côté d'un dossier mis à part.
    pub fn racines_de_recherche(&self, familles: &Familles) -> Vec<PathBuf> {
        let mut racines = self.dossiers_de_recherche(familles);
        racines.push(self.dossier_des_modeles());
        racines.push(self.propre.clone());
        let r = &self.racines;
        for a_part in [
            &r.model_root,
            &r.vae_root,
            &r.lora_root,
            &r.text_encoder_root,
            &r.tokenizer_root,
            &r.upscale_root,
            &r.latent_upscale_root,
        ] {
            if let Some(parent) = Some(a_part)
                .filter(|c| !c.is_empty())
                .and_then(|c| Path::new(c).parent())
            {
                racines.push(parent.to_path_buf());
            }
        }
        racines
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
        let propre = PathBuf::from("/axolithe/models");
        let dossiers = DossiersModeles {
            propre: propre.clone(),
            propre_choisi: false,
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
            propre_choisi: false,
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

    #[test]
    fn un_dossier_manque_s_il_a_ete_choisi_pas_celui_d_une_installation_neuve() {
        let racine = tempfile::tempdir().unwrap();
        let propre = racine.path().join("donnees").join("models");
        let mut dossiers = DossiersModeles {
            propre: propre.clone(),
            propre_choisi: false,
            racines: Racines::default(),
        };
        // Par défaut et pas encore fait : rien à dire, rien à refuser.
        assert_eq!(dossiers.introuvable(), None);
        assert_eq!(dossiers.absent_pour(&propre.join("vae")), None);
        // Le même, mis par l'installeur sur un autre disque.
        dossiers.propre_choisi = true;
        assert_eq!(dossiers.introuvable(), Some(propre.clone()));
        dossiers.propre_choisi = false;
        // Choisi dans les réglages : absent, puis présent.
        let choisi = racine.path().join("cle").join("Modeles");
        dossiers.racines.models_dir = choisi.to_string_lossy().into_owned();
        assert_eq!(dossiers.introuvable(), Some(choisi.clone()));
        assert_eq!(dossiers.absent_pour(&choisi.join("vae")), Some(choisi.clone()));
        // Ce qui n'irait pas dans le dossier absent n'est pas retenu.
        assert_eq!(dossiers.absent_pour(&propre.join("vae")), None);
        std::fs::create_dir_all(&choisi).unwrap();
        assert_eq!(dossiers.introuvable(), None);
        assert_eq!(dossiers.absent_pour(&choisi.join("vae")), None);
        // Un dossier à part absent : le dossier des modèles est là, lui seul est refusé.
        let loras = racine.path().join("autre-cle").join("loras");
        dossiers.racines.lora_root = loras.to_string_lossy().into_owned();
        assert_eq!(dossiers.introuvable(), None);
        assert_eq!(dossiers.absent_pour(&loras), Some(loras.clone()));
        assert_eq!(dossiers.absent_pour(&choisi.join("vae")), None);
    }

    /// Une lettre de lecteur libre : le disque débranché d'une installation qui n'a rien choisi.
    #[cfg(windows)]
    #[test]
    fn un_disque_absent_se_dit_meme_sans_choix() {
        let Some(lettre) = ('D'..='Z').rev().find(|l| !Path::new(&format!("{l}:\\")).is_dir()) else {
            return;
        };
        let propre = PathBuf::from(format!("{lettre}:\\Modeles"));
        let dossiers = DossiersModeles {
            propre: propre.clone(),
            propre_choisi: false,
            racines: Racines::default(),
        };
        assert_eq!(dossiers.introuvable(), Some(propre));
    }
}
