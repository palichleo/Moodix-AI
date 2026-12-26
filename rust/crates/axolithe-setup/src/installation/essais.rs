use super::*;
use crate::essais_communs::{Muet, choix, faux_paquet};

fn locale(chemin: &Path) -> Provenance {
    Provenance::Locale(SourcePaquet::Fichier(chemin.to_path_buf()))
}

/// Retire ce qu'une installation d'essai a posé dans le système (la clé de registre d'essai).
fn nettoyer(choix: &Choix) {
    let disposition = Disposition::depuis_dossier(&choix.emplacements.programme);
    if let Some(installation) = disposition.installation() {
        integration::retirer(&installation.integration, &installation.programme);
    }
}

#[tokio::test]
async fn une_installation_pose_tout_puis_une_version_plus_recente_s_ajoute_a_cote() {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("racine");
    let choix = choix(&racine);
    let paquet = faux_paquet(ici.path(), "0.7.0");
    let suivi = Muet::new();
    let (disposition, version) = installer_le_programme(&choix, &locale(&paquet), &suivi).await.unwrap();
    assert_eq!(version.to_string(), "0.7.0");
    assert_eq!(
        disposition.actuelle(),
        Some(Actuelle {
            version: "0.7.0".into(),
            precedente: None
        })
    );
    assert!(disposition.programme_actuel().unwrap().is_file());
    assert_eq!(fs::read(disposition.lanceur()).unwrap(), b"lanceur0.7.0");
    assert!(disposition.installeur().is_file());
    assert!(!disposition.racine.join(disposition::JOURNAL).exists());
    let installation = disposition.installation().unwrap();
    assert!(installation.donnees_creees && installation.modeles_crees);
    assert_eq!(
        installation.configuration.as_deref(),
        Some(choix.emplacements.configuration.as_path())
    );
    let dossiers: serde_json::Value =
        serde_json::from_slice(&fs::read(choix.emplacements.configuration.join("dossiers.json")).unwrap()).unwrap();
    assert_eq!(dossiers["donnees"].as_str(), choix.emplacements.donnees.to_str());
    if cfg!(any(windows, all(unix, not(target_os = "macos")))) {
        assert!(installation.integration.menu.as_deref().is_some_and(Path::is_file));
        assert!(installation.integration.bureau.as_deref().is_some_and(Path::is_file));
    }

    // Une version plus récente : à côté, puis la bascule ; celle d'avant reste (pour revenir).
    let neuf = faux_paquet(ici.path(), "0.7.1");
    installer_le_programme(&choix, &locale(&neuf), &suivi).await.unwrap();
    assert_eq!(
        disposition.actuelle(),
        Some(Actuelle {
            version: "0.7.1".into(),
            precedente: Some("0.7.0".into())
        })
    );
    assert!(disposition.version("0.7.0").is_dir());
    assert_eq!(fs::read(disposition.lanceur()).unwrap(), b"lanceur0.7.1");
    // Les dossiers créés par la première le restent.
    assert!(disposition.installation().unwrap().donnees_creees);

    // Une plus ancienne : refusée, rien ne bouge.
    let vieux = faux_paquet(ici.path(), "0.6.9");
    let erreur = installer_le_programme(&choix, &locale(&vieux), &suivi)
        .await
        .unwrap_err();
    assert_eq!(erreur.code, Code::InstallationPlusRecente);
    assert_eq!(disposition.actuelle().unwrap().version, "0.7.1");
    assert!(!disposition.version("0.6.9").exists());
    nettoyer(&choix);
}

#[tokio::test]
async fn ratee_elle_ne_laisse_rien() {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("racine");
    let choix = choix(&racine);
    let paquet = faux_paquet(ici.path(), "0.7.0");
    // Un fichier là où le dossier des données doit être : l'installation échoue après la version extraite.
    fs::create_dir_all(&racine).unwrap();
    fs::write(&choix.emplacements.donnees, b"pas un dossier").unwrap();
    let erreur = installer_le_programme(&choix, &locale(&paquet), &Muet::new())
        .await
        .unwrap_err();
    assert_eq!(erreur.code, Code::InstallationDossierRefuse);
    assert!(!choix.emplacements.programme.exists(), "le programme est resté");
    assert!(!choix.emplacements.configuration.join("dossiers.json").exists());
    // Le fichier de l'utilisateur, lui, n'est pas touché.
    assert_eq!(fs::read(&choix.emplacements.donnees).unwrap(), b"pas un dossier");
}

#[tokio::test]
async fn un_paquet_d_un_autre_systeme_est_refuse() {
    let ici = tempfile::tempdir().unwrap();
    let source = ici.path().join("s");
    crate::essais_communs::fausse_version(&source, "x");
    let chemin = ici.path().join("autre.zip");
    let mut manifeste = crate::paquet::fabriquer(&source, &Version::lire("0.7.0").unwrap(), &chemin).unwrap();
    manifeste.systeme = "plan9".into();
    // Refait à la main avec un autre système.
    let mut zip = zip::ZipWriter::new(fs::File::create(&chemin).unwrap());
    zip.start_file(paquet::MANIFESTE, zip::write::SimpleFileOptions::default())
        .unwrap();
    std::io::Write::write_all(&mut zip, &serde_json::to_vec(&manifeste).unwrap()).unwrap();
    for fichier in &manifeste.fichiers {
        zip.start_file(fichier.chemin.as_str(), zip::write::SimpleFileOptions::default())
            .unwrap();
        std::io::Write::write_all(&mut zip, &fs::read(source.join(&fichier.chemin)).unwrap()).unwrap();
    }
    zip.finish().unwrap();
    let choix = choix(&ici.path().join("racine"));
    let erreur = installer_le_programme(&choix, &locale(&chemin), &Muet::new())
        .await
        .unwrap_err();
    assert_eq!(erreur.code, Code::InstallationAutreSysteme);
    assert!(!choix.emplacements.programme.exists());
}

#[tokio::test]
async fn coupee_elle_se_reprend_ou_s_annule() {
    let ici = tempfile::tempdir().unwrap();
    let paquet = faux_paquet(ici.path(), "0.7.0");
    for annuler in [false, true] {
        let racine = ici.path().join(format!("racine-{annuler}"));
        let choix = choix(&racine);
        let suivi = Muet {
            arret_a: Some(1),
            ..Muet::new()
        };
        let erreur = installer_le_programme(&choix, &locale(&paquet), &suivi)
            .await
            .unwrap_err();
        assert_eq!(erreur.code, Code::InstallationArretee);
        let journal = interrompue(&choix.emplacements.programme).expect("le journal reste");
        assert_eq!(journal.version, "0.7.0");
        let disposition = Disposition::depuis_dossier(&choix.emplacements.programme);
        assert!(disposition.actuelle().is_none(), "rien n'est basculé");
        if annuler {
            assert!(annuler_interrompue(&choix.emplacements.programme).is_empty());
            assert!(!choix.emplacements.programme.exists());
        } else {
            installer_le_programme(&journal.choix, &locale(&paquet), &Muet::new())
                .await
                .unwrap();
            assert_eq!(disposition.actuelle().unwrap().version, "0.7.0");
            assert!(interrompue(&choix.emplacements.programme).is_none());
            nettoyer(&choix);
        }
    }
}

/// Coupée dans un dossier choisi par l'utilisateur : l'installeur rouvert la retrouve là, avec ses dossiers. Recommencée
/// ailleurs, ce qu'elle avait posé part.
#[tokio::test]
async fn une_premiere_installation_coupee_se_retrouve_ou_se_defait() {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("racine");
    let paquet = faux_paquet(ici.path(), "0.7.0");
    let maison = ici.path().join("Un autre disque").join("Axolithe");
    let mut choix = choix(&racine);
    choix
        .emplacements
        .choisir_programme(&maison, crate::emplacements::Choisis::default());
    let couper = || async {
        let suivi = Muet {
            arret_a: Some(1),
            ..Muet::new()
        };
        let coupee = installer_le_programme(&choix, &locale(&paquet), &suivi).await;
        assert_eq!(coupee.unwrap_err().code, Code::InstallationArretee);
    };
    couper().await;
    let retrouves = Emplacements::rediriger(&racine);
    assert_eq!(retrouves, choix.emplacements);
    // Reprise là où elle est.
    installer_le_programme(&choix, &locale(&paquet), &Muet::new())
        .await
        .unwrap();
    assert!(!choix.emplacements.configuration.join("en-cours.json").exists());
    crate::entretien::desinstaller(&Disposition::depuis_dossier(&maison), true, true).unwrap();
    assert!(!maison.exists());
    // Coupée de nouveau, puis refaite ailleurs.
    couper().await;
    assert!(maison.exists());
    let mut ailleurs = choix.clone();
    ailleurs.emplacements.choisir_programme(
        &ici.path().join("Ailleurs").join("Axolithe"),
        crate::emplacements::Choisis::default(),
    );
    installer_le_programme(&ailleurs, &locale(&paquet), &Muet::new())
        .await
        .unwrap();
    assert!(!maison.exists(), "la première tentative n'a rien laissé");
    nettoyer(&ailleurs);
}

/// Une mise à jour vers 0.7.1 coupée, puis 0.7.0 reposée par-dessus elle-même, et ratée : la version en place, qui
/// était là avant, n'est jamais retirée.
#[tokio::test]
async fn ratee_apres_une_mise_a_jour_coupee_la_version_en_place_reste() {
    let ici = tempfile::tempdir().unwrap();
    let choix = choix(&ici.path().join("racine"));
    let ancien = faux_paquet(ici.path(), "0.7.0");
    let (disposition, _) = installer_le_programme(&choix, &locale(&ancien), &Muet::new())
        .await
        .unwrap();
    let suivi = Muet {
        arret_a: Some(1),
        ..Muet::new()
    };
    let neuf = faux_paquet(ici.path(), "0.7.1");
    installer_le_programme(&choix, &locale(&neuf), &suivi)
        .await
        .unwrap_err();
    // Un fichier à la place du dossier des modèles : l'installation échoue une fois la version vérifiée.
    fs::remove_dir(&choix.emplacements.modeles).unwrap();
    fs::write(&choix.emplacements.modeles, b"pas un dossier").unwrap();
    let erreur = installer_le_programme(&choix, &locale(&ancien), &Muet::new())
        .await
        .unwrap_err();
    assert_eq!(erreur.code, Code::InstallationDossierRefuse);
    assert_eq!(disposition.actuelle().unwrap().version, "0.7.0");
    assert!(
        disposition.programme_actuel().unwrap().is_file(),
        "Axolithe se lance encore"
    );
    nettoyer(&choix);
}

/// Le courant coupé juste après la bascule, avant la fin : Axolithe a pu s'ouvrir depuis et changer sa base. La version en
/// place le reste, que l'installeur rouvert abandonne la mise à jour ou la rate.
#[tokio::test]
async fn coupee_apres_la_bascule_la_version_en_place_le_reste() {
    let ici = tempfile::tempdir().unwrap();
    let choix = choix(&ici.path().join("racine"));
    let ancien = faux_paquet(ici.path(), "0.7.0");
    let (disposition, _) = installer_le_programme(&choix, &locale(&ancien), &Muet::new())
        .await
        .unwrap();
    let neuf = faux_paquet(ici.path(), "0.7.1");
    let couper = || async {
        let suivi = Muet {
            arret_a: Some(1),
            ..Muet::new()
        };
        installer_le_programme(&choix, &locale(&neuf), &suivi)
            .await
            .unwrap_err();
        // La suite, jusqu'à la bascule.
        let place = disposition.version("0.7.1");
        if !place.is_dir() {
            fs::rename(paquet::avec_suffixe(&place, ".partie"), &place).unwrap();
        }
        let precedente = Some("0.7.0".into());
        let version = "0.7.1".into();
        disposition.basculer(&Actuelle { version, precedente }).unwrap();
        fs::write(disposition.programme_actuel().unwrap(), b"programme0.7.1").unwrap();
    };
    couper().await;
    assert!(annuler_interrompue(&choix.emplacements.programme).is_empty());
    assert!(interrompue(&choix.emplacements.programme).is_none());
    assert_eq!(disposition.actuelle().unwrap().version, "0.7.1");
    assert!(disposition.programme_actuel().unwrap().is_file());

    disposition
        .basculer(&Actuelle {
            version: "0.7.0".into(),
            precedente: None,
        })
        .unwrap();
    couper().await;
    fs::remove_dir(&choix.emplacements.modeles).unwrap();
    fs::write(&choix.emplacements.modeles, b"pas un dossier").unwrap();
    installer_le_programme(&choix, &locale(&neuf), &Muet::new())
        .await
        .unwrap_err();
    assert_eq!(disposition.actuelle().unwrap().version, "0.7.1");
    assert!(disposition.programme_actuel().unwrap().is_file());
    nettoyer(&choix);
}

/// Le nouveau lanceur retiré par un antivirus avant d'être mis à sa place : celui que les raccourcis visent y est encore.
#[test]
fn un_outil_qui_ne_se_pose_pas_laisse_celui_d_avant() {
    let ici = tempfile::tempdir().unwrap();
    let place = ici.path().join("Axolithe.exe");
    fs::write(&place, b"d'avant").unwrap();
    assert!(mettre_en_place(&ici.path().join("Axolithe.exe.neuf"), &place).is_err());
    assert_eq!(fs::read(&place).unwrap(), b"d'avant");
    fs::write(ici.path().join("Axolithe.exe.neuf"), b"neuf").unwrap();
    mettre_en_place(&ici.path().join("Axolithe.exe.neuf"), &place).unwrap();
    assert_eq!(fs::read(&place).unwrap(), b"neuf");
    assert_eq!(fs::read_dir(ici.path()).unwrap().count(), 1, "rien d'autre ne reste");
}
