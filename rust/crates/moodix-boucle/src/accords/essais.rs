use super::*;
use std::path::PathBuf;

fn commande(texte: &str, lieu: Lieu) -> Demande {
    Demande {
        outil: "shell".into(),
        genre: Genre::Commande,
        detail: texte.into(),
        chemin: PathBuf::from("/projet"),
        lieu,
        lecture_seule: false,
    }
}

fn lecture_seule(texte: &str) -> Demande {
    Demande {
        lecture_seule: true,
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
    }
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
        (lecture_seule("ls -la"), [true, false, false]),
        (commande("npm test", Lieu::Dedans), [true, true, false]),
        (commande("rm -rf /", Lieu::Dehors), [true, true, false]),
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

#[test]
fn hors_du_workspace_lire_et_ecrire_se_retiennent_chacun_pour_le_projet() {
    let Decision::Demander(question) = decider(Niveau::ToujoursDemander, &lecture(Lieu::Dehors), &[]) else {
        panic!("demandée");
    };
    assert_eq!(
        (question.raison, question.toujours.clone()),
        (Raison::Dehors, Some(Retenu::LectureDehors))
    );
    assert_eq!(question.json("q", "read")["genre"], "lecture");
    assert_eq!(question.json("q", "read")["toujours"], "lecture-dehors");
    assert_eq!(question.detail, "../ailleurs/notes.txt");
    let Decision::Demander(question) = decider(Niveau::Workspace, &ecriture(Lieu::Dehors), &[]) else {
        panic!("demandée");
    };
    assert_eq!(question.toujours, Some(Retenu::EcritureDehors));
    assert_eq!(repondre(&question, Choix::Autoriser), (true, None));
    assert_eq!(
        repondre(&question, Choix::ToujoursAutoriser),
        (true, Some(Retenu::EcritureDehors))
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
    assert_eq!(Choix::depuis("yes"), None);
}
