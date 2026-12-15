//! Repris de tests/montage-sounds.mjs et runner/tests/test_import_sound.py.

use super::*;
use crate::essais_communs::{ffmpeg_d_essai, lavfi};

#[test]
fn un_nom_un_projet_un_fichier_verifies() {
    assert_eq!(nom_du_son(" pluie d’été.MP3 ").unwrap(), "pluie d’été.MP3");
    assert_eq!(nom_du_son("film.mkv").unwrap(), "film.mkv");
    assert_eq!(nom_du_son("../x.wav").unwrap_err().code, Code::NomFichierInvalide);
    assert_eq!(nom_du_son("").unwrap_err().code, Code::NomFichierInvalide);
    assert_eq!(nom_du_son("notes.txt").unwrap_err().code, Code::SonFormat);
    assert!(projet("inbox").is_ok());
    assert!(projet("129dd11b-90e5-48d3-9407-990310f8b175").is_ok());
    assert!(projet("../autre").is_err());
    assert!(projet("129DD11B-90E5-48D3-9407-990310F8B175").is_err());
    assert!(fichier_son("129dd11b-90e5-48d3-9407-990310f8b175.wav"));
    assert!(!fichier_son("129dd11b-90e5-48d3-9407-990310f8b175.json"));
    assert!(!fichier_son("son.wav"));
}

#[tokio::test]
async fn un_fichier_envoye_est_ecrit_a_cote_des_bobines_avec_sa_carte() {
    let Some(ffmpeg) = ffmpeg_d_essai("un son apporté").await else {
        return;
    };
    let dossier = tempfile::tempdir().unwrap();
    let sons = Sons::new(&dossier.path().join("données"));
    let travail = dossier.path().join("travail");
    let annulation = Annulation::new();
    // Une vidéo dont le son seul est gardé, à 96 kHz : ramené à 48, stéréo gardé.
    let envoye = lavfi(
        &ffmpeg,
        &dossier.path().join("envoyé.mkv"),
        &[
            "color=c=red:size=64x64:rate=24:duration=1.5",
            "sine=frequency=440:sample_rate=96000:duration=1.5",
        ],
        &[
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "pcm_s16le",
            "-ac",
            "2",
        ],
    )
    .await;
    let carte = sons
        .ajouter(&ffmpeg, "inbox", "Pluie été.mkv", &envoye, &travail, &annulation)
        .await
        .unwrap();
    assert!(!envoye.exists(), "ce qui a été envoyé part");
    assert_eq!(
        (carte.rate, carte.channels, carte.name.as_str()),
        (48_000, 2, "Pluie été.mkv")
    );
    assert!((carte.seconds - 1.5).abs() < 0.01, "{}", carte.seconds);
    assert_eq!(Onde::depuis(&carte.wave).unwrap().levels.len(), 18);
    let chemin = sons.chemin("inbox", &carte.file).unwrap();
    let lu = sonde::sonder(&ffmpeg, &chemin, &annulation).await.unwrap();
    assert!(lu.video.is_none());
    assert_eq!(lu.son.unwrap().frequence, 48_000);
    assert_eq!(sons.carte("inbox", &carte.file).unwrap(), carte);
    let liste = sons.liste("inbox").unwrap();
    assert_eq!(liste.len(), 1);
    assert_eq!(liste[0].file, carte.file);
    assert_eq!(fs::read_dir(&travail).unwrap().count(), 0, "rien laissé");
    // Mono reste mono, à sa fréquence.
    let mono = lavfi(
        &ffmpeg,
        &dossier.path().join("mono.wav"),
        &["sine=frequency=330:sample_rate=22050:duration=1"],
        &[],
    )
    .await;
    let carte = sons
        .ajouter(&ffmpeg, "inbox", "mono.wav", &mono, &travail, &annulation)
        .await
        .unwrap();
    assert_eq!((carte.rate, carte.channels), (22_050, 1));
}

#[tokio::test]
async fn un_fichier_refuse_est_dit_et_rien_ne_reste() {
    let Some(ffmpeg) = ffmpeg_d_essai("un son refusé").await else {
        return;
    };
    let dossier = tempfile::tempdir().unwrap();
    let sons = Sons::new(&dossier.path().join("données"));
    let travail = dossier.path().join("travail");
    let annulation = Annulation::new();
    let muette = lavfi(
        &ffmpeg,
        &dossier.path().join("muette.mp4"),
        &["color=c=red:size=64x64:rate=24:duration=1"],
        &["-c:v", "libx264", "-pix_fmt", "yuv420p"],
    )
    .await;
    let silence = lavfi(
        &ffmpeg,
        &dossier.path().join("silence.wav"),
        &["anullsrc=duration=1"],
        &["-t", "1"],
    )
    .await;
    let texte = dossier.path().join("notes.mp3");
    fs::write(&texte, b"pas un son du tout").unwrap();
    for (fichier, dit) in [
        (muette, "Ce fichier ne contient aucun son."),
        (silence, "Le son de ce fichier est muet : rien à entendre."),
        (texte, "Ce fichier ne se lit pas : ce n’est ni un son ni une vidéo."),
    ] {
        let refus = sons
            .ajouter(&ffmpeg, "inbox", "x.mp3", &fichier, &travail, &annulation)
            .await
            .unwrap_err();
        assert_eq!(refus.texte(), dit);
        assert!(!fichier.exists());
    }
    assert!(sons.liste("inbox").unwrap().is_empty());
    assert_eq!(fs::read_dir(&travail).unwrap().count(), 0);
    assert_eq!(
        sons.carte("inbox", "129dd11b-90e5-48d3-9407-990310f8b175.wav")
            .unwrap_err()
            .code,
        Code::SonImporteAbsent
    );
    assert_eq!(
        sons.chemin("inbox", "../x.wav").unwrap_err().code,
        Code::SonImporteInvalide
    );
}

fn vieillir(chemin: &Path, jours: u64) {
    let quand = SystemTime::now() - Duration::from_secs(jours * 24 * 60 * 60);
    fs::File::options()
        .write(true)
        .open(chemin)
        .unwrap()
        .set_modified(quand)
        .unwrap();
}

#[tokio::test]
async fn un_son_qu_aucune_bobine_ne_nomme_part_une_semaine_apres() {
    let dossier = tempfile::tempdir().unwrap();
    let sons = Sons::new(dossier.path());
    let ici = dossier.path().join("montages").join("inbox").join("sons");
    fs::create_dir_all(&ici).unwrap();
    let ids = [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
    ];
    for id in ids {
        fs::write(ici.join(format!("{id}.wav")), b"RIFF").unwrap();
        fs::write(ici.join(format!("{id}.json")), b"{}").unwrap();
    }
    fs::write(ici.join("x.json.abc.tmp"), b"").unwrap();
    // Le premier : nommé ; le deuxième : plus nommé depuis huit jours ; le troisième : depuis trois jours.
    vieillir(&ici.join(format!("{}.json", ids[0])), 30);
    vieillir(&ici.join(format!("{}.json", ids[1])), 8);
    vieillir(&ici.join(format!("{}.json", ids[2])), 3);
    vieillir(&ici.join("x.json.abc.tmp"), 2);
    let nomme: BTreeSet<String> = [format!("{}.wav", ids[0])].into();
    let partis = sons
        .balayer(
            |_| {
                let nomme = nomme.clone();
                async move { Some(nomme) }
            },
            SystemTime::now(),
        )
        .await;
    assert_eq!(partis, [("inbox".to_owned(), format!("{}.wav", ids[1]))]);
    assert!(ici.join(format!("{}.wav", ids[0])).exists());
    assert!(!ici.join(format!("{}.json", ids[1])).exists());
    assert!(ici.join(format!("{}.wav", ids[2])).exists());
    assert!(!ici.join("x.json.abc.tmp").exists());
    // Une bobine illisible : rien ne part du projet.
    vieillir(&ici.join(format!("{}.json", ids[2])), 9);
    assert!(sons.balayer(|_| async { None }, SystemTime::now()).await.is_empty());
    // Gardé de nouveau par une bobine : une semaine de plus.
    sons.toucher("inbox", [format!("{}.wav", ids[2]).as_str()]);
    assert!(
        sons.balayer(|_| async { Some(BTreeSet::new()) }, SystemTime::now())
            .await
            .iter()
            .all(|(_, fichier)| !fichier.starts_with("3333"))
    );
}
