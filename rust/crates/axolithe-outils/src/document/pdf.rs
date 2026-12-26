//! Le texte d'un PDF. Un PDF est un petit programme de dessin, venu de n'importe où : le lire peut planter, tourner sans
//! fin ou prendre toute la mémoire, et rien ne le rattrape de l'intérieur. Il est donc lu par un programme à part, Axolithe
//! relancé (`axolithe lire-pdf <fichier>`), dont la mémoire et le temps sont bornés ; tué, il ne coûte que sa réponse.
//!
//! - `extraire` : les mots de chaque page et ce que le document dit de lui ; `disposition` : ces mots remis en lignes et en
//!   colonnes. Les deux ne tournent que dans le programme à part.
//! - Ici : ce programme lancé, attendu et arrêté, et les derniers textes lus gardés en mémoire, jamais sur le disque.

mod disposition;
mod extraire;

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, SystemTime};

use axolithe_core::Annulation;
use axolithe_machine::processus::{self, Commande, Enfant};
use tokio::io::AsyncReadExt as _;
use tokio::sync::Semaphore;

use super::Refus;

/// La sous-commande cachée d'Axolithe qui lit un PDF (`lire_a_part`).
pub const SOUS_COMMANDE: &str = "lire-pdf";

const FICHIER_MAX: u64 = 256 * MIO;
const DELAI: Duration = Duration::from_secs(60);
/// La mémoire permise : de quoi lire un manuel de quatre mille pages, et moins sur une petite machine.
const MEMOIRE_MAX: u64 = 1024 * MIO;
const MEMOIRE_MIN: u64 = 384 * MIO;
const MIO: u64 = 1024 * 1024;
/// Les extractions menées en même temps ; les autres attendent leur tour.
static PLACES: Semaphore = Semaphore::const_new(2);
/// Ce que les textes gardés prennent ensemble, au plus.
const GARDES_MAX: usize = 24 * MIO as usize;
/// Ce qui précède la réponse sur la sortie du programme à part.
const REPONSE: &str = "AXOLITHE-PDF ";
/// Une réponse échappée pour le JSON est plus longue que son texte.
const REPONSE_MAX: u64 = 64 * MIO;

/// Les premiers octets d'un PDF, une marque d'ordre ou des blancs passés.
pub(super) fn en_est_un(debut: &[u8]) -> bool {
    debut
        .strip_prefix(b"\xEF\xBB\xBF")
        .unwrap_or(debut)
        .trim_ascii_start()
        .starts_with(b"%PDF-")
}

/// Aucune page de ce texte rendu n'a de mots : le PDF n'est qu'un scan, ou il est vide.
pub(crate) fn sans_page_ecrite(texte: &str) -> bool {
    !texte.contains("\n--- Page ")
}

/// Une page au moins n'est qu'une image, et n'a pas été lue.
pub(crate) fn a_des_pages_en_image(texte: &str) -> bool {
    texte.contains(": image only, no text]")
}

static LECTEUR: OnceLock<(PathBuf, Vec<OsString>)> = OnceLock::new();

/// Le programme qui lit les PDF, et ses arguments avant le nom du fichier. Sans lui : ce programme-ci, par sa sous-commande.
/// Un programme d'essais se donne ainsi lui-même.
pub fn definir_lecteur(programme: PathBuf, avant: Vec<OsString>) {
    // Déjà donné : le premier reste.
    let _ = LECTEUR.set((programme, avant));
}

fn commande(chemin: &Path) -> std::io::Result<Commande> {
    let (programme, avant) = match LECTEUR.get() {
        Some(lecteur) => lecteur.clone(),
        None => (std::env::current_exe()?, vec![SOUS_COMMANDE.into()]),
    };
    Ok(Commande::new(programme)
        .arguments(avant)
        .argument(chemin)
        // Un seul fil : les autres réponses gardent le processeur.
        .variable("RAYON_NUM_THREADS", "1")
        .sans_variable("PDF_INSPECTOR_BCMAPS_DIR"))
}

/// Le programme à part : lit `chemin`, écrit sa réponse sur sa sortie. Sa mémoire est bornée avant d'ouvrir le fichier.
pub fn lire_a_part(chemin: &Path) {
    let (vive, _) = axolithe_machine::direct::memoire_vive();
    let permise = (vive / 4).clamp(MEMOIRE_MIN, MEMOIRE_MAX);
    // Sans borne, le fichier n'est pas lu : la mémoire de l'ordinateur ne lui est jamais ouverte.
    let reponse = match processus::borner_ma_memoire(permise) {
        Err(erreur) => Err(Refus::Illisible(format!("its memory could not be limited ({erreur})."))),
        // Un plantage de la bibliothèque est une réponse, pas un silence.
        Ok(()) => std::panic::catch_unwind(|| extraire::texte(chemin))
            .unwrap_or_else(|_| Err(Refus::Abime("reading it failed. Ask the user for another copy".into()))),
    };
    if let Ok(reponse) = serde_json::to_string(&reponse) {
        println!("\n{REPONSE}{reponse}");
    }
}

/// Un texte lu, tant que son fichier ne change pas.
struct Garde {
    chemin: PathBuf,
    etat: (u64, Option<SystemTime>),
    texte: Arc<str>,
}

/// Du plus ancien au dernier servi.
static GARDES: Mutex<Vec<Garde>> = Mutex::new(Vec::new());

fn garde(chemin: &Path, etat: (u64, Option<SystemTime>)) -> Option<Arc<str>> {
    let mut gardes = GARDES.lock().unwrap_or_else(PoisonError::into_inner);
    let rang = gardes.iter().position(|un| un.chemin == chemin && un.etat == etat)?;
    let trouve = gardes.remove(rang);
    let texte = trouve.texte.clone();
    gardes.push(trouve);
    Some(texte)
}

fn garder(chemin: &Path, etat: (u64, Option<SystemTime>), texte: Arc<str>) {
    let mut gardes = GARDES.lock().unwrap_or_else(PoisonError::into_inner);
    gardes.retain(|un| un.chemin != chemin);
    gardes.push(Garde {
        chemin: chemin.to_owned(),
        etat,
        texte,
    });
    while gardes.iter().map(|un| un.texte.len()).sum::<usize>() > GARDES_MAX {
        gardes.remove(0);
    }
}

/// Le texte du PDF : celui qui est gardé, sinon lu par le programme à part.
pub(super) async fn lire(chemin: &Path, annulation: &Annulation) -> Result<Arc<str>, Refus> {
    lire_en(chemin, annulation, DELAI).await
}

async fn lire_en(chemin: &Path, annulation: &Annulation, delai: Duration) -> Result<Arc<str>, Refus> {
    let etat = fs::metadata(chemin)
        .map(|meta| (meta.len(), meta.modified().ok()))
        .map_err(|erreur| Refus::Abime(erreur.to_string()))?;
    if etat.0 > FICHIER_MAX {
        return Err(Refus::TropGros(format!(
            "a PDF is read up to {} MB. Ask the user for a PDF of the pages that matter",
            FICHIER_MAX / MIO
        )));
    }
    if let Some(texte) = garde(chemin, etat) {
        return Ok(texte);
    }
    let _place = tokio::select! {
        () = annulation.annulee() => return Err(Refus::Annule),
        place = PLACES.acquire() => place,
    };
    // Une autre lecture du même fichier a pu finir pendant l'attente.
    if let Some(texte) = garde(chemin, etat) {
        return Ok(texte);
    }
    let impossible =
        |erreur: std::io::Error| Refus::Illisible(format!("the reader of PDF files did not start ({erreur})."));
    let mut enfant = processus::lancer(commande(chemin).map_err(impossible)?)
        .await
        .map_err(impossible)?;
    let texte: Arc<str> = tokio::select! {
        () = annulation.annulee() => {
            let _ = enfant.tuer().await;
            return Err(Refus::Annule);
        }
        () = tokio::time::sleep(delai) => {
            let _ = enfant.tuer().await;
            return Err(Refus::TropGros(format!(
                "reading it takes more than {} seconds. Ask the user for a PDF of the pages that matter",
                delai.as_secs()
            )));
        }
        reponse = reponse(&mut enfant) => reponse?.into(),
    };
    garder(chemin, etat, texte.clone());
    Ok(texte)
}

/// La réponse du programme à part ; sans réponse, il est tombé : sa mémoire dépassée, le plus souvent.
async fn reponse(enfant: &mut Enfant) -> Result<String, Refus> {
    let mut lu = Vec::new();
    let (sortie, erreurs) = (enfant.sortie(), enfant.erreurs());
    let lire = async {
        if let Some(sortie) = sortie {
            let _ = sortie.take(REPONSE_MAX).read_to_end(&mut lu).await;
        }
    };
    // Vidées pour qu'il ne s'arrête jamais devant un tuyau plein.
    let vider = async {
        if let Some(mut erreurs) = erreurs {
            let _ = tokio::io::copy(&mut erreurs, &mut tokio::io::sink()).await;
        }
    };
    tokio::join!(lire, vider);
    let _ = enfant.attendre().await;
    String::from_utf8_lossy(&lu)
        .lines()
        .find_map(|ligne| serde_json::from_str(ligne.strip_prefix(REPONSE)?).ok())
        .unwrap_or_else(|| {
            Err(Refus::TropGros(
                "reading it takes too much memory, or it is damaged in a way that never ends. Ask the user for another copy, or for a PDF of the pages that matter".into(),
            ))
        })
}

#[cfg(test)]
mod essais;
