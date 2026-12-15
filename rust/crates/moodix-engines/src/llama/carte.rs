//! La carte d'un llama-server et la mémoire vive, telles que le placement les lit (lib/llm-profiles.mjs
//! `cardState`, `memoryState`).

use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use moodix_machine::affectation::id_smi;
use moodix_models::placement::{MIO, Memoire};

/// Une carte : sa mémoire, ce qui en est libre et pris, en octets.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EtatCarte {
    pub totale: f64,
    pub libre: f64,
    pub prise: f64,
}

/// Lit la carte donnée (rien : la plus grande) ; rien quand personne ne sait le dire.
pub type LireCarte = Arc<dyn Fn(Option<String>) -> BoxFuture<'static, Option<EtatCarte>> + Send + Sync>;
pub type LireMemoire = Arc<dyn Fn() -> Memoire + Send + Sync>;

/// La réponse de nvidia-smi (`memory.total,memory.free,memory.used`, en Mio) : la plus grande carte.
pub fn lire_reponse(sortie: &str) -> Option<EtatCarte> {
    let nombre = |texte: Option<&str>| {
        texte
            .and_then(|texte| moodix_machine::commande::nombre_js(texte.trim()))
            .filter(|nombre| nombre.is_finite())
    };
    let mut cartes: Vec<(f64, Option<f64>, Option<f64>)> = sortie
        .lines()
        .filter_map(|ligne| {
            let mut valeurs = ligne.split(',');
            let totale = nombre(valeurs.next()).filter(|totale| *totale > 0.0)?;
            Some((totale, nombre(valeurs.next()), nombre(valeurs.next())))
        })
        .collect();
    cartes.sort_by(|a, b| b.0.total_cmp(&a.0));
    let (totale, libre, prise) = *cartes.first()?;
    Some(EtatCarte {
        totale: totale * MIO,
        // Une réponse avec la taille seule : la carte comptée libre.
        libre: libre.unwrap_or(totale) * MIO,
        prise: prise.unwrap_or(0.0) * MIO,
    })
}

/// La vraie carte, demandée à nvidia-smi (8 s au plus).
pub fn carte_systeme() -> LireCarte {
    Arc::new(|carte: Option<String>| {
        Box::pin(async move {
            let mut arguments = vec![
                "--query-gpu=memory.total,memory.free,memory.used".to_string(),
                "--format=csv,noheader,nounits".to_string(),
            ];
            if let Some(carte) = carte {
                arguments.push(format!("--id={}", id_smi(&carte)));
            }
            let reponse =
                moodix_machine::commande::executer("nvidia-smi", &arguments, &[], Duration::from_secs(8)).await?;
            if reponse.code != Some(0) {
                return None;
            }
            lire_reponse(&reponse.sortie)
        })
    })
}

/// La mémoire vive de l'ordinateur : toute, et ce qui en est libre.
pub fn memoire_systeme() -> LireMemoire {
    Arc::new(|| {
        let (totale, libre) = moodix_machine::direct::memoire_vive();
        Memoire {
            totale: totale as f64,
            libre: libre as f64,
        }
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_plus_grande_carte_est_lue_et_une_taille_seule_la_dit_libre() {
        let lue = lire_reponse("8192, 1000, 7000\n12282, 11000, 1282\n").unwrap();
        assert_eq!(lue.totale, 12282.0 * MIO);
        assert_eq!(lue.libre, 11000.0 * MIO);
        assert_eq!(lue.prise, 1282.0 * MIO);
        let seule = lire_reponse("12282\n").unwrap();
        assert_eq!(seule.libre, seule.totale);
        assert_eq!(seule.prise, 0.0);
        assert!(lire_reponse("[N/A]\n").is_none());
    }
}
