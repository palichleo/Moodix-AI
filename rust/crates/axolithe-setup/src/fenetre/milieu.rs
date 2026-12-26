//! La taille de la fenêtre et sa place : au milieu de l'écran où est la souris (le double clic vient de là), quels que
//! soient le nombre d'écrans, leur échelle et leur taille. Sans place donnée, Windows la choisit : le haut à gauche.
//!
//! La fenêtre naît cachée, à sa place ; elle est mesurée, remise au milieu si Windows en a décidé autrement (l'échelle
//! de l'écran d'arrivée n'est sûre qu'une fois la fenêtre dessus), puis montrée quand sa page est dessinée.

use tao::dpi::{LogicalSize, PhysicalPosition, PhysicalSize};
use tao::event_loop::EventLoopWindowTarget;
use tao::window::{Window, WindowBuilder};

/// La page est dessinée pour cette taille.
pub(super) const TAILLE: LogicalSize<f64> = LogicalSize::new(860.0, 560.0);

/// Un rectangle de l'écran, en pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Zone {
    x: i32,
    y: i32,
    largeur: u32,
    hauteur: u32,
}

/// Où va la fenêtre, et de combien sa page se réduit pour tenir sur un petit écran (1 : pas du tout).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Place {
    zone: Zone,
    taille: PhysicalSize<u32>,
    pub reduite: f64,
}

/// La place de la fenêtre dans `zone` (ce que l'écran laisse libre), à l'échelle `echelle`.
fn placer(zone: Zone, echelle: f64) -> Place {
    let voulue: PhysicalSize<f64> = TAILLE.to_physical(echelle);
    // Un petit écran agrandi (un portable à 200 %) : la page se réduit d'un bloc, ses boutons du bas restent à portée.
    let reduite = (f64::from(zone.largeur) * 0.96 / voulue.width)
        .min(f64::from(zone.hauteur) * 0.96 / voulue.height)
        .min(1.0);
    Place {
        zone,
        taille: PhysicalSize::new(
            (voulue.width * reduite).round() as u32,
            (voulue.height * reduite).round() as u32,
        ),
        reduite,
    }
}

impl Place {
    /// Le coin d'une fenêtre de cette taille, au milieu.
    fn coin(&self, taille: PhysicalSize<u32>) -> PhysicalPosition<i32> {
        let marge = |zone: u32, fenetre: u32| i32::try_from(zone.saturating_sub(fenetre) / 2).unwrap_or(0);
        PhysicalPosition::new(
            self.zone.x + marge(self.zone.largeur, taille.width),
            self.zone.y + marge(self.zone.hauteur, taille.height),
        )
    }
}

/// La souris ; une compilation de mise au point la met où elle veut (`AXOLITHE_INSTALLEUR_SOURIS=x,y`) : chaque écran
/// s'essaie sans toucher à celle de l'utilisateur.
fn souris<T>(boucle: &EventLoopWindowTarget<T>) -> Option<PhysicalPosition<f64>> {
    if cfg!(debug_assertions)
        && let Some(dite) = axolithe_core::ancien_nom::variable_texte("AXOLITHE_INSTALLEUR_SOURIS")
        && let Some((x, y)) = dite.split_once(',')
        && let (Ok(x), Ok(y)) = (x.trim().parse(), y.trim().parse())
    {
        return Some(PhysicalPosition::new(x, y));
    }
    boucle.cursor_position().ok()
}

/// Ce que l'écran laisse aux fenêtres : lui, sans la barre des tâches quand le système la dit.
fn libre(ecran: &tao::monitor::MonitorHandle) -> Zone {
    let (coin, taille) = (ecran.position(), ecran.size());
    let entier = Zone {
        x: coin.x,
        y: coin.y,
        largeur: taille.width,
        hauteur: taille.height,
    };
    #[cfg(windows)]
    if let Some(zone) = axolithe_machine::ecran::zone_de_travail(coin.x, coin.y)
        && let (Ok(largeur), Ok(hauteur)) = (
            u32::try_from(zone.droite - zone.gauche),
            u32::try_from(zone.bas - zone.haut),
        )
    {
        return Zone {
            x: zone.gauche,
            y: zone.haut,
            largeur,
            hauteur,
        };
    }
    entier
}

/// La fenêtre à construire, à sa place ; rien de plus si aucun écran ne se lit.
pub(super) fn au_milieu<T>(
    fenetre: WindowBuilder,
    boucle: &EventLoopWindowTarget<T>,
) -> (WindowBuilder, Option<Place>) {
    let ecran = souris(boucle)
        .and_then(|souris| boucle.monitor_from_point(souris.x, souris.y))
        .or_else(|| boucle.primary_monitor())
        .or_else(|| boucle.available_monitors().next());
    match ecran.map(|ecran| placer(libre(&ecran), ecran.scale_factor())) {
        Some(place) => (
            fenetre
                .with_inner_size(place.taille)
                .with_position(place.coin(place.taille)),
            Some(place),
        ),
        None => (fenetre.with_inner_size(TAILLE), None),
    }
}

/// La fenêtre construite, encore cachée : sa vraie taille lue, remise au milieu si elle n'y est pas.
pub(super) fn verifier(fenetre: &Window, place: &Place) {
    if fenetre.inner_size() != place.taille {
        fenetre.set_inner_size(place.taille);
    }
    let coin = place.coin(fenetre.outer_size());
    if fenetre.outer_position().ok() != Some(coin) {
        fenetre.set_outer_position(coin);
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn zone(x: i32, y: i32, largeur: u32, hauteur: u32) -> Zone {
        Zone { x, y, largeur, hauteur }
    }

    #[test]
    fn au_milieu_de_chaque_ecran_et_de_chaque_echelle() {
        for (ecran, echelle, attendu) in [
            // La barre des tâches en bas : au milieu de ce qu'elle laisse.
            (zone(0, 0, 1920, 1032), 1.0, (530, 236)),
            // 4K à 150 % : la fenêtre fait 1290 × 840 pixels.
            (zone(0, 0, 3840, 2160), 1.5, (1275, 660)),
            // Un second écran à gauche du premier, plus bas ; un autre à droite, d'une autre échelle.
            (zone(-2560, 200, 2560, 1440), 1.0, (-1710, 640)),
            (zone(1920, 163, 1920, 1080), 1.25, (2342, 353)),
        ] {
            let place = placer(ecran, echelle);
            assert_eq!(place.reduite, 1.0, "{ecran:?}");
            let coin = place.coin(place.taille);
            assert_eq!((coin.x, coin.y), attendu, "{ecran:?} à {echelle}");
        }
    }

    #[test]
    fn un_petit_ecran_agrandi_garde_toute_la_fenetre_a_portee() {
        for (ecran, echelle) in [
            (zone(0, 0, 1366, 728), 1.5),
            (zone(0, 0, 1920, 1032), 2.0),
            (zone(100, 40, 800, 560), 1.0),
        ] {
            let place = placer(ecran, echelle);
            assert!(place.reduite < 1.0);
            let coin = place.coin(place.taille);
            assert!(coin.x >= ecran.x && coin.y >= ecran.y);
            assert!(coin.x + place.taille.width as i32 <= ecran.x + ecran.largeur as i32);
            assert!(coin.y + place.taille.height as i32 <= ecran.y + ecran.hauteur as i32);
            // Réduite d'un bloc : la page garde sa forme.
            let forme = f64::from(place.taille.width) / f64::from(place.taille.height);
            assert!((forme - TAILLE.width / TAILLE.height).abs() < 0.01);
        }
    }

    #[test]
    fn remise_au_milieu_quand_windows_lui_donne_une_autre_taille() {
        let place = placer(zone(0, 0, 1920, 1080), 1.0);
        let coin = place.coin(PhysicalSize::new(1075, 700));
        assert_eq!((coin.x, coin.y), (422, 190));
    }
}
