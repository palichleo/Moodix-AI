//! La carte de la dictée : l'invitée d'une carte, jamais son occupante. Elle y va quand elle y tient sans
//! rien prendre à personne, et en part dès que la place manque.

const GIO: f64 = 1024.0 * 1024.0 * 1024.0;

/// Une carte où la dictée peut aller, et sa mémoire maintenant, en octets.
#[derive(Debug, Clone, PartialEq)]
pub struct Place {
    /// Son identifiant (nvidia-smi), ou le nom que llama.cpp lui donne (`Vulkan0`).
    pub carte: String,
    /// Son nom, tel que la page le dit.
    pub nom: String,
    pub totale: f64,
    pub libre: f64,
}

/// Ce qui doit rester libre à côté de la dictée, pour l'écran, une fenêtre de plus, un jeu qui commence : un gibioctet,
/// ou le dixième d'une grande carte.
fn marge(totale: f64) -> f64 {
    GIO.max(totale / 10.0)
}

/// Ce qu'une carte de cette taille doit avoir de libre pour que `besoin` y tienne avec sa marge.
pub fn demande(besoin: f64, totale: f64) -> f64 {
    besoin + marge(totale)
}

/// La plus libre de celles où `besoin` tient avec sa marge ; rien : le processeur.
pub fn la_plus_libre(places: &[Place], besoin: f64) -> Option<&Place> {
    let mut assez: Vec<&Place> = places
        .iter()
        .filter(|place| place.libre >= demande(besoin, place.totale))
        .collect();
    // Tri stable : à place égale, l'ordre de nvidia-smi.
    assez.sort_by(|a, b| b.libre.total_cmp(&a.libre));
    assez.first().copied()
}

/// Chargée sur cette carte, la dictée n'y laisse plus sa marge : un autre programme a besoin de la place.
pub fn a_l_etroit(place: &Place) -> bool {
    place.libre < marge(place.totale)
}

/// Une carte telle que `llama-server --list-devices` la dit : « Vulkan0: AMD Radeon RX 7900 XTX (24560 MiB, 23000 MiB
/// free) ». Rien pour une ligne sans sa mémoire.
pub fn lire_un_appareil(ligne: &str) -> Option<Place> {
    let (carte, reste) = ligne.split_once(':')?;
    let (nom, memoire) = reste.trim().strip_suffix("free)")?.rsplit_once('(')?;
    let (totale, libre) = memoire.split_once(',')?;
    let octets = |texte: &str| {
        let mio: f64 = texte.trim().strip_suffix("MiB")?.trim().parse().ok()?;
        Some(mio * 1024.0 * 1024.0)
    };
    Some(Place {
        carte: carte.trim().to_string(),
        nom: crate::cartes::nom_court(nom.trim()),
        totale: octets(totale)?,
        libre: octets(libre)?,
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    const BESOIN: f64 = 3.6 * GIO;

    fn place(carte: &str, totale: f64, libre: f64) -> Place {
        Place {
            carte: carte.into(),
            nom: carte.into(),
            totale: totale * GIO,
            libre: libre * GIO,
        }
    }

    #[test]
    fn la_carte_la_plus_libre_ou_le_processeur() {
        let choisie = |places: &[Place]| la_plus_libre(places, BESOIN).map(|place| place.carte.clone());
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
    fn une_carte_sans_nvidia_smi() {
        let lue = lire_un_appareil("Vulkan0: AMD Radeon RX 7900 XTX (24560 MiB, 23000 MiB free)").unwrap();
        assert_eq!(
            (lue.carte.as_str(), lue.nom.as_str()),
            ("Vulkan0", "AMD Radeon RX 7900 XTX")
        );
        assert_eq!(
            (lue.totale / GIO * 1024.0, lue.libre / GIO * 1024.0),
            (24560.0, 23000.0)
        );
        // Un nom qui a des parenthèses.
        let lue = lire_un_appareil("Vulkan1: Intel(R) Arc(TM) A770 Graphics (16032 MiB, 15200 MiB free)").unwrap();
        assert_eq!(lue.nom, "Intel(R) Arc(TM) A770 Graphics");
        assert_eq!(lire_un_appareil("BLAS: Accelerate"), None);
        assert_eq!(lire_un_appareil("Metal: Apple M2 (0 MiB)"), None);
    }

    #[test]
    fn elle_part_quand_la_place_manque() {
        // Tout juste entrée, elle n'est pas à l'étroit : pas d'aller et retour.
        let (totale, libre) = (12.0, 3.6 + 1.3);
        assert!(la_plus_libre(&[place("a", totale, libre)], BESOIN).is_some());
        assert!(!a_l_etroit(&place("a", totale, libre - 3.6)));
        assert!(a_l_etroit(&place("a", totale, 0.9)));
    }
}
