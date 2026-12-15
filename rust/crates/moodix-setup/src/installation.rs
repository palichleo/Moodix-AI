//! Installer Moodix. Deux temps :
//!
//! 1. Le programme, tout ou rien : la version extraite à côté de ce qui est là (`versions/<v>.partie`, vérifiée
//!    fichier par fichier, puis renommée), le lanceur et l'installeur posés à la racine, les dossiers des données
//!    et des modèles, `installation.json`, la bascule (`actuelle.json`), le système (raccourcis, « Applications
//!    installées », `.desktop`). Un journal (`installation-en-cours.json`) dit à chaque pas ce qui a été créé :
//!    coupée à n'importe quel moment, l'installation se reprend (chaque pas se refait sans dommage) ou se défait ;
//!    ratée, elle est défaite aussitôt. Jamais un Moodix à moitié là.
//! 2. Ce qui s'ajoute et peut attendre : la reprise d'un ancien Moodix, le moteur du chat, FFmpeg, Python. Un échec
//!    ici n'enlève pas Moodix : il est dit, et Moodix le propose de nouveau à son premier lancement.

use std::fs;
use std::path::{Path, PathBuf};

use moodix_core::{Annulation, Code, Probleme};
use serde::{Deserialize, Serialize};

use crate::canal::Telechargeable;
use crate::disposition::{self, Actuelle, Disposition, Installation, Integration};
use crate::emplacements::Emplacements;
use crate::integration;
use crate::paquet;
use crate::reprise;
use crate::source::{self, SourcePaquet};
use crate::sur;
use crate::version::Version;

/// Ce que l'écran suit, ligne par ligne.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Travail {
    Programme,
    Reprise,
    MoteurChat,
    Ffmpeg,
    Python,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "etat", rename_all = "kebab-case")]
pub enum EtatTravail {
    Attente,
    EnCours {
        fait: u64,
        total: u64,
        detail: String,
    },
    Pret {
        detail: String,
    },
    /// Laissé au premier lancement (un choix, ou un échec qui n'arrête rien).
    PlusTard {
        detail: String,
    },
    /// Pas sur cette machine, avec la raison.
    Impossible {
        detail: String,
    },
    Echec {
        detail: String,
    },
}

/// Qui suit l'installation : l'écran ou le terminal.
pub trait Suivi: Send + Sync {
    fn dire(&self, travail: Travail, etat: EtatTravail);
    /// L'utilisateur a demandé l'arrêt.
    fn arrete(&self) -> bool;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum QuandPython {
    Maintenant,
    PlusTard,
}

/// Les choix de l'utilisateur.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choix {
    pub emplacements: Emplacements,
    pub bureau: bool,
    pub python: QuandPython,
    /// La création locale est possible ici (sinon, Python n'est pas installé).
    pub creation_possible: bool,
    /// Installer le moteur du chat et FFmpeg maintenant (les essais s'en passent).
    pub moteurs: bool,
    pub ancien: Option<PathBuf>,
    pub canal: String,
}

/// D'où vient le paquet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Provenance {
    Locale(SourcePaquet),
    Canal(Telechargeable),
}

/// Le journal d'une installation en cours : les choix, et ce qui a été créé.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Journal {
    pub choix: Choix,
    pub version: String,
    /// Une installation était déjà là (celle-ci ajoute une version) : elle n'est jamais retirée en défaisant.
    pub installation_existante: bool,
    pub programme_cree: bool,
    pub donnees_creees: bool,
    pub modeles_crees: bool,
    pub version_creee: bool,
    pub outils_poses: bool,
    /// `actuelle.json` avant la bascule (rien : pas encore d'installation).
    pub actuelle_avant: Option<Actuelle>,
    pub bascule_faite: bool,
    pub integration: Integration,
    /// Le paquet téléchargé, effacé une fois extrait.
    pub telecharge: Option<PathBuf>,
}

/// Ce qu'une installation a fait.
#[derive(Debug, Clone, Serialize)]
pub struct Faite {
    pub version: String,
    pub programme: PathBuf,
    pub reprise: Option<Vec<reprise::Ligne>>,
    pub travaux: Vec<(Travail, EtatTravail)>,
}

fn journal_de(disposition: &Disposition) -> PathBuf {
    disposition.racine.join(disposition::JOURNAL)
}

/// L'installation interrompue dans ce dossier, s'il y en a une.
pub fn interrompue(programme: &Path) -> Option<Journal> {
    disposition::lire_json(&journal_de(&Disposition::depuis_dossier(programme)))
}

fn existe(chemin: &Path) -> bool {
    fs::symlink_metadata(chemin).is_ok()
}

/// Crée `dossier` (et ses parents) ; vrai s'il n'existait pas. Refuse un dossier qui est un lien.
fn creer(dossier: &Path) -> Result<bool, Probleme> {
    let deja = sur::dossier_ordinaire(dossier)
        .map_err(|e| Probleme::new(Code::InstallationDossierRefuse).avec("raison", &e))?;
    if existe(dossier) && !deja {
        return Err(Probleme::new(Code::InstallationDossierRefuse)
            .avec("raison", format!("{} n’est pas un dossier", dossier.display())));
    }
    fs::create_dir_all(dossier).map_err(paquet::ecriture)?;
    Ok(!deja)
}

/// Copie un outil de la version (lanceur, installeur) à sa place : écrit à côté puis renommé. Sous Windows, un
/// programme qui tourne ne se remplace pas mais se renomme : l'ancien est mis de côté (`.ancien`), effacé la fois
/// suivante.
pub fn poser_outil(source: &Path, place: &Path) -> Result<(), Probleme> {
    if let Some(dossier) = place.parent() {
        fs::create_dir_all(dossier).map_err(paquet::ecriture)?;
    }
    let neuf = paquet::avec_suffixe(place, ".neuf");
    fs::copy(source, &neuf).map_err(paquet::ecriture)?;
    paquet::rendre_executable(&neuf, true).map_err(paquet::ecriture)?;
    let ancien = paquet::avec_suffixe(place, ".ancien");
    let _ = fs::remove_file(&ancien);
    if existe(place) && fs::rename(place, &ancien).is_err() {
        // Pas mis de côté : le remplacement direct dira pourquoi.
    }
    moodix_core::fichiers::renommer_avec_reessai(&neuf, place, moodix_core::fichiers::ESSAIS_LONGS)
        .map_err(paquet::ecriture)?;
    let _ = fs::remove_file(&ancien);
    Ok(())
}

/// La version du paquet face à ce qui est installé : jamais une plus ancienne par-dessus une plus récente.
fn verifier_version(disposition: &Disposition, version: &Version) -> Result<(), Probleme> {
    if let Some(actuelle) = disposition.actuelle()
        && let Some(installee) = Version::lire(&actuelle.version)
        && installee.plus_recente_que(version)
    {
        return Err(Probleme::new(Code::InstallationPlusRecente).avec("installee", installee));
    }
    Ok(())
}

/// La place sur le disque du programme.
fn verifier_place(dossier: &Path, faut: u64) -> Result<(), Probleme> {
    if let Some((libre, _)) = crate::machine::place_libre(dossier)
        && libre < faut
    {
        let disque = disque_de(dossier);
        return Err(Probleme::new(Code::InstallationPlaceManquante)
            .avec("disque", disque)
            .avec("libre", crate::taille_en_mots(libre))
            .avec("faut", crate::taille_en_mots(faut)));
    }
    Ok(())
}

/// « C: » sous Windows, « / » ailleurs.
pub fn disque_de(chemin: &Path) -> String {
    match chemin.components().next() {
        Some(std::path::Component::Prefix(prefixe)) => prefixe.as_os_str().to_string_lossy().into_owned(),
        Some(_) | None => "/".into(),
    }
}

const MARGE: u64 = 64 << 20;

/// Installe le programme (le premier temps). `journal` : celui d'une installation interrompue, à reprendre.
pub async fn installer_le_programme(
    choix: &Choix,
    provenance: &Provenance,
    suivi: &dyn Suivi,
) -> Result<(Disposition, Version), Probleme> {
    let e = &choix.emplacements;
    let disposition = Disposition::depuis_dossier(&e.programme);
    let chemin_journal = journal_de(&disposition);
    let mut journal = match disposition::lire_json::<Journal>(&chemin_journal) {
        Some(journal) => journal,
        None => Journal {
            choix: choix.clone(),
            version: String::new(),
            installation_existante: disposition.racine.join(disposition::INSTALLATION).is_file(),
            programme_cree: !existe(&e.programme),
            donnees_creees: !existe(&e.donnees),
            modeles_crees: !existe(&e.modeles),
            version_creee: false,
            outils_poses: false,
            actuelle_avant: disposition.actuelle(),
            bascule_faite: false,
            integration: Integration::default(),
            telecharge: None,
        },
    };
    let resultat = installer_avec_journal(choix, provenance, suivi, &disposition, &mut journal).await;
    match resultat {
        Ok(version) => {
            let _ = fs::remove_file(&chemin_journal);
            if let Some(telecharge) = &journal.telecharge {
                let _ = fs::remove_file(telecharge);
            }
            suivi.dire(
                Travail::Programme,
                EtatTravail::Pret {
                    detail: e.programme.display().to_string(),
                },
            );
            Ok((disposition, version))
        }
        Err(probleme) if probleme.code == Code::InstallationArretee || reseau(&probleme) => {
            // Arrêtée ou coupée par le réseau : le journal reste, l'installation se reprendra où elle en était.
            Err(probleme)
        }
        Err(probleme) => {
            let restes = defaire(&disposition, &journal);
            if !restes.is_empty() {
                tracing::warn!("installation défaite, des restes : {restes:?}");
            }
            Err(probleme)
        }
    }
}

/// Une coupure du réseau, un téléchargement à reprendre.
pub fn reseau(probleme: &Probleme) -> bool {
    matches!(
        probleme.code,
        Code::TelechargementCoupe | Code::TelechargementSourceRepond | Code::TelechargementArrete
    )
}

async fn installer_avec_journal(
    choix: &Choix,
    provenance: &Provenance,
    suivi: &dyn Suivi,
    disposition: &Disposition,
    journal: &mut Journal,
) -> Result<Version, Probleme> {
    let e = &choix.emplacements;
    let chemin_journal = journal_de(disposition);
    let ecrire_journal = |journal: &Journal| disposition::ecrire_json(&chemin_journal, journal);
    // La racine d'abord : le journal y vit.
    creer(&disposition.racine)?;
    ecrire_journal(journal)?;
    let arrete = || suivi.arrete();

    // Le paquet : porté, posé à côté, ou téléchargé (repris s'il a été coupé).
    let locale = match provenance {
        Provenance::Locale(source) => source.clone(),
        Provenance::Canal(paquet) => {
            verifier_place(&disposition.racine, paquet.taille.saturating_mul(3) + MARGE)?;
            let vers = disposition.versions().join(".telechargements").join(
                paquet
                    .adresse
                    .rsplit('/')
                    .next()
                    .filter(|n| sur::chemin_relatif(n).is_some())
                    .unwrap_or("paquet.zip"),
            );
            journal.telecharge = Some(vers.clone());
            ecrire_journal(journal)?;
            let annulation = Annulation::new();
            let surveille = {
                let annulation = annulation.clone();
                move |fait, total| {
                    suivi.dire(
                        Travail::Programme,
                        EtatTravail::EnCours {
                            fait,
                            total,
                            detail: "Téléchargement".into(),
                        },
                    );
                    if suivi.arrete() {
                        annulation.annuler();
                    }
                }
            };
            source::telecharger(paquet, &vers, &annulation, surveille)
                .await
                .map_err(|p| {
                    if suivi.arrete() {
                        Probleme::new(Code::InstallationArretee)
                    } else {
                        p
                    }
                })?;
            SourcePaquet::Fichier(vers)
        }
    };
    let mut paquet = locale.ouvrir()?;
    let manifeste = paquet.manifeste.clone();
    if !manifeste.pour_ce_systeme() {
        return Err(Probleme::new(Code::InstallationAutreSysteme)
            .avec("systeme", &manifeste.systeme)
            .avec("processeur", &manifeste.processeur));
    }
    let version = manifeste
        .version()
        .ok_or_else(|| Probleme::new(Code::PaquetInvalide).avec("raison", "version"))?;
    verifier_version(disposition, &version)?;
    journal.version = version.to_string();
    let dossier_version = disposition.version(&journal.version);
    if !journal.version_creee {
        journal.version_creee = !existe(&dossier_version);
    }
    ecrire_journal(journal)?;
    if journal.version_creee || !dossier_version.join(paquet::MANIFESTE).is_file() {
        verifier_place(&disposition.racine, manifeste.taille() + MARGE)?;
    }

    // La version, à côté : `.partie` tant qu'elle n'est pas entière et vérifiée.
    let partie = paquet::avec_suffixe(&dossier_version, ".partie");
    let cible = if existe(&dossier_version) {
        dossier_version.clone()
    } else {
        partie.clone()
    };
    sur::sans_lien_depuis(&disposition.racine, &cible).map_err(Probleme::interne)?;
    fs::create_dir_all(&cible).map_err(paquet::ecriture)?;
    let total = manifeste.taille();
    paquet.extraire(
        &cible,
        &Default::default(),
        |fait, _| {
            suivi.dire(
                Travail::Programme,
                EtatTravail::EnCours {
                    fait,
                    total,
                    detail: "Programme".into(),
                },
            )
        },
        &arrete,
    )?;
    if cible == partie {
        moodix_core::fichiers::renommer_avec_reessai(&partie, &dossier_version, moodix_core::fichiers::ESSAIS_LONGS)
            .map_err(paquet::ecriture)?;
    }

    // Le lanceur et l'installeur, à la racine.
    journal.outils_poses = true;
    ecrire_journal(journal)?;
    poser_outil(
        &dossier_version.join(disposition::outil_lanceur()),
        &disposition.lanceur(),
    )?;
    if dossier_version.join(disposition::outil_installeur()).is_file() {
        poser_outil(
            &dossier_version.join(disposition::outil_installeur()),
            &disposition.installeur(),
        )?;
    }

    // Les données et les modèles.
    creer(&e.donnees)?;
    creer(&e.modeles)?;

    let ecrire_installation = |integration: &Integration| {
        let deja = disposition.installation();
        disposition.ecrire_installation(&Installation {
            format: 1,
            canal: choix.canal.clone(),
            programme: e.programme.clone(),
            donnees: e.donnees.clone(),
            modeles: e.modeles.clone(),
            configuration: e.configuration_redirigee.then(|| e.configuration.clone()),
            // Créés par une installation d'avant, ils le restent.
            donnees_creees: journal.donnees_creees
                || deja
                    .as_ref()
                    .is_some_and(|d| d.donnees_creees && d.donnees == e.donnees),
            modeles_crees: journal.modeles_crees
                || deja.as_ref().is_some_and(|d| d.modeles_crees && d.modeles == e.modeles),
            integration: integration.clone(),
        })
    };
    ecrire_installation(&journal.integration)?;

    // La bascule.
    let precedente = journal
        .actuelle_avant
        .as_ref()
        .map(|a| a.version.clone())
        .filter(|v| *v != journal.version);
    disposition.basculer(&Actuelle {
        version: journal.version.clone(),
        precedente,
    })?;
    journal.bascule_faite = true;
    ecrire_journal(journal)?;

    // Le système.
    let mut integration = journal.integration.clone();
    let pose = integration::poser(
        &integration::APoser {
            emplacements: e,
            disposition,
            version: &journal.version,
            bureau: choix.bureau,
            taille: sur::taille(&e.programme),
        },
        &mut integration,
    );
    journal.integration = integration;
    ecrire_journal(journal)?;
    pose?;
    ecrire_installation(&journal.integration)?;
    effacer_anciennes_versions(disposition);
    Ok(version)
}

/// Défait ce que le journal dit avoir été créé, et seulement cela ; rend ce qui n'a pas pu l'être.
pub fn defaire(disposition: &Disposition, journal: &Journal) -> Vec<String> {
    let mut restes = integration::retirer(&journal.integration);
    let mut noter = |quoi: &Path, erreur: std::io::Error| restes.push(format!("{} : {erreur}", quoi.display()));
    if journal.bascule_faite {
        let remis = match &journal.actuelle_avant {
            Some(avant) => disposition
                .basculer(avant)
                .map_err(|p| std::io::Error::other(p.texte())),
            None => fs::remove_file(disposition.racine.join(disposition::ACTUELLE)),
        };
        if let Err(erreur) = remis {
            noter(&disposition.racine.join(disposition::ACTUELLE), erreur);
        }
    }
    if !journal.version.is_empty() && journal.version_creee {
        for dossier in [
            disposition.version(&journal.version),
            paquet::avec_suffixe(&disposition.version(&journal.version), ".partie"),
        ] {
            if let Err(erreur) = sur::effacer_dossier(&dossier) {
                noter(&dossier, erreur);
            }
        }
    }
    if let Some(telecharge) = &journal.telecharge {
        let _ = fs::remove_file(telecharge);
        let _ = fs::remove_file(paquet::avec_suffixe(telecharge, ".partie"));
    }
    let e = &journal.choix.emplacements;
    if !journal.installation_existante {
        if journal.outils_poses {
            for outil in [disposition.lanceur(), disposition.installeur()] {
                let _ = sur::retirer_fichier(&outil);
            }
        }
        let _ = fs::remove_file(disposition.racine.join(disposition::INSTALLATION));
        // Les données et les modèles créés ici, s'ils sont restés vides (rien n'a pu y être mis).
        if journal.modeles_crees {
            let _ = fs::remove_dir(&e.modeles);
        }
        if journal.donnees_creees {
            let _ = fs::remove_dir(&e.donnees);
        }
    }
    let _ = fs::remove_file(journal_de(disposition));
    if journal.programme_cree && !journal.installation_existante {
        let _ = fs::remove_dir(disposition.versions().join(".telechargements"));
        let _ = fs::remove_dir(disposition.versions());
        if cfg!(target_os = "macos") {
            if let Err(erreur) = sur::effacer_dossier(&e.programme) {
                noter(&e.programme, erreur);
            }
        } else if let Err(erreur) = fs::remove_dir(&disposition.racine)
            && erreur.kind() != std::io::ErrorKind::NotFound
        {
            noter(&disposition.racine, erreur);
        }
    }
    restes
}

/// Les versions qui ne servent plus : toutes sauf l'actuelle et la précédente (celle où revenir), et les restes
/// (`.partie`, outils mis de côté).
pub fn effacer_anciennes_versions(disposition: &Disposition) {
    let Some(actuelle) = disposition.actuelle() else { return };
    let gardees = [Some(actuelle.version.clone()), actuelle.precedente.clone()];
    let Ok(entrees) = fs::read_dir(disposition.versions()) else {
        return;
    };
    for entree in entrees.flatten() {
        let nom = entree.file_name().to_string_lossy().into_owned();
        if nom.starts_with('.') || gardees.iter().flatten().any(|g| *g == nom) {
            continue;
        }
        if (Version::lire(&nom).is_some() || nom.ends_with(".partie"))
            && let Err(erreur) = sur::effacer_dossier(&entree.path())
        {
            tracing::info!("{} gardée pour cette fois : {erreur}", entree.path().display());
        }
    }
    for outil in [disposition.lanceur(), disposition.installeur()] {
        let _ = fs::remove_file(paquet::avec_suffixe(&outil, ".ancien"));
    }
}

/// Le second temps : ce qui s'ajoute au programme. Rien ici n'enlève Moodix.
pub async fn completer(choix: &Choix, disposition: &Disposition, version: &Version, suivi: &dyn Suivi) -> Faite {
    let e = &choix.emplacements;
    let dossier_version = disposition.version(&version.to_string());
    let mut travaux = Vec::new();
    let dire = |travail, etat: EtatTravail, travaux: &mut Vec<(Travail, EtatTravail)>| {
        suivi.dire(travail, etat.clone());
        travaux.push((travail, etat));
    };
    let mut lignes = None;
    if let Some(ancien) = &choix.ancien {
        suivi.dire(
            Travail::Reprise,
            EtatTravail::EnCours {
                fait: 0,
                total: 0,
                detail: ancien.display().to_string(),
            },
        );
        let configuration = e.configuration_redirigee.then_some(e.configuration.as_path());
        let programme = dossier_version.join(disposition::nom_programme());
        let (ancien, donnees) = (ancien.clone(), e.donnees.clone());
        let configuration = configuration.map(Path::to_path_buf);
        let lu = tokio::task::spawn_blocking(move || {
            reprise::reprendre(&programme, &ancien, &donnees, configuration.as_deref())
        })
        .await
        .map_err(Probleme::interne)
        .and_then(|r| r);
        match lu {
            Ok(rapport) => {
                let clair = reprise::en_clair(&rapport);
                let detail = clair.first().map(|l| l.detail.clone()).unwrap_or_default();
                lignes = Some(clair);
                dire(Travail::Reprise, EtatTravail::Pret { detail }, &mut travaux);
            }
            Err(probleme) => dire(
                Travail::Reprise,
                EtatTravail::Echec {
                    detail: probleme.texte(),
                },
                &mut travaux,
            ),
        }
    }
    if choix.moteurs {
        let etat = match crate::moteurs::installer_llama(&e.donnees, |fait, total, detail| {
            suivi.dire(Travail::MoteurChat, EtatTravail::EnCours { fait, total, detail });
        })
        .await
        {
            Ok(build) => EtatTravail::Pret { detail: build },
            Err(probleme) => EtatTravail::PlusTard {
                detail: probleme.texte(),
            },
        };
        dire(Travail::MoteurChat, etat, &mut travaux);
        let annulation = Annulation::new();
        let etat = match crate::moteurs::installer_ffmpeg(&e.donnees, &annulation, |fait, total| {
            suivi.dire(
                Travail::Ffmpeg,
                EtatTravail::EnCours {
                    fait,
                    total,
                    detail: "FFmpeg".into(),
                },
            );
        })
        .await
        {
            Ok(version) => EtatTravail::Pret { detail: version },
            Err(probleme) => EtatTravail::PlusTard {
                detail: probleme.texte(),
            },
        };
        dire(Travail::Ffmpeg, etat, &mut travaux);
    } else {
        dire(
            Travail::MoteurChat,
            EtatTravail::PlusTard {
                detail: "Au premier lancement".into(),
            },
            &mut travaux,
        );
        dire(
            Travail::Ffmpeg,
            EtatTravail::PlusTard {
                detail: "Au premier lancement".into(),
            },
            &mut travaux,
        );
    }
    let etat = if !choix.creation_possible {
        EtatTravail::Impossible { detail: String::new() }
    } else if choix.python == QuandPython::PlusTard {
        EtatTravail::PlusTard {
            detail: "Au premier lancement".into(),
        }
    } else {
        match crate::moteurs::preparer_python(&dossier_version, &e.donnees, |detail| {
            suivi.dire(
                Travail::Python,
                EtatTravail::EnCours {
                    fait: 0,
                    total: 0,
                    detail,
                },
            );
        })
        .await
        {
            Ok(()) => EtatTravail::Pret { detail: String::new() },
            Err(probleme) => EtatTravail::PlusTard {
                detail: probleme.texte(),
            },
        }
    };
    dire(Travail::Python, etat, &mut travaux);
    Faite {
        version: version.to_string(),
        programme: e.programme.clone(),
        reprise: lignes,
        travaux,
    }
}

/// Annule une installation interrompue : défait ce que son journal dit.
pub fn annuler_interrompue(programme: &Path) -> Vec<String> {
    let disposition = Disposition::depuis_dossier(programme);
    match disposition::lire_json::<Journal>(&journal_de(&disposition)) {
        Some(journal) => defaire(&disposition, &journal),
        None => Vec::new(),
    }
}

#[cfg(test)]
mod essais;
