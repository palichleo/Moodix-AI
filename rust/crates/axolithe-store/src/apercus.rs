//! Les versions des maquettes d'une conversation (l'outil `preview` d'`axolithe-outils`) : à chaque fois qu'Axolithe en
//! montre une, son fichier est gardé dans le dossier de la conversation, à côté de ses pièces jointes.
//!
//! `history/<conversation>/apercus/` : `3.html` (la copie) ou `3.ecart` (ce qui la distingue d'une copie : `copies`),
//! `3.json` (d'où elle vient), `3-1280x800.png` (son image), et les fichiers qu'elle nomme à côté d'elle, une fois chacun
//! quelles que soient les versions (`<empreinte>.voisin`).
//! Une version ne change jamais : ses fichiers sont créés, jamais réécrits. Elles partent avec le dossier de la conversation
//! (`conversations::effacer_dossier`) ou avec la réponse qui les a faites (`oublier`), et une copie de ce dossier les emporte :
//! rien n'y nomme la conversation.
//!
//! Revenir à une version réécrit le fichier d'origine et ses voisins. Ce qu'ils contenaient, si aucune version ne l'a déjà, en
//! devient une.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use axolithe_core::fichiers::reste_dedans;
use axolithe_core::{Code, Probleme};
use base64::Engine as _;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::conversations::{self, dossier_prive, verifier_id};
use crate::instants;

mod copies;
mod ecart;
pub mod vue;

/// Le dossier des versions, dans celui de la conversation.
pub const DOSSIER: &str = "apercus";
/// Dans ce dossier, le dernier numéro donné quand une version en est partie : il ne resservira pas, la fenêtre garde ses images
/// par leur numéro.
const DERNIER: &str = "dernier";
/// Le fichier d'une maquette, au plus : ce que `read` lit d'un fichier.
pub const FICHIER_MAX: usize = 10 * 1024 * 1024;
/// Un fichier voisin, au plus.
const VOISIN_MAX: usize = 20 * 1024 * 1024;
/// L'image d'une version, au plus.
pub const IMAGE_MAX: usize = 12 * 1024 * 1024;

/// Pourquoi une version a été gardée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origine {
    /// Axolithe l'a montrée.
    Montree,
    /// Axolithe l'a changée sans la montrer.
    Ecrite,
    /// Le fichier avait changé hors des versions, et revenir à l'une d'elles allait le remplacer.
    Remplacee,
}

impl Origine {
    pub fn nom(self) -> &'static str {
        match self {
            Origine::Montree => "montree",
            Origine::Ecrite => "ecrite",
            Origine::Remplacee => "remplacee",
        }
    }

    fn depuis(nom: &str) -> Option<Origine> {
        [Origine::Montree, Origine::Ecrite, Origine::Remplacee]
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
    /// Ses voisins : le chemin de chacun depuis le dossier du fichier, et son SHA-256.
    pub voisins: BTreeMap<String, String>,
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
            "voisins": self.voisins,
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
            // (Une version d'avant n'en a pas.)
            voisins: valeur
                .get("voisins")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .filter(|(nom, _)| reste_dedans(nom))
                .filter_map(|(nom, empreinte)| Some((nom.clone(), empreinte.as_str()?.to_owned())))
                .collect(),
        })
    }

    /// Le fichier et ses voisins sont comme elle, d'après leurs empreintes.
    fn est_pareille(&self, empreinte: &str, voisins: &BTreeMap<String, String>) -> bool {
        self.empreinte == empreinte && self.voisins == *voisins
    }

    /// … d'après ce qu'ils contiennent.
    pub fn contient(&self, octets: &[u8], voisins: &[(String, Vec<u8>)]) -> bool {
        self.est_pareille(&empreinte(octets), &empreintes(voisins))
    }

    /// Elle vient de ce fichier.
    pub fn est_de(&self, chemin: &str) -> bool {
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

fn empreintes(voisins: &[(String, Vec<u8>)]) -> BTreeMap<String, String> {
    voisins
        .iter()
        .map(|(nom, contenu)| (nom.clone(), empreinte(contenu)))
        .collect()
}

fn introuvable() -> Probleme {
    Probleme::new(Code::ApercuVersionIntrouvable)
}

/// Le dossier des versions de `conversation`, dont l'identifiant est vérifié : aucun chemin ne sort de l'historique.
fn dossier(historique: &Path, conversation: &str) -> Result<PathBuf, Probleme> {
    let id = verifier_id(Some(&Value::String(conversation.to_string())))?;
    Ok(conversations::dossier(historique, &id).join(DOSSIER))
}

/// Une version de plus à la fois : deux agents peuvent travailler dans la même conversation.
static GARDE: Mutex<()> = Mutex::new(());

/// Le contenu du fichier d'une maquette ; rien quand il ne se lit pas, ou qu'il est sur le réseau, qui n'est pas joint sans raison.
pub fn fichier(chemin: &str) -> Option<Vec<u8>> {
    let chemin = Path::new(chemin);
    (!chemin.starts_with(r"\\"))
        .then(|| lire_ordinaire(chemin, FICHIER_MAX).ok())
        .flatten()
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
        .filter_map(|octets| Version::lire(&axolithe_core::json::lire(&octets).ok()?))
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
    let version = une(historique, conversation, numero)?;
    let gardes = dossier(historique, conversation)?;
    copies::lire(&gardes, numero, &version.empreinte).map_err(|erreur| {
        // Partie, ou abîmée au point de ne plus se refaire.
        if matches!(erreur.kind(), io::ErrorKind::NotFound | io::ErrorKind::InvalidData) {
            introuvable()
        } else {
            Probleme::interne(erreur)
        }
    })
}

/// Un voisin d'une version, par son nom.
pub fn voisin(historique: &Path, conversation: &str, version: &Version, nom: &str) -> Option<Vec<u8>> {
    let gardes = dossier(historique, conversation).ok()?;
    lire_ordinaire(&gardes.join(nom_du_voisin(version.voisins.get(nom)?)), VOISIN_MAX).ok()
}

fn nom_du_voisin(empreinte: &str) -> String {
    format!("{empreinte}.voisin")
}

/// Garde `octets`, le contenu du fichier `chemin`, et ses voisins, comme une nouvelle version. Pareille à la dernière du même
/// fichier : c'est elle, rien n'est gardé deux fois.
pub fn garder(
    historique: &Path,
    conversation: &str,
    chemin: &Path,
    octets: &[u8],
    voisins: &[(String, Vec<u8>)],
    ecran: Ecran,
    origine: Origine,
) -> Result<Version, Probleme> {
    if octets.len() > FICHIER_MAX {
        return Err(Probleme::new(Code::ApercuFichierTropLourd));
    }
    let _seul = GARDE.lock().unwrap_or_else(PoisonError::into_inner);
    let dossier = dossier(historique, conversation)?;
    let (ici, chemin_dit) = (empreinte(octets), chemin.to_string_lossy().into_owned());
    let noms = empreintes(voisins);
    let versions = liste(historique, conversation)?;
    let siennes: Vec<&Version> = versions.iter().filter(|v| v.est_de(&chemin_dit)).collect();
    // (Abîmée, elle ne compte pas : le fichier est gardé de nouveau.)
    if let Some(derniere) = siennes.last().filter(|derniere| derniere.est_pareille(&ici, &noms))
        && copies::lire(&dossier, derniere.numero, &ici).is_ok_and(|gardee| gardee == octets)
    {
        return Ok((*derniere).clone());
    }
    if let Some(parent) = dossier.parent() {
        dossier_prive(parent)?;
    }
    dossier_prive(&dossier)?;
    for (nom, contenu) in voisins {
        let garde = dossier.join(nom_du_voisin(&noms[nom]));
        // Le même contenu, déjà gardé par une autre version.
        if !fs::symlink_metadata(&garde).is_ok_and(|infos| infos.len() == contenu.len() as u64) {
            axolithe_core::fichiers::ecrire_entier(&garde, contenu).map_err(Probleme::interne)?;
        }
    }
    let retiree = fs::read_to_string(dossier.join(DERNIER)).ok();
    let retiree = retiree.and_then(|numero| numero.parse().ok()).unwrap_or(0);
    let mut version = Version {
        numero: versions.last().map_or(0, |derniere| derniere.numero).max(retiree) + 1,
        version: siennes.last().map_or(0, |derniere| derniere.version) + 1,
        nom: chemin
            .file_name()
            .map_or_else(|| chemin_dit.clone(), |nom| nom.to_string_lossy().into_owned()),
        chemin: chemin_dit,
        ecran,
        cree_le: instants::maintenant(),
        origine,
        empreinte: ici,
        voisins: noms,
    };
    let copie = copies::preparer(&dossier, &siennes, octets);
    // Un numéro déjà pris (une copie laissée sans sa fiche par un arrêt) n'est jamais réécrit : le suivant.
    loop {
        match copies::ecrire(&dossier, version.numero, &copie) {
            Ok(()) => break,
            Err(erreur) if erreur.kind() == io::ErrorKind::AlreadyExists => version.numero += 1,
            Err(erreur) => return Err(Probleme::interne(erreur)),
        }
    }
    let fiche = version.json().to_string();
    creer(&dossier.join(format!("{}.json", version.numero)), fiche.as_bytes()).map_err(Probleme::interne)?;
    Ok(version)
}

/// Retire les versions gardées aux instants qui répondent à `entre` : celles d'une réponse qui n'est plus là. Ce que l'utilisateur
/// avait lui-même fait du fichier (`Remplacee`) reste. Faux : un fichier est tenu, à reprendre plus tard.
pub(crate) fn oublier(historique: &Path, conversation: &str, entre: &dyn Fn(&str) -> bool) -> Result<bool, Probleme> {
    let _seul = GARDE.lock().unwrap_or_else(PoisonError::into_inner);
    let dossier = dossier(historique, conversation)?;
    let (partent, restent): (Vec<Version>, Vec<Version>) = liste(historique, conversation)?
        .into_iter()
        .partition(|version| version.origine != Origine::Remplacee && entre(&version.cree_le));
    let Some(derniere) = partent.iter().chain(&restent).map(|version| version.numero).max() else {
        return Ok(true);
    };
    if partent.is_empty() {
        return Ok(true);
    }
    let numeros = partent.iter().map(|version| version.numero).collect();
    if let Err(erreur) = copies::detacher(&dossier, &numeros, &restent) {
        tracing::warn!("versions d'une maquette pas encore retirées : {erreur}");
        return Ok(false);
    }
    fs::write(dossier.join(DERNIER), derniere.to_string()).map_err(Probleme::interne)?;
    let images = images(historique, conversation)?;
    let gardes: BTreeSet<&String> = restent.iter().flat_map(|version| version.voisins.values()).collect();
    let retire = |nom: String| match fs::remove_file(dossier.join(nom)) {
        Ok(()) => true,
        Err(erreur) => erreur.kind() == io::ErrorKind::NotFound,
    };
    let mut fait = true;
    for version in &partent {
        let siennes = images.iter().filter(|(numero, _)| *numero == version.numero);
        let mut noms: Vec<String> = siennes.map(|(numero, ecran)| nom_de_l_image(*numero, *ecran)).collect();
        noms.extend(copies::noms(version.numero));
        let seuls = version.voisins.values().filter(|voisin| !gardes.contains(voisin));
        noms.extend(seuls.map(|voisin| nom_du_voisin(voisin)));
        // Sa fiche en dernier : sans elle, plus rien ne dirait ce qui reste à retirer.
        let mut sans_le_reste = true;
        for nom in noms {
            sans_le_reste &= retire(nom);
        }
        fait &= sans_le_reste && retire(format!("{}.json", version.numero));
    }
    Ok(fait)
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

/// Comment nommer le fichier d'une version au modèle : son nom, ou son chemin entier quand un autre porte le même.
pub fn nom_dit(versions: &[Version], version: &Version) -> String {
    if versions
        .iter()
        .any(|autre| autre.nom == version.nom && !autre.est_de(&version.chemin))
    {
        version.chemin.replace('\\', "/")
    } else {
        version.nom.clone()
    }
}

/// La dernière version de chaque fichier, la plus récente d'abord.
pub fn dernieres(versions: &[Version]) -> Vec<&Version> {
    let mut dernieres: Vec<&Version> = Vec::new();
    for version in versions.iter().rev() {
        if !dernieres.iter().any(|autre| version.est_de(&autre.chemin)) {
            dernieres.push(version);
        }
    }
    dernieres
}

/// La version que chaque fichier contient en ce moment, ses voisins compris, par numéro ; un fichier changé depuis n'en a pas.
pub fn actuelles(versions: &[Version]) -> Vec<u32> {
    dernieres(versions)
        .into_iter()
        .filter_map(|derniere| {
            let ici = empreinte(&fichier(&derniere.chemin)?);
            let mut la = SurLeDisque::autour_de(&derniere.chemin);
            versions
                .iter()
                .rev()
                .find(|autre| autre.est_de(&derniere.chemin) && autre.empreinte == ici && la.a_les_voisins_de(autre))
                .map(|sienne| sienne.numero)
        })
        .collect()
}

/// Les voisins d'un fichier tels qu'ils sont sur le disque, chacun lu une fois.
struct SurLeDisque {
    dossier: PathBuf,
    /// Le contenu de chacun, et son empreinte ; rien : absent.
    vus: BTreeMap<String, Option<(Vec<u8>, String)>>,
}

impl SurLeDisque {
    fn autour_de(chemin: &str) -> SurLeDisque {
        SurLeDisque {
            dossier: Path::new(chemin).parent().unwrap_or(Path::new("")).to_owned(),
            vus: BTreeMap::new(),
        }
    }

    /// La place d'un voisin ; refusée quand un lien mène hors du dossier.
    fn place(&self, nom: &str) -> io::Result<PathBuf> {
        let place = nom
            .split('/')
            .fold(self.dossier.clone(), |chemin, partie| chemin.join(partie));
        let Ok(racine) = self.dossier.canonicalize() else {
            return Ok(place);
        };
        let reel = place.ancestors().skip(1).find_map(|parent| parent.canonicalize().ok());
        if reste_dedans(nom) && reel.is_some_and(|reel| reel.starts_with(racine)) {
            Ok(place)
        } else {
            Err(io::Error::other("hors du dossier de la maquette"))
        }
    }

    fn lire(&mut self, nom: &str) -> io::Result<Option<&(Vec<u8>, String)>> {
        if !self.vus.contains_key(nom) {
            let lu = match lire_ordinaire(&self.place(nom)?, VOISIN_MAX) {
                Ok(octets) => {
                    let empreinte = empreinte(&octets);
                    Some((octets, empreinte))
                }
                Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => None,
                Err(erreur) => return Err(erreur),
            };
            self.vus.insert(nom.to_owned(), lu);
        }
        Ok(self.vus.get(nom).and_then(Option::as_ref))
    }

    fn a_les_voisins_de(&mut self, version: &Version) -> bool {
        version
            .voisins
            .iter()
            .all(|(nom, empreinte)| matches!(self.lire(nom), Ok(Some((_, la))) if la == empreinte))
    }
}

/// Le fichier d'origine d'une version et ses voisins, remis comme elle ; ce qu'ils contenaient, gardé comme une version de plus
/// quand aucune ne l'avait (rendue). Rien n'est réécrit tant que ce qui s'y trouvait n'est pas en sûreté.
pub fn revenir(historique: &Path, conversation: &str, numero: u32) -> Result<(Version, Option<Version>), Probleme> {
    let voulue = une(historique, conversation, numero)?;
    let octets = contenu(historique, conversation, numero)?;
    let chemin = Path::new(&voulue.chemin);
    let rate = |erreur: io::Error| {
        Probleme::new(Code::ApercuNonReecrit)
            .avec("fichier", &voulue.nom)
            .avec("raison", erreur)
    };
    let ici = match lire_ordinaire(chemin, FICHIER_MAX) {
        Ok(ici) => Some(ici),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => None,
        Err(erreur) => return Err(rate(erreur)),
    };
    let mut la = SurLeDisque::autour_de(&voulue.chemin);
    // Ceux qui ne sont plus comme elle, et ce qu'ils effaceraient.
    let mut a_remettre: Vec<(PathBuf, Vec<u8>)> = Vec::new();
    let mut effaces: Vec<String> = Vec::new();
    for (nom, voulu) in &voulue.voisins {
        match la.lire(nom).map_err(rate)? {
            Some((_, empreinte)) if empreinte == voulu => continue,
            Some((_, empreinte)) => effaces.push(empreinte.clone()),
            None => {}
        }
        let garde = voisin(historique, conversation, &voulue, nom).ok_or_else(introuvable)?;
        a_remettre.push((la.place(nom).map_err(rate)?, garde));
    }
    if a_remettre.is_empty() && ici.as_ref() == Some(&octets) {
        return Ok((voulue, None));
    }
    let siennes = liste(historique, conversation)?;
    let siennes: Vec<&Version> = siennes
        .iter()
        .filter(|version| version.est_de(&voulue.chemin))
        .collect();
    let html = ici.as_ref().unwrap_or(&octets);
    let empreinte = empreinte(html);
    let gardes = dossier(historique, conversation)?;
    let en_surete = (ici.is_none()
        || siennes.iter().any(|autre| {
            autre.empreinte == empreinte
                && la.a_les_voisins_de(autre)
                && copies::lire(&gardes, autre.numero, &empreinte).is_ok_and(|gardee| gardee == *html)
        }))
        && effaces
            .iter()
            .all(|efface| gardes.join(nom_du_voisin(efface)).is_file());
    let remplacee = if en_surete {
        None
    } else {
        let noms: BTreeSet<&String> = siennes.iter().flat_map(|version| version.voisins.keys()).collect();
        let voisins: Vec<(String, Vec<u8>)> = noms
            .into_iter()
            .filter_map(|nom| Some((nom.clone(), la.lire(nom).ok()??.0.clone())))
            .collect();
        let origine = Origine::Remplacee;
        Some(garder(
            historique,
            conversation,
            chemin,
            html,
            &voisins,
            voulue.ecran,
            origine,
        )?)
    };
    for (place, contenu) in a_remettre.iter().chain([&(chemin.to_owned(), octets)]) {
        if let Some(parent) = place.parent() {
            fs::create_dir_all(parent).map_err(rate)?;
        }
        axolithe_core::fichiers::ecrire_entier(place, contenu).map_err(rate)?;
    }
    Ok((voulue, remplacee))
}

#[cfg(test)]
mod essais;
