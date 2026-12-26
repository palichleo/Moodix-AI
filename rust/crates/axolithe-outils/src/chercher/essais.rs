use std::fs;

use super::*;

#[test]
fn le_parcours_suit_l_ordre_des_noms_et_s_arrete_quand_l_utilisateur_arrete() {
    let temp = tempfile::tempdir().unwrap();
    for chemin in ["b.txt", "a.txt", "z/c.txt", "y/d.txt", ".cache/e.txt"] {
        let fichier = temp.path().join(chemin);
        fs::create_dir_all(fichier.parent().unwrap()).unwrap();
        fs::write(fichier, "x").unwrap();
    }
    let workspace = Workspace::dossier(temp.path()).unwrap();
    let mut vus = Vec::new();
    parcourir(&workspace, workspace.depart(), false, &Annulation::new(), |trouve| {
        vus.push(trouve.affiche.to_owned());
        true
    });
    assert_eq!(vus, ["a.txt", "b.txt", "y/d.txt", "z/c.txt"]);
    // Arrêté pendant le parcours : plus rien n'est visité.
    let annulation = Annulation::new();
    let mut vus = 0;
    parcourir(&workspace, workspace.depart(), true, &annulation, |_| {
        vus += 1;
        annulation.annuler();
        true
    });
    assert_eq!(vus, 1);
    let mut vus = 0;
    parcourir(&workspace, workspace.depart(), true, &annulation, |_| {
        vus += 1;
        true
    });
    assert_eq!(vus, 0);
}
