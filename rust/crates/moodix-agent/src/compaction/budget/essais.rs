use super::*;

fn connu(fenetre: Option<u64>, fixe: u64, croissance: Option<u64>) -> Connu {
    Connu {
        fenetre,
        sortie: 4_096,
        fixe,
        croissance,
        // Un résultat d'outil au plus : 1/12 de (fenêtre − sortie) en octets, à 3 octets par jeton (`taille.rs`).
        resultat_max: 2_730,
        consigne_du_resume: 600,
    }
}

#[test]
fn le_budget_suit_la_fenetre_de_32_k_a_1_m() {
    // 32 K, les outils de création et d'agent : peu de place, un allègement tous les deux ou trois passages.
    let petit = calculer(&connu(Some(32_768), 12_000, None)).expect("fenêtre connue");
    assert_eq!(
        petit,
        Budget {
            place: 28_672,
            seuil: 28_672 - 2_730,
            cible: 12_000 + 8_336,
            resume_max: 2_084,
        }
    );
    // Le résumé demande plus de place qu'un résultat : c'est lui qui fixe le seuil.
    let resume = calculer(&connu(Some(32_768), 12_000, Some(1_000))).expect("connue");
    assert_eq!(resume.seuil, 28_672 - (600 + 2_084));
    // 262 K : le résumé a sa taille la plus grande, la cible est la moitié de la place libre.
    let grand = calculer(&connu(Some(262_144), 12_000, Some(17_000))).expect("connue");
    assert_eq!(grand.place, 258_048);
    assert_eq!(grand.resume_max, RESUME_MAX);
    assert_eq!(grand.seuil, 258_048 - 17_000);
    assert_eq!(grand.cible, 12_000 + 123_024);
    // 1 M : la même règle, rien de propre à la taille.
    let immense = calculer(&connu(Some(1_000_000), 12_000, None)).expect("connue");
    assert_eq!(immense.cible, 12_000 + (995_904 - 12_000) / 2);
    assert!(immense.seuil > immense.cible);
}

#[test]
fn sans_fenetre_connue_rien_n_est_allege_a_l_avance() {
    assert_eq!(calculer(&connu(None, 12_000, None)), None);
}

#[test]
fn les_cas_extremes_ne_font_jamais_deborder_les_calculs() {
    // Une sortie plus grande que la fenêtre, un fixe plus grand que la place : tout reste à zéro ou au plus la place.
    let absurde = calculer(&Connu {
        sortie: 40_000,
        ..connu(Some(32_768), 50_000, Some(u64::MAX))
    })
    .expect("connue");
    assert_eq!(absurde.place, 0);
    assert_eq!(absurde.seuil, 0);
    assert_eq!(absurde.cible, 0);
    assert_eq!(absurde.resume_max, RESUME_MIN);
    // Le fixe dépasse la place : la cible est la place entière, inatteignable pour ce qui ne s'allège pas.
    let plein = calculer(&connu(Some(32_768), 30_000, None)).expect("connue");
    assert_eq!(plein.cible, 28_672);
    assert!(!plein.atteignable(30_000));
    assert!(plein.atteignable(20_000));
}

#[test]
fn on_allege_seulement_au_dela_du_seuil() {
    let budget = calculer(&connu(Some(65_536), 12_000, Some(3_000))).expect("connue");
    assert!(!budget.a_alleger(budget.seuil));
    assert!(budget.a_alleger(budget.seuil + 1));
    // Le premier passage : l'ajout supposé est la taille d'un résultat.
    let premier = calculer(&connu(Some(65_536), 12_000, None)).expect("connue");
    assert_eq!(premier.seuil, 61_440 - 2_730.max(600 + premier.resume_max));
}

#[test]
fn sans_fenetre_connue_un_refus_du_modele_vise_le_fixe_et_la_moitie_du_reste() {
    let force = Budget::force(40_000, 0);
    assert_eq!((force.place, force.seuil, force.cible), (40_000, 20_000, 20_000));
    assert_eq!(force.resume_max, 2_500);
    assert_eq!(Budget::force(0, 0).resume_max, RESUME_MIN);
    // Ce qui ne s'allège jamais reste en entier dans la cible : seule la conversation est coupée en deux.
    let avec_outils = Budget::force(40_000, 8_000);
    assert_eq!((avec_outils.seuil, avec_outils.cible), (24_000, 24_000));
    assert_eq!(avec_outils.resume_max, 2_000);
    // Un fixe plus grand que la demande (une estimation) ne la dépasse pas.
    assert_eq!(Budget::force(1_000, 5_000).cible, 1_000);
}

#[test]
fn les_images_a_lire_suivent_la_place_sous_le_seuil() {
    let petit = calculer(&connu(Some(32_768), 12_000, None)).expect("fenêtre connue");
    // Presque au seuil : aucune image de plus.
    assert_eq!(petit.images_en_place(petit.seuil - 1_000, 1_500), 0);
    // Au-delà du seuil : aucune, jamais un nombre négatif.
    assert_eq!(petit.images_en_place(petit.seuil + 5_000, 1_500), 0);
    // Une grande fenêtre presque vide : bien plus que les huit d'avant.
    let grand = calculer(&connu(Some(262_144), 12_000, None)).expect("connue");
    assert!(grand.images_en_place(20_000, 1_500) > 100);
    // Une image comptée plus cher par le modèle : moins d'images.
    assert_eq!(petit.images_en_place(12_000, 3_000), (petit.seuil - 12_000) / 3_000);
}
