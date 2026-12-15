//! Repris de runner/tests/test_film.py et tests/take-film.mjs.

use super::*;
use crate::essais_communs::{ffmpeg_d_essai, lavfi};

fn ton(secondes: f64, amplitude: f64) -> Vec<f32> {
    (0..(secondes * 12_000.0).round() as usize)
        .map(|rang| (amplitude * (2.0 * std::f64::consts::PI * 440.0 * rang as f64 / 12_000.0).sin()) as f32)
        .collect()
}

#[test]
fn le_son_douze_valeurs_par_seconde_sur_une_echelle_de_decibels() {
    let mut son = ton(1.0, 1.0);
    son.extend(vec![0.0; 12_000]);
    son.extend(ton(1.0, 0.1));
    let onde = onde_de(&son);
    assert_eq!((onde.rate, onde.sound, onde.levels.len()), (12, true, 36));
    let plein = arrondi((20.0 * (1.0 / 2f64.sqrt()).log10() - PLANCHER) / -PLANCHER * 100.0) as u8;
    assert!(
        onde.levels[0..12].iter().all(|niveau| *niveau == plein),
        "{:?}",
        &onde.levels[0..12]
    );
    assert!(onde.levels[12..24].iter().all(|niveau| *niveau == 0));
    let dixieme = arrondi(f64::from(plein) - 20.0 / -PLANCHER * 100.0) as u8;
    assert!(onde.levels[24..36].iter().all(|niveau| *niveau == dixieme));
    let muet = onde_de(&[0.0; 6000]);
    assert_eq!((muet.sound, muet.levels), (false, vec![0; 6]));
}

#[test]
fn une_onde_gardee_est_verifiee() {
    let bonne = serde_json::json!({ "rate": 12, "sound": true, "levels": [0, 50, 100] });
    assert_eq!(Onde::depuis(&bonne).unwrap().levels, [0, 50, 100]);
    for mauvaise in [
        serde_json::json!({ "rate": 10, "sound": true, "levels": [] }),
        serde_json::json!({ "rate": 12, "sound": "oui", "levels": [] }),
        serde_json::json!({ "rate": 12, "sound": true, "levels": [101] }),
        serde_json::json!({ "rate": 12, "sound": true, "levels": [1.5] }),
    ] {
        assert!(Onde::depuis(&mauvaise).is_none(), "{mauvaise}");
    }
}

#[test]
fn les_images_choisies_sont_celles_du_milieu_de_chaque_part() {
    // 50 images à 24 par seconde : les milieux de ses six parts tombent entre deux images, jamais sur une.
    let temps: Vec<f64> = (0..50).map(|rang| f64::from(rang) / 24.0).collect();
    assert_eq!(choisies(&temps, 0.0, 50.0 / 24.0, 6), [4, 12, 20, 29, 37, 45]);
    // Plus de parts que d'images : la même image, et les dernières la dernière.
    let trois = [0.0, 1.0 / 3.0, 2.0 / 3.0];
    assert_eq!(choisies(&trois, 0.0, 1.0, 9), [0, 0, 0, 1, 1, 1, 2, 2, 2]);
    assert_eq!(choisies(&trois, 0.0, 1.2, 4), [0, 1, 2, 2]);
    // Deux par seconde, quatre au moins, 48 au plus.
    assert_eq!(nombre_d_images(50.0 / 24.0), 5);
    assert_eq!(nombre_d_images(1.0), 4);
    assert_eq!(nombre_d_images(5.0), 10);
    assert_eq!(nombre_d_images(600.0), 48);
}

#[tokio::test]
async fn une_video_avec_son_donne_les_deux() {
    let Some(ffmpeg) = ffmpeg_d_essai("le film d'une prise").await else {
        return;
    };
    let dossier = tempfile::tempdir().unwrap();
    // L'image N a la lumière 16 + 4N : chaque image de la bande se reconnaît.
    let video = lavfi(
        &ffmpeg,
        &dossier.path().join("prise été.mkv"),
        &[
            "nullsrc=size=64x128:rate=24,geq=lum=16+4*N:cb=128:cr=128",
            "sine=frequency=440:duration=2",
        ],
        &[
            "-frames:v",
            "50",
            "-c:v",
            "libx264",
            "-qp",
            "0",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "pcm_s16le",
            "-t",
            "2.08",
        ],
    )
    .await;
    let annulation = Annulation::new();
    let travail = dossier.path().join("travail");
    let film = lire_film(&ffmpeg, &video, true, &travail, &annulation).await.unwrap();
    assert!(film.onde.sound);
    assert!(
        (24..=26).contains(&film.onde.levels.len()),
        "{}",
        film.onde.levels.len()
    );
    assert_eq!(film.images, 5);
    let bande = film.bande.unwrap();
    assert_eq!(&bande[..3], &[0xff, 0xd8, 0xff], "un JPEG");
    // Sa taille : cinq carrés côte à côte.
    let jpeg = dossier.path().join("bande.jpg");
    fs::write(&jpeg, &bande).unwrap();
    let sonde = crate::sonde::sonder(&ffmpeg, &jpeg, &annulation).await.unwrap();
    let video_bande = sonde.video.unwrap();
    assert_eq!((video_bande.largeur, video_bande.hauteur), (5 * COTE, COTE));
    let images = crate::essais_communs::images_rvb(&ffmpeg, &jpeg, (5 * COTE) as usize, COTE as usize).await;
    let gris: Vec<i32> = (0..5)
        .map(|part| crate::essais_communs::point(&images[0], (5 * COTE) as usize, part * COTE as usize + 62, 62)[0])
        .collect();
    // 2,083 s en cinq parts : leurs milieux tombent sur les images 5, 15, 25, 35 et 45 (prises, la dernière qui
    // commence avant ou à cet instant) ; 16 + 4N en luminance limitée, ramené au RVB plein.
    for (lumiere, rang) in gris.iter().zip([5, 15, 25, 35, 45]) {
        let voulu = (f64::from(4 * rang) * 255.0 / 219.0).round() as i32;
        assert!((lumiere - voulu).abs() <= 6, "{gris:?}");
    }
    assert_eq!(fs::read_dir(&travail).unwrap().count(), 0, "rien laissé");
    // Le son seul, sans images.
    let son = lavfi(
        &ffmpeg,
        &dossier.path().join("son.wav"),
        &["sine=frequency=440:duration=0.5"],
        &[],
    )
    .await;
    let film = lire_film(&ffmpeg, &son, false, &travail, &annulation).await.unwrap();
    assert_eq!((film.onde.sound, film.onde.levels.len(), film.images), (true, 6, 0));
    let refus = lire_film(&ffmpeg, &son, true, &travail, &annulation).await.unwrap_err();
    assert_eq!(refus.texte(), "Un son n’a pas d’images.");
    // Une vidéo sans son : pas d'onde.
    let muette = lavfi(
        &ffmpeg,
        &dossier.path().join("muette.mp4"),
        &["color=c=gray:size=64x64:rate=24:duration=1"],
        &["-c:v", "libx264", "-pix_fmt", "yuv420p"],
    )
    .await;
    let film = lire_film(&ffmpeg, &muette, true, &travail, &annulation).await.unwrap();
    assert_eq!((film.onde.sound, film.onde.levels.len(), film.images), (false, 0, 4));
    // Ce qui n'est ni une vidéo ni un son.
    let faux = dossier.path().join("notes.mp4");
    fs::write(&faux, b"not a video").unwrap();
    assert_eq!(
        lire_film(&ffmpeg, &faux, true, &travail, &annulation)
            .await
            .unwrap_err()
            .texte(),
        "La prise n’a pas pu être lue."
    );
    let image = dossier.path().join("image.png");
    fs::write(&image, b"x").unwrap();
    assert_eq!(
        lire_film(&ffmpeg, &image, false, &travail, &annulation)
            .await
            .unwrap_err()
            .texte(),
        "Ce fichier n’est ni une vidéo ni un son lisible."
    );
}
