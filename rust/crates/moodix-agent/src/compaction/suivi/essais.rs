use super::*;

#[test]
fn le_suivi_corrige_l_estimation_par_le_compte_du_modele() {
    let mut suivi = Suivi::default();
    // Rien de compté encore : l'estimation telle quelle, aucun ajout connu.
    assert_eq!(suivi.corrige(1_000), 1_000);
    let connu = suivi.connu(Some(32_768), 4_096, 2_730, 600);
    assert_eq!((connu.fixe, connu.croissance), (0, None));
    // Le modèle compte 1 200 là où l'estimation disait 1 000 : tout est corrigé d'autant.
    suivi.passage(1_000, 500, Some(1_200));
    assert_eq!(suivi.corrige(1_000), 1_200);
    assert_eq!(suivi.connu(Some(32_768), 4_096, 2_730, 600).fixe, 600);
    assert_eq!(suivi.connu(Some(32_768), 4_096, 2_730, 600).consigne_du_resume, 720);
    // Le passage suivant a grandi de 3 000 : c'est l'ajout le plus grand.
    suivi.passage(3_500, 500, Some(4_200));
    suivi.passage(4_000, 500, Some(4_800));
    assert_eq!(suivi.connu(None, 4_096, 2_730, 600).croissance, Some(3_000));
}

/// La première demande d'un modèle (un autre choisi, Moodix rouvert) peut déjà être de trop : le budget connaît son fixe.
#[test]
fn le_fixe_est_su_avant_la_premiere_reponse() {
    let mut suivi = Suivi::default();
    suivi.fixe_vu(9_000);
    assert_eq!(suivi.connu(Some(32_768), 4_096, 2_730, 600).fixe, 9_000);
}

#[test]
fn un_allegement_et_un_modele_muet_ne_faussent_pas_le_suivi() {
    let mut suivi = Suivi::default();
    suivi.passage(10_000, 500, Some(10_000));
    // Allégée : la baisse puis la reprise ne sont pas des ajouts.
    suivi.allegee();
    suivi.passage(6_000, 500, Some(6_000));
    assert_eq!(suivi.connu(None, 0, 0, 0).croissance, None);
    // Un service qui ne dit rien : le facteur et l'ajout restent ceux d'avant.
    suivi.passage(7_000, 500, None);
    suivi.passage(7_500, 500, Some(7_500));
    assert_eq!(suivi.connu(None, 0, 0, 0).croissance, Some(1_500));
    assert_eq!(suivi.corrige(100), 100);
}

#[test]
fn le_suivi_vaut_pour_un_modele_et_suit_son_cache() {
    let mut suivi = Suivi::default();
    suivi.pour("qwen");
    suivi.passage(1_000, 500, Some(1_200));
    // Deux passages qui n'ajoutent qu'à la fin, et que le moteur relit en entier : continu.
    suivi.cache(vec![1, 2], Some(1_200), Some(0));
    suivi.cache(vec![1, 2, 3], Some(1_400), Some(0));
    suivi.cache(vec![1, 2, 3, 4], Some(1_600), Some(0));
    assert!(suivi.continu());
    // Le même modèle : rien ne change ; un autre : un suivi neuf.
    suivi.pour("qwen");
    assert!(suivi.continu());
    assert_eq!(suivi.corrige(1_000), 1_200);
    suivi.pour("claude");
    assert!(!suivi.continu());
    assert_eq!(suivi.corrige(1_000), 1_000);
}
