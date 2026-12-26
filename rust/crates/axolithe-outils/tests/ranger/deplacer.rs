//! L'outil `move` : ce qu'il déplace, ce qu'il saute et pourquoi, l'accord qu'il demande une seule fois, et le retour.

use std::time::Instant;

use axolithe_outils::deplacer::{DEPLACEMENTS_MAX, NOM};
use axolithe_outils::{Genre, Lieu};
use serde_json::json;

use super::*;

fn liste(paires: &[(&str, &str)]) -> Value {
    let moves: Vec<Value> = paires
        .iter()
        .map(|(de, vers)| json!({"from": de, "to": vers}))
        .collect();
    json!({ "moves": moves })
}

#[tokio::test]
async fn la_liste_se_fait_dans_l_ordre_rien_n_est_ecrase_et_ce_qui_est_saute_se_dit() {
    let monde = Monde::new(&[
        ("a.txt", b"a"),
        ("b.txt", b"b"),
        ("pris.txt", b"pris"),
        ("Été à Lyon.jpg", b"photo"),
        ("dossier/x.txt", b"x"),
        ("dossier/sous/y.txt", b"y"),
    ]);
    let avant = monde.tout();
    let rendu = monde
        .faire(
            NOM,
            liste(&[
                ("a.txt", "rangé/un deux/a.txt"),
                ("absent.txt", "x.txt"),
                ("b.txt", "pris.txt"),
                ("Été à Lyon.jpg", "Photos/Été 2024/Été à Lyon.jpg"),
                ("dossier", "Archives/dossier"),
                ("b.txt", "rangé/"),
                ("pris.txt", "Archives"),
                ("Archives", "Archives/dedans"),
                ("pris.txt", "pris.txt"),
            ]),
        )
        .await
        .unwrap();
    assert_eq!(
        rendu,
        "Moved 4 of 9. Skipped 5:\n\
         - absent.txt -> x.txt: source not found\n\
         - b.txt -> pris.txt: destination already exists\n\
         - pris.txt -> Archives: destination already exists\n\
         - Archives -> Archives/dedans: a folder cannot go inside itself\n\
         - pris.txt -> pris.txt: source and destination are the same"
    );
    assert_eq!(monde.lire("rangé/un deux/a.txt").unwrap(), b"a");
    assert_eq!(monde.lire("rangé/b.txt").unwrap(), b"b");
    assert_eq!(monde.lire("pris.txt").unwrap(), b"pris");
    assert_eq!(monde.lire("Photos/Été 2024/Été à Lyon.jpg").unwrap(), b"photo");
    assert_eq!(monde.lire("Archives/dossier/sous/y.txt").unwrap(), b"y");
    let apres = monde.tout();
    let fin = monde.temoin.annonces();
    assert_eq!(monde.temoin.defaire(0), vec![Ok(()); 4]);
    assert_eq!(monde.tout(), avant);
    assert_eq!(monde.temoin.defaire(fin), vec![Ok(()); 4]);
    assert_eq!(monde.tout(), apres);
}

#[tokio::test]
async fn a_vers_b_puis_b_vers_c_dans_la_meme_liste() {
    let monde = Monde::new(&[("a", b"a"), ("x", b"x"), ("y", b"y")]);
    let avant = monde.tout();
    assert_eq!(
        monde.faire(NOM, liste(&[("a", "b"), ("b", "c")])).await.unwrap(),
        "Moved all 2."
    );
    // Deux noms échangés, par un troisième.
    monde
        .faire(NOM, liste(&[("x", "z"), ("y", "x"), ("z", "y")]))
        .await
        .unwrap();
    let contenus = ["b", "c", "x", "y"].map(|nom| monde.lire(nom));
    assert_eq!(
        contenus,
        [None, Some(b"a".to_vec()), Some(b"y".to_vec()), Some(b"x".to_vec())]
    );
    assert_eq!(monde.temoin.defaire(0), vec![Ok(()); 5]);
    assert_eq!(monde.tout(), avant);
}

#[tokio::test]
async fn la_seule_casse_d_un_nom_se_change() {
    let monde = Monde::new(&[("Photo.JPG", b"p"), ("Dossier/a", b"a")]);
    let avant = monde.tout();
    let rendu = monde
        .faire(NOM, liste(&[("Photo.JPG", "photo.jpg"), ("Dossier", "dossier")]))
        .await
        .unwrap();
    assert_eq!(rendu, "Moved all 2.");
    let noms: Vec<String> = monde.tout().into_iter().map(|(nom, _)| nom).collect();
    assert_eq!(noms, ["dossier/", "dossier/a", "photo.jpg"]);
    assert_eq!(monde.temoin.defaire(0), [Ok(()), Ok(())]);
    assert_eq!(monde.tout(), avant);
}

#[tokio::test]
async fn un_fichier_en_lecture_seule_se_deplace_un_fichier_tenu_est_saute() {
    let monde = Monde::new(&[("seul.txt", b"s"), ("tenu.txt", b"t"), ("libre.txt", b"l")]);
    en_lecture_seule(&monde.a("seul.txt"), true);
    #[cfg(windows)]
    {
        let _tenu = tenir(&monde.a("tenu.txt"));
        let rendu = monde
            .faire(
                NOM,
                liste(&[("tenu.txt", "neuf/tenu.txt"), ("libre.txt", "ici/libre.txt")]),
            )
            .await
            .unwrap();
        assert_eq!(
            rendu,
            "Moved 1 of 2. Skipped 1:\n- tenu.txt -> neuf/tenu.txt: in use by another program"
        );
        // Le dossier fait pour lui n'est pas resté.
        assert!(!monde.a("neuf").exists());
    }
    monde.faire(NOM, liste(&[("seul.txt", "ici/seul.txt")])).await.unwrap();
    assert!(fs::metadata(monde.a("ici/seul.txt")).unwrap().permissions().readonly());
    assert!(monde.temoin.defaire(0).iter().all(Result::is_ok));
    assert!(fs::metadata(monde.a("seul.txt")).unwrap().permissions().readonly());
    en_lecture_seule(&monde.a("seul.txt"), false);
}

#[tokio::test]
async fn un_lien_est_deplace_lui_meme_et_ce_qu_il_designe_reste() {
    let monde = Monde::new(&[]);
    fs::write(monde.ailleurs("a.txt"), "a").unwrap();
    joindre(&monde.temp.path().join("ailleurs"), &monde.a("lien"));
    let accord = Repond::new(true);
    monde
        .avec(&monde.boite(), NOM, liste(&[("lien", "rangé/lien")]), &accord)
        .await
        .unwrap();
    // C'est un nom du Workspace qui bouge : où il mène n'y change rien.
    assert_eq!(accord.demandes()[0].lieu, Lieu::Dedans);
    assert!(fs::symlink_metadata(monde.a("rangé/lien")).unwrap().is_symlink());
    assert!(fs::symlink_metadata(monde.a("lien")).is_err());
    assert_eq!(fs::read(monde.ailleurs("a.txt")).unwrap(), b"a");
    // Dehors, un lien qui mène dans le Workspace n'en fait pas partie.
    joindre(&monde.racine(), &monde.ailleurs("retour"));
    let accord = Repond::new(false);
    let refus = monde
        .avec(&monde.boite(), NOM, liste(&[("../ailleurs/retour", "retour")]), &accord)
        .await
        .unwrap_err();
    assert_eq!(accord.demandes()[0].lieu, Lieu::Dehors);
    assert_eq!(
        refus,
        "Error: the user did not allow this move call (write). Do not retry it unchanged."
    );
    assert!(monde.ailleurs("retour").exists());
    assert_eq!(monde.temoin.defaire(0), [Ok(())]);
    assert!(monde.a("lien").join("a.txt").exists());
}

#[tokio::test]
async fn un_seul_accord_pour_toute_la_liste_a_l_endroit_le_plus_exigeant() {
    let monde = Monde::new(&[("a.txt", b"a"), ("b.txt", b"b"), ("reglages/settings.json", b"{}")]);
    fs::write(monde.ailleurs("c.txt"), "c").unwrap();
    let demander = async |paires: &[(&str, &str)]| {
        let accord = Repond::new(false);
        let _ = monde.avec(&monde.boite(), NOM, liste(paires), &accord).await;
        accord.demandes()
    };
    let dedans = demander(&[("a.txt", "x/a.txt"), ("b.txt", "x/b.txt")]).await;
    assert_eq!(dedans.len(), 1);
    assert_eq!((dedans[0].genre, dedans[0].lieu), (Genre::Ecriture, Lieu::Dedans));
    assert_eq!(dedans[0].detail, "a.txt → x/a.txt (+1)");
    assert_eq!(
        dedans[0].ecrit.as_ref().unwrap().texte,
        "a.txt  →  x/a.txt\nb.txt  →  x/b.txt".replace('/', std::path::MAIN_SEPARATOR_STR)
    );
    // Un seul dehors, d'un côté ou de l'autre, au milieu de la liste : c'est lui qui compte.
    for paire in [("b.txt", "../ailleurs/b.txt"), ("../ailleurs/c.txt", "c.txt")] {
        let dehors = demander(&[("a.txt", "x/a.txt"), paire]).await;
        assert_eq!((dehors.len(), dehors[0].lieu), (1, Lieu::Dehors), "{paire:?}");
        assert!(dehors[0].chemin.ends_with("ailleurs"));
        let lieux: Vec<Lieu> = dehors[0]
            .deplacements
            .as_ref()
            .unwrap()
            .endroits
            .iter()
            .map(|(_, lieu)| *lieu)
            .collect();
        assert_eq!(lieux[0], Lieu::Dehors);
        assert!(lieux.contains(&Lieu::Dedans));
    }
    // Là où un autre programme lance ce qu'il trouve, même par un dossier entier qui n'en avait pas le nom.
    for paire in [("a.txt", ".git/hooks/pre-commit"), ("reglages", ".claude")] {
        let lance = demander(&[("b.txt", "../ailleurs/b.txt"), paire]).await;
        assert_eq!((lance.len(), lance[0].lieu), (1, Lieu::SeLance), "{paire:?}");
    }
    // Rien à faire, rien à demander.
    assert!(demander(&[("absent", "x"), ("absent2", "y")]).await.is_empty());
    // Sans Workspace : tout l'ordinateur.
    let accord = Repond::new(false);
    let sans = monde.boite_sur(Workspace::aucun(&monde.racine()).unwrap());
    let _ = monde.avec(&sans, NOM, liste(&[("a.txt", "x/a.txt")]), &accord).await;
    assert_eq!(accord.demandes()[0].lieu, Lieu::SansWorkspace);
    // Refusée, rien n'a bougé, et rien n'est annoncé.
    assert_eq!(monde.lire("a.txt").unwrap(), b"a");
    assert_eq!(monde.temoin.annonces(), 0);
}

#[tokio::test]
async fn hors_du_workspace_et_sans_workspace_le_retour_marche_aussi() {
    let monde = Monde::new(&[("a.txt", b"a")]);
    let avant = monde.tout();
    monde
        .faire(NOM, liste(&[("a.txt", "../ailleurs/neuf/a.txt")]))
        .await
        .unwrap();
    let sans = monde.boite_sur(Workspace::aucun(&monde.racine()).unwrap());
    monde
        .avec(
            &sans,
            NOM,
            liste(&[("../ailleurs/neuf/a.txt", "revenu/a.txt")]),
            &Repond::new(true),
        )
        .await
        .unwrap();
    assert_eq!(monde.lire("revenu/a.txt").unwrap(), b"a");
    assert_eq!(monde.temoin.defaire(0), [Ok(()), Ok(())]);
    assert_eq!(monde.tout(), avant);
    assert!(!monde.ailleurs("neuf").exists());
}

#[tokio::test]
async fn un_fichier_deplace_puis_modifie_reste_ou_il_est_modifie_par_la_reponse_il_revient() {
    let monde = Monde::new(&[
        ("vous.txt", b"v"),
        ("elle.txt", b"e"),
        ("lot/a.txt", b"a"),
        ("plein/a.txt", b"a"),
        ("ote.txt", b"o"),
    ]);
    monde
        .faire(
            NOM,
            liste(&[
                ("vous.txt", "ici/vous.txt"),
                ("elle.txt", "ici/elle.txt"),
                ("lot", "ici/lot"),
                ("plein", "ici/plein"),
                ("ote.txt", "ici/ote.txt"),
            ]),
        )
        .await
        .unwrap();
    // La réponse continue : elle modifie ce qu'elle a déplacé.
    monde
        .faire("write", json!({"path": "ici/elle.txt", "content": "Axolithe"}))
        .await
        .unwrap();
    monde
        .faire("write", json!({"path": "ici/lot/a.txt", "content": "Axolithe"}))
        .await
        .unwrap();
    // Vous aussi, sans changer la taille du premier.
    monde.mettre("ici/vous.txt", "V");
    fs::write(monde.a("ici/plein/votre.txt"), "à vous").unwrap();
    fs::write(monde.a("ote.txt"), "un autre").unwrap();
    assert_eq!(
        monde.temoin.defaire(0),
        [
            Ok(()),
            Ok(()),
            Err(Raison::PlacePrise),
            Err(Raison::Change),
            Ok(()),
            Ok(()),
            Err(Raison::Change)
        ]
    );
    assert_eq!(monde.lire("elle.txt").unwrap(), b"e");
    assert_eq!(monde.lire("lot/a.txt").unwrap(), b"a");
    assert_eq!(monde.lire("ici/vous.txt").unwrap(), b"V");
    assert_eq!(monde.lire("ici/plein/votre.txt").unwrap(), "à vous".as_bytes());
    assert_eq!(monde.lire("ote.txt").unwrap(), b"un autre");
    assert_eq!(monde.lire("ici/ote.txt").unwrap(), b"o");
}

#[tokio::test]
async fn les_donnees_d_axolithe_et_le_dossier_de_travail_ne_se_deplacent_pas() {
    let monde = Monde::new(&[("donnees/cles.json", b"secret"), ("a.txt", b"a")]);
    let workspace = Workspace::dossier(&monde.racine())
        .unwrap()
        .avec_secrets(&[monde.a("donnees/cles.json")]);
    let accord = Repond::new(true);
    let rendu = monde
        .avec(
            &monde.boite_sur(workspace),
            NOM,
            liste(&[
                ("donnees/cles.json", "a_moi.json"),
                ("donnees", "ailleurs"),
                (".", "../parti"),
                ("..", "x"),
            ]),
            &accord,
        )
        .await
        .unwrap_err();
    assert!(accord.demandes().is_empty());
    assert_eq!(rendu.matches("Access denied: donnees/cles.json").count(), 1, "{rendu}");
    assert_eq!(
        rendu.matches("Axolithe's own data, which cannot move").count(),
        1,
        "{rendu}"
    );
    assert_eq!(
        rendu.matches("the working directory itself cannot move").count(),
        2,
        "{rendu}"
    );
    assert_eq!(monde.lire("donnees/cles.json").unwrap(), b"secret");
}

#[tokio::test]
async fn mille_deplacements_d_un_coup_puis_leur_retour() {
    let monde = Monde::new(&[]);
    let noms: Vec<(String, String)> = (0..DEPLACEMENTS_MAX)
        .map(|rang| {
            fs::write(monde.a(&format!("photo {rang}.jpg")), rang.to_string()).unwrap();
            (format!("photo {rang}.jpg"), format!("{}/photo {rang}.jpg", rang % 12))
        })
        .collect();
    let mut paires: Vec<(&str, &str)> = noms.iter().map(|(de, vers)| (de.as_str(), vers.as_str())).collect();
    let avant = monde.tout();
    let debut = Instant::now();
    assert_eq!(monde.faire(NOM, liste(&paires)).await.unwrap(), "Moved all 1000.");
    let aller = debut.elapsed();
    let faits = monde.temoin.faits(0);
    assert_eq!((monde.temoin.annonces(), faits.len()), (1, DEPLACEMENTS_MAX));
    let actes: Vec<ADefaire<'_>> = faits
        .iter()
        .rev()
        .map(|(acte, arrivee)| a_defaire(acte, arrivee.as_ref()))
        .collect();
    let sans_contenu = |_: &Contenu| Err(io::Error::from(io::ErrorKind::NotFound));
    let jouer = |mut disque: Disque<'_>| {
        let debut = Instant::now();
        let rendus = disque.deplacements(&actes, &monde.temoin);
        assert!(rendus.iter().all(Result::is_ok));
        debut.elapsed()
    };
    let prevu = jouer(Disque::imagine(&sans_contenu));
    let retour = jouer(Disque::vrai(&sans_contenu));
    // Chaque dossier est noté une fois, par le premier qui y est allé.
    let crees: usize = faits
        .iter()
        .map(|(acte, arrivee)| acte.dossiers(arrivee.as_ref()).len())
        .sum();
    assert_eq!(crees, 12);
    println!("1 000 déplacements : {aller:?}, leur retour prévu en {prevu:?}, fait en {retour:?}");
    assert_eq!(monde.tout(), avant);
    assert!(aller.as_secs() < 30);
    // Un de trop : la liste entière est refusée. Beaucoup de sautés : les vingt premiers, puis leur nombre.
    paires.push(("a", "b"));
    let trop = monde.faire(NOM, liste(&paires)).await.unwrap_err();
    assert_eq!(
        trop,
        "Error: moves holds 1001 moves, at most 1000: split the list. Nothing was moved."
    );
    let mut paires = vec![("photo 0.jpg", "x.jpg")];
    paires.extend([("absent", "y"); 30]);
    let rendu = monde.faire(NOM, liste(&paires)).await.unwrap();
    assert!(rendu.starts_with("Moved 1 of 31. Skipped 30:\n- absent -> y: source not found\n"));
    assert!(rendu.ends_with("\n… and 10 more skipped."));
    assert_eq!(rendu.lines().count(), 22);
}

#[tokio::test]
async fn une_panne_au_milieu_d_une_liste_se_lit_sur_le_disque() {
    let monde = Monde::new(&[("a", b"a"), ("b", b"b"), ("c", b"c")]);
    monde.temoin.0.lock().unwrap().coupe = true;
    monde
        .faire(NOM, liste(&[("a", "x/a"), ("b", "x/b"), ("c", "x/c")]))
        .await
        .unwrap();
    let actes = monde.temoin.0.lock().unwrap().annonces[0].0.clone();
    // Coupée après le premier : les deux autres sont restés, et l'un a disparu depuis.
    fs::rename(monde.a("x/b"), monde.a("b")).unwrap();
    fs::remove_file(monde.a("x/c")).unwrap();
    assert!(matches!(actes[0].constater(), Issue::Fait(Some(_))));
    assert_eq!(actes[1].constater(), Issue::PasFait);
    assert_eq!(actes[2].constater(), Issue::Inconnu);
    // Arrivé, puis remplacé par autre chose : ce n'est plus ce qui a été déplacé.
    fs::write(monde.a("x/a"), "autre").unwrap();
    assert_eq!(actes[0].constater(), Issue::Inconnu);
}

#[tokio::test]
async fn arretee_la_liste_ne_finit_pas_et_ce_qui_est_fait_se_defait() {
    let monde = Monde::new(&[("a", b"a")]);
    let annulation = Annulation::new();
    /// L'utilisateur accorde, puis arrête aussitôt la réponse.
    struct PuisArrete<'a>(&'a Annulation);
    impl Accord for PuisArrete<'_> {
        fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
            Box::pin(async {
                self.0.annuler();
                true
            })
        }
    }
    let contexte = Contexte {
        accord: &PuisArrete(&annulation),
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: Some(Arc::new(monde.temoin.clone())),
    };
    let arrete = monde
        .boite()
        .appeler(NOM, &liste(&[("a", "b")]).to_string(), &contexte)
        .await;
    assert!(arrete.is_err());
    assert_eq!(monde.lire("a").unwrap(), b"a");
    assert!(monde.temoin.faits(0).is_empty());
}

#[tokio::test]
async fn d_un_disque_a_l_autre_un_fichier_se_copie_se_relit_puis_part_un_dossier_est_refuse() {
    // Un dossier d'un autre disque, à donner : aucun n'est supposé là.
    let Some(autre) = std::env::var_os("AXOLITHE_ESSAI_AUTRE_DISQUE").map(PathBuf::from) else {
        eprintln!("AXOLITHE_ESSAI_AUTRE_DISQUE n'est pas donné : essai passé sans lui");
        return;
    };
    let autre = tempfile::tempdir_in(autre).unwrap();
    let la = |nom: &str| autre.path().join(nom);
    let monde = Monde::new(&[
        ("a.txt", b"a"),
        ("seul.txt", b"s"),
        ("pris.txt", b"p"),
        ("dossier/x", b"x"),
    ]);
    en_lecture_seule(&monde.a("seul.txt"), true);
    fs::write(la("pris.txt"), "autre").unwrap();
    let date = |chemin: &Path| fs::metadata(chemin).unwrap().modified().unwrap();
    let avant = date(&monde.a("a.txt"));
    let vers = |nom: &str| la(nom).to_string_lossy().into_owned();
    let (a, seul, pris, dossier) = (vers("neuf/a.txt"), vers("seul.txt"), vers("pris.txt"), vers("dossier"));
    let rendu = monde
        .faire(
            NOM,
            liste(&[
                ("a.txt", &a),
                ("seul.txt", &seul),
                ("pris.txt", &pris),
                ("dossier", &dossier),
            ]),
        )
        .await
        .unwrap();
    assert_eq!(
        rendu,
        format!(
            "Moved 2 of 4. Skipped 2:\n- pris.txt -> {pris}: destination already exists\n- dossier -> {dossier}: only files can go to another drive, not folders or links"
        )
    );
    assert_eq!(fs::read(la("neuf/a.txt")).unwrap(), b"a");
    assert_eq!(date(&la("neuf/a.txt")), avant);
    assert!(fs::metadata(la("seul.txt")).unwrap().permissions().readonly());
    assert_eq!(fs::read(la("pris.txt")).unwrap(), b"autre");
    assert_eq!((monde.lire("a.txt"), monde.lire("seul.txt")), (None, None));
    assert_eq!(monde.temoin.defaire(0), [Ok(()), Ok(())]);
    assert_eq!(monde.lire("a.txt").unwrap(), b"a");
    // Rien ne reste là-bas : ni la copie de travail, ni le dossier.
    let restes: Vec<_> = fs::read_dir(autre.path())
        .unwrap()
        .map(|entree| entree.unwrap().file_name())
        .collect();
    assert_eq!(restes, ["pris.txt"]);
    en_lecture_seule(&monde.a("seul.txt"), false);
}

/// La demande d'une liste, refusée : ce qu'elle dit d'elle-même, et ses lignes.
async fn demande(monde: &Monde, boite: &Boite, paires: &[(&str, &str)]) -> (Deplacements, String) {
    let accord = Repond::new(false);
    monde.avec(boite, NOM, liste(paires), &accord).await.unwrap_err();
    let demande = accord.demandes().remove(0);
    let ecrit = demande.ecrit.unwrap();
    assert_eq!(ecrit.reste, 0);
    (*demande.deplacements.unwrap(), ecrit.texte)
}

#[tokio::test]
async fn la_demande_dit_d_avance_ce_qui_ne_bougera_pas_la_liste_jouee_dans_l_ordre() {
    let monde = Monde::new(&[
        ("Factures/scan1.pdf", b"1"),
        ("Factures/scan2.pdf", b"2"),
        ("Factures/scan3.pdf", b"3"),
        ("Factures/a", b"a"),
        ("Factures/pris.pdf", b"p"),
        ("Factures/2025/EDF/01.pdf", b"x"),
        ("Factures/donnees/cles.json", b"secret"),
    ]);
    let avant = monde.tout();
    let boite = monde.boite_sur(
        Workspace::dossier(&monde.racine())
            .unwrap()
            .avec_secrets(&[monde.a("Factures/donnees/cles.json")]),
    );
    let paires = [
        ("Factures/scan1.pdf", "Factures/2026/EDF/01.pdf"),
        // Deux fois le même nom : le second trouve la place que le premier vient de prendre.
        ("Factures/scan2.pdf", "Factures/2026/EDF/01.pdf"),
        // Une place prise au départ, libérée plus haut dans la liste ; un nom qui n'existe que par elle.
        ("Factures/pris.pdf", "Factures/2026/Free.pdf"),
        ("Factures/scan2.pdf", "Factures/pris.pdf"),
        ("Factures/a", "Factures/b"),
        ("Factures/b", "Factures/c"),
        ("Factures/a", "Factures/d"),
        ("Factures/jamais.pdf", "Factures/x.pdf"),
        // Un dossier et ce qu'il contient, sous son nouveau nom.
        ("Factures/2025", "Factures/Avant"),
        ("Factures/Avant/EDF/01.pdf", "Factures/2025.pdf"),
        ("Factures/Avant", "Factures/Avant/dedans"),
        ("Factures/scan3.pdf", "Factures/scan3.pdf"),
        ("Factures/scan3.pdf", "Factures/2026/EDF/01.pdf/sous.pdf"),
        ("Factures/scan1.pdf", "Factures/z"),
        ("Factures/donnees", "Factures/y"),
        ("Factures/c", "Factures/2026/Free.pdf/sous"),
    ];
    let (dite, lignes) = demande(&monde, &boite, &paires).await;
    assert_eq!(
        dite,
        Deplacements {
            endroits: dite.endroits.clone(),
            total: 16,
            // 2025, puis Avant dans lui-même.
            dossiers: 2,
            // scan2 → 01.pdf, scan3 et c sous un fichier.
            pris: 3,
            absents: 3,
            // Avant dans lui-même, scan3 au même endroit, les données d'Axolithe.
            refuses: 3,
            dossier: Some(monde.a("Factures")),
        }
    );
    let attendues = [
        "scan1.pdf  →  2026/EDF/01.pdf",
        "scan2.pdf  →  2026/EDF/01.pdf",
        "pris.pdf  →  2026/Free.pdf",
    ];
    let lignes: Vec<String> = lignes.lines().map(|ligne| ligne.replace('\\', "/")).collect();
    assert_eq!((lignes.len(), &lignes[..3]), (16, &attendues.map(String::from)[..]));
    assert_eq!(monde.tout(), avant);
    // Accordée, elle fait exactement cela (`Monde::avec` compare la demande et ce qui s'est fait).
    let rendu = monde
        .avec(&boite, NOM, liste(&paires), &Repond::new(true))
        .await
        .unwrap();
    assert!(rendu.starts_with("Moved 7 of 16. Skipped 9:\n"), "{rendu}");
    // Ce qu'un autre programme tient ne bougera pas non plus.
    #[cfg(windows)]
    {
        let _tenu = tenir(&monde.a("Factures/c"));
        let paires = [("Factures/c", "Factures/t"), ("Factures/pris.pdf", "Factures/u")];
        let (dite, _) = demande(&monde, &boite, &paires).await;
        assert_eq!((dite.total, dite.refuses, dite.pris, dite.absents), (2, 1, 0, 0));
    }
    // Tout est déjà pris : rien ne se demande, et le modèle lit pourquoi.
    let accord = Repond::new(true);
    let rien = monde
        .avec(&boite, NOM, liste(&[("Factures/c", "Factures/pris.pdf")]), &accord)
        .await;
    assert!(rien.unwrap_err().contains("destination already exists"));
    assert!(accord.demandes().is_empty());
}

#[tokio::test]
async fn le_dossier_de_la_demande_est_le_plus_petit_qui_contient_tout() {
    let monde = Monde::new(&[("a/x/1", b"1"), ("a/y/2", b"2")]);
    let boite = monde.boite();
    let (dite, _) = demande(&monde, &boite, &[("a/x/1", "a/x/un"), ("a/y/2", "a/z/deux")]).await;
    assert_eq!(dite.dossier, Some(monde.a("a")));
    // Un dossier qui part est dans le sien, pas le sien.
    let (dite, lignes) = demande(&monde, &boite, &[("a", "b")]).await;
    assert_eq!(
        (dite.dossier, dite.dossiers, lignes.as_str()),
        (Some(monde.racine()), 1, "a  →  b")
    );
    let (dite, lignes) = demande(&monde, &boite, &[("a/x/1", "../ailleurs/1")]).await;
    assert_eq!(dite.dossier.as_deref(), Some(monde.racine().parent().unwrap()));
    assert_eq!(lignes.replace('\\', "/"), "travail/a/x/1  →  ailleurs/1");
}

/// La demande nomme l'endroit où chaque chose se trouve et ira, pas le lien qui y mène ; un lien déplacé reste lui-même.
#[tokio::test]
async fn la_demande_dit_ou_menent_les_liens() {
    let monde = Monde::new(&[("a.txt", b"a"), ("b.txt", b"b")]);
    joindre(&monde.temp.path().join("ailleurs"), &monde.a("lien"));
    let accord = Repond::new(false);
    let paires = [
        ("a.txt", "lien/a.txt"),
        ("b.txt", "c.txt"),
        ("lien", "autre"),
        ("c.txt", "autre/"),
    ];
    monde
        .avec(&monde.boite(), NOM, liste(&paires), &accord)
        .await
        .unwrap_err();
    let demande = accord.demandes().remove(0);
    assert!(demande.detail.starts_with("a.txt → "), "{}", demande.detail);
    assert!(demande.detail.ends_with("/ailleurs/a.txt (+3)"), "{}", demande.detail);
    let deplacements = demande.deplacements.unwrap();
    assert_eq!(deplacements.dossier.as_deref(), monde.racine().parent());
    assert_eq!(
        demande.ecrit.unwrap().texte.replace('\\', "/"),
        "travail/a.txt  →  ailleurs/a.txt
travail/b.txt  →  travail/c.txt
travail/lien  →  travail/autre
travail/c.txt  →  ailleurs/c.txt"
    );
}

/// Un serveur du réseau n'est pas joint avant l'accord : rien n'y est compté.
#[cfg(windows)]
#[tokio::test]
async fn vers_un_serveur_du_reseau_rien_n_est_prevu() {
    let monde = Monde::new(&[("a.txt", b"a"), ("b.txt", b"b")]);
    let debut = Instant::now();
    let paires = [
        ("a.txt", r"\\serveur-qui-n-existe-pas\partage\a.txt"),
        ("absent", "b.txt"),
    ];
    let (dite, lignes) = demande(&monde, &monde.boite(), &paires).await;
    assert!(debut.elapsed().as_millis() < 1000, "{:?}", debut.elapsed());
    assert_eq!(
        (dite.total, dite.pris, dite.absents, dite.refuses, dite.dossiers),
        (2, 0, 0, 0, 0)
    );
    assert_eq!((dite.dossier, dite.endroits[0].1), (None, Lieu::Reseau));
    assert!(
        lignes.contains(r"a.txt  →  \\serveur-qui-n-existe-pas\partage\a.txt"),
        "{lignes}"
    );
}

/// Un lien que la liste déplace d'abord mène encore dehors sous son nouveau nom, qu'il ait été écrit ou suivi par un autre.
#[tokio::test]
async fn ce_qui_passe_par_un_lien_que_la_liste_vient_de_deplacer_se_demande_dehors() {
    for paires in [
        [("lien", "d"), ("f.txt", "d/f.txt")],
        [("lien", "vise"), ("f.txt", "autre/f.txt")],
    ] {
        let monde = Monde::new(&[("f.txt", b"f"), ("vise/x", b"x")]);
        joindre(&monde.a("vise"), &monde.a("autre"));
        fs::remove_dir_all(monde.a("vise")).unwrap();
        joindre(&monde.temp.path().join("ailleurs"), &monde.a("lien"));
        let accord = Repond::new(false);
        monde
            .avec(&monde.boite(), NOM, liste(&paires), &accord)
            .await
            .unwrap_err();
        let demande = accord.demandes().remove(0);
        assert_eq!(demande.lieu, Lieu::Dehors, "{paires:?}");
        assert!(demande.chemin.ends_with("ailleurs"), "{:?}", demande.chemin);
    }
}

/// Le même dossier par son nom court (« RUNNER~1 »), dans un lien ou écrit par le modèle : la demande ne s'y trompe pas.
/// (Un disque sans noms courts rend le nom entier : l'essai y passe sans rien prouver.)
#[cfg(windows)]
#[tokio::test]
async fn un_nom_court_est_le_meme_endroit_que_son_nom_entier() {
    use std::os::windows::process::CommandExt as _;
    for lien_court in [true, false] {
        let monde = Monde::new(&[("f.txt", b"f"), ("un dossier au nom long/vise/x", b"x")]);
        let long = monde.a("un dossier au nom long");
        let court = std::process::Command::new("cmd")
            .raw_arg(format!("/d /c for %I in (\"{}\") do @echo %~sI", long.display()))
            .output()
            .unwrap();
        let court = PathBuf::from(String::from_utf8_lossy(&court.stdout).trim());
        assert!(court.join("vise/x").is_file(), "{}", court.display());
        let (du_lien, ecrit) = if lien_court { (&court, &long) } else { (&long, &court) };
        joindre(&du_lien.join("vise"), &monde.a("autre"));
        fs::remove_dir_all(long.join("vise")).unwrap();
        joindre(&monde.ailleurs(""), &monde.a("lien"));
        // Un lien déplacé là où un autre mène : le fichier qui passe par eux part dehors.
        let vise = ecrit.join("vise");
        let paires = [("lien", vise.to_str().unwrap()), ("f.txt", "autre/f.txt")];
        let accord = Repond::new(false);
        let refus = monde.avec(&monde.boite(), NOM, liste(&paires), &accord).await;
        refus.unwrap_err();
        let demande = accord.demandes().remove(0);
        assert_eq!(demande.lieu, Lieu::Dehors, "lien court : {lien_court}");
        assert!(demande.chemin.ends_with("ailleurs"), "{:?}", demande.chemin);
    }
}

#[tokio::test]
async fn un_dossier_deplace_deux_fois_la_ou_ce_qu_il_contient_se_lance_se_demande() {
    let monde = Monde::new(&[("x/settings.json", b"{}")]);
    let accord = Repond::new(false);
    monde
        .avec(&monde.boite(), NOM, liste(&[("x", "y"), ("y", ".claude")]), &accord)
        .await
        .unwrap_err();
    assert_eq!(accord.demandes()[0].lieu, Lieu::SeLance);
}

/// Windows ne distingue pas les majuscules : c'est le même dossier.
#[cfg(windows)]
#[tokio::test]
async fn le_dossier_de_travail_ecrit_en_majuscules_ne_se_deplace_pas_non_plus() {
    let monde = Monde::new(&[("a.txt", b"a")]);
    let rendu = monde.faire(NOM, liste(&[("../TRAVAIL", "../parti")])).await;
    assert!(
        rendu.unwrap_err().contains("the working directory itself cannot move"),
        "il est parti"
    );
    assert_eq!(monde.lire("a.txt").unwrap(), b"a");
}

#[tokio::test]
async fn ce_que_la_conversation_a_lu_d_un_fichier_le_suit_sous_son_nouveau_nom() {
    let monde = Monde::new(&[("d/a.txt", b"un"), ("x", b"x"), ("y", b"y")]);
    let (boite, oui) = (monde.boite(), Repond::new(true));
    let faire = async |outil: &str, arguments: Value| monde.avec(&boite, outil, arguments, &oui).await;
    for lu in ["d/a.txt", "x", "y"] {
        faire("read", json!({ "path": lu })).await.unwrap();
    }
    faire(NOM, liste(&[("d", "e"), ("e/a.txt", "b.txt")])).await.unwrap();
    // L'utilisateur y écrit : le modèle ne l'efface pas sans l'avoir lu.
    fs::write(monde.a("b.txt"), "de l'utilisateur").unwrap();
    let refus = faire("write", json!({ "path": "b.txt", "content": "du modèle" })).await;
    assert!(refus.unwrap_err().contains("b.txt has changed on disk"));
    assert_eq!(monde.lire("b.txt").unwrap(), b"de l'utilisateur");
    // Deux noms échangés : personne d'autre n'a rien changé.
    faire(NOM, liste(&[("x", "z"), ("y", "x"), ("z", "y")])).await.unwrap();
    faire("edit", json!({ "path": "x", "oldString": "y", "newString": "yy" }))
        .await
        .unwrap();
    assert_eq!(monde.lire("x").unwrap(), b"yy");
}

/// Sa demande n'annonce pas un déplacement que Windows refusera, et rien ne se demande pour lui seul.
#[cfg(windows)]
#[tokio::test]
async fn un_nom_que_windows_refuse_se_sait_avant_de_demander() {
    let monde = Monde::new(&[("a.txt", b"a"), ("b.txt", b"b")]);
    let impossible = ("a.txt", "compte rendu : lundi.txt");
    let (dite, _) = demande(&monde, &monde.boite(), &[impossible, ("b.txt", "c.txt")]).await;
    assert_eq!((dite.total, dite.refuses), (2, 1));
    let accord = Repond::new(true);
    let refus = monde.avec(&monde.boite(), NOM, liste(&[impossible]), &accord).await;
    assert!(refus.unwrap_err().contains("os error 123"));
    assert!(accord.demandes().is_empty());
}

/// OneDrive marque ainsi un fichier resté en ligne ; le lire le téléchargerait.
#[cfg(windows)]
#[tokio::test]
async fn un_fichier_reste_en_ligne_se_deplace_sans_etre_lu_et_revient() {
    let monde = Monde::new(&[("photo.jpg", b"photo")]);
    let marque = std::process::Command::new("attrib")
        .arg("+O")
        .arg(monde.a("photo.jpg"))
        .status()
        .unwrap();
    assert!(marque.success());
    monde
        .faire(NOM, liste(&[("photo.jpg", "Photos/photo.jpg")]))
        .await
        .unwrap();
    let (_, arrivee) = monde.temoin.faits(0).remove(0);
    let etat = arrivee.unwrap().etat.unwrap();
    assert_eq!((etat.taille, etat.empreinte), (5, None));
    assert_eq!(monde.temoin.defaire(0), [Ok(())]);
    assert!(monde.a("photo.jpg").exists());
}
