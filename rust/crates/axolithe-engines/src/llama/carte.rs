//! La carte d'un llama-server et la mémoire vive, telles que le placement les lit (lib/llm-profiles.mjs
//! `cardState`, `memoryState`).

use std::sync::Arc;
use std::time::{Duration, Instant};

use axolithe_machine::affectation::id_smi;
use axolithe_models::placement::{MIO, Memoire};
use futures_util::future::{BoxFuture, join_all};

/// Une carte : sa mémoire, ce qui en est libre et pris, en octets.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EtatCarte {
    pub totale: f64,
    pub libre: f64,
    pub prise: f64,
}

impl EtatCarte {
    pub fn memoire(self) -> Memoire {
        Memoire {
            totale: self.totale,
            libre: self.libre,
        }
    }
}

/// Lit la carte donnée (rien : la plus grande) ; rien quand personne ne sait le dire.
pub type LireCarte = Arc<dyn Fn(Option<String>) -> BoxFuture<'static, Option<EtatCarte>> + Send + Sync>;
pub type LireMemoire = Arc<dyn Fn() -> Memoire + Send + Sync>;

/// La réponse de nvidia-smi (`memory.total,memory.free,memory.used`, en Mio) : la plus grande carte.
pub fn lire_reponse(sortie: &str) -> Option<EtatCarte> {
    let nombre = |texte: Option<&str>| {
        texte
            .and_then(|texte| axolithe_machine::commande::nombre_js(texte.trim()))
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

/// Le temps laissé à une carte, au plus, pour finir de rendre ce qu'un programme fermé y tenait.
const CALME: Duration = Duration::from_secs(1);

/// Ces cartes, au calme : un programme qui vient de finir (une sonde, le moteur d'avant) leur rend sa place un instant après.
/// Elles sont relues tant que l'une en a plus qu'à la lecture d'avant, sans rien attendre quand aucune ne bouge. Rien : l'une
/// d'elles ne se lit pas. Vu le 24/12 après deux sondes : 215 Mio encore pris sur une carte, 286 sur l'autre.
pub(super) async fn au_calme(lire: &LireCarte, cartes: &[Option<String>]) -> Option<Vec<EtatCarte>> {
    let lues = async || -> Option<Vec<EtatCarte>> {
        let lues = join_all(cartes.iter().map(|carte| lire(carte.clone()))).await;
        lues.into_iter().collect()
    };
    let fin = Instant::now() + CALME;
    let mut avant = lues().await?;
    while Instant::now() < fin
        && let Some(relues) = lues().await
    {
        let rendue = relues
            .iter()
            .zip(&avant)
            .any(|(relue, avant)| relue.libre > avant.libre);
        avant = relues;
        if !rendue {
            break;
        }
    }
    Some(avant)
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
                axolithe_machine::commande::executer("nvidia-smi", &arguments, &[], Duration::from_secs(8)).await?;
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
        let (totale, libre) = axolithe_machine::direct::memoire_vive();
        Memoire {
            totale: totale as f64,
            libre: libre as f64,
        }
    })
}

#[cfg(test)]
mod essais {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    /// Deux cartes dont la place libre suit ces lectures, puis ne bouge plus ; et combien de fois chacune a été lue.
    async fn lues_au_calme(lectures: &'static [[f64; 2]]) -> ([f64; 2], usize) {
        let comptes: Arc<[AtomicUsize; 2]> = Arc::default();
        let vues = comptes.clone();
        let lire: LireCarte = Arc::new(move |carte| {
            let rang = usize::from(carte.as_deref() == Some("petite"));
            let fois = vues[rang].fetch_add(1, Ordering::SeqCst);
            let libre = lectures[fois.min(lectures.len() - 1)][rang];
            Box::pin(async move {
                Some(EtatCarte {
                    totale: 24_576.0,
                    libre,
                    prise: 24_576.0 - libre,
                })
            })
        });
        let cartes = ["grande", "petite"].map(|carte| Some(carte.to_string()));
        let lues = au_calme(&lire, &cartes).await.unwrap();
        let fois = comptes[0].load(Ordering::SeqCst);
        assert_eq!(comptes[1].load(Ordering::SeqCst), fois);
        ([lues[0].libre, lues[1].libre], fois)
    }

    #[tokio::test]
    async fn une_carte_qui_se_vide_encore_est_relue() {
        // Ce que les sondes rendaient encore : l'une, puis l'autre.
        let rendues = &[[23_280.0, 11_940.0], [23_495.0, 11_940.0], [23_495.0, 12_226.0]];
        assert_eq!(lues_au_calme(rendues).await, ([23_495.0, 12_226.0], 4));
        // Rien ne bouge : une seule vérification. Un autre programme en prend : c'est ce qui reste qui compte.
        assert_eq!(lues_au_calme(&[[23_495.0, 12_226.0]]).await, ([23_495.0, 12_226.0], 2));
        let prise = &[[23_495.0, 12_226.0], [18_000.0, 12_226.0], [20_000.0, 12_226.0]];
        assert_eq!(lues_au_calme(prise).await, ([18_000.0, 12_226.0], 2));
        // Une carte qui ne se lit pas : rien n'est su.
        let muette: LireCarte = Arc::new(|_| Box::pin(async { None }));
        assert_eq!(au_calme(&muette, &[None]).await, None);
    }

    #[tokio::test]
    async fn une_carte_qui_bouge_sans_fin_n_est_pas_attendue() {
        let fois = Arc::new(AtomicUsize::new(0));
        let vues = fois.clone();
        let lire: LireCarte = Arc::new(move |_| {
            let libre = vues.fetch_add(1, Ordering::SeqCst) as f64;
            Box::pin(async move {
                tokio::time::sleep(Duration::from_millis(50)).await;
                Some(EtatCarte {
                    totale: 24_576.0,
                    libre,
                    prise: 0.0,
                })
            })
        });
        assert!(au_calme(&lire, &[None]).await.is_some());
        // Une seconde, une lecture toutes les 50 ms au moins.
        assert!((2..=21).contains(&fois.load(Ordering::SeqCst)), "{fois:?}");
    }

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
