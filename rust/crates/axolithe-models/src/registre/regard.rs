//! Chercher un fichier de modèle par son nom, dans les dossiers des réglages et un niveau plus bas. Lister les modèles en cherche
//! une centaine, absents pour beaucoup : `d_un_regard` lit alors chaque dossier une fois, au lieu d'une fois par nom.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::rc::Rc;

/// Les dossiers où chercher sous une racine, elle d'abord ; et leurs noms en minuscules, quand ils se lisent.
type Places = Rc<Vec<(PathBuf, Option<HashSet<String>>)>>;

thread_local! {
    static VUES: RefCell<Option<HashMap<PathBuf, Places>>> = const { RefCell::new(None) };
}

/// Fait `travail`, sur ce fil, avec les dossiers tels qu'ils sont à la première recherche : ce qui y arrive pendant ce temps se voit
/// à la demande suivante.
pub fn d_un_regard<T>(travail: impl FnOnce() -> T) -> T {
    struct Fini;
    impl Drop for Fini {
        fn drop(&mut self) {
            VUES.set(None);
        }
    }
    VUES.set(Some(HashMap::new()));
    let _fini = Fini;
    travail()
}

fn sous(racine: &Path) -> Option<Vec<PathBuf>> {
    let mut places = vec![racine.to_path_buf()];
    let entrees = fs::read_dir(racine).ok()?;
    places.extend(
        entrees
            .filter_map(Result::ok)
            .filter(|entree| entree.file_type().is_ok_and(|genre| genre.is_dir()))
            .map(|entree| entree.path()),
    );
    Some(places)
}

fn noms(dossier: &Path) -> Option<HashSet<String>> {
    let entrees = fs::read_dir(dossier).ok()?.collect::<Result<Vec<_>, _>>().ok()?;
    let nom = |entree: &fs::DirEntry| entree.file_name().to_string_lossy().to_lowercase();
    Some(entrees.iter().map(nom).collect())
}

/// Les places où `nom` peut être sous `racine`. Un nom avec un dossier ou un accent n'est écarté d'aucune.
fn places(racine: &Path, nom: &str) -> Vec<PathBuf> {
    let vues = VUES.with_borrow_mut(|vues| {
        let vues = vues.as_mut()?;
        if let Some(places) = vues.get(racine) {
            return Some(places.clone());
        }
        let lues = sous(racine).unwrap_or_default().into_iter();
        let places: Places = Rc::new(lues.map(|place| (place.clone(), noms(&place))).collect());
        vues.insert(racine.to_path_buf(), places.clone());
        Some(places)
    });
    let Some(vues) = vues else {
        return sous(racine).unwrap_or_default();
    };
    let simple = nom.is_ascii() && !nom.contains(['/', '\\']);
    let cherche = nom.to_lowercase();
    vues.iter()
        .filter(|(_, noms)| !simple || noms.as_ref().is_none_or(|noms| noms.contains(&cherche)))
        .map(|(place, _)| place.clone())
        .collect()
}

/// Le premier `nom` sous une racine, ou dans un de ses dossiers (`#search`).
pub(super) fn chercher(nom: &str, racines: &[PathBuf]) -> Option<PathBuf> {
    let mut vues: Vec<PathBuf> = Vec::new();
    for racine in racines {
        if racine.as_os_str().is_empty() {
            continue;
        }
        let nette = super::chemin_net(racine);
        if vues.contains(&nette) {
            continue;
        }
        vues.push(nette);
        let la = |place: PathBuf| Some(place.join(nom)).filter(|candidat| fs::metadata(candidat).is_ok());
        if let Some(trouve) = places(racine, nom).into_iter().find_map(la) {
            return Some(trouve);
        }
    }
    None
}
