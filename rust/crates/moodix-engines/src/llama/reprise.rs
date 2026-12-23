//! La conversation que le modèle a lue, gardée sur le disque pendant qu'une création prend sa carte : rouvert, il la
//! reprend au lieu de tout relire. Une seule à la fois, dans un dossier à elle, vidé au lancement et à la fermeture.
//!
//! Gardée seulement quand la garder et la reprendre va plus vite que la relire, d'après ce que ce modèle a montré ici et
//! la vitesse de ce disque, et quand le disque en a la place. Reprise par le même modèle, le même moteur et les mêmes
//! réglages ; au moindre refus du moteur, tout est relu, sans un mot. Ses images sont gardées avec elle.
//!
//! Mesuré le 23/12 sur une RTX 3090 (llama.cpp b13465) : Qwen 3.5 9B, 27 532 jetons, 1,1 Go : gardés en 0,7 s, repris en
//! 0,4 s, et 23 jetons lus au message suivant au lieu de 27 555 (7,9 s). La réponse est la même.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use moodix_core::Annulation;
use serde_json::{Value, json};

/// Le nom du fichier dans son dossier.
const FICHIER: &str = "conversation.bin";
/// En dessous, relire ne se sent pas : rien n'est essayé.
const SENSIBLE: f64 = 1.0;
/// Ce qui reste libre sur le disque, au moins, une fois la conversation gardée : cette part de ce qu'il a en tout.
const PART_LIBRE: f64 = 0.05;
/// Écrits pour mesurer le disque, une fois par lancement de Moodix.
const ESSAI_DU_DISQUE: usize = 32 * 1024 * 1024;
/// Ce qu'une question sur l'état du moteur peut prendre.
const QUESTION: Duration = Duration::from_secs(3);

/// Ce qu'un modèle ouvert fait de sa conversation.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Ouvert {
    /// Ce qui doit être le même pour qu'elle soit reprise.
    pub cle: String,
    /// La place d'un jeton, en octets.
    pub par_jeton: f64,
}

/// Une conversation gardée, et ce que la relire aurait pris.
#[derive(Debug, Clone, PartialEq)]
struct Gardee {
    cle: String,
    relire: Duration,
}

/// Les conversations du modèle de chat sur le disque : une au plus.
pub(super) struct Reprise {
    dossier: PathBuf,
    gardee: Mutex<Option<Gardee>>,
    /// Ce que ce disque écrit, en octets par seconde.
    debit: Mutex<Option<f64>>,
    /// Ce que la dernière gardée pesait de plus que ses jetons : les reprises en arrière d'un modèle hybride.
    en_plus: Mutex<f64>,
}

/// L'adresse du moteur et ce qui l'ouvre.
pub(super) struct Porte<'a> {
    pub client: &'a reqwest::Client,
    pub port: u16,
    pub cle: &'a str,
}

impl Porte<'_> {
    fn action(&self, action: &str) -> reqwest::RequestBuilder {
        self.client
            .post(format!("http://127.0.0.1:{}/slots/0?action={action}", self.port))
            .bearer_auth(self.cle)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(json!({ "filename": FICHIER }).to_string())
    }

    /// Les jetons que le moteur tient, quand il ne répond à personne.
    async fn jetons(&self) -> Option<f64> {
        let demande = self
            .client
            .get(format!("http://127.0.0.1:{}/slots", self.port))
            .bearer_auth(self.cle)
            .timeout(QUESTION);
        let slots = crate::lire_json(demande.send().await.ok()?).await.ok()?;
        let slot = slots.get(0)?;
        let libre = slot.get("is_processing").and_then(Value::as_bool) == Some(false);
        slot.get("n_prompt_tokens")?.as_f64().filter(|_| libre)
    }
}

fn verrou<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// La plus grande vitesse de lecture que ce modèle a montrée, dans ses réponses gardées (jetons lus, secondes…) ou depuis
/// qu'il est ouvert (`vue`) : relire n'est jamais compté plus long qu'il ne sera.
pub(super) fn lecture(reponses: &[[f64; 4]], vue: Option<f64>) -> Option<f64> {
    let vitesses = reponses.iter().map(|[lus, secondes, ..]| lus / secondes);
    vitesses
        .chain(vue)
        .filter(|vitesse| vitesse.is_finite() && *vitesse > 0.0)
        .reduce(f64::max)
}

/// Garder puis reprendre va-t-il plus vite que relire (`relire` secondes) ?
fn vaut(relire: f64, octets: f64, debit: f64) -> bool {
    relire > 2.0 * octets / debit
}

fn a_la_place(octets: f64, dossier: &Path) -> bool {
    moodix_core::disque::place(dossier)
        .is_ok_and(|place| place.libre as f64 - octets > place.totale as f64 * PART_LIBRE)
}

/// Ce que ce disque écrit, en octets par seconde, une fois tout posé dessus.
fn mesurer(dossier: &Path) -> std::io::Result<f64> {
    let chemin = dossier.join("essai.bin");
    let depart = Instant::now();
    let ecrit = std::fs::File::create(&chemin).and_then(|mut fichier| {
        fichier.write_all(&vec![0xA5; ESSAI_DU_DISQUE])?;
        fichier.sync_all()
    });
    let secondes = depart.elapsed().as_secs_f64();
    let efface = std::fs::remove_file(&chemin);
    ecrit.and(efface)?;
    Ok(ESSAI_DU_DISQUE as f64 / secondes.max(0.001))
}

impl Reprise {
    /// Ce qu'un Moodix fermé d'un coup y a laissé s'en va.
    pub(super) fn new(dossier: PathBuf) -> Self {
        let reprise = Reprise {
            dossier,
            gardee: Mutex::new(None),
            debit: Mutex::new(None),
            en_plus: Mutex::new(0.0),
        };
        reprise.oublier();
        reprise
    }

    /// Le dossier donné au moteur, créé s'il manque.
    pub(super) fn dossier(&self) -> Option<&Path> {
        std::fs::create_dir_all(&self.dossier).ok()?;
        Some(&self.dossier)
    }

    /// Plus rien n'est gardé, ni sur le disque.
    pub(super) fn oublier(&self) {
        *verrou(&self.gardee) = None;
        match std::fs::remove_dir_all(&self.dossier) {
            Err(erreur) if erreur.kind() != std::io::ErrorKind::NotFound => {
                tracing::warn!("Conversation gardée non effacée : {erreur}");
            }
            Ok(()) | Err(_) => {}
        }
    }

    async fn debit(&self) -> Option<f64> {
        if let Some(debit) = *verrou(&self.debit) {
            return Some(debit);
        }
        let dossier = self.dossier()?.to_path_buf();
        let debit = tokio::task::spawn_blocking(move || mesurer(&dossier))
            .await
            .ok()?
            .ok()?;
        *verrou(&self.debit) = Some(debit);
        Some(debit)
    }

    /// Garde la conversation que ce moteur tient, s'il y gagne ; à appeler juste avant de l'arrêter. Vrai : gardée.
    /// `lecture` : les jetons qu'il lit par seconde.
    pub(super) async fn garder(&self, porte: &Porte<'_>, ouvert: &Ouvert, lecture: f64) -> bool {
        let Some(jetons) = porte.jetons().await else {
            return false;
        };
        let (relire, octets) = (jetons / lecture, jetons * ouvert.par_jeton + *verrou(&self.en_plus));
        if relire <= SENSIBLE || octets <= 0.0 || !a_la_place(octets, &self.dossier) {
            return false;
        }
        if !self.debit().await.is_some_and(|debit| vaut(relire, octets, debit)) {
            return false;
        }
        if self.dossier().is_none() {
            return false;
        }
        // Plus long que relire : il n'y gagne rien, et la création attend.
        let relire = Duration::from_secs_f64(relire);
        let garde = porte.action("save").timeout(relire).send().await;
        let garde = garde.is_ok_and(|reponse| reponse.status().is_success());
        if garde {
            if let Ok(infos) = std::fs::metadata(self.dossier.join(FICHIER)) {
                *verrou(&self.en_plus) = (infos.len() as f64 - jetons * ouvert.par_jeton).max(0.0);
            }
            *verrou(&self.gardee) = Some(Gardee {
                cle: ouvert.cle.clone(),
                relire,
            });
        }
        garde
    }

    /// Rend au moteur qui vient de s'ouvrir la conversation gardée, si c'est bien la sienne ; elle n'est plus sur le
    /// disque ensuite, reprise ou non. Vrai : reprise.
    pub(super) async fn rendre(&self, porte: &Porte<'_>, ouvert: Option<&Ouvert>, arret: &Annulation) -> bool {
        let Some(gardee) = verrou(&self.gardee).take() else {
            return false;
        };
        let la_sienne = ouvert.is_some_and(|ouvert| ouvert.cle == gardee.cle);
        let rendue = la_sienne
            && tokio::select! {
                rendue = porte.action("restore").timeout(gardee.relire).send() => {
                    rendue.is_ok_and(|reponse| reponse.status().is_success())
                }
                () = arret.annulee() => false,
            };
        self.oublier();
        rendue
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn gardee_seulement_quand_relire_couterait_plus() {
        // 25 000 jetons lus à 1 500 par seconde, 640 Mo : un disque rapide, un lent.
        let (relire, octets) = (25_000.0 / 1_500.0, 640e6);
        assert!(vaut(relire, octets, 2e9));
        assert!(vaut(relire, octets, 100e6));
        assert!(!vaut(relire, octets, 50e6));
    }

    #[test]
    fn la_plus_grande_vitesse_montree() {
        assert_eq!(lecture(&[], None), None);
        assert_eq!(lecture(&[[100.0, 0.0, 10.0, 1.0]], None), None);
        let reponses = [
            [50.0, 0.5, 200.0, 4.0],
            [20_000.0, 10.0, 200.0, 4.0],
            [900.0, 1.0, 10.0, 1.0],
        ];
        assert_eq!(lecture(&reponses, None), Some(2_000.0));
        assert_eq!(lecture(&reponses, Some(3_000.0)), Some(3_000.0));
        assert_eq!(lecture(&[], Some(3_000.0)), Some(3_000.0));
    }

    #[test]
    fn le_disque_se_mesure_et_sa_place_se_lit() {
        let dossier = tempfile::tempdir().unwrap();
        assert!(mesurer(dossier.path()).unwrap() > 0.0);
        assert_eq!(std::fs::read_dir(dossier.path()).unwrap().count(), 0, "l'essai s'en va");
        assert!(!a_la_place(1e18, dossier.path()));
    }

    #[test]
    fn ce_qui_restait_d_avant_s_en_va() {
        let racine = tempfile::tempdir().unwrap();
        let dossier = racine.path().join("conversation-gardee");
        std::fs::create_dir_all(&dossier).unwrap();
        std::fs::write(dossier.join(FICHIER), "d'avant").unwrap();
        let reprise = Reprise::new(dossier.clone());
        assert!(!dossier.exists());
        assert_eq!(reprise.dossier(), Some(dossier.as_path()));
        assert!(dossier.exists());
    }
}
