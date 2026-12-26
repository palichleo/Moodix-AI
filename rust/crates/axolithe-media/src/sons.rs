//! Les sons apportés de l'ordinateur pour les bobines (lib/montage-sounds.mjs, et
//! runner/video/import_sound.py que FFmpeg remplace) : un fichier déposé sur la piste « Audio » de la Bobine est un son
//! de cette bobine, rien d'autre. Ce n'est pas une prise : ni dans la galerie, ni numéroté.
//!
//! Copié une fois dans leur dossier, `montages/sons/<id>.wav` (du dossier des données ; ceux d'avant, un dossier par
//! projet, y viennent, `d_avant`), écrit en WAV PCM 16 bits à sa fréquence (48 kHz au plus), mono ou stéréo : le seul genre de
//! son que l'application joue ; le fichier d'où il vient n'est plus jamais lu. À côté, `<id>.json` : `{ version, file,
//! name, seconds, rate, channels, wave, createdAt }`, son nom sur l'ordinateur et son onde comme une prise l'a.
//!
//! Il part quand plus aucune bobine ne le nomme, à un lancement (`balayer`), une semaine au moins après
//! la dernière fois qu'une bobine qui le nommait a été gardée (`toucher`) : jamais tant qu'un « Annuler » de sa page
//! peut encore le reposer.

pub mod d_avant;

use std::collections::BTreeSet;
use std::fs;
use std::io::{self, Read as _, Seek as _, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use axolithe_core::{Annulation, Code, Probleme};
use serde::{Deserialize, Serialize};

use crate::ffmpeg::{self, Echec, Ffmpeg, Lancement, args, debut, fichier};
use crate::film::{self, Onde};
use crate::sonde;

/// Le plus gros fichier pris : un son de deux heures, une vidéo d'un film aussi (son son seul est gardé).
pub const LIMITE: u64 = 512 * 1024 * 1024;
/// Ce qui peut être déposé : les sons que FFmpeg lit, et les vidéos (leur son seul).
pub const EXTENSIONS: &[&str] = &[
    "wav", "mp3", "flac", "ogg", "oga", "opus", "m4a", "aac", "mp4", "webm", "mov", "mkv",
];
/// Deux heures : ce que l'onde d'un son tient.
const PLUS_LONG: u32 = 7200;
/// Une fréquence plus haute est ramenée à celle-ci : rien d'entendu n'est perdu, le fichier reste deux fois plus petit.
const PLUS_HAUTE: u32 = 48_000;
/// Une semaine sans bobine qui le nomme, à un lancement : il part.
const INUTILE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// Ce qu'une écriture arrêtée en chemin a laissé : parti à un lancement, un jour après.
const LAISSE: Duration = Duration::from_secs(24 * 60 * 60);
const DELAI: Duration = Duration::from_secs(600);

/// Un identifiant d'Axolithe (UUID en minuscules).
pub fn identifiant(texte: &str) -> bool {
    let parts: Vec<&str> = texte.split('-').collect();
    parts.len() == 5
        && parts.iter().zip([8, 4, 4, 4, 12]).all(|(part, longueur)| {
            part.len() == longueur && part.chars().all(|lettre| matches!(lettre, '0'..='9' | 'a'..='f'))
        })
}

/// Le fichier d'un son apporté : `<id>.wav`, rien d'autre (lib/montages.mjs `SOUND_FILE`).
pub fn fichier_son(nom: &str) -> bool {
    nom.strip_suffix(".wav").is_some_and(identifiant)
}

/// Son nom sur l'ordinateur, vérifié : ce que la pièce de la piste montre.
pub fn nom_du_son(valeur: &str) -> Result<String, Probleme> {
    let nom = valeur.trim();
    if nom.is_empty()
        || nom.chars().count() > 255
        || nom
            .chars()
            .any(|lettre| matches!(lettre, '\\' | '/' | '\x00'..='\x1f' | '\x7f'))
    {
        return Err(Probleme::new(Code::NomFichierInvalide));
    }
    let extension = Path::new(nom)
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !EXTENSIONS.contains(&extension.as_str()) {
        return Err(Probleme::new(Code::SonFormat));
    }
    Ok(nom.to_owned())
}

/// Ce que FFmpeg a fait d'un son apporté.
#[derive(Debug, Clone, PartialEq)]
pub struct Converti {
    pub secondes: f64,
    pub frequence: u32,
    pub canaux: u32,
    pub onde: Onde,
}

fn refuse(raison: &str) -> Probleme {
    Probleme::new(Code::SonImporteRefuse).avec("raison", raison)
}

fn pourquoi(echec: Echec, raison: &str) -> Probleme {
    match echec {
        Echec::Erreur(texte) => {
            tracing::info!("son apporté refusé : {texte}");
            refuse(raison)
        }
        autre @ (Echec::Annule | Echec::Delai | Echec::DisquePlein(_) | Echec::Lancement(_)) => {
            autre.probleme(Code::SonImporteRefuse)
        }
    }
}

/// Les échantillons d'un WAV écrit par FFmpeg (PCM 16 bits) : la taille de son morceau `data`. Ses en-têtes seuls sont
/// lus : deux heures de stéréo pèsent 1,4 Go.
fn taille_des_donnees(chemin: &Path) -> io::Result<u64> {
    let mut fichier = fs::File::open(chemin)?;
    let entier = fichier.metadata()?.len();
    let mut a = 12u64;
    while a + 8 <= entier {
        let mut entete = [0u8; 8];
        fichier.seek(SeekFrom::Start(a))?;
        fichier.read_exact(&mut entete)?;
        let taille = u64::from(u32::from_le_bytes([entete[4], entete[5], entete[6], entete[7]]));
        if &entete[..4] == b"data" {
            return Ok(taille.min(entier - a - 8));
        }
        a += 8 + taille + taille % 2;
    }
    Err(io::Error::new(io::ErrorKind::InvalidData, "WAV sans données"))
}

/// Le son de `entree` écrit en WAV dans `sortie`, son onde avec lui. Un refus (pas de son, un son muet, plus de deux
/// heures, un fichier illisible) est dit dans les mots de l'utilisateur, et rien n'est laissé.
pub async fn convertir(
    ffmpeg: &Ffmpeg,
    entree: &Path,
    sortie: &Path,
    annulation: &Annulation,
) -> Result<Converti, Probleme> {
    if !entree.is_file() {
        return Err(refuse("Ce fichier est introuvable."));
    }
    let lue = sonde::sonder(ffmpeg, entree, annulation)
        .await
        .map_err(|echec| pourquoi(echec, "Ce fichier ne se lit pas : ce n’est ni un son ni une vidéo."))?;
    let Some(son) = lue.son else {
        return Err(refuse("Ce fichier ne contient aucun son."));
    };
    let frequence = if son.frequence == 0 {
        PLUS_HAUTE
    } else {
        son.frequence.min(PLUS_HAUTE)
    };
    // (Un son de plus de deux canaux est entendu en stéréo, comme un film le joue.)
    let canaux = if son.canaux == 1 { 1 } else { 2 };
    let fait = async {
        let mut arguments = debut();
        arguments.push("-i".into());
        arguments.push(fichier(entree));
        let (frequence_texte, canaux_texte, au_plus) =
            (frequence.to_string(), canaux.to_string(), (PLUS_LONG + 1).to_string());
        arguments.extend(args([
            "-vn",
            "-map",
            "0:a:0",
            "-ac",
            canaux_texte.as_str(),
            "-ar",
            frequence_texte.as_str(),
            "-c:a",
            "pcm_s16le",
            "-t",
            au_plus.as_str(),
            "-map_metadata",
            "-1",
            "-f",
            "wav",
        ]));
        arguments.push(fichier(sortie));
        let lancement = Lancement {
            delai: Some(DELAI),
            ecrit_dans: Some(sortie),
            ..Lancement::default()
        };
        ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement, annulation, |_| {})
            .await
            .map_err(|echec| pourquoi(echec, "Le son de ce fichier ne se lit pas."))?;
        let echantillons = taille_des_donnees(sortie).map_err(Probleme::interne)? / (2 * u64::from(canaux));
        if echantillons == 0 {
            return Err(refuse("Ce fichier ne contient aucun son."));
        }
        if echantillons > u64::from(PLUS_LONG) * u64::from(frequence) {
            return Err(refuse(
                "Ce son dure plus de deux heures : coupez-le avant de l’importer.",
            ));
        }
        let ecrit = sonde::sonder(ffmpeg, sortie, annulation)
            .await
            .map_err(|echec| pourquoi(echec, "Le son de ce fichier ne se lit pas."))?;
        let onde = film::onde(ffmpeg, sortie, &ecrit, annulation)
            .await
            .map_err(|echec| pourquoi(echec, "Le son de ce fichier ne se lit pas."))?;
        if !onde.sound {
            return Err(refuse("Le son de ce fichier est muet : rien à entendre."));
        }
        Ok(Converti {
            secondes: (echantillons as f64 / f64::from(frequence) * 1000.0).round() / 1000.0,
            frequence,
            canaux,
            onde,
        })
    }
    .await;
    if fait.is_err() {
        let _ = fs::remove_file(sortie);
    }
    fait
}

/// Ce qui est gardé d'un son apporté (`<id>.json`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Carte {
    pub version: u32,
    pub file: String,
    pub name: String,
    pub seconds: f64,
    pub rate: u32,
    pub channels: u32,
    pub wave: serde_json::Value,
    #[serde(rename = "createdAt")]
    pub created_at: String,
}

/// Ce que la page lit d'un son apporté dans une liste.
#[derive(Debug, Clone, PartialEq)]
pub struct Apporte {
    pub file: String,
    pub name: String,
    pub seconds: f64,
    pub created_at: String,
}

/// Les sons apportés : `<données>/montages/sons`, et ceux d'avant encore à leur place (`montages/<projet>/sons`).
#[derive(Debug, Clone)]
pub struct Sons {
    pub dossier: PathBuf,
}

impl Sons {
    pub fn new(donnees: &Path) -> Sons {
        Sons {
            dossier: donnees.join("montages"),
        }
    }

    fn ici(&self) -> PathBuf {
        self.dossier.join("sons")
    }

    /// La carte du son `fichier` : dans le dossier commun, ou à côté du son encore à sa place d'avant.
    fn sa_carte(&self, fichier: &str) -> Option<PathBuf> {
        let ici = self.ici().join(carte_de(fichier));
        if ici.is_file() {
            return Some(ici);
        }
        self.a_sa_place_d_avant(fichier).map(|son| son.with_extension("json"))
    }

    /// Le fichier `envoye` (reçu de la page, `nom` sur l'ordinateur), apporté aux bobines : sa carte.
    /// `travail` : un dossier de l'application où il est converti. Ce qui a été envoyé part dans tous les cas.
    pub async fn ajouter(
        &self,
        ffmpeg: &Ffmpeg,
        nom: &str,
        envoye: &Path,
        travail: &Path,
        annulation: &Annulation,
    ) -> Result<Carte, Probleme> {
        let nom = nom_du_son(nom)?;
        let dossier = travail.join(format!("import-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
        let fait = async {
            let sortie = dossier.join("sound.wav");
            let converti = convertir(ffmpeg, envoye, &sortie, annulation).await?;
            let id = uuid::Uuid::new_v4().to_string();
            let carte = Carte {
                version: 1,
                file: format!("{id}.wav"),
                name: nom,
                seconds: converti.secondes,
                rate: converti.frequence,
                channels: converti.canaux,
                wave: serde_json::to_value(&converti.onde).map_err(Probleme::interne)?,
                created_at: crate::maintenant_iso(),
            };
            let ici = self.ici();
            fs::create_dir_all(&ici).map_err(Probleme::interne)?;
            // Le son d'abord, puis ce qui le dit : un son sans carte part à un lancement, jamais une carte sans son.
            let vers = ici.join(&carte.file);
            if axolithe_core::fichiers::renommer_avec_reessai(&sortie, &vers, axolithe_core::fichiers::ESSAIS_DONNEES)
                .is_err()
            {
                fs::copy(&sortie, &vers).map_err(Probleme::interne)?;
            }
            let texte = serde_json::to_vec(&carte).map_err(Probleme::interne)?;
            axolithe_core::fichiers::ecrire_entier(&ici.join(format!("{id}.json")), &texte)
                .map_err(Probleme::interne)?;
            Ok(carte)
        }
        .await;
        let _ = fs::remove_dir_all(&dossier);
        let _ = fs::remove_file(envoye);
        fait
    }

    /// Ce qui est gardé du son `fichier`.
    pub fn carte(&self, fichier: &str) -> Result<Carte, Probleme> {
        if !fichier_son(fichier) {
            return Err(Probleme::new(Code::SonImporteInvalide));
        }
        let chemin = self
            .sa_carte(fichier)
            .ok_or_else(|| Probleme::new(Code::SonImporteAbsent))?;
        let texte = match fs::read(&chemin) {
            Ok(texte) => texte,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
                return Err(Probleme::new(Code::SonImporteAbsent));
            }
            Err(erreur) => return Err(Probleme::interne(erreur)),
        };
        let mut carte: Carte = serde_json::from_slice(&texte).map_err(|_| Probleme::new(Code::SonImporteAbime))?;
        // Encore à sa place d'avant, il y porte son nom d'avant.
        if chemin.file_stem() == Path::new(&carte.file).file_stem() {
            carte.file = fichier.to_owned();
        }
        if carte.file != fichier
            || carte.seconds.partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater)
            || Onde::depuis(&carte.wave).is_none()
        {
            return Err(Probleme::new(Code::SonImporteAbime));
        }
        Ok(carte)
    }

    /// Les sons gardés pour les bobines, le dernier apporté d'abord.
    pub fn liste(&self) -> Result<Vec<Apporte>, Probleme> {
        let ici = d_avant::noms(&self.ici()).map_err(Probleme::interne)?;
        let d_avant = self.d_avant().map_err(Probleme::interne)?;
        let mut trouves: Vec<Apporte> = ici
            .into_iter()
            .chain(d_avant.into_iter().filter_map(|son| son.vers))
            // Un son illisible laisse les autres : sa pièce dit qu'il est parti.
            .filter_map(|nom| self.carte(&nom).ok())
            .map(|carte| Apporte {
                file: carte.file,
                name: carte.name,
                seconds: carte.seconds,
                created_at: carte.created_at,
            })
            .collect();
        trouves.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        Ok(trouves)
    }

    /// Le fichier du son `fichier`, vérifié : un fichier, pas un lien.
    pub fn chemin(&self, fichier: &str) -> Result<PathBuf, Probleme> {
        if !fichier_son(fichier) {
            return Err(Probleme::new(Code::SonImporteInvalide));
        }
        let chemin = self.ici().join(fichier);
        match fs::symlink_metadata(&chemin) {
            Ok(infos) if infos.is_file() && !infos.file_type().is_symlink() => Ok(chemin),
            Ok(_) => Err(Probleme::new(Code::SonImporteInvalide)),
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => self
                .a_sa_place_d_avant(fichier)
                .ok_or_else(|| Probleme::new(Code::SonImporteAbsent)),
            Err(erreur) => Err(Probleme::interne(erreur)),
        }
    }

    /// Les sons `fichiers` nommés par une bobine gardée maintenant : une semaine de plus avant de partir.
    pub fn toucher<'a>(&self, fichiers: impl IntoIterator<Item = &'a str>) {
        self.dater(fichiers, SystemTime::now());
    }

    /// Les sons `fichiers` d'une bobine effacée pour de bon : ils n'attendent plus leur semaine.
    pub fn perimer<'a>(&self, fichiers: impl IntoIterator<Item = &'a str>) {
        self.dater(fichiers, SystemTime::UNIX_EPOCH);
    }

    fn dater<'a>(&self, fichiers: impl IntoIterator<Item = &'a str>, quand: SystemTime) {
        for fichier in fichiers.into_iter().filter(|fichier| fichier_son(fichier)) {
            let Some(carte) = self.sa_carte(fichier) else { continue };
            if let Ok(ouvert) = fs::File::options().write(true).open(&carte) {
                let _ = ouvert.set_modified(quand);
            }
        }
    }

    /// À un lancement, ou quand une bobine s'efface pour de bon : les sons qu'aucune ne nomme plus (`nommes` : les fichiers que nomment les bobines,
    /// corbeille et Archives comprises), une semaine après qu'une bobine qui le nommait a été gardée la dernière fois ; et
    /// ce qu'une écriture arrêtée a laissé. Ceux encore à leur place d'avant attendent d'être rangés. Rend ceux partis.
    pub fn balayer(&self, nommes: &BTreeSet<String>, maintenant: SystemTime) -> Vec<String> {
        let mut partis = Vec::new();
        let ici = self.ici();
        let Ok(noms) = fs::read_dir(&ici) else {
            return partis;
        };
        let age = |chemin: &Path| {
            fs::metadata(chemin)
                .and_then(|infos| infos.modified())
                .ok()
                .and_then(|quand| maintenant.duration_since(quand).ok())
        };
        let mut ids = BTreeSet::new();
        for nom in noms
            .flatten()
            .map(|entree| entree.file_name().to_string_lossy().into_owned())
        {
            if let Some(id) = nom
                .strip_suffix(".wav")
                .or_else(|| nom.strip_suffix(".json"))
                .filter(|id| identifiant(id))
            {
                ids.insert(id.to_owned());
            } else if nom.ends_with(".tmp") && age(&ici.join(&nom)).is_some_and(|age| age > LAISSE) {
                let _ = fs::remove_file(ici.join(&nom));
            }
        }
        for id in ids {
            let son = format!("{id}.wav");
            if nommes.contains(&son) {
                continue;
            }
            let carte = ici.join(format!("{id}.json"));
            let depuis = if carte.exists() {
                age(&carte)
            } else {
                age(&ici.join(&son))
            };
            if !depuis.is_some_and(|depuis| depuis > INUTILE) {
                continue;
            }
            // Le son d'abord : une carte laissée seule ne dit rien et part au lancement suivant.
            match fs::remove_file(ici.join(&son)) {
                Ok(()) => {}
                Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {}
                Err(_) => continue,
            }
            let _ = fs::remove_file(&carte);
            partis.push(son);
        }
        partis
    }
}

fn carte_de(fichier: &str) -> String {
    fichier.replace(".wav", ".json")
}

#[cfg(test)]
mod essais;
