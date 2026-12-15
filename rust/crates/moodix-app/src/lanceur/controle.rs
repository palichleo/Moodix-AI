//! Conduire le serveur : tenir son flux `/api/lifecycle` (la fenêtre, `moodix --navigateur`). Le serveur y dit
//! « running » toutes les dix secondes, puis comment il finit.

use std::net::{Shutdown, TcpStream};
use std::sync::Mutex;
use std::time::Duration;

use super::http::{Flux, Silence};

/// Sans un mot du serveur pendant ce temps (trois battements), le flux est tenu pour perdu.
const SANS_NOUVELLES: Duration = Duration::from_secs(35);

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
}

impl Conduite {
    pub fn couper(&self) {
        if let Ok(mut coupure) = self.coupure.lock()
            && let Some(flux) = coupure.take()
        {
            let _ = flux.shutdown(Shutdown::Both);
        }
    }

    /// Tient le flux jusqu'à sa fin. `ouvert` est appelé une fois le flux accepté.
    pub fn conduire(&self, port: u16, jeton: &str, ouvert: &mut dyn FnMut()) -> Fin {
        let mut flux = match Flux::ouvrir(port, "/api/lifecycle", jeton, SANS_NOUVELLES) {
            Ok(flux) => flux,
            Err(Ok(409)) => return Fin::DejaTenu,
            Err(Ok(_)) => return Fin::Refuse,
            Err(Err(Silence::Personne | Silence::Muet)) => return Fin::Perdu,
        };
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
            Some(_) | None => Fin::Perdu,
        }
    }
}
