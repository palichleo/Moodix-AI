//! Deux petites notes dans le dossier de configuration, pour qu'un installeur rouvert plus tard sache sans demander :
//!
//! - `en-cours.json` : une première installation a commencé dans ce dossier, choisi par l'utilisateur ; coupée, elle s'y
//!   retrouve (`dossiers.json` n'est écrit qu'à la fin) ;
//! - `gardes.json` : Axolithe a été désinstallé en gardant ses créations ; elles sont là. Une réinstallation les reprend.

use std::fs;
use std::path::{Path, PathBuf};

use axolithe_core::ancien_nom::{retrouve, tient_une_base};
use serde::{Deserialize, Serialize};

use crate::disposition::{self, Installation};
use crate::emplacements::Emplacements;

const EN_COURS: &str = "en-cours.json";
const GARDES: &str = "gardes.json";

#[derive(Debug, Serialize, Deserialize)]
struct EnCours {
    programme: PathBuf,
}

/// Les dossiers qu'une désinstallation a laissés à l'utilisateur.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Gardes {
    pub programme: PathBuf,
    pub donnees: PathBuf,
    pub modeles: PathBuf,
    pub donnees_creees: bool,
    pub modeles_crees: bool,
}

fn oublier(configuration: &Path, nom: &str) {
    // Les deux : la note d'une version d'avant est dans le dossier qui portait l'ancien nom.
    for note in [retrouve(configuration, nom), configuration.join(nom)] {
        let _ = fs::remove_file(&note);
        let _ = note.parent().map(fs::remove_dir);
    }
}

/// Une première installation commence dans `programme`. (Une note qui ne s'écrit pas n'empêche rien.)
pub fn commence(configuration: &Path, programme: &Path) {
    let note = EnCours {
        programme: programme.to_path_buf(),
    };
    if let Err(probleme) = disposition::ecrire_json(&configuration.join(EN_COURS), &note) {
        tracing::warn!("installation en cours non notée : {probleme}");
    }
}

pub fn fini(configuration: &Path) {
    oublier(configuration, EN_COURS);
}

/// Où une première installation coupée a commencé, si son journal y est encore.
pub fn commencee(configuration: &Path) -> Option<PathBuf> {
    let note: EnCours = disposition::lire_json(&retrouve(configuration, EN_COURS))?;
    crate::installation::interrompue(&note.programme).map(|_| note.programme)
}

/// Axolithe s'en va, ses créations ou ses modèles restent : où ils sont. Rien ne reste : rien n'est noté.
pub fn garder(configuration: &Path, installation: &Installation) {
    if !gardees(&installation.donnees) && !rempli(&installation.modeles) {
        return;
    }
    let note = Gardes {
        programme: installation.programme.clone(),
        donnees: installation.donnees.clone(),
        modeles: installation.modeles.clone(),
        donnees_creees: installation.donnees_creees,
        modeles_crees: installation.modeles_crees,
    };
    if let Err(probleme) = disposition::ecrire_json(&configuration.join(GARDES), &note) {
        tracing::warn!("dossiers gardés non notés : {probleme}");
    }
}

/// Les dossiers gardés, s'ils tiennent encore quelque chose.
pub fn gardes(configuration: &Path) -> Option<Gardes> {
    disposition::lire_json::<Gardes>(&retrouve(configuration, GARDES))
        .filter(|g| gardees(&g.donnees) || rempli(&g.modeles))
}

/// Réinstallé : la note ne sert plus.
pub fn reprises(configuration: &Path) {
    oublier(configuration, GARDES);
}

/// Des conversations et des créations d'Axolithe sont dans ce dossier.
pub fn gardees(donnees: &Path) -> bool {
    tient_une_base(donnees)
}

/// Un fichier au moins, à n'importe quelle profondeur : des dossiers vides ne tiennent rien.
pub fn rempli(dossier: &Path) -> bool {
    fs::read_dir(dossier).is_ok_and(|entrees| {
        entrees
            .flatten()
            .any(|entree| !entree.file_type().is_ok_and(|genre| genre.is_dir()) || rempli(&entree.path()))
    })
}

/// Les emplacements proposés, corrigés de ce que ces notes disent.
pub fn appliquer(e: &mut Emplacements) {
    if let Some(gardes) = gardes(&e.configuration) {
        // Le programme revient au même endroit si son disque est là.
        if gardes.programme.parent().is_some_and(Path::is_dir) {
            e.programme = gardes.programme;
        }
        e.donnees = gardes.donnees;
        e.modeles = gardes.modeles;
    }
    if let Some(programme) = commencee(&e.configuration)
        && let Some(journal) = crate::installation::interrompue(&programme)
    {
        *e = journal.choix.emplacements;
    }
}
