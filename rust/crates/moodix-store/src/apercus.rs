//! Les versions des maquettes d'une conversation (l'outil `preview` de `moodix-outils`) : à chaque fois que Moodix en
//! montre une, son fichier est copié tel quel dans le dossier de la conversation, à côté de ses pièces jointes.
//!
//! `history/<conversation>/apercus/` : `3.html` (la copie), `3.json` (d'où elle vient), `3-1280x800.png` (son image).
//! Une version ne change jamais : ses fichiers sont créés, jamais réécrits. Elles partent avec le dossier de la conversation
//! (`conversations::effacer_dossier`), et une copie de ce dossier les emporte : rien n'y nomme la conversation.
//!
//! Revenir à une version réécrit le fichier d'origine. Ce qu'il contenait, si aucune version ne l'a déjà, en devient une.

use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};

use base64::Engine as _;
use moodix_core::{Code, Probleme};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::conversations::{self, dossier_prive, verifier_id};
use crate::instants;

pub mod vue;

/// Le dossier des versions, dans celui de la conversation.
pub const DOSSIER: &str = "apercus";
/// Le fichier d'une maquette, au plus.
pub const FICHIER_MAX: usize = 1024 * 1024;
/// L'image d'une version, au plus.
pub const IMAGE_MAX: usize = 12 * 1024 * 1024;

/// Pourquoi une version a été gardée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origine {
    /// Moodix l'a montrée.
    Montree,
    /// Le fichier avait changé hors des versions, et revenir à l'une d'elles allait le remplacer.
    Remplacee,
}

impl Origine {
    pub fn nom(self) -> &'static str {
        match self {
            Origine::Montree => "montree",
            Origine::Remplacee => "remplacee",
        }
    }

    fn depuis(nom: &str) -> Option<Origine> {
        [Origine::Montree, Origine::Remplacee]
            .into_iter()
            .find(|origine| origine.nom() == nom)
    }
}

/// La taille de l'écran d'une maquette, en pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ecran {
    pub largeur: u32,
    pub hauteur: u32,
}

impl Ecran {
    /// Relue de `1280x800`.
    pub fn lu(texte: &str) -> Option<Ecran> {
        let (largeur, hauteur) = texte.split_once('x')?;
        Some(Ecran {
            largeur: largeur.parse().ok()?,
            hauteur: hauteur.parse().ok()?,
        })
    }
}

impl fmt::Display for Ecran {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}x{}", self.largeur, self.hauteur)
    }
}

/// Une version gardée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    /// Son numéro dans la conversation, à partir de 1 : il la nomme partout.
    pub numero: u32,
    /// Son rang parmi celles du même fichier : « v3 ».
    pub version: u32,
    /// Le nom du fichier, et son chemin entier.
    pub nom: String,
    pub chemin: String,
    pub ecran: Ecran,
    pub cree_le: String,
    pub origine: Origine,
    /// Le SHA-256 du fichier gardé.
    pub empreinte: String,
}

impl Version {
    pub fn json(&self) -> Value {
        json!({
            "numero": self.numero,
            "version": self.version,
            "nom": self.nom,
            "chemin": self.chemin,
            "largeur": self.ecran.largeur,
            "hauteur": self.ecran.hauteur,
            "creeLe": self.cree_le,
            "origine": self.origine.nom(),
            "empreinte": self.empreinte,
        })
    }

    fn lire(valeur: &Value) -> Option<Version> {
        let nombre = |cle: &str| {
            valeur
                .get(cle)
                .and_then(Value::as_u64)
                .and_then(|n| u32::try_from(n).ok())
        };
        let texte = |cle: &str| valeur.get(cle).and_then(Value::as_str).map(str::to_string);
        Some(Version {
            numero: nombre("numero")?,
            version: nombre("version")?,
            nom: texte("nom")?,
            chemin: texte("chemin")?,
            ecran: Ecran {
                largeur: nombre("largeur")?,
                hauteur: nombre("hauteur")?,
            },
            cree_le: texte("creeLe")?,
            origine: Origine::depuis(valeur.get("origine")?.as_str()?)?,
            empreinte: texte("empreinte")?,
        })
    }

    /// Elle vient de ce fichier.
    fn est_de(&self, chemin: &str) -> bool {
        if cfg!(windows) {
            self.chemin.to_lowercase() == chemin.to_lowercase()
        } else {
            self.chemin == chemin
        }
    }
}

fn empreinte(octets: &[u8]) -> String {
    hex::encode(Sha256::digest(octets))
}

fn introuvable() -> Probleme {
    Probleme::new(Code::ApercuVersionIntrouvable)
}

/// Le dossier des versions de `conversation`, dont l'identifiant est vérifié : aucun chemin ne sort de l'historique.
fn dossier(historique: &Path, conversation: &str) -> Result<PathBuf, Probleme> {
    let id = verifier_id(Some(&Value::String(conversation.to_string())))?;
    Ok(conversations::dossier(historique, &id).join(DOSSIER))
}

/// Un fichier ordinaire, jamais un lien, lu en entier s'il tient dans `max`.
fn lire_ordinaire(chemin: &Path, max: usize) -> io::Result<Vec<u8>> {
    let info = fs::symlink_metadata(chemin)?;
    if !info.is_file() {
        return Err(io::Error::other("pas un fichier ordinaire"));
    }
    let mut octets = Vec::new();
    fs::File::open(chemin)?.take(max as u64 + 1).read_to_end(&mut octets)?;
    if octets.len() > max {
        return Err(io::Error::from(io::ErrorKind::FileTooLarge));
    }
    Ok(octets)
}

/// Un fichier neuf ; déjà là, il n'est pas touché (`AlreadyExists`).
fn creer(chemin: &Path, octets: &[u8]) -> io::Result<()> {
    let mut fichier = OpenOptions::new().write(true).create_new(true).open(chemin)?;
    fichier.write_all(octets)
}

/// Les versions d'une conversation, dans l'ordre ; aucune quand elle n'en a pas.
pub fn liste(historique: &Path, conversation: &str) -> Result<Vec<Version>, Probleme> {
    let dossier = dossier(historique, conversation)?;
    let entrees = match fs::read_dir(&dossier) {
        Ok(entrees) => entrees,
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(erreur) => return Err(Probleme::interne(erreur)),
    };
    let mut versions: Vec<Version> = entrees
        .flatten()
        .filter(|entree| entree.path().extension().is_some_and(|extension| extension == "json"))
        .filter_map(|entree| lire_ordinaire(&entree.path(), 64 * 1024).ok())
        .filter_map(|octets| Version::lire(&moodix_core::json::lire(&octets).ok()?))
        .collect();
    versions.sort_by_key(|version| version.numero);
    Ok(versions)
}

pub fn une(historique: &Path, conversation: &str, numero: u32) -> Result<Version, Probleme> {
    liste(historique, conversation)?
        .into_iter()
        .find(|version| version.numero == numero)
        .ok_or_else(introuvable)
}

/// Le fichier d'une version, tel qu'il a été gardé.
pub fn contenu(historique: &Path, conversation: &str, numero: u32) -> Result<Vec<u8>, Probleme> {
    let chemin = dossier(historique, conversation)?.join(format!("{numero}.html"));
    lire_ordinaire(&chemin, FICHIER_MAX).map_err(|erreur| {
        if erreur.kind() == io::ErrorKind::NotFound {
            introuvable()
        } else {
            Probleme::interne(erreur)
        }
    })
}

/// Garde `octets`, le contenu du fichier `chemin`, comme une nouvelle version. Pareil à la dernière du même fichier : c'est
/// elle, rien n'est gardé deux fois.
pub fn garder(
    historique: &Path,
    conversation: &str,
    chemin: &Path,
    octets: &[u8],
    ecran: Ecran,
    origine: Origine,
) -> Result<Version, Probleme> {
    if octets.len() > FICHIER_MAX {
        return Err(Probleme::new(Code::ApercuFichierTropLourd));
    }
    let dossier = dossier(historique, conversation)?;
    let (empreinte, chemin_dit) = (empreinte(octets), chemin.to_string_lossy().into_owned());
    let versions = liste(historique, conversation)?;
    let siennes: Vec<&Version> = versions.iter().filter(|v| v.est_de(&chemin_dit)).collect();
    if let Some(derniere) = siennes.last().filter(|derniere| derniere.empreinte == empreinte) {
        return Ok((*derniere).clone());
    }
    if let Some(parent) = dossier.parent() {
        dossier_prive(parent)?;
    }
    dossier_prive(&dossier)?;
    let mut version = Version {
        numero: versions.last().map_or(0, |derniere| derniere.numero) + 1,
        version: siennes.last().map_or(0, |derniere| derniere.version) + 1,
        nom: chemin
            .file_name()
            .map_or_else(|| chemin_dit.clone(), |nom| nom.to_string_lossy().into_owned()),
        chemin: chemin_dit,
        ecran,
        cree_le: instants::maintenant(),
        origine,
        empreinte,
    };
    // Un numéro déjà pris (une copie laissée sans sa fiche par un arrêt) n'est jamais réécrit : le suivant.
    loop {
        match creer(&dossier.join(format!("{}.html", version.numero)), octets) {
            Ok(()) => break,
            Err(erreur) if erreur.kind() == io::ErrorKind::AlreadyExists => version.numero += 1,
            Err(erreur) => return Err(Probleme::interne(erreur)),
        }
    }
    let fiche = version.json().to_string();
    creer(&dossier.join(format!("{}.json", version.numero)), fiche.as_bytes()).map_err(Probleme::interne)?;
    Ok(version)
}

fn nom_de_l_image(numero: u32, ecran: Ecran) -> String {
    format!("{numero}-{ecran}.png")
}

/// Garde l'image d'une version à cette taille d'écran, et rend son chemin. `adresse` : telle que la page l'a dessinée
/// (`data:image/png;base64,…`). Déjà là : la première reste.
pub fn garder_l_image(
    historique: &Path,
    conversation: &str,
    numero: u32,
    ecran: Ecran,
    adresse: &str,
) -> Result<PathBuf, Probleme> {
    une(historique, conversation, numero)?;
    let png = adresse
        .strip_prefix("data:image/png;base64,")
        .and_then(|image| base64::engine::general_purpose::STANDARD.decode(image).ok())
        .filter(|png| png.starts_with(b"\x89PNG\r\n\x1a\n") && png.len() <= IMAGE_MAX)
        .ok_or_else(|| Probleme::new(Code::ImageJointeInvalide))?;
    let chemin = dossier(historique, conversation)?.join(nom_de_l_image(numero, ecran));
    match creer(&chemin, &png) {
        Ok(()) => Ok(chemin),
        Err(erreur) if erreur.kind() == io::ErrorKind::AlreadyExists => Ok(chemin),
        Err(erreur) => Err(Probleme::interne(erreur)),
    }
}

/// L'image d'une version, si elle a été prise.
pub fn image(historique: &Path, conversation: &str, numero: u32, ecran: Ecran) -> Result<PathBuf, Probleme> {
    let chemin = dossier(historique, conversation)?.join(nom_de_l_image(numero, ecran));
    match fs::symlink_metadata(&chemin) {
        Ok(info) if info.is_file() => Ok(chemin),
        Ok(_) => Err(introuvable()),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Err(introuvable()),
        Err(erreur) => Err(Probleme::interne(erreur)),
    }
}

/// Les images prises des versions d'une conversation : le numéro et la taille d'écran de chacune.
pub fn images(historique: &Path, conversation: &str) -> Result<Vec<(u32, Ecran)>, Probleme> {
    let Ok(entrees) = fs::read_dir(dossier(historique, conversation)?) else {
        return Ok(Vec::new());
    };
    let mut images: Vec<(u32, Ecran)> = entrees
        .flatten()
        .filter_map(|entree| {
            let nom = entree.file_name().to_string_lossy().into_owned();
            let (numero, ecran) = nom.strip_suffix(".png")?.split_once('-')?;
            Some((numero.parse().ok()?, Ecran::lu(ecran)?))
        })
        .collect();
    images.sort_by_key(|(numero, ecran)| (*numero, ecran.largeur, ecran.hauteur));
    Ok(images)
}

/// La version que chaque fichier contient en ce moment, par numéro ; un fichier changé depuis n'en a pas.
pub fn actuelles(versions: &[Version]) -> Vec<u32> {
    let mut vus: Vec<&str> = Vec::new();
    let mut actuelles = Vec::new();
    for version in versions.iter().rev() {
        if vus.iter().any(|chemin| version.est_de(chemin)) {
            continue;
        }
        vus.push(&version.chemin);
        // (Un partage du réseau n'est pas joint pour une liste.)
        if version.chemin.starts_with(r"\\") {
            continue;
        }
        let Ok(octets) = lire_ordinaire(Path::new(&version.chemin), FICHIER_MAX) else {
            continue;
        };
        let ici = empreinte(&octets);
        let sienne = versions
            .iter()
            .rev()
            .find(|autre| autre.est_de(&version.chemin) && autre.empreinte == ici);
        actuelles.extend(sienne.map(|sienne| sienne.numero));
    }
    actuelles
}

/// Le fichier d'origine d'une version, remis comme elle ; ce qu'il contenait, gardé comme une version de plus quand aucune
/// ne l'avait (rendue). Rien n'est réécrit tant que ce qu'il contenait n'est pas en sûreté.
pub fn revenir(historique: &Path, conversation: &str, numero: u32) -> Result<(Version, Option<Version>), Probleme> {
    let voulue = une(historique, conversation, numero)?;
    let octets = contenu(historique, conversation, numero)?;
    let chemin = Path::new(&voulue.chemin);
    let rate = |erreur: io::Error| {
        Probleme::new(Code::ApercuNonReecrit)
            .avec("fichier", &voulue.nom)
            .avec("raison", erreur)
    };
    let remplacee = match lire_ordinaire(chemin, FICHIER_MAX) {
        Ok(ici) if ici == octets => return Ok((voulue, None)),
        Ok(ici) => {
            let la = empreinte(&ici);
            let connue = liste(historique, conversation)?
                .iter()
                .any(|version| version.est_de(&voulue.chemin) && version.empreinte == la);
            if connue {
                None
            } else {
                Some(garder(
                    historique,
                    conversation,
                    chemin,
                    &ici,
                    voulue.ecran,
                    Origine::Remplacee,
                )?)
            }
        }
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => None,
        Err(erreur) => return Err(rate(erreur)),
    };
    if let Some(parent) = chemin.parent() {
        fs::create_dir_all(parent).map_err(rate)?;
    }
    moodix_core::fichiers::ecrire_entier(chemin, &octets).map_err(rate)?;
    Ok((voulue, remplacee))
}

#[cfg(test)]
mod essais;
