use std::fs;

use axolithe_core::Code;

use super::*;

fn dossiers() -> (tempfile::TempDir, Workspace) {
    let temp = tempfile::tempdir().unwrap();
    fs::create_dir_all(temp.path().join("travail/src")).unwrap();
    fs::create_dir_all(temp.path().join("ailleurs")).unwrap();
    fs::write(temp.path().join("travail/src/a.txt"), "a").unwrap();
    let workspace = Workspace::dossier(&temp.path().join("travail")).unwrap();
    (temp, workspace)
}

#[test]
fn un_chemin_relatif_part_du_workspace_et_s_affiche_relatif() {
    let (_temp, w) = dossiers();
    let chemin = w.resoudre("src/a.txt").unwrap();
    assert_eq!(chemin.lieu, Lieu::Dedans);
    assert!(chemin.absolu.is_file());
    assert_eq!(w.afficher(&chemin.absolu), "src/a.txt");
    assert_eq!(w.afficher(&w.resoudre(".").unwrap().absolu), ".");
    // Un chemin entier dans le Workspace est le même fichier.
    let entier = w.resoudre(&chemin.absolu.to_string_lossy()).unwrap();
    assert_eq!(entier, chemin);
    // Un fichier qui n'existe pas encore tombe là où son dossier tombe.
    assert_eq!(w.resoudre("neuf/b.txt").unwrap().lieu, Lieu::Dedans);
}

#[test]
fn un_point_point_qui_sort_du_workspace_est_dehors() {
    let (temp, w) = dossiers();
    for saisi in ["../ailleurs/x.txt", "src/../../ailleurs", "src/../../../x"] {
        assert_eq!(w.resoudre(saisi).unwrap().lieu, Lieu::Dehors, "{saisi}");
    }
    assert_eq!(w.resoudre("src/../src/a.txt").unwrap().lieu, Lieu::Dedans);
    let dehors = w.resoudre("../ailleurs").unwrap();
    assert_eq!(
        dehors.absolu,
        temp.path().canonicalize().map(simple).unwrap().join("ailleurs")
    );
    // Hors du Workspace, le modèle lit le chemin entier.
    assert!(!w.afficher(&dehors.absolu).starts_with(".."));
    assert!(w.afficher(&dehors.absolu).ends_with("/ailleurs"));
}

#[test]
fn un_lien_qui_mene_hors_du_workspace_est_dehors() {
    let (temp, w) = dossiers();
    let lien = temp.path().join("travail").join("sortie");
    #[cfg(unix)]
    let fait = std::os::unix::fs::symlink(temp.path().join("ailleurs"), &lien);
    // Windows ne laisse créer un lien symbolique qu'en mode développeur ou en administrateur ; une jonction, qui
    // mène aussi ailleurs, se crée sans droit particulier.
    #[cfg(windows)]
    let fait = std::os::windows::fs::symlink_dir(temp.path().join("ailleurs"), &lien).or_else(|_| {
        let jonction = std::process::Command::new("cmd")
            .arg("/C")
            .arg("mklink")
            .arg("/J")
            .arg(&lien)
            .arg(temp.path().join("ailleurs"))
            .output()?;
        if jonction.status.success() {
            Ok(())
        } else {
            Err(std::io::Error::other(
                String::from_utf8_lossy(&jonction.stderr).into_owned(),
            ))
        }
    });
    fait.unwrap();
    assert_eq!(w.resoudre("sortie").unwrap().lieu, Lieu::Dehors);
    assert_eq!(w.resoudre("sortie/neuf.txt").unwrap().lieu, Lieu::Dehors);
}

/// Écrire à travers un lien dont la cible n'existe pas encore la crée là où il mène.
#[test]
fn un_lien_dont_la_cible_n_existe_pas_encore_est_dehors_aussi() {
    let (temp, w) = dossiers();
    let travail = temp.path().join("travail");
    let absent = temp.path().join("ailleurs").join("absent");
    #[cfg(unix)]
    let lier = |cible: &Path, lien: &Path| std::os::unix::fs::symlink(cible, lien).unwrap();
    // Une jonction : un lien symbolique demande un droit que Windows ne donne pas à tous.
    #[cfg(windows)]
    let lier = |cible: &Path, lien: &Path| {
        let jonction = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(lien)
            .arg(cible)
            .output();
        assert!(jonction.unwrap().status.success());
    };
    lier(&absent, &travail.join("sortie"));
    lier(&travail.join("sortie"), &travail.join("detour"));
    lier(&travail.join("neuf"), &travail.join("dedans"));
    for (saisi, lieu) in [
        ("sortie", Lieu::Dehors),
        ("sortie/neuf.txt", Lieu::Dehors),
        ("detour/neuf.txt", Lieu::Dehors),
        ("dedans/neuf.txt", Lieu::Dedans),
    ] {
        assert_eq!(w.resoudre(saisi).unwrap().lieu, lieu, "{saisi}");
    }
    // Deux liens qui se renvoient l'un à l'autre ne tournent pas sans fin.
    lier(&travail.join("deux"), &travail.join("un"));
    lier(&travail.join("un"), &travail.join("deux"));
    assert!(w.resoudre("un/x.txt").is_ok());
}

/// Écrit par un lien, un crochet de git en reste un.
#[test]
fn une_ecriture_qui_se_lancera_est_situee_a_part_meme_par_un_lien() {
    let (temp, w) = dossiers();
    let travail = temp.path().join("travail");
    fs::create_dir_all(travail.join(".git/hooks")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(travail.join(".git"), travail.join("lien")).unwrap();
    #[cfg(windows)]
    {
        let mut jonction = std::process::Command::new("cmd");
        jonction
            .args(["/C", "mklink", "/J"])
            .arg(travail.join("lien"))
            .arg(travail.join(".git"));
        assert!(jonction.output().unwrap().status.success());
    }
    let ecrire = |saisi: &str| w.lieu_d_ecriture(&w.resoudre(saisi).unwrap().absolu);
    for saisi in [
        ".git/hooks/pre-commit",
        "lien/hooks/pre-commit",
        ".vscode/tasks.json",
        "../ailleurs/.git/config",
    ] {
        assert_eq!(ecrire(saisi), Lieu::SeLance, "{saisi}");
    }
    assert_eq!(
        (ecrire("src/a.txt"), ecrire("../ailleurs/a.txt")),
        (Lieu::Dedans, Lieu::Dehors)
    );
    // Lire y reste libre.
    assert_eq!(w.resoudre(".git/config").unwrap().lieu, Lieu::Dedans);
}

/// Une adresse qui ne répond jamais : si l'un de ces chemins était suivi, l'essai attendrait.
#[cfg(windows)]
#[test]
fn un_serveur_du_reseau_n_est_pas_joint_pour_situer_un_chemin() {
    let (_temp, w) = dossiers();
    let debut = std::time::Instant::now();
    for saisi in [
        r"\\192.0.2.1\partage\secret.txt",
        "//192.0.2.1/partage/secret.txt",
        r"\\?\UNC\192.0.2.1\partage\x",
        r"\\.\UNC\192.0.2.1\partage\x",
        r"\\?\GLOBALROOT\Device\Mup\192.0.2.1\partage\x",
    ] {
        let chemin = w.resoudre(saisi).unwrap();
        assert_eq!(chemin.lieu, Lieu::Reseau, "{saisi}");
        assert!(!w.afficher(&chemin.absolu).is_empty());
        assert!(!est_dans(&chemin.absolu, w.racine().unwrap()));
    }
    // L'accord se limite au dossier du fichier ; un partage entier ne se retient pas, comme un disque entier.
    let autorise = |chemin: &str| dossier_a_autoriser(Path::new(chemin), w.racine().unwrap());
    assert_eq!(
        autorise(r"\\192.0.2.1\partage\a\b.txt"),
        Some(PathBuf::from(r"\\192.0.2.1\partage\a"))
    );
    assert_eq!(autorise(r"\\192.0.2.1\partage\b.txt"), None);
    assert!(debut.elapsed().as_secs() < 5, "le serveur a été joint");
    assert_eq!(serveur(Path::new(r"\\NAS\photos\a.jpg")).as_deref(), Some("nas"));
    for local in [r"C:\x", r"\\?\C:\x", r"\\.\C:\x", "x", r"\x"] {
        assert_eq!(serveur(Path::new(local)), None, "{local}");
    }
}

#[test]
fn sans_workspace_tout_l_ordinateur_et_les_chemins_relatifs_partent_du_dossier_donne() {
    let (temp, _) = dossiers();
    let w = Workspace::aucun(&temp.path().join("travail")).unwrap();
    assert_eq!(w.racine(), None);
    let chemin = w.resoudre("src/a.txt").unwrap();
    assert_eq!(chemin.lieu, Lieu::SansWorkspace);
    assert!(chemin.absolu.is_file());
    assert_eq!(w.resoudre("../ailleurs").unwrap().lieu, Lieu::SansWorkspace);
    // Sans Workspace, tout chemin s'affiche entier.
    assert!(w.afficher(&chemin.absolu).ends_with("/travail/src/a.txt"));
}

#[test]
fn un_chemin_vide_et_un_workspace_absent_disent_pourquoi() {
    let (temp, w) = dossiers();
    assert_eq!(
        w.resoudre("  ").unwrap_err(),
        Echec::new("path must be a non-empty string")
    );
    let absent = Workspace::dossier(&temp.path().join("rien")).unwrap_err();
    assert_eq!(absent.code, Code::DossierAbsent);
    let fichier = Workspace::dossier(&temp.path().join("travail/src/a.txt")).unwrap_err();
    assert_eq!(fichier.code, Code::DossierAbsent);
}

#[cfg(windows)]
#[test]
fn un_chemin_de_git_bash_est_lu_comme_un_chemin_de_windows() {
    let (_temp, w) = dossiers();
    let racine = w.racine().unwrap().to_string_lossy().replace('\\', "/");
    let lecteur = racine[..1].to_lowercase();
    let saisi = format!("/{lecteur}{}/src/a.txt", &racine[2..]);
    let chemin = w.resoudre(&saisi).unwrap();
    assert_eq!(chemin.lieu, Lieu::Dedans);
    assert_eq!(w.afficher(&chemin.absolu), "src/a.txt");
}
