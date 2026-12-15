//! Les films des prises gardés à côté de leur vignette (lib/thumbnails.mjs `film`, `keepFilm`, `strip`, et
//! server.mjs `filmOf`) : `<clé>.wave.json` (`{ rate, sound, levels, frames }`) et `<clé>.strip.jpg`, dans le dossier
//! des vignettes (`moodix_store::vignettes`, qui les efface avec la prise). Lu la première fois que la piste de la
//! Bobine le montre, une prise à la fois (`LectureFilm`, `Lieu::Processeur` seul) ; une prise demandée deux fois
//! entre-temps est lue une fois.

use std::collections::HashMap;
use std::fs;
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use moodix_core::file::{Acces, Demande, File, Genre, Lieu, Politique, Refus};
use moodix_core::{Code, Probleme};
use serde_json::json;

use super::{FilmPrise, Onde};

/// Une bande ne pèse jamais plus.
pub const BANDE_MAX: usize = 2 * 1024 * 1024;
/// Le plus d'images d'une bande.
pub const IMAGES_MAX: u32 = 96;

/// Le film gardé d'une prise : son onde et le nombre d'images de sa bande (0 : pas de bande).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Garde {
    pub onde: Onde,
    pub images: u32,
}

pub struct Gardes {
    dossier: PathBuf,
    file: Arc<File>,
    verrous: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Les oublis (préfixe de clé, numéro) : une lecture commencée avant n'est pas gardée.
    oublis: Mutex<(u64, Vec<(String, u64)>)>,
}

impl Gardes {
    /// `dossier` : celui des vignettes.
    pub fn new(dossier: PathBuf, file: Arc<File>) -> Gardes {
        Gardes {
            dossier,
            file,
            verrous: Mutex::new(HashMap::new()),
            oublis: Mutex::new((0, Vec::new())),
        }
    }

    /// Le film gardé de `cle`, s'il est là et formé comme les nôtres.
    pub fn garde(&self, cle: &str) -> Option<Garde> {
        let texte = fs::read(self.dossier.join(format!("{cle}.wave.json"))).ok()?;
        let valeur: serde_json::Value = serde_json::from_slice(&texte).ok()?;
        let onde = Onde::depuis(&valeur)?;
        let images = u32::try_from(valeur.get("frames")?.as_u64()?).ok()?;
        (images <= IMAGES_MAX).then_some(Garde { onde, images })
    }

    /// Garde le film d'une prise : la bande d'abord (une onde gardée dit que sa bande est là).
    pub fn garder(&self, cle: &str, film: &FilmPrise) -> Result<(), Probleme> {
        fs::create_dir_all(&self.dossier).map_err(Probleme::interne)?;
        let images = match &film.bande {
            Some(bande) => {
                if bande.len() > BANDE_MAX
                    || !bande.starts_with(&[0xff, 0xd8, 0xff])
                    || film.images == 0
                    || film.images > IMAGES_MAX
                {
                    return Err(Probleme::interne("bande d'images invalide"));
                }
                moodix_core::fichiers::ecrire_entier(&self.dossier.join(format!("{cle}.strip.jpg")), bande)
                    .map_err(Probleme::interne)?;
                film.images
            }
            None => 0,
        };
        let texte =
            json!({ "rate": film.onde.rate, "sound": film.onde.sound, "levels": film.onde.levels, "frames": images });
        moodix_core::fichiers::ecrire_entier(
            &self.dossier.join(format!("{cle}.wave.json")),
            texte.to_string().as_bytes(),
        )
        .map_err(Probleme::interne)
    }

    /// La bande d'images gardée de `cle`.
    pub fn bande(&self, cle: &str) -> Result<Vec<u8>, Probleme> {
        if self.garde(cle).is_none_or(|garde| garde.images == 0) {
            return Err(Probleme::new(Code::ImagesIntrouvables));
        }
        fs::read(self.dossier.join(format!("{cle}.strip.jpg"))).map_err(|_| Probleme::new(Code::ImagesIntrouvables))
    }

    /// Les lectures en cours ou en attente dont la clé commence par `prefixe` (une conversation, une prise) ne
    /// seront pas gardées : la prise est partie pendant qu'on la lisait.
    pub fn oublier(&self, prefixe: &str) {
        let mut oublis = self.oublis.lock().unwrap_or_else(PoisonError::into_inner);
        oublis.0 += 1;
        let numero = oublis.0;
        oublis.1.push((prefixe.to_owned(), numero));
        // Les plus anciens ne servent plus à aucune lecture : gardés cent au plus.
        let surplus = oublis.1.len().saturating_sub(100);
        oublis.1.drain(..surplus);
    }

    fn numero(&self) -> u64 {
        self.oublis.lock().unwrap_or_else(PoisonError::into_inner).0
    }

    fn oubliee(&self, cle: &str, depuis: u64) -> bool {
        self.oublis
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .1
            .iter()
            .any(|(prefixe, numero)| *numero > depuis && cle.starts_with(prefixe.as_str()))
    }

    /// Le film de `cle` : gardé, sinon lu par `lire` (une prise à la fois), gardé, puis rendu.
    pub async fn film<F, Fut>(&self, cle: &str, lire: F) -> Result<Garde, Probleme>
    where
        F: FnOnce(moodix_core::Annulation) -> Fut,
        Fut: Future<Output = Result<FilmPrise, Probleme>>,
    {
        if let Some(garde) = self.garde(cle) {
            return Ok(garde);
        }
        let verrou = self
            .verrous
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .entry(cle.to_owned())
            .or_default()
            .clone();
        let tenu = verrou.lock().await;
        // Lue pendant qu'on attendait : celle-là.
        if let Some(garde) = self.garde(cle) {
            return Ok(garde);
        }
        let depuis = self.numero();
        let place = self
            .file
            .prendre(
                Demande::new(Genre::LectureFilm, &[(Lieu::Processeur, Acces::Seul)], true),
                Politique::Attendre,
            )
            .await
            .map_err(|refus| match refus {
                Refus::Fermee | Refus::Annule | Refus::Occupe { .. } => {
                    Probleme::new(Code::ApplicationFermeture).statut(503)
                }
            })?;
        let film = lire(place.annulation().clone()).await;
        drop(place);
        let fait = match film {
            Ok(film) if self.oubliee(cle, depuis) => {
                drop(film);
                Err(Probleme::new(Code::PriseSansFilm))
            }
            Ok(film) => self
                .garder(cle, &film)
                .and_then(|()| self.garde(cle).ok_or_else(|| Probleme::new(Code::FilmNonGarde))),
            Err(probleme) => Err(probleme),
        };
        drop(tenu);
        self.verrous.lock().unwrap_or_else(PoisonError::into_inner).remove(cle);
        fait
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn film(bande: bool) -> FilmPrise {
        FilmPrise {
            onde: Onde {
                rate: 12,
                sound: true,
                levels: vec![0, 50, 100],
            },
            bande: bande.then(|| vec![0xff, 0xd8, 0xff, 0xe0, 1, 2]),
            images: if bande { 4 } else { 0 },
        }
    }

    #[tokio::test]
    async fn le_film_d_une_prise_est_lu_une_fois_puis_garde() {
        let dossier = tempfile::tempdir().unwrap();
        let gardes = Arc::new(Gardes::new(dossier.path().to_path_buf(), File::new(None)));
        let lectures = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let cle = "c.r.0";
        let mut taches = Vec::new();
        for _ in 0..3 {
            let (gardes, lectures) = (gardes.clone(), lectures.clone());
            taches.push(tokio::spawn(async move {
                gardes
                    .film(cle, |_| async move {
                        lectures.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                        Ok(film(true))
                    })
                    .await
            }));
        }
        for tache in taches {
            assert_eq!(tache.await.unwrap().unwrap().images, 4);
        }
        assert_eq!(
            lectures.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "une prise demandée trois fois est lue une fois"
        );
        assert_eq!(gardes.bande(cle).unwrap()[..3], [0xff, 0xd8, 0xff]);
        // Un son : pas de bande.
        gardes.film("c.s.0", |_| async { Ok(film(false)) }).await.unwrap();
        assert_eq!(gardes.bande("c.s.0").unwrap_err().code, Code::ImagesIntrouvables);
    }

    #[tokio::test]
    async fn une_prise_retiree_pendant_sa_lecture_ne_laisse_pas_de_film() {
        let dossier = tempfile::tempdir().unwrap();
        let gardes = Gardes::new(dossier.path().to_path_buf(), File::new(None));
        let refus = gardes
            .film("conv.prise.0", |_| async {
                gardes.oublier("conv.");
                Ok(film(true))
            })
            .await
            .unwrap_err();
        assert_eq!(refus.code, Code::PriseSansFilm);
        assert!(gardes.garde("conv.prise.0").is_none());
        assert_eq!(fs::read_dir(dossier.path()).unwrap().count(), 0);
        // L'application qui se ferme : rien n'est lu.
        let file = File::new(None);
        file.fermer();
        let fermee = Gardes::new(dossier.path().to_path_buf(), file);
        let refus = fermee.film("x.y.0", |_| async { Ok(film(false)) }).await.unwrap_err();
        assert_eq!(refus.code, Code::ApplicationFermeture);
    }
}
