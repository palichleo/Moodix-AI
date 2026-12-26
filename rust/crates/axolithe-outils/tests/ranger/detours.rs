//! Un dossier devient un lien pendant que la question est à l'écran : ce qui a été accepté ne vaut que là où le chemin menait
//! alors. Chaque outil le regarde de nouveau juste avant d'agir.

use axolithe_outils::Lieu;
use serde_json::json;

use super::*;

/// Accepte la première demande, une fois `d` remplacé par un lien vers `vers` ; refuse ensuite.
struct Detourne {
    d: PathBuf,
    vers: PathBuf,
    demandes: Mutex<Vec<Demande>>,
}

impl Accord for Detourne {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        let mut demandes = self.demandes.lock().unwrap();
        demandes.push(demande.clone());
        let premiere = demandes.len() == 1;
        if premiere {
            if fs::symlink_metadata(&self.d).unwrap().is_symlink() {
                fs::remove_dir(&self.d).or_else(|_| fs::remove_file(&self.d)).unwrap();
            } else {
                fs::remove_dir_all(&self.d).unwrap();
            }
            joindre(&self.vers, &self.d);
        }
        Box::pin(async move { premiere })
    }
}

/// L'appel fait pendant que `travail/d` devient un lien vers `ailleurs/<vers>` : ce que le modèle lit, et où chaque demande
/// situait son geste.
async fn detourner(monde: &Monde, vers: &str, outil: &str, arguments: Value) -> (String, Vec<Lieu>) {
    let (dit, demandes) = demandes_d_un_detour(monde, vers, outil, arguments).await;
    (dit, demandes.iter().map(|une| une.lieu).collect())
}

async fn demandes_d_un_detour(monde: &Monde, vers: &str, outil: &str, arguments: Value) -> (String, Vec<Demande>) {
    let accord = Detourne {
        d: monde.a("d"),
        vers: monde.ailleurs(vers),
        demandes: Mutex::default(),
    };
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord: &accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: Some(Arc::new(monde.temoin.clone())),
    };
    let sortie = monde
        .boite()
        .appeler(outil, &arguments.to_string(), &contexte)
        .await
        .unwrap();
    let demandes = std::mem::take(&mut *accord.demandes.lock().unwrap());
    (sortie.rendu.en_texte(), demandes)
}

/// La question nomme l'endroit où le geste se fera, pas le lien qui y mène ; reposée après un détour, elle ne redit pas la première.
#[tokio::test]
async fn la_demande_dit_ou_mene_un_lien() {
    for (outil, arguments) in [
        ("write", json!({"path": "d/a.txt", "content": "neuf"})),
        (
            "edit",
            json!({"path": "d/a.txt", "oldString": "un", "newString": "neuf"}),
        ),
        ("read", json!({"path": "d/a.txt"})),
        ("shell", json!({"command": "echo x > neuf.txt", "workdir": "d"})),
    ] {
        let monde = Monde::new(&[]);
        for dossier in ["vu", "prive"] {
            fs::create_dir(monde.ailleurs(dossier)).unwrap();
            fs::write(monde.ailleurs(dossier).join("a.txt"), "un").unwrap();
        }
        joindre(&monde.ailleurs("vu"), &monde.a("d"));
        let (_, demandes) = demandes_d_un_detour(&monde, "prive", outil, arguments).await;
        let dits: Vec<&str> = demandes.iter().map(|une| une.detail.as_str()).collect();
        assert!(
            dits.len() == 2 && dits[0].contains("/ailleurs/vu") && dits[1].contains("/ailleurs/prive"),
            "{outil} : {dits:?}"
        );
    }
}

#[tokio::test]
async fn une_ecriture_acceptee_ne_suit_pas_un_lien_mis_depuis() {
    for (outil, arguments) in [
        ("write", json!({"path": "d/a.txt", "content": "neuf"})),
        (
            "edit",
            json!({"path": "d/a.txt", "oldString": "un", "newString": "neuf"}),
        ),
    ] {
        let monde = Monde::new(&[("d/a.txt", b"un")]);
        fs::write(monde.ailleurs("a.txt"), "un").unwrap();
        let (dit, lieux) = detourner(&monde, "", outil, arguments).await;
        assert_eq!(fs::read(monde.ailleurs("a.txt")).unwrap(), b"un", "{outil} : {dit}");
        assert_eq!(lieux, [Lieu::Dedans, Lieu::Dehors], "{outil}");
        assert!(dit.starts_with("Error: the user did not allow this"), "{dit}");
    }
}

/// Accepté pour un dossier du dehors, pas pour un autre.
#[tokio::test]
async fn une_lecture_acceptee_ne_suit_pas_un_lien_change_depuis() {
    for (outil, arguments) in [
        ("read", json!({"path": "d/a.txt"})),
        ("read", json!({"path": "d"})),
        ("glob", json!({"pattern": "*", "path": "d"})),
        ("grep", json!({"pattern": ".", "path": "d"})),
    ] {
        let monde = Monde::new(&[]);
        for (dossier, contenu) in [("vu", "vu"), ("prive", "prive")] {
            fs::create_dir(monde.ailleurs(dossier)).unwrap();
            fs::write(monde.ailleurs(dossier).join("a.txt"), contenu).unwrap();
        }
        joindre(&monde.ailleurs("vu"), &monde.a("d"));
        let (dit, lieux) = detourner(&monde, "prive", outil, arguments).await;
        assert_eq!(lieux, [Lieu::Dehors, Lieu::Dehors], "{outil} : {dit}");
        assert!(dit.starts_with("Error: the user did not allow this"), "{dit}");
    }
}

#[tokio::test]
async fn une_commande_acceptee_ne_se_lance_pas_dans_un_dossier_detourne() {
    let monde = Monde::new(&[("d/a.txt", b"un")]);
    let (dit, lieux) = detourner(
        &monde,
        "",
        "shell",
        json!({"command": "echo x > neuf.txt", "workdir": "d"}),
    )
    .await;
    assert!(!monde.ailleurs("neuf.txt").exists(), "{dit}");
    assert_eq!(lieux, [Lieu::Dedans, Lieu::Dehors]);
}

/// Dans une liste, seul ce qui passe par là ne se fait pas : le reste était accepté.
#[tokio::test]
async fn un_deplacement_accepte_ne_suit_pas_un_lien_mis_depuis() {
    let monde = Monde::new(&[("d/x.txt", b"x"), ("a.txt", b"a"), ("b.txt", b"b")]);
    fs::write(monde.ailleurs("x.txt"), "au dehors").unwrap();
    let moves = json!({"moves": [
        {"from": "a.txt", "to": "d/sous/a.txt"},
        {"from": "d/x.txt", "to": "x.txt"},
        {"from": "b.txt", "to": "e/b.txt"},
    ]});
    let (dit, lieux) = detourner(&monde, "", "move", moves).await;
    assert_eq!(lieux, [Lieu::Dedans]);
    assert!(
        dit.starts_with("Moved 1 of 3. Skipped 2:\n- a.txt -> d/sous/a.txt: the user did not allow this"),
        "{dit}"
    );
    assert!(!monde.ailleurs("sous").exists());
    assert_eq!(fs::read(monde.ailleurs("x.txt")).unwrap(), b"au dehors");
    assert_eq!(monde.lire("a.txt").unwrap(), b"a");
    assert_eq!(monde.lire("e/b.txt").unwrap(), b"b");
}
