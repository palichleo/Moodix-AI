use super::*;

const UNE: &str = "11111111-1111-4111-8111-111111111111";

fn base() -> (tempfile::TempDir, crate::Base) {
    let dossier = tempfile::tempdir().unwrap();
    let base = crate::Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
    (dossier, base)
}

fn neuve() -> Lecture {
    Lecture {
        conversation: UNE.into(),
        numero: 1,
        question: "Combien ?".into(),
        colonnes: vec!["total".into(), "nom, prénom".into()],
        dossier: "/w/factures".into(),
        racine: Some("/w".into()),
        service: None,
        etat: Etat::EnCours,
        raison: String::new(),
        ms: 0,
    }
}

fn fichier(rang: u32, ecarte: Option<&str>) -> Fichier {
    Fichier::nouveau(
        rang,
        format!("/w/factures/{rang}.txt"),
        ecarte.map(|dit| Raison::new(Code::LectureImage, &[], dit)),
    )
}

#[test]
fn chaque_reponse_est_gardee_des_qu_elle_est_la_et_la_fin_se_dit_une_fois() {
    let (_dossier, base) = base();
    let mut connexion = base.tenir();
    let fichiers = [fichier(0, None), fichier(1, None), fichier(2, Some("une image"))];
    assert_eq!(commencer(&mut connexion, &neuve(), &fichiers).unwrap(), 1);
    assert_eq!(commencer(&mut connexion, &neuve(), &[]).unwrap(), 2);
    let lu = Fichier {
        etat: EtatFichier::Lu,
        valeurs: vec![json!(12.5), json!("Zoé \"Z\"")],
        absentes: vec![1],
        ..fichiers[0].clone()
    };
    repondre(&mut connexion, &neuve(), &lu, 1500).unwrap();
    // Un arrêt ici : en pause au lancement, la réponse est là.
    assert_eq!(mettre_en_pause(&connexion, None).unwrap(), 2);
    let (lecture, relus) = lire(&connexion, UNE, 1).unwrap().unwrap();
    assert_eq!((lecture.etat, lecture.ms), (Etat::Pause, 1500));
    assert_eq!(relus, [lu, fichiers[1].clone(), fichiers[2].clone()]);
    assert_eq!(
        vue(&lecture, &relus),
        json!({"conversation": UNE, "numero": 1, "etat": "pause", "raison": "", "dossier": "factures", "total": 2,
            "faits": 1, "ecartes": 1, "etats": "?.", "ms": 1500, "resteMs": 1500})
    );
    assert_eq!(
        csv(&lecture, &relus, DU_MODELE),
        "file,total,\"nom, prénom\",not_found,note\nfactures/0.txt,12.5,\"Zoé \"\"Z\"\"\",\"nom, prénom\",\n\
         factures/1.txt,,,,not read yet\nfactures/2.txt,,,,une image\n"
    );
    // Un ordinateur français : le point-virgule, et la virgule dans les nombres seulement.
    let francais = Ecriture {
        separateur: ';',
        decimale: ',',
        a_l_utilisateur: true,
    };
    assert_eq!(
        csv(&lecture, &relus, francais),
        "fichier;total;nom, prénom;à vérifier;remarque\nfactures/0.txt;12,5;\"Zoé \"\"Z\"\"\";nom, prénom;\n\
         factures/1.txt;;;;Pas encore lu\nfactures/2.txt;;;;Image : seul le texte se lit\n"
    );
    let sans_colonnes = Lecture {
        colonnes: Vec::new(),
        ..lecture.clone()
    };
    assert!(csv(&sans_colonnes, &relus, francais).starts_with("fichier;réponse;à vérifier;remarque\n"));
    assert!(csv(&sans_colonnes, &relus, DU_MODELE).starts_with("file,answer,not_found,note\n"));
    // La virgule pour tout : un nombre qui la porte est tenu entre guillemets.
    let tout_virgule = Ecriture {
        separateur: ',',
        decimale: ',',
        a_l_utilisateur: true,
    };
    assert!(csv(&lecture, &relus, tout_virgule).contains("\nfactures/0.txt,\"12,5\","));
    let mut finir = |de: &[Etat], vers| passer(&mut connexion, (UNE, 1), de, (vers, ""), Some("fini")).unwrap();
    assert!(!finir(&[Etat::EnCours], Etat::Finie), "elle est en pause");
    assert!(finir(&[Etat::Pause], Etat::Finie));
    assert!(!finir(&[Etat::EnCours, Etat::Pause], Etat::Arretee), "déjà finie");
    assert!(arrivees::un_rappel_attend(&connexion, UNE, false).unwrap());
    assert_eq!(arrivees::prendre(&connexion, UNE, 9).unwrap().len(), 1);
    // Arrêtée, elle dépose le même avis sans rappeler personne.
    assert!(
        passer(
            &mut connexion,
            (UNE, 2),
            &[Etat::Pause],
            (Etat::Arretee, ""),
            Some("arrêtée")
        )
        .unwrap()
    );
    assert!(!arrivees::un_rappel_attend(&connexion, UNE, false).unwrap());
    vider(&connexion, UNE).unwrap();
    assert!(liste(&connexion, UNE).unwrap().is_empty());
}

#[test]
fn une_case_n_est_jamais_une_formule() {
    assert_eq!(case("=HYPERLINK(1)", ','), "'=HYPERLINK(1)");
    assert_eq!(case("-12.5", ','), "-12.5");
    assert_eq!(case("+33 6 12", ','), "+33 6 12");
    assert_eq!(case("a,b", ','), "\"a,b\"");
    assert_eq!((case("a,b", ';'), case("a;b", ';')), ("a,b".into(), "\"a;b\"".into()));
    assert_eq!(tableau(Path::new("/h"), "../ailleurs", 1, false), None);
}
