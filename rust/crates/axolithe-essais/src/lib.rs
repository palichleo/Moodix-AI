//! Ce que les bancs d'essai partagent : un dossier temporaire effacé quand le fil de l'essai se termine, l'attente d'un
//! état (`attente`), des ports à eux (`port`), le harnais des programmes à leur propre `main` (`ensemble`).
//!
//! Un `TempDir` lâché dans le corps d'un essai est effacé trop tôt : `#[tokio::test]` ne coupe les tâches qu'après
//! le corps, et ce qu'elles tiennent encore (la base, le verrou du serveur) empêche Windows de l'effacer, sans que
//! `TempDir` le dise. Le fil de l'essai, lui, se termine après ses tâches.

use std::cell::RefCell;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use tempfile::TempDir;

mod attente;
mod ensemble;
mod port;
pub use attente::{AU_PLUS, attendre_au_plus, attendre_ici, attendre_que, attendre_vu};
pub use ensemble::{Essai, jouer_les_essais};
pub use port::{PortMuet, port_libre, ports_libres};

/// Un dossier d'essai. Le lâcher ne l'efface pas tout de suite : il l'est à la fin du fil de l'essai.
#[derive(Debug)]
pub struct Dossier {
    chemin: PathBuf,
    temporaire: Option<TempDir>,
}

/// Un dossier neuf dans le dossier temporaire.
pub fn dossier() -> io::Result<Dossier> {
    Ok(Dossier::from(tempfile::tempdir()?))
}

/// Un dossier temporaire fait ailleurs (un autre endroit, un préfixe), effacé de la même façon.
impl From<TempDir> for Dossier {
    fn from(temporaire: TempDir) -> Dossier {
        Dossier {
            chemin: vrai_chemin(temporaire.path()),
            temporaire: Some(temporaire),
        }
    }
}

/// Le vrai chemin d'un dossier, tel qu'Axolithe l'écrit. Chez GitHub, le dossier temporaire est donné en nom court
/// (`C:\Users\RUNNER~1\…`) : un essai qui y cherche le sien ne le trouve pas.
fn vrai_chemin(dossier: &Path) -> PathBuf {
    let vrai = dossier.canonicalize().unwrap_or_else(|_| dossier.to_path_buf());
    match vrai.to_str().and_then(|texte| texte.strip_prefix(r"\\?\")) {
        Some(reste) if reste.as_bytes().get(1) == Some(&b':') => PathBuf::from(reste),
        Some(_) | None => vrai,
    }
}

impl Dossier {
    pub fn path(&self) -> &Path {
        &self.chemin
    }
}

impl Drop for Dossier {
    fn drop(&mut self) {
        if let Some(temporaire) = self.temporaire.take() {
            // Le fil finit déjà : la liste n'est plus là, et le dossier est effacé tout de suite.
            A_EFFACER
                .try_with(move |liste| liste.borrow_mut().0.push(temporaire))
                .ok();
        }
    }
}

struct AEffacer(Vec<TempDir>);

impl Drop for AEffacer {
    fn drop(&mut self) {
        for temporaire in self.0.drain(..) {
            let chemin = temporaire.path().to_path_buf();
            if let Err(cause) = temporaire.close() {
                // Écrit hors de la capture des essais : un dossier encore tenu se voit toujours.
                writeln!(io::stderr(), "dossier d'essai resté : {} ({cause})", chemin.display()).ok();
            }
        }
    }
}

thread_local! {
    static A_EFFACER: RefCell<AEffacer> = const { RefCell::new(AEffacer(Vec::new())) };
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_dossier_tenu_apres_le_banc_est_efface_a_la_fin_du_fil() {
        let chemin = std::thread::spawn(|| {
            let dossier = dossier().unwrap();
            let chemin = dossier.path().to_path_buf();
            // Ce qu'une tâche tient encore quand le banc est lâché.
            let tenu = std::fs::File::create(chemin.join("axolithe.sqlite")).unwrap();
            drop(dossier);
            assert!(chemin.exists(), "effacé pendant que l'essai travaille encore");
            drop(tenu);
            chemin
        })
        .join()
        .unwrap();
        assert!(!chemin.exists(), "le dossier est resté");
    }
}
