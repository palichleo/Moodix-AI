//! Les sons apportés de l'ordinateur pour les bobines d'un projet (lib/montage-sounds.mjs, et
//! runner/video/import_sound.py que FFmpeg remplace) : un fichier déposé sur la piste « Audio » de la Bobine est un son
//! de cette bobine, rien d'autre. Ce n'est pas une prise : ni dans la galerie, ni numéroté.
//!
//! Copié une fois dans le dossier des bobines de son projet, `montages/<projet>/sons/<id>.wav` (du dossier des
//! données, comme avant), écrit en WAV PCM 16 bits à sa fréquence (48 kHz au plus), mono ou stéréo : le seul genre de
//! son que l'application joue ; le fichier d'où il vient n'est plus jamais lu. À côté, `<id>.json` : `{ version, file,
//! name, seconds, rate, channels, wave, createdAt }`, son nom sur l'ordinateur et son onde comme une prise l'a.
//!
//! Il part quand plus aucune bobine de son projet ne le nomme, à un lancement (`balayer`), une semaine au moins après
//! la dernière fois qu'une bobine qui le nommait a été gardée (`toucher`) : jamais tant qu'un « Annuler » de sa page
//! peut encore le reposer.

use std::collections::BTreeSet;
use std::fs;
use std::io::{self, Read as _, Seek as _, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use moodix_core::{Annulation, Code, Probleme};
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

/// Un identifiant de Moodix (UUID en minuscules).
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

/// Un projet tel qu'un chemin le dit : « inbox » ou son identifiant.
pub fn projet(texte: &str) -> Result<&str, Probleme> {
    if texte == "inbox" || identifiant(texte) {
        Ok(texte)
    } else {
        Err(Probleme::new(Code::ProjetInvalide))
    }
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

/// Les sons apportés de tous les projets : `<données>/montages`.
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

    fn dossier_de(&self, projet: &str) -> PathBuf {
        self.dossier.join(projet).join("sons")
    }

    /// Un projet qui part : ses sons suivent ses bobines dans `vers` (`moveProject` de lib/montages.mjs), chacun
    /// nommé par un identifiant à lui, jamais écrit par-dessus un autre ; son dossier part une fois vide.
    pub fn deplacer_projet(&self, de: &str, vers: &str) -> io::Result<usize> {
        let (source, cible) = (
            self.dossier_de(projet(de).map_err(io::Error::other)?),
            self.dossier_de(projet(vers).map_err(io::Error::other)?),
        );
        if source == cible {
            return Ok(0);
        }
        let noms = match fs::read_dir(&source) {
            Ok(lus) => lus
                .filter_map(Result::ok)
                .map(|entree| entree.file_name())
                .collect::<Vec<_>>(),
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(0),
            Err(erreur) => return Err(erreur),
        };
        let mut deplaces = 0;
        for nom in noms {
            let place = cible.join(&nom);
            if fs::symlink_metadata(&place).is_ok() {
                continue;
            }
            fs::create_dir_all(&cible)?;
            moodix_core::fichiers::renommer_avec_reessai(&source.join(&nom), &place, 50)?;
            deplaces += 1;
        }
        let _ = fs::remove_dir(&source);
        if let Some(parent) = source.parent() {
            let _ = fs::remove_dir(parent);
        }
        Ok(deplaces)
    }

    /// Le fichier `envoye` (reçu de la page, `nom` sur l'ordinateur), apporté aux bobines de `projet` : sa carte.
    /// `travail` : un dossier de l'application où il est converti. Ce qui a été envoyé part dans tous les cas.
    pub async fn ajouter(
        &self,
        ffmpeg: &Ffmpeg,
        projet: &str,
        nom: &str,
        envoye: &Path,
        travail: &Path,
        annulation: &Annulation,
    ) -> Result<Carte, Probleme> {
        let projet = self::projet(projet)?;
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
            let ici = self.dossier_de(projet);
            fs::create_dir_all(&ici).map_err(Probleme::interne)?;
            // Le son d'abord, puis ce qui le dit : un son sans carte part à un lancement, jamais une carte sans son.
            let vers = ici.join(&carte.file);
            if moodix_core::fichiers::renommer_avec_reessai(&sortie, &vers, moodix_core::fichiers::ESSAIS_DONNEES)
                .is_err()
            {
                fs::copy(&sortie, &vers).map_err(Probleme::interne)?;
            }
            let texte = serde_json::to_vec(&carte).map_err(Probleme::interne)?;
            moodix_core::fichiers::ecrire_entier(&ici.join(format!("{id}.json")), &texte).map_err(Probleme::interne)?;
            Ok(carte)
        }
        .await;
        let _ = fs::remove_dir_all(&dossier);
        let _ = fs::remove_file(envoye);
        fait
    }

    /// Ce qui est gardé du son `fichier` de `projet`.
    pub fn carte(&self, projet: &str, fichier: &str) -> Result<Carte, Probleme> {
        let projet = self::projet(projet)?;
        if !fichier_son(fichier) {
            return Err(Probleme::new(Code::SonImporteInvalide));
        }
        let chemin = self.dossier_de(projet).join(fichier.replace(".wav", ".json"));
        let texte = match fs::read(&chemin) {
            Ok(texte) => texte,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
                return Err(Probleme::new(Code::SonImporteAbsent));
            }
            Err(erreur) => return Err(Probleme::interne(erreur)),
        };
        let carte: Carte = serde_json::from_slice(&texte).map_err(|_| Probleme::new(Code::SonImporteAbime))?;
        if carte.file != fichier
            || carte.seconds.partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater)
            || Onde::depuis(&carte.wave).is_none()
        {
            return Err(Probleme::new(Code::SonImporteAbime));
        }
        Ok(carte)
    }

    /// Les sons gardés pour les bobines de `projet`, le dernier apporté d'abord.
    pub fn liste(&self, projet: &str) -> Result<Vec<Apporte>, Probleme> {
        let projet = self::projet(projet)?;
        let entrees = match fs::read_dir(self.dossier_de(projet)) {
            Ok(entrees) => entrees,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(erreur) => return Err(Probleme::interne(erreur)),
        };
        let mut trouves: Vec<Apporte> = entrees
            .flatten()
            .filter_map(|entree| {
                let nom = entree.file_name().to_string_lossy().into_owned();
                // Un son illisible laisse les autres : sa pièce dit qu'il est parti.
                fichier_son(&nom).then(|| self.carte(projet, &nom).ok()).flatten()
            })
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

    /// Le fichier du son `fichier` de `projet`, vérifié : un fichier, pas un lien.
    pub fn chemin(&self, projet: &str, fichier: &str) -> Result<PathBuf, Probleme> {
        let projet = self::projet(projet)?;
        if !fichier_son(fichier) {
            return Err(Probleme::new(Code::SonImporteInvalide));
        }
        let chemin = self.dossier_de(projet).join(fichier);
        match fs::symlink_metadata(&chemin) {
            Ok(infos) if infos.is_file() && !infos.file_type().is_symlink() => Ok(chemin),
            Ok(_) => Err(Probleme::new(Code::SonImporteInvalide)),
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Err(Probleme::new(Code::SonImporteAbsent)),
            Err(erreur) => Err(Probleme::interne(erreur)),
        }
    }

    /// Les sons `fichiers` de `projet` nommés par une bobine gardée maintenant : une semaine de plus avant de partir.
    pub fn toucher<'a>(&self, projet: &str, fichiers: impl IntoIterator<Item = &'a str>) {
        let Ok(projet) = self::projet(projet) else { return };
        for fichier in fichiers.into_iter().filter(|fichier| fichier_son(fichier)) {
            let carte = self.dossier_de(projet).join(fichier.replace(".wav", ".json"));
            if let Ok(ouvert) = fs::File::options().write(true).open(&carte) {
                let _ = ouvert.set_modified(SystemTime::now());
            }
        }
    }

    /// À un lancement : les sons qu'aucune bobine ne nomme plus (`nommes(projet)` : les fichiers que nomment ses
    /// bobines, corbeille et Archives comprises, ou rien quand l'une d'elles ne se lit pas : rien ne part alors de ce
    /// projet), une semaine après qu'une bobine qui le nommait a été gardée la dernière fois ; et ce qu'une écriture
    /// arrêtée a laissé. Rend ce qui est parti : (projet, fichier).
    pub async fn balayer<F, Fut>(&self, mut nommes: F, maintenant: SystemTime) -> Vec<(String, String)>
    where
        F: FnMut(String) -> Fut,
        Fut: std::future::Future<Output = Option<BTreeSet<String>>>,
    {
        let mut partis = Vec::new();
        let Ok(projets) = fs::read_dir(&self.dossier) else {
            return partis;
        };
        let age = |chemin: &Path| {
            fs::metadata(chemin)
                .and_then(|infos| infos.modified())
                .ok()
                .and_then(|quand| maintenant.duration_since(quand).ok())
        };
        for entree in projets.flatten() {
            let projet = entree.file_name().to_string_lossy().into_owned();
            if self::projet(&projet).is_err() || !entree.path().is_dir() {
                continue;
            }
            let ici = self.dossier_de(&projet);
            let Ok(noms) = fs::read_dir(&ici) else { continue };
            let Some(nommes) = nommes(projet.clone()).await else {
                continue;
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
                partis.push((projet.clone(), son));
            }
        }
        partis
    }
}

#[cfg(test)]
mod essais;
