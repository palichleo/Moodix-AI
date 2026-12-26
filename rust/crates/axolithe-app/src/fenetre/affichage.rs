//! Ce que la fenêtre montre vraiment (Windows). La page tourne dans les processus de WebView2 : elle peut être prête,
//! se dessiner, et son image ne jamais arriver à l'écran. Elle n'en sait rien : la fenêtre restait vide, la barre seule
//! dessinée, jusqu'à ce qu'on la ferme.
//!
//! - La cause trouvée (16/12) : au démarrage, la surface où WebView2 dessine reste parfois à un pixel, ou posée
//!   ailleurs. Elle est vérifiée dès que la page se dessine, et remise (`veiller_sur_les_surfaces`) ; l'écran de
//!   démarrage reste devant la page jusqu'à ce qu'elle soit à sa place (`relayer_quand_la_page_se_voit`).
//! - Chaque panne d'un processus de WebView2 (la carte saturée, un pilote qui plante) est notée au journal ; le
//!   navigateur entier parti, les vues sont refaites, et une page dont le processus est parti est rechargée (sinon : la
//!   page d'erreur d'Edge).
//! - Pour toute autre cause : un peu après le démarrage, et quand la fenêtre revient devant, son image est regardée :
//!   vide, la page est remise à sa place, puis rechargée, puis les vues sont refaites, jusqu'à ce qu'elle se voie.
//!
//! Le serveur n'est pas touché : une réponse ou une création en cours continue.

use std::sync::PoisonError;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use axolithe_machine::ecran::{Zone, reposer_les_surfaces, surfaces_de_travers, zone_vide};
use tauri::window::Color;
use tauri::{AppHandle, Manager, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
};
use webview2_com::ProcessFailedEventHandler;

use super::places::place_de;
use super::{DESSOUS, dessous, disposer_bientot, etat, refaire_les_vues};

/// Le retour devant, ou une panne : le temps laissé à la page pour se dessiner.
const APRES: Duration = Duration::from_secs(2);
/// Après le démarrage, regardée plusieurs fois (à 2, 6, 14 et 30 s) : c'est là que la carte est la plus disputée.
const AU_DEPART: [Duration; 4] = [
    Duration::from_secs(2),
    Duration::from_secs(4),
    Duration::from_secs(8),
    Duration::from_secs(16),
];
/// Vide deux fois de suite, à cet écart : ce n'est pas une image manquée.
const ENCORE: Duration = Duration::from_millis(1200);
/// Le temps laissé à un remède.
const REMEDE: Duration = Duration::from_secs(4);
/// Les surfaces de WebView2 vérifiées à cet écart, pendant ce temps après le premier dessin de la page.
const SOUVENT: Duration = Duration::from_millis(120);
const SURFACES: Duration = Duration::from_secs(20);
/// Les remises détaillées au journal par veille ; au-delà, leur nombre seulement, à la fin.
const SURFACES_DETAILLEES: u32 = 10;
/// Le liseré et les coins arrondis de la page (public/axolithe.css, le cadre), qui ne comptent pas pour son contenu.
const LISERE: f64 = 16.0;
/// Les vues refaites au plus tant de fois par lancement : au-delà, la carte ne s'en remet pas.
const REFAITES: u32 = 5;
/// Le relais : les surfaces regardées à cet écart ; l'écran de démarrage laisse la place au plus tard après ce temps.
const RELAIS_SOUVENT: Duration = Duration::from_millis(30);
const RELAIS_AU_PLUS: Duration = Duration::from_millis(1500);

/// Les processus de cette vue sont écoutés : leur panne est notée, et réparée si elle la laisse vide.
#[allow(unsafe_code, reason = "l'écoute de WebView2 est un appel du système")]
pub(super) fn ecouter(vue: &Webview) {
    let (handle, nom) = (vue.app_handle().clone(), vue.label().to_string());
    let posee = vue.with_webview(move |plateforme| {
        let ecoute = ProcessFailedEventHandler::create(Box::new(move |_, details| {
            let mut genre = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(details) = details {
                // SAFETY : `details` vit le temps de cet appel, `genre` reçoit un nombre.
                unsafe { details.ProcessFailedKind(&mut genre)? };
            }
            en_panne(&handle, &nom, genre);
            Ok(())
        }));
        let mut jeton = 0;
        // SAFETY : sur le fil de la fenêtre, la vue est vivante ; elle garde l'écoute jusqu'à sa fin.
        let ecoutee = unsafe {
            plateforme
                .controller()
                .CoreWebView2()
                .and_then(|vue| vue.add_ProcessFailed(&ecoute, &mut jeton))
        };
        if let Err(erreur) = ecoutee {
            tracing::warn!("les pannes de l'affichage ne sont pas écoutées : {erreur}");
        }
    });
    if let Err(erreur) = posee {
        tracing::warn!("les pannes de l'affichage ne sont pas écoutées : {erreur}");
    }
}

/// Hors de l'événement de WebView2 : ses vues ne se referment pas pendant qu'il en parle.
fn en_panne(handle: &AppHandle, nom: &str, genre: COREWEBVIEW2_PROCESS_FAILED_KIND) {
    tracing::warn!(
        "affichage, vue « {nom} » : un processus de WebView2 s'est arrêté (genre {})",
        genre.0
    );
    let (handle, nom) = (handle.clone(), nom.to_string());
    std::thread::spawn(move || {
        if genre == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
            refaire(&handle);
        } else if genre == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
            && let Some(vue) = handle.get_webview(&nom)
        {
            let _ = vue.reload();
        }
        regarder(&handle);
    });
}

/// Les vues refaites, une seule fois quand plusieurs vues annoncent la même panne.
fn refaire(handle: &AppHandle) {
    let etat = etat(handle);
    if etat.quitte.load(Ordering::SeqCst) || etat.refaites_en_cours.swap(true, Ordering::SeqCst) {
        return;
    }
    if etat.refaites.fetch_add(1, Ordering::SeqCst) < REFAITES {
        tracing::warn!("affichage : les vues de la fenêtre sont refaites");
        // Le temps que le navigateur arrêté rende son dossier.
        std::thread::sleep(Duration::from_millis(700));
        refaire_les_vues(handle);
        veiller_sur_les_surfaces(handle, "après les vues refaites");
        std::thread::sleep(REMEDE);
    } else {
        tracing::error!("affichage : les vues ont été refaites {REFAITES} fois, la carte graphique ne suit pas");
    }
    etat.refaites_en_cours.store(false, Ordering::SeqCst);
}

/// Regarde dans un instant si la page se voit, et y remédie ; déjà demandé, ce regard-là suffit.
pub(super) fn regarder(handle: &AppHandle) {
    if etat(handle).regard_demande.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = handle.clone();
    std::thread::spawn(move || {
        std::thread::sleep(APRES);
        etat(&handle).regard_demande.store(false, Ordering::SeqCst);
        remedier(&handle);
    });
}

/// La page vient de se dire prête pour la première fois : regardée à chacun des temps de `AU_DEPART`.
pub(super) fn regarder_le_depart(handle: &AppHandle) {
    let handle = handle.clone();
    std::thread::spawn(move || {
        for attente in AU_DEPART {
            std::thread::sleep(attente);
            remedier(&handle);
        }
    });
}

/// Ce que le journal en dit, et ce qu'il fait.
type Remede = (&'static str, fn(&AppHandle));

/// Un seul à la fois : deux remèdes ne se croisent pas.
fn remedier(handle: &AppHandle) {
    let etat = etat(handle);
    let _seul = etat.regard.lock().unwrap_or_else(PoisonError::into_inner);
    let remedes: [Remede; 3] = [
        ("remise à sa place", replacer),
        ("rechargée", recharger),
        ("refaite", refaire),
    ];
    for (nom, remede) in remedes {
        if !vide(handle) {
            return;
        }
        std::thread::sleep(ENCORE);
        if !vide(handle) {
            return;
        }
        tracing::warn!("affichage : la page est prête mais ne se voit pas ; elle est {nom}");
        remede(handle);
        std::thread::sleep(REMEDE);
    }
    if vide(handle) {
        tracing::error!("affichage : la page ne se voit toujours pas");
    }
}

/// La page, prête, devrait se voir, et sa place n'a que la couleur de la salle.
fn vide(handle: &AppHandle) -> bool {
    let etat = etat(handle);
    let prete = etat.demarrage().pret.is_some();
    if !prete
        || etat.quitte.load(Ordering::SeqCst)
        || etat.cachee.load(Ordering::SeqCst)
        || DESSOUS
            .iter()
            .any(|nom| *nom != "page" && handle.get_webview(nom).is_some())
    {
        return false;
    }
    let Some(fenetre) = handle.get_window("main") else {
        return false;
    };
    if !fenetre.is_visible().unwrap_or(false) || fenetre.is_minimized().unwrap_or(true) {
        return false;
    }
    let (Ok(interieur), Ok(echelle), Ok(systeme)) = (fenetre.inner_size(), fenetre.scale_factor(), fenetre.hwnd())
    else {
        return false;
    };
    let place = dessous(interieur, echelle, etat.pleine.load(Ordering::SeqCst));
    let (Ok(largeur), Ok(hauteur)) = (i32::try_from(place.taille.width), i32::try_from(place.taille.height)) else {
        return false;
    };
    let bord = (LISERE * echelle).round() as i32;
    let zone = Zone {
        x: place.position.x + bord,
        y: place.position.y + bord,
        largeur: largeur - 2 * bord,
        hauteur: hauteur - 2 * bord,
    };
    let Color(rouge, vert, bleu, _) = *etat.fond.lock().unwrap_or_else(PoisonError::into_inner);
    zone_vide(systeme.0 as isize, zone, [rouge, vert, bleu]) == Some(true)
}

/// Les surfaces de WebView2 reposées sur leur vue, puis la barre et la page retaillées d'un pixel et remises : une
/// surface restée à un pixel ne grandit que quand sa vue change de taille (cacher puis montrer la vue, ou recharger la
/// page, n'y fait rien).
fn replacer(handle: &AppHandle) {
    if let Some(Ok(systeme)) = handle.get_window("main").map(|fenetre| fenetre.hwnd()) {
        reposer_les_surfaces(systeme.0 as isize);
    }
    for nom in ["bar", "page"] {
        if let Some(vue) = handle.get_webview(nom)
            && let Some(mut place) = place_de(&vue)
        {
            place.taille.height = place.taille.height.saturating_sub(1);
            let _ = vue.set_bounds(place.rect());
        }
    }
    std::thread::sleep(Duration::from_millis(50));
    // À la place qu'elles doivent avoir maintenant : la fenêtre a pu changer entre-temps.
    disposer_bientot(handle);
}

/// Ce que fait le relais après un regard aux surfaces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Relais {
    /// L'écran de démarrage laisse la place.
    Fermer,
    /// Il reste devant la page, qui n'est pas encore à sa place.
    Attendre,
    /// Il reste devant elle pendant qu'elle est remise.
    Remettre,
}

/// `de_suite` : les regards de suite qui ont vu une surface ailleurs que sur sa vue (0 : toutes à leur place) ;
/// `ecoule` : depuis le début du relais. Vue deux fois de suite ailleurs, la surface est remise (une seule fois ne
/// dit rien : elle suit peut-être encore un changement de taille), puis encore tous les six regards ; au bout de
/// `RELAIS_AU_PLUS`, l'écran de démarrage laisse la place quoi qu'il en soit : la veille des surfaces continue.
pub(super) fn relais_apres(de_suite: u32, ecoule: Duration) -> Relais {
    if de_suite == 0 || ecoule >= RELAIS_AU_PLUS {
        Relais::Fermer
    } else if de_suite >= 2 && (de_suite - 2).is_multiple_of(6) {
        Relais::Remettre
    } else {
        Relais::Attendre
    }
}

/// Le relais (`fermer` : l'écran de démarrage laisse la place à la page) quand les surfaces de WebView2 sont sur leurs
/// vues. Avant, l'écran de démarrage se fermait dès que la page avait dessiné la scène, et la veille des surfaces ne
/// la regardait que 120 ms plus tard, deux fois de suite : une surface posée ailleurs se voyait tout ce temps. Derrière
/// l'écran de démarrage, sa remise ne se voit pas.
pub(super) fn relayer_quand_la_page_se_voit(handle: &AppHandle, fermer: fn(&AppHandle)) {
    let handle = handle.clone();
    std::thread::spawn(move || {
        let debut = Instant::now();
        let (mut de_suite, mut vue_ailleurs) = (0, false);
        loop {
            let ecarts = handle
                .get_window("main")
                .and_then(|fenetre| fenetre.hwnd().ok())
                .map(|systeme| surfaces_de_travers(systeme.0 as isize))
                .unwrap_or_default();
            de_suite = if ecarts.is_empty() { 0 } else { de_suite + 1 };
            match relais_apres(de_suite, debut.elapsed()) {
                Relais::Fermer => break,
                Relais::Attendre => {}
                Relais::Remettre => {
                    if !vue_ailleurs {
                        let ecarts: Vec<String> = ecarts.iter().map(ToString::to_string).collect();
                        tracing::warn!(
                            "affichage : au relais, la surface d'une vue n'était pas à sa place ; elle est remise \
                             derrière l'écran de démarrage ({})",
                            ecarts.join(" ; ")
                        );
                    }
                    vue_ailleurs = true;
                    let etat = etat(&handle);
                    let _seul = etat.regard.lock().unwrap_or_else(PoisonError::into_inner);
                    replacer(&handle);
                }
            }
            std::thread::sleep(RELAIS_SOUVENT);
        }
        if vue_ailleurs {
            tracing::warn!(
                "affichage : l'écran de démarrage a laissé la place {} ms après le relais{}",
                debut.elapsed().as_millis(),
                if de_suite == 0 {
                    ", la page à sa place"
                } else {
                    ", la page toujours pas à sa place"
                }
            );
        }
        fermer(&handle);
    });
}

/// Au démarrage, la surface de WebView2 reste parfois à un pixel, ou posée ailleurs (`surfaces_de_travers`) : vérifiée
/// souvent dès que la page se dessine, avant même que l'écran de démarrage laisse la place. `pourquoi` : ce qui a
/// lancé la veille, pour le journal.
///
/// Chez Léo (16-19/12), la remise est notée à presque un lancement sur deux, jusqu'à six fois en neuf secondes. La
/// remise elle-même change deux fois la taille des vues (`replacer`), et la veille ne sait pas distinguer une surface
/// restée à un pixel d'une surface qui suit encore un changement de taille : elle peut se redéclencher d'elle-même si
/// la carte tarde à suivre. Ce n'est pas établi : le journal dit donc, pour les premières remises, où étaient la vue
/// et sa surface, et depuis quand les vues avaient été mises en place et remises.
pub(super) fn veiller_sur_les_surfaces(handle: &AppHandle, pourquoi: &'static str) {
    let handle = handle.clone();
    std::thread::spawn(move || {
        let etat = etat(&handle);
        let debut = Instant::now();
        let (mut de_suite, mut remises, mut precedente) = (0, 0_u32, None::<Instant>);
        let depuis = |quand: Option<Instant>| {
            quand.map_or_else(
                || "jamais".to_string(),
                |quand| format!("il y a {} ms", quand.elapsed().as_millis()),
            )
        };
        while debut.elapsed() < SURFACES && !etat.quitte.load(Ordering::SeqCst) {
            std::thread::sleep(SOUVENT);
            let Some(Ok(systeme)) = handle.get_window("main").map(|fenetre| fenetre.hwnd()) else {
                break;
            };
            let ecarts = surfaces_de_travers(systeme.0 as isize);
            de_suite = if ecarts.is_empty() { 0 } else { de_suite + 1 };
            // Deux fois de suite : ce n'est pas la fenêtre qui change de taille.
            if de_suite == 2 {
                remises += 1;
                if remises <= SURFACES_DETAILLEES {
                    let placees = *etat.vues_placees.lock().unwrap_or_else(PoisonError::into_inner);
                    let ecarts: Vec<String> = ecarts.iter().map(ToString::to_string).collect();
                    tracing::warn!(
                        "affichage : la surface d'une vue n'était pas à sa place ; elle est remise ({pourquoi}, \
                         n° {remises}, {} ms après le début de la veille ; {} ; vues mises en place {} ; remise \
                         précédente {})",
                        debut.elapsed().as_millis(),
                        ecarts.join(" ; "),
                        depuis(placees),
                        depuis(precedente)
                    );
                }
                let _seul = etat.regard.lock().unwrap_or_else(PoisonError::into_inner);
                replacer(&handle);
                precedente = Some(Instant::now());
                de_suite = 0;
            }
        }
        if remises > SURFACES_DETAILLEES {
            tracing::warn!(
                "affichage : {remises} remises de surface en {} s ({pourquoi}), les {SURFACES_DETAILLEES} premières \
                 détaillées",
                debut.elapsed().as_secs()
            );
        }
    });
}

fn recharger(handle: &AppHandle) {
    if let Some(page) = handle.get_webview("page") {
        let _ = page.reload();
    }
}
