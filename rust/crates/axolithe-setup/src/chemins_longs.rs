//! Un dossier d'installation trop profond : Windows limite la longueur d'un chemin, et ce qu'on écrit sous le dossier
//! choisi est long (les bibliothèques de Python surtout). La limite se calcule : celle de Windows, moins le plus long chemin
//! que l'installation écrira sous chaque dossier.
//!
//! Ce que Python et les moteurs écrivent ne se sait qu'une fois leurs fichiers téléchargés : leurs plus longs chemins ont
//! été relevés sur une installation entière (tous les fichiers de `runtime` et de `engines`, triés par longueur). L'essai
//! d'ici échoue quand `runner/uv.lock` change de PyTorch : relever à nouveau.

use std::path::{Path, PathBuf};

use axolithe_models::conseil;

use crate::emplacements::Emplacements;
use crate::paquet::Manifeste;

/// Le plus long chemin que Windows ouvre, son zéro final compris (`MAX_PATH`). Le réglage « chemins longs » ne vaut pas
/// pour les bibliothèques que Python charge.
const WINDOWS: usize = 260;

/// Sous les données : Python et ses bibliothèques (la création sur cet ordinateur).
const PYTHON: &str = r"runtime\cache\uv\archive-v0\CTwR3W2PnxpwoVTc\torch-2.14.0+cu130.dist-info\licenses\third_party\flash-attention\third_party\aiter\3rdparty\composable_kernel\docs\LICENSE.rst";
/// Sous les données : les moteurs.
const MOTEURS: &str = r"engines\llama.cpp\b13368-cuda-13.5\llama-batched-bench-impl.dll";

fn longueur(chemin: &str) -> usize {
    chemin.encode_utf16().count()
}

/// Le plus long chemin que le modèle conseillé écrit sous les modèles, pendant son téléchargement.
fn des_modeles() -> usize {
    conseil::table()
        .iter()
        .flat_map(|modele| {
            let dossier = conseil::dossier(Path::new(""), modele);
            let dossier = longueur(&dossier.to_string_lossy());
            modele["variants"]
                .as_array()
                .into_iter()
                .flatten()
                .flat_map(conseil::fichiers_de)
                .filter_map(move |(_, source)| {
                    Some(dossier + 1 + longueur(source["path"].as_str()?) + ".download".len())
                })
        })
        .max()
        .unwrap_or(0)
}

/// Le plus long chemin du programme : la version extraite à côté (`versions\\<v>.partie`).
fn du_programme(paquet: Option<&Manifeste>) -> usize {
    let Some(paquet) = paquet else {
        return 0;
    };
    let dans_la_version = paquet.fichiers.iter().map(|f| longueur(&f.chemin)).max().unwrap_or(0);
    "versions\\".len() + longueur(&paquet.version) + ".partie\\".len() + dans_la_version
}

/// Le dossier choisi sous lequel un chemin de l'installation dépasserait ce que Windows ouvre ; le programme quand il le
/// contient, c'est lui qui a été choisi. `creation` : Python s'installe.
pub fn trop_profond(e: &Emplacements, creation: bool, paquet: Option<&Manifeste>) -> Option<PathBuf> {
    if !cfg!(windows) {
        return None;
    }
    let donnees = longueur(if creation { PYTHON } else { MOTEURS });
    [
        (&e.programme, du_programme(paquet)),
        (&e.donnees, donnees),
        (&e.modeles, des_modeles()),
    ]
    .into_iter()
    // Le dossier, la barre, ce qu'on y écrit, le zéro final.
    .find(|(dossier, dedans)| *dedans > 0 && longueur(&dossier.to_string_lossy()) + 1 + dedans + 1 > WINDOWS)
    .map(|(dossier, _)| {
        if dossier.starts_with(&e.programme) {
            e.programme.clone()
        } else {
            dossier.clone()
        }
    })
}

#[cfg(test)]
mod essais;
