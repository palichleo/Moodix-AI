//! La maquette grise d'une vidéo de LTX 2.5 (lib/maquette.mjs) : le Studio filme la scène de son image de début le
//! long de la caméra de la boule, la montre en gris, et la prise est guidée par elle avec l'IC-LoRA « Layout to
//! Render ».
//!
//! - La scène d'une image : faite par le moteur (runner/scene.py, `make_scene`) d'une copie de son fichier
//!   d'origine, avec le modèle de profondeur Depth Anything V2 Small, sur le processeur. La page lit ses profondeurs.
//! - Le guide : les images que la page a dessinées, envoyées telles quelles (PNG), vérifiées ici (nombre, taille),
//!   écrites en vidéo par le moteur (runner/video/guide.py), puis données à la proposition pour laquelle il a été
//!   dessiné.
//! - Le LoRA : trouvé par sa taille exacte (sa fiche, runner/families/ltx25.json) dans les dossiers des LoRA, sous
//!   n'importe quel nom ; absent, le cube est grisé et sa bulle dit où le poser.
//!
//! Ce n'est pas un passage du modèle de chat, mais une pièce du Studio : le moteur et les fichiers d'origine lui
//! sont donnés par `Moteur`, que la création implémente.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use axolithe_core::{Annulation, Code, Probleme};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

/// Le dossier du modèle de profondeur parmi ceux des fichiers « 3d », et les trois fichiers qu'il tient.
pub const DOSSIER_PROFONDEUR: &str = "depth-anything-v2-small";
const FICHIERS_PROFONDEUR: [&str; 3] = ["config.json", "preprocessor_config.json", "model.safetensors"];
/// Les images d'un guide : 24 par seconde, comme le travail ; au plus 20 s de PNG de 4096 × 4096.
pub const GUIDE_IMAGES_MAX: usize = 481;
pub const GUIDE_OCTETS_MAX: u64 = 1536 * 1024 * 1024;
/// Les copies d'images de début gardées pour le moteur : les plus récentes.
const IMAGES_GARDEES: usize = 16;
/// Un guide attend avec sa vidéo, une nuit de file ou plus : gardé une semaine.
const GUIDE_GARDE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const PNG: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

fn extension(mime: &str) -> Option<&'static str> {
    match mime {
        "image/png" => Some("png"),
        "image/jpeg" => Some("jpg"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

fn cle_de_scene(cle: &str) -> bool {
    cle.len() == 64 && cle.bytes().all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o))
}

/// La fiche de « Layout to Render » (`icLoras` de ltx25), ou rien ; refusée comme l'ancien serveur sans la
/// famille ltx25.
pub fn fiche_layout(manifestes: &Map<String, Value>) -> Result<Option<Value>, Probleme> {
    let ltx = manifestes
        .get("ltx25")
        .ok_or_else(|| Probleme::new(Code::PipelineNonPrisEnCharge))?;
    Ok(ltx
        .get("icLoras")
        .and_then(Value::as_array)
        .and_then(|fiches| {
            fiches
                .iter()
                .find(|fiche| fiche.get("name").and_then(Value::as_str) == Some("Layout to Render"))
        })
        .cloned())
}

/// Un IC-LoRA que LTX 2.5 connaît par sa fiche, trouvé par sa taille parmi les fichiers des dossiers des LoRA : pas
/// un style. Grisé dans la liste du Studio, refusé s'il vient quand même (`IcloraRetenu`, `IcLoraPasUnStyle`).
pub fn fiche_ic_de_taille(taille: u64, fiches: &[Value]) -> Option<&Value> {
    fiches
        .iter()
        .find(|fiche| fiche.get("size").and_then(Value::as_u64) == Some(taille))
}

/// Le premier fichier .safetensors de `taille` octets exactement dans ces dossiers, deux niveaux de sous-dossiers
/// au plus, ou rien.
pub async fn par_taille(dossiers: &[PathBuf], taille: u64) -> Option<PathBuf> {
    for dossier in dossiers {
        if let Some(trouve) = chercher(dossier.clone(), taille, 0).await {
            return Some(trouve);
        }
    }
    None
}

fn chercher(
    dossier: PathBuf,
    taille: u64,
    profondeur: u8,
) -> std::pin::Pin<Box<dyn Future<Output = Option<PathBuf>> + Send>> {
    Box::pin(async move {
        let mut lus = tokio::fs::read_dir(&dossier).await.ok()?;
        let mut entrees = Vec::new();
        while let Ok(Some(entree)) = lus.next_entry().await {
            entrees.push(entree);
        }
        // Dans l'ordre où le système les donne, comme `readdir`.
        for entree in &entrees {
            let nom = entree.file_name().to_string_lossy().into_owned();
            let fichier = entree.file_type().await.is_ok_and(|genre| genre.is_file());
            if fichier && nom.to_ascii_lowercase().ends_with(".safetensors") {
                let chemin = dossier.join(&nom);
                if tokio::fs::metadata(&chemin)
                    .await
                    .is_ok_and(|infos| infos.len() == taille)
                {
                    return Some(chemin);
                }
            }
        }
        if profondeur >= 2 {
            return None;
        }
        for entree in &entrees {
            if entree.file_type().await.is_ok_and(|genre| genre.is_dir())
                && let Some(trouve) = chercher(dossier.join(entree.file_name()), taille, profondeur + 1).await
            {
                return Some(trouve);
            }
        }
        None
    })
}

/// Le dossier du modèle de profondeur avec ses trois fichiers dans le premier de ces dossiers qui les a, ou rien.
pub async fn profondeur(dossiers: &[PathBuf]) -> Option<PathBuf> {
    for dossier in dossiers {
        let candidat = dossier.join(DOSSIER_PROFONDEUR);
        let mut tous = true;
        for nom in FICHIERS_PROFONDEUR {
            let infos = tokio::fs::metadata(candidat.join(nom)).await;
            tous &= infos.is_ok_and(|infos| infos.is_file() && infos.len() > 0);
        }
        if tous {
            return Some(candidat);
        }
    }
    None
}

/// Les images d'un guide telles que la page les envoie : l'une après l'autre, chacune sa longueur (4 octets,
/// grand-boutiste) et un PNG ; toutes d'une taille.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Images<'a> {
    pub images: Vec<&'a [u8]>,
    pub largeur: u32,
    pub hauteur: u32,
}

fn mot(octets: &[u8], rang: usize) -> u32 {
    octets
        .get(rang..rang + 4)
        .map_or(0, |mot| u32::from_be_bytes([mot[0], mot[1], mot[2], mot[3]]))
}

/// Les images d'un guide, refusées sinon (`readFrames`).
pub fn lire_images(corps: &[u8]) -> Result<Images<'_>, Probleme> {
    let refus = || Probleme::new(Code::MaquetteImages);
    let mut images = Vec::new();
    let (mut rang, mut largeur, mut hauteur) = (0usize, 0, 0);
    while rang < corps.len() {
        if rang + 4 > corps.len() || images.len() >= GUIDE_IMAGES_MAX {
            return Err(refus());
        }
        let longueur = mot(corps, rang) as usize;
        let fin = (rang + 4).saturating_add(longueur).min(corps.len());
        let image = &corps[rang + 4..fin];
        rang = rang + 4 + longueur;
        // Un PNG dont le premier morceau est son en-tête : sa taille se lit là.
        let png = image.len() == longueur && longueur >= 33 && image[..8] == PNG[..];
        if !png || &image[12..16] != b"IHDR" {
            return Err(refus());
        }
        let (l, h) = (mot(image, 16), mot(image, 20));
        if images.is_empty() {
            (largeur, hauteur) = (l, h);
        } else if l != largeur || h != hauteur {
            return Err(refus());
        }
        images.push(image);
    }
    if images.len() < 2 || largeur < 64 || hauteur < 64 {
        return Err(refus());
    }
    Ok(Images {
        images,
        largeur,
        hauteur,
    })
}

/// Une source du Studio (`{ output, index, conversation }`, `{ resource }`) telle que le moteur des outils lit son
/// original (`sourceRef`).
pub fn reference_de_source(source: &Value) -> Result<Value, Probleme> {
    if let Some(ressource) = source.get("resource").filter(|r| r.is_string()) {
        return Ok(json!({ "resource_id": ressource }));
    }
    let Some(sortie) = source.get("output").filter(|o| o.is_string()) else {
        return Err(Probleme::new(Code::ImageDebutInvalide));
    };
    let mut reference = Map::new();
    reference.insert("output_id".into(), sortie.clone());
    if let Some(rang) = source
        .get("index")
        .filter(|rang| axolithe_store::js::entier(Some(rang)).is_some())
    {
        reference.insert("output_index".into(), rang.clone());
    }
    if let Some(conversation) = source.get("conversation").filter(|c| c.is_string()) {
        reference.insert("output_conversation".into(), conversation.clone());
    }
    Ok(Value::Object(reference))
}

/// Ce que la maquette demande au moteur de création et aux fichiers des prises.
pub trait Moteur: Sync {
    /// Les dossiers où les LoRA sont lus.
    fn dossiers_lora(&self) -> Vec<PathBuf>;
    /// Les dossiers des fichiers « 3d ».
    fn dossiers_3d(&self) -> Vec<PathBuf>;
    /// `make_scene` du moteur : `{ scene, info, cached }` ; un refus de statut 503 quand il n'est pas prêt.
    fn faire_scene(
        &self,
        image: &Path,
        largeur: i64,
        hauteur: i64,
        profondeur: &Path,
    ) -> impl Future<Output = Result<Value, Probleme>> + Send;
    /// Les images d'un dossier écrites en vidéo (runner/video/guide.py).
    fn encoder_guide(
        &self,
        images: &Path,
        sortie: &Path,
        arret: Option<&Annulation>,
    ) -> impl Future<Output = Result<(), Probleme>> + Send;
    /// Le fichier d'origine d'une source (`reference_de_source`) : ses octets et son type.
    fn original(
        &self,
        reference: &Value,
        conversation: Option<&str>,
    ) -> impl Future<Output = Result<(Vec<u8>, String), Probleme>> + Send;
}

/// La scène d'une image de début à la taille de la prise.
#[derive(Debug, Clone, PartialEq)]
pub struct Scene {
    pub cle: String,
    pub largeur: Value,
    pub hauteur: Value,
    pub infos: Value,
    pub en_cache: bool,
}

/// Le guide écrit pour le moteur.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Guide {
    pub chemin: PathBuf,
    pub largeur: u32,
    pub hauteur: u32,
    pub images: usize,
}

/// Ce qui manque au cube : chaque fois pourquoi, dit dans sa bulle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Etat {
    pub lora: Option<String>,
    pub profondeur: Option<String>,
}

pub struct Maquette<M> {
    moteur: M,
    entree: PathBuf,
    scenes: PathBuf,
    fiche: Result<Option<Value>, Probleme>,
}

fn premier_ou(dossiers: &[PathBuf], defaut: &str) -> String {
    dossiers
        .first()
        .map_or_else(|| defaut.to_string(), |dossier| dossier.display().to_string())
}

fn ecriture(erreur: std::io::Error) -> Probleme {
    Probleme::interne(erreur)
}

impl<M: Moteur> Maquette<M> {
    /// `donnees` : le dossier des données ; `manifestes` : les familles livrées.
    pub fn new(moteur: M, donnees: &Path, manifestes: &Map<String, Value>) -> Self {
        Maquette {
            moteur,
            entree: donnees.join("runner-input").join("maquette"),
            scenes: donnees.join("generation-cache").join("scenes"),
            fiche: fiche_layout(manifestes),
        }
    }

    fn taille_du_lora(&self) -> Result<Option<u64>, Probleme> {
        Ok(self
            .fiche
            .clone()?
            .and_then(|fiche| fiche.get("size").and_then(Value::as_u64)))
    }

    /// Ce que le cube demande et n'a pas (`status`).
    pub async fn etat(&self) -> Result<Etat, Probleme> {
        let taille = self.taille_du_lora()?;
        let (loras, troisd) = (self.moteur.dossiers_lora(), self.moteur.dossiers_3d());
        let lora = match taille {
            Some(taille) => par_taille(&loras, taille).await,
            None => None,
        };
        let profondeur = profondeur(&troisd).await;
        Ok(Etat {
            lora: lora.is_none().then(|| {
                Probleme::new(Code::MaquetteLora)
                    .avec("dossier", premier_ou(&loras, "loras"))
                    .texte()
            }),
            profondeur: profondeur.is_none().then(|| {
                Probleme::new(Code::MaquetteProfondeur)
                    .avec("dossier", premier_ou(&troisd, "3d"))
                    .texte()
            }),
        })
    }

    /// Le fichier du LoRA, ou rien.
    pub async fn lora_layout(&self) -> Result<Option<PathBuf>, Probleme> {
        Ok(match self.taille_du_lora()? {
            Some(taille) => par_taille(&self.moteur.dossiers_lora(), taille).await,
            None => None,
        })
    }

    /// La scène d'une image de début à la taille de la prise. L'image est une copie de son fichier d'origine, nommée
    /// par ce qu'elle tient (le moteur garde sa scène sur les octets aussi : la même image redonne la même scène).
    pub async fn scene(&self, demande: &Value) -> Result<Scene, Probleme> {
        let cote =
            |cle: &str| axolithe_store::js::entier(demande.get(cle)).filter(|v| (64..=4096).contains(v) && v % 32 == 0);
        let (Some(largeur), Some(hauteur)) = (cote("width"), cote("height")) else {
            return Err(Probleme::new(Code::MaquetteTailleInvalide));
        };
        let troisd = self.moteur.dossiers_3d();
        let Some(dossier_profondeur) = profondeur(&troisd).await else {
            return Err(Probleme::new(Code::MaquetteProfondeur)
                .avec("dossier", premier_ou(&troisd, "3d"))
                .statut(409));
        };
        let reference = reference_de_source(demande.get("source").unwrap_or(&Value::Null))?;
        let conversation = demande.get("conversationId").and_then(Value::as_str);
        let (octets, mime) = self.moteur.original(&reference, conversation).await?;
        let Some(extension) = extension(&mime) else {
            return Err(Probleme::new(Code::MaquettePartImage));
        };
        tokio::fs::create_dir_all(&self.entree).await.map_err(ecriture)?;
        let image = self
            .entree
            .join(format!("{}.{extension}", hex::encode(Sha256::digest(&octets))));
        if tokio::fs::metadata(&image).await.is_err() {
            tokio::fs::write(&image, &octets).await.map_err(ecriture)?;
        }
        self.elaguer_images().await;
        let faite = match self
            .moteur
            .faire_scene(&image, largeur, hauteur, &dossier_profondeur)
            .await
        {
            Ok(faite) => faite,
            Err(refus) if refus.statut == 503 => return Err(Probleme::new(Code::MaquetteMoteur)),
            Err(refus) => return Err(refus),
        };
        let chemin = match faite.get("scene") {
            None | Some(Value::Null) => String::new(),
            Some(valeur) => super::studio::chaine_js(valeur),
        };
        let morceaux: Vec<&str> = chemin.split(['\\', '/']).collect();
        let cle = morceaux
            .len()
            .checked_sub(2)
            .map_or("", |rang| morceaux[rang])
            .to_string();
        let infos = faite.get("info").filter(|infos| axolithe_store::js::vrai(Some(infos)));
        let (true, Some(infos)) = (cle_de_scene(&cle), infos) else {
            return Err(Probleme::new(Code::MaquetteScene));
        };
        Ok(Scene {
            cle,
            largeur: infos.get("width").cloned().unwrap_or(Value::Null),
            hauteur: infos.get("height").cloned().unwrap_or(Value::Null),
            infos: infos.clone(),
            en_cache: faite.get("cached") == Some(&Value::Bool(true)),
        })
    }

    /// Où sont les profondeurs d'une scène (L × H float32), pour que la page les lise.
    pub fn profondeurs(&self, cle: &str) -> Result<PathBuf, Probleme> {
        if !cle_de_scene(cle) {
            return Err(Probleme::new(Code::MaquetteIntrouvable));
        }
        Ok(self.scenes.join(cle).join("scene.f32"))
    }

    /// Le dossier des guides dessinés, à côté des pièces de la maquette.
    pub fn dossier_des_guides(&self) -> PathBuf {
        self.entree.join("guides")
    }

    /// Les images que la page a dessinées (`lire_images`), écrites en vidéo pour le moteur.
    pub async fn guide(&self, corps: &[u8], arret: Option<&Annulation>) -> Result<Guide, Probleme> {
        let lues = lire_images(corps)?;
        let nom = uuid::Uuid::new_v4().to_string();
        let guides = self.dossier_des_guides();
        let dossier = guides.join(&nom);
        let chemin = guides.join(format!("{nom}.mp4"));
        tokio::fs::create_dir_all(&dossier).await.map_err(ecriture)?;
        let fait = async {
            for (rang, image) in lues.images.iter().enumerate() {
                tokio::fs::write(dossier.join(format!("{rang:04}.png")), image)
                    .await
                    .map_err(ecriture)?;
            }
            self.moteur.encoder_guide(&dossier, &chemin, arret).await
        }
        .await;
        let _ = tokio::fs::remove_dir_all(&dossier).await;
        fait?;
        self.elaguer_guides(&chemin).await;
        Ok(Guide {
            chemin,
            largeur: lues.largeur,
            hauteur: lues.hauteur,
            images: lues.images.len(),
        })
    }

    async fn elaguer_images(&self) {
        let Ok(mut lus) = tokio::fs::read_dir(&self.entree).await else {
            return;
        };
        let mut images = Vec::new();
        while let Ok(Some(entree)) = lus.next_entry().await {
            let nom = entree.file_name().to_string_lossy().into_owned();
            let Some((cle, extension)) = nom.split_once('.') else {
                continue;
            };
            if !cle_de_scene(cle) || !matches!(extension, "png" | "jpg" | "webp") {
                continue;
            }
            if let Ok(modifie) = entree.metadata().await.and_then(|infos| infos.modified()) {
                images.push((nom, modifie));
            }
        }
        images.sort_by_key(|image| std::cmp::Reverse(image.1));
        for (nom, _) in images.into_iter().skip(IMAGES_GARDEES) {
            let _ = tokio::fs::remove_file(self.entree.join(nom)).await;
        }
    }

    async fn elaguer_guides(&self, garde: &Path) {
        let dossier = self.dossier_des_guides();
        let avant = SystemTime::now().checked_sub(GUIDE_GARDE);
        let Ok(mut lus) = tokio::fs::read_dir(&dossier).await else {
            return;
        };
        while let Ok(Some(entree)) = lus.next_entry().await {
            let chemin = dossier.join(entree.file_name());
            if chemin == garde || !entree.file_name().to_string_lossy().ends_with(".mp4") {
                continue;
            }
            let ancien = entree.metadata().await.and_then(|infos| infos.modified());
            if let (Ok(modifie), Some(avant)) = (ancien, avant)
                && modifie < avant
            {
                let _ = tokio::fs::remove_file(&chemin).await;
            }
        }
    }
}

#[cfg(test)]
mod essais;
