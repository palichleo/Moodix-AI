//! Ce qui se tape vraiment : accents, casse, apostrophes, traits d'union, ponctuation, opérateurs de l'index, chinois.

use super::super::{extrait::extrait, mots::mots, passages};
use super::{Lieu, axolithe, lui};

const UNE: &str = "11111111-2222-4333-8444-555555555555";

#[test]
fn les_mots_se_lisent_sans_accents_ni_ponctuation_chacun_une_fois() {
    assert_eq!(mots("L'ÉTÉ, l’été… arc-en-ciel ! (Été)"), ["ete", "arc", "ciel"]);
    assert_eq!(mots("« » ? \" * ^ : - ( )"), Vec::<String>::new());
    assert_eq!(mots("un cœur"), ["cœur"]);
    assert_eq!(mots(&"mot1 mot2 ".repeat(50)).len(), 2);
}

#[test]
fn une_saisie_trouve_ce_qui_a_ete_ecrit_autrement() {
    let lieu = Lieu::new();
    lieu.ecrire(
        UNE,
        &[
            lui("Trois idées de logo pour l’Atelier de Léa ?"),
            axolithe("Une **lampe** vue de dessous ; un porte-clés\u{a0}; l'été indien, un cœur."),
        ],
    );
    for saisie in [
        "ATELIER",
        "lampes",
        "l'atelier",
        "porte-clés",
        "porte clé",
        "porte-cles",
        "ete",
        "ÉTÉ",
        "e\u{301}te\u{301}",
        "cœur",
        "IDEES",
        "logo:",
        "\"logo\"",
        "logo*",
        "logo OR",
        "NOT logo",
        "NEAR(logo)",
        "(logo",
        "lui:logo",
        "-logo",
        "logo^2",
        "logo'--",
        "Léa",
    ] {
        assert_eq!(lieu.trouver(saisie).len(), 1, "{saisie}");
    }
    for rien in [
        "",
        "  ",
        "\"",
        "*",
        "AND",
        "OR",
        "()",
        "'",
        "\0",
        "🎬",
        "x y",
        "tournevis",
    ] {
        assert_eq!(lieu.trouver(rien), [], "{rien:?}");
    }
}

/// Sans espace entre les mots, l'index garde une suite de caractères d'un seul tenant : elle se trouve par son début, pas par
/// son milieu.
#[test]
fn le_chinois_et_le_japonais_se_trouvent_par_le_debut_d_une_suite() {
    let lieu = Lieu::new();
    lieu.ecrire(UNE, &[lui("设计一个灯泡标志。灯泡很亮"), axolithe("ランプのロゴ")]);
    for saisie in ["设计", "灯泡很亮", "灯泡", "ランプ"] {
        assert_eq!(lieu.trouver(saisie).len(), 1, "{saisie}");
    }
    assert_eq!(lieu.trouver("标志"), []);
    // Le coréen : deux syllabes font un mot, une particule le suit sans espace.
    lieu.ecrire(UNE, &[lui("로고를 그려 줘"), axolithe("네")]);
    assert_eq!(lieu.trouver("로고").len(), 1);
    // Les autres alphabets s'écrivent en mots.
    lieu.ecrire(UNE, &[lui("Нарисуй логотип лампы"), axolithe("Λάμπα")]);
    for saisie in ["ЛОГОТИП", "ΛΆΜΠΑ"] {
        assert_eq!(lieu.trouver(saisie).len(), 1, "{saisie}");
    }
}

#[test]
fn l_extrait_montre_l_endroit_qui_reunit_le_plus_de_mots() {
    let texte = "Rien ici. ".repeat(40)
        + "On garde la\n\n**Lampe** vue de dessous, une fenêtre éclairée. "
        + &"Et la suite. ".repeat(40);
    let (combien, morceaux) = extrait(&texte, &mots("lampes fenetre")).unwrap();
    assert_eq!(combien, 2);
    let dit: String = morceaux.iter().map(|(texte, _)| texte.as_str()).collect();
    assert!(
        dit.starts_with("… ") && dit.ends_with('…') && !dit.contains('\n'),
        "{dit}"
    );
    assert!(dit.contains("On garde la **Lampe** vue"), "{dit}");
    let trouves: Vec<&str> = morceaux
        .iter()
        .filter(|(_, trouve)| *trouve)
        .map(|(texte, _)| texte.as_str())
        .collect();
    assert_eq!(trouves, ["Lampe", "fenêtre"]);
    assert_eq!(
        extrait("La lampe.", &mots("lampe")),
        Some((
            1,
            vec![("La ".into(), false), ("lampe".into(), true), (".".into(), false)]
        ))
    );
    assert_eq!(extrait("Rien.", &mots("lampe")), None);
}

#[test]
fn l_utilisateur_trouve_une_fois_chaque_conversation_avec_son_passage() {
    let lieu = Lieu::new();
    lieu.ecrire(
        UNE,
        &[
            lui("Un logo ?"),
            axolithe("Une lampe."),
            lui("Une autre lampe"),
            axolithe("Voilà."),
        ],
    );
    let trouvees = passages::conversations(&lieu.base.tenir(), "lampe", 30).unwrap();
    assert_eq!(trouvees.len(), 1);
    assert_eq!(trouvees[0].conversation, UNE);
    assert!(trouvees[0].extrait.contains(&("lampe".into(), true)));
}

/// La liste suit ce qui se tape, lettre après lettre ; un mot de deux lettres se cherche quand il est seul.
#[test]
fn un_mot_pas_encore_fini_trouve_deja() {
    let lieu = Lieu::new();
    lieu.ecrire(
        UNE,
        &[lui("Un logo 3D, une lampe"), axolithe("Une enseigne faite par IA.")],
    );
    let trouvees = |saisie: &str| passages::conversations(&lieu.base.tenir(), saisie, 30).unwrap();
    for saisie in [
        "lam",
        "lamp",
        "lampe",
        "log",
        "ense",
        "ensei",
        "un logo une lam",
        "3D",
        "ia",
        "IA ",
    ] {
        assert_eq!(trouvees(saisie).len(), 1, "{saisie}");
    }
    assert!(trouvees("lam")[0].extrait.contains(&("lampe".into(), true)));
    // Un mot fini, suivi d'un espace, se cherche entier ; une seule lettre ne cherche rien.
    for rien in ["lam ", "l", "zz", "a b"] {
        assert!(trouvees(rien).is_empty(), "{rien}");
    }
}
