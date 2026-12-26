//! Le fichier de chaque version. `N.html` : une copie entière. `N.ecart` : le numéro d'une copie entière du même fichier sur
//! une ligne, puis ce qui l'en distingue (`ecart`). Chacune se rend à l'octet près, son empreinte le vérifie.
//!
//! Un écart ne part jamais d'un autre écart : une version abîmée n'en entraîne aucune, sauf une copie entière, les écarts
//! faits d'elle. La base est la dernière copie entière du fichier, pas la première : après une maquette refaite de fond en
//! comble, qui redevient entière, les retouches suivantes repartent d'elle. Une version dont l'écart ne ferait pas au moins
//! la moitié de sa taille de gagnée est gardée entière. Une copie entière ne s'en va qu'après `detacher`.

use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use super::{FICHIER_MAX, Version, creer, ecart, empreinte, lire_ordinaire};

/// Ce qu'une version écrit sur le disque.
pub(super) struct Copie {
    ecart: bool,
    octets: Vec<u8>,
}

fn entiere(dossier: &Path, numero: u32) -> PathBuf {
    dossier.join(format!("{numero}.html"))
}

fn en_ecart(dossier: &Path, numero: u32) -> PathBuf {
    dossier.join(format!("{numero}.ecart"))
}

/// Ce qu'il faut écrire pour garder `octets`, après les versions `siennes` du même fichier.
pub(super) fn preparer(dossier: &Path, siennes: &[&Version], octets: &[u8]) -> Copie {
    // La dernière copie entière, lue et encore juste.
    let base = siennes.iter().rev().find_map(|version| {
        let lue = lire_ordinaire(&entiere(dossier, version.numero), FICHIER_MAX).ok()?;
        (empreinte(&lue) == version.empreinte).then_some((version.numero, lue))
    });
    let court = base.and_then(|(numero, base)| {
        let mut court = format!("{numero}\n").into_bytes();
        court.extend_from_slice(&ecart::entre(&base, octets));
        (court.len() <= octets.len() / 2).then_some(court)
    });
    match court {
        Some(court) => Copie {
            ecart: true,
            octets: court,
        },
        None => Copie {
            ecart: false,
            octets: octets.to_vec(),
        },
    }
}

/// Écrit la copie de la version `numero` ; refusée (`AlreadyExists`) quand ce numéro en a déjà une, d'une forme ou de l'autre.
pub(super) fn ecrire(dossier: &Path, numero: u32, copie: &Copie) -> io::Result<()> {
    let (place, autre) = if copie.ecart {
        (en_ecart(dossier, numero), entiere(dossier, numero))
    } else {
        (entiere(dossier, numero), en_ecart(dossier, numero))
    };
    if autre.try_exists()? {
        return Err(io::Error::from(io::ErrorKind::AlreadyExists));
    }
    creer(&place, &copie.octets)
}

/// Les noms que peut avoir la copie de la version `numero`.
pub(super) fn noms(numero: u32) -> [String; 2] {
    [format!("{numero}.html"), format!("{numero}.ecart")]
}

/// Le numéro de la copie entière dont un fichier `.ecart` part, et ce qui l'en distingue.
fn base_et_ecart(court: &[u8]) -> Option<(u32, &[u8])> {
    let fin = court.iter().position(|&octet| octet == b'\n')?;
    let base = std::str::from_utf8(&court[..fin]).ok()?.parse().ok()?;
    Some((base, &court[fin + 1..]))
}

/// Les versions `partent` vont s'en aller : une de `restent` faite de l'une d'elles redevient d'abord une copie entière.
pub(super) fn detacher(dossier: &Path, partent: &BTreeSet<u32>, restent: &[Version]) -> io::Result<()> {
    for version in restent {
        let ecart = en_ecart(dossier, version.numero);
        let court = match lire_ordinaire(&ecart, FICHIER_MAX) {
            Ok(court) => court,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => continue,
            Err(erreur) => return Err(erreur),
        };
        if !base_et_ecart(&court).is_some_and(|(base, _)| partent.contains(&base)) {
            continue;
        }
        match lire(dossier, version.numero, &version.empreinte) {
            Ok(entier) => {
                axolithe_core::fichiers::ecrire_entier(&entiere(dossier, version.numero), &entier)?;
                fs::remove_file(&ecart)?;
            }
            // Abîmée, elle l'était déjà.
            Err(erreur) if matches!(erreur.kind(), io::ErrorKind::InvalidData | io::ErrorKind::NotFound) => {}
            Err(erreur) => return Err(erreur),
        }
    }
    Ok(())
}

/// Le fichier de la version `numero`, d'empreinte `attendue`. Une copie entière est rendue telle quelle ; un écart, ou sa
/// base, abîmé : une erreur, jamais un autre contenu.
pub(super) fn lire(dossier: &Path, numero: u32, attendue: &str) -> io::Result<Vec<u8>> {
    match lire_ordinaire(&entiere(dossier, numero), FICHIER_MAX) {
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {}
        lue => return lue,
    }
    let court = lire_ordinaire(&en_ecart(dossier, numero), FICHIER_MAX)?;
    let abime = || io::Error::new(io::ErrorKind::InvalidData, "la version gardée est abîmée");
    let (base, court) = base_et_ecart(&court).ok_or_else(abime)?;
    let base = lire_ordinaire(&entiere(dossier, base), FICHIER_MAX)?;
    ecart::refaire(&base, court, FICHIER_MAX)
        .filter(|refait| empreinte(refait) == attendue)
        .ok_or_else(abime)
}
