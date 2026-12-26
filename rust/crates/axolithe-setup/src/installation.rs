//! Installer Axolithe. Deux temps :
//!
//! 1. Le programme, tout ou rien : la version extraite à côté de ce qui est là (`versions/<v>.partie`, vérifiée
//!    fichier par fichier, puis renommée), le lanceur et l'installeur posés à la racine, les dossiers des données
//!    et des modèles, `installation.json`, la bascule (`actuelle.json`), le système (raccourcis, « Applications
//!    installées », `.desktop`). Un journal (`installation-en-cours.json`) dit à chaque pas ce qui a été créé :
//!    coupée à n'importe quel moment, l'installation se reprend (chaque pas se refait sans dommage) ou se défait ;
//!    ratée, elle est défaite aussitôt. Jamais un Axolithe à moitié là.
//! 2. Ce qui s'ajoute (`parcours`) : la reprise d'une ancienne version (en Node), les moteurs, la dictée, Python, le modèle de chat.
//!    Un échec là n'enlève pas Axolithe et n'arrête pas les autres.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use serde::{Deserialize, Serialize};

use crate::canal::Telechargeable;
use crate::chemins_longs;
use crate::disposition::{self, Actuelle, Disposition, Installation, Integration};
use crate::emplacements::Emplacements;
use crate::integration;
use crate::paquet;
use crate::source::{self, SourcePaquet};
use crate::souvenirs;
use crate::sur;
use crate::verrou;
use crate::version::Version;

/// Ce que l'écran suit, ligne par ligne.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Travail {
    Programme,
    /// Microsoft Visual C++, seulement quand il manque : les moteurs ne s'ouvrent pas sans lui.
    VisualCpp,
    Reprise,
    Ffmpeg,
    MoteurChat,
    Dictee,
    Python,
    ModeleChat,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "etat", rename_all = "kebab-case")]
pub enum EtatTravail {
    EnCours { fait: u64, total: u64, detail: String },
    Pret { detail: String },
}

/// Qui suit l'installation : l'écran ou le terminal.
pub trait Suivi: Send + Sync {
    fn dire(&self, travail: Travail, etat: EtatTravail);
    /// L'utilisateur a demandé l'arrêt.
    fn arrete(&self) -> bool;
}

/// Les choix de l'utilisateur.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choix {
    pub emplacements: Emplacements,
    pub bureau: bool,
    /// La création locale est possible ici : Python et ses bibliothèques s'installent (sinon, jamais).
    pub creation_possible: bool,
    /// La dictée (Qwen3-ASR), cochée par défaut.
    pub dictee: bool,
    /// Installer les moteurs et ce qui se télécharge (les essais s'en passent).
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
    pub integration: Integration,
    /// Le paquet téléchargé, effacé une fois extrait.
    pub telecharge: Option<PathBuf>,
}

fn journal_de(disposition: &Disposition) -> PathBuf {
    disposition.racine.join(disposition::JOURNAL)
}

/// L'installation interrompue dans ce dossier, s'il y en a une.
pub fn interrompue(programme: &Path) -> Option<Journal> {
    disposition::lire_json(&journal_de(&Disposition::depuis_dossier(programme)))
}

impl Journal {
    /// La version a déjà pris la place de celle d'avant dans une installation qui était là : elle est installée. Axolithe a pu
    /// s'ouvrir depuis et changer le format de ses données, que celle d'avant ne lirait plus : rien ne se défait.
    fn posee(&self, disposition: &Disposition) -> bool {
        self.installation_existante && self.basculee(disposition)
    }

    /// Lu, jamais noté : le courant peut se couper entre la bascule et sa note.
    fn basculee(&self, disposition: &Disposition) -> bool {
        disposition.actuelle().is_some_and(|a| a.version == self.version)
    }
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
    mettre_en_place(&neuf, place).map_err(paquet::ecriture)
}

/// Le lanceur et l'installeur de `version` à la place de ceux de la racine, sous le nom qu'ils y ont ; le lanceur que
/// d'anciens raccourcis visent encore (`passage`) aussi. Un outil qui ne se pose pas laisse celui d'avant.
pub fn poser_les_outils(disposition: &Disposition, version: &str) {
    let version = disposition.version(version);
    let (lanceur, installeur) = (disposition.lanceur(), disposition.installeur());
    let [ancien, _] = disposition.anciennes_places();
    let garde = (ancien != lanceur && ancien.is_file()).then_some((disposition::outil_lanceur(), ancien));
    for (outil, place) in [
        (disposition::outil_lanceur(), lanceur),
        (disposition::outil_installeur(), installeur),
    ]
    .into_iter()
    .chain(garde)
    {
        if version.join(outil).is_file()
            && let Err(probleme) = poser_outil(&version.join(outil), &place)
        {
            tracing::warn!("{} : {probleme}", place.display());
        }
    }
}

/// `neuf` à la place de `place`, d'un seul geste s'il ne tourne pas. S'il ne se pose pas, celui d'avant y revient : c'est
/// lui que les raccourcis visent.
fn mettre_en_place(neuf: &Path, place: &Path) -> std::io::Result<()> {
    if fs::rename(neuf, place).is_ok() {
        return Ok(());
    }
    let ancien = paquet::avec_suffixe(place, ".ancien");
    let _ = fs::remove_file(&ancien);
    let de_cote = fs::rename(place, &ancien).is_ok();
    let pose = axolithe_core::fichiers::renommer_avec_reessai(neuf, place, axolithe_core::fichiers::ESSAIS_LONGS);
    let _ = match (&pose, de_cote) {
        (Err(_), true) => fs::rename(&ancien, place),
        (Ok(()), _) | (Err(_), false) => fs::remove_file(&ancien),
    };
    pose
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

/// La place d'un paquet à télécharger, puis à décompresser à côté de la version en place.
pub fn place_du_paquet(racine: &Path, paquet: &Telechargeable) -> Result<(), Probleme> {
    verifier_place(racine, paquet.taille.saturating_mul(3) + MARGE)
}

/// Installe le programme (le premier temps). `journal` : celui d'une installation interrompue, à reprendre.
pub async fn installer_le_programme(
    choix: &Choix,
    provenance: &Provenance,
    suivi: &dyn Suivi,
) -> Result<(Disposition, Version), Probleme> {
    let e = &choix.emplacements;
    let disposition = Disposition::depuis_dossier(&e.programme);
    // Une première installation seulement : celle qui est là s'est faite, elle se met à jour où elle est.
    if !disposition.racine.join(disposition::INSTALLATION).is_file() {
        let manifeste = match provenance {
            Provenance::Locale(paquet) => source::manifeste(paquet).ok(),
            Provenance::Canal(_) => None,
        };
        if chemins_longs::trop_profond(e, choix.creation_possible, manifeste.as_ref()).is_some() {
            return Err(Probleme::new(Code::InstallationCheminTropLong));
        }
    }
    let _verrou = verrou::ecrire_dans(&disposition.racine, Duration::ZERO)?;
    let chemin_journal = journal_de(&disposition);
    oublier_l_ailleurs(choix, &disposition);
    let commence = disposition::lire_json::<Journal>(&chemin_journal);
    let mut journal = match commence.filter(|journal| !journal.posee(&disposition)) {
        Some(journal) => journal,
        None => {
            // Un dossier créé par une installation d'avant, puis gardé par sa désinstallation, reste à Axolithe.
            let gardes = souvenirs::gardes(&e.configuration);
            let a_axolithe = |dossier: &Path| {
                gardes.as_ref().is_some_and(|g| {
                    (g.donnees_creees && g.donnees == dossier) || (g.modeles_crees && g.modeles == dossier)
                })
            };
            Journal {
                choix: choix.clone(),
                version: String::new(),
                installation_existante: disposition.racine.join(disposition::INSTALLATION).is_file(),
                programme_cree: !existe(&e.programme),
                donnees_creees: !existe(&e.donnees) || a_axolithe(&e.donnees),
                modeles_crees: !existe(&e.modeles) || a_axolithe(&e.modeles),
                version_creee: false,
                outils_poses: false,
                actuelle_avant: disposition.actuelle(),
                integration: Integration::default(),
                telecharge: None,
            }
        }
    };
    if !journal.installation_existante {
        souvenirs::commence(&e.configuration, &e.programme);
    }
    let resultat = installer_avec_journal(choix, provenance, suivi, &disposition, &mut journal).await;
    match resultat {
        Ok(version) => {
            let _ = fs::remove_file(&chemin_journal);
            souvenirs::fini(&e.configuration);
            souvenirs::reprises(&e.configuration);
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

/// Une première installation coupée, puis recommencée avec d'autres dossiers : ce que la première avait posé part, les
/// choix de maintenant commandent.
fn oublier_l_ailleurs(choix: &Choix, disposition: &Disposition) {
    let e = &choix.emplacements;
    if let Some(ailleurs) = souvenirs::commencee(&e.configuration).filter(|programme| *programme != e.programme) {
        annuler_interrompue(&ailleurs);
    }
    if let Some(journal) = disposition::lire_json::<Journal>(&journal_de(disposition))
        && !journal.installation_existante
        && journal.choix.emplacements != *e
    {
        let restes = defaire(disposition, &journal);
        if !restes.is_empty() {
            tracing::warn!("installation d'avant défaite, des restes : {restes:?}");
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
            place_du_paquet(&disposition.racine, paquet)?;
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
                            detail: String::new(),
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
    let dossier_version = disposition.version(&version.to_string());
    // Le journal d'une autre version, coupée : ce qu'elle avait créé ne dit rien de celle-ci.
    if !journal.version_creee || journal.version != version.to_string() {
        journal.version_creee = !existe(&dossier_version);
    }
    journal.version = version.to_string();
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
        |fait, _, chemin| {
            suivi.dire(
                Travail::Programme,
                EtatTravail::EnCours {
                    fait,
                    total,
                    detail: chemin.to_string(),
                },
            )
        },
        &arrete,
    )?;
    if cible == partie {
        axolithe_core::fichiers::renommer_avec_reessai(
            &partie,
            &dossier_version,
            axolithe_core::fichiers::ESSAIS_LONGS,
        )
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

    let deja = disposition.installation();
    // Posé par une version d'avant le changement de nom : rien n'y change tant que celle-ci n'a pas marché (`passage`).
    let d_avant = deja
        .as_ref()
        .map(|deja| deja.integration.clone())
        .filter(integration::d_avant);
    let ecrire_installation = |integration: &Integration| {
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
            ancienne: deja.as_ref().and_then(|deja| deja.ancienne.clone()),
        })
    };
    ecrire_installation(d_avant.as_ref().unwrap_or(&journal.integration))?;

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

    // Le système.
    if d_avant.is_some() {
        effacer_anciennes_versions(disposition);
        return Ok(version);
    }
    let mut integration = journal.integration.clone();
    let pose = integration::poser(
        &integration::APoser {
            emplacements: e,
            disposition,
            version: &journal.version,
            bureau: choix.bureau,
            taille: disposition.taille(),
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
    let mut restes = integration::retirer(&journal.integration, &journal.choix.emplacements.programme);
    let mut noter = |quoi: &Path, erreur: std::io::Error| restes.push(format!("{} : {erreur}", quoi.display()));
    if journal.basculee(disposition) {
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
            for outil in disposition.outils() {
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
    if !journal.installation_existante {
        souvenirs::fini(&e.configuration);
    }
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
    for outil in disposition.outils() {
        let _ = fs::remove_file(paquet::avec_suffixe(&outil, ".ancien"));
    }
}

/// Annule une installation interrompue : défait ce que son journal dit. Une mise à jour revient à la version d'avant ;
/// déjà en place, elle reste, et « Réparer » repose ce qui la suivait (les raccourcis).
pub fn annuler_interrompue(programme: &Path) -> Vec<String> {
    let disposition = Disposition::depuis_dossier(programme);
    match disposition::lire_json::<Journal>(&journal_de(&disposition)) {
        Some(journal) if journal.posee(&disposition) => {
            let _ = fs::remove_file(journal_de(&disposition));
            Vec::new()
        }
        Some(journal) => defaire(&disposition, &journal),
        None => Vec::new(),
    }
}

#[cfg(test)]
mod essais;
