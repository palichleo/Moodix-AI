//! Ce qui reste à installer une fois le programme posé (moteurs, dictée, Python, modèle de chat, reprise) : écrit dans
//! l'installation, retiré au fur et à mesure. Coupée à ce moment-là (courant, fermeture, réseau), l'installation se
//! finit au prochain lancement de l'installeur, avec les mêmes choix ; ce qui est déjà téléchargé est gardé.

use axolithe_core::Probleme;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::disposition::{self, Disposition};
use crate::installation::{Choix, Travail};
use crate::parcours::ModeleVoulu;

/// Dans la racine de l'installation, à côté de `installation.json`.
pub const SUITE: &str = "installation-suite.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Suite {
    pub choix: Choix,
    pub restants: Vec<Travail>,
    /// Le modèle de chat choisi et pas encore pris, avec sa fiche s'il se télécharge.
    #[serde(default)]
    pub modele: Option<ModeleVoulu>,
    #[serde(default)]
    pub conseil: Option<(Value, Value)>,
}

/// Ce qui reste, s'il reste quelque chose et qu'Axolithe est bien installé là.
pub fn lire(disposition: &Disposition) -> Option<Suite> {
    disposition.installation()?;
    disposition.actuelle()?;
    disposition::lire_json::<Suite>(&disposition.racine.join(SUITE)).filter(Suite::attend)
}

impl Suite {
    /// Il reste quelque chose à faire.
    fn attend(&self) -> bool {
        !self.restants.is_empty() || self.modele.is_some()
    }
}

/// Écrit ce qui reste ; plus rien : le fichier part.
pub fn ecrire(disposition: &Disposition, suite: &Suite) -> Result<(), Probleme> {
    let fichier = disposition.racine.join(SUITE);
    if !suite.attend() {
        return match std::fs::remove_file(&fichier) {
            Err(erreur) if erreur.kind() != std::io::ErrorKind::NotFound => Err(crate::paquet::ecriture(erreur)),
            Ok(()) | Err(_) => Ok(()),
        };
    }
    disposition::ecrire_json(&fichier, suite)
}
