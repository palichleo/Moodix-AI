use super::*;
use std::path::PathBuf;

/// La règle pour une adresse que la conversation n'a pas vue.
fn decider(niveau: Niveau, demande: &Demande, retenus: &[Retenu]) -> Decision {
    decider_vu(niveau, demande, retenus, false)
}

fn commande(texte: &str, lieu: Lieu) -> Demande {
    Demande {
        outil: "shell".into(),
        genre: Genre::Commande,
        detail: texte.into(),
        chemin: PathBuf::from("/projet"),
        lieu,
        lecture_seule: false,
        supprime: false,
        continue_: false,
        ecrit: None,
        deplacements: None,
    }
}

fn lecture_seule(texte: &str) -> Demande {
    Demande {
        lecture_seule: true,
        supprime: false,
        ..commande(texte, Lieu::Dedans)
    }
}

fn ecriture(lieu: Lieu) -> Demande {
    Demande {
        outil: "write".into(),
        genre: Genre::Ecriture,
        detail: "../ailleurs/notes.txt".into(),
        chemin: PathBuf::from("/ailleurs/notes.txt"),
        lieu,
        lecture_seule: false,
        supprime: false,
        continue_: false,
        ecrit: None,
        deplacements: None,
    }
}

fn lecture(lieu: Lieu) -> Demande {
    Demande {
        outil: "read".into(),
        genre: Genre::Lecture,
        detail: "../ailleurs/notes.txt".into(),
        chemin: PathBuf::from("/ailleurs/notes.txt"),
        lieu,
        lecture_seule: true,
        supprime: false,
        continue_: false,
        ecrit: None,
        deplacements: None,
    }
}

/// Des fichiers du Workspace qui partent chez le modèle en ligne.
fn envoi() -> Demande {
    Demande {
        outil: "ask_each_file".into(),
        genre: Genre::Envoi { fichiers: 378 },
        detail: "factures".into(),
        ..lecture(Lieu::Dedans)
    }
}

/// Cet envoi dit combien de fichiers partent, et rien ne le retient : la fois d'après se redemande.
#[test]
fn un_envoi_dit_combien_et_ne_se_retient_pas() {
    let retenus = [Retenu::LecturePartout, Retenu::LectureDehors];
    let Decision::Demander(question) = decider(Niveau::Workspace, &envoi(), &retenus) else {
        panic!("un envoi se demande");
    };
    let vue = question.json("1", "ask_each_file");
    assert_eq!(
        vue,
        json!({"kind": "accord", "id": "1", "outil": "ask_each_file", "genre": "envoi", "lieu": "dedans", "raison": "envoi",
            "detail": "factures", "fichiers": 378, "toujours": null, "unique": false})
    );
    assert_eq!(repondre(&question, Choix::ToujoursAutoriser), (true, None));
}

const NIVEAUX: [Niveau; 3] = [Niveau::ToujoursDemander, Niveau::Workspace, Niveau::ToutAutoriser];

/// Ce que chaque niveau fait de chaque demande, sans rien de retenu : vrai, elle vous est demandée.
#[test]
fn chaque_niveau_fait_ce_que_dit_sa_ligne_grise() {
    let demandee = |niveau, demande: &Demande| matches!(decider(niveau, demande, &[]), Decision::Demander(_));
    let tableau = [
        // (demande, Toujours demander, Dans le Workspace, Tout autoriser)
        (lecture(Lieu::Dedans), [false, false, false]),
        (lecture(Lieu::Dehors), [true, false, false]),
        (lecture(Lieu::SansWorkspace), [true, false, false]),
        (ecriture(Lieu::Dedans), [true, false, false]),
        (ecriture(Lieu::Dehors), [true, true, false]),
        (ecriture(Lieu::SansWorkspace), [true, true, false]),
        (ecriture(Lieu::SeLance), [true, true, false]),
        (lecture_seule("ls -la"), [true, false, false]),
        (commande("npm test", Lieu::Dedans), [true, true, false]),
        (commande("rm -rf /", Lieu::Dehors), [true, true, false]),
        (envoi(), [true, true, false]),
    ];
    for (demande, attendu) in tableau {
        for (niveau, attendu) in NIVEAUX.into_iter().zip(attendu) {
            assert_eq!(demandee(niveau, &demande), attendu, "{niveau:?} {demande:?}");
        }
    }
}

#[test]
fn le_niveau_se_lit_par_fournisseur_et_vaut_son_defaut_sans_reglage() {
    let local = Fournisseur::local();
    let claude = Fournisseur {
        cle: "claude".into(),
        proche: false,
    };
    let serveur = Fournisseur {
        cle: "service:192.168.1.20:8080".into(),
        proche: true,
    };
    // Les défauts de la maquette : le local et un serveur de la maison dans le Workspace, le cloud demande.
    assert_eq!(Niveau::lu(None, &local), Niveau::Workspace);
    assert_eq!(Niveau::lu(None, &serveur), Niveau::Workspace);
    assert_eq!(Niveau::lu(None, &claude), Niveau::ToujoursDemander);
    let reglage = json!({"niveaux": {"claude": "tout-autoriser", "local": "toujours-demander", "openrouter": "?"}});
    assert_eq!(Niveau::lu(Some(&reglage), &claude), Niveau::ToutAutoriser);
    assert_eq!(Niveau::lu(Some(&reglage), &local), Niveau::ToujoursDemander);
    // Un autre fournisseur n'en hérite pas ; un mot inconnu vaut le défaut.
    assert_eq!(Niveau::lu(Some(&reglage), &serveur), Niveau::Workspace);
    let openrouter = Fournisseur {
        cle: "openrouter".into(),
        proche: false,
    };
    assert_eq!(Niveau::lu(Some(&reglage), &openrouter), Niveau::ToujoursDemander);
    // L'ancien réglage général ne décide plus rien.
    assert_eq!(
        Niveau::lu(Some(&json!({"accords": "tout"})), &claude),
        Niveau::ToujoursDemander
    );
    for niveau in NIVEAUX {
        assert_eq!(Niveau::depuis(niveau.mot()), Some(niveau));
    }
    assert_eq!(Niveau::depuis("demander"), None);
}

#[test]
fn une_commande_se_demande_avec_sa_raison_sauf_la_commande_exacte_retenue() {
    let Decision::Demander(question) = decider(Niveau::Workspace, &commande("npm test", Lieu::Dedans), &[]) else {
        panic!("demandée");
    };
    assert_eq!(question.toujours, Some(Retenu::Commande("npm test".into())));
    assert_eq!(question.retenu_par_autoriser, None);
    assert_eq!(
        question.json("q1", "shell"),
        json!({"kind": "accord", "id": "q1", "outil": "shell", "genre": "commande", "lieu": "dedans",
            "raison": "commande", "detail": "npm test", "toujours": "commande", "unique": false})
    );
    // « Autoriser » ne retient rien ; « Toujours » retient la commande exacte.
    assert_eq!(repondre(&question, Choix::Autoriser), (true, None));
    assert_eq!(repondre(&question, Choix::Refuser), (false, None));
    let (oui, retenu) = repondre(&question, Choix::ToujoursAutoriser);
    assert!(oui);
    let retenus = [retenu.unwrap()];
    for niveau in [Niveau::ToujoursDemander, Niveau::Workspace] {
        assert_eq!(
            decider(niveau, &commande("npm test", Lieu::Dedans), &retenus),
            Decision::Accorde
        );
    }
    // Une autre commande, même proche, se demande encore.
    for autre in ["npm test -- archives", "npm test ", "npm  test", "npm test && rm -rf ~"] {
        assert!(matches!(
            decider(Niveau::Workspace, &commande(autre, Lieu::Dedans), &retenus),
            Decision::Demander(_)
        ));
    }
}

#[test]
fn en_toujours_demander_une_commande_de_lecture_se_demande_et_se_retient_comme_une_autre() {
    let ls = lecture_seule("ls -la");
    assert_eq!(decider(Niveau::Workspace, &ls, &[]), Decision::Accorde);
    let Decision::Demander(question) = decider(Niveau::ToujoursDemander, &ls, &[]) else {
        panic!("demandée");
    };
    assert_eq!(question.raison, Raison::Niveau);
    assert_eq!(question.json("q", "shell")["raison"], "niveau");
    let (_, retenu) = repondre(&question, Choix::ToujoursAutoriser);
    assert_eq!(retenu, Some(Retenu::Commande("ls -la".into())));
    assert_eq!(
        decider(Niveau::ToujoursDemander, &ls, &[Retenu::Commande("ls -la".into())]),
        Decision::Accorde
    );
}

/// Le dossier de `notes.txt` dans ces essais, tel que le disque le nomme.
fn ailleurs() -> String {
    let dossier = std::path::absolute("/ailleurs").unwrap();
    dossier.to_string_lossy().into_owned()
}

#[test]
fn une_commande_qui_peut_effacer_le_dit() {
    let vue = |supprime| {
        let demande = Demande {
            supprime,
            ..commande("rm a", Lieu::Dedans)
        };
        let Decision::Demander(question) = decider(Niveau::Workspace, &demande, &[]) else {
            panic!("demandée");
        };
        question.json("q", "shell")
    };
    assert_eq!(vue(true)["supprime"], true);
    assert!(vue(false).get("supprime").is_none());
}

/// Lancée pour durer, une commande a l'accord d'une commande : la même règle, le même « toujours », et ce fait en plus.
#[test]
fn une_commande_qui_continuera_le_dit() {
    for (continue_, dit) in [(true, json!(true)), (false, Value::Null)] {
        let demande = Demande {
            continue_,
            ..commande("npm run dev", Lieu::Dedans)
        };
        let Decision::Demander(question) = decider(Niveau::Workspace, &demande, &[]) else {
            panic!("demandée");
        };
        let vue = question.json("q", "shell");
        assert_eq!((&vue["continue"], &vue["toujours"]), (&dit, &json!("commande")));
        let retenus = [Retenu::Commande("npm run dev".into())];
        assert_eq!(decider(Niveau::Workspace, &demande, &retenus), Decision::Accorde);
    }
}

#[test]
fn une_ecriture_montre_ce_qu_elle_ecrira() {
    let demande = Demande {
        ecrit: Some(Box::new(axolithe_outils::ecrit::Ecrit::entier("un\ndeux"))),
        ..ecriture(Lieu::Dehors)
    };
    let Decision::Demander(question) = decider(Niveau::Workspace, &demande, &[]) else {
        panic!("demandée");
    };
    assert_eq!(
        question.json("q", "write")["ecrit"],
        json!({ "texte": "un\ndeux", "reste": 0 })
    );
    let Decision::Demander(question) = decider(Niveau::Workspace, &commande("rm a", Lieu::Dedans), &[]) else {
        panic!("demandée");
    };
    assert!(question.json("q", "shell").get("ecrit").is_none());
}

#[test]
fn hors_du_workspace_toujours_autoriser_se_limite_au_dossier_du_fichier() {
    let dossier = ailleurs();
    let a = |chemin: &str, demande: Demande| Demande {
        chemin: PathBuf::from(chemin),
        ..demande
    };
    let Decision::Demander(question) = decider(Niveau::Workspace, &ecriture(Lieu::Dehors), &[]) else {
        panic!("demandée");
    };
    let vue = question.json("q", "write");
    assert_eq!(
        (&vue["toujours"], &vue["dossier"]),
        (&json!("ecriture-dossier"), &json!(dossier))
    );
    let retenus = [Retenu::EcritureDossier(dossier)];
    let accorde = |demande: &Demande| decider(Niveau::Workspace, demande, &retenus) == Decision::Accorde;
    // Ce dossier et ce qu'il contient ; pas un voisin au nom semblable, ni ce qui en sort.
    assert!(accorde(&ecriture(Lieu::Dehors)));
    assert!(accorde(&a("/ailleurs/plus/loin.txt", ecriture(Lieu::Dehors))));
    assert!(!accorde(&a("/ailleurs-2/notes.txt", ecriture(Lieu::Dehors))));
    assert!(!accorde(&a("/autre/notes.txt", ecriture(Lieu::Dehors))));
    // Écrire n'accorde pas de lire, et rien n'en vaut sans Workspace.
    assert!(matches!(
        decider(Niveau::ToujoursDemander, &lecture(Lieu::Dehors), &retenus),
        Decision::Demander(_)
    ));
    assert!(!accorde(&ecriture(Lieu::SansWorkspace)));
    // La racine d'un disque, le dossier personnel ou celui qui le contient : pas de « toujours ».
    let maison = axolithe_outils::workspace::maison().expect("un dossier personnel");
    for trop in [
        PathBuf::from("/notes.txt"),
        maison.join("notes.txt"),
        maison.with_file_name("notes.txt"),
    ] {
        let demande = a(&trop.to_string_lossy(), ecriture(Lieu::Dehors));
        let Decision::Demander(question) = decider(Niveau::Workspace, &demande, &[]) else {
            panic!("demandée");
        };
        let vue = question.json("q", "write");
        assert_eq!(vue["toujours"], Value::Null, "{trop:?}");
        assert!(vue.get("dossier").is_none());
        assert_eq!(repondre(&question, Choix::ToujoursAutoriser), (true, None));
    }
}

#[test]
fn hors_du_workspace_lire_et_ecrire_se_retiennent_chacun_pour_le_projet() {
    let Decision::Demander(question) = decider(Niveau::ToujoursDemander, &lecture(Lieu::Dehors), &[]) else {
        panic!("demandée");
    };
    assert_eq!(
        (question.raison, question.toujours.clone()),
        (Raison::Dehors, Some(Retenu::LectureDossier(ailleurs())))
    );
    assert_eq!(question.json("q", "read")["genre"], "lecture");
    assert_eq!(question.json("q", "read")["toujours"], "lecture-dossier");
    assert_eq!(question.detail, "../ailleurs/notes.txt");
    let Decision::Demander(question) = decider(Niveau::Workspace, &ecriture(Lieu::Dehors), &[]) else {
        panic!("demandée");
    };
    assert_eq!(question.toujours, Some(Retenu::EcritureDossier(ailleurs())));
    assert_eq!(repondre(&question, Choix::Autoriser), (true, None));
    assert_eq!(
        repondre(&question, Choix::ToujoursAutoriser),
        (true, Some(Retenu::EcritureDossier(ailleurs())))
    );
    // Accordé partout par une version d'avant : toujours honoré.
    assert_eq!(
        decider(Niveau::Workspace, &ecriture(Lieu::Dehors), &[Retenu::EcritureDehors]),
        Decision::Accorde
    );
    // Lire retenu n'accorde pas d'écrire, ni l'inverse ; ni l'un ni l'autre ne vaut sans Workspace.
    let lire = [Retenu::LectureDehors];
    assert_eq!(
        decider(Niveau::ToujoursDemander, &lecture(Lieu::Dehors), &lire),
        Decision::Accorde
    );
    assert!(matches!(
        decider(Niveau::ToujoursDemander, &ecriture(Lieu::Dehors), &lire),
        Decision::Demander(_)
    ));
    assert!(matches!(
        decider(
            Niveau::ToujoursDemander,
            &lecture(Lieu::Dehors),
            &[Retenu::EcritureDehors]
        ),
        Decision::Demander(_)
    ));
    assert!(matches!(
        decider(
            Niveau::ToujoursDemander,
            &lecture(Lieu::SansWorkspace),
            &[Retenu::LectureDehors, Retenu::EcritureDehors]
        ),
        Decision::Demander(_)
    ));
    // Aucun retenu d'écriture ne vaut pour une commande.
    assert!(matches!(
        decider(
            Niveau::Workspace,
            &commande("ls", Lieu::Dedans),
            &[Retenu::EcritureDehors, Retenu::EcriturePartout, Retenu::EcritureDedans]
        ),
        Decision::Demander(_)
    ));
}

#[cfg(windows)]
#[test]
fn un_serveur_du_reseau_se_demande_meme_pour_lire_sauf_nomme_par_vous() {
    let a = |chemin: &str, demande: Demande| Demande {
        chemin: PathBuf::from(chemin),
        detail: chemin.into(),
        ..demande
    };
    // Une adresse qui n'existe pas : rien ne la joint pour décider, la réponse est immédiate.
    let photo = a(r"\\192.0.2.1\photos\2024\a.jpg", lecture(Lieu::Reseau));
    let debut = std::time::Instant::now();
    for niveau in [Niveau::ToujoursDemander, Niveau::Workspace] {
        let Decision::Demander(question) = decider(niveau, &photo, &[]) else {
            panic!("demandée");
        };
        assert_eq!(question.raison, Raison::Adresse);
        let vue = question.json("q", "read");
        assert_eq!((&vue["lieu"], &vue["raison"]), (&json!("dehors"), &json!("adresse")));
        assert_eq!(vue["dossier"], json!(r"\\192.0.2.1\photos\2024"));
        // Accordé partout par une version d'avant : les fichiers de cet ordinateur, pas un serveur.
        let partout = [Retenu::LectureDehors, Retenu::LectureDossier(ailleurs())];
        assert!(matches!(decider(niveau, &photo, &partout), Decision::Demander(_)));
    }
    assert_eq!(decider(Niveau::ToutAutoriser, &photo, &[]), Decision::Accorde);
    assert_eq!(decider_vu(Niveau::Workspace, &photo, &[], true), Decision::Accorde);
    assert!(matches!(
        decider_vu(Niveau::ToujoursDemander, &photo, &[], true),
        Decision::Demander(_)
    ));
    // Le partage entier ne se retient pas, comme un disque entier.
    let Decision::Demander(question) = decider(
        Niveau::Workspace,
        &a(r"\\192.0.2.1\photos\a.jpg", ecriture(Lieu::Reseau)),
        &[],
    ) else {
        panic!("demandée");
    };
    assert_eq!(question.toujours, None);
    assert!(debut.elapsed().as_secs() < 5, "le serveur a été joint");
}

/// Un crochet écrit dans `.git` partirait à la prochaine commande git de l'utilisateur.
#[test]
fn ecrire_ce_qui_se_lance_tout_seul_se_demande_malgre_tout_accord_plus_large() {
    let dans = |nom: &str| Demande {
        chemin: PathBuf::from(ailleurs()).join(".git").join(nom),
        detail: format!(".git/{nom}"),
        ..ecriture(Lieu::SeLance)
    };
    let crochet = dans("pre-commit");
    let larges = [
        Retenu::EcritureDedans,
        Retenu::EcritureDehors,
        Retenu::EcriturePartout,
        Retenu::EcritureDossier(ailleurs()),
        Retenu::EcritureDossier(crochet.chemin.parent().unwrap().to_string_lossy().into_owned()),
    ];
    for niveau in [Niveau::ToujoursDemander, Niveau::Workspace] {
        let Decision::Demander(question) = decider(niveau, &crochet, &larges) else {
            panic!("demandée");
        };
        assert_eq!(
            (question.raison, &question.retenu_par_autoriser),
            (Raison::SeLance, &None)
        );
        let vue = question.json("q", "write");
        assert_eq!((&vue["raison"], &vue["unique"]), (&json!("se-lance"), &json!(false)));
        // « Toujours » vaut pour ce fichier, pas pour ses voisins.
        assert!(vue["dossier"].as_str().unwrap().ends_with("pre-commit"), "{vue}");
        let retenu = [question.toujours.unwrap()];
        assert_eq!(decider(niveau, &crochet, &retenu), Decision::Accorde);
        assert!(matches!(
            decider(niveau, &dans("config"), &retenu),
            Decision::Demander(_)
        ));
    }
    assert_eq!(decider(Niveau::ToutAutoriser, &crochet, &[]), Decision::Accorde);
}

#[test]
fn en_toujours_demander_ecrire_dans_le_workspace_se_demande_et_se_retient() {
    let Decision::Demander(question) = decider(Niveau::ToujoursDemander, &ecriture(Lieu::Dedans), &[]) else {
        panic!("demandée");
    };
    assert_eq!(question.raison, Raison::Niveau);
    assert_eq!(question.toujours, Some(Retenu::EcritureDedans));
    assert_eq!(
        decider(
            Niveau::ToujoursDemander,
            &ecriture(Lieu::Dedans),
            &[Retenu::EcritureDedans]
        ),
        Decision::Accorde
    );
    // Écrire dans le Workspace retenu n'accorde pas d'écrire dehors.
    assert!(matches!(
        decider(
            Niveau::ToujoursDemander,
            &ecriture(Lieu::Dehors),
            &[Retenu::EcritureDedans]
        ),
        Decision::Demander(_)
    ));
}

#[test]
fn sans_workspace_lire_ou_ecrire_se_demande_une_seule_fois_par_projet() {
    for (demande, niveau, retenu) in [
        (
            ecriture(Lieu::SansWorkspace),
            Niveau::Workspace,
            Retenu::EcriturePartout,
        ),
        (
            lecture(Lieu::SansWorkspace),
            Niveau::ToujoursDemander,
            Retenu::LecturePartout,
        ),
    ] {
        let Decision::Demander(question) = decider(niveau, &demande, &[]) else {
            panic!("demandée");
        };
        assert_eq!(question.raison, Raison::SansWorkspace);
        assert_eq!(question.toujours, None);
        let json = question.json("q", "write");
        assert_eq!(
            (json["unique"].clone(), json["lieu"].clone()),
            (json!(true), json!("partout"))
        );
        assert_eq!(json["toujours"], Value::Null);
        assert_eq!(repondre(&question, Choix::Autoriser), (true, Some(retenu.clone())));
        assert_eq!(repondre(&question, Choix::Refuser), (false, None));
        assert_eq!(decider(niveau, &demande, &[retenu]), Decision::Accorde);
    }
}

#[test]
fn tout_autoriser_ne_demande_rien_meme_sans_rien_de_retenu() {
    for demande in [
        commande("rm -rf /", Lieu::Dehors),
        ecriture(Lieu::SansWorkspace),
        lecture(Lieu::SansWorkspace),
    ] {
        assert_eq!(decider(Niveau::ToutAutoriser, &demande, &[]), Decision::Accorde);
    }
}

#[test]
fn la_page_dit_trois_reponses_et_rien_d_autre() {
    assert_eq!(Choix::depuis("allow"), Some(Choix::Autoriser));
    assert_eq!(Choix::depuis("deny"), Some(Choix::Refuser));
    assert_eq!(Choix::depuis("always"), Some(Choix::ToujoursAutoriser));
    assert_eq!(Choix::depuis("revoir"), Some(Choix::Revoir));
    assert_eq!(Choix::depuis("yes"), None);
}

fn page_web(adresse: &str) -> Demande {
    Demande {
        outil: "webfetch".into(),
        genre: Genre::Web,
        detail: adresse.into(),
        chemin: PathBuf::new(),
        lieu: Lieu::Dehors,
        lecture_seule: true,
        supprime: false,
        continue_: false,
        ecrit: None,
        deplacements: None,
    }
}

#[test]
fn une_page_vue_dans_la_conversation_se_lit_seule_dans_le_workspace_une_inventee_se_demande() {
    let page = page_web("https://www.docs.rs/reqwest/latest/reqwest/");
    // (Toujours demander, Dans le Workspace, Tout autoriser), l'adresse vue puis non vue.
    let demandee = |niveau, vue| matches!(decider_vu(niveau, &page, &[], vue), Decision::Demander(_));
    assert_eq!(NIVEAUX.map(|n| demandee(n, true)), [true, false, false]);
    assert_eq!(NIVEAUX.map(|n| demandee(n, false)), [true, true, false]);
    // Sans savoir, l'adresse est tenue pour non vue.
    assert!(matches!(decider(Niveau::Workspace, &page, &[]), Decision::Demander(_)));
}

#[test]
fn la_question_d_une_page_montre_le_site_et_toujours_retient_le_site() {
    let page = page_web("https://www.docs.rs/reqwest/latest/reqwest/?cle=1");
    let Decision::Demander(question) = decider_vu(Niveau::Workspace, &page, &[], false) else {
        panic!("une page inventée se demande");
    };
    assert_eq!(question.detail, "docs.rs");
    assert_eq!(question.raison, Raison::Adresse);
    let site = Retenu::Site("docs.rs".into());
    assert_eq!(question.toujours, Some(site.clone()));
    let json = question.json("q", "webfetch");
    assert_eq!(
        (json["genre"].clone(), json["raison"].clone(), json["detail"].clone()),
        (json!("web"), json!("adresse"), json!("docs.rs"))
    );
    assert_eq!(json["toujours"], json!("site"));
    assert_eq!(
        json["adresse"],
        json!("https://www.docs.rs/reqwest/latest/reqwest/?cle=1")
    );
    assert_eq!(
        repondre(&question, Choix::ToujoursAutoriser),
        (true, Some(site.clone()))
    );
    assert_eq!(repondre(&question, Choix::Autoriser), (true, None));
    // Le site retenu : toute page de ce site se lit seule, même à « Toujours demander » ; un autre site se demande.
    for niveau in NIVEAUX {
        assert_eq!(
            decider_vu(niveau, &page, std::slice::from_ref(&site), false),
            Decision::Accorde
        );
    }
    let autre = page_web("https://crates.io/");
    assert!(matches!(
        decider_vu(Niveau::Workspace, &autre, std::slice::from_ref(&site), false),
        Decision::Demander(_)
    ));
    // À « Toujours demander », la raison est le niveau.
    let Decision::Demander(question) = decider_vu(Niveau::ToujoursDemander, &autre, &[], true) else {
        panic!("toujours demander");
    };
    assert_eq!(
        (question.raison, question.detail.as_str()),
        (Raison::Niveau, "crates.io")
    );
    // Une autre question n'a pas d'adresse.
    assert_eq!(
        decider(Niveau::ToujoursDemander, &lecture(Lieu::Dehors), &[]),
        decider(Niveau::ToujoursDemander, &lecture(Lieu::Dehors), &[])
    );
    let Decision::Demander(lire) = decider(Niveau::ToujoursDemander, &lecture(Lieu::Dehors), &[]) else {
        panic!("lire dehors");
    };
    assert_eq!(lire.adresse, None);
    assert_eq!(lire.json("q", "read").get("adresse"), None);
}

#[test]
fn une_recherche_ne_se_demande_qu_a_toujours_demander_et_s_y_retient() {
    let recherche = Demande {
        outil: "websearch".into(),
        genre: Genre::Recherche,
        detail: "webview2 avif".into(),
        chemin: PathBuf::new(),
        lieu: Lieu::Dehors,
        lecture_seule: true,
        supprime: false,
        continue_: false,
        ecrit: None,
        deplacements: None,
    };
    let demandee = |niveau| matches!(decider(niveau, &recherche, &[]), Decision::Demander(_));
    assert_eq!(NIVEAUX.map(demandee), [true, false, false]);
    let Decision::Demander(question) = decider(Niveau::ToujoursDemander, &recherche, &[]) else {
        panic!("demandée");
    };
    assert_eq!(
        (question.raison, question.detail.as_str()),
        (Raison::Niveau, "webview2 avif")
    );
    assert_eq!(question.toujours, Some(Retenu::Recherche));
    let json = question.json("q", "websearch");
    assert_eq!(
        (json["genre"].clone(), json["toujours"].clone()),
        (json!("recherche"), json!("recherche"))
    );
    assert_eq!(
        decider(Niveau::ToujoursDemander, &recherche, &[Retenu::Recherche]),
        Decision::Accorde
    );
}

#[test]
fn le_site_d_une_page_est_son_hote_sans_www() {
    assert_eq!(site("https://WWW.Exemple.test:8443/a?b#c"), "exemple.test");
    assert_eq!(site("http://docs.rs"), "docs.rs");
    assert_eq!(site(" pas une adresse "), "pas une adresse");
}

/// Une liste de déplacements : une seule question, et chacun de ses endroits doit être permis.
#[test]
fn une_liste_de_deplacements_n_est_permise_que_si_chaque_endroit_l_est() {
    let temp = tempfile::tempdir().expect("dossier");
    let ici = |nom: &str| {
        let dossier = temp.path().canonicalize().expect("réel").join(nom);
        std::fs::create_dir_all(&dossier).expect("dossier");
        let dit = dossier.to_string_lossy().into_owned();
        PathBuf::from(dit.strip_prefix(r"\\?\").unwrap_or(&dit))
    };
    let (a, b, travail) = (ici("a"), ici("b"), ici("travail"));
    let liste = |endroits: &[(&PathBuf, Lieu)]| Demande {
        outil: "move".into(),
        chemin: endroits[0].0.clone(),
        lieu: endroits[0].1,
        ecrit: Some(Box::new(Ecrit::entier("x → y"))),
        deplacements: Some(Box::new(Deplacements {
            endroits: endroits
                .iter()
                .map(|(chemin, lieu)| ((*chemin).clone(), *lieu))
                .collect(),
            total: 3,
            pris: 1,
            dossier: Some(temp.path().to_owned()),
            ..Deplacements::default()
        })),
        ..ecriture(Lieu::Dedans)
    };
    let question = |niveau, demande: &Demande, retenus: &[Retenu]| match decider(niveau, demande, retenus) {
        Decision::Accorde => None,
        Decision::Demander(question) => Some(question),
    };
    let ecrire_dans = |dossier: &Path| Retenu::EcritureDossier(dossier.to_string_lossy().into_owned());
    // Dans le Workspace seulement : comme une écriture.
    let dedans = liste(&[(&travail, Lieu::Dedans)]);
    assert_eq!(question(Niveau::Workspace, &dedans, &[]), None);
    let demandee = question(Niveau::ToujoursDemander, &dedans, &[]).expect("demandée");
    assert_eq!(
        (demandee.raison, &demandee.toujours),
        (Raison::Niveau, &Some(Retenu::EcritureDedans))
    );
    let vue = demandee.json("q", "move");
    assert_eq!(vue["ecrit"], json!({"texte": "x → y", "reste": 0}));
    assert_eq!(
        vue["rangement"],
        json!({"total": 3, "dossiers": 0, "pris": 1, "absents": 0, "refuses": 0, "dossier": temp.path()})
    );
    // Un dossier accordé dehors ne vaut pas pour un autre, ni « toujours » pour les deux d'un coup.
    let deux = liste(&[(&a, Lieu::Dehors), (&b, Lieu::Dehors), (&travail, Lieu::Dedans)]);
    let demandee = question(Niveau::Workspace, &deux, &[]).expect("demandée");
    assert_eq!((demandee.raison, &demandee.toujours), (Raison::Dehors, &None));
    let demandee = question(Niveau::Workspace, &deux, &[ecrire_dans(&a)]).expect("demandée");
    assert_eq!(demandee.toujours, Some(ecrire_dans(&b)));
    let les_deux = [ecrire_dans(&a), ecrire_dans(&b)];
    assert_eq!(question(Niveau::Workspace, &deux, &les_deux), None);
    // À « Toujours demander », le Workspace d'où les fichiers partent se demande aussi.
    let demandee = question(Niveau::ToujoursDemander, &deux, &les_deux).expect("demandée");
    assert_eq!(demandee.toujours, Some(Retenu::EcritureDedans));
    // Ce qui se lance tout seul, quel que soit le dossier accordé.
    let crochet = a.join(".git").join("hooks");
    let lance = liste(&[(&crochet, Lieu::SeLance), (&a, Lieu::Dehors)]);
    let demandee = question(Niveau::Workspace, &lance, &les_deux).expect("demandée");
    assert_eq!((demandee.raison, demandee.lieu), (Raison::SeLance, Lieu::SeLance));
    assert_eq!(demandee.toujours, None);
    // Sans Workspace : une fois pour le projet, comme une écriture.
    let partout = liste(&[(&a, Lieu::SansWorkspace), (&b, Lieu::SansWorkspace)]);
    let demandee = question(Niveau::Workspace, &partout, &[]).expect("demandée");
    assert_eq!(demandee.retenu_par_autoriser, Some(Retenu::EcriturePartout));
    assert_eq!(question(Niveau::Workspace, &partout, &[Retenu::EcriturePartout]), None);
    assert_eq!(question(Niveau::ToutAutoriser, &lance, &[]), None);
    // Des factures rangées par année et par fournisseur, dans des dossiers qui n'existent pas encore : le leur suffit.
    let (edf, free) = (a.join("2026").join("EDF"), a.join("2026").join("Free"));
    let ranger = liste(&[(&edf, Lieu::Dehors), (&a, Lieu::Dehors), (&free, Lieu::Dehors)]);
    let demandee = question(Niveau::Workspace, &ranger, &[]).expect("demandée");
    assert_eq!(demandee.toujours, Some(ecrire_dans(&a)));
    let vue = demandee.json("q", "move");
    assert_eq!(
        (&vue["toujours"], &vue["dossier"]),
        (&json!("ecriture-dossier"), &json!(a))
    );
    assert_eq!(question(Niveau::Workspace, &ranger, &[ecrire_dans(&a)]), None);
    // Le dossier à créer est retenu lui-même, jamais celui où il se crée ; à côté du départ, aucun des deux ne suffit.
    let neuf = a.with_file_name("a, rangé");
    let vers = liste(&[(&neuf, Lieu::Dehors), (&travail, Lieu::Dedans)]);
    let demandee = question(Niveau::Workspace, &vers, &[]).expect("demandée");
    assert_eq!(demandee.toujours, Some(ecrire_dans(&neuf)));
    let a_cote = liste(&[(&a, Lieu::Dehors), (&neuf, Lieu::Dehors)]);
    assert_eq!(
        question(Niveau::Workspace, &a_cote, &[]).expect("demandée").toujours,
        None
    );
    // Le dossier personnel n'est jamais retenu, même s'il contient tous les autres.
    let maison = workspace::maison().expect("un dossier personnel");
    let chez_soi = liste(&[(&maison, Lieu::Dehors), (&maison.join("Bureau"), Lieu::Dehors)]);
    assert_eq!(
        question(Niveau::Workspace, &chez_soi, &[]).expect("demandée").toujours,
        None
    );
}
