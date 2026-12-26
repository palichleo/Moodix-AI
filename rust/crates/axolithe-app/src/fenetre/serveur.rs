//! Le serveur de la fenêtre : repris ou lancé, conduit jusqu'à la fin, attendu quand il redémarre ; planté, la panne.

use std::net::TcpListener;
use std::process::Child;
use std::sync::PoisonError;
use std::sync::atomic::Ordering;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::{Duration, Instant};

use axolithe_core::{Code, Probleme};
use serde_json::json;
use tauri::{AppHandle, Manager, Url, WebviewBuilder, WebviewUrl};

use super::devoiler;
use super::places::dessous;
use super::{droits_de_la_page, ecoule, en_css, etat, finir, rouvrir, vue};
use crate::lanceur::controle::Fin;
use crate::lanceur::http::ecoute;
use crate::lanceur::une_fenetre::{self, Verrou};
use crate::lanceur::{
    self, Bref, Echec, Present, RELANCE, Trouve, attendre, lancer_et_attendre, present, trouver_ou_lancer,
};

/// Ce que le serveur peut mettre à répondre ; puis ce que la page peut mettre à se dire prête.
const ATTENTE_SERVEUR: Duration = Duration::from_secs(90);
const PRETE_EN: Duration = Duration::from_secs(25);

/// Le serveur parti proprement sans dire « restarting » (un serveur lancé à la main, relancé) : le temps laissé au
/// suivant avant de dire la panne.
const SUIVANT_EN: Duration = Duration::from_secs(20);

/// Fermée par la croix ou « Fermer Axolithe » : ce que le serveur conduit a pour finir proprement.
const FIN_DU_SERVEUR: Duration = Duration::from_secs(10);

/// Ce que l'écran de démarrage dit d'un échec : la raison, en texte JavaScript sûr (guillemets, retours).
pub fn echec_dit(raison: &str) -> String {
    format!(
        "window.axolitheEchec?.({})",
        serde_json::to_string(raison).unwrap_or_else(|_| "''".into())
    )
}

/// Le serveur, hors du fil de la fenêtre : repris s'il tourne, lancé sinon (déjà fait avant la fenêtre quand rien
/// n'écoutait), attendu ; puis sa page sous l'écran de démarrage, et la veille jusqu'à la fin.
pub(super) fn veiller(handle: AppHandle, lance_avant: Option<Child>) {
    let etat = etat(&handle);
    let abandon = || etat.quitte.load(Ordering::SeqCst);
    let obtenu = match lance_avant {
        Some(enfant) => lancer_et_attendre(&etat.cible(), Some(enfant), true, ATTENTE_SERVEUR, &abandon)
            .map(|(bref, enfant)| (bref, Some(enfant))),
        None => trouver_ou_lancer(&etat.cible(), &*etat.identite, true, &abandon).map(|trouve| match trouve {
            Trouve::Ouvert(bref) => (bref, None),
            Trouve::Lance(bref, enfant) => (bref, Some(enfant)),
        }),
    };
    let (bref, enfant) = match obtenu {
        Ok(obtenu) => obtenu,
        Err(_) if abandon() => return,
        Err(echec) => return echouer(&handle, &echec),
    };
    adopter(&handle, &bref, enfant);
    // Le serveur répond : noté, et dit à l'écran de démarrage (sa ligne, si elle était là).
    let repondu = ecoule(&handle);
    etat.demarrage().serveur = Some(repondu);
    if let Some(ecran) = handle.get_webview("splash") {
        let _ = ecran.eval(format!("window.axolitheEtape?.('serveur', {repondu})"));
    }
    aller_a_la_page(&handle);
    // Une page qui ne pose pas la scène et ne se dit jamais prête : montrée quand même.
    let encore = handle.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PRETE_EN);
        devoiler(&encore);
    });
    suivre(&handle);
}

/// Le serveur de la fenêtre : `bref`, conduit s'il a été lancé pour une fenêtre.
fn adopter(handle: &AppHandle, bref: &Bref, enfant: Option<Child>) {
    changer_de_port(handle, bref.port);
    let etat = etat(handle);
    let conduit = enfant.is_some()
        || lanceur::instance(&etat.cible.donnees)
            .is_some_and(|instance| instance.controle && Some(instance.pid) == bref.pid);
    let mut serveur = etat.serveur();
    serveur.jeton = Some(bref.jeton.clone());
    serveur.conduit = conduit;
    if enfant.is_some() {
        serveur.enfant = enfant;
    }
}

/// Le port choisi a été pris avant que le serveur y écoute, et il en a un autre : la page y reçoit ses droits, et les
/// fenêtres lancées ensuite y trouvent celle-ci.
fn changer_de_port(handle: &AppHandle, port: u16) {
    let etat = etat(handle);
    if etat.port.swap(port, Ordering::SeqCst) == port {
        return;
    }
    if let Err(erreur) = handle.add_capability(droits_de_la_page(port)) {
        tracing::error!("la page n'a pas reçu ses droits sur la fenêtre : {erreur}");
    }
    if let Verrou::Tenu(ecoute) = une_fenetre::reclamer(port, &etat.dossier, Duration::ZERO) {
        let (handle, dossier) = (handle.clone(), etat.dossier.clone());
        std::thread::spawn(move || repondre_aux_suivantes(ecoute, &dossier, &|| Some(&handle)));
    }
}

/// Les fenêtres lancées après celle-ci. `fenetre` : rien tant qu'elle n'existe pas, et elle arrive d'elle-même devant.
pub(super) fn repondre_aux_suivantes<'a>(
    ecoute: TcpListener,
    dossier: &str,
    fenetre: &dyn Fn() -> Option<&'a AppHandle>,
) {
    une_fenetre::repondre(
        ecoute,
        dossier,
        &|| fenetre().is_some_and(|handle| etat(handle).quitte.load(Ordering::SeqCst)),
        &|| {
            if let Some(handle) = fenetre() {
                rouvrir(handle);
            }
        },
    );
}

pub(super) fn aller_a_la_page(handle: &AppHandle) {
    let Some(page) = handle.get_webview("page") else {
        return;
    };
    if let Ok(adresse) = etat(handle).cible().adresse().parse::<Url>() {
        let _ = page.navigate(adresse);
    }
}

/// L'échec du lancement, dit par l'écran de démarrage (gardé pour lui s'il se charge après).
fn echouer(handle: &AppHandle, echec: &Echec) {
    tracing::error!("la fenêtre n'a pas pu ouvrir Axolithe : {}", echec.texte());
    let script = echec_dit(&echec.texte());
    etat(handle).demarrage().echec = Some(script.clone());
    if let Some(ecran) = handle.get_webview("splash") {
        let _ = ecran.eval(&script);
    }
}

/// Ce que la fenêtre voit du serveur qu'elle ne conduit pas : il répond (même jeton), un autre le remplace (relancé),
/// ou plus rien.
fn surveiller(handle: &AppHandle, jeton: &str) -> Fin {
    let etat = etat(handle);
    loop {
        std::thread::sleep(Duration::from_secs(1));
        if etat.quitte.load(Ordering::SeqCst) {
            return Fin::Arrete;
        }
        match present(etat.port(), Duration::from_secs(5)) {
            Ok(Present::Axolithe(bref)) if bref.jeton == jeton => {}
            Ok(Present::Muet) => {}
            Ok(Present::Axolithe(_)) => return Fin::Relance,
            // Le serveur conduit par un autre (le terminal d'`axolithe --navigateur`) puis repris : le même jeton.
            Ok(Present::Personne) | Err(_) => return Fin::Perdu,
        }
    }
}

/// Jusqu'à la fin de la fenêtre : le serveur conduit (ou surveillé) ; relancé, il est attendu ; planté, la panne.
fn suivre(handle: &AppHandle) {
    let etat = etat(handle);
    let abandon = || etat.quitte.load(Ordering::SeqCst);
    loop {
        let (Some(jeton), conduit) = ({
            let serveur = etat.serveur();
            (serveur.jeton.clone(), serveur.conduit)
        }) else {
            return;
        };
        let fin = if conduit {
            match etat.conduite.conduire(etat.port(), &jeton, &mut || {}) {
                // Un autre le conduit (une autre fenêtre ne peut pas : le terminal d'`axolithe --navigateur`).
                Fin::DejaTenu => {
                    etat.serveur().conduit = false;
                    continue;
                }
                autre @ (Fin::Arrete | Fin::Relance | Fin::Perdu | Fin::Refuse) => autre,
            }
        } else {
            surveiller(handle, &jeton)
        };
        if abandon() {
            return;
        }
        let suivant = match fin {
            // Arrêté proprement sans que la fenêtre le demande (« Fermer l'application », un arrêt d'ailleurs).
            Fin::Arrete => return finir(handle, "le serveur s'est arrêté sans relance"),
            Fin::Relance => attendre(&etat.cible(), Some(&jeton), RELANCE, None, &abandon).ok(),
            Fin::Perdu | Fin::Refuse => match present(etat.port(), Duration::from_millis(1500)) {
                // Lent à répondre, ou le même : le flux est redemandé.
                Ok(Present::Muet) => continue,
                Ok(Present::Axolithe(bref)) if bref.jeton == jeton => continue,
                Ok(Present::Axolithe(bref)) => Some(*bref),
                // Parti proprement sans le dire (un serveur lancé à la main, relancé) : le suivant est attendu un
                // peu. Planté (axolithe.instance laissé) : la panne.
                Ok(Present::Personne) | Err(_) if !lanceur::instance_laissee(&etat.cible.donnees) => {
                    attendre(&etat.cible(), Some(&jeton), SUIVANT_EN, None, &abandon).ok()
                }
                Ok(Present::Personne) | Err(_) => None,
            },
            Fin::DejaTenu => continue,
        };
        if abandon() {
            return;
        }
        match suivant {
            // La page se recharge seule sur un nouveau jeton (public/app.js, serverRestarted).
            Some(bref) => adopter(handle, &bref, None),
            None => {
                if !panne(handle) {
                    return;
                }
            }
        }
    }
}

/// Le serveur s'est arrêté sans qu'on le lui demande : la vue de la panne le dit, avec la fin de son journal, et
/// attend « Relancer », ou qu'il revienne de lui-même (une mise à jour qui a tardé). Relancé, la page le reprend. Faux si
/// la fenêtre se ferme entre-temps.
fn panne(handle: &AppHandle) -> bool {
    let etat = etat(handle);
    let mut raison = String::new();
    loop {
        let (relance, demandee): (Sender<()>, Receiver<()>) = channel();
        *etat.relance.lock().unwrap_or_else(PoisonError::into_inner) = Some(relance);
        montrer_panne(handle, &raison);
        let avant = etat.port();
        // Attendue sans fin : la fenêtre qui se ferme coupe tout (le programme finit).
        let revenu = loop {
            if demandee.recv_timeout(Duration::from_millis(500)).is_ok() {
                break None;
            }
            if etat.quitte.load(Ordering::SeqCst) {
                return false;
            }
            if let Some(bref) = lanceur::revenu(&etat.cible.donnees) {
                break Some(bref);
            }
        };
        let relance = match revenu {
            Some(bref) => Ok((bref, None)),
            None => lancer_et_attendre(&etat.cible(), None, true, ATTENTE_SERVEUR, &|| {
                etat.quitte.load(Ordering::SeqCst)
            })
            .map(|(bref, enfant)| (bref, Some(enfant))),
        };
        match relance {
            Ok((bref, enfant)) => {
                adopter(handle, &bref, enfant);
                if let Some(vue) = handle.get_webview("panne") {
                    let _ = vue.close();
                }
                // La page déjà ouverte reprend seule le serveur suivant (public/app.js, serverRestarted) : rechargée,
                // elle perdait le message en train d'être écrit. Sur un autre port, elle ne le trouverait pas.
                if etat.demarrage().pret.is_none() || etat.port() != avant {
                    aller_a_la_page(handle);
                }
                return true;
            }
            Err(echec) => raison = echec.texte(),
        }
    }
}

/// La vue de la panne, posée sur la page (recréée à chaque fois, avec sa raison et la fin du journal).
fn montrer_panne(handle: &AppHandle, raison: &str) {
    if raison.is_empty() {
        tracing::error!("la fenêtre dit la panne : le serveur s'est arrêté sans qu'on le lui demande");
    } else {
        tracing::error!("la fenêtre dit la panne : la relance a échoué ({raison})");
    }
    let etat = etat(handle);
    if let Some(ancienne) = handle.get_webview("panne") {
        let _ = ancienne.close();
    }
    let Some(fenetre) = handle.get_window("main") else {
        return;
    };
    let (Ok(interieur), Ok(echelle)) = (fenetre.inner_size(), fenetre.scale_factor()) else {
        return;
    };
    let pleine = etat.pleine.load(Ordering::SeqCst);
    let place = dessous(interieur, echelle, pleine);
    let journal = lanceur::fin_du_journal(&etat.cible.donnees, 40);
    let titre = Probleme::new(Code::ServeurArrete).texte();
    let dit = json!({ "titre": titre, "raison": raison, "journal": journal });
    let fond = *etat.fond.lock().unwrap_or_else(PoisonError::into_inner);
    let debut = format!(
        "window.axolitheFondDepart = '{}';\nwindow.axolithePanne = {dit};\ndocument.documentElement.dataset.fenetre = '{}';",
        en_css(fond),
        if pleine { "plein" } else { "cadre" }
    );
    let builder = vue(
        WebviewBuilder::new("panne", WebviewUrl::App("panne.html".into()))
            .background_color(fond)
            .initialization_script(&debut),
        &etat,
    );
    let _ = fenetre.add_child(builder, place.position, place.taille);
}

/// Le programme finit : le serveur conduit par la fenêtre est arrêté proprement et attendu un peu (jamais tué : il
/// finit seul s'il tarde). Un serveur lancé à la main reste ouvert.
pub(super) fn fin_du_programme(handle: &AppHandle) {
    let etat = etat(handle);
    etat.quitte.store(true, Ordering::SeqCst);
    let (conduit, jeton) = {
        let serveur = etat.serveur();
        (serveur.conduit, serveur.jeton.clone())
    };
    if !conduit {
        tracing::info!("la fenêtre est fermée ; le serveur qu'elle ne conduisait pas reste ouvert");
        etat.conduite.couper();
        return;
    }
    tracing::info!("la fenêtre est fermée : elle arrête son serveur");
    let port = etat.port();
    let debut = Instant::now();
    // Un serveur qui démarrait encore (fermé dès l'écran de démarrage) est arrêté dès qu'il répond.
    let mut demande = jeton.as_deref().is_some_and(|jeton| lanceur::arreter(port, jeton));
    while debut.elapsed() < FIN_DU_SERVEUR {
        if !demande {
            demande = match present(port, Duration::from_secs(1)) {
                Ok(Present::Axolithe(bref)) => lanceur::arreter(port, &bref.jeton),
                Ok(Present::Personne) => break,
                Ok(Present::Muet) | Err(_) => false,
            };
        } else if !ecoute(port) {
            break;
        }
        if let Some(enfant) = etat.serveur().enfant.as_mut()
            && matches!(enfant.try_wait(), Ok(Some(_)))
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    etat.conduite.couper();
}
