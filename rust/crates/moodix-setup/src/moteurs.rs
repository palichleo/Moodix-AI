//! Les moteurs utiles à la machine, installés dans les données comme Moodix les installe lui-même (mêmes pièces,
//! mêmes dossiers) : le bon build de llama.cpp (`engines/llama.cpp`, moodix-models), FFmpeg (`engines/ffmpeg`,
//! moodix-media), Python et ses bibliothèques (`runtime/`, moodix-engines) là où la création locale est possible.
//! Un moteur qui ne s'installe pas n'arrête rien : Moodix le propose de nouveau à son premier lancement.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use moodix_core::{Annulation, Probleme};
use moodix_engines::python::environnement::{Environnement, EtatPreparation, OptionsEnvironnement};
use moodix_models::llama::{Builds, Systeme, VERSIONS};

/// Le build de llama.cpp choisi par l'installeur, pour que Moodix le prenne à son premier lancement (le réglage
/// `enginePath` est dans la base, que l'installeur ne touche pas).
pub const LLAMA_CHOISI: &str = "installeur.json";

pub fn dossier_llama(donnees: &Path) -> PathBuf {
    donnees.join("engines").join("llama.cpp")
}

pub fn dossier_ffmpeg(donnees: &Path) -> PathBuf {
    donnees.join("engines").join("ffmpeg")
}

/// llama.cpp : le build qui convient, téléchargé, vérifié, essayé ; `avancee(reçus, total, étape)`.
pub async fn installer_llama(donnees: &Path, mut avancee: impl FnMut(u64, u64, String)) -> Result<String, Probleme> {
    let builds = Builds::new(dossier_llama(donnees), VERSIONS.into(), Arc::new(Systeme));
    let travail = {
        let builds = builds.clone();
        tokio::spawn(async move { builds.installer("").await })
    };
    while !travail.is_finished() {
        let etat = builds.etat();
        let recus = etat["received"].as_u64().unwrap_or(0);
        let total = etat["total"].as_u64().unwrap_or(0);
        avancee(recus, total, etat["step"].as_str().unwrap_or_default().to_string());
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let installe = travail.await.map_err(Probleme::interne)??;
    crate::disposition::ecrire_json(&dossier_llama(donnees).join(LLAMA_CHOISI), &installe.en_json())?;
    Ok(installe.label)
}

/// FFmpeg, version et empreinte fixées par moodix-media ; `avancee(reçus, total)`.
pub async fn installer_ffmpeg(
    donnees: &Path,
    annulation: &Annulation,
    avancee: impl FnMut(u64, u64),
) -> Result<String, Probleme> {
    moodix_media::ffmpeg::installation::installer(&dossier_ffmpeg(donnees), annulation, avancee).await?;
    Ok(moodix_media::ffmpeg::installation::source()
        .map(|s| s.version.to_string())
        .unwrap_or_default())
}

/// Python et ses bibliothèques pour le moteur de la version `version_installee` (son `runner/`), dans `runtime/`
/// des données ; `avancee(texte)` dit où la préparation en est.
pub async fn preparer_python(
    version_installee: &Path,
    donnees: &Path,
    mut avancee: impl FnMut(String),
) -> Result<(), Probleme> {
    let environnement = Environnement::new(OptionsEnvironnement::new(
        version_installee.to_path_buf(),
        donnees.join("runtime"),
    ));
    let preparation = environnement.assurer(false);
    let travail = tokio::spawn(preparation);
    while !travail.is_finished() {
        let statut = environnement.statut();
        if statut.state == EtatPreparation::Installing {
            avancee(statut.progress);
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    travail.await.map_err(Probleme::interne)??;
    Ok(())
}
