//! La conversation que le modèle a lue, gardée sur le disque pendant qu'une création prend sa carte : rouvert, il la
//! reprend au lieu de tout relire. Une seule à la fois, dans un dossier à elle, vidé au lancement et à la fermeture. Qui le
//! fait céder dit laquelle, par sa place ; elle y est rendue, ou à la 0 s'il n'en a plus autant.
//!
//! Gardée seulement quand la garder et la reprendre va plus vite que la relire, d'après ce que ce modèle a montré ici et
//! la vitesse de ce disque, et quand le disque en a la place. Reprise par le même modèle, le même moteur et les mêmes
//! réglages ; au moindre refus du moteur, tout est relu, sans un mot. Ses images sont gardées avec elle.
//!
//! Mesuré le 23/12 sur une RTX 3090 (llama.cpp b13465) : Qwen 3.5 9B, 27 532 jetons, 1,1 Go : gardés en 0,7 s, repris en
//! 0,4 s, et 23 jetons lus au message suivant au lieu de 27 555 (7,9 s). La réponse est la même.
//!
//! La première est toujours essayée, au plus le temps de la relire : ce qu'elle a vraiment pris décide des suivantes.
//! Trop lente, le disque est mesuré à chaque fois jusqu'à ce qu'il aille mieux : pendant que d'autres programmes
//! écrivent, le même va jusqu'à huit fois moins vite (990 à 1 500 Mo/s au calme, 118 à 249 sinon).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use moodix_core::Annulation;
use moodix_core::disque::Place;
use serde_json::{Value, json};

/// Le nom du fichier dans son dossier.
const FICHIER: &str = "conversation.bin";
/// En dessous, relire ne se sent pas : rien n'est essayé.
const SENSIBLE: f64 = 1.0;
/// Ce qui reste libre sur le disque, au moins, une fois la conversation gardée : cette part de ce qu'il a en tout.
const PART_LIBRE: f64 = 0.05;
/// Écrits pour mesurer le disque.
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
    place: u16,
    cle: String,
    relire: Duration,
}

/// Les conversations du modèle de chat sur le disque : une au plus.
pub(super) struct Reprise {
    dossier: PathBuf,
    gardee: Mutex<Option<Gardee>>,
    /// Ce que ce disque a vraiment fait de la dernière, finie ou abandonnée, en octets par seconde ; rien : pas encore vu.
    debit: Mutex<Option<f64>>,
    /// Ce que la dernière gardée pesait de plus que ses jetons : les reprises en arrière d'un modèle hybride.
    en_plus: Mutex<f64>,
    /// `mesurer` et `disque::place` ; un essai y met le disque qu'il veut.
    mesurer: fn(&Path) -> std::io::Result<f64>,
    place: fn(&Path) -> std::io::Result<Place>,
}

/// L'adresse du moteur et ce qui l'ouvre.
pub(super) struct Porte<'a> {
    pub client: &'a reqwest::Client,
    pub port: u16,
    pub cle: &'a str,
}

impl Porte<'_> {
    fn action(&self, action: &str, place: u16) -> reqwest::RequestBuilder {
        self.client
            .post(format!("http://127.0.0.1:{}/slots/{place}?action={action}", self.port))
            .bearer_auth(self.cle)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(json!({ "filename": FICHIER }).to_string())
    }

    /// Les jetons que le moteur tient à cette place, quand il n'y répond à personne.
    async fn jetons(&self, place: u16) -> Option<f64> {
        let demande = self
            .client
            .get(format!("http://127.0.0.1:{}/slots", self.port))
            .bearer_auth(self.cle)
            .timeout(QUESTION);
        let slots = crate::lire_json(demande.send().await.ok()?).await.ok()?;
        let slot = slots.get(usize::from(place))?;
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

fn a_la_place(octets: f64, place: Place) -> bool {
    place.libre as f64 - octets > place.totale as f64 * PART_LIBRE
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
            mesurer,
            place: moodix_core::disque::place,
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

    /// Ce que ce disque écrit en ce moment, en octets par seconde.
    async fn mesure(&self) -> Option<f64> {
        let (dossier, mesurer) = (self.dossier()?.to_path_buf(), self.mesurer);
        let mesure = tokio::task::spawn_blocking(move || mesurer(&dossier)).await;
        mesure.ok()?.ok()
    }

    /// Garder et reprendre `octets` va-t-il plus vite que relire ? D'après ce que ce disque en a déjà fait ; s'il était
    /// trop lent, d'après ce qu'il fait en ce moment. Jamais vu, on essaie : une sauvegarde trop lente coûte quelques
    /// secondes une fois, une sauvegarde refusée coûte une relecture à chaque création.
    async fn y_gagne(&self, relire: f64, octets: f64) -> bool {
        let deja_fait = *verrou(&self.debit);
        if deja_fait.is_none_or(|debit| vaut(relire, octets, debit)) {
            return true;
        }
        let debit = self.mesure().await.unwrap_or(0.0);
        let gagne = vaut(relire, octets, debit);
        if !gagne {
            tracing::info!(
                "Conversation pas gardée pendant la création : la relire prend {relire:.1} s, l'écrire et la reprendre \
                 plus ({:.0} Mo, sur un disque à {:.0} Mo/s)",
                octets / 1e6,
                debit / 1e6
            );
        }
        gagne
    }

    /// Garde la conversation que ce moteur tient à cette place, s'il y gagne ; à appeler juste avant de l'arrêter. Vrai :
    /// gardée. `lecture` : les jetons qu'il lit par seconde.
    pub(super) async fn garder(&self, porte: &Porte<'_>, place: u16, ouvert: &Ouvert, lecture: f64) -> bool {
        let Some(jetons) = porte.jetons(place).await else {
            return false;
        };
        let (relire, octets) = (jetons / lecture, jetons * ouvert.par_jeton + *verrou(&self.en_plus));
        if relire <= SENSIBLE || octets <= 0.0 {
            return false;
        }
        if !(self.place)(&self.dossier).is_ok_and(|place| a_la_place(octets, place)) {
            tracing::info!(
                "Conversation pas gardée pendant la création : pas la place sur le disque pour {:.0} Mo",
                octets / 1e6
            );
            return false;
        }
        if !self.y_gagne(relire, octets).await || self.dossier().is_none() {
            return false;
        }
        // Plus long que relire : il n'y gagne rien, et la création attend.
        let relire = Duration::from_secs_f64(relire);
        let depart = Instant::now();
        let garde = porte.action("save", place).timeout(relire).send().await;
        let garde = garde.is_ok_and(|reponse| reponse.status().is_success());
        let pris = depart.elapsed().as_secs_f64().max(0.001);
        *verrou(&self.debit) = Some(octets / pris);
        if !garde {
            tracing::info!(
                "Conversation pas gardée pendant la création : {:.0} Mo pas écrits en {pris:.1} s",
                octets / 1e6
            );
        }
        if garde {
            if let Ok(infos) = std::fs::metadata(self.dossier.join(FICHIER)) {
                let poids = infos.len() as f64;
                *verrou(&self.en_plus) = (poids - jetons * ouvert.par_jeton).max(0.0);
                *verrou(&self.debit) = Some(poids / pris);
            }
            *verrou(&self.gardee) = Some(Gardee {
                place,
                cle: ouvert.cle.clone(),
                relire,
            });
        }
        garde
    }

    /// La place de la conversation gardée.
    pub(super) fn place_gardee(&self) -> Option<u16> {
        verrou(&self.gardee).as_ref().map(|gardee| gardee.place)
    }

    /// Rend au moteur qui vient de s'ouvrir avec `places` places la conversation gardée, si c'est bien la sienne ; elle n'est
    /// plus sur le disque ensuite, reprise ou non. Vrai : reprise.
    pub(super) async fn rendre(
        &self,
        porte: &Porte<'_>,
        places: u16,
        ouvert: Option<&Ouvert>,
        arret: &Annulation,
    ) -> bool {
        let Some(gardee) = verrou(&self.gardee).take() else {
            return false;
        };
        let place = if gardee.place < places { gardee.place } else { 0 };
        let la_sienne = ouvert.is_some_and(|ouvert| ouvert.cle == gardee.cle);
        let rendue = la_sienne
            && tokio::select! {
                rendue = porte.action("restore", place).timeout(gardee.relire).send() => {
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
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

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
        let place = moodix_core::disque::place(dossier.path()).unwrap();
        assert!(!a_la_place(1e18, place));
    }

    /// Un moteur qui tient 13 000 jetons, et garde ou reprend sa conversation dans ce dossier. `lent` : il n'écrit pas
    /// dans le temps donné.
    async fn moteur(dossier: PathBuf, lent: Arc<AtomicBool>) -> u16 {
        use axum::routing::{get, post};
        let slots = json!([{ "is_processing": false, "n_prompt_tokens": 13_000 }]).to_string();
        let slot = move |uri: axum::http::Uri| async move {
            let fichier = dossier.join(FICHIER);
            let fait = if uri.query() == Some("action=save") {
                if lent.load(Ordering::SeqCst) {
                    std::future::pending::<()>().await;
                }
                std::fs::write(&fichier, "la conversation").is_ok()
            } else {
                fichier.is_file()
            };
            if fait {
                axum::http::StatusCode::OK
            } else {
                axum::http::StatusCode::BAD_REQUEST
            }
        };
        let routes = axum::Router::new()
            .route("/slots", get(|| async { slots }))
            .route("/slots/0", post(slot));
        let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = ecoute.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(ecoute, routes).await });
        port
    }

    /// Des créations de suite sur la carte du modèle, rouvert après chacune : un disque occupé un moment ne le prive pas
    /// de sa conversation à toutes les suivantes.
    #[tokio::test]
    async fn un_disque_occupe_un_moment_ne_prive_pas_de_reprise() {
        const OCCUPE: fn(&Path) -> std::io::Result<f64> = |_| Ok(118e6);
        const CALME: fn(&Path) -> std::io::Result<f64> = |_| Ok(1e9);
        const TOTALE: u64 = 500_000_000_000;
        let racine = tempfile::tempdir().unwrap();
        let mut reprise = Reprise::new(racine.path().join("gardee"));
        // Le disque de l'essai, pas celui de l'ordinateur : presque plein, il ne garderait rien.
        reprise.place = |_| {
            Ok(Place {
                libre: TOTALE / 2,
                totale: TOTALE,
            })
        };
        let lent = Arc::new(AtomicBool::new(false));
        let port = moteur(reprise.dossier().unwrap().to_path_buf(), lent.clone()).await;
        let client = moodix_net::client_local().unwrap();
        let porte = Porte {
            client: &client,
            port,
            cle: "",
        };
        // Comme Qwen 4 : un demi-Go à écrire. Lu assez vite pour que l'essai n'attende pas : 1,1 s à relire.
        let ouvert = Ouvert {
            cle: "qwen".to_string(),
            par_jeton: 40_000.0,
        };
        let (lecture, arret) = (12_000.0, Annulation::new());
        // Jamais vu : essayé, même sur un disque occupé.
        reprise.mesurer = OCCUPE;
        assert!(reprise.garder(&porte, 0, &ouvert, lecture).await, "la première");
        assert!(reprise.rendre(&porte, 1, Some(&ouvert), &arret).await);
        // Il a déjà fait mieux : le mauvais moment ne compte pas.
        *verrou(&reprise.debit) = Some(1.3e9);
        assert!(reprise.garder(&porte, 0, &ouvert, lecture).await, "déjà fait");
        assert!(reprise.rendre(&porte, 1, Some(&ouvert), &arret).await);
        // Trop lente : abandonnée, puis plus essayée tant que le disque est occupé.
        lent.store(true, Ordering::SeqCst);
        *verrou(&reprise.debit) = Some(1.3e9);
        assert!(!reprise.garder(&porte, 0, &ouvert, lecture).await, "abandonnée");
        lent.store(false, Ordering::SeqCst);
        assert!(!reprise.garder(&porte, 0, &ouvert, lecture).await, "encore occupé");
        assert!(
            !reprise.rendre(&porte, 1, Some(&ouvert), &arret).await,
            "rien à reprendre"
        );
        // De nouveau au calme : gardée, et reprise.
        reprise.mesurer = CALME;
        assert!(reprise.garder(&porte, 0, &ouvert, lecture).await, "au calme");
        assert!(reprise.rendre(&porte, 1, Some(&ouvert), &arret).await);
        // Presque plein : il n'y écrit rien.
        reprise.place = |_| {
            Ok(Place {
                libre: TOTALE / 20,
                totale: TOTALE,
            })
        };
        assert!(!reprise.garder(&porte, 0, &ouvert, lecture).await, "presque plein");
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
