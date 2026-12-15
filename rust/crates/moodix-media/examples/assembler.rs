//! Assemble un film décrit en JSON, comme le moteur Python le recevait (lib/montages.mjs `assemblyOf`) : pour
//! comparer l'ancien export et le nouveau sur les mêmes bobines (rust/PORTAGE.md, « La comparaison des films »).
//!
//!     cargo run -p moodix-media --example assembler -- DEMANDE.json SORTIE.mp4 FFMPEG FFPROBE [libx264|carte]

use std::path::PathBuf;
use std::time::{Duration, Instant};

use moodix_core::Annulation;
use moodix_media::assemblage::{
    Cadre, Demande, Ecriture, Filigrane, GenrePlan, PlanDemande, SonDemande, Travail, assembler,
};
use moodix_media::ffmpeg::{Encodeur, Ffmpeg, Origine};
use serde_json::Value;

fn nombre(valeur: &Value, cle: &str) -> f64 {
    valeur.get(cle).and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn chemin(valeur: &Value) -> PathBuf {
    PathBuf::from(valeur.get("path").and_then(Value::as_str).unwrap_or_default())
}

fn demande(json: &Value) -> Demande {
    let entier = |cle| u32::try_from(json.get(cle).and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0);
    let liste = |cle| json.get(cle).and_then(Value::as_array).cloned().unwrap_or_default();
    Demande {
        largeur: entier("width"),
        hauteur: entier("height"),
        cadence: entier("fps"),
        plans: liste("plans")
            .iter()
            .map(|plan| PlanDemande {
                chemin: chemin(plan),
                a: plan.get("at").and_then(Value::as_f64),
                genre: if plan.get("kind").and_then(Value::as_str) == Some("image") {
                    GenrePlan::Image
                } else {
                    GenrePlan::Video
                },
                de: nombre(plan, "from"),
                jusqua: nombre(plan, "to"),
                cadre: if plan.get("frame").and_then(Value::as_str) == Some("fill") {
                    Cadre::Remplit
                } else {
                    Cadre::Ajuste
                },
                volume: nombre(plan, "volume"),
                deja_marque: plan.get("watermarked") == Some(&Value::Bool(true)),
            })
            .collect(),
        sons: liste("sounds")
            .iter()
            .map(|son| SonDemande {
                chemin: chemin(son),
                a: nombre(son, "at"),
                de: nombre(son, "from"),
                jusqua: nombre(son, "to"),
                volume: nombre(son, "volume"),
            })
            .collect(),
        filigrane: json
            .get("watermark")
            .and_then(Value::as_str)
            .and_then(Filigrane::depuis_nom),
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let [entree, sortie, ffmpeg, ffprobe, ..] = arguments.as_slice() else {
        return Err("DEMANDE.json SORTIE.mp4 FFMPEG FFPROBE [libx264|carte]".into());
    };
    let json: Value = serde_json::from_slice(&std::fs::read(entree)?)?;
    let trouve = Ffmpeg::verifier(PathBuf::from(ffmpeg), PathBuf::from(ffprobe), Origine::Systeme)
        .await
        .ok_or("ce FFmpeg ne convient pas")?;
    let trouve = match arguments.get(4).map(String::as_str) {
        Some("carte") => trouve,
        _ => trouve.avec_encodeur(Encodeur::Libx264),
    };
    let travail = std::env::temp_dir().join("moodix-assembler");
    let annulation = Annulation::new();
    let debut = Instant::now();
    let fait = assembler(
        &demande(&json),
        &PathBuf::from(sortie),
        Ecriture::Remplace,
        &Travail {
            ffmpeg: &trouve,
            travail: &travail,
            annulation: &annulation,
            priorite_basse: false,
            delai: Some(Duration::from_secs(3600)),
            processeur_seul: false,
        },
        |_, _| {},
    )
    .await
    .map_err(|probleme| probleme.to_string())?;
    println!(
        "{{\"secondes\":{},\"images\":{},\"encodeur\":\"{}\",\"duree_ms\":{}}}",
        fait.secondes,
        fait.images,
        fait.encodeur.nom(),
        debut.elapsed().as_millis()
    );
    Ok(())
}
