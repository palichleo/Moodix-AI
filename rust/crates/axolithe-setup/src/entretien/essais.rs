use super::*;
use crate::essais_communs::{Muet, choix, faux_paquet};
use crate::installation::{Provenance, installer_le_programme};

async fn installe(ici: &Path, racine: &Path, choix_modifie: impl FnOnce(&mut Choix)) -> (Disposition, Choix, PathBuf) {
    let mut choix = choix(racine);
    choix_modifie(&mut choix);
    let paquet = faux_paquet(ici, "0.7.0");
    let provenance = Provenance::Locale(SourcePaquet::Fichier(paquet.clone()));
    let (disposition, _) = installer_le_programme(&choix, &provenance, &Muet::new()).await.unwrap();
    (disposition, choix, paquet)
}

#[tokio::test]
async fn reparer_remet_ce_qui_manque_et_rien_d_autre() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, paquet) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    let version = disposition.version("0.7.0");
    fs::write(version.join("public/index.html"), b"abime").unwrap();
    fs::remove_file(disposition.lanceur()).unwrap();
    fs::write(choix.emplacements.donnees.join("a-moi.txt"), b"x").unwrap();
    // Sans paquet : refusé, avec la version nommée.
    let sans = reparer(&disposition, None, |_, _| {}).unwrap_err();
    assert_eq!(sans.code, Code::ReparationSansPaquet);
    let fait = reparer(&disposition, Some(&SourcePaquet::Fichier(paquet)), |_, _| {}).unwrap();
    assert_eq!(fait.remis, vec!["public/index.html".to_string()]);
    assert_eq!(
        fs::read(version.join("public/index.html")).unwrap(),
        b"<!doctype html>0.7.0"
    );
    assert!(disposition.lanceur().is_file());
    assert!(choix.emplacements.donnees.join("a-moi.txt").is_file());
    desinstaller(&disposition, false, false).unwrap();
}

#[tokio::test]
async fn desinstaller_garde_les_creations_sauf_case_cochee() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    let e = &choix.emplacements;
    fs::create_dir_all(e.donnees.join("output")).unwrap();
    fs::write(e.donnees.join("output/image.png"), b"png").unwrap();
    fs::write(e.modeles.join("modele.gguf"), b"gguf").unwrap();
    let fait = desinstaller(&disposition, false, false).unwrap();
    assert!(fait.restes.is_empty(), "{:?}", fait.restes);
    assert!(!e.programme.exists());
    assert!(!e.configuration.join("dossiers.json").exists());
    if let Some(menu) = &e.menu {
        assert!(fs::read_dir(menu).map(|mut d| d.next().is_none()).unwrap_or(true));
    }
    assert!(e.donnees.join("output/image.png").is_file());
    assert!(e.modeles.join("modele.gguf").is_file());
}

/// L'avancée monte sans redescendre et finit entière, que les créations partent ou non.
#[tokio::test]
async fn desinstaller_dit_ou_elle_en_est() {
    for tout in [false, true] {
        let ici = tempfile::tempdir().unwrap();
        let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
        fs::write(choix.emplacements.donnees.join("a-moi.txt"), b"x").unwrap();
        let dites = std::cell::RefCell::new(Vec::new());
        desinstaller_en_disant(&disposition, tout, tout, |fait, total| {
            dites.borrow_mut().push((fait, total))
        })
        .unwrap();
        let dites = dites.into_inner();
        assert_eq!(dites.first().unwrap().0, 0);
        let (fait, total) = *dites.last().unwrap();
        assert_eq!(fait, total);
        assert!(
            dites
                .windows(2)
                .all(|deux| deux[0].0 <= deux[1].0 && deux[0].1 == deux[1].1)
        );
    }
}

/// Une autre installation a réécrit `dossiers.json` (commun à la machine) depuis : désinstaller celle-ci le laisse.
#[tokio::test]
async fn desinstaller_garde_le_dossiers_json_d_une_autre_installation() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    let commun = choix.emplacements.configuration.join("dossiers.json");
    let autre = serde_json::json!({ "programme": ici.path().join("autre"), "donnees": "/a", "modeles": "/b" });
    fs::write(&commun, autre.to_string()).unwrap();
    let fait = desinstaller(&disposition, false, false).unwrap();
    assert!(fait.restes.is_empty(), "{:?}", fait.restes);
    assert!(!choix.emplacements.programme.exists());
    assert_eq!(fs::read_to_string(&commun).unwrap(), autre.to_string());
}

#[tokio::test]
async fn les_cases_cochees_retirent_les_donnees_mais_jamais_un_dossier_de_modeles_choisi() {
    let ici = tempfile::tempdir().unwrap();
    let a_lui = ici.path().join("ses-modeles");
    fs::create_dir_all(&a_lui).unwrap();
    fs::write(a_lui.join("modele.safetensors"), b"poids").unwrap();
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |c| {
        c.emplacements.modeles = a_lui.clone()
    })
    .await;
    let e = &choix.emplacements;
    fs::create_dir_all(e.donnees.join("history/abc")).unwrap();
    fs::write(e.donnees.join("axolithe.sqlite"), b"base").unwrap();
    let avant = avant_desinstaller(&disposition).unwrap();
    assert!(avant.modeles_a_vous);
    let fait = desinstaller(&disposition, true, true).unwrap();
    assert!(fait.restes.is_empty(), "{:?}", fait.restes);
    assert!(
        !e.donnees.exists(),
        "le dossier des données créé par l'installeur, vidé, est retiré"
    );
    assert!(
        a_lui.join("modele.safetensors").is_file(),
        "un dossier de modèles choisi n'est jamais effacé"
    );
}

#[tokio::test]
async fn les_donnees_cochees_sans_les_modeles_gardent_les_modeles_dedans() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    let e = &choix.emplacements;
    assert!(e.modeles.starts_with(&e.donnees));
    fs::write(e.modeles.join("modele.gguf"), b"gguf").unwrap();
    fs::create_dir_all(e.donnees.join("output")).unwrap();
    // Ce que l'utilisateur a posé lui-même dans le dossier des données reste.
    fs::write(e.donnees.join("mes-notes.txt"), b"x").unwrap();
    desinstaller(&disposition, true, false).unwrap();
    assert!(e.modeles.join("modele.gguf").is_file());
    assert!(!e.donnees.join("output").exists());
    assert!(e.donnees.join("mes-notes.txt").is_file());
}

#[tokio::test]
async fn axolithe_ouvert_refuse_la_desinstallation() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = ecoute.local_addr().unwrap().port();
    let instance = choix.emplacements.donnees.join("axolithe.instance");
    fs::write(&instance, format!(r#"{{"pid":1,"port":{port},"version":"0.7.0"}}"#)).unwrap();
    assert_eq!(
        desinstaller(&disposition, false, false).unwrap_err().code,
        Code::InstallationAxolitheOuvert
    );
    assert!(disposition.actuelle().is_some(), "rien n'a été retiré");
    drop(ecoute);
    assert_eq!(ouvert::port(&choix.emplacements.donnees), None);
    desinstaller(&disposition, false, false).unwrap();
}

#[tokio::test]
async fn desinstaller_retire_aussi_ce_qu_une_mise_a_jour_a_mis_de_cote() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    fs::write(paquet::avec_suffixe(&disposition.installeur(), ".ancien"), b"x").unwrap();
    fs::write(paquet::avec_suffixe(&disposition.lanceur(), ".ancien"), b"x").unwrap();
    // Et ce qu'une écriture coupée a laissé à côté de son fichier.
    let coupee = format!("{}.6f0f26a6-0beb-49c3-96bc-0e8ebaacd550.tmp", disposition::INSTALLATION);
    fs::write(disposition.racine.join(coupee), b"{").unwrap();
    let fait = desinstaller(&disposition, false, false).unwrap();
    assert!(fait.restes.is_empty(), "{:?}", fait.restes);
    assert!(!choix.emplacements.programme.exists());
}

/// L'installeur fermé pendant « Mise à jour… » : rouvert, il reconnaît la mise à jour à finir (jamais une première
/// installation) ; le paquet de sa version la finit ; sans lui, elle est défaite et la version d'avant reste. Les
/// données et les raccourcis ne sont jamais touchés.
#[tokio::test]
async fn une_mise_a_jour_coupee_se_finit_ou_se_defait() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, ancien) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    assert!(mise_a_jour_a_finir(&disposition).is_none());
    fs::write(choix.emplacements.donnees.join("a-moi.txt"), b"x").unwrap();
    let neuf = ici.path().join("neuf");
    fs::create_dir_all(&neuf).unwrap();
    let paquet = faux_paquet(&neuf, "0.7.1");
    let couper = |paquet: &Path| {
        let paquet = paquet.to_path_buf();
        let installation = disposition.installation().unwrap();
        async move {
            let suivi = Muet {
                arret_a: Some(1),
                ..Muet::new()
            };
            let provenance = Provenance::Locale(SourcePaquet::Fichier(paquet));
            let coupee = installer_le_programme(&choix_de(&installation), &provenance, &suivi).await;
            assert_eq!(coupee.unwrap_err().code, Code::InstallationArretee);
        }
    };
    // Coupée, puis finie par le paquet de sa version.
    couper(&paquet).await;
    let journal = mise_a_jour_a_finir(&disposition).expect("une mise à jour à finir");
    assert_eq!(journal.version, "0.7.1");
    assert_eq!(
        disposition.actuelle().unwrap().version,
        "0.7.0",
        "la version d'avant se lance encore"
    );
    assert!(paquet_pour_finir(&journal, Some(SourcePaquet::Fichier(ancien.clone()))).is_none());
    let finir = paquet_pour_finir(&journal, Some(SourcePaquet::Fichier(paquet.clone()))).unwrap();
    assert_eq!(mettre_a_jour(&disposition, finir, |_, _| {}).await.unwrap(), "0.7.1");
    assert!(mise_a_jour_a_finir(&disposition).is_none());
    assert_eq!(disposition.actuelle().unwrap().version, "0.7.1");
    // Coupée de nouveau (vers 0.7.2), puis défaite faute de son paquet.
    let plus_neuf = ici.path().join("plus-neuf");
    fs::create_dir_all(&plus_neuf).unwrap();
    couper(&faux_paquet(&plus_neuf, "0.7.2")).await;
    assert!(mise_a_jour_a_finir(&disposition).is_some());
    let restes = installation::annuler_interrompue(&choix.emplacements.programme);
    assert!(restes.is_empty(), "{restes:?}");
    assert!(mise_a_jour_a_finir(&disposition).is_none());
    assert_eq!(disposition.actuelle().unwrap().version, "0.7.1");
    assert!(!disposition.version("0.7.2").exists());
    assert!(!paquet::avec_suffixe(&disposition.version("0.7.2"), ".partie").exists());
    let installation = disposition.installation().unwrap();
    assert_eq!(installation.donnees, choix.emplacements.donnees);
    assert!(
        installation.integration.menu.as_deref().is_some_and(Path::is_file),
        "les raccourcis restent"
    );
    assert_eq!(fs::read(choix.emplacements.donnees.join("a-moi.txt")).unwrap(), b"x");
    desinstaller(&disposition, false, false).unwrap();
}

#[tokio::test]
async fn un_installeur_plus_recent_met_a_jour_et_garde_tout() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    fs::write(choix.emplacements.donnees.join("a-moi.txt"), b"x").unwrap();
    let neuf = ici.path().join("neuf");
    fs::create_dir_all(&neuf).unwrap();
    let paquet = SourcePaquet::Fichier(faux_paquet(&neuf, "0.7.1"));
    assert_eq!(mettre_a_jour(&disposition, paquet, |_, _| {}).await.unwrap(), "0.7.1");
    let actuelle = disposition.actuelle().unwrap();
    assert_eq!(
        (actuelle.version.as_str(), actuelle.precedente.as_deref()),
        ("0.7.1", Some("0.7.0"))
    );
    assert_eq!(
        fs::read(disposition.version("0.7.1").join("public/index.html")).unwrap(),
        b"<!doctype html>0.7.1"
    );
    assert_eq!(fs::read(choix.emplacements.donnees.join("a-moi.txt")).unwrap(), b"x");
    let installation = disposition.installation().unwrap();
    assert_eq!(installation.donnees, choix.emplacements.donnees);
    assert_eq!(installation.modeles, choix.emplacements.modeles);
    // Elle n'a pas encore été vue marcher : le premier lancement l'essaie, comme celle qu'Axolithe installe lui-même.
    let donnees = &installation.donnees;
    let statut: crate::mise_a_jour::Statut = disposition::lire_json(&donnees.join("update-status.json")).unwrap();
    let plan: crate::mise_a_jour::Plan = disposition::lire_json(&donnees.join("mises-a-jour/plan.json")).unwrap();
    assert_eq!(
        (statut.state.as_str(), statut.version.as_str()),
        ("restarting", "0.7.1")
    );
    assert_eq!((plan.version.as_str(), plan.precedente.as_str()), ("0.7.1", "0.7.0"));
}

/// Désinstallé en gardant ses créations, puis réinstallé : l'installeur les retrouve là où elles sont, sans demander, et
/// elles restent à Axolithe (une désinstallation suivante sait encore les retirer).
#[tokio::test]
async fn une_reinstallation_retrouve_les_creations_gardees() {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("r");
    let maison = ici.path().join("Mon Disque é").join("Axolithe");
    let (disposition, choix, paquet) = installe(ici.path(), &racine, |c| {
        c.emplacements
            .choisir_programme(&maison, crate::emplacements::Choisis::default());
    })
    .await;
    let e = choix.emplacements;
    fs::write(e.donnees.join("axolithe.sqlite"), b"base").unwrap();
    fs::write(e.modeles.join("modele.gguf"), b"gguf").unwrap();
    desinstaller(&disposition, false, false).unwrap();
    let retrouves = crate::emplacements::Emplacements::rediriger(&racine);
    assert_eq!(
        (&retrouves.programme, &retrouves.donnees, &retrouves.modeles),
        (&e.programme, &e.donnees, &e.modeles)
    );
    let mut encore = crate::essais_communs::choix(&racine);
    encore.emplacements = retrouves;
    let provenance = Provenance::Locale(SourcePaquet::Fichier(paquet));
    installer_le_programme(&encore, &provenance, &Muet::new())
        .await
        .unwrap();
    assert_eq!(fs::read(e.donnees.join("axolithe.sqlite")).unwrap(), b"base");
    assert!(
        crate::souvenirs::gardes(&e.configuration).is_none(),
        "la note ne sert plus"
    );
    let installation = disposition.installation().unwrap();
    assert!(installation.donnees_creees && installation.modeles_crees);
    // Tout retirer : rien à garder, rien de noté.
    desinstaller(&disposition, true, true).unwrap();
    assert!(!maison.exists());
    assert!(!e.configuration.exists());
}

#[tokio::test]
async fn une_mise_a_jour_par_l_installeur_copie_d_abord_la_base() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    let donnees = &choix.emplacements.donnees;
    fs::write(donnees.join("axolithe.sqlite"), b"mes conversations").unwrap();
    let neuf = ici.path().join("neuf");
    fs::create_dir_all(&neuf).unwrap();
    let paquet = SourcePaquet::Fichier(faux_paquet(&neuf, "0.7.1"));
    let vues = std::sync::Mutex::new(Vec::new());
    mettre_a_jour(&disposition, paquet, |fait, total| {
        vues.lock().unwrap().push((fait, total))
    })
    .await
    .unwrap();
    assert_eq!(
        fs::read(donnees.join("sauvegardes/avant-0.7.1/axolithe.sqlite")).unwrap(),
        b"mes conversations"
    );
    let vues = vues.into_inner().unwrap();
    assert!(
        vues.is_sorted() && vues.last().is_some_and(|(fait, total)| fait == total),
        "{vues:?}"
    );
}

/// L'installeur écrit : la mise à jour lancée par Axolithe, une réparation, une désinstallation attendent leur tour.
#[tokio::test]
async fn une_seule_ecriture_a_la_fois_dans_l_installation() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, _, paquet) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    let tenu = verrou::ecrire_dans(&disposition.racine, Duration::ZERO).unwrap();
    let paquet = SourcePaquet::Fichier(paquet);
    let refus = [
        reparer(&disposition, Some(&paquet), |_, _| {}).unwrap_err(),
        desinstaller(&disposition, false, false).unwrap_err(),
        mettre_a_jour(&disposition, paquet, |_, _| {}).await.unwrap_err(),
    ];
    assert!(refus.iter().all(|p| p.code == Code::InstallationOccupee));
    drop(tenu);
    desinstaller(&disposition, false, false).unwrap();
}

/// Un installeur neuf lancé d'ailleurs (les téléchargements) : il connaît tous les dossiers de l'installation, pas
/// seulement celui du programme. Sans quoi il cherchait Axolithe ouvert dans un dossier de données vide.
#[tokio::test]
async fn un_installeur_lance_d_ailleurs_connait_les_dossiers_de_l_installation() {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("r");
    let (disposition, choix, _) = installe(ici.path(), &racine, |c| {
        c.emplacements
            .choisir_programme(&ici.path().join("Axolithe"), crate::emplacements::Choisis::default());
    })
    .await;
    let vus = crate::emplacements::Emplacements::rediriger(&racine);
    let e = &choix.emplacements;
    assert_eq!(
        (&vus.programme, &vus.donnees, &vus.modeles),
        (&e.programme, &e.donnees, &e.modeles)
    );
    desinstaller(&disposition, true, true).unwrap();
}

/// Le manifeste de la version en place disparu ou abîmé : le paquet le remet, comme le reste.
#[tokio::test]
async fn reparer_remet_aussi_le_manifeste() {
    let ici = tempfile::tempdir().unwrap();
    let (disposition, _, paquet) = installe(ici.path(), &ici.path().join("r"), |_| {}).await;
    let version = disposition.version("0.7.0");
    let manifeste = version.join(paquet::MANIFESTE);
    let juste = fs::read(&manifeste).unwrap();
    fs::write(&manifeste, b"").unwrap();
    fs::remove_file(version.join("public/index.html")).unwrap();
    let sans = reparer(&disposition, None, |_, _| {}).unwrap_err();
    assert_eq!(sans.code, Code::ReparationSansPaquet);
    let fait = reparer(&disposition, Some(&SourcePaquet::Fichier(paquet)), |_, _| {}).unwrap();
    assert_eq!(fait.remis, ["public/index.html"]);
    assert_eq!(fs::read(&manifeste).unwrap(), juste);
    desinstaller(&disposition, false, false).unwrap();
}

/// Les conversations rangées sous le dossier des modèles : retirer les modèles ne les emporte pas.
#[tokio::test]
async fn les_modeles_retires_laissent_les_conversations_rangees_dedans() {
    let ici = tempfile::tempdir().unwrap();
    let modeles = ici.path().join("Modeles");
    let (disposition, choix, _) = installe(ici.path(), &ici.path().join("r"), |c| {
        c.emplacements.modeles = modeles.clone();
        c.emplacements.donnees = modeles.join("Axolithe").join("Conversations");
    })
    .await;
    let donnees = &choix.emplacements.donnees;
    fs::write(donnees.join("axolithe.sqlite"), b"mes conversations").unwrap();
    fs::write(modeles.join("Axolithe").join("modele.gguf"), b"gguf").unwrap();
    fs::create_dir_all(modeles.join("loras")).unwrap();
    let fait = desinstaller(&disposition, false, true).unwrap();
    assert!(fait.restes.is_empty(), "{:?}", fait.restes);
    assert_eq!(fs::read(donnees.join("axolithe.sqlite")).unwrap(), b"mes conversations");
    assert!(!modeles.join("loras").exists() && !modeles.join("Axolithe").join("modele.gguf").exists());
}
