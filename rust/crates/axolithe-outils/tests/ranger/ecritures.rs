//! `write` et `edit` : ce qu'ils gardent avant d'écrire, et ce que défaire rend.

use serde_json::json;

use super::*;
use axolithe_outils::changements::{Avant, CONTENU_MAX, Perte};

#[tokio::test]
async fn un_fichier_modifie_remplace_ou_cree_redevient_comme_avant_puis_se_retablit() {
    let monde = Monde::new(&[("notes.txt", b"un\r\ndeux\r\n"), ("gros/vieux.md", b"ancien")]);
    let avant = monde.tout();
    monde
        .faire(
            "edit",
            json!({"path": "notes.txt", "oldString": "deux", "newString": "trois"}),
        )
        .await
        .unwrap();
    monde
        .faire("write", json!({"path": "gros/vieux.md", "content": "neuf"}))
        .await
        .unwrap();
    monde
        .faire("write", json!({"path": "neuf/dedans/a.txt", "content": "a"}))
        .await
        .unwrap();
    // Un second passage sur un fichier déjà changé : la réponse le rend quand même tel qu'il était avant elle.
    monde
        .faire("write", json!({"path": "neuf/dedans/a.txt", "content": "encore"}))
        .await
        .unwrap();
    let apres = monde.tout();
    let fin = monde.temoin.annonces();
    assert_eq!(monde.temoin.defaire(0), vec![Ok(()); 4]);
    // Les dossiers créés pour elle sont repartis aussi.
    assert_eq!(monde.tout(), avant);
    // Défaire se défait, par le même chemin.
    assert_eq!(monde.temoin.defaire(fin), vec![Ok(()); 4]);
    assert_eq!(monde.tout(), apres);
}

#[tokio::test]
async fn un_fichier_en_windows_1252_ou_en_utf_16_revient_octet_pour_octet() {
    let utf_16: Vec<u8> = "\u{feff}été\r\nfin\r\n"
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    let monde = Monde::new(&[("vieux.txt", b"d\xe9j\xe0\r\nfin\n"), ("seize.txt", &utf_16)]);
    let avant = monde.tout();
    for chemin in ["vieux.txt", "seize.txt"] {
        monde
            .faire(
                "edit",
                json!({"path": chemin, "oldString": "fin", "newString": "début"}),
            )
            .await
            .unwrap();
        monde
            .faire("write", json!({"path": chemin, "content": "tout autre chose"}))
            .await
            .unwrap();
    }
    assert_ne!(monde.tout(), avant);
    assert_eq!(monde.temoin.defaire(0), vec![Ok(()); 4]);
    assert_eq!(monde.tout(), avant);
}

#[tokio::test]
async fn un_fichier_change_depuis_n_est_pas_touche_une_date_changee_seule_ne_compte_pas() {
    let monde = Monde::new(&[("a.txt", b"a"), ("b.txt", b"b"), ("c.txt", b"c"), ("d.txt", b"d")]);
    for chemin in ["a.txt", "b.txt", "c.txt", "d.txt", "neuf.txt"] {
        monde
            .faire("write", json!({"path": chemin, "content": "Axolithe"}))
            .await
            .unwrap();
    }
    fs::write(monde.a("a.txt"), "par vous").unwrap();
    // (La même taille.)
    monde.mettre("b.txt", "AXOLITHE");
    fs::remove_file(monde.a("c.txt")).unwrap();
    // Enregistré de nouveau à l'identique : il est toujours tel qu'Axolithe l'a laissé.
    fs::remove_file(monde.a("d.txt")).unwrap();
    fs::write(monde.a("d.txt"), "Axolithe").unwrap();
    fs::write(monde.a("neuf.txt"), "gardez-moi").unwrap();
    assert_eq!(
        monde.temoin.defaire(0),
        [
            Err(Raison::Change),
            Ok(()),
            Err(Raison::Absent),
            Err(Raison::Change),
            Err(Raison::Change)
        ]
    );
    assert_eq!(monde.lire("a.txt").unwrap(), b"par vous");
    assert_eq!(monde.lire("b.txt").unwrap(), b"AXOLITHE");
    assert_eq!(monde.lire("c.txt"), None);
    assert_eq!(monde.lire("d.txt").unwrap(), b"d");
    assert_eq!(monde.lire("neuf.txt").unwrap(), b"gardez-moi");
}

#[tokio::test]
async fn un_fichier_en_lecture_seule_ou_tenu_ne_bouge_pas_et_la_raison_est_rendue() {
    let monde = Monde::new(&[("a.txt", b"a")]);
    for chemin in ["a.txt", "neuf.txt"] {
        monde
            .faire("write", json!({"path": chemin, "content": "Axolithe"}))
            .await
            .unwrap();
        en_lecture_seule(&monde.a(chemin), true);
    }
    let rendus = monde.temoin.defaire(0);
    assert!(
        rendus.iter().all(|rendu| matches!(rendu, Err(Raison::Refuse(_)))),
        "{rendus:?}"
    );
    for chemin in ["a.txt", "neuf.txt"] {
        assert_eq!(monde.lire(chemin).unwrap(), b"Axolithe");
        en_lecture_seule(&monde.a(chemin), false);
    }
    #[cfg(windows)]
    {
        let tenus = [tenir(&monde.a("a.txt")), tenir(&monde.a("neuf.txt"))];
        let rendus = monde.temoin.defaire(0);
        assert!(
            rendus.iter().all(|rendu| matches!(rendu, Err(Raison::Refuse(_)))),
            "{rendus:?}"
        );
        drop(tenus);
    }
    // Rien n'en a souffert : une fois libres, ils reviennent.
    assert_eq!(monde.temoin.defaire(0), [Ok(()), Ok(())]);
    assert_eq!(monde.tout(), [("a.txt".to_string(), b"a".to_vec())]);
}

#[tokio::test]
async fn une_place_reprise_n_est_pas_ecrasee_en_retablissant() {
    let monde = Monde::new(&[]);
    monde
        .faire("write", json!({"path": "a.txt", "content": "Axolithe"}))
        .await
        .unwrap();
    let fin = monde.temoin.annonces();
    assert_eq!(monde.temoin.defaire(0), [Ok(())]);
    fs::write(monde.a("a.txt"), "à vous").unwrap();
    assert_eq!(monde.temoin.defaire(fin), [Err(Raison::PlacePrise)]);
    assert_eq!(monde.lire("a.txt").unwrap(), "à vous".as_bytes());
}

#[tokio::test]
async fn ce_qui_ne_se_garde_pas_n_arrete_pas_le_travail_et_ne_se_defait_pas() {
    let lourd = vec![b'x'; usize::try_from(CONTENU_MAX).unwrap() + 1];
    let monde = Monde::new(&[("lourd.txt", &lourd), ("a.txt", b"a")]);
    monde
        .faire("write", json!({"path": "lourd.txt", "content": "court"}))
        .await
        .unwrap();
    assert_eq!(monde.lire("lourd.txt").unwrap(), b"court");
    assert!(matches!(
        &monde.temoin.faits(0)[0].0,
        Acte::Ecrit {
            avant: Avant::Perdu(Perte::TropGros),
            ..
        }
    ));
    assert_eq!(monde.temoin.defaire(0), [Err(Raison::Perdu(Perte::TropGros))]);
    // Le disque des traces plein : l'outil écrit quand même.
    let depuis = monde.temoin.annonces();
    monde.temoin.0.lock().unwrap().plein = true;
    monde
        .faire("write", json!({"path": "a.txt", "content": "Axolithe"}))
        .await
        .unwrap();
    assert_eq!(monde.lire("a.txt").unwrap(), b"Axolithe");
    assert_eq!(monde.temoin.defaire(depuis), [Err(Raison::TropAncien)]);
    // Et défaire ne détruit rien qu'il ne sache rendre : un fichier créé reste tant que son contenu ne se garde pas.
    let depuis = monde.temoin.annonces();
    monde
        .faire("write", json!({"path": "neuf.txt", "content": "seul exemplaire"}))
        .await
        .unwrap();
    assert_eq!(monde.temoin.defaire(depuis), [Err(Raison::Perdu(Perte::PasGarde))]);
    assert_eq!(monde.lire("neuf.txt").unwrap(), b"seul exemplaire");
}

#[tokio::test]
async fn une_panne_entre_la_trace_et_le_changement_ne_ment_pas() {
    let monde = Monde::new(&[("a.txt", b"a"), ("b.txt", b"b")]);
    monde.temoin.0.lock().unwrap().coupe = true;
    monde
        .faire("write", json!({"path": "a.txt", "content": "Axolithe"}))
        .await
        .unwrap();
    monde
        .faire("write", json!({"path": "neuf.txt", "content": "Axolithe"}))
        .await
        .unwrap();
    let actes: Vec<Acte> = {
        let vu = monde.temoin.0.lock().unwrap();
        assert!(vu.annonces.iter().all(|(_, issue)| issue.is_none()));
        vu.annonces.iter().map(|(actes, _)| actes[0].clone()).collect()
    };
    // Coupé après l'écriture : elle a eu lieu, le disque le dit.
    assert_eq!(actes[0].constater(), Issue::Fait(None));
    assert_eq!(actes[1].constater(), Issue::Fait(None));
    // Coupé avant : rien n'a changé.
    fs::write(monde.a("a.txt"), "a").unwrap();
    fs::remove_file(monde.a("neuf.txt")).unwrap();
    assert_eq!(actes[0].constater(), Issue::PasFait);
    assert_eq!(actes[1].constater(), Issue::PasFait);
    // Coupé pendant : ni l'un ni l'autre, et personne ne prétend le savoir.
    fs::write(monde.a("a.txt"), "Moo").unwrap();
    fs::write(monde.a("neuf.txt"), "").unwrap();
    assert_eq!(actes[0].constater(), Issue::Inconnu);
    assert_eq!(actes[1].constater(), Issue::Inconnu);
}

/// Sur un disque débranché, Windows dit « introuvable » de tout : ni retiré, ni jamais écrit pour autant.
#[cfg(windows)]
#[test]
fn un_disque_debranche_ne_dit_rien_de_ses_fichiers() {
    let lettre = ('D'..='Z')
        .rev()
        .find(|l| !Path::new(&format!("{l}:\\")).is_dir())
        .unwrap();
    let chemin = PathBuf::from(format!("{lettre}:\\notes.txt"));
    let contenu = Contenu::de(b"Axolithe");
    let dit = "notes.txt".to_string();
    let retire = Acte::Retire {
        chemin: chemin.clone(),
        dit: dit.clone(),
        contenu: contenu.clone(),
    };
    let ecrit = Acte::Ecrit {
        chemin,
        dit,
        avant: Avant::Absent,
        apres: contenu,
        dossiers: Vec::new(),
    };
    assert_eq!(
        [retire.constater(), ecrit.constater()],
        [Issue::Inconnu, Issue::Inconnu]
    );
}

#[tokio::test]
async fn a_travers_une_jonction_le_vrai_fichier_revient_et_un_lien_mis_depuis_n_est_pas_suivi() {
    let monde = Monde::new(&[]);
    fs::write(monde.ailleurs("a.txt"), "a").unwrap();
    joindre(&monde.temp.path().join("ailleurs"), &monde.a("lien"));
    monde
        .faire("write", json!({"path": "lien/a.txt", "content": "Axolithe"}))
        .await
        .unwrap();
    assert_eq!(fs::read(monde.ailleurs("a.txt")).unwrap(), b"Axolithe");
    assert_eq!(monde.temoin.defaire(0), [Ok(())]);
    assert_eq!(fs::read(monde.ailleurs("a.txt")).unwrap(), b"a");
    // Le dossier devenu un lien vers un autre, où le même contenu se trouve : ce n'est plus le fichier d'Axolithe.
    let depuis = monde.temoin.annonces();
    monde
        .faire("write", json!({"path": "dossier/b.txt", "content": "Axolithe"}))
        .await
        .unwrap();
    fs::rename(monde.a("dossier"), monde.a("parti")).unwrap();
    fs::write(monde.ailleurs("b.txt"), "Axolithe").unwrap();
    joindre(&monde.temp.path().join("ailleurs"), &monde.a("dossier"));
    assert_eq!(monde.temoin.defaire(depuis), [Err(Raison::Change)]);
    assert_eq!(fs::read(monde.ailleurs("b.txt")).unwrap(), b"Axolithe");
    assert_eq!(monde.lire("parti/b.txt").unwrap(), b"Axolithe");
}

#[tokio::test]
async fn un_chemin_tres_long_avec_des_accents_et_des_espaces_revient() {
    let monde = Monde::new(&[]);
    let long = format!(
        "{}/été à Lyon.txt",
        ["un très long dossier, avec des accents éàü"; 8].join("/")
    );
    assert!(monde.a(&long).as_os_str().len() > 300);
    monde
        .faire("write", json!({"path": long, "content": "é"}))
        .await
        .unwrap();
    assert_eq!(monde.lire(&long).unwrap(), "é".as_bytes());
    assert_eq!(monde.temoin.defaire(0), [Ok(())]);
    assert_eq!(monde.tout(), []);
}

#[tokio::test]
async fn une_commande_qui_ne_fait_pas_que_lire_est_notee() {
    let monde = Monde::new(&[("a.txt", b"a")]);
    monde.faire("shell", json!({"command": "ls"})).await.unwrap();
    let lues = monde.temoin.0.lock().unwrap().commandes;
    monde
        .faire("shell", json!({"command": "echo b > b.txt"}))
        .await
        .unwrap();
    assert_eq!((lues, monde.temoin.0.lock().unwrap().commandes), (0, 1));
    assert_eq!(monde.temoin.annonces(), 0);
    // Ratée ou coupée au bout de son temps, sa fin se dit aussi.
    for arguments in [
        json!({"command": "echo c > c.txt; exit 3"}),
        json!({"command": "sleep 30", "timeout": 300}),
    ] {
        monde.faire("shell", arguments).await.unwrap();
    }
    let vu = monde.temoin.0.lock().unwrap();
    assert_eq!((vu.commandes, vu.finies), (3, 3));
}

/// « note: un.txt » : Windows cacherait le contenu derrière un fichier « note » vide.
#[cfg(windows)]
#[tokio::test]
async fn un_nom_avec_deux_points_est_refuse_au_lieu_de_cacher_le_contenu() {
    let monde = Monde::new(&[]);
    let refus = monde
        .faire("write", json!({ "path": "note: un.txt", "content": "bonjour" }))
        .await;
    assert!(refus.unwrap_err().starts_with("Error: Unable to write note: un.txt"));
    assert_eq!(monde.tout(), []);
    assert_eq!(monde.temoin.annonces(), 0);
}
