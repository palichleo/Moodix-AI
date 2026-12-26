use std::fs;
use std::sync::Mutex;

use super::*;
use crate::accord::Accord;
use crate::workspace::Lieu;

/// Un lecteur qui retient ce qu'on lui confie, et un utilisateur qui retient ce qu'on lui demande.
#[derive(Default)]
struct Temoin {
    service: Option<String>,
    refuse: bool,
    /// L'utilisateur arrête la réponse juste avant la recherche des fichiers.
    arrete: Option<Annulation>,
    /// Ce qui arrive aux fichiers pendant qu'une question est à l'écran.
    pendant: Option<Box<dyn Fn() + Send + Sync>>,
    confiees: Mutex<Vec<Neuve>>,
    demandes: Mutex<Vec<(Genre, Lieu)>>,
}

impl Lecteur for Temoin {
    fn service(&self) -> BoxFuture<'_, Result<Option<String>, Probleme>> {
        if let Some(annulation) = &self.arrete {
            annulation.annuler();
        }
        Box::pin(async { Ok(self.service.clone()) })
    }
    fn commencer(&self, neuve: Neuve) -> BoxFuture<'_, Result<u32, Probleme>> {
        self.confiees.lock().unwrap().push(neuve);
        Box::pin(async { Ok(1) })
    }
}

impl Accord for Temoin {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        self.demandes.lock().unwrap().push((demande.genre, demande.lieu));
        if let Some(pendant) = &self.pendant {
            pendant();
        }
        Box::pin(async { !self.refuse })
    }
}

fn dossier(fichiers: &[&str]) -> axolithe_essais::Dossier {
    let temp = axolithe_essais::dossier().unwrap();
    for nom in fichiers {
        let chemin = temp.path().join(nom);
        fs::create_dir_all(chemin.parent().unwrap()).unwrap();
        fs::write(chemin, "du texte").unwrap();
    }
    temp
}

async fn poser(workspace: Workspace, temoin: &Arc<Temoin>, arguments: Value) -> Result<String, Echec> {
    let outil = ChaqueFichier::new(Arc::new(workspace), temoin.clone());
    let annulation = temoin.arrete.clone().unwrap_or_default();
    let contexte = Contexte {
        accord: &**temoin,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    outil.executer(&arguments, &contexte).await.map(Rendu::en_texte)
}

/// Les fichiers que `voulus` donne, tels que `glob` les nommerait.
async fn pris(temp: &axolithe_essais::Dossier, voulus: Value) -> Vec<String> {
    let temoin = Arc::<Temoin>::default();
    let workspace = Workspace::dossier(temp.path()).unwrap();
    let nommer = workspace.clone();
    let arguments = json!({ "files": voulus, "question": "q" });
    if poser(workspace, &temoin, arguments).await.is_err() {
        return Vec::new();
    }
    assert!(
        temoin.demandes.lock().unwrap().is_empty(),
        "rien ne se demande dans le Workspace"
    );
    let neuve = temoin.confiees.lock().unwrap().pop().unwrap();
    neuve
        .fichiers
        .iter()
        .map(|(chemin, _)| nommer.afficher(chemin))
        .collect()
}

#[tokio::test]
async fn un_fichier_un_dossier_et_un_motif_donnent_chacun_une_fois_les_memes_fichiers_que_glob() {
    let temp = dossier(&[
        "a.txt",
        "f/b.txt",
        "f/[2024] c.txt",
        "f/g/d.md",
        "f/.cache/e.txt",
        "f/ignore.log",
    ]);
    fs::write(temp.path().join(".gitignore"), "*.log\n").unwrap();
    assert_eq!(
        pris(&temp, json!(["f"])).await,
        ["f/[2024] c.txt", "f/b.txt", "f/g/d.md"]
    );
    assert_eq!(pris(&temp, json!(["f/*.txt"])).await, ["f/[2024] c.txt", "f/b.txt"]);
    assert_eq!(
        pris(&temp, json!(["*.txt"])).await,
        ["a.txt", "f/[2024] c.txt", "f/b.txt"]
    );
    assert_eq!(
        pris(&temp, json!(["f\\**\\*.md", "f/g", "a.txt"])).await,
        ["f/g/d.md", "a.txt"]
    );
    assert_eq!(pris(&temp, json!(["f/[2024] c.txt"])).await, ["f/[2024] c.txt"]);
    assert_eq!(pris(&temp, json!(["f/.cache/*"])).await, ["f/.cache/e.txt"]);
    assert!(pris(&temp, json!(["*.pdf"])).await.is_empty());
}

#[tokio::test]
async fn ce_qui_ne_se_lit_pas_est_ecarte_et_dit() {
    let temp = dossier(&["f/a.txt", "f/cles.json"]);
    fs::write(temp.path().join("f/photo.jpg"), b"\xFF\xD8\xFF\xE0\0\x10JFIF\0").unwrap();
    fs::write(temp.path().join("f/z.bin"), [0u8; 64]).unwrap();
    let secrets = [temp.path().canonicalize().unwrap().join("f/cles.json")];
    let workspace = Workspace::dossier(temp.path()).unwrap().avec_secrets(&secrets);
    let temoin = Arc::<Temoin>::default();
    let arguments =
        json!({ "files": ["f", "absent.txt"], "question": " q ", "columns": [" total", "", "total", "jour"] });
    let lu = poser(workspace, &temoin, arguments).await.unwrap();
    assert!(lu.starts_with("Reading 1 has started: 1 files"), "{lu}");
    assert!(
        lu.contains("4 files cannot be read and are set aside:\n- f/cles.json: Access denied"),
        "{lu}"
    );
    assert!(lu.contains("- f/photo.jpg: It is an image: only text is read\n- f/z.bin: Cannot read binary file\n"));
    assert!(lu.ends_with("- absent.txt: File not found"), "{lu}");
    let neuve = temoin.confiees.lock().unwrap().pop().unwrap();
    assert_eq!(
        (neuve.question.as_str(), neuve.colonnes),
        ("q", vec!["total".to_string(), "jour".into()])
    );
    assert!(neuve.dossier.ends_with("f") && neuve.racine.is_some());
}

#[tokio::test]
async fn arretee_pendant_la_recherche_la_lecture_ne_commence_pas() {
    let temp = dossier(&["a.txt", "b.txt"]);
    let temoin = Arc::new(Temoin {
        arrete: Some(Annulation::new()),
        ..Temoin::default()
    });
    let workspace = Workspace::dossier(temp.path()).unwrap();
    let arguments = json!({ "files": ["a.txt", "b.txt"], "question": "q" });
    assert!(poser(workspace, &temoin, arguments).await.is_err());
    assert!(temoin.confiees.lock().unwrap().is_empty());
}

/// Un modèle en ligne : une seule question, qui dit combien, même hors du Workspace ; refusée, rien ne commence. Un modèle de
/// la maison : seulement celle que `read` poserait.
#[tokio::test]
async fn des_fichiers_qui_partent_en_ligne_se_demandent_une_seule_fois() {
    let temp = dossier(&["dedans/x.txt", "ailleurs/a.txt", "ailleurs/b.txt"]);
    let demandees = async |service: Option<&str>, refuse, fichiers: Value| {
        let temoin = Arc::new(Temoin {
            service: service.map(str::to_string),
            refuse,
            ..Temoin::default()
        });
        let workspace = Workspace::dossier(&temp.path().join("dedans")).unwrap();
        let rendu = poser(workspace, &temoin, json!({ "files": fichiers, "question": "q" })).await;
        let commencees = temoin.confiees.lock().unwrap().len();
        assert_eq!((rendu.is_ok(), commencees), (!refuse, usize::from(!refuse)));
        temoin.demandes.lock().unwrap().clone()
    };
    let envoi = |fichiers| Genre::Envoi { fichiers };
    assert_eq!(
        demandees(Some("claude"), false, json!(["x.txt"])).await,
        [(envoi(1), Lieu::Dedans)]
    );
    let dehors = json!(["../ailleurs", "../ailleurs/*.txt"]);
    assert_eq!(
        demandees(Some("claude"), false, dehors.clone()).await,
        [(envoi(2), Lieu::Dehors)]
    );
    assert_eq!(
        demandees(Some("claude"), true, dehors.clone()).await,
        [(envoi(2), Lieu::Dehors)]
    );
    assert_eq!(
        demandees(None, false, dehors.clone()).await,
        [(Genre::Lecture, Lieu::Dehors)]
    );
    assert_eq!(demandees(None, true, dehors).await, [(Genre::Lecture, Lieu::Dehors)]);
    // Un serveur du réseau n'est pas joint avant qu'on l'ait permis.
    if cfg!(windows) {
        let reseau = demandees(Some("claude"), true, json!([r"\\serveur\partage\*.txt"])).await;
        assert_eq!(reseau, [(Genre::Lecture, Lieu::Reseau)]);
    }
}

/// Un dossier devenu un lien pendant la question se redemande, là où il mène.
#[tokio::test]
async fn un_dossier_detourne_pendant_la_question_se_redemande() {
    for (service, genre) in [
        (None, Genre::Lecture),
        (Some("claude".to_string()), Genre::Envoi { fichiers: 1 }),
    ] {
        let temp = dossier(&["dedans/a.txt", "vu/b.txt", "prive/b.txt"]);
        let (vu, prive) = (temp.path().join("vu"), temp.path().join("prive"));
        let temoin = Arc::new(Temoin {
            service,
            pendant: Some(Box::new(move || {
                if fs::symlink_metadata(&vu).unwrap().is_symlink() {
                    return;
                }
                fs::remove_dir_all(&vu).unwrap();
                #[cfg(unix)]
                std::os::unix::fs::symlink(&prive, &vu).unwrap();
                #[cfg(windows)]
                {
                    let mut lier = std::process::Command::new("cmd");
                    let fait = lier.args(["/C", "mklink", "/J"]).arg(&vu).arg(&prive).output();
                    assert!(fait.unwrap().status.success());
                }
            })),
            ..Temoin::default()
        });
        let workspace = Workspace::dossier(&temp.path().join("dedans")).unwrap();
        poser(workspace, &temoin, json!({ "files": ["../vu"], "question": "q" }))
            .await
            .unwrap();
        assert_eq!(*temoin.demandes.lock().unwrap(), [(genre, Lieu::Dehors); 2]);
    }
}

#[tokio::test]
async fn le_texte_d_un_fichier_ou_pourquoi_il_n_en_a_pas() {
    let temp = dossier(&["w/a.txt", "w/vide.txt", "dehors/b.txt"]);
    fs::write(temp.path().join("w/vide.txt"), " \n").unwrap();
    let racine = temp.path().canonicalize().unwrap().join("w");
    let lire = async |nom: &str| {
        let lu = texte_de(&temp.path().join("w").join(nom), Some(&racine), &[], &Annulation::new()).await;
        lu.map(|(texte, manque)| (texte.to_string(), manque.au_modele))
            .map_err(|raison| (raison.au_modele, raison.a_l_utilisateur))
    };
    assert_eq!(lire("a.txt").await, Ok(("du texte".into(), String::new())));
    assert_eq!(
        lire("vide.txt").await,
        Err(("It has no text".into(), "Aucun texte".into()))
    );
    assert_eq!(
        lire("parti.txt").await,
        Err(("File not found".into(), "Fichier introuvable".into()))
    );
}

/// Tout ce qui empêche de lire un document se dit au modèle, en détail, et à l'utilisateur, en quelques mots.
#[test]
fn chaque_refus_a_ses_deux_langues() {
    use document::Refus;
    let dit = || "why".to_string();
    let refus = [
        (Refus::Annule, "Pas encore lu"),
        (Refus::Abime(dit()), "Fichier abîmé"),
        (Refus::TropGros(dit()), "Trop gros pour être lu"),
        (Refus::Illisible(dit()), "Le fichier ne s’ouvre pas"),
        (Refus::Protege(dit()), "Protégé par un mot de passe"),
        (
            Refus::Ancien(dit(), ".docx".into()),
            "Format qu’Axolithe ne lit pas : enregistrez-le en .docx",
        ),
    ];
    for (refus, voulu) in refus {
        let raison = refus.raison("a.doc");
        assert_eq!(raison.au_modele, refus.dit("a.doc"));
        assert_eq!(raison.a_l_utilisateur, voulu);
    }
}

#[test]
fn le_dossier_commun_contient_tout() {
    let commun = |chemins: &[&str]| commun(chemins.iter().map(Path::new));
    assert_eq!(commun(&["/w/a/1.txt", "/w/a/b/2.txt"]), Path::new("/w/a"));
    assert_eq!(commun(&["/w/a/1.txt", "/w/ab/2.txt"]), Path::new("/w"));
}
