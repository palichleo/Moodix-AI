use std::fs;

use super::*;

#[test]
fn la_taille_d_un_resultat_suit_la_fenetre_du_modele() {
    // Les cas d'Agentix (`result_size_follows_the_window_of_the_model`).
    assert_eq!(taille_pour(98_304, 4096), 23_550);
    assert_eq!(taille_pour(65_536, 16_384), 12_288);
    assert_eq!(taille_pour(4096, 512), 8192);
    assert_eq!(taille_pour(400_000, 8000), 51_200);
    assert_eq!(taille_pour(1000, 4000), 8192);
}

#[test]
fn un_texte_trop_long_garde_son_debut_et_sa_fin_et_reste_entier_sur_le_disque() {
    // Le cas d'Agentix (`an_output_too_long_keeps_its_start_and_end_and_stays_whole_on_disk`).
    let dossier = tempfile::tempdir().unwrap();
    let texte: String = (1..=5000).map(|n| format!("ligne {n}")).collect::<Vec<_>>().join("\n");
    let montre = borner(&texte, Some(dossier.path()), 50 * 1024);
    assert!(montre.starts_with("ligne 1\n"));
    assert!(montre.ends_with("\nligne 5000"));
    assert!(montre.contains("[lines 1001-4000 of 5000 cut ("), "{montre}");
    let garde = fs::read_dir(dossier.path()).unwrap().next().unwrap().unwrap().path();
    assert!(montre.contains(&format!("full output saved to {}]", garde.display())));
    assert_eq!(fs::read_to_string(garde).unwrap(), texte);
    assert_eq!(borner("court", Some(Path::new("inutile")), 50 * 1024), "court");
    assert!(borner(&"x".repeat(300_000), None, 50 * 1024).len() < 60_000);
}

#[test]
fn une_ligne_immense_est_coupee_au_milieu_entre_deux_caracteres() {
    let texte = "é".repeat(20_000);
    let montre = borner(&texte, None, 8192);
    assert!(montre.len() < 8400, "{}", montre.len());
    assert!(montre.contains(" cut; full output not saved]"));
    assert!(montre.starts_with('é') && montre.ends_with('é'));
}

#[test]
fn les_limites_bornent_a_leur_taille() {
    let limites = Limites {
        octets: 8192,
        dossier: None,
    };
    let texte: String = (1..=400).map(|n| format!("ligne {n} {}\n", "x".repeat(40))).collect();
    let montre = limites.borner(&texte);
    assert!(montre.len() < 8400);
    assert!(montre.contains(" of 400 cut ("));
    assert_eq!(taille_dite(500), "500 bytes");
    assert_eq!(taille_dite(2048), "2 KB");
    assert_eq!(taille_dite(3 * 1024 * 1024), "3.0 MB");
}
