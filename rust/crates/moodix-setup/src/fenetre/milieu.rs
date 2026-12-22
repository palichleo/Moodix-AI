//! La taille de la fenêtre, et sa place au milieu de l'écran.

use tao::dpi::{LogicalSize, PhysicalPosition, PhysicalSize};
use tao::event_loop::EventLoopWindowTarget;
use tao::window::WindowBuilder;

/// La page est dessinée pour cette taille.
const TAILLE: LogicalSize<f64> = LogicalSize::new(900.0, 600.0);

/// Au milieu de l'écran où est la souris (le double clic vient de là), sinon de l'écran principal. Sans place donnée,
/// Windows la choisit : le haut à gauche de l'écran.
pub(super) fn au_milieu<T>(fenetre: WindowBuilder, boucle: &EventLoopWindowTarget<T>) -> WindowBuilder {
    let ecran = boucle
        .cursor_position()
        .ok()
        .and_then(|souris| boucle.monitor_from_point(souris.x, souris.y))
        .or_else(|| boucle.primary_monitor());
    let fenetre = fenetre.with_inner_size(TAILLE);
    match ecran {
        Some(ecran) => fenetre.with_position(coin(ecran.position(), ecran.size(), ecran.scale_factor())),
        None => fenetre,
    }
}

/// Le coin de la fenêtre, en pixels, pour un écran : son origine, sa taille, son échelle. Une fenêtre plus grande que
/// l'écran garde son coin dedans, pour que ses boutons du haut restent à portée.
fn coin(origine: PhysicalPosition<i32>, ecran: PhysicalSize<u32>, echelle: f64) -> PhysicalPosition<i32> {
    let fenetre = TAILLE.to_physical::<u32>(echelle);
    let marge = |ecran: u32, fenetre: u32| i32::try_from(ecran.saturating_sub(fenetre) / 2).unwrap_or(0);
    PhysicalPosition::new(
        origine.x + marge(ecran.width, fenetre.width),
        origine.y + marge(ecran.height, fenetre.height),
    )
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn au_milieu_de_chaque_ecran_et_de_chaque_echelle() {
        for (origine, ecran, echelle, attendu) in [
            ((0, 0), (1920, 1080), 1.0, (510, 240)),
            // 4K à 150 % : la fenêtre fait 1350 × 900 pixels.
            ((0, 0), (3840, 2160), 1.5, (1245, 630)),
            // Un second écran à gauche du premier, plus bas.
            ((-2560, 200), (2560, 1440), 1.25, (-1843, 545)),
            // Un écran plus petit que la fenêtre : le coin reste dedans.
            ((1920, 0), (1366, 768), 2.0, (1920, 0)),
        ] {
            let coin = coin(origine.into(), ecran.into(), echelle);
            assert_eq!((coin.x, coin.y), attendu, "écran {ecran:?} à {echelle}");
        }
    }
}
