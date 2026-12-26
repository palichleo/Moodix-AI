use super::*;

/// Des mots de 10 points, larges de 5 points par lettre.
fn mots<'a>(places: &[(f32, f32, &'a str)]) -> Vec<Mot<'a>> {
    places
        .iter()
        .map(|(x, y, texte)| Mot {
            x: *x,
            fin: x + 5.0 * texte.chars().count() as f32,
            y: *y,
            hauteur: 10.0,
            texte,
        })
        .collect()
}

fn rendu(places: &[(f32, f32, &str)]) -> Vec<String> {
    colonnes::dans_l_ordre(en_lignes(mots(places)))
        .iter()
        .flat_map(|bloc| grille::aligner(bloc))
        .collect()
}

#[test]
fn un_exposant_reste_sur_sa_ligne_et_un_gras_double_ne_se_lit_qu_une_fois() {
    let mut places = mots(&[
        (50.0, 700.0, "Surface"),
        (50.3, 700.0, "Surface"),
        (90.0, 700.0, "12 m"),
        (110.5, 704.0, "2"),
    ]);
    places[3].hauteur = 6.0;
    let lignes = en_lignes(places);
    assert_eq!(lignes.len(), 1);
    assert_eq!(grille::aligner(&lignes), ["Surface 12 m2"]);
}

#[test]
fn une_etiquette_seule_reste_au_dessus_de_sa_colonne() {
    assert_eq!(
        rendu(&[
            (50.0, 700.0, "Nom"),
            (200.0, 700.0, "Ville"),
            (300.0, 700.0, "Âge"),
            (50.0, 688.0, "Anne-Sophie"),
            (200.0, 688.0, "Lyon"),
            (300.0, 688.0, "8"),
            (200.0, 676.0, "(Rhône)"),
        ]),
        [
            "Nom          Ville  Âge",
            "Anne-Sophie  Lyon   8",
            "             (Rhône)",
        ]
    );
}

#[test]
fn trois_colonnes_se_lisent_dans_l_ordre() {
    let phrase = "des mots qui remplissent la";
    let mut places = Vec::new();
    for rang in 0..8 {
        for x in [50.0, 220.0, 390.0] {
            places.push((x, 700.0 - rang as f32 * 12.0, phrase));
        }
    }
    let mut mots = mots(&places);
    for (rang, mot) in mots.iter_mut().enumerate() {
        mot.texte = [
            "premiere colonne bien pleine",
            "deuxieme colonne bien pleine",
            "troisieme colonne bien plein",
        ][rang % 3];
    }
    let blocs = colonnes::dans_l_ordre(en_lignes(mots));
    let debuts: Vec<&str> = blocs.iter().map(|bloc| bloc[0].morceaux[0].texte.as_str()).collect();
    assert_eq!(debuts.len(), 3);
    assert!(
        debuts[0].starts_with("premiere") && debuts[1].starts_with("deuxieme") && debuts[2].starts_with("troisieme")
    );
}

#[test]
fn des_etiquettes_partout_ne_font_pas_une_grille_sans_fin() {
    let textes: Vec<String> = (0..60).map(|rang| format!("etiquette-{rang}")).collect();
    let places: Vec<(f32, f32, &str)> = textes
        .iter()
        .enumerate()
        .map(|(rang, texte)| {
            (
                (rang % 20) as f32 * 80.0 + (rang / 20) as f32 * 25.0,
                700.0 - (rang / 20) as f32 * 12.0,
                texte.as_str(),
            )
        })
        .collect();
    assert!(rendu(&places).iter().all(|ligne| ligne.chars().count() < 400));
}

#[test]
fn les_points_de_conduite_disparaissent_et_les_vrais_restent() {
    assert_eq!(sans_conduite("Introduction . . . . . . 12"), "Introduction ... 12");
    assert_eq!(sans_conduite("Annexes ........"), "Annexes");
    assert_eq!(
        sans_conduite("Version 2.4.1, etc... fin."),
        "Version 2.4.1, etc... fin."
    );
}
