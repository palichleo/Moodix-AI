//! `axolithe --navigateur` : Axolithe sans sa fenêtre, dans le navigateur du système, conduit depuis le terminal (ce que
//! faisaient `scripts/launch.mjs --open` et `Lancer-Windows.cmd`). Le terminal reste ouvert ; Ctrl+C arrête
//! l'application et son modèle.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use axolithe_core::{Code, Probleme};

use super::controle::{Conduite, Fin};
use super::{Cible, Echec, Identite, Present, RELANCE, Trouve, attendre, present, trouver_ou_lancer};

/// Ce qui ouvre l'adresse : le navigateur du système ; les essais donnent le leur.
pub type Ouvrir<'a> = &'a dyn Fn(&str);

/// Mène Axolithe jusqu'à son arrêt. `arret` : Ctrl+C a été pressé (l'arrêt est demandé au serveur par qui le voit).
pub fn mener(
    cible: &Cible,
    identite: &dyn Fn() -> Result<Identite, Probleme>,
    ouvrir: Ouvrir<'_>,
    arret: &Arc<AtomicBool>,
    conduite: &Conduite,
) -> Result<(), Echec> {
    let abandon = || arret.load(Ordering::SeqCst);
    let mut bref = match trouver_ou_lancer(cible, identite, true, &abandon)? {
        Trouve::Ouvert(bref) | Trouve::Lance(bref, _) => bref,
    };
    // Là où il répond : le port choisi a pu être pris au dernier moment.
    let cible = &Cible {
        port: bref.port,
        ..cible.clone()
    };
    let adresse = cible.adresse();
    if bref.controle {
        eprintln!("Axolithe est déjà ouvert : {adresse}");
        ouvrir(&adresse);
        return Ok(());
    }
    let mut ouverte = false;
    loop {
        if abandon() {
            return Ok(());
        }
        let mut dit = || {
            eprintln!(
                "\nAxolithe — {adresse}\nGardez cette fenêtre ouverte. Ctrl+C arrête l’application et son modèle.\n"
            );
            if !ouverte {
                ouvrir(&adresse);
                ouverte = true;
            }
        };
        match conduite.conduire(cible.port, &bref.jeton, &mut dit) {
            Fin::Arrete => return Ok(()),
            Fin::DejaTenu => {
                if !ouverte {
                    ouvrir(&adresse);
                }
                return Ok(());
            }
            Fin::Refuse => return Err(Code::ControlePerdu.into()),
            Fin::Relance => {
                eprintln!("Mise à jour en cours… Cette fenêtre reste active.");
                bref = attendre(cible, Some(&bref.jeton), RELANCE, None, &abandon)?;
            }
            Fin::Perdu => {
                if abandon() {
                    return Ok(());
                }
                // Une instance lente à répondre est toujours là : le flux est redemandé.
                let fin = Instant::now() + Duration::from_millis(1500);
                let mut encore = false;
                while Instant::now() < fin {
                    match present(cible.port, Duration::from_millis(1500)) {
                        Ok(Present::Muet) => encore = true,
                        Ok(Present::Axolithe(vu)) => encore = vu.jeton == bref.jeton,
                        Ok(Present::Personne) | Err(_) => encore = false,
                    }
                    if encore {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                if !encore {
                    return Err(Code::ControlePerdu.into());
                }
                eprintln!("Reconnexion au serveur local…");
            }
        }
    }
}
