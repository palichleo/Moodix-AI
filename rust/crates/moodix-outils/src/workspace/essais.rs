use std::fs;

use moodix_core::Code;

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
