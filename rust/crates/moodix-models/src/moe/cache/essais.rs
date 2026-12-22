//! Le cache d'experts seul, sur des couches comptées en Gio.

use super::*;

/// Des couches pareilles, d'un Gio d'experts et d'un dixième d'autre chose.
fn couches(experts: &[f64]) -> Couches<'_> {
    Couches {
        fixes: vec![0.1 * GIO; experts.len()],
        experts,
        sortie: 0.5 * GIO,
        en_plus: 1,
    }
}

/// Un Gio de cache par couche passée en mémoire vive ; plus de mémoire vive, plus de cache, jusqu'à ce qu'il suffise.
#[test]
fn le_cache_grandit_avec_la_memoire_vive_puis_suffit() {
    let experts = [GIO; 20];
    let couches = couches(&experts);
    // 12,5 Gio de couches : dix entières, dix en mémoire vive.
    let place = |vive: f64| chercher(&couches, &[12.6 * GIO], vive * GIO);
    assert_eq!(place(10.5), None, "deux dixièmes au moins");
    let petit = place(13.0).unwrap();
    let grand = place(17.0).unwrap();
    assert!(petit.sur_processeur <= 13 && grand.sur_processeur > petit.sur_processeur);
    assert!(grand.tenus > petit.tenus);
    // La carte tient les couches entières, la sortie et le cache.
    for cache in [&petit, &grand] {
        let pris = couches.poids(cache.sur_processeur).iter().sum::<f64>() + couches.sortie + cache.taille;
        assert!(pris <= 12.6 * GIO, "{cache:?}");
        assert_eq!(cache.comptes, [20]);
    }
    let assez = place(100.0).unwrap();
    assert!(
        assez.tenus >= assez.hote * PART_SUFFISANTE && assez.sur_processeur <= 20,
        "{assez:?}"
    );
}

/// La place qui reste va à la carte des premières couches, celles qui sont en mémoire vive : l'autre est remplie.
#[test]
fn a_deux_cartes_la_derniere_est_remplie_d_abord() {
    let experts = [GIO; 20];
    let couches = couches(&experts);
    let cache = chercher(&couches, &[10.0 * GIO, 5.0 * GIO], 16.0 * GIO).unwrap();
    assert_eq!(cache.comptes.iter().sum::<usize>(), 20);
    assert_eq!(cache.comptes[1], 4, "4 couches entières et la sortie : {cache:?}");
    assert!(cache.sur_processeur <= cache.comptes[0], "{cache:?}");
    // Trois cartes, une trop petite pour la sortie : pas de cache, plutôt qu'une carte qui déborde.
    assert_eq!(
        chercher(&couches, &[10.0 * GIO, 5.0 * GIO, 0.2 * GIO], 16.0 * GIO),
        None
    );
    assert_eq!(chercher(&couches, &[], 16.0 * GIO), None);
}
