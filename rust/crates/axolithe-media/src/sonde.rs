//! Ce que dit un fichier de lui-même, lu par ffprobe : ses flux, sa durée.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use axolithe_core::Annulation;
use serde_json::Value;

use crate::ffmpeg::{self, Echec, Ffmpeg, Lancement, args, fichier};

/// Le flux vidéo d'un fichier.
#[derive(Debug, Clone, PartialEq)]
pub struct Video {
    pub largeur: u32,
    pub hauteur: u32,
    /// Sa durée déclarée, en secondes.
    pub duree: Option<f64>,
    /// Quand il commence.
    pub debut: f64,
    /// Il dit ses couleurs (sa matrice), ou les a pleines (0 à 255) : sinon chaque lecteur les devine.
    pub couleurs_dites: bool,
}

/// Le premier flux son d'un fichier.
#[derive(Debug, Clone, PartialEq)]
pub struct Son {
    pub frequence: u32,
    pub canaux: u32,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Sonde {
    pub video: Option<Video>,
    pub son: Option<Son>,
    /// La durée du fichier entier.
    pub duree: Option<f64>,
}

fn nombre(valeur: Option<&Value>) -> Option<f64> {
    match valeur? {
        Value::String(texte) => texte.parse().ok(),
        Value::Number(nombre) => nombre.as_f64(),
        Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => None,
    }
    .filter(|nombre: &f64| nombre.is_finite())
}

/// Lit ce que ffprobe écrit (`-show_streams -show_format`, en JSON).
pub fn lire(texte: &[u8]) -> Option<Sonde> {
    let valeur: Value = serde_json::from_slice(texte).ok()?;
    let flux = valeur.get("streams")?.as_array()?;
    let de_genre = |genre: &str| {
        flux.iter()
            .find(|un| un.get("codec_type").and_then(Value::as_str) == Some(genre))
    };
    let video = de_genre("video").and_then(|un| {
        Some(Video {
            largeur: u32::try_from(un.get("width")?.as_u64()?).ok()?,
            hauteur: u32::try_from(un.get("height")?.as_u64()?).ok()?,
            duree: nombre(un.get("duration")),
            debut: nombre(un.get("start_time")).unwrap_or(0.0),
            couleurs_dites: un
                .get("color_space")
                .and_then(Value::as_str)
                .is_some_and(|espace| espace != "unknown")
                || un.get("color_range").and_then(Value::as_str) == Some("pc"),
        })
    });
    let son = de_genre("audio").map(|un| Son {
        frequence: nombre(un.get("sample_rate")).map_or(0, |frequence| frequence as u32),
        canaux: un
            .get("channels")
            .and_then(Value::as_u64)
            .map_or(0, |canaux| canaux as u32),
    });
    Some(Sonde {
        video,
        son,
        duree: nombre(valeur.get("format").and_then(|format| format.get("duration"))),
    })
}

/// Ce que des fichiers ont déjà dit, chacun avec sa taille et sa date : une bobine relit toutes ses prises à chaque
/// changement.
#[derive(Debug, Default)]
pub struct Sondes(Mutex<HashMap<PathBuf, (Marque, Sonde)>>);
type Marque = (u64, SystemTime);
/// Au-delà, tout est oublié (une bobine a 200 plans et 64 sons au plus).
const SONDES_MAX: usize = 2000;

/// Ce que dit le fichier `chemin`, ou pourquoi il ne se lit pas.
pub async fn sonder(ffmpeg: &Ffmpeg, chemin: &Path, annulation: &Annulation) -> Result<Sonde, Echec> {
    let tenir = || ffmpeg.sondes.0.lock().unwrap_or_else(PoisonError::into_inner);
    let marque = std::fs::metadata(chemin)
        .and_then(|infos| Ok((infos.len(), infos.modified()?)))
        .ok();
    if let Some((avant, sonde)) = tenir().get(chemin)
        && marque == Some(*avant)
    {
        return Ok(sonde.clone());
    }
    let mut arguments = args(["-v", "error", "-of", "json", "-show_streams", "-show_format"]);
    arguments.push(fichier(chemin));
    let lancement = Lancement {
        delai: Some(Duration::from_secs(60)),
        ..Lancement::default()
    };
    let sortie = ffmpeg::lancer(&ffmpeg.ffprobe, &arguments, lancement, annulation, |_| {}).await?;
    let sonde = lire(&sortie).ok_or_else(|| Echec::Erreur("ffprobe : réponse illisible".into()))?;
    if let Some(marque) = marque {
        let mut sondes = tenir();
        if sondes.len() >= SONDES_MAX {
            sondes.clear();
        }
        sondes.insert(chemin.to_path_buf(), (marque, sonde.clone()));
    }
    Ok(sonde)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn ce_que_ffprobe_dit_d_une_video_et_d_un_son() {
        let texte = br#"{"streams":[{"codec_type":"video","width":320,"height":180,"start_time":"0.000000","duration":"2.000000"},
            {"codec_type":"audio","sample_rate":"48000","channels":2}],"format":{"duration":"2.021000"}}"#;
        let sonde = lire(texte).unwrap();
        assert_eq!(
            sonde.video,
            Some(Video {
                largeur: 320,
                hauteur: 180,
                duree: Some(2.0),
                debut: 0.0,
                couleurs_dites: false
            })
        );
        assert_eq!(
            sonde.son,
            Some(Son {
                frequence: 48000,
                canaux: 2
            })
        );
        assert_eq!(sonde.duree, Some(2.021));
        let muet = lire(br#"{"streams":[{"codec_type":"video","width":2,"height":2}],"format":{}}"#).unwrap();
        assert!(muet.son.is_none() && muet.duree.is_none());
        assert!(lire(b"pas du json").is_none());
        let couleurs = |dit: &str| {
            let texte = format!(r#"{{"streams":[{{"codec_type":"video","width":2,"height":2{dit}}}],"format":{{}}}}"#);
            lire(texte.as_bytes()).unwrap().video.unwrap().couleurs_dites
        };
        assert!(couleurs(r#","color_space":"bt709","color_range":"tv""#));
        assert!(couleurs(r#","color_range":"pc""#));
        assert!(!couleurs(r#","color_space":"unknown","color_range":"tv""#));
    }
}
