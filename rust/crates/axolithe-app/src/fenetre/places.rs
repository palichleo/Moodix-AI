//! Où vont la fenêtre et ses vues : sa taille à l'ouverture, et la place de chaque vue, relue à chaque changement.

use std::sync::atomic::Ordering;
#[cfg(windows)]
use std::{sync::PoisonError, time::Instant};

use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Rect, Webview, Window};

#[cfg(windows)]
use super::etat;
use super::{BARRE, BORD, DESSOUS, Etat};

/// La plus petite taille de la fenêtre, quand l'écran la tient.
pub(super) const MINIMUM: LogicalSize<f64> = LogicalSize::new(1168.0, 720.0);

/// La taille de la fenêtre à l'ouverture, et sa plus petite : la plus grande part de l'écran, au milieu, 78 % de sa largeur
/// et 81,5 % de sa hauteur (1498 × 880 sur 1920 × 1080), jamais sous 1280 × 720. Et jamais plus que ce que la barre des
/// tâches laisse (`libre`) : un portable à 175 ou 200 % n'a pas 1280 × 720, et la barre de la fenêtre en sortait.
pub(super) fn a_l_ouverture(ecran: LogicalSize<f64>, libre: LogicalSize<f64>) -> (LogicalSize<f64>, LogicalSize<f64>) {
    let tenir =
        |large: f64, haute: f64| LogicalSize::new(large.min(libre.width.floor()), haute.min(libre.height.floor()));
    let large = (ecran.width * 0.78).round().max(1280.0);
    let haute = (ecran.height * 0.815).round().max(720.0);
    (tenir(large, haute), tenir(MINIMUM.width, MINIMUM.height))
}

/// La place des vues sous la barre, en pixels de l'écran, pour l'intérieur de la fenêtre (`interieur`, en pixels) à
/// l'échelle `echelle` : dans le cadre, ou jusqu'aux bords de la fenêtre agrandie.
pub(super) fn dessous(interieur: PhysicalSize<u32>, echelle: f64, pleine: bool) -> Place {
    let pixels = |logique: f64| (logique * echelle).round() as u32;
    let (bord, barre) = (if pleine { 0 } else { pixels(BORD) }, pixels(BARRE));
    Place {
        position: PhysicalPosition::new(bord as i32, barre as i32),
        taille: PhysicalSize::new(
            interieur.width.saturating_sub(2 * bord),
            interieur.height.saturating_sub(barre + bord),
        ),
    }
}

/// La place de la page : depuis le haut de la fenêtre (elle dessine la barre), dans le cadre à gauche, à droite et en
/// bas, ou jusqu'aux bords de la fenêtre agrandie.
pub(super) fn sur_la_page(interieur: PhysicalSize<u32>, echelle: f64, pleine: bool) -> Place {
    let bord = if pleine { 0 } else { (BORD * echelle).round() as u32 };
    Place {
        position: PhysicalPosition::new(bord as i32, 0),
        taille: PhysicalSize::new(
            interieur.width.saturating_sub(2 * bord),
            interieur.height.saturating_sub(bord),
        ),
    }
}

/// La place d'une vue dans la fenêtre, en pixels de l'écran.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Place {
    pub position: PhysicalPosition<i32>,
    pub taille: PhysicalSize<u32>,
}

impl Place {
    /// La barre : toute la fenêtre.
    pub fn toute(interieur: PhysicalSize<u32>) -> Self {
        Place {
            position: PhysicalPosition::new(0, 0),
            taille: interieur,
        }
    }

    pub fn rect(self) -> Rect {
        Rect {
            position: self.position.into(),
            size: self.taille.into(),
        }
    }
}

/// La place qu'a une vue maintenant, lue du système ; rien si elle ne se lit pas.
pub(super) fn place_de(vue: &Webview) -> Option<Place> {
    Some(Place {
        position: vue.position().ok()?,
        taille: vue.size().ok()?,
    })
}

/// Remet `vue` à `voulue` si elle n'y est pas (une place lue qui diffère, ou illisible).
fn placer(vue: &Webview, voulue: Place) {
    if place_de(vue) != Some(voulue) {
        let _ = vue.set_bounds(voulue.rect());
        #[cfg(windows)]
        {
            *etat(vue.app_handle())
                .vues_placees
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = Some(Instant::now());
        }
    }
}

/// Dit à une vue sous la barre si elle a un cadre (ses coins arrondis, son liseré) ou si elle va jusqu'aux bords.
pub(super) fn cadrer(vue: &Webview, pleine: bool) {
    let _ = vue.eval(format!("window.axolitheCadre?.({pleine})"));
}

/// Les vues suivent la fenêtre : la barre est toute la fenêtre (le cadre), les autres dans le cadre. La taille de la
/// fenêtre et celle de chaque vue sont relues à chaque fois, et seule une vue qui n'est pas à sa place est remise : on
/// l'appelle sans compter (après la création des vues, au chargement de la page, à chaque changement de taille, de
/// place, d'écran, d'échelle, et quand la fenêtre revient devant). Un changement de taille arrivé pendant la création
/// des vues n'est jamais vu par `on_window_event` (son écoute s'inscrit par la file de la boucle, après lui) : sans
/// ces relectures, la page gardait la taille d'avant.
pub(super) fn disposer(fenetre: &Window) {
    // Réduite, elle n'a plus de taille : rien ne bouge jusqu'à son retour.
    if fenetre.is_minimized().unwrap_or(false) {
        return;
    }
    let (Ok(interieur), Ok(echelle)) = (fenetre.inner_size(), fenetre.scale_factor()) else {
        return;
    };
    let pleine = fenetre.is_maximized().unwrap_or(false);
    let changee = fenetre.state::<Etat>().pleine.swap(pleine, Ordering::SeqCst) != pleine;
    if let Some(barre) = fenetre.get_webview("bar") {
        placer(&barre, Place::toute(interieur));
    }
    for nom in DESSOUS {
        if let Some(vue) = fenetre.get_webview(nom) {
            let place = if nom == "page" {
                sur_la_page(interieur, echelle, pleine)
            } else {
                dessous(interieur, echelle, pleine)
            };
            placer(&vue, place);
            if changee {
                cadrer(&vue, pleine);
            }
        }
    }
}

/// `disposer` depuis le fil de la fenêtre, après ce qu'elle a déjà à faire.
pub(super) fn disposer_bientot(handle: &AppHandle) {
    let encore = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        if let Some(fenetre) = encore.get_window("main") {
            disposer(&fenetre);
        }
    });
}
