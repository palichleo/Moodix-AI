//! Pourquoi le modèle de chat est arrêté, dit dans son journal : sans ce mot, une ouverture arrêtée s'y lisait comme une
//! ouverture bloquée.

use std::time::Duration;

/// Ce qui arrête le modèle de chat.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Raison {
    Demande,
    AutreModele,
    ModeleEnLigne,
    AutreContexte,
    AutreMoteur,
    Creation,
    Studio,
    Fermeture,
}

impl Raison {
    fn mots(self) -> &'static str {
        match self {
            Raison::Demande => "arrêt demandé",
            Raison::AutreModele => "un autre modèle a été choisi",
            Raison::ModeleEnLigne => "un modèle en ligne a été choisi",
            Raison::AutreContexte => "il se rouvre avec un autre contexte",
            Raison::AutreMoteur => "llama.cpp change de version",
            Raison::Creation => "une création prend sa carte",
            Raison::Studio => "le Studio prend sa carte",
            Raison::Fermeture => "Axolithe se ferme",
        }
    }
}

/// La ligne du journal ; `ouvrait` : depuis combien de temps il s'ouvrait, quand il n'était pas encore prêt.
pub(super) fn dire(raison: Raison, ouvrait: Option<Duration>) -> String {
    match ouvrait {
        Some(depuis) => format!("Ouverture arrêtée après {} s : {}.", depuis.as_secs(), raison.mots()),
        None => format!("Modèle arrêté : {}.", raison.mots()),
    }
}
