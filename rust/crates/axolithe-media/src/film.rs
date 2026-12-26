//! Le film d'une prise, ce que sa pièce montre sur la piste de la Bobine (lib/take-film.mjs et runner/video/film.py,
//! que FFmpeg remplace) : la force de son son (`Onde` : douze valeurs par seconde, de 0 à 100) et, pour une vidéo,
//! des images prises à intervalles réguliers, carrées, côte à côte dans un JPEG (`bande`).
//!
//! - L'onde : chaque douzième de seconde, la puissance (RMS) de mille échantillons du son lu en mono à 12 kHz, sur
//!   une échelle de décibels : 0 pour le silence (ou plus bas que -54 dB), 100 pour 0 dB. `sound: false` pour un
//!   fichier sans son, ou muet.
//! - La bande : deux images par seconde de vidéo, quatre au moins et 48 au plus, chacune celle qu'on voit au milieu de
//!   sa part du clip (la dernière qui commence avant), coupée carrée en son milieu, 124 pixels de côté.
//!
//! Lu une fois pour chaque prise, sur le processeur, sans modèle (le serveur le garde avec sa vignette).

pub mod gardes;

use std::fs;
use std::path::Path;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use serde::Serialize;

use crate::ffmpeg::{self, Echec, Ffmpeg, Lancement, args, debut, fichier};
use crate::sonde::{self, Sonde};

/// Douze valeurs par seconde.
pub const CADENCE_ONDE: u32 = 12;
/// Le plus long son dont l'onde est gardée : deux heures.
pub const ONDE_MAX: usize = CADENCE_ONDE as usize * 7200;
const HERTZ: u32 = 12_000;
const PLANCHER: f64 = -54.0;
const PAR_SECONDE: f64 = 2.0;
const MOINS: u32 = 4;
const PLUS: u32 = 48;
/// Le côté d'une image de la bande : 62 pixels sur la piste, nette sur un écran de double densité.
pub const COTE: u32 = 124;
pub const VIDEOS: &[&str] = &["mp4", "webm", "mov", "mkv"];
pub const SONS: &[&str] = &["wav", "mp3", "flac", "ogg", "oga", "opus", "m4a", "aac"];
/// Le plus long qu'une lecture peut durer.
const DELAI: Duration = Duration::from_secs(120);

/// L'onde d'une prise, telle que la page la lit (`{ rate, sound, levels }`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Onde {
    pub rate: u32,
    pub sound: bool,
    pub levels: Vec<u8>,
}

impl Onde {
    /// Une onde lue d'ailleurs (gardée sur le disque), vérifiée ; rien si elle n'est pas formée comme les nôtres.
    pub fn depuis(valeur: &serde_json::Value) -> Option<Onde> {
        if valeur.get("rate")?.as_u64()? != u64::from(CADENCE_ONDE) {
            return None;
        }
        let sound = valeur.get("sound")?.as_bool()?;
        let niveaux = valeur.get("levels")?.as_array()?;
        if niveaux.len() > ONDE_MAX {
            return None;
        }
        let levels = niveaux
            .iter()
            .map(|niveau| {
                niveau
                    .as_u64()
                    .filter(|niveau| *niveau <= 100)
                    .map(|niveau| niveau as u8)
            })
            .collect::<Option<Vec<u8>>>()?;
        Some(Onde {
            rate: CADENCE_ONDE,
            sound,
            levels,
        })
    }
}

/// Le film d'une prise : son onde et, pour une vidéo, sa bande d'images (JPEG) et leur nombre.
#[derive(Debug, Clone)]
pub struct FilmPrise {
    pub onde: Onde,
    pub bande: Option<Vec<u8>>,
    pub images: u32,
}

/// L'arrondi de NumPy (au pair).
fn arrondi(valeur: f64) -> f64 {
    valeur.round_ties_even()
}

/// L'onde d'échantillons mono à 12 kHz.
pub fn onde_de(echantillons: &[f32]) -> Onde {
    let fenetre = (HERTZ / CADENCE_ONDE) as usize;
    let compte = echantillons.len().div_ceil(fenetre);
    let mut levels = Vec::with_capacity(compte);
    for morceau in echantillons.chunks(fenetre) {
        // (Le dernier douzième est souvent plus court : sa puissance est celle de ce qu'il tient.)
        let somme: f64 = morceau.iter().map(|valeur| f64::from(*valeur).powi(2)).sum();
        let puissance = (somme / morceau.len() as f64).sqrt();
        let decibels = 20.0 * puissance.max(1e-12).log10();
        levels.push(arrondi((decibels - PLANCHER) / -PLANCHER * 100.0).clamp(0.0, 100.0) as u8);
    }
    Onde {
        rate: CADENCE_ONDE,
        sound: levels.iter().any(|niveau| *niveau > 0),
        levels,
    }
}

fn extension(chemin: &Path) -> String {
    chemin
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn lancement() -> Lancement<'static> {
    Lancement {
        delai: Some(DELAI),
        ..Lancement::default()
    }
}

/// Le son de `chemin` en mono à 12 kHz.
async fn echantillons(ffmpeg: &Ffmpeg, chemin: &Path, annulation: &Annulation) -> Result<Vec<f32>, Echec> {
    let mut arguments = debut();
    arguments.push("-i".into());
    arguments.push(fichier(chemin));
    arguments.extend(args([
        "-vn", "-map", "0:a:0", "-ac", "1", "-ar", "12000", "-f", "f32le", "pipe:1",
    ]));
    let octets = ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement(), annulation, |_| {}).await?;
    Ok(octets
        .as_chunks::<4>()
        .0
        .iter()
        .map(|morceau| f32::from_le_bytes(*morceau))
        .collect())
}

/// L'onde du son de `chemin` (rien de son : pas de son).
pub async fn onde(ffmpeg: &Ffmpeg, chemin: &Path, sonde: &Sonde, annulation: &Annulation) -> Result<Onde, Echec> {
    if sonde.son.is_none() {
        return Ok(Onde {
            rate: CADENCE_ONDE,
            sound: false,
            levels: Vec::new(),
        });
    }
    Ok(onde_de(&echantillons(ffmpeg, chemin, annulation).await?))
}

/// Les instants des images d'une vidéo (dans l'ordre où on les voit) et la fin de la dernière, lus de ses paquets
/// sans rien décoder.
async fn instants(ffmpeg: &Ffmpeg, chemin: &Path, annulation: &Annulation) -> Result<(Vec<f64>, f64), Echec> {
    let mut arguments = args([
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts_time,duration_time",
        "-of",
        "csv=p=0",
    ]);
    arguments.push(fichier(chemin));
    let texte = ffmpeg::lancer(&ffmpeg.ffprobe, &arguments, lancement(), annulation, |_| {}).await?;
    let mut temps = Vec::new();
    let mut fin = 0f64;
    for ligne in String::from_utf8_lossy(&texte).lines() {
        let mut parts = ligne.split(',');
        let Some(Ok(instant)) = parts.next().map(str::parse::<f64>) else {
            continue;
        };
        let duree = parts.next().and_then(|duree| duree.parse::<f64>().ok()).unwrap_or(0.0);
        fin = fin.max(instant + duree);
        temps.push(instant);
    }
    temps.sort_by(f64::total_cmp);
    Ok((temps, fin))
}

/// Pour chaque part du clip, le rang de l'image choisie : la dernière qui commence avant son milieu (la première si
/// aucune) ; les parts après la dernière image (une durée déclarée un peu plus longue que les images) : la dernière.
pub fn choisies(temps: &[f64], debut: f64, secondes: f64, compte: u32) -> Vec<usize> {
    let mut choix = Vec::new();
    if temps.is_empty() {
        return choix;
    }
    for rang in 0..compte {
        let milieu = debut + (f64::from(rang) + 0.5) * secondes / f64::from(compte);
        let avant = temps.iter().take_while(|instant| **instant <= milieu).count();
        choix.push(avant.saturating_sub(1).min(temps.len() - 1));
    }
    choix
}

/// Combien d'images dans la bande d'un clip de `secondes`.
pub fn nombre_d_images(secondes: f64) -> u32 {
    ((secondes * PAR_SECONDE - 1e-9).ceil().max(0.0) as u32).clamp(MOINS, PLUS)
}

/// Un refus dit à l'utilisateur, dans ses mots.
fn illisible(raison: &str) -> Probleme {
    Probleme::new(Code::PriseIllisible).avec("raison", raison)
}

/// Ce que FFmpeg n'a pas pu faire : sa raison au journal, une phrase à l'utilisateur.
fn pourquoi(echec: Echec) -> Probleme {
    match echec {
        Echec::Erreur(raison) => {
            tracing::info!("film d'une prise illisible : {raison}");
            illisible("La prise n’a pas pu être lue.")
        }
        autre @ (Echec::Annule | Echec::Delai | Echec::DisquePlein(_) | Echec::Lancement(_)) => {
            autre.probleme(Code::PriseIllisible)
        }
    }
}

/// La bande d'images de la vidéo `chemin` : (le JPEG, ses images).
async fn bande(
    ffmpeg: &Ffmpeg,
    chemin: &Path,
    sonde: &Sonde,
    travail: &Path,
    annulation: &Annulation,
) -> Result<(Vec<u8>, u32), Probleme> {
    let Some(video) = &sonde.video else {
        return Err(illisible("Ce fichier ne contient pas de vidéo."));
    };
    let (temps, fin) = instants(ffmpeg, chemin, annulation).await.map_err(pourquoi)?;
    if temps.is_empty() {
        return Err(illisible("Cette vidéo ne contient aucune image lisible."));
    }
    let debut_video = video.debut;
    let secondes = video.duree.or(sonde.duree).unwrap_or((fin - debut_video).max(0.0));
    let compte = nombre_d_images(secondes);
    let choix = choisies(&temps, debut_video, secondes, compte);
    let mut uniques: Vec<usize> = choix.clone();
    uniques.dedup();
    // Les images choisies seulement, décodées une fois, à leur taille carrée.
    let selection: Vec<String> = uniques.iter().map(|rang| format!("eq(n\\,{rang})")).collect();
    let filtre = format!(
        "select='{}',scale={COTE}:{COTE}:force_original_aspect_ratio=increase:flags=lanczos,crop={COTE}:{COTE}",
        selection.join("+")
    );
    let mut arguments = debut();
    arguments.push("-i".into());
    arguments.push(fichier(chemin));
    arguments.extend(args([
        "-map",
        "0:v:0",
        "-vf",
        filtre.as_str(),
        "-fps_mode",
        "passthrough",
    ]));
    arguments.extend(args(["-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]));
    let brutes = ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement(), annulation, |_| {})
        .await
        .map_err(pourquoi)?;
    let taille = (COTE * COTE * 3) as usize;
    let images: Vec<&[u8]> = brutes.chunks_exact(taille).collect();
    if images.is_empty() {
        return Err(illisible("Cette vidéo ne contient aucune image lisible."));
    }
    // Côte à côte, chaque part avec son image (une image répétée pour plusieurs parts).
    let largeur = (COTE * compte) as usize;
    let mut bande = vec![0u8; largeur * COTE as usize * 3];
    for (part, rang) in choix.iter().enumerate() {
        let unique = uniques
            .iter()
            .position(|un| un == rang)
            .unwrap_or(0)
            .min(images.len() - 1);
        let image = images[unique];
        for ligne in 0..COTE as usize {
            let de = ligne * COTE as usize * 3;
            let vers = (ligne * largeur + part * COTE as usize) * 3;
            bande[vers..vers + COTE as usize * 3].copy_from_slice(&image[de..de + COTE as usize * 3]);
        }
    }
    let brut = travail.join("bande.rgb");
    let jpeg = travail.join("bande.jpg");
    fs::write(&brut, &bande).map_err(Probleme::interne)?;
    let mut arguments = debut();
    let dimensions = format!("{largeur}x{COTE}");
    arguments.extend(args([
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        dimensions.as_str(),
        "-i",
    ]));
    arguments.push(fichier(&brut));
    arguments.extend(args(["-frames:v", "1", "-q:v", "3", "-f", "image2", "-c:v", "mjpeg"]));
    arguments.push(fichier(&jpeg));
    ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement(), annulation, |_| {})
        .await
        .map_err(pourquoi)?;
    let octets = fs::read(&jpeg).map_err(Probleme::interne)?;
    Ok((octets, compte))
}

/// Le film de la prise `chemin` : son onde, et sa bande si `avec_images` (une vidéo). `travail` : un dossier de
/// l'application où ses fichiers passent, puis partent. Un refus dit pourquoi, dans les mots de l'utilisateur.
pub async fn lire_film(
    ffmpeg: &Ffmpeg,
    chemin: &Path,
    avec_images: bool,
    travail: &Path,
    annulation: &Annulation,
) -> Result<FilmPrise, Probleme> {
    let genre = extension(chemin);
    let video = VIDEOS.contains(&genre.as_str());
    if !(video || SONS.contains(&genre.as_str())) || !chemin.is_file() {
        return Err(illisible("Ce fichier n’est ni une vidéo ni un son lisible."));
    }
    if avec_images && !video {
        return Err(illisible("Un son n’a pas d’images."));
    }
    let dossier = travail.join(format!("film-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    let fait = async {
        let sonde = sonde::sonder(ffmpeg, chemin, annulation).await.map_err(pourquoi)?;
        let onde = onde(ffmpeg, chemin, &sonde, annulation).await.map_err(pourquoi)?;
        if onde.levels.len() > ONDE_MAX {
            return Err(illisible("L’onde de la prise est illisible."));
        }
        if !avec_images {
            return Ok(FilmPrise {
                onde,
                bande: None,
                images: 0,
            });
        }
        let (bande, images) = bande(ffmpeg, chemin, &sonde, &dossier, annulation).await?;
        Ok(FilmPrise {
            onde,
            bande: Some(bande),
            images,
        })
    }
    .await;
    let _ = fs::remove_dir_all(&dossier);
    fait
}

#[cfg(test)]
mod essais;
