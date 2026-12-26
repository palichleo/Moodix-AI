//! Les essais de tests/maquette.mjs qui portent sur lib/maquette.mjs (le reste essaie la page, public/maquette.mjs).

use std::sync::Mutex;

use super::*;
use crate::passages::essais_communs::manifestes;

/// Un PNG tel que `lire_images` le lit : sa signature, son en-tête avec sa taille.
fn png(largeur: u32, hauteur: u32) -> Vec<u8> {
    let mut octets = vec![0; 45];
    octets[..8].copy_from_slice(&PNG);
    octets[8..12].copy_from_slice(&13u32.to_be_bytes());
    octets[12..16].copy_from_slice(b"IHDR");
    octets[16..20].copy_from_slice(&largeur.to_be_bytes());
    octets[20..24].copy_from_slice(&hauteur.to_be_bytes());
    octets
}

fn corps(images: &[Vec<u8>]) -> Vec<u8> {
    images
        .iter()
        .flat_map(|image| [(image.len() as u32).to_be_bytes().to_vec(), image.clone()].concat())
        .collect()
}

#[test]
fn les_images_d_un_guide_chacune_sa_longueur_et_un_png_toutes_d_une_taille() {
    let lu = corps(&[png(960, 544), png(960, 544), png(960, 544)]);
    let lues = lire_images(&lu).unwrap();
    assert_eq!((lues.images.len(), lues.largeur, lues.hauteur), (3, 960, 544));
    let mut coupe = corps(&[png(960, 544), png(960, 544)]);
    coupe.extend([0, 0]);
    for mauvais in [
        corps(&[png(960, 544)]),
        corps(&[png(960, 544), png(960, 512)]),
        corps(&[png(32, 32), png(32, 32)]),
        coupe,
        corps(&[png(960, 544), b"not a picture at all, nor a header".to_vec()]),
        Vec::new(),
    ] {
        assert_eq!(
            lire_images(&mauvais).unwrap_err().texte(),
            "Les images du relief sont illisibles."
        );
    }
}

#[tokio::test]
async fn le_lora_se_trouve_par_sa_taille_a_deux_dossiers_de_profondeur_le_modele_de_profondeur_aussi() {
    let racine = tempfile::tempdir().unwrap();
    let (premier, autre) = (racine.path().join("loras"), racine.path().join("other"));
    std::fs::create_dir_all(premier.join("ltx/ic")).unwrap();
    std::fs::create_dir_all(premier.join("a/b/c")).unwrap();
    std::fs::create_dir_all(&autre).unwrap();
    std::fs::write(premier.join("style.safetensors"), "xx").unwrap();
    std::fs::write(premier.join("a/b/c/deep.safetensors"), "layout").unwrap();
    let dossiers = [premier.clone(), autre.clone()];
    assert_eq!(par_taille(&dossiers, 6).await, None, "trois niveaux plus bas : pas lu");
    std::fs::write(autre.join("renamed.SAFETENSORS"), "layout").unwrap();
    assert_eq!(par_taille(&dossiers, 6).await, Some(autre.join("renamed.SAFETENSORS")));
    std::fs::write(premier.join("ltx/ic/layout.safetensors"), "layout").unwrap();
    assert_eq!(
        par_taille(&dossiers, 6).await,
        Some(premier.join("ltx").join("ic").join("layout.safetensors"))
    );
    assert_eq!(par_taille(&[racine.path().join("nowhere")], 6).await, None);
    let dossier = racine.path().join("3d").join(DOSSIER_PROFONDEUR);
    std::fs::create_dir_all(&dossier).unwrap();
    std::fs::write(dossier.join("config.json"), "{}").unwrap();
    std::fs::write(dossier.join("preprocessor_config.json"), "{}").unwrap();
    assert_eq!(profondeur(&[racine.path().join("3d")]).await, None, "un fichier manque");
    std::fs::write(dossier.join("model.safetensors"), "x").unwrap();
    assert_eq!(
        profondeur(&[racine.path().join("none"), racine.path().join("3d")]).await,
        Some(dossier)
    );
}

#[test]
fn une_source_du_studio_comme_le_moteur_des_outils_lit_son_original() {
    assert_eq!(
        reference_de_source(&json!({ "resource": "r" })).unwrap(),
        json!({ "resource_id": "r" })
    );
    assert_eq!(
        reference_de_source(&json!({ "output": "o", "index": 1, "conversation": "c" })).unwrap(),
        json!({ "output_id": "o", "output_index": 1, "output_conversation": "c" })
    );
    assert_eq!(
        reference_de_source(&json!({ "output": "o" })).unwrap(),
        json!({ "output_id": "o" })
    );
    assert_eq!(
        reference_de_source(&json!({ "attachment": "a" })).unwrap_err().texte(),
        "Image de début invalide."
    );
}

/// Le moteur en mémoire : ses dossiers, `make_scene` et le ffmpeg du guide.
struct Faux {
    racine: PathBuf,
    pret: bool,
    appels: Mutex<Vec<Value>>,
}

impl Moteur for Faux {
    fn dossiers_lora(&self) -> Vec<PathBuf> {
        vec![self.racine.join("loras")]
    }
    fn dossiers_3d(&self) -> Vec<PathBuf> {
        vec![self.racine.join("3d")]
    }
    async fn faire_scene(
        &self,
        image: &Path,
        largeur: i64,
        hauteur: i64,
        profondeur: &Path,
    ) -> Result<Value, Probleme> {
        self.appels.lock().unwrap().push(json!({
            "image": image.display().to_string(), "width": largeur, "height": hauteur,
            "depth": profondeur.display().to_string(),
        }));
        if !self.pret {
            return Err(Probleme::new(Code::MaquetteMoteur).statut(503));
        }
        let cle = "a".repeat(64);
        let scene = self.racine.join("scenes").join(cle).join("scene.f32");
        Ok(json!({ "scene": scene.display().to_string(), "info": { "width": largeur, "height": hauteur } }))
    }
    async fn encoder_guide(&self, images: &Path, sortie: &Path, _arret: Option<&Annulation>) -> Result<(), Probleme> {
        let mut noms: Vec<String> = std::fs::read_dir(images)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        noms.sort();
        self.appels.lock().unwrap().push(json!({ "guide": noms }));
        std::fs::write(sortie, "mp4").unwrap();
        Ok(())
    }
    async fn original(&self, _reference: &Value, _conversation: Option<&str>) -> Result<(Vec<u8>, String), Probleme> {
        Ok((b"image".to_vec(), "image/png".into()))
    }
}

fn maquette(racine: &Path, pret: bool) -> Maquette<Faux> {
    let faux = Faux {
        racine: racine.to_path_buf(),
        pret,
        appels: Mutex::new(Vec::new()),
    };
    Maquette::new(faux, racine, manifestes())
}

#[tokio::test]
async fn la_scene_d_une_image_de_debut_une_copie_de_son_original_le_moteur_demande() {
    let racine = tempfile::tempdir().unwrap();
    let racine = racine.path();
    let m = maquette(racine, true);
    let source = json!({ "resource": "r" });
    let refus = m
        .scene(&json!({ "source": source, "width": 960, "height": 544 }))
        .await
        .unwrap_err();
    assert_eq!(refus.statut, 409);
    assert_eq!(
        refus.texte(),
        format!(
            "Il manque le modèle de profondeur Depth Anything V2 Small : posez son dossier dans {}.",
            racine.join("3d").display()
        )
    );
    let dossier = racine.join("3d").join(DOSSIER_PROFONDEUR);
    std::fs::create_dir_all(&dossier).unwrap();
    for nom in FICHIERS_PROFONDEUR {
        std::fs::write(dossier.join(nom), "x").unwrap();
    }
    for (largeur, hauteur) in [
        (json!(960), json!(540)),
        (json!(32), json!(64)),
        (json!(960.5), json!(544)),
    ] {
        let refus = m
            .scene(&json!({ "source": source, "width": largeur, "height": hauteur }))
            .await
            .unwrap_err();
        assert_eq!(refus.texte(), "Taille de relief invalide.");
    }
    let faite = m
        .scene(&json!({ "source": source, "conversationId": "c", "width": 960, "height": 544 }))
        .await
        .unwrap();
    assert_eq!(
        (faite.cle.as_str(), &faite.largeur, &faite.hauteur),
        ("a".repeat(64).as_str(), &json!(960), &json!(544))
    );
    let demande = m.moteur.appels.lock().unwrap()[0].clone();
    assert_eq!((&demande["width"], &demande["height"]), (&json!(960), &json!(544)));
    assert_eq!(demande["depth"], dossier.display().to_string());
    let image = PathBuf::from(demande["image"].as_str().unwrap());
    assert!(image.starts_with(racine.join("runner-input").join("maquette")));
    assert_eq!(image.extension().unwrap(), "png");
    assert!(image.is_file());
    assert_eq!(
        m.profondeurs(&faite.cle).unwrap(),
        racine
            .join("generation-cache")
            .join("scenes")
            .join(&faite.cle)
            .join("scene.f32")
    );
    assert_eq!(m.profondeurs("../../secret").unwrap_err().statut, 404);
    let eteint = maquette(racine, false);
    let refus = eteint
        .scene(&json!({ "source": source, "width": 960, "height": 544 }))
        .await
        .unwrap_err();
    assert_eq!(
        (refus.statut, refus.texte().as_str()),
        (503, "Le moteur d’Axolithe n’est pas prêt : le relief viendra avec lui.")
    );
}

#[tokio::test]
async fn le_guide_ses_images_ecrites_une_a_une_faites_video_le_dossier_parti() {
    let racine = tempfile::tempdir().unwrap();
    let m = maquette(racine.path(), true);
    let guide = m
        .guide(&corps(&[png(960, 544), png(960, 544), png(960, 544)]), None)
        .await
        .unwrap();
    assert_eq!((guide.largeur, guide.hauteur, guide.images), (960, 544, 3));
    assert_eq!(
        guide.chemin.parent().unwrap(),
        racine.path().join("runner-input").join("maquette").join("guides")
    );
    assert_eq!(
        m.moteur.appels.lock().unwrap().last().unwrap()["guide"],
        json!(["0000.png", "0001.png", "0002.png"])
    );
    let restes: Vec<_> = std::fs::read_dir(guide.chemin.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    assert_eq!(restes, std::slice::from_ref(&guide.chemin));
    let refus = m.guide(&corps(&[png(960, 544)]), None).await.unwrap_err();
    assert_eq!(refus.texte(), "Les images du relief sont illisibles.");
}

/// Une vidéo guidée attend dans la file depuis la veille : dessiner le guide d'une autre n'efface pas le sien.
#[tokio::test]
async fn un_guide_attend_avec_sa_video_les_plus_vieux_partent() {
    let racine = tempfile::tempdir().unwrap();
    let m = maquette(racine.path(), true);
    let mut anciens = Vec::new();
    for jours in [1, 8] {
        let guide = m
            .guide(&corps(&[png(960, 544), png(960, 544)]), None)
            .await
            .unwrap()
            .chemin;
        let fichier = std::fs::File::options().write(true).open(&guide).unwrap();
        let alors = std::time::SystemTime::now() - Duration::from_secs(jours * 24 * 60 * 60);
        fichier.set_modified(alors).unwrap();
        anciens.push(guide);
    }
    m.guide(&corps(&[png(960, 544), png(960, 544)]), None).await.unwrap();
    assert!(anciens[0].exists(), "celui d'hier sert encore");
    assert!(!anciens[1].exists(), "celui de la semaine passée part");
}

#[tokio::test]
async fn ce_qui_manque_au_cube_le_lora_le_modele_de_profondeur_chacun_avec_ou_le_poser() {
    let racine = tempfile::tempdir().unwrap();
    let m = maquette(racine.path(), true);
    let manque = m.etat().await.unwrap();
    let lora = manque.lora.unwrap();
    assert_eq!(
        lora,
        format!(
            "Il manque le LoRA « Layout to Render » de LTX 2.5 (Lightricks, Hugging Face) : posez son fichier dans {}.",
            racine.path().join("loras").display()
        )
    );
    assert!(
        manque
            .profondeur
            .unwrap()
            .ends_with(&format!("{}.", racine.path().join("3d").display()))
    );
    let taille = fiche_layout(manifestes()).unwrap().unwrap()["size"].as_u64().unwrap();
    let fiches = manifestes()["ltx25"]["icLoras"].as_array().unwrap();
    assert_eq!(fiche_ic_de_taille(taille, fiches).unwrap()["name"], "Layout to Render");
    assert_eq!(fiche_ic_de_taille(1, fiches), None);
    assert_eq!(
        Probleme::new(Code::IcLoraPasUnStyle)
            .avec("nom", "Layout to Render")
            .texte(),
        "« Layout to Render » guide une vidéo par le relief de son image : retirez-le de vos LoRA."
    );
}
