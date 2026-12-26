//! Le verrou d'un dossier de données : un seul serveur l'ouvre à la fois. Il tient tant que le serveur vit ; le système le
//! rend s'il plante.
//!
//! Un dossier qui a servi sous l'ancien nom (`ancien_nom`) garde aussi son verrou d'alors : l'ancien programme, rouvert par
//! erreur, trouve la place prise au lieu d'écrire à côté du nouveau.

use std::fs::{File, OpenOptions, TryLockError};
use std::io;
use std::path::{Path, PathBuf};

use crate::ancien_nom::{des_deux, sous_l_ancien_nom};

const NOM: &str = "axolithe.verrou";

/// Les verrous tenus ; lâchés avec lui.
#[derive(Debug)]
pub struct Verrous {
    _tenus: Vec<File>,
}

/// Ceux que prend un serveur de `donnees`, l'ancien d'abord : il décide si les données changent de nom.
fn a_prendre(donnees: &Path) -> Vec<PathBuf> {
    let [neuf, ancien] = des_deux(donnees, NOM);
    let sous_l_ancien = sous_l_ancien_nom(donnees);
    let mut verrous = Vec::new();
    if sous_l_ancien || ancien.exists() {
        verrous.push(ancien);
    }
    // À l'essai, rien de neuf n'est écrit : la version d'avant peut revenir.
    if !sous_l_ancien || crate::ancien_nom::peut_passer(donnees) {
        verrous.push(neuf);
    }
    verrous
}

/// Prend le dossier `donnees` ; rien si un autre serveur le tient.
pub fn prendre(donnees: &Path) -> io::Result<Option<Verrous>> {
    let mut tenus = Vec::new();
    for chemin in a_prendre(donnees) {
        let fichier = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(chemin)?;
        match fichier.try_lock() {
            Ok(()) => tenus.push(fichier),
            Err(TryLockError::WouldBlock) => return Ok(None),
            Err(TryLockError::Error(erreur)) => return Err(erreur),
        }
    }
    Ok(Some(Verrous { _tenus: tenus }))
}

/// Un serveur tient ce dossier : regardé, jamais gardé, et rien d'écrit.
pub fn tenu(donnees: &Path) -> bool {
    des_deux(donnees, NOM)
        .iter()
        .filter_map(|chemin| File::open(chemin).ok())
        .any(|fichier| matches!(fichier.try_lock_shared(), Err(TryLockError::WouldBlock)))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_seul_serveur_par_dossier_l_ancien_programme_compris() {
        let ici = tempfile::tempdir().unwrap();
        let noms = || {
            let entrees = std::fs::read_dir(ici.path()).unwrap().flatten();
            let mut noms: Vec<String> = entrees.map(|e| e.file_name().to_string_lossy().into_owned()).collect();
            noms.sort();
            noms
        };
        assert!(!tenu(ici.path()));
        let tenus = prendre(ici.path()).unwrap();
        assert!(tenus.is_some() && tenu(ici.path()));
        assert!(prendre(ici.path()).unwrap().is_none());
        drop(tenus);
        assert!(!tenu(ici.path()));
        // Un dossier neuf ne reçoit rien sous l'ancien nom.
        assert_eq!(noms(), [NOM]);
        // L'ancien programme le tient : la place est prise.
        let ancien = File::create(des_deux(ici.path(), NOM)[1].clone()).unwrap();
        ancien.try_lock().unwrap();
        assert!(tenu(ici.path()));
        assert!(prendre(ici.path()).unwrap().is_none());
    }
}
