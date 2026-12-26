//! Ce que l'installeur télécharge, dans les données comme Axolithe l'installe lui-même (mêmes pièces, mêmes
//! dossiers) : le bon build de llama.cpp (`engines/llama.cpp`, axolithe-models), FFmpeg (`engines/ffmpeg`,
//! axolithe-media), la dictée (son build et son modèle, axolithe-engines), Python et ses bibliothèques (`runtime/`,
//! axolithe-engines) là où la création locale est possible, et un LLM du catalogue conseillé (axolithe-models).
//! Chacun s'arrête par l'annulation donnée ; `avancee(reçus, total, ce qui se fait)`.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_engines::python::environnement::{Environnement, EtatPreparation, OptionsEnvironnement};
use axolithe_models::llama::{Builds, Systeme, VERSIONS};
use axolithe_models::visual_cpp::{Pas, VisualCpp};
use serde_json::Value;

/// Un pas de l'avancée : reçus, total (0 : inconnu), ce qui se fait.
pub type Avancee<'a> = &'a (dyn Fn(u64, u64, String) + Send + Sync);

pub fn dossier_llama(donnees: &Path) -> PathBuf {
    donnees.join("engines").join("llama.cpp")
}

pub fn dossier_ffmpeg(donnees: &Path) -> PathBuf {
    donnees.join("engines").join("ffmpeg")
}

/// Attend `travail` en disant son état toutes les `pas`, et l'arrête par `arreter` si l'annulation vient.
async fn suivre<T: Send + 'static>(
    travail: tokio::task::JoinHandle<T>,
    annulation: &Annulation,
    pas: Duration,
    mut dire: impl FnMut(),
    arreter: impl Fn(),
) -> Result<T, Probleme> {
    let mut arrete = false;
    while !travail.is_finished() {
        if annulation.est_annulee() && !arrete {
            arreter();
            arrete = true;
        }
        dire();
        tokio::time::sleep(pas).await;
    }
    let fini = travail.await.map_err(Probleme::interne)?;
    if annulation.est_annulee() {
        return Err(Probleme::new(Code::InstallationArretee));
    }
    Ok(fini)
}

/// Microsoft Visual C++, posé s'il manque (Windows demande l'accord).
pub async fn installer_visual_cpp(
    visual_cpp: &VisualCpp,
    annulation: &Annulation,
    avancee: Avancee<'_>,
) -> Result<(), Probleme> {
    let dire = |pas: Pas| match pas {
        Pas::Telechargement { recus, total } => avancee(recus, total, String::new()),
        Pas::Accord => avancee(0, 0, String::new()),
    };
    let fait = visual_cpp.assurer(annulation, &dire).await;
    if annulation.est_annulee() {
        return Err(Probleme::new(Code::InstallationArretee));
    }
    fait
}

/// llama.cpp : le build qui convient, téléchargé, vérifié, essayé. Rend son nom et le chemin de `llama-server`.
pub async fn installer_llama(
    donnees: &Path,
    visual_cpp: VisualCpp,
    annulation: &Annulation,
    avancee: Avancee<'_>,
) -> Result<(String, PathBuf), Probleme> {
    let builds = Builds::new(dossier_llama(donnees), VERSIONS.into(), Arc::new(Systeme));
    builds.poser_visual_cpp(visual_cpp);
    let travail = {
        let builds = builds.clone();
        tokio::spawn(async move { builds.installer("").await })
    };
    let installe = suivre(
        travail,
        annulation,
        Duration::from_millis(250),
        || {
            let etat = builds.etat();
            avancee(
                etat["received"].as_u64().unwrap_or(0),
                etat["total"].as_u64().unwrap_or(0),
                etat["step"].as_str().unwrap_or_default().to_string(),
            );
        },
        || builds.annuler(),
    )
    .await??;
    let chemin = installe.en_json()["enginePath"]
        .as_str()
        .map(PathBuf::from)
        .unwrap_or_default();
    Ok((installe.label, chemin))
}

/// FFmpeg, version et empreinte fixées par axolithe-media.
pub async fn installer_ffmpeg(
    donnees: &Path,
    annulation: &Annulation,
    avancee: Avancee<'_>,
) -> Result<String, Probleme> {
    axolithe_media::ffmpeg::installation::installer(&dossier_ffmpeg(donnees), annulation, |fait, total| {
        avancee(fait, total, String::new())
    })
    .await?;
    Ok(axolithe_media::ffmpeg::installation::source()
        .map(|s| s.version.to_string())
        .unwrap_or_default())
}

/// La dictée d'Axolithe (Qwen3-ASR et son build de llama.cpp), par la pièce qu'Axolithe utilise : le catalogue de la
/// version installée (`runner/downloads.json`), les fichiers dans `dictation` du dossier des modèles.
pub async fn installer_dictee(
    version: &Path,
    donnees: &Path,
    modeles: &Path,
    visual_cpp: VisualCpp,
    annulation: &Annulation,
    avancee: Avancee<'_>,
) -> Result<(), Probleme> {
    use axolithe_engines::dictee::{self, Dictee};
    let catalogue = Arc::new(axolithe_engines::telechargement::Catalogue::new(
        version.join("runner").join("downloads.json"),
    ));
    let modeles = modeles.to_path_buf();
    let builds = Builds::new(
        donnees.join("engines").join("dictation"),
        VERSIONS.into(),
        axolithe_engines::builds::processeur_seul(),
    );
    builds.poser_visual_cpp(visual_cpp);
    let dictee = Dictee::new(dictee::Options {
        modeles: Arc::new(move || modeles.clone()),
        modeles_d_avant: None,
        catalogue,
        builds_du_chat: dossier_llama(donnees),
        builds,
        noms: Arc::new(|| Box::pin(async { Vec::new() })),
        voisin: Arc::new(|| dictee::allure::Voisin::Aucun),
        cartes: None,
        moteur: axolithe_engines::llama::Moteur::new(axolithe_engines::llama::Options::systeme()),
        repos: dictee::REPOS,
        file: None,
    });
    if dictee.etat()["installed"] == true {
        return Ok(());
    }
    dictee.telecharger()?;
    loop {
        let etat = dictee.etat();
        let travail = &etat["job"];
        match travail["state"].as_str().unwrap_or_default() {
            "running" => avancee(
                travail["received"].as_u64().unwrap_or(0),
                travail["total"].as_u64().unwrap_or(0),
                travail["current"].as_str().unwrap_or_default().to_string(),
            ),
            "done" if etat["installed"] == true => return Ok(()),
            "cancelled" => return Err(Probleme::new(Code::InstallationArretee)),
            "error" => {
                return Err(Probleme::new(Code::InstallationElement)
                    .avec("raison", travail["error"].as_str().unwrap_or_default()));
            }
            _ => return Err(Probleme::new(Code::InstallationElement).avec("raison", "dictée incomplète")),
        }
        if annulation.est_annulee() {
            dictee.annuler();
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

/// Python et ses bibliothèques pour le moteur de la version `version_installee` (son `runner/`), dans `runtime/`
/// des données.
pub async fn preparer_python(
    version_installee: &Path,
    donnees: &Path,
    visual_cpp: VisualCpp,
    annulation: &Annulation,
    avancee: Avancee<'_>,
) -> Result<(), Probleme> {
    let mut options = OptionsEnvironnement::new(version_installee.to_path_buf(), donnees.join("runtime"));
    options.visual_cpp = visual_cpp;
    let environnement = Arc::new(Environnement::new(options));
    let travail = tokio::spawn(environnement.assurer(false));
    let mut arrete = false;
    // uv ne dit pas où il en est : la place prise sur le disque depuis le départ le dit pour lui. Elle ne recule jamais,
    // et n'atteint pas la fin d'elle-même.
    let total = axolithe_engines::python::environnement::place_prise(
        axolithe_engines::python::environnement::Systeme::courant().os,
    );
    let libre = || axolithe_core::disque::place(donnees).map_or(0, |place| place.libre);
    let (depart, mut pris) = (libre(), 0u64);
    while !travail.is_finished() {
        if annulation.est_annulee() && !arrete {
            environnement.annuler().await;
            arrete = true;
        }
        let statut = environnement.statut();
        if statut.state == EtatPreparation::Installing {
            pris = pris.max(depart.saturating_sub(libre())).min(total / 100 * 98);
            avancee(pris, total, statut.progress);
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    travail.await.map_err(Probleme::interne)??;
    if annulation.est_annulee() {
        return Err(Probleme::new(Code::InstallationArretee));
    }
    Ok(())
}

/// Un LLM du catalogue conseillé, téléchargé dans `LLMs/<dossier>` des modèles. Rend les chemins du modèle et de son
/// projecteur (vide sans lui).
pub async fn telecharger_conseil(
    modele: &Value,
    version: &Value,
    modeles: &Path,
    coffre: Arc<dyn axolithe_core::coffre::Coffre>,
    annulation: &Annulation,
    avancee: Avancee<'_>,
) -> Result<(PathBuf, PathBuf), Probleme> {
    use axolithe_models::conseil;
    use axolithe_models::telechargements::EtatTache;
    let (mut telechargements, workflow) = conseil::telechargement(modele, version, modeles, coffre)?;
    if let Some(faux) = axolithe_net::service::faux_fournisseur() {
        telechargements.hub = format!("{faux}/huggingface");
    }
    let telechargements = Arc::new(telechargements);
    telechargements.commencer(&workflow, true, false).await?;
    loop {
        let etat = telechargements.etat();
        match etat.state {
            EtatTache::Running => avancee(etat.received, etat.total, etat.current.clone()),
            EtatTache::Done => break,
            EtatTache::Cancelled => return Err(Probleme::new(Code::InstallationArretee)),
            EtatTache::Error | EtatTache::Idle => {
                return Err(Probleme::new(Code::InstallationElement).avec("raison", &etat.error));
            }
        }
        if annulation.est_annulee() {
            telechargements.arreter();
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let dossier = conseil::dossier(modeles, modele);
    let chemin = |role: &str| {
        conseil::fichiers_de(version)
            .into_iter()
            .find(|(r, _)| *r == role)
            .and_then(|(_, source)| source["path"].as_str())
            .and_then(|p| p.rsplit(['/', '\\']).next())
            .map(|nom| dossier.join(nom))
            .unwrap_or_default()
    };
    Ok((chemin("model"), chemin("projector")))
}
