//! Réparer et désinstaller.
//!
//! Réparer : chaque fichier de la version en place comparé au manifeste (taille, empreinte) ; ce qui manque ou a
//! changé est remis depuis le paquet de la même version ; le lanceur, l'installeur et le système sont reposés. Les
//! données ne sont pas touchées.
//!
//! Désinstaller : le programme et ce que l'installeur a posé dans le système. Les créations, les conversations et
//! les modèles seulement si une case est cochée exprès, et alors : un dossier que l'installeur a créé part en
//! entier ; un dossier choisi par l'utilisateur, jamais (seuls les fichiers d'Axolithe en sont retirés, pour les
//! données ; rien, pour les modèles). Jamais à travers un lien symbolique ou une jonction.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use axolithe_core::ancien_nom::{avant, commence_par};
use axolithe_core::fichiers::copies_laissees;
use axolithe_core::{Code, Probleme};
use serde::Serialize;

use crate::disposition::{self, Disposition, Installation};
use crate::installation::{self, Choix};
use crate::integration;
use crate::ouvert;
use crate::paquet::{self, Manifeste};
use crate::source::SourcePaquet;
use crate::souvenirs;
use crate::suite;
use crate::sur;
use crate::verrou;

#[derive(Debug, Clone, Serialize)]
pub struct Reparation {
    pub verifies: usize,
    /// Les fichiers remis.
    pub remis: Vec<String>,
}

/// Les fichiers abîmés de la version en place (rien à télécharger pour le savoir).
pub fn verifier(
    disposition: &Disposition,
    avancee: impl FnMut(u64, u64),
) -> Result<(String, Manifeste, BTreeSet<String>), Probleme> {
    let actuelle = disposition
        .actuelle()
        .ok_or_else(|| disposition::non_installe(&disposition.racine))?;
    let dossier = disposition.version(&actuelle.version);
    let manifeste: Manifeste = disposition::lire_json(&dossier.join(paquet::MANIFESTE))
        .ok_or_else(|| Probleme::new(Code::ReparationSansPaquet).avec("version", &actuelle.version))?;
    let abimes = paquet::fichiers_abimes(&dossier, &manifeste, avancee);
    Ok((actuelle.version, manifeste, abimes))
}

/// Répare avec `source`, le paquet de la même version (sinon refusé). Le manifeste du paquet fait foi (celui de la
/// version installée pourrait lui-même avoir été changé).
pub fn reparer(
    disposition: &Disposition,
    source: Option<&SourcePaquet>,
    mut avancee: impl FnMut(u64, u64),
) -> Result<Reparation, Probleme> {
    let _verrou = verrou::ecrire_dans(&disposition.racine, Duration::ZERO)?;
    let lu = verifier(disposition, &mut avancee);
    let version = disposition.actuelle().map(|a| a.version).unwrap_or_default();
    let dossier = disposition.version(&version);
    let mut paquet = match source.map(SourcePaquet::ouvrir).transpose()? {
        Some(paquet) if paquet.manifeste.version == version => Some(paquet),
        Some(_) | None => None,
    };
    let (verifies, sans_manifeste, abimes) = match (lu, &paquet) {
        (Ok((_, local, mut abimes)), paquet) => {
            if let Some(paquet) = paquet
                && paquet.manifeste != local
            {
                abimes.extend(paquet::fichiers_abimes(&dossier, &paquet.manifeste, |_, _| {}));
            }
            (local.fichiers.len(), false, abimes)
        }
        // Le manifeste lui-même a disparu : celui du paquet revient avec le reste.
        (Err(probleme), Some(paquet)) if probleme.code == Code::ReparationSansPaquet => (
            paquet.manifeste.fichiers.len(),
            true,
            paquet::fichiers_abimes(&dossier, &paquet.manifeste, |_, _| {}),
        ),
        (Err(probleme), _) => return Err(probleme),
    };
    let installation = disposition
        .installation()
        .ok_or_else(|| disposition::non_installe(&disposition.racine))?;
    if sans_manifeste || !abimes.is_empty() {
        let paquet = paquet
            .as_mut()
            .ok_or_else(|| Probleme::new(Code::ReparationSansPaquet).avec("version", &version))?;
        paquet.extraire(&dossier, &abimes, |fait, total, _| avancee(fait, total), &|| false)?;
    }
    installation::poser_outil(&dossier.join(disposition::outil_lanceur()), &disposition.lanceur())?;
    if dossier.join(disposition::outil_installeur()).is_file() {
        installation::poser_outil(
            &dossier.join(disposition::outil_installeur()),
            &disposition.installeur(),
        )?;
    }
    reposer_le_systeme(disposition, &installation, &version)?;
    Ok(Reparation {
        verifies,
        remis: abimes.into_iter().collect(),
    })
}

/// Les raccourcis, l'entrée du système, `dossiers.json` : reposés comme à l'installation (le Bureau s'il y était). Ceux
/// d'une version d'avant le changement de nom restent jusqu'au passage.
fn reposer_le_systeme(disposition: &Disposition, installation: &Installation, version: &str) -> Result<(), Probleme> {
    if integration::d_avant(&installation.integration) {
        return Ok(());
    }
    let emplacements = emplacements_de(installation);
    let mut integration = installation.integration.clone();
    integration::poser(
        &integration::APoser {
            emplacements: &emplacements,
            disposition,
            version,
            bureau: installation.integration.bureau.is_some(),
            taille: disposition.taille(),
        },
        &mut integration,
    )?;
    disposition.ecrire_installation(&Installation {
        integration,
        ..installation.clone()
    })
}

/// Les emplacements qu'une installation a pris : ceux qu'elle a notés, le reste du système (ou de la racine d'essai,
/// si sa configuration est à part).
pub fn emplacements_de(installation: &Installation) -> crate::emplacements::Emplacements {
    let integration = &installation.integration;
    let systeme = crate::emplacements::Emplacements::du_systeme();
    // Une installation d'essai : tout est dans sa racine, rien dans le système.
    let essai = installation
        .configuration
        .as_deref()
        .and_then(Path::parent)
        .map(crate::emplacements::Emplacements::rediriger);
    crate::emplacements::Emplacements {
        programme: installation.programme.clone(),
        donnees: installation.donnees.clone(),
        modeles: installation.modeles.clone(),
        configuration: integration
            .dossiers
            .as_deref()
            .and_then(Path::parent)
            .map(Path::to_path_buf)
            .or_else(|| installation.configuration.clone())
            .or_else(|| systeme.as_ref().map(|s| s.configuration.clone()))
            .unwrap_or_default(),
        configuration_redirigee: installation.configuration.is_some(),
        menu: integration
            .menu
            .as_deref()
            .and_then(Path::parent)
            .map(Path::to_path_buf)
            // Un raccourci qui n'a pas pu se poser se repose à sa place.
            .or_else(|| essai.as_ref().or(systeme.as_ref()).and_then(|s| s.menu.clone())),
        bureau: integration
            .bureau
            .as_deref()
            .and_then(Path::parent)
            .map(Path::to_path_buf)
            .or_else(|| essai.as_ref().or(systeme.as_ref()).and_then(|s| s.bureau.clone())),
        icones: integration
            .icone
            .as_deref()
            .and_then(Path::parent)
            .map(Path::to_path_buf),
        registre: integration.registre.clone(),
        // Une installation d'essai a ses fichiers de passage dans sa racine, comme le reste.
        temporaire: installation
            .configuration
            .as_deref()
            .and_then(Path::parent)
            .map_or_else(std::env::temp_dir, |racine| racine.join("Temp")),
    }
}

/// L'installeur posé dans l'installation, une fois sa copie de passage au travail : il vient de s'arrêter, Windows
/// le rend dans l'instant (quelques secondes au plus). Puis le dossier du programme, s'il est vide.
pub fn effacer_l_installeur(original: &Path) {
    for _ in 0..50 {
        match fs::remove_file(original) {
            Ok(()) => break,
            Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => break,
            Err(_) => std::thread::sleep(std::time::Duration::from_millis(100)),
        }
    }
    if let Some(dossier) = original.parent() {
        let _ = fs::remove_dir(dossier);
    }
}

/// Ce que l'écran de désinstallation montre : les tailles, et si chaque dossier peut être retiré.
#[derive(Debug, Clone, Serialize)]
pub struct AvantDesinstaller {
    pub version: String,
    pub programme: PathBuf,
    pub taille_programme: u64,
    pub donnees: PathBuf,
    pub taille_donnees: u64,
    pub modeles: PathBuf,
    pub taille_modeles: u64,
    /// Les modèles sont dans un dossier choisi par l'utilisateur : jamais effacé.
    pub modeles_a_vous: bool,
}

pub fn avant_desinstaller(disposition: &Disposition) -> Result<AvantDesinstaller, Probleme> {
    let installation = disposition
        .installation()
        .ok_or_else(|| disposition::non_installe(&disposition.racine))?;
    let version = disposition.actuelle().map(|a| a.version).unwrap_or_default();
    let modeles_dedans = installation.modeles.starts_with(&installation.donnees);
    let taille_modeles = sur::taille(&installation.modeles);
    let taille_donnees =
        sur::taille(&installation.donnees).saturating_sub(if modeles_dedans { taille_modeles } else { 0 });
    Ok(AvantDesinstaller {
        version,
        taille_programme: disposition.taille(),
        programme: installation.programme,
        donnees: installation.donnees,
        taille_donnees,
        modeles: installation.modeles,
        taille_modeles,
        modeles_a_vous: !installation.modeles_crees,
    })
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Desinstallation {
    pub retires: Vec<PathBuf>,
    /// Ce qui n'a pas pu l'être, une phrase par chose.
    pub restes: Vec<String>,
}

/// Ce qui part de `dossier` quand `garde`, rangé dedans, doit rester.
fn autour(dossier: &Path, garde: &Path) -> Vec<PathBuf> {
    if dossier == garde {
        return Vec::new();
    }
    if !garde.starts_with(dossier) {
        return vec![dossier.to_path_buf()];
    }
    let Ok(entrees) = fs::read_dir(dossier) else {
        return Vec::new();
    };
    entrees.flatten().flat_map(|e| autour(&e.path(), garde)).collect()
}

/// Ce qu'Axolithe écrit dans ses données, sous les deux noms.
fn entrees_des_donnees() -> Vec<String> {
    let entrees = axolithe_core::chemins::ENTREES_DES_DONNEES.iter();
    entrees
        .flat_map(|nom| {
            let ancien = avant(nom);
            [Some(nom.to_string()), Some(ancien).filter(|ancien| ancien != nom)]
        })
        .flatten()
        .collect()
}

/// Ce que l'installeur a mis dans le dossier du programme, sans l'installeur qui tourne.
fn pieces_du_programme(disposition: &Disposition) -> Vec<PathBuf> {
    let racine = &disposition.racine;
    let outils = disposition.outils();
    let mut pieces = vec![
        disposition.versions(),
        racine.join(disposition::ACTUELLE),
        racine.join(disposition::INSTALLATION),
        racine.join(disposition::JOURNAL),
        racine.join(suite::SUITE),
        racine.join("lanceur.log"),
    ];
    // Ce qu'une mise à jour ou une réparation a mis de côté en remplaçant un programme qui tournait.
    pieces.extend(outils.iter().map(|outil| paquet::avec_suffixe(outil, ".ancien")));
    let tourne = disposition.installeur();
    pieces.extend(outils.into_iter().filter(|outil| *outil != tourne));
    pieces
}

/// Désinstalle. `donnees`, `modeles` : les deux cases, décochées par défaut.
pub fn desinstaller(disposition: &Disposition, donnees: bool, modeles: bool) -> Result<Desinstallation, Probleme> {
    desinstaller_en_disant(disposition, donnees, modeles, |_, _| {})
}

/// La même, qui dit où elle en est : `avancee(ce qui est parti, ce qui doit partir)`, un dossier ou un fichier à la fois.
pub fn desinstaller_en_disant(
    disposition: &Disposition,
    donnees: bool,
    modeles: bool,
    avancee: impl Fn(u64, u64),
) -> Result<Desinstallation, Probleme> {
    let installation = disposition
        .installation()
        .ok_or_else(|| disposition::non_installe(&disposition.racine))?;
    if ouvert::port(&installation.donnees).is_some() {
        return Err(Probleme::new(Code::InstallationAxolitheOuvert));
    }
    let _verrou = verrou::ecrire_dans(&disposition.racine, Duration::ZERO)?;
    let configuration = emplacements_de(&installation).configuration;
    let mut fait = Desinstallation {
        restes: integration::retirer(&installation.integration, &installation.programme),
        ..Desinstallation::default()
    };
    // Un passage d'un nom à l'autre, resté en chemin.
    if let Some(ancienne) = &installation.ancienne {
        fait.restes
            .extend(integration::retirer(ancienne, &installation.programme));
    }
    let (entrees, pieces) = (entrees_des_donnees(), pieces_du_programme(disposition));
    // Les modèles d'abord (ils peuvent être dans les données, et l'inverse) : seulement cochés, et créés par l'installeur.
    let modeles_partent = match (modeles && installation.modeles_crees, donnees) {
        (false, _) => Vec::new(),
        (true, true) => vec![installation.modeles.clone()],
        (true, false) => autour(&installation.modeles, &installation.donnees),
    };
    let a_faire = modeles_partent.len() + if donnees { entrees.len() } else { 0 } + pieces.len();
    let faits = std::cell::Cell::new(0);
    let avancer = || {
        faits.set((faits.get() + 1).min(a_faire));
        avancee(faits.get() as u64, a_faire as u64);
    };
    avancee(0, a_faire as u64);
    let retirer = |chemin: &Path, fait: &mut Desinstallation| match sur::effacer_dossier(chemin).and_then(|_| {
        if chemin.is_file() {
            sur::retirer_fichier(chemin)
        } else {
            Ok(())
        }
    }) {
        Ok(()) => fait.retires.push(chemin.to_path_buf()),
        Err(erreur) => fait.restes.push(format!("{} : {erreur}", chemin.display())),
    };
    // Avec ce qu'une écriture coupée a laissé à côté de lui.
    let retirer_s_il_est_la = |chemin: &Path, fait: &mut Desinstallation| {
        for copie in copies_laissees(chemin) {
            retirer(&copie, fait);
        }
        if fs::symlink_metadata(chemin).is_ok() {
            retirer(chemin, fait);
        }
    };
    for chemin in modeles_partent {
        retirer(&chemin, &mut fait);
        avancer();
    }
    if donnees {
        let garder_modeles = installation.modeles.starts_with(&installation.donnees) && installation.modeles.exists();
        for nom in entrees {
            avancer();
            let chemin = installation.donnees.join(nom);
            if garder_modeles && installation.modeles.starts_with(&chemin) {
                continue;
            }
            retirer_s_il_est_la(&chemin, &mut fait);
        }
        // Les copies de la base : avant un changement de format, ou mise de côté parce qu'une autre était là.
        if let Ok(entrees) = fs::read_dir(&installation.donnees) {
            for entree in entrees.flatten() {
                let nom = entree.file_name().to_string_lossy().into_owned();
                if commence_par(&nom, "axolithe.sqlite.") {
                    retirer(&entree.path(), &mut fait);
                }
            }
        }
        // Un dossier créé par l'installeur, s'il ne reste rien d'autre (ce que l'utilisateur y a mis reste).
        if installation.donnees_creees {
            let _ = fs::remove_dir(&installation.donnees);
        }
    }
    // Le programme : la racine si l'installeur l'a créée (toujours un dossier « Axolithe » à lui), sinon ce qu'il y a mis.
    let racine = &disposition.racine;
    let installeur = disposition.installeur();
    for chemin in pieces {
        retirer_s_il_est_la(&chemin, &mut fait);
        avancer();
    }
    // L'installeur qui tourne ne s'efface pas lui-même sous Windows : il est effacé par sa copie (voir le programme).
    if fs::symlink_metadata(&installeur).is_ok() {
        retirer(&installeur, &mut fait);
    }
    let dossier_vu = &installation.programme;
    if cfg!(target_os = "macos") {
        retirer(dossier_vu, &mut fait);
    } else if fs::remove_dir(racine).is_ok() {
        fait.retires.push(racine.clone());
    }
    // Ce qui reste à l'utilisateur, pour qu'une réinstallation le retrouve toute seule.
    souvenirs::garder(&configuration, &installation);
    Ok(fait)
}

/// Une mise à jour coupée au milieu (l'installeur fermé pendant « Mise à jour… ») : son journal
/// (`installation-en-cours.json`, écrit au début, retiré à la fin) dans une installation qui est là. L'installeur rouvert
/// ouvre alors sur l'installation existante, jamais sur une première installation. Rien pour une première installation
/// coupée : elle se reprend par « Installer ».
pub fn mise_a_jour_a_finir(disposition: &Disposition) -> Option<installation::Journal> {
    disposition.actuelle()?;
    disposition.installation()?;
    disposition::lire_json::<installation::Journal>(&disposition.racine.join(disposition::JOURNAL))
        .filter(|journal| journal.installation_existante)
}

/// Le paquet qui finit la mise à jour coupée `journal` : celui de sa version (l'installeur qui la faisait, relancé).
pub fn paquet_pour_finir(journal: &installation::Journal, locale: Option<SourcePaquet>) -> Option<SourcePaquet> {
    let locale = locale?;
    let manifeste = crate::source::manifeste(&locale).ok()?;
    (!journal.version.is_empty() && manifeste.version == journal.version).then_some(locale)
}

/// Une réinstallation : les choix d'une installation existante, pour la refaire par-dessus (réparer avec un
/// paquet plus récent).
pub fn choix_de(installation: &Installation) -> Choix {
    Choix {
        emplacements: emplacements_de(installation),
        bureau: installation.integration.bureau.is_some(),
        creation_possible: false,
        dictee: false,
        moteurs: false,
        ancien: None,
        canal: installation.canal.clone(),
    }
}

/// Le suivi d'une mise à jour faite d'un paquet déjà là : quelques secondes, une avancée à dire, rien à arrêter.
struct SuiviSimple<F>(F);

impl<F: Fn(u64, u64) + Send + Sync> installation::Suivi for SuiviSimple<F> {
    fn dire(&self, _: installation::Travail, etat: installation::EtatTravail) {
        if let installation::EtatTravail::EnCours { fait, total, .. } = etat {
            (self.0)(fait, total);
        }
    }
    fn arrete(&self) -> bool {
        false
    }
}

/// Pose la version de ce paquet par-dessus l'installation : ses dossiers, ses raccourcis et ses données gardés, la base
/// copiée d'abord (comme par une mise à jour lancée d'Axolithe). La version d'avant reste, pour y revenir ; celles
/// d'avant elle s'en vont. `avancee(octets écrits, total)`.
pub async fn mettre_a_jour(
    disposition: &Disposition,
    paquet: SourcePaquet,
    avancee: impl Fn(u64, u64) + Send + Sync,
) -> Result<String, Probleme> {
    let installation = disposition
        .installation()
        .ok_or_else(|| disposition::non_installe(&disposition.racine))?;
    let version = crate::source::manifeste(&paquet)?.version;
    crate::mise_a_jour::sauvegarder_la_base(&installation.donnees, &version)?;
    let provenance = installation::Provenance::Locale(paquet);
    let (_, version) =
        installation::installer_le_programme(&choix_de(&installation), &provenance, &SuiviSimple(avancee)).await?;
    installation::effacer_anciennes_versions(disposition);
    crate::mise_a_jour::a_confirmer(disposition, &installation)?;
    Ok(version.to_string())
}

#[cfg(test)]
mod essais;
