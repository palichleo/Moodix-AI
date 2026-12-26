//! L'installation passe de l'ancien nom à celui d'aujourd'hui (`axolithe_core::ancien_nom`), une seule fois, quand la version
//! qui l'a pris a prouvé qu'elle marche et que ses données l'ont pris (`axolithe-store::passage`) : le lanceur et l'installeur de
//! la racine, les raccourcis, « Applications installées », `dossiers.json`. Le neuf est posé et noté d'abord, l'ancien
//! retiré ensuite : coupé n'importe où, le lancement suivant finit.
//!
//! L'ancien lanceur reste, remplacé par le nôtre, tant qu'un raccourci le vise : une épingle de la barre des tâches est à
//! l'utilisateur, et ne se change pas à sa place.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use axolithe_core::ancien_nom::{peut_passer, sous_l_ancien_nom};
use axolithe_core::{Probleme, chemins};

use crate::disposition::{self, Actuelle, Disposition, Installation, Integration};
use crate::emplacements::{CLE_DESINSTALLATION, Emplacements};
use crate::entretien::emplacements_de;
use crate::{installation, integration, paquet, sur, verrou};

/// Une version d'avant ne lirait plus les données renommées : fait juste avant qu'elles ne le soient, plus rien n'y revient.
pub fn couper_le_retour(disposition: &Disposition) -> Result<(), Probleme> {
    match disposition.actuelle() {
        Some(actuelle) if disposition.precedente_d_avant() => disposition.basculer(&Actuelle {
            precedente: None,
            ..actuelle
        }),
        Some(_) | None => Ok(()),
    }
}

/// Fait passer l'installation, si c'est le moment et s'il lui reste quelque chose de l'ancien nom.
pub fn passer(disposition: &Disposition) -> Result<(), Probleme> {
    let (Some(actuelle), Some(installation)) = (disposition.actuelle(), disposition.installation()) else {
        return Ok(());
    };
    let [ancien_lanceur, ancien_installeur] = disposition.anciennes_places();
    let reste = integration::d_avant(&installation.integration)
        || installation.ancienne.is_some()
        || ancien_lanceur.is_file()
        || ancien_installeur.is_file();
    let donnees = &installation.donnees;
    if !reste || sous_l_ancien_nom(donnees) || !peut_passer(donnees) {
        return Ok(());
    }
    let _verrou = verrou::ecrire_dans(&disposition.racine, Duration::from_secs(60))?;
    let version = disposition.version(&actuelle.version);
    let outils = [disposition::outil_lanceur(), disposition::outil_installeur()];
    for (outil, place) in outils.iter().zip(disposition.places()) {
        if !place.is_file() {
            installation::poser_outil(&version.join(outil), &place)?;
        }
    }
    let installation = le_systeme(disposition, installation, &actuelle.version)?;
    installation::effacer_anciennes_versions(disposition);
    if vise(&ancien_lanceur, &installation) {
        // Celui que l'épingle ouvre est le nôtre.
        let notre = version.join(disposition::outil_lanceur());
        if !memes_octets(&notre, &ancien_lanceur) {
            installation::poser_outil(&notre, &ancien_lanceur)?;
        }
    } else {
        sur::retirer_fichier(&ancien_lanceur).map_err(paquet::ecriture)?;
    }
    sur::retirer_fichier(&ancien_installeur).map_err(paquet::ecriture)
}

/// Le système : ce que nous y posons, puis ce qu'une version d'avant y avait mis s'en va.
fn le_systeme(
    disposition: &Disposition,
    mut installation: Installation,
    version: &str,
) -> Result<Installation, Probleme> {
    if integration::d_avant(&installation.integration) {
        let ancienne = installation.integration.clone();
        let mut neuve = Integration::default();
        integration::poser(
            &integration::APoser {
                emplacements: &emplacements_neufs(&installation),
                disposition,
                version,
                bureau: ancienne.bureau.is_some(),
                taille: disposition.taille(),
            },
            &mut neuve,
        )?;
        installation.integration = neuve;
        installation.ancienne = Some(ancienne);
        disposition.ecrire_installation(&installation)?;
    }
    if let Some(ancienne) = installation.ancienne.take() {
        let restes = integration::retirer(&sans(ancienne, &installation.integration), &installation.programme);
        if restes.is_empty() {
            disposition.ecrire_installation(&installation)?;
        } else {
            tracing::warn!("à retirer au prochain lancement : {restes:?}");
        }
    }
    Ok(installation)
}

/// Où poser : aux mêmes endroits. Un raccourci que l'utilisateur a jeté ne revient pas.
fn emplacements_neufs(installation: &Installation) -> Emplacements {
    let la = |raccourci: &Option<PathBuf>, dossier: Option<PathBuf>| {
        dossier.filter(|_| raccourci.as_ref().is_some_and(|raccourci| raccourci.exists()))
    };
    let e = emplacements_de(installation);
    let posee = &installation.integration;
    let (registre, configuration) = match installation.configuration.as_deref().and_then(Path::parent) {
        Some(essai) => (Emplacements::rediriger(essai).registre, None),
        None => (
            Some(CLE_DESINSTALLATION.to_string()),
            chemins::dossier_configuration_du_systeme(),
        ),
    };
    Emplacements {
        menu: la(&posee.menu, e.menu.clone()),
        bureau: la(&posee.bureau, e.bureau.clone()),
        registre: registre.filter(|_| e.registre.is_some()),
        configuration: configuration.unwrap_or_else(|| e.configuration.clone()),
        ..e
    }
}

/// Ce qui est dans `ancienne` et pas repris par `neuve` (un `dossiers.json` au même endroit).
fn sans(ancienne: Integration, neuve: &Integration) -> Integration {
    let autre = |ancien: Option<PathBuf>, neuf: &Option<PathBuf>| if ancien == *neuf { None } else { ancien };
    Integration {
        menu: autre(ancienne.menu, &neuve.menu),
        bureau: autre(ancienne.bureau, &neuve.bureau),
        icone: autre(ancienne.icone, &neuve.icone),
        registre: ancienne.registre.filter(|cle| Some(cle) != neuve.registre.as_ref()),
        dossiers: autre(ancienne.dossiers, &neuve.dossiers),
    }
}

fn memes_octets(un: &Path, autre: &Path) -> bool {
    matches!((fs::read(un), fs::read(autre)), (Ok(un), Ok(autre)) if un == autre)
}

/// Un raccourci de l'utilisateur vise encore `lanceur` : une épingle, ou un raccourci qu'il a fait lui-même.
fn vise(lanceur: &Path, installation: &Installation) -> bool {
    if !lanceur.is_file() {
        return false;
    }
    // Un essai a ses épingles dans sa racine, comme le reste.
    let epingles = match installation.configuration.as_deref().and_then(Path::parent) {
        Some(essai) => Some(essai.join("Epingles")),
        None => std::env::var_os("APPDATA")
            .map(|dossier| PathBuf::from(dossier).join(r"Microsoft\Internet Explorer\Quick Launch")),
    };
    if epingles.is_some_and(|epingles| un_raccourci_vise(&epingles, lanceur, 3)) {
        return true;
    }
    let e = emplacements_de(installation);
    [(e.menu, 2), (e.bureau, 0)]
        .into_iter()
        .filter_map(|(dossier, profondeur)| Some((dossier?, profondeur)))
        .any(|(dossier, profondeur)| un_raccourci_vise(&dossier, lanceur, profondeur))
}

fn un_raccourci_vise(dossier: &Path, lanceur: &Path, profondeur: usize) -> bool {
    let entrees = fs::read_dir(dossier).into_iter().flatten().flatten();
    entrees.map(|entree| entree.path()).any(|chemin| {
        if chemin.is_dir() {
            return profondeur > 0 && un_raccourci_vise(&chemin, lanceur, profondeur - 1);
        }
        chemin
            .extension()
            .is_some_and(|sorte| sorte.eq_ignore_ascii_case("lnk"))
            && nomme(&chemin, lanceur)
    })
}

/// Ce raccourci ouvre `lanceur`. Windows y écrit le chemin de sa cible en toutes lettres (une lettre par octet, ou par paire) :
/// il se lit là. Un chemin accentué dépend de la langue du système : Windows le lit alors lui-même.
fn nomme(raccourci: &Path, lanceur: &Path) -> bool {
    let Ok(octets) = fs::read(raccourci) else { return false };
    let dit = |texte: &str| {
        let texte = texte.to_ascii_lowercase();
        let paires: Vec<u8> = texte.encode_utf16().flat_map(u16::to_le_bytes).collect();
        contient(&octets, texte.as_bytes()) || contient(&octets, &paires)
    };
    let nom = lanceur.file_name().unwrap_or_default().to_string_lossy();
    let entier = lanceur.to_string_lossy();
    if !dit(&nom) {
        return false;
    }
    if entier.is_ascii() {
        return dit(&entier);
    }
    #[cfg(windows)]
    {
        integration::vise(raccourci)
            .is_some_and(|cible| cible.to_string_lossy().to_lowercase() == entier.to_lowercase())
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// `voulu` (en minuscules) dans `octets`, majuscules ou non.
fn contient(octets: &[u8], voulu: &[u8]) -> bool {
    octets
        .windows(voulu.len().max(1))
        .any(|morceau| morceau.eq_ignore_ascii_case(voulu))
}

#[cfg(test)]
mod essais;
