use super::*;
use crate::placement::MIO;

const SAIT: Savoir = Savoir {
    cache: false,
    reserve: false,
    allege: true,
};

fn ram(libre: f64) -> Memoire {
    Memoire {
        totale: 32.0 * GIO,
        libre: libre * GIO,
    }
}

fn carte(totale: f64) -> Memoire {
    Memoire {
        totale: totale * GIO,
        libre: (totale - 1.0) * GIO,
    }
}

/// Un modèle de 9 Go, dont 1 (la table des jetons) reste toujours en mémoire vive ; une conversation de 4 Go.
fn modele(ou: Ou<'_>) -> Ordinaire<'_> {
    Ordinaire {
        fichiers: 9.0 * GIO,
        mesure: Some(Mesure {
            poids: 8.0 * GIO,
            contexte: 4.0 * GIO,
            calcul: 500.0 * MIO,
        }),
        ou,
    }
}

fn ajuste(cartes: &[Memoire]) -> Ordinaire<'_> {
    modele(Ou::Ajuste { cartes, marges: 1.0 })
}

fn allege(modele: &Ordinaire<'_>, libre: f64) -> bool {
    let args = modele.alleger(SAIT, ram(libre), 0);
    assert!(args.is_empty() || args == ["--load-mode", "none"], "{args:?}");
    !args.is_empty()
}

/// Laissé à llama.cpp : entier sur sa carte, il s'allège même quand la mémoire vive est presque pleine ; en partie, il faut
/// qu'elle tienne le reste avec 4 Go de plus.
#[test]
fn un_modele_laisse_a_llama_s_allege_quand_la_memoire_vive_tient_le_reste() {
    let (entier, moitie) = ([carte(24.0)], [carte(8.0)]);
    assert!(allege(&ajuste(&entier), 4.5) && !allege(&ajuste(&entier), 3.0));
    // La carte de 8 Go en tient presque la moitié : 5 Go de fichiers et 2 de conversation restent.
    assert!(allege(&ajuste(&moitie), 12.0) && !allege(&ajuste(&moitie), 8.0));
    // Deux cartes tiennent ce qu'une ne tient pas ; une marge plus grande en tient moins.
    assert!(allege(&ajuste(&[carte(8.0), carte(8.0)]), 6.0) && !allege(&ajuste(&moitie), 6.0));
    let marge = Ou::Ajuste {
        cartes: &moitie,
        marges: 6.0,
    };
    assert!(!allege(&modele(marge), 12.0));
    // Des cartes que personne n'a mesurées : la mémoire vive doit pouvoir tout tenir.
    assert!(allege(&ajuste(&[]), 18.0) && !allege(&ajuste(&[]), 15.0));
}

/// Des couches données : leur part du modèle. Un modèle qui ne dit pas les siennes : compté tout entier en mémoire vive.
#[test]
fn des_couches_donnees_comptent_pour_leur_part() {
    let donne = |couches, blocs| modele(Ou::Donne { couches, blocs });
    assert!(allege(&donne(999, Some(32)), 4.5) && allege(&donne(33, Some(32)), 4.5));
    assert!(!allege(&donne(11, Some(32)), 12.0) && allege(&donne(11, Some(32)), 14.0));
    assert!(!allege(&donne(33, None), 15.0) && allege(&donne(33, None), 18.0));
}

#[test]
fn la_facon_de_charger_se_change_dans_les_arguments() {
    let mut args = arguments(true);
    *mode(&mut args).unwrap() = DIRECT.into();
    assert_eq!(args, ["--load-mode", "dio"]);
    assert_eq!(mode(&mut arguments(false)), None);
}

/// Un moteur qui ne sait pas le faire, ou deux manques de mémoire : le fichier est lu à la demande. Sans le compte du
/// moteur, ce que pèsent les fichiers.
#[test]
fn les_exceptions_restent() {
    let entier = modele(Ou::Donne {
        couches: 999,
        blocs: Some(32),
    });
    assert!(entier.alleger(Savoir::default(), ram(24.0), 0).is_empty());
    assert!(!entier.alleger(SAIT, ram(24.0), 1).is_empty());
    assert!(entier.alleger(SAIT, ram(24.0), 2).is_empty());
    let muet = Ordinaire { mesure: None, ..entier };
    assert!(allege(&muet, 4.0));
    let petite = [carte(6.0)];
    let muet = Ordinaire {
        mesure: None,
        ..modele(Ou::Ajuste {
            cartes: &petite,
            marges: 1.0,
        })
    };
    assert!(allege(&muet, 9.5) && !allege(&muet, 8.0));
}
