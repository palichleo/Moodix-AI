//! Ce que les essais partagent : une fausse version de Moodix, son paquet, des emplacements d'essai.

use std::fs;
use std::path::{Path, PathBuf};

use crate::disposition;
use crate::installation::{Choix, EtatTravail, QuandPython, Suivi, Travail};
use crate::version::Version;

/// Le dossier d'une version, tel qu'il sera installé : un faux programme, une page, un moteur, les outils.
pub fn fausse_version(dossier: &Path, marque: &str) {
    let fichiers: [(&str, &[u8]); 6] = [
        (disposition::nom_programme(), b"programme"),
        ("public/index.html", b"<!doctype html>"),
        ("public/icon-512.png", b"png"),
        ("runner/moteur.py", b"print('moteur')"),
        (disposition::outil_lanceur(), b"lanceur"),
        (disposition::outil_installeur(), b"installeur"),
    ];
    for (nom, octets) in fichiers {
        let chemin = dossier.join(nom);
        fs::create_dir_all(chemin.parent().unwrap()).unwrap();
        fs::write(&chemin, [octets, marque.as_bytes()].concat()).unwrap();
    }
}

/// Le paquet d'une fausse version, dans `ici`.
pub fn faux_paquet(ici: &Path, version: &str) -> PathBuf {
    let source = ici.join(format!("source-{version}"));
    fausse_version(&source, version);
    let vers = ici.join(crate::source::nom_du_paquet(version));
    crate::paquet::fabriquer(&source, &Version::lire(version).unwrap(), &vers).unwrap();
    vers
}

pub fn choix(racine: &Path) -> Choix {
    Choix {
        emplacements: crate::emplacements::Emplacements::rediriger(racine),
        bureau: true,
        python: QuandPython::PlusTard,
        creation_possible: false,
        moteurs: false,
        ancien: None,
        canal: "stable".into(),
    }
}

/// Un suivi muet, qui s'arrête au premier « Programme » au-delà de `arret_a` octets (pour couper une installation).
pub struct Muet {
    pub arret_a: Option<u64>,
    pub arrete: std::sync::atomic::AtomicBool,
}

impl Muet {
    pub fn new() -> Self {
        Muet {
            arret_a: None,
            arrete: false.into(),
        }
    }
}

impl Suivi for Muet {
    fn dire(&self, travail: Travail, etat: EtatTravail) {
        if let (Travail::Programme, EtatTravail::EnCours { fait, .. }, Some(limite)) = (travail, &etat, self.arret_a)
            && *fait >= limite
        {
            self.arrete.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }

    fn arrete(&self) -> bool {
        self.arrete.load(std::sync::atomic::Ordering::Relaxed)
    }
}
