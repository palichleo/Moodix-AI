//! La carte de la dictée en Automatique : l'invitée d'une carte, jamais son occupante. Elle y va quand elle y tient sans
//! rien prendre à personne, et en part dès que la place manque.

const GIO: f64 = 1024.0 * 1024.0 * 1024.0;

/// Une carte où la dictée peut aller, et sa mémoire maintenant, en octets.
#[derive(Debug, Clone, PartialEq)]
pub struct Place {
    pub carte: String,
    pub totale: f64,
    pub libre: f64,
}

/// Ce qui doit rester libre à côté de la dictée, pour l'écran, une fenêtre de plus, un jeu qui commence : un gibioctet,
/// ou le dixième d'une grande carte.
fn marge(totale: f64) -> f64 {
    GIO.max(totale / 10.0)
}

/// La plus libre de celles où `besoin` tient avec sa marge ; rien : le processeur.
pub fn la_plus_libre(places: &[Place], besoin: f64) -> Option<String> {
    let mut assez: Vec<&Place> = places
        .iter()
        .filter(|place| place.libre >= besoin + marge(place.totale))
        .collect();
    // Tri stable : à place égale, l'ordre de nvidia-smi.
    assez.sort_by(|a, b| b.libre.total_cmp(&a.libre));
    assez.first().map(|place| place.carte.clone())
}

/// Chargée sur cette carte, la dictée n'y laisse plus sa marge : un autre programme a besoin de la place.
pub fn a_l_etroit(place: &Place) -> bool {
    place.libre < marge(place.totale)
}

#[cfg(test)]
mod essais {
    use super::*;

    const BESOIN: f64 = 3.6 * GIO;

    fn place(carte: &str, totale: f64, libre: f64) -> Place {
        Place {
            carte: carte.into(),
            totale: totale * GIO,
            libre: libre * GIO,
        }
    }

    #[test]
    fn la_carte_la_plus_libre_ou_le_processeur() {
        let choisie = |places: &[Place]| la_plus_libre(places, BESOIN);
        // Aucune carte.
        assert_eq!(choisie(&[]), None);
        // Une petite : 4 Go jamais, 8 Go quand elle est presque vide.
        assert_eq!(choisie(&[place("a", 4.0, 3.9)]), None);
        assert_eq!(choisie(&[place("a", 8.0, 7.0)]).as_deref(), Some("a"));
        assert_eq!(choisie(&[place("a", 8.0, 4.5)]), None);
        // Une grande que le chat remplit.
        assert_eq!(choisie(&[place("a", 24.0, 1.5)]), None);
        // Une grande garde le dixième de sa mémoire aux autres.
        assert_eq!(choisie(&[place("a", 24.0, 5.5)]), None);
        assert_eq!(choisie(&[place("a", 24.0, 6.5)]).as_deref(), Some("a"));
        // Deux : le chat tient l'une, l'autre sert, quel que soit leur ordre ; vides, la plus libre.
        assert_eq!(
            choisie(&[place("a", 24.0, 2.0), place("b", 12.0, 11.0)]).as_deref(),
            Some("b")
        );
        assert_eq!(
            choisie(&[place("a", 12.0, 11.0), place("b", 24.0, 23.0)]).as_deref(),
            Some("b")
        );
        assert_eq!(choisie(&[place("a", 24.0, 2.0), place("b", 12.0, 3.0)]), None);
    }

    #[test]
    fn elle_part_quand_la_place_manque() {
        // Tout juste entrée, elle n'est pas à l'étroit : pas d'aller et retour.
        let (totale, libre) = (12.0, 3.6 + 1.3);
        assert_eq!(
            la_plus_libre(&[place("a", totale, libre)], BESOIN).as_deref(),
            Some("a")
        );
        assert!(!a_l_etroit(&place("a", totale, libre - 3.6)));
        assert!(a_l_etroit(&place("a", totale, 0.9)));
    }
}
