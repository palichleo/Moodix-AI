//! La place d'un disque : ce qui reste pour l'utilisateur et ce qu'il a en tout (lib/first-launch.mjs `diskSpace`).
//! Lue sur le plus proche dossier qui existe : le dossier des modèles d'une installation neuve n'est pas encore
//! créé, ni celui d'une reprise.

use std::io;
use std::path::Path;

/// La place d'un disque, en octets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    /// Ce que l'utilisateur peut encore écrire (sans la part que le système garde pour lui).
    pub libre: u64,
    pub totale: u64,
}

/// La place du disque qui tient `chemin`, lue sur `chemin` ou, s'il n'existe pas, sur son plus proche parent
/// qui existe. Aucun ne se lit : l'erreur du dernier essayé.
pub fn place(chemin: &Path) -> io::Result<Place> {
    let mut derniere = io::Error::new(io::ErrorKind::NotFound, "aucun dossier à lire");
    for dossier in chemin.ancestors().filter(|dossier| !dossier.as_os_str().is_empty()) {
        match lire(dossier) {
            Ok(place) => return Ok(place),
            Err(erreur) => derniere = erreur,
        }
    }
    Err(derniere)
}

fn lire(dossier: &Path) -> io::Result<Place> {
    Ok(Place {
        libre: fs4::available_space(dossier)?,
        totale: fs4::total_space(dossier)?,
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_dossier_qui_existe_se_lit() {
        let dossier = tempfile::tempdir().unwrap();
        let place = place(dossier.path()).unwrap();
        assert!(place.totale > 0);
        assert!(place.libre <= place.totale);
    }

    #[test]
    fn un_dossier_pas_encore_cree_se_lit_sur_son_parent() {
        let dossier = tempfile::tempdir().unwrap();
        let attendue = place(dossier.path()).unwrap();
        let lue = place(&dossier.path().join("modeles").join("à venir")).unwrap();
        assert_eq!(lue.totale, attendue.totale);
        assert!(!dossier.path().join("modeles").exists(), "rien n'est créé");
    }
}
