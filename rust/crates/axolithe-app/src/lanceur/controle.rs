//! Conduire le serveur : tenir son flux `/api/lifecycle` (la fenêtre, `axolithe --navigateur`). Le serveur y dit
//! « running » toutes les dix secondes, puis comment il finit.

use std::net::{Shutdown, TcpStream};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use super::http::{Flux, Silence};

/// Sans un mot du serveur pendant ce temps (trois battements), le flux est tenu pour perdu.
const SANS_NOUVELLES: Duration = Duration::from_secs(35);
/// Le temps laissé au serveur pour voir partir un flux coupé : un battement, et de la marge.
const VU_PARTI_EN: Duration = Duration::from_secs(15);
/// Entre deux demandes du flux pendant ce temps.
const REDEMANDE: Duration = Duration::from_millis(250);

/// Comment le flux a fini.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fin {
    /// Le serveur s'est arrêté proprement (« stopped »).
    Arrete,
    /// Il s'arrête pour être relancé ou mis à jour (« restarting ») : le suivant vient.
    Relance,
    /// Coupé sans un mot : le serveur a planté, ou la connexion s'est coupée.
    Perdu,
    /// Un autre le conduit déjà (409).
    DejaTenu,
    /// Refusé autrement (la clé a changé, une autre réponse).
    Refuse,
}

/// Le flux tenu : il se coupe depuis un autre fil (la fenêtre qui se ferme) par `couper`.
#[derive(Default)]
pub struct Conduite {
    coupure: Mutex<Option<TcpStream>>,
    /// Quand le flux tenu d'ici s'est perdu, tant que le serveur peut encore le croire tenu.
    perdu: Mutex<Option<Instant>>,
}

impl Conduite {
    pub fn couper(&self) {
        self.noter_perdu(None);
        if let Ok(mut coupure) = self.coupure.lock()
            && let Some(flux) = coupure.take()
        {
            let _ = flux.shutdown(Shutdown::Both);
        }
    }

    fn noter_perdu(&self, quand: Option<Instant>) {
        *self.perdu.lock().unwrap_or_else(PoisonError::into_inner) = quand;
    }

    /// Le serveur peut encore prendre notre flux perdu pour celui d'un autre.
    fn peut_etre_le_notre(&self) -> bool {
        let perdu = *self.perdu.lock().unwrap_or_else(PoisonError::into_inner);
        perdu.is_some_and(|quand| quand.elapsed() < VU_PARTI_EN)
    }

    /// Tient le flux jusqu'à sa fin. `ouvert` est appelé une fois le flux accepté.
    ///
    /// Redemandé juste après une coupure, un serveur occupé peut ne pas l'avoir vue : il répond « déjà conduit ». Pris
    /// au mot, Axolithe ouvert n'était plus conduit par personne, et le serveur s'arrêtait seul une minute après.
    pub fn conduire(&self, port: u16, jeton: &str, ouvert: &mut dyn FnMut()) -> Fin {
        let mut flux = loop {
            match Flux::ouvrir(port, "/api/lifecycle", jeton, SANS_NOUVELLES) {
                Ok(flux) => break flux,
                Err(Ok(409)) if self.peut_etre_le_notre() => std::thread::sleep(REDEMANDE),
                Err(Ok(409)) => return Fin::DejaTenu,
                Err(Ok(_)) => return Fin::Refuse,
                Err(Err(Silence::Personne | Silence::Muet)) => return Fin::Perdu,
            }
        };
        self.noter_perdu(None);
        if let Ok(mut coupure) = self.coupure.lock() {
            *coupure = flux.coupure();
        }
        ouvert();
        let mut derniere = None;
        while let Some(ligne) = flux.ligne() {
            if ligne.is_empty() {
                continue;
            }
            derniere = serde_json::from_str::<serde_json::Value>(&ligne)
                .ok()
                .and_then(|valeur| valeur["state"].as_str().map(str::to_string));
        }
        if let Ok(mut coupure) = self.coupure.lock() {
            coupure.take();
        }
        match derniere.as_deref() {
            Some("stopped") => Fin::Arrete,
            Some("restarting") => Fin::Relance,
            Some(_) | None => {
                self.noter_perdu(Some(Instant::now()));
                Fin::Perdu
            }
        }
    }
}
