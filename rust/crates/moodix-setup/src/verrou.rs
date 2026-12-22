//! Une seule chose à la fois : un seul installeur ouvert (le second remet le premier devant), et jamais deux écritures
//! dans la même installation (l'installeur, et la mise à jour que Moodix lance de lui-même). Un verrou est un fichier
//! vide tenu ouvert : le système le rend même si le programme est tué.

use std::fs::{self, File, TryLockError};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use moodix_core::{Code, Probleme};
use sha2::{Digest, Sha256};

/// Tenu jusqu'à ce qu'il soit lâché.
#[derive(Debug)]
pub struct Verrou {
    _fichier: Option<File>,
}

/// Prend le verrou `chemin` ; `None` si un autre le tient. Un dossier qui ne s'écrit pas ne bloque rien : le verrou est
/// alors tenu pour pris.
pub fn prendre(chemin: &Path) -> Option<Verrou> {
    if let Some(dossier) = chemin.parent() {
        let _ = fs::create_dir_all(dossier);
    }
    let Ok(fichier) = File::options().create(true).write(true).truncate(false).open(chemin) else {
        return Some(Verrou { _fichier: None });
    };
    match fichier.try_lock() {
        Ok(()) => Some(Verrou {
            _fichier: Some(fichier),
        }),
        Err(TryLockError::WouldBlock) => None,
        Err(TryLockError::Error(_)) => Some(Verrou { _fichier: None }),
    }
}

/// Le verrou de l'installation de `racine`, dans les fichiers de passage : l'installation peut ainsi s'effacer entière.
fn de_l_installation(racine: &Path) -> PathBuf {
    let nom = racine.to_string_lossy().to_lowercase();
    let marque = hex::encode(&Sha256::digest(nom.as_bytes())[..6]);
    std::env::temp_dir().join(format!("moodix-{marque}.verrou"))
}

/// Écrire dans l'installation de `racine`, seul ; un autre y écrit encore après `attente` : refusé.
pub fn ecrire_dans(racine: &Path, attente: Duration) -> Result<Verrou, Probleme> {
    let chemin = de_l_installation(racine);
    let fin = Instant::now() + attente;
    loop {
        if let Some(verrou) = prendre(&chemin) {
            return Ok(verrou);
        }
        if Instant::now() >= fin {
            return Err(Probleme::new(Code::InstallationOccupee));
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// Le premier installeur ouvert, ou un de plus.
pub enum Installeur {
    /// Le seul : il garde le verrou, et regarde de temps en temps si on le redemande (`redemande`).
    Seul(Verrou),
    /// Un autre est ouvert : il lui a été demandé de se remettre devant.
    DejaOuvert,
}

/// L'installeur qui s'ouvre se dit dans `passage` (ses fichiers de passage).
pub fn un_seul_installeur(passage: &Path) -> Installeur {
    match prendre(&passage.join("moodix-installeur.verrou")) {
        Some(verrou) => {
            let _ = fs::remove_file(demande(passage));
            Installeur::Seul(verrou)
        }
        None => {
            let _ = fs::write(demande(passage), b"");
            Installeur::DejaOuvert
        }
    }
}

fn demande(passage: &Path) -> PathBuf {
    passage.join("moodix-installeur.devant")
}

/// Un autre installeur vient d'être lancé : celui-ci doit se remettre devant. Vrai une fois par demande.
pub fn redemande(passage: &Path) -> bool {
    fs::remove_file(demande(passage)).is_ok()
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn deux_ecritures_dans_la_meme_installation_ne_se_croisent_jamais() {
        let ici = tempfile::tempdir().unwrap();
        let racine = ici.path().join("Moodix é");
        let tenu = ecrire_dans(&racine, Duration::ZERO).unwrap();
        // Le même dossier, écrit autrement : c'est la même installation.
        let autrement = PathBuf::from(racine.to_string_lossy().to_uppercase());
        for chemin in [&racine, &autrement] {
            assert_eq!(
                ecrire_dans(chemin, Duration::ZERO).unwrap_err().code,
                Code::InstallationOccupee
            );
        }
        ecrire_dans(&ici.path().join("autre"), Duration::ZERO).unwrap();
        // Finie, la suivante passe, même si elle attendait déjà.
        let suivante = std::thread::spawn({
            let racine = racine.clone();
            move || ecrire_dans(&racine, Duration::from_secs(20)).is_ok()
        });
        std::thread::sleep(Duration::from_millis(50));
        drop(tenu);
        assert!(suivante.join().unwrap());
    }

    #[test]
    fn un_second_installeur_remet_le_premier_devant_et_ne_s_ouvre_pas() {
        let ici = tempfile::tempdir().unwrap();
        let Installeur::Seul(premier) = un_seul_installeur(ici.path()) else {
            panic!("le premier est seul");
        };
        assert!(!redemande(ici.path()));
        assert!(matches!(un_seul_installeur(ici.path()), Installeur::DejaOuvert));
        assert!(redemande(ici.path()));
        assert!(!redemande(ici.path()), "une fois par demande");
        drop(premier);
        assert!(matches!(un_seul_installeur(ici.path()), Installeur::Seul(_)));
    }
}
