//! Les données passent de l'ancien nom à celui d'aujourd'hui (`axolithe_core::ancien_nom`), une fois la nouvelle version
//! confirmée : la base, ses copies, celles d'avant chaque mise à jour, et les journaux. Fait par le serveur, verrou tenu,
//! avant d'ouvrir la base. Chaque pas est un seul renommage : coupé n'importe où, le démarrage suivant reprend.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use axolithe_core::ancien_nom::{avant, des_deux, peut_passer};
use axolithe_core::chemins::Dossiers;
use rusqlite::{Connection, OpenFlags};

use crate::effacement::{AVANT, sauvegardes};

const BASE: &str = "axolithe.sqlite";

const INSTANCE: &str = "axolithe.instance";

/// Donne aux données de `dossiers` le nom d'aujourd'hui, si c'est le moment. Un refus du disque se dit au journal et ne
/// change rien : la base s'ouvre là où elle est.
pub fn passer(dossiers: &Dossiers) {
    let donnees = &dossiers.donnees;
    if !peut_passer(donnees) {
        return;
    }
    if let Err(erreur) = passer_la_base(donnees) {
        tracing::warn!("la base garde son ancien nom jusqu'au prochain démarrage : {erreur}");
        return;
    }
    // Celle d'un ancien serveur planté : plus personne ne tient ce dossier.
    let _ = fs::remove_file(donnees.join(avant(INSTANCE)));
    let dossiers_d_avant = fs::read_dir(sauvegardes(donnees)).into_iter().flatten().flatten();
    for dossier in [donnees.clone(), dossiers.journaux()]
        .into_iter()
        .chain(dossiers_d_avant.map(|entree| entree.path()))
    {
        for (ancien, neuf) in a_renommer(&dossier) {
            if let Err(erreur) = fs::rename(&ancien, &neuf) {
                tracing::warn!("{} garde son ancien nom : {erreur}", ancien.display());
            }
        }
    }
}

/// Les copies de la base de `base` : celles d'avant un changement de format, à côté d'elle, puis celles d'avant chaque mise
/// à jour (un dossier chacune). Sous les deux noms : une copie que le disque n'a pas laissé renommer en est encore une.
/// Une base écartée (`.autre-<n>`) n'en est pas une : ses conversations ne sont nulle part ailleurs.
pub fn copies(base: &Path) -> Vec<PathBuf> {
    let (Some(donnees), Some(nom)) = (base.parent(), base.file_name().and_then(|nom| nom.to_str())) else {
        return Vec::new();
    };
    let debuts = [format!("{nom}.format-"), avant(&format!("{nom}.format-"))];
    let dans = |dossier: &Path, debuts: &[String]| -> Vec<PathBuf> {
        let entrees = fs::read_dir(dossier).into_iter().flatten().flatten();
        entrees
            .filter(|entree| {
                let nom = entree.file_name().to_string_lossy().into_owned();
                debuts.iter().any(|debut| nom.starts_with(debut.as_str()))
            })
            .map(|entree| entree.path())
            .collect()
    };
    let mut copies = dans(donnees, &debuts);
    copies.extend(dans(&sauvegardes(donnees), &[AVANT.into()]));
    copies
}

/// Les copies et les journaux de ce dossier encore sous l'ancien nom. Le verrou garde le sien
/// (`axolithe_core::verrous`), et rien ne prend la place de ce qui est déjà là : le journal du jour, déjà ouvert sous le nom
/// d'aujourd'hui, garde celui d'avant à côté de lui.
fn a_renommer(dossier: &Path) -> Vec<(PathBuf, PathBuf)> {
    let (neuf, ancien) = ("axolithe.", avant("axolithe."));
    let entrees = fs::read_dir(dossier).into_iter().flatten().flatten();
    entrees
        .filter_map(|entree| {
            let nom = entree.file_name().to_string_lossy().into_owned();
            let reste = nom.strip_prefix(&ancien)?;
            let voulu = dossier.join(format!("{neuf}{reste}"));
            match reste.strip_suffix(".log") {
                Some(date) if voulu.exists() => Some((entree.path(), dossier.join(format!("{neuf}{date}.avant.log")))),
                Some(_) => Some((entree.path(), voulu)),
                None => reste.starts_with("sqlite").then(|| (entree.path(), voulu)),
            }
        })
        .filter(|(_, neuf)| !neuf.exists())
        .collect()
}

fn passer_la_base(donnees: &Path) -> io::Result<()> {
    let [neuve, ancienne] = des_deux(donnees, BASE);
    if !ancienne.is_file() {
        return Ok(());
    }
    if neuve.is_file() {
        // L'ancien programme a servi après le passage, ou deux dossiers n'en font plus qu'un : la base où l'on a travaillé en
        // dernier est la bonne, l'autre reste à côté, entière.
        let garder_la_neuve = dernier_travail(&neuve) >= dernier_travail(&ancienne);
        let ecartee = if garder_la_neuve { &ancienne } else { &neuve };
        let a_cote = libre(&neuve);
        tracing::warn!(
            "deux bases dans {} : l'une est gardée dans {}",
            donnees.display(),
            a_cote.display()
        );
        fermee(ecartee)?;
        fs::rename(ecartee, a_cote)?;
        if garder_la_neuve {
            return Ok(());
        }
    }
    fermee(&ancienne)?;
    fs::rename(&ancienne, &neuve)
}

/// Le journal de la base (`-wal`) versé dedans, puis retiré : un seul fichier à renommer.
fn fermee(base: &Path) -> io::Result<()> {
    let seule = || -> rusqlite::Result<String> {
        let connexion = Connection::open_with_flags(
            base,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        connexion.query_row("PRAGMA journal_mode = DELETE", [], |ligne| ligne.get(0))
    };
    seule().map_err(io::Error::other)?;
    // Un journal encore là n'a pas tout rendu : la base ne part pas sans lui.
    let mut journal = base.as_os_str().to_owned();
    journal.push("-wal");
    if Path::new(&journal).exists() {
        return Err(io::Error::other(format!("{} est encore là", base.display())));
    }
    Ok(())
}

/// Quand on a travaillé dans cette base pour la dernière fois ; rien dans une base vide ou illisible.
fn dernier_travail(base: &Path) -> Option<String> {
    let connexion = Connection::open_with_flags(
        base,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    connexion
        .query_row(
            "SELECT max(quand) FROM (SELECT max(modifie_le) AS quand FROM conversations \
             UNION ALL SELECT max(cree_le) FROM creations)",
            [],
            |ligne| ligne.get(0),
        )
        .ok()?
}

/// `<base>.autre-<n>`, le premier pas encore pris.
fn libre(base: &Path) -> PathBuf {
    let mut rang = 1;
    loop {
        let mut nom = base.as_os_str().to_owned();
        nom.push(format!(".autre-{rang}"));
        let chemin = PathBuf::from(nom);
        if !chemin.exists() {
            return chemin;
        }
        rang += 1;
    }
}

#[cfg(test)]
mod essais;
