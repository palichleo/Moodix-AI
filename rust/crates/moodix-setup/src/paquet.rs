//! Le paquet d'une version de Moodix pour un système : une archive ZIP avec, à sa racine, `manifeste.json` (la
//! version, le système, chaque fichier avec sa taille et son empreinte SHA-256) et les fichiers de la version :
//! le programme `moodix`, sa page `public/`, le moteur `runner/`, le lanceur et l'installeur (`outils/`).
//!
//! Rien n'est écrit qui ne soit dans le manifeste ; chaque fichier est vérifié en même temps qu'il est écrit. Une
//! extraction coupée se reprend : un fichier déjà là, de la bonne taille et de la bonne empreinte, est gardé.

use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Seek, Write};
use std::path::{Path, PathBuf};

use moodix_core::{Code, Probleme};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::sur;
use crate::version::Version;

/// Le nom du manifeste, à la racine du paquet et de chaque version installée.
pub const MANIFESTE: &str = "manifeste.json";
/// Le format du manifeste que ce programme lit.
pub const FORMAT: u32 = 1;
const FICHIER_MAX: u64 = 1 << 30;
const TOTAL_MAX: u64 = 8 << 30;
const FICHIERS_MAX: usize = 50_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fichier {
    pub chemin: String,
    pub taille: u64,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub executable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifeste {
    pub format: u32,
    pub version: String,
    /// `windows`, `linux`, `macos` (`std::env::consts::OS`).
    pub systeme: String,
    /// `x86_64`, `aarch64` (`std::env::consts::ARCH`).
    pub processeur: String,
    pub fichiers: Vec<Fichier>,
}

impl Manifeste {
    pub fn version(&self) -> Option<Version> {
        Version::lire(&self.version)
    }

    pub fn taille(&self) -> u64 {
        self.fichiers.iter().map(|f| f.taille).sum()
    }

    /// Le manifeste se tient : son format, sa version, des chemins sûrs et uniques (sans tenir compte de la
    /// casse : Windows et Mac n'en font pas), des empreintes de la bonne forme, des tailles bornées.
    pub fn verifier(&self) -> Result<(), Probleme> {
        let invalide = |raison: &str| Probleme::new(Code::PaquetInvalide).avec("raison", raison);
        if self.format != FORMAT {
            return Err(invalide("format inconnu"));
        }
        if self.version().is_none() {
            return Err(invalide("version"));
        }
        if self.fichiers.is_empty() || self.fichiers.len() > FICHIERS_MAX {
            return Err(invalide("nombre de fichiers"));
        }
        let mut vus = BTreeSet::new();
        let mut total = 0u64;
        for fichier in &self.fichiers {
            if sur::chemin_relatif(&fichier.chemin).is_none() || fichier.chemin == MANIFESTE {
                return Err(invalide("chemin").avec("chemin", &fichier.chemin));
            }
            if !vus.insert(fichier.chemin.to_lowercase()) {
                return Err(invalide("chemin en double").avec("chemin", &fichier.chemin));
            }
            let empreinte =
                fichier.sha256.len() == 64 && fichier.sha256.bytes().all(|o| matches!(o, b'0'..=b'9' | b'a'..=b'f'));
            if !empreinte || fichier.taille > FICHIER_MAX {
                return Err(invalide("fichier").avec("chemin", &fichier.chemin));
            }
            total += fichier.taille;
        }
        // Un fichier ne peut pas être aussi un dossier d'un autre (`a` et `a/b`).
        for fichier in &self.fichiers {
            let prefixe = format!("{}/", fichier.chemin.to_lowercase());
            if vus
                .range(prefixe.clone()..)
                .next()
                .is_some_and(|suivant| suivant.starts_with(&prefixe))
            {
                return Err(invalide("chemin").avec("chemin", &fichier.chemin));
            }
        }
        if total > TOTAL_MAX {
            return Err(invalide("taille"));
        }
        Ok(())
    }

    /// Le paquet convient à ce système.
    pub fn pour_ce_systeme(&self) -> bool {
        self.systeme == std::env::consts::OS && self.processeur == std::env::consts::ARCH
    }
}

pub fn lire_manifeste(octets: &[u8]) -> Result<Manifeste, Probleme> {
    let manifeste: Manifeste = serde_json::from_slice(octets).map_err(|erreur| {
        Probleme::new(Code::PaquetInvalide)
            .avec("raison", "manifeste illisible")
            .cause(erreur)
    })?;
    manifeste.verifier()?;
    Ok(manifeste)
}

/// L'empreinte d'un fichier en hexadécimal, et sa taille.
pub fn empreinte(chemin: &Path) -> io::Result<(String, u64)> {
    let mut lecteur = BufReader::with_capacity(1 << 20, File::open(chemin)?);
    let mut hachage = Sha256::new();
    let mut tampon = vec![0u8; 1 << 20];
    let mut taille = 0u64;
    loop {
        let lu = lecteur.read(&mut tampon)?;
        if lu == 0 {
            break;
        }
        hachage.update(&tampon[..lu]);
        taille += lu as u64;
    }
    Ok((hex::encode(hachage.finalize()), taille))
}

/// Ce qu'on lit d'un paquet : un fichier, ou la fin de l'installeur complet qui le porte.
pub trait Source: Read + Seek {}
impl<T: Read + Seek> Source for T {}

/// Un paquet ouvert : son manifeste lu et vérifié.
pub struct Paquet<R: Source> {
    archive: zip::ZipArchive<R>,
    pub manifeste: Manifeste,
}

fn illisible(erreur: impl std::fmt::Display) -> Probleme {
    Probleme::new(Code::PaquetInvalide)
        .avec("raison", "archive illisible")
        .cause(erreur)
}

impl Paquet<BufReader<File>> {
    pub fn ouvrir(chemin: &Path) -> Result<Self, Probleme> {
        let fichier = File::open(chemin).map_err(illisible)?;
        Paquet::lire(BufReader::new(fichier))
    }
}

impl<R: Source> Paquet<R> {
    pub fn lire(source: R) -> Result<Self, Probleme> {
        let mut archive = zip::ZipArchive::new(source).map_err(illisible)?;
        let mut octets = Vec::new();
        {
            let entree = archive.by_name(MANIFESTE).map_err(illisible)?;
            if entree.size() > 16 << 20 {
                return Err(Probleme::new(Code::PaquetInvalide).avec("raison", "manifeste trop gros"));
            }
            entree.take(16 << 20).read_to_end(&mut octets).map_err(illisible)?;
        }
        let manifeste = lire_manifeste(&octets)?;
        // Rien dans l'archive qui ne soit dans le manifeste (sauf les dossiers).
        let connus: BTreeSet<&str> = manifeste.fichiers.iter().map(|f| f.chemin.as_str()).collect();
        for nom in archive.file_names() {
            let nom = nom.map_err(illisible)?;
            if nom != MANIFESTE && !nom.ends_with('/') && !connus.contains(nom.as_ref()) {
                return Err(Probleme::new(Code::PaquetInvalide)
                    .avec("raison", "fichier hors du manifeste")
                    .avec("chemin", &nom));
            }
        }
        Ok(Paquet { archive, manifeste })
    }

    /// Écrit dans `dossier` les fichiers nommés (tous si `seulement` est vide), chacun vérifié en même temps
    /// qu'il s'écrit : écrit à côté (`.partie`), puis mis à sa place. Un fichier déjà là et juste est gardé.
    /// `avancee(octets écrits ou gardés, total, fichier)`. Écrit aussi le manifeste, en dernier.
    pub fn extraire(
        &mut self,
        dossier: &Path,
        seulement: &BTreeSet<String>,
        mut avancee: impl FnMut(u64, u64, &str),
        arreter: &dyn Fn() -> bool,
    ) -> Result<(), Probleme> {
        let fichiers: Vec<Fichier> = self
            .manifeste
            .fichiers
            .iter()
            .filter(|f| seulement.is_empty() || seulement.contains(&f.chemin))
            .cloned()
            .collect();
        let total: u64 = fichiers.iter().map(|f| f.taille).sum();
        let mut fait = 0u64;
        for fichier in &fichiers {
            if arreter() {
                return Err(Probleme::new(Code::InstallationArretee));
            }
            let cible = sur::sous(dossier, &fichier.chemin)
                .ok_or_else(|| Probleme::new(Code::PaquetInvalide).avec("raison", "chemin"))?;
            sur::sans_lien_depuis(dossier, &cible).map_err(Probleme::interne)?;
            if deja_juste(&cible, fichier) {
                fait += fichier.taille;
                avancee(fait, total, &fichier.chemin);
                continue;
            }
            if let Some(parent) = cible.parent() {
                fs::create_dir_all(parent).map_err(ecriture)?;
            }
            let mut entree = self.archive.by_name(&fichier.chemin).map_err(illisible)?;
            if entree.size() != fichier.taille {
                return Err(Probleme::new(Code::PaquetInvalide)
                    .avec("raison", "taille")
                    .avec("chemin", &fichier.chemin));
            }
            let partie = avec_suffixe(&cible, ".partie");
            let resultat = (|| {
                let mut sortie = File::create(&partie).map_err(ecriture)?;
                let mut hachage = Sha256::new();
                let mut tampon = vec![0u8; 1 << 20];
                let mut ecrits = 0u64;
                loop {
                    let lu = entree.read(&mut tampon).map_err(illisible)?;
                    if lu == 0 {
                        break;
                    }
                    ecrits += lu as u64;
                    if ecrits > fichier.taille {
                        return Err(Probleme::new(Code::PaquetInvalide)
                            .avec("raison", "taille")
                            .avec("chemin", &fichier.chemin));
                    }
                    hachage.update(&tampon[..lu]);
                    sortie.write_all(&tampon[..lu]).map_err(ecriture)?;
                    avancee(fait + ecrits, total, &fichier.chemin);
                }
                sortie.sync_all().map_err(ecriture)?;
                if ecrits != fichier.taille || hex::encode(hachage.finalize()) != fichier.sha256 {
                    return Err(Probleme::new(Code::PaquetInvalide)
                        .avec("raison", "empreinte")
                        .avec("chemin", &fichier.chemin));
                }
                Ok(())
            })();
            if let Err(probleme) = resultat {
                let _ = fs::remove_file(&partie);
                return Err(probleme);
            }
            rendre_executable(&partie, fichier.executable).map_err(ecriture)?;
            moodix_core::fichiers::renommer_avec_reessai(&partie, &cible, moodix_core::fichiers::ESSAIS_LONGS)
                .map_err(ecriture)?;
            fait += fichier.taille;
            avancee(fait, total, &fichier.chemin);
        }
        let texte = serde_json::to_vec_pretty(&self.manifeste).map_err(Probleme::interne)?;
        moodix_core::fichiers::ecrire_entier(&dossier.join(MANIFESTE), &texte).map_err(ecriture)?;
        Ok(())
    }
}

fn deja_juste(cible: &Path, fichier: &Fichier) -> bool {
    fs::symlink_metadata(cible)
        .is_ok_and(|info| info.is_file() && !sur::est_un_lien(&info) && info.len() == fichier.taille)
        && empreinte(cible).is_ok_and(|(sha, _)| sha == fichier.sha256)
}

/// Une écriture refusée : le disque plein, et un fichier tenu par un autre (un antivirus, le plus souvent), sont dits
/// comme tels.
pub fn ecriture(erreur: io::Error) -> Probleme {
    if erreur.kind() == io::ErrorKind::StorageFull || matches!(erreur.raw_os_error(), Some(112 | 39 | 28)) {
        Probleme::new(Code::InstallationDisquePlein).cause(erreur)
    } else if cfg!(windows) && matches!(erreur.raw_os_error(), Some(5 | 32 | 33 | 225 | 1224)) {
        // Accès refusé, fichier ouvert ou verrouillé ailleurs, mis en quarantaine, lu par un autre.
        Probleme::new(Code::InstallationFichierTenu).cause(erreur)
    } else {
        Probleme::new(Code::InstallationEcriture)
            .avec("raison", &erreur)
            .cause(erreur)
    }
}

pub fn avec_suffixe(chemin: &Path, suffixe: &str) -> PathBuf {
    let mut nom = chemin.as_os_str().to_owned();
    nom.push(suffixe);
    PathBuf::from(nom)
}

#[cfg(unix)]
pub fn rendre_executable(chemin: &Path, executable: bool) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(
        chemin,
        fs::Permissions::from_mode(if executable { 0o755 } else { 0o644 }),
    )
}

#[cfg(not(unix))]
pub fn rendre_executable(_chemin: &Path, _executable: bool) -> io::Result<()> {
    Ok(())
}

/// Les fichiers d'une version installée qui ne sont plus ceux du manifeste (absents, d'une autre taille ou d'une
/// autre empreinte) : ce que « Réparer » remet.
pub fn fichiers_abimes(dossier: &Path, manifeste: &Manifeste, mut avancee: impl FnMut(u64, u64)) -> BTreeSet<String> {
    let total = manifeste.taille();
    let mut fait = 0;
    let mut abimes = BTreeSet::new();
    for fichier in &manifeste.fichiers {
        let juste = sur::sous(dossier, &fichier.chemin).is_some_and(|cible| deja_juste(&cible, fichier));
        if !juste {
            abimes.insert(fichier.chemin.clone());
        }
        fait += fichier.taille;
        avancee(fait, total);
    }
    abimes
}

/// Fabrique le paquet de `dossier` (la version telle qu'elle sera installée) dans `vers`. Un lien dans `dossier`
/// est refusé. `executable` : sous Windows, où le système ne le dit pas, les `.exe` ; ailleurs, le droit
/// d'exécution du fichier.
pub fn fabriquer(dossier: &Path, version: &Version, vers: &Path) -> Result<Manifeste, Probleme> {
    let mut chemins = Vec::new();
    lister(dossier, dossier, &mut chemins).map_err(Probleme::interne)?;
    chemins.sort();
    let mut fichiers = Vec::new();
    for chemin in &chemins {
        let relatif = relatif_en_texte(dossier, chemin)?;
        let (sha256, taille) = empreinte(chemin).map_err(Probleme::interne)?;
        fichiers.push(Fichier {
            executable: est_executable(chemin),
            chemin: relatif,
            taille,
            sha256,
        });
    }
    let manifeste = Manifeste {
        format: FORMAT,
        version: version.to_string(),
        systeme: std::env::consts::OS.into(),
        processeur: std::env::consts::ARCH.into(),
        fichiers,
    };
    manifeste.verifier()?;
    let partie = avec_suffixe(vers, ".partie");
    let ecrit = (|| -> Result<(), Probleme> {
        let mut zip = zip::ZipWriter::new(File::create(&partie).map_err(ecriture)?);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .large_file(true);
        zip.start_file(MANIFESTE, options).map_err(Probleme::interne)?;
        zip.write_all(&serde_json::to_vec_pretty(&manifeste).map_err(Probleme::interne)?)
            .map_err(ecriture)?;
        for (chemin, fichier) in chemins.iter().zip(&manifeste.fichiers) {
            let options = options.unix_permissions(if fichier.executable { 0o755 } else { 0o644 });
            zip.start_file(fichier.chemin.as_str(), options)
                .map_err(Probleme::interne)?;
            io::copy(&mut File::open(chemin).map_err(Probleme::interne)?, &mut zip).map_err(ecriture)?;
        }
        zip.finish().map_err(Probleme::interne)?.sync_all().map_err(ecriture)?;
        Ok(())
    })();
    if let Err(probleme) = ecrit {
        let _ = fs::remove_file(&partie);
        return Err(probleme);
    }
    fs::rename(&partie, vers).map_err(ecriture)?;
    Ok(manifeste)
}

fn lister(racine: &Path, dossier: &Path, chemins: &mut Vec<PathBuf>) -> io::Result<()> {
    for entree in fs::read_dir(dossier)? {
        let chemin = entree?.path();
        let info = fs::symlink_metadata(&chemin)?;
        if sur::est_un_lien(&info) {
            return Err(io::Error::other(format!(
                "{} : un lien, refusé dans un paquet",
                chemin.display()
            )));
        }
        let nom = chemin
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        // Ce qu'un moteur Python laisse en tournant n'est pas du paquet.
        if nom == "__pycache__" || nom.ends_with(".pyc") {
            continue;
        }
        if info.is_dir() {
            lister(racine, &chemin, chemins)?;
        } else if chemin != racine.join(MANIFESTE) {
            chemins.push(chemin);
        }
    }
    Ok(())
}

fn relatif_en_texte(racine: &Path, chemin: &Path) -> Result<String, Probleme> {
    let relatif = chemin.strip_prefix(racine).map_err(Probleme::interne)?;
    let mut parties = Vec::new();
    for partie in relatif.components() {
        match partie {
            std::path::Component::Normal(nom) => parties.push(
                nom.to_str()
                    .ok_or_else(|| Probleme::new(Code::PaquetInvalide).avec("raison", "nom non UTF-8"))?
                    .to_string(),
            ),
            std::path::Component::CurDir
            | std::path::Component::ParentDir
            | std::path::Component::RootDir
            | std::path::Component::Prefix(_) => {
                return Err(Probleme::new(Code::PaquetInvalide).avec("raison", "chemin"));
            }
        }
    }
    Ok(parties.join("/"))
}

fn est_executable(chemin: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(chemin).is_ok_and(|info| info.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        chemin.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe"))
    }
}

#[cfg(test)]
mod essais;
