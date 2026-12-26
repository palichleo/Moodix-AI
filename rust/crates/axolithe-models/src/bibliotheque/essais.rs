//! tests/models.mjs (la bibliothèque seule ; les routes sont essayées par le serveur), et la mémoire de chaque LLM
//! (tests/llm-settings.mjs, ce que lib/models.mjs en garde).

use super::*;
use crate::familles;
use crate::gguf::nature::essais::{dflash, modele, piece, projecteur};

struct Banc {
    _dossier: tempfile::TempDir,
    racine: PathBuf,
    modeles: PathBuf,
    bibliotheque: Bibliotheque,
    familles: Familles,
}

fn banc() -> Banc {
    let dossier = tempfile::tempdir().unwrap();
    let racine = dossier.path().to_path_buf();
    let modeles = racine.join("models");
    fs::create_dir_all(&modeles).unwrap();
    let familles = familles::lire(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../runner/families")).unwrap();
    Banc {
        _dossier: dossier,
        racine,
        bibliotheque: Bibliotheque {
            dossier: modeles.clone(),
            autres: Vec::new(),
        },
        modeles,
        familles,
    }
}

const ENTETE: &[u8] = b"GGUF\x03\0\0\0";

fn gguf(dossier: &Path, nom: &str) -> String {
    gguf_avec(dossier, nom, ENTETE)
}

fn gguf_avec(dossier: &Path, nom: &str, contenu: &[u8]) -> String {
    fs::create_dir_all(dossier).unwrap();
    let chemin = dossier.join(nom);
    fs::write(&chemin, contenu).unwrap();
    chemin.to_string_lossy().into_owned()
}

fn entree(paires: &[(&str, &str)]) -> Map<String, Value> {
    paires
        .iter()
        .map(|(cle, valeur)| ((*cle).into(), json!(valeur)))
        .collect()
}

impl Banc {
    fn chercher(&self, donnees: &Donnees) -> Trouves {
        self.bibliotheque.chercher(donnees, &self.familles)
    }

    /// Écrit puis relit, comme un redémarrage.
    fn rouvrir(&self, donnees: &Donnees) -> Donnees {
        self.bibliotheque.lire(Some(&Bibliotheque::ecrire(donnees))).unwrap()
    }
}

#[test]
fn les_dossiers_ranges_donnent_les_llm_et_leurs_projecteurs_sans_prendre_ceux_des_composants() {
    let banc = banc();
    for dossier in ["checkpoints", "LoRa", "VAE", "vision"] {
        fs::create_dir_all(banc.modeles.join(dossier)).unwrap();
    }
    gguf(&banc.modeles.join("LLMs").join("New model"), "main.gguf");
    let projecteur = gguf(&banc.modeles.join("vision").join("New model"), "mmproj.gguf");
    gguf(&banc.modeles.join("vision").join("New model"), "mmproj.gguf.part");
    gguf(&banc.modeles.join("Legacy model"), "main.gguf");
    fs::write(banc.modeles.join("VAE").join("vae.safetensors"), "test").unwrap();
    let trouves = banc.chercher(&Donnees::default());
    assert_eq!(trouves.errors, []);
    let noms: Vec<&str> = trouves.detected.iter().map(|llm| llm.name.as_str()).collect();
    assert_eq!(noms, ["Legacy model", "New model"]);
    assert_eq!(trouves.detected[1].projector_path, projecteur);
    gguf(&banc.modeles.join("LLMs").join("New model"), "mmproj.gguf");
    assert!(
        banc.chercher(&Donnees::default()).detected[1]
            .projector_path
            .contains("LLMs")
    );
}

#[test]
fn la_recherche_trouve_le_projecteur_et_chaque_llm_d_un_dossier() {
    let banc = banc();
    gguf(&banc.modeles.join("My vision model"), "z.gguf");
    gguf(&banc.modeles.join("My vision model"), "a.MMProj.gguf");
    gguf(&banc.modeles.join("My vision model"), "a.MMProj.gguf.part");
    gguf(&banc.modeles.join("Text only"), "model.gguf");
    gguf(&banc.modeles.join("Two versions"), "a.gguf");
    gguf(&banc.modeles.join("Two versions"), "b.gguf");
    gguf_avec(&banc.modeles.join("Invalid"), "a.gguf", b"not GGUF");
    gguf(&banc.modeles.join("Projector only"), "mmproj.gguf");
    let trouves = banc.chercher(&Donnees::default());
    let noms: Vec<&str> = trouves.detected.iter().map(|llm| llm.name.as_str()).collect();
    assert_eq!(noms, ["a", "b", "My vision model", "Text only"]);
    assert!(trouves.detected[2].projector_path.ends_with("a.MMProj.gguf"));
    assert!(trouves.detected[2].model_path.ends_with("z.gguf"));
    assert_eq!(trouves.errors.len(), 2);
    assert!(
        trouves.errors[0]
            .error
            .starts_with("Fichier GGUF invalide ou inaccessible : ")
    );
    assert_eq!(
        trouves.errors[1],
        Erreur {
            name: "Projector only".into(),
            error: "Il n’y a pas de modèle de discussion dans ce dossier, seulement un projecteur de vision.".into()
        }
    );
}

/// Le nom de chaque LLM trouvé, et le fichier de son projecteur.
fn paires(trouves: &Trouves) -> Vec<(String, String)> {
    let fichier = |chemin: &str| {
        Path::new(chemin)
            .file_name()
            .map(|nom| nom.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    trouves
        .detected
        .iter()
        .map(|llm| (llm.name.clone(), fichier(&llm.projector_path)))
        .collect()
}

fn paire(nom: &str, projecteur: &str) -> (String, String) {
    (nom.into(), projecteur.into())
}

/// Un projecteur sans nom de modèle va à celui dont il a la largeur, quand un seul modèle l'a.
#[test]
fn un_projecteur_pose_va_au_modele_de_sa_largeur() {
    let banc = banc();
    let llms = banc.modeles.join("LLMs");
    let vision = banc.modeles.join("vision");
    gguf_avec(&llms, "Neuf-9B-Q4_K_M.gguf", &modele("neuf", 4096));
    gguf_avec(&llms, "Neuf-9B-Q8_0.gguf", &modele("neuf", 4096));
    let petit = gguf_avec(&llms, "Petit-4B-Q4.gguf", &modele("petit", 2560));
    gguf_avec(&llms, "Autre-27B-Q4.gguf", &modele("autre", 5120));
    gguf_avec(&vision, "mmproj-F16.gguf", &projecteur(4096, 27));
    gguf_avec(&vision, "mmproj-model-f16.gguf", &projecteur(2560, 27));
    gguf_avec(&vision, "mmproj-Inconnu-F16.gguf", &projecteur(5120, 27));
    let mut donnees = Donnees::default();
    let trouves = banc.chercher(&donnees);
    assert_eq!(
        paires(&trouves),
        [
            // Il porte le nom d'un autre : il n'est pas donné.
            paire("Autre-27B-Q4", ""),
            paire("Neuf-9B-Q4_K_M", "mmproj-F16.gguf"),
            paire("Neuf-9B-Q8_0", "mmproj-F16.gguf"),
            paire("Petit-4B-Q4", "mmproj-model-f16.gguf"),
        ]
    );
    assert!(trouves.errors.is_empty(), "{:?}", trouves.errors);
    // Réglé par l'utilisateur avant qu'Axolithe ne sache l'associer : il garde ses réglages, sans vision.
    let config = json!({ "contextSize": 8192, "maxOutputTokens": 4096, "gpuLayers": 999 });
    let voulu = json!({ "contextSize": 65536, "maxOutputTokens": 8192, "gpuLayers": 999 });
    let seul = identifiant(&petit, "");
    Bibliotheque::retenir(&mut donnees, &json!({ (seul.clone()): voulu }), &config).unwrap();
    let trouves = banc.chercher(&donnees);
    assert_eq!(trouves.detected[3].id, seul);
    // Deux modèles différents de la même largeur : personne ne peut dire à qui il est.
    gguf_avec(&llms, "Quatrieme-9B-Q4.gguf", &modele("quatrieme", 4096));
    let vus = paires(&banc.chercher(&Donnees::default()));
    assert_eq!(vus[1], paire("Neuf-9B-Q4_K_M", ""));
}

/// Muse Glimmer 1.5, tel que ses auteurs le livrent : deux versions, leur projecteur et leur fichier DFLASH, qui a un
/// vocabulaire comme elles. Il n'est jamais un LLM ; ouvert seul, il dit ce qu'il est.
#[test]
fn un_fichier_dflash_n_est_pas_un_llm() {
    let banc = banc();
    let dossier = banc.modeles.join("LLMs").join("Muse-9B");
    gguf_avec(&dossier, "Muse-9B-INT4.gguf", &modele("muse", 4096));
    gguf_avec(&dossier, "Muse-9B-Q8_0.gguf", &modele("muse", 4096));
    gguf_avec(&dossier, "mmproj-Muse-9B-INT4.gguf", &projecteur(4096, 27));
    let sien = gguf_avec(&dossier, "dflash-Muse-9B-INT4.gguf", &dflash(4096, &[2, 14]));
    let trouves = banc.chercher(&Donnees::default());
    let noms: Vec<String> = paires(&trouves).into_iter().map(|(nom, _)| nom).collect();
    assert_eq!(noms, ["Muse-9B-INT4", "Muse-9B-Q8_0"]);
    assert_eq!(
        discute(Path::new(&sien)).unwrap_err().texte(),
        "« dflash-Muse-9B-INT4.gguf » est une pièce faite pour un autre modèle : il ne s’ouvre pas seul."
    );
}

/// Un dossier de plusieurs modèles les donne tous ; une pièce ou un modèle qui classe n'y est pas un LLM.
#[test]
fn un_dossier_de_plusieurs_modeles_les_donne_tous() {
    let banc = banc();
    let dossier = banc.modeles.join("LLMs").join("Famille");
    gguf_avec(&dossier, "Fam-9B-Q4.gguf", &modele("fam", 4096));
    gguf_avec(&dossier, "Fam-4B-Q4.gguf", &modele("fam", 2560));
    gguf_avec(&dossier, "mtp-q2_0.gguf", &piece());
    gguf_avec(&dossier, "mmproj-F16.gguf", &projecteur(4096, 27));
    let seul = banc.modeles.join("LLMs").join("Pièce");
    gguf_avec(&seul, "mtp-q2_0.gguf", &piece());
    // Un seul modèle, deux formats du même projecteur : le plus léger. Deux projecteurs différents : dit, sans refus.
    let formats = banc.modeles.join("LLMs").join("Formats");
    gguf_avec(&formats, "m.gguf", &modele("fam", 4096));
    gguf_avec(&formats, "mmproj-F16.gguf", &projecteur(4096, 27));
    let mut lourd = projecteur(4096, 27);
    lourd.resize(lourd.len() + 512, 0);
    gguf_avec(&formats, "mmproj-BF16.gguf", &lourd);
    let deux = banc.modeles.join("LLMs").join("Deux");
    gguf_avec(&deux, "m.gguf", &modele("fam", 4096));
    gguf_avec(&deux, "mmproj-a.gguf", &projecteur(4096, 27));
    gguf_avec(&deux, "mmproj-b.gguf", &projecteur(4096, 32));
    let trouves = banc.chercher(&Donnees::default());
    assert_eq!(
        paires(&trouves),
        [
            paire("Deux", ""),
            paire("Fam-4B-Q4", ""),
            paire("Fam-9B-Q4", "mmproj-F16.gguf"),
            paire("Formats", "mmproj-F16.gguf"),
        ]
    );
    let erreurs: Vec<(&str, &str)> = trouves
        .errors
        .iter()
        .map(|erreur| (erreur.name.as_str(), erreur.error.as_str()))
        .collect();
    assert_eq!(
        erreurs,
        [
            (
                "Deux",
                "Plusieurs projecteurs de vision sont possibles : le modèle s’ouvre sans vision. Indiquez le sien sur la \
                 page de ce modèle."
            ),
            (
                "Pièce",
                "« mtp-q2_0.gguf » est une pièce faite pour un autre modèle : il ne s’ouvre pas seul."
            ),
        ]
    );
}

/// Léo avait mis 64 K et 8 K, puis ajouté la vision : tout revenait à 8 K et 4 K.
#[test]
fn les_reglages_d_un_llm_le_suivent_quand_sa_vision_change() {
    let banc = banc();
    let modele = gguf(&banc.modeles.join("LLMs"), "Deep-9B.Q6_K.gguf");
    let projecteur = gguf(&banc.modeles.join("vision"), "Deep-9B.mmproj-f16.gguf");
    let mut donnees = Donnees::default();
    let (seul, _) = banc
        .bibliotheque
        .ajouter(&mut donnees, &entree(&[("modelPath", &modele), ("projectorPath", "")]))
        .unwrap();
    let voulu = json!({ "contextSize": 65536, "maxOutputTokens": 8192, "gpuLayers": 999 });
    let config = json!({ "contextSize": 8192, "maxOutputTokens": 4096, "gpuLayers": 999 });
    Bibliotheque::retenir(&mut donnees, &json!({ (seul.id.clone()): voulu }), &config).unwrap();
    let avec = entree(&[("id", &seul.id), ("modelPath", &modele), ("projectorPath", &projecteur)]);
    let (voit, _) = banc.bibliotheque.ajouter(&mut donnees, &avec).unwrap();
    assert_ne!(voit.id, seul.id);
    assert_eq!(Bibliotheque::memoire(&donnees, &voit.id, &config), voulu);
    let choisie = Bibliotheque::config_choisie(&donnees, &voit, &config);
    assert_eq!(
        (&choisie["contextSize"], &choisie["maxOutputTokens"]),
        (&json!(65536), &json!(8192))
    );
}

/// Un dossier de modèles rempli à la main : les fichiers posés dans `LLMs`, les projecteurs dans `vision`.
#[test]
fn les_gguf_poses_tels_quels_sont_des_llm_les_morceaux_n_en_font_qu_un() {
    let banc = banc();
    let llms = banc.modeles.join("LLMs");
    let vision = banc.modeles.join("vision");
    let q6 = gguf(&llms, "Deep-9B.Q6_K.gguf");
    gguf(&llms, "Deep-9B.Q8_0.gguf");
    gguf(&llms, "Grand-UD-00001-of-00002.gguf");
    gguf(&llms, "Grand-UD-00002-of-00002.gguf");
    gguf(&llms, "Coupe-00001-of-00003.gguf");
    gguf(&llms, "Coupe-00003-of-00003.gguf");
    gguf(&llms, "Suite-00002-of-00002.gguf");
    gguf(&llms, "en-cours.gguf.part");
    let projecteur = gguf(&vision, "Deep-9B.mmproj-f16.gguf");
    gguf(&vision, "mmproj-F16.gguf");
    gguf(&llms.join("Rangé"), "r-00001-of-00002.gguf");
    gguf(&llms.join("Rangé"), "r-00002-of-00002.gguf");
    let trouves = banc.chercher(&Donnees::default());
    let vus: Vec<(&str, &str)> = trouves
        .detected
        .iter()
        .map(|llm| (llm.name.as_str(), llm.projector_path.as_str()))
        .collect();
    assert_eq!(
        vus,
        [
            ("Deep-9B.Q6_K", projecteur.as_str()),
            ("Deep-9B.Q8_0", projecteur.as_str()),
            ("Grand-UD", ""),
            ("Rangé", ""),
        ]
    );
    assert!(trouves.detected[2].model_path.ends_with("Grand-UD-00001-of-00002.gguf"));
    let erreurs: Vec<(&str, &str)> = trouves
        .errors
        .iter()
        .map(|erreur| (erreur.name.as_str(), erreur.error.as_str()))
        .collect();
    assert_eq!(
        erreurs,
        [
            ("Coupe", "Il manque le morceau 2 sur 3 de ce modèle."),
            ("Suite", "Il manque le morceau 1 sur 2 de ce modèle."),
        ]
    );
    // Celui que l'installeur a déjà mis dans la liste, sans projecteur, n'y est pas deux fois ; retiré, il ne revient pas.
    let mut donnees = Donnees::default();
    let (deja, _) = banc
        .bibliotheque
        .ajouter(&mut donnees, &entree(&[("modelPath", &q6), ("projectorPath", "")]))
        .unwrap();
    let absent = |donnees: &Donnees| !banc.chercher(donnees).detected.iter().any(|llm| llm.model_path == q6);
    assert!(absent(&donnees));
    banc.bibliotheque
        .retirer(&mut donnees, &json!(deja.id), &banc.familles)
        .unwrap();
    assert!(absent(&donnees));
}

#[test]
fn un_llm_ajoute_a_la_main_une_fois_ses_chemins_seuls_gardes_son_entete_verifiee() {
    let banc = banc();
    let dossier = banc.racine.join("External model");
    let modele = gguf(&dossier, "main.gguf");
    let projecteur = gguf(&dossier, "mmproj.gguf");
    let mut donnees = Donnees::default();
    let paire = entree(&[("modelPath", &modele), ("projectorPath", &projecteur)]);
    let (un, change) = banc.bibliotheque.ajouter(&mut donnees, &paire).unwrap();
    assert!(change);
    assert_eq!(un.name, "External model");
    let (encore, change) = banc.bibliotheque.ajouter(&mut donnees, &paire).unwrap();
    assert_eq!((encore.id.as_str(), change), (un.id.as_str(), false));
    let relu = banc.rouvrir(&donnees);
    assert_eq!(relu.models.len(), 1);
    assert_eq!(Bibliotheque::obtenir(&relu, &json!(un.id)).unwrap().model_path, modele);
    assert_eq!(
        Bibliotheque::ecrire(&relu)["models"][0],
        json!({ "modelPath": modele, "projectorPath": projecteur, "name": "External model" })
    );
    let refus = banc
        .bibliotheque
        .ajouter(
            &mut donnees,
            &entree(&[("modelPath", &projecteur), ("projectorPath", "")]),
        )
        .unwrap_err();
    assert_eq!(
        refus.texte(),
        "Un fichier mmproj est un projecteur, pas le modèle principal."
    );
    fs::write(&modele, "bad").unwrap();
    assert!(
        Bibliotheque::obtenir(&relu, &json!(un.id))
            .unwrap_err()
            .texte()
            .contains("GGUF")
    );
    let refus = banc
        .bibliotheque
        .ajouter(&mut donnees, &entree(&[("modelPath", "relatif.gguf")]))
        .unwrap_err();
    assert_eq!(refus.texte(), "Indiquez un chemin absolu vers le GGUF.");
}

#[test]
fn un_llm_retire_le_reste_ne_revient_pas_par_la_recherche_et_ses_fichiers_restent() {
    let banc = banc();
    let modele = gguf(&banc.modeles.join("A"), "main.gguf");
    let projecteur = gguf(&banc.modeles.join("A"), "mmproj.gguf");
    let autre = gguf(&banc.modeles.join("B"), "main.gguf");
    let mut donnees = Donnees::default();
    let paire = entree(&[("modelPath", &modele), ("projectorPath", &projecteur)]);
    let (un, _) = banc.bibliotheque.ajouter(&mut donnees, &paire).unwrap();
    banc.bibliotheque
        .retirer(&mut donnees, &json!(un.id), &banc.familles)
        .unwrap();
    let mut relu = banc.rouvrir(&donnees);
    assert_eq!(relu.models, []);
    let noms: Vec<String> = banc.chercher(&relu).detected.into_iter().map(|llm| llm.name).collect();
    assert_eq!(noms, ["B"]);
    assert_eq!(fs::read(&modele).unwrap(), ENTETE);
    banc.bibliotheque
        .ajouter(&mut relu, &entree(&[("modelPath", &autre)]))
        .unwrap();
    assert_eq!(
        banc.chercher(&relu).detected.len(),
        1,
        "un autre ajout garde les retraits"
    );
    banc.bibliotheque.ajouter(&mut relu, &paire).unwrap();
    assert_eq!(banc.chercher(&relu).detected.len(), 2);
    fs::remove_file(&modele).unwrap();
    banc.bibliotheque
        .retirer(&mut relu, &json!(un.id), &banc.familles)
        .unwrap();
    assert_eq!(relu.models.len(), 1, "un chemin disparu se retire encore");
    assert_eq!(
        banc.bibliotheque
            .retirer(&mut relu, &json!("../bad"), &banc.familles)
            .unwrap_err()
            .statut,
        400
    );
    assert_eq!(
        banc.bibliotheque
            .retirer(&mut relu, &json!("a".repeat(64)), &banc.familles)
            .unwrap_err()
            .statut,
        404
    );
}

#[test]
fn un_llm_trouve_et_pas_enregistre_se_retire_aussi() {
    let banc = banc();
    let a = gguf(&banc.modeles.join("A"), "main.gguf");
    let b = gguf(&banc.modeles.join("B"), "main.gguf");
    let mut donnees = Donnees::default();
    let trouve = banc
        .chercher(&donnees)
        .detected
        .into_iter()
        .find(|llm| llm.model_path == a)
        .unwrap();
    banc.bibliotheque
        .retirer(&mut donnees, &json!(trouve.id), &banc.familles)
        .unwrap();
    banc.bibliotheque
        .ajouter(&mut donnees, &entree(&[("modelPath", &b)]))
        .unwrap();
    let chemins: Vec<String> = donnees.models.iter().map(|llm| llm.model_path.clone()).collect();
    assert_eq!(chemins, std::slice::from_ref(&b));
    let trouves: Vec<String> = banc
        .chercher(&donnees)
        .detected
        .into_iter()
        .map(|llm| llm.model_path)
        .collect();
    assert_eq!(trouves, [b]);
}

#[test]
fn un_projecteur_mmproj_d_une_autre_extension_est_dit_et_pas_ignore() {
    let banc = banc();
    gguf(&banc.modeles.join("Broken pair"), "main.gguf");
    gguf(&banc.modeles.join("Broken pair"), "mmproj.bin");
    let trouves = banc.chercher(&Donnees::default());
    assert_eq!(trouves.detected.len(), 0);
    assert_eq!(trouves.errors.len(), 1);
    assert!(trouves.errors[0].error.contains("GGUF"));
}

#[test]
fn un_nom_choisi_reste_et_ne_change_ni_l_identite_ni_le_dossier() {
    let banc = banc();
    let modele = gguf(&banc.modeles.join("Folder"), "main.gguf");
    let mut donnees = Donnees::default();
    let (premier, _) = banc
        .bibliotheque
        .ajouter(
            &mut donnees,
            &entree(&[("modelPath", &modele), ("name", "Personal name")]),
        )
        .unwrap();
    assert_eq!(premier.name, "Personal name");
    let (second, _) = banc
        .bibliotheque
        .ajouter(
            &mut donnees,
            &entree(&[("id", &premier.id), ("modelPath", &modele), ("name", "Renamed")]),
        )
        .unwrap();
    assert_eq!(second.id, premier.id);
    let relu = banc.rouvrir(&donnees);
    assert_eq!(relu.models[0].name, "Renamed");
    assert_eq!(banc.chercher(&relu).detected[0].name, "Folder");
    for mauvais in ["", "   ", &"a".repeat(121)] {
        let refus = banc
            .bibliotheque
            .ajouter(
                &mut donnees,
                &entree(&[("id", &premier.id), ("modelPath", &modele), ("name", mauvais)]),
            )
            .unwrap_err();
        assert_eq!(refus.texte(), "Le nom doit contenir entre 1 et 120 caractères.");
    }
}

#[test]
fn changer_les_chemins_remplace_ce_llm_et_garde_les_autres() {
    let banc = banc();
    let a = gguf(&banc.modeles.join("A"), "main.gguf");
    let b = gguf(&banc.modeles.join("B"), "main.gguf");
    let c = gguf(&banc.modeles.join("C"), "main.gguf");
    let mut donnees = Donnees::default();
    let (un, _) = banc
        .bibliotheque
        .ajouter(&mut donnees, &entree(&[("modelPath", &a)]))
        .unwrap();
    let (deux, _) = banc
        .bibliotheque
        .ajouter(&mut donnees, &entree(&[("modelPath", &b)]))
        .unwrap();
    let (change, _) = banc
        .bibliotheque
        .ajouter(
            &mut donnees,
            &entree(&[("id", &un.id), ("modelPath", &c), ("name", "C custom")]),
        )
        .unwrap();
    assert_eq!(donnees.models.len(), 2);
    assert_eq!(
        Bibliotheque::obtenir(&donnees, &json!(change.id)).unwrap().name,
        "C custom"
    );
    assert_eq!(Bibliotheque::obtenir(&donnees, &json!(deux.id)).unwrap().model_path, b);
    assert_eq!(Bibliotheque::obtenir(&donnees, &json!(un.id)).unwrap_err().statut, 404);
    let refus = banc
        .bibliotheque
        .ajouter(
            &mut donnees,
            &entree(&[("id", &deux.id), ("modelPath", &c), ("name", "Duplicate")]),
        )
        .unwrap_err();
    assert_eq!(
        (refus.statut, refus.texte().as_str()),
        (409, "Ces chemins appartiennent déjà à un autre LLM.")
    );
}

#[test]
fn les_dossiers_des_composants_de_la_dictee_et_d_avant_ne_sont_jamais_des_llm() {
    let banc = banc();
    gguf(&banc.modeles.join("controlnet"), "union.gguf");
    gguf(&banc.modeles.join("audio_encoders"), "wav2vec2.gguf");
    gguf(&banc.modeles.join("dictation"), "Qwen3-ASR-1.7B-Q8_0.gguf");
    gguf(&banc.modeles.join("dictation"), "mmproj-Qwen3-ASR-1.7B-BF16.gguf");
    gguf(&banc.modeles.join("LLMs").join("Chat"), "main.gguf");
    let trouves = banc.chercher(&Donnees::default());
    let noms: Vec<String> = trouves.detected.into_iter().map(|llm| llm.name).collect();
    assert_eq!((noms, trouves.errors), (vec!["Chat".to_string()], vec![]));
}

#[test]
fn un_gguf_montre_par_l_utilisateur_est_ajoute_avec_le_projecteur_de_son_dossier() {
    let banc = banc();
    let dossier = banc.racine.join("Téléchargements");
    let modele = gguf(&dossier, "Qwen3.5-9B-Q4_K_M.gguf");
    let projecteur = gguf(&dossier, "mmproj-F16.gguf");
    let mut donnees = Donnees::default();
    let (llm, connu, change) = banc
        .bibliotheque
        .localiser(&mut donnees, &json!(modele), &banc.familles)
        .unwrap();
    assert_eq!((llm.name.as_str(), connu, change), ("Qwen3.5-9B-Q4_K_M", false, true));
    assert_eq!(llm.projector_path, projecteur);
    let (encore, connu, _) = banc
        .bibliotheque
        .localiser(&mut donnees, &json!(modele.to_uppercase()), &banc.familles)
        .unwrap_or_else(|_| {
            banc.bibliotheque
                .localiser(&mut donnees, &json!(modele), &banc.familles)
                .unwrap()
        });
    assert_eq!((encore.id, connu), (llm.id, true));
    let mauvais = gguf_avec(&dossier, "abime.gguf", b"rien");
    let refus = banc
        .bibliotheque
        .localiser(&mut donnees, &json!(mauvais), &banc.familles)
        .unwrap_err();
    assert_eq!(refus.texte(), "« abime.gguf » n’est pas un fichier GGUF lisible.");
}

#[test]
fn la_memoire_de_chaque_llm_les_valeurs_d_avant_figees_par_le_premier_reglage() {
    let config = json!({ "contextSize": 65536, "maxOutputTokens": 4096, "gpuLayers": 999 });
    let (a, b) = ("a".repeat(64), "b".repeat(64));
    let mut donnees = Donnees::default();
    assert_eq!(Bibliotheque::memoire(&donnees, &a, &config), memoire_de(&config));
    let (change, rendues) = Bibliotheque::retenir(
        &mut donnees,
        &json!({ &a: { "contextSize": 65536, "maxOutputTokens": 4096, "gpuLayers": 999 } }),
        &config,
    )
    .unwrap();
    assert!(!change, "les valeurs qu'il a déjà n'écrivent rien");
    assert_eq!(rendues[&a], config);
    let (change, _) = Bibliotheque::retenir(
        &mut donnees,
        &json!({ &a: { "contextSize": 32768, "gpuLayers": 20 } }),
        &config,
    )
    .unwrap();
    assert!(change);
    assert_eq!(
        Bibliotheque::memoire(&donnees, &a, &config),
        json!({ "contextSize": 32768, "maxOutputTokens": null, "gpuLayers": 20 })
    );
    // Un autre LLM garde ce qu'il avait, même si config.json change ensuite.
    let autre_config = json!({ "contextSize": 131072, "maxOutputTokens": 1024, "gpuLayers": 0 });
    assert_eq!(Bibliotheque::memoire(&donnees, &b, &autre_config), config);
    let relu = Bibliotheque {
        dossier: PathBuf::from("/m"),
        autres: Vec::new(),
    }
    .lire(Some(&Bibliotheque::ecrire(&donnees)))
    .unwrap();
    assert_eq!(relu.settings, donnees.settings);
    assert_eq!(relu.initial, donnees.initial);
    for (valeurs, texte) in [
        (
            json!({ "contextSize": 100, "gpuLayers": 0 }),
            "Le contexte doit être compris entre 32\u{202F}768 et 1\u{202F}048\u{202F}576 tokens.",
        ),
        (
            json!({ "contextSize": 16384, "gpuLayers": 0 }),
            "Le contexte doit être compris entre 32\u{202F}768 et 1\u{202F}048\u{202F}576 tokens.",
        ),
        (
            json!({ "contextSize": 65536, "maxOutputTokens": 40000, "gpuLayers": 0 }),
            "La sortie doit être comprise entre 128 tokens et le minimum du contexte et de 32 768 tokens.",
        ),
        (
            json!({ "contextSize": 32768, "gpuLayers": 1000 }),
            "Le nombre de couches GPU doit être compris entre 0 et 999.",
        ),
    ] {
        let refus = Bibliotheque::retenir(&mut donnees, &json!({ &a: valeurs }), &config).unwrap_err();
        assert_eq!(refus.texte(), texte);
    }
    assert_eq!(
        Bibliotheque::retenir(&mut donnees, &json!({ "court": {} }), &config)
            .unwrap_err()
            .texte(),
        "Identifiant de modèle invalide."
    );
}

/// La règle de tous les LLM : rien sous 32 K. Les valeurs gardées par une version d'avant y sont montées à la
/// lecture, le reste de chaque réglage est gardé ; un contexte plus grand ne bouge pas.
#[test]
fn un_contexte_garde_sous_le_minimum_est_monte_a_la_lecture() {
    let bibliotheque = Bibliotheque {
        dossier: PathBuf::from("/m"),
        autres: Vec::new(),
    };
    let (a, b) = ("a".repeat(64), "b".repeat(64));
    let lue = bibliotheque
        .lire(Some(&json!({
            "version": 1, "models": [],
            "settings": {
                &a: { "contextSize": 8192, "maxOutputTokens": 2048, "gpuLayers": 12 },
                &b: { "contextSize": 65536, "maxOutputTokens": 8192, "gpuLayers": 0 },
            },
            "initial": { "contextSize": 16384, "maxOutputTokens": 4096, "gpuLayers": 999 },
        })))
        .unwrap();
    assert_eq!(
        json!(lue.settings[&a]),
        json!({ "contextSize": 32768, "maxOutputTokens": 2048, "gpuLayers": 12 })
    );
    assert_eq!(
        json!(lue.settings[&b]),
        json!({ "contextSize": 65536, "maxOutputTokens": 8192, "gpuLayers": 0 })
    );
    assert_eq!(
        json!(lue.initial),
        json!({ "contextSize": 32768, "maxOutputTokens": 4096, "gpuLayers": 999 })
    );
    // config.json d'avant, lu pour un LLM jamais réglé.
    let ancien = json!({ "contextSize": 8192, "maxOutputTokens": 4096, "gpuLayers": 999 });
    assert_eq!(
        Bibliotheque::memoire(&Donnees::default(), &a, &ancien),
        json!({ "contextSize": 32768, "maxOutputTokens": 4096, "gpuLayers": 999 })
    );
}

#[test]
fn une_liste_illisible_est_refusee_et_des_reglages_abimes_gardent_le_reste() {
    let bibliotheque = Bibliotheque {
        dossier: PathBuf::from("/m"),
        autres: Vec::new(),
    };
    for abimee in [
        json!({ "version": 2, "models": [] }),
        json!({ "version": 1 }),
        json!({ "version": 1, "models": [], "excluded": ["x"] }),
    ] {
        assert_eq!(
            bibliotheque.lire(Some(&abimee)).unwrap_err().texte(),
            "Bibliothèque de modèles invalide."
        );
    }
    let lue = bibliotheque
        .lire(Some(
            &json!({ "version": 1, "models": [], "settings": { "x": {}, "b".repeat(64): 3, "c".repeat(64): {
                "contextSize": 65536, "maxOutputTokens": "beaucoup", "gpuLayers": 20, "mtp": "peut-être"
            } } }),
        ))
        .unwrap();
    assert_eq!(
        json!(lue.settings),
        json!({ "c".repeat(64): { "contextSize": 65536, "maxOutputTokens": null, "gpuLayers": 20 } })
    );
    assert_eq!(bibliotheque.lire(None).unwrap(), Donnees::default());
}

#[test]
fn un_chemin_d_une_installation_deplacee_se_retrouve_sous_ses_dossiers_d_aujourd_hui() {
    let banc = banc();
    let ici = gguf(&banc.modeles.join("LLMs").join("Qwen"), "q.gguf");
    let ancien = "D:\\Ancien\\Atelier\\models\\LLMs\\Qwen\\q.gguf";
    assert_eq!(PathBuf::from(relocaliser(ancien, &banc.racine)), PathBuf::from(&ici));
    assert_eq!(
        relocaliser("D:\\Ailleurs\\rien.gguf", &banc.racine),
        "D:\\Ailleurs\\rien.gguf"
    );
    let lue = banc
        .bibliotheque
        .lire(Some(
            &json!({ "version": 1, "models": [{ "modelPath": ancien, "projectorPath": "", "name": "Qwen" }] }),
        ))
        .unwrap();
    assert_eq!(PathBuf::from(&lue.models[0].model_path), PathBuf::from(&ici));
}

#[test]
fn l_identifiant_est_l_empreinte_des_deux_chemins_comme_avant() {
    // Calculé par l'ancien code : createHash('sha256').update(JSON.stringify(['/m/a.gguf', ''])).
    assert_eq!(
        identifiant("/m/a.gguf", ""),
        hex::encode(Sha256::digest(br#"["/m/a.gguf",""]"#))
    );
    if cfg!(windows) {
        assert_eq!(identifiant("C:\\M\\A.gguf", ""), identifiant("c:\\m\\a.gguf", ""));
    }
}

#[test]
fn l_ordre_des_noms_est_celui_de_locale_compare() {
    // L'ordre donné par l'ancien code (Node, `localeCompare`).
    let attendu = [
        "_x",
        ".x",
        "10",
        "2",
        "a",
        "A",
        "a b",
        "a_b",
        "a-b",
        "ab",
        "b",
        "ete",
        "Ete",
        "été",
        "Été",
        "Qwen3-4B",
        "Qwen3.5-9B",
    ];
    let mut noms = attendu.to_vec();
    noms.reverse();
    noms.sort_by(|un, autre| comparer_noms(un, autre));
    assert_eq!(noms, attendu);
}

#[test]
fn le_nom_du_llm_en_usage_vient_de_sa_ligne_puis_de_son_fichier_jamais_d_un_dossier() {
    use crate::gguf::lecteur::fabrique::paire_texte;
    use crate::gguf::nature::essais::avec;
    let banc = banc();
    let llms = banc.modeles.join("LLMs");
    let pose = gguf(&llms, "Qwen4-35B-A3B-Q4_K_M-00001-of-00002.gguf");
    // Pas de ligne : son fichier, sans son morceau.
    assert_eq!(nom_en_usage(&[], &pose, ""), "Qwen4-35B-A3B-Q4_K_M");
    assert_eq!(nom_en_usage(&[], "", ""), "");
    // Une ligne du même fichier, avec un autre projecteur ; celle de la même paire passe d'abord.
    let ligne = |projecteur: &str, name: &str| profil(pose.clone(), projecteur.into(), name.into());
    let liste = [ligne("a.gguf", "Le mien"), ligne("b.gguf", "L’autre")];
    assert_eq!(nom_en_usage(&liste, &pose, ""), "Le mien");
    assert_eq!(nom_en_usage(&liste, &pose, "b.gguf"), "L’autre");
    // Un fichier au nom de tout le monde : son en-tête, quand il en dit plus.
    let dit = |fichier: &str, nom: &str| {
        let paires = [
            paire_texte("general.architecture", "essai"),
            paire_texte("general.name", nom),
        ];
        gguf_avec(&llms, fichier, &avec(&paires, "token_embd.weight"))
    };
    assert_eq!(nom_du_modele(&dit("unsloth.Q4_K_M.gguf", "Mistral 7B")), "Mistral 7B");
    assert_eq!(nom_du_modele(&dit("ggml-model-q4_0.gguf", "model")), "ggml-model-q4_0");
    assert_eq!(
        nom_du_modele(&dit("NemoChonk-IQ3_XXS.gguf", "Hf_Nano_Src")),
        "NemoChonk-IQ3_XXS"
    );
}

#[test]
fn un_llm_ajoute_sans_nom_ne_prend_pas_celui_d_un_dossier_partage() {
    let banc = banc();
    let llms = banc.modeles.join("LLMs");
    let nom = |chemin: &str| {
        let entree = entree(&[("modelPath", chemin), ("projectorPath", "")]);
        let ajoute = banc.bibliotheque.ajouter(&mut Donnees::default(), &entree).unwrap();
        ajoute.0.name
    };
    assert_eq!(nom(&gguf(&llms.join("Mon modèle"), "text.gguf")), "Mon modèle");
    // Le dossier où les LLM sont cherchés, ou un dossier de plusieurs : aucun n'est à lui.
    assert_eq!(nom(&gguf(&llms, "Qwen4.gguf")), "Qwen4");
    let lot = banc.racine.join("Lot");
    gguf_avec(&lot, "Autre.gguf", &modele("qwen3", 64));
    assert_eq!(nom(&gguf_avec(&lot, "Gemma.gguf", &modele("gemma", 64))), "Gemma");
}

#[test]
fn le_llm_en_usage_n_est_dans_la_liste_qu_une_fois() {
    let banc = banc();
    let llms = banc.modeles.join("LLMs");
    let pose = gguf_avec(&llms, "Pose-Q4_K_M.gguf", &modele("qwen3", 64));
    let sien = gguf_avec(&banc.modeles.join("vision"), "mmproj-Pose.gguf", &projecteur(64, 2));
    let range = gguf_avec(&llms.join("Range"), "text.gguf", &modele("qwen3", 32));
    gguf_avec(&llms.join("Range"), "mmproj.gguf", &projecteur(32, 2));
    let vus = |donnees: &Donnees, fichier: &str| -> Vec<(String, String)> {
        let trouves = banc.chercher(donnees).detected;
        let du_fichier = trouves.into_iter().filter(|llm| llm.model_path == fichier);
        du_fichier.map(|llm| (llm.id, llm.projector_path)).collect()
    };
    // Personne ne s'en sert : la recherche leur donne leur projecteur.
    assert_eq!(
        vus(&Donnees::default(), &pose),
        [(identifiant(&pose, &sien), sien.clone())]
    );
    for fichier in [&pose, &range] {
        // En usage sans projecteur : il reste ainsi, une fois.
        let mut donnees = Donnees {
            en_usage: (fichier.clone(), String::new()),
            ..Donnees::default()
        };
        assert_eq!(vus(&donnees, fichier), [(identifiant(fichier, ""), String::new())]);
        // Son projecteur n'est plus là : le bon est proposé.
        donnees.en_usage.1 = "disparu.gguf".into();
        assert_ne!(vus(&donnees, fichier)[0].1, "");
        // Enregistré avec un autre : pas une seconde ligne.
        donnees.models = vec![profil(fichier.clone(), String::new(), "Le mien".into())];
        donnees.en_usage = Default::default();
        assert_eq!(vus(&donnees, fichier), []);
        // Retiré pendant qu'il sert : il ne revient pas avec ce projecteur.
        donnees.models.clear();
        donnees.en_usage = (fichier.clone(), String::new());
        let id = json!(identifiant(fichier, ""));
        banc.bibliotheque.retirer(&mut donnees, &id, &banc.familles).unwrap();
        assert_eq!(vus(&donnees, fichier), []);
    }
}
