//! Les routes des médias, le serveur lancé pour de vrai : les sons apportés de l'ordinateur pour les bobines
//! (tests/montage-sounds.mjs, ce qui passe par le serveur). La conversion demande FFmpeg : sans lui, l'essai le dit
//! et vérifie seulement les refus.

#![cfg(test)]

use std::path::Path;
use std::time::Duration;

use axolithe_core::chemins::Dossiers;
use axolithe_core::file::Genre;
use axolithe_essais::{AU_PLUS, attendre_au_plus, attendre_que};
use axolithe_server::{Lance, Options, lancer};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

/// Le plus long qu'un film d'essai se fait attendre : encodé à la plus basse priorité, il passe après tout le reste.
const FILM: Duration = Duration::from_secs(20 * 60);

struct Reponse {
    statut: u16,
    entetes: Vec<(String, String)>,
    corps: Vec<u8>,
}

impl Reponse {
    fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes
            .iter()
            .find(|(cle, _)| cle.eq_ignore_ascii_case(nom))
            .map(|(_, valeur)| valeur.as_str())
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.corps).unwrap()
    }
}

async fn demander(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &[u8]) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\n",
        corps.len(),
        lance.adresse.port(),
        lance.etat.jeton
    );
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    texte.push_str("\r\n");
    flux.write_all(texte.as_bytes()).await.unwrap();
    flux.write_all(corps).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|morceau| morceau == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8(octets[..fin].to_vec()).unwrap();
    let mut lignes = tete.lines();
    let statut = lignes.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let entetes = lignes
        .filter_map(|ligne| ligne.split_once(':'))
        .map(|(nom, valeur)| (nom.trim().to_string(), valeur.trim().to_string()))
        .collect();
    Reponse {
        statut,
        entetes,
        corps: octets[fin + 4..].to_vec(),
    }
}

/// Un WAV PCM 16 bits mono à 8 kHz : une seconde de la note la.
fn wav() -> Vec<u8> {
    let donnees: Vec<u8> = (0..8000)
        .flat_map(|rang| {
            let valeur = (0.5 * (2.0 * std::f64::consts::PI * 440.0 * f64::from(rang) / 8000.0).sin() * 32767.0) as i16;
            valeur.to_le_bytes()
        })
        .collect();
    let mut octets = b"RIFF".to_vec();
    octets.extend_from_slice(&(36 + donnees.len() as u32).to_le_bytes());
    octets.extend_from_slice(b"WAVEfmt ");
    octets.extend_from_slice(&16u32.to_le_bytes());
    octets.extend_from_slice(&1u16.to_le_bytes());
    octets.extend_from_slice(&1u16.to_le_bytes());
    octets.extend_from_slice(&8000u32.to_le_bytes());
    octets.extend_from_slice(&16000u32.to_le_bytes());
    octets.extend_from_slice(&2u16.to_le_bytes());
    octets.extend_from_slice(&16u16.to_le_bytes());
    octets.extend_from_slice(b"data");
    octets.extend_from_slice(&(donnees.len() as u32).to_le_bytes());
    octets.extend(donnees);
    octets
}

async fn lancer_dans(donnees: &Path) -> Lance {
    let page = donnees.join("page");
    std::fs::create_dir_all(&page).unwrap();
    std::fs::write(page.join("index.html"), "<!doctype html><title>Axolithe</title>").unwrap();
    let dossiers = Dossiers::depuis(donnees.join("données"), None, page);
    lancer(Options {
        port: 0,
        dossiers,
        coffre: axolithe_server::ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap()
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

#[tokio::test]
async fn un_son_apporte_est_garde_liste_servi_avec_son_onde() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_dans(dossier.path()).await;
    let vide = demander(&lance, "GET /api/montage-sounds", &[], b"").await;
    assert_eq!((vide.statut, vide.json()), (200, serde_json::json!({ "sounds": [] })));
    // Les refus, avant toute conversion.
    let importer = |nom: &'static str, corps: Vec<u8>| {
        let lance = &lance;
        async move {
            demander(
                lance,
                "POST /api/montages/import-sound",
                &[("X-Sound-Name", nom), ("Content-Type", "application/octet-stream")],
                &corps,
            )
            .await
        }
    };
    let format = importer("notes.txt", wav()).await;
    assert_eq!(
        (format.statut, format.json()["code"].as_str()),
        (415, Some("son-format"))
    );
    let vide = importer("la.wav", Vec::new()).await;
    assert_eq!(
        (vide.statut, vide.json()["error"].as_str()),
        (400, Some("Ce fichier est vide."))
    );
    // Un nom qui sortirait du dossier des sons.
    let invalide = demander(&lance, "GET /media/montage-sounds/..%5C..%5Caxolithe.sqlite", &[], b"").await;
    assert_eq!(invalide.statut, 404);

    if axolithe_media::ffmpeg::Ffmpeg::trouver(&dossier.path().join("nulle-part"))
        .await
        .is_none()
    {
        eprintln!("pas de FFmpeg sur cette machine : la conversion n'est pas essayée");
        arreter(lance).await;
        return;
    }
    let fait = importer("pluie%20d%E2%80%99%C3%A9t%C3%A9.wav", wav()).await;
    assert_eq!(fait.statut, 201, "{}", String::from_utf8_lossy(&fait.corps));
    let son = fait.json();
    assert_eq!(son["name"], "pluie d’été.wav");
    assert_eq!(son["seconds"], 1.0);
    let fichier = son["file"].as_str().unwrap().to_owned();
    assert!(fichier.ends_with(".wav"));
    let liste = demander(&lance, "GET /api/montage-sounds", &[], b"").await.json();
    assert_eq!(liste["sounds"][0], son);
    // Son fichier, en entier puis en partie.
    let original = son["originalUrl"].as_str().unwrap();
    let entier = demander(&lance, &format!("GET {original}"), &[], b"").await;
    assert_eq!((entier.statut, entier.entete("content-type")), (200, Some("audio/wav")));
    assert_eq!(&entier.corps[..4], b"RIFF");
    let partie = demander(&lance, &format!("GET {original}"), &[("Range", "bytes=0-9")], b"").await;
    assert_eq!((partie.statut, partie.corps.len()), (206, 10));
    // Son onde, gardée par le navigateur.
    let onde = demander(&lance, &format!("GET {}", son["filmUrl"].as_str().unwrap()), &[], b"").await;
    assert_eq!(onde.statut, 200);
    assert_eq!(
        onde.entete("cache-control"),
        Some("private, max-age=31536000, immutable")
    );
    let lue = onde.json();
    assert_eq!(
        (lue["rate"].as_u64(), lue["frames"].as_u64(), lue["sound"].as_bool()),
        (Some(12), Some(0), Some(true))
    );
    assert_eq!(lue["levels"].as_array().unwrap().len(), 12);
    // Une clé fausse : refusé.
    let refus = demander(
        &lance,
        &format!("GET /media/montage-waves/{fichier}?key={}", "0".repeat(64)),
        &[],
        b"",
    )
    .await;
    assert_eq!(refus.statut, 401);
    // Rien laissé là où les envois attendent.
    let attente = lance.etat.dossiers.donnees.join("tmp").join("sons");
    assert_eq!(std::fs::read_dir(&attente).unwrap().count(), 0);
    arreter(lance).await;
}

const CONV: &str = "11111111-2222-4333-8444-555555555555";
const VIDEO: &str = "aaaaaaaa-0000-4000-8000-000000000001";
const SON: &str = "aaaaaaaa-0000-4000-8000-000000000002";

fn prise(id: &str, genre: &str, dossier: &str, nom: &str) -> Value {
    serde_json::json!({
        "mediaType": genre, "id": id, "conversationId": CONV, "workflowId": "ltx-2-5", "workflowName": "LTX 2.5",
        "prompt": "un renard", "parameters": {}, "provider": "native", "createdAt": "2026-12-01T10:00:00.000Z",
        "outputs": [{ "source": { "filename": nom, "subfolder": dossier, "type": "output" } }],
    })
}

/// La conversation des prises d'essai, gardée, et ces prises dans la base.
async fn garder_les_prises(lance: &Lance, prises: &[Value]) {
    let corps = serde_json::json!({ "id": CONV, "messages": [{ "role": "user", "content": "un renard" }] });
    assert_eq!(poster(lance, "/api/history/save", &corps).await.statut, 200);
    let mut connexion = lance.etat.base.tenir();
    for prise in prises {
        axolithe_store::prises::mettre(&mut connexion, &lance.etat.session, prise, true).unwrap();
    }
}

async fn poster(lance: &Lance, chemin: &str, corps: &Value) -> Reponse {
    let entetes = [("Content-Type", "application/json")];
    demander(lance, &format!("POST {chemin}"), &entetes, corps.to_string().as_bytes()).await
}

/// Ce que le dossier des vignettes tient de cette prise.
fn restes(lance: &Lance, id: &str) -> Vec<String> {
    std::fs::read_dir(lance.etat.dossiers.donnees.join("thumbnails"))
        .into_iter()
        .flatten()
        .map(|entree| entree.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|nom| nom.starts_with(&format!("{CONV}.{id}.")))
        .collect()
}

#[tokio::test]
async fn une_prise_effacee_pendant_la_lecture_de_son_film_ne_laisse_rien() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_dans(dossier.path()).await;
    let Some(ffmpeg) = axolithe_media::ffmpeg::Ffmpeg::trouver(&dossier.path().join("nulle-part")).await else {
        eprintln!("pas de FFmpeg sur cette machine : l'effacement pendant une lecture n'est pas essayé");
        arreter(lance).await;
        return;
    };
    let donnees = lance.etat.dossiers.donnees.clone();
    std::fs::create_dir_all(donnees.join("output").join("video")).unwrap();
    // Assez long pour que sa lecture dure plus que l'effacement.
    let mut arguments = axolithe_media::ffmpeg::debut();
    for source in [
        "testsrc2=size=640x360:rate=24:duration=60",
        "sine=frequency=440:duration=60",
    ] {
        arguments.extend(axolithe_media::ffmpeg::args(["-f", "lavfi", "-i", source]));
    }
    arguments.extend(axolithe_media::ffmpeg::args([
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
    ]));
    arguments.push(axolithe_media::ffmpeg::fichier(
        &donnees.join("output").join("video").join("long.mp4"),
    ));
    let jamais = axolithe_core::Annulation::new();
    axolithe_media::ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, Default::default(), &jamais, |_| {})
        .await
        .unwrap();
    garder_les_prises(&lance, &[prise(VIDEO, "video", "video", "long.mp4")]).await;
    // Windows ne retire pas un fichier qu'un programme lit : tenu jusqu'à la fin de la lecture, comme par FFmpeg.
    #[cfg(windows)]
    let _tenu = {
        use std::os::windows::fs::OpenOptionsExt;
        let clip = donnees.join("output").join("video").join("long.mp4");
        std::fs::OpenOptions::new().read(true).share_mode(1).open(clip).unwrap()
    };
    let cle = axolithe_server::securite::cle_media(&lance.etat.secret_medias, &format!("{CONV}/{VIDEO}/0"), "film");
    let lecture = format!("GET /media/films/{CONV}/{VIDEO}/0?key={cle}");
    let effacement = async {
        attendre_que("la lecture du film", async || {
            let ouvertes = std::fs::read_dir(donnees.join("tmp").join("films")).map_or(0, Iterator::count);
            if ouvertes > 0 { Ok(()) } else { Err("pas commencée") }
        })
        .await;
        let prise = serde_json::json!({ "conversationId": CONV, "id": VIDEO });
        assert_eq!(
            poster(&lance, "/api/studio/delete", &prise).await.json()["binned"],
            true
        );
        let corbeille = demander(&lance, "GET /api/history/trash", &[], b"").await.json();
        let lot = serde_json::json!({ "conversationId": CONV, "id": corbeille["takes"][0]["id"], "confirm": true });
        assert_eq!(poster(&lance, "/api/takes/erase", &lot).await.json()["erased"], true);
    };
    let (film, ()) = tokio::join!(demander(&lance, &lecture, &[], b""), effacement);
    assert_eq!(restes(&lance, VIDEO), Vec::<String>::new());
    assert_ne!(film.statut, 200, "{}", String::from_utf8_lossy(&film.corps));
    arreter(lance).await;
}

/// La prise part juste après que sa vignette (ou ses couleurs) est écrite : la base l'efface à cet instant.
#[tokio::test]
async fn une_prise_effacee_pendant_que_sa_vignette_s_ecrit_ne_laisse_rien() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_dans(dossier.path()).await;
    let prises = [
        prise(VIDEO, "video", "video", "clip.mp4"),
        prise(SON, "audio", "son", "son.wav"),
    ];
    garder_les_prises(&lance, &prises).await;
    lance
        .etat
        .base
        .tenir()
        .execute_batch(
            "CREATE TRIGGER effacee AFTER INSERT ON vignettes BEGIN DELETE FROM sorties; DELETE FROM creations; END;",
        )
        .unwrap();
    let mut jpeg = vec![0xff, 0xd8, 0xff, 0xe0];
    jpeg.extend([1u8; 64]);
    let entetes = [
        ("X-Conversation-Id", CONV),
        ("X-Run-Id", VIDEO),
        ("X-Output-Index", "0"),
    ];
    let recue = demander(&lance, "POST /api/gallery/thumbnail", &entetes, &jpeg).await;
    assert_eq!(restes(&lance, VIDEO), Vec::<String>::new());
    assert_eq!(recue.statut, 404, "{}", String::from_utf8_lossy(&recue.corps));
    // Ses couleurs seules : aucune ligne à son nom.
    garder_les_prises(&lance, &prises[1..]).await;
    let couleurs =
        serde_json::json!({ "conversationId": CONV, "runId": SON, "index": 0, "colors": ["#010203", "#040506"] });
    assert_eq!(
        poster(&lance, "/api/gallery/thumbnail-colors", &couleurs).await.statut,
        404
    );
    let lignes: i64 = lance
        .etat
        .base
        .tenir()
        .query_row("SELECT COUNT(*) FROM vignettes", [], |ligne| ligne.get(0))
        .unwrap();
    assert_eq!(lignes, 0);
    arreter(lance).await;
}

#[tokio::test]
async fn le_film_d_une_prise_et_l_onde_d_un_son_des_archives() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_dans(dossier.path()).await;
    let Some(ffmpeg) = axolithe_media::ffmpeg::Ffmpeg::trouver(&dossier.path().join("nulle-part")).await else {
        eprintln!("pas de FFmpeg sur cette machine : le film d'une prise n'est pas essayé");
        arreter(lance).await;
        return;
    };
    let donnees = lance.etat.dossiers.donnees.clone();
    let enregistree = demander(
        &lance,
        "POST /api/history/save",
        &[("Content-Type", "application/json")],
        serde_json::json!({ "id": CONV, "messages": [{ "role": "user", "content": "un renard" }] })
            .to_string()
            .as_bytes(),
    )
    .await;
    assert_eq!(
        enregistree.statut,
        200,
        "{}",
        String::from_utf8_lossy(&enregistree.corps)
    );
    // Une vidéo avec son, et un son : écrits par FFmpeg là où le moteur les écrit.
    std::fs::create_dir_all(donnees.join("output").join("video")).unwrap();
    std::fs::create_dir_all(donnees.join("output").join("son")).unwrap();
    let video = donnees.join("output").join("video").join("clip.mp4");
    let son = donnees.join("output").join("son").join("son.wav");
    for (cible, sources, extra) in [
        (
            &video,
            vec![
                "color=c=green:size=128x72:rate=24:duration=2",
                "sine=frequency=440:duration=2",
            ],
            vec!["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"],
        ),
        (&son, vec!["sine=frequency=220:duration=1"], vec![]),
    ] {
        let mut arguments = axolithe_media::ffmpeg::debut();
        for source in sources {
            arguments.extend(axolithe_media::ffmpeg::args(["-f", "lavfi", "-i", source]));
        }
        arguments.extend(axolithe_media::ffmpeg::args(extra));
        arguments.push(axolithe_media::ffmpeg::fichier(cible));
        axolithe_media::ffmpeg::lancer(
            &ffmpeg.ffmpeg,
            &arguments,
            Default::default(),
            &axolithe_core::Annulation::new(),
            |_| {},
        )
        .await
        .unwrap();
    }
    {
        let base = axolithe_store::Base::ouvrir(&donnees.join("axolithe.sqlite")).unwrap();
        let mut connexion = base.tenir();
        let session = axolithe_store::prises::Session::default();
        axolithe_store::prises::mettre(
            &mut connexion,
            &session,
            &prise(VIDEO, "video", "video", "clip.mp4"),
            true,
        )
        .unwrap();
        axolithe_store::prises::mettre(&mut connexion, &session, &prise(SON, "audio", "son", "son.wav"), true).unwrap();
    }
    let cle = |id: &str, partie: &str| {
        axolithe_server::securite::cle_media(&lance.etat.secret_medias, &format!("{CONV}/{id}/0"), partie)
    };
    let film = demander(
        &lance,
        &format!("GET /media/films/{CONV}/{VIDEO}/0?key={}", cle(VIDEO, "film")),
        &[],
        b"",
    )
    .await;
    assert_eq!(film.statut, 200, "{}", String::from_utf8_lossy(&film.corps));
    assert_eq!(
        film.entete("cache-control"),
        Some("private, max-age=31536000, immutable")
    );
    let lu = film.json();
    assert_eq!(
        (lu["rate"].as_u64(), lu["sound"].as_bool(), lu["frames"].as_u64()),
        (Some(12), Some(true), Some(4))
    );
    // Gardé : à côté de sa vignette.
    assert!(
        donnees
            .join("thumbnails")
            .join(format!("{CONV}.{VIDEO}.0.wave.json"))
            .is_file()
    );
    let bande = demander(&lance, &format!("GET {}", lu["stripUrl"].as_str().unwrap()), &[], b"").await;
    assert_eq!((bande.statut, bande.entete("content-type")), (200, Some("image/jpeg")));
    assert_eq!(&bande.corps[..3], &[0xff, 0xd8, 0xff]);
    // Un son : son onde, sans bande.
    let film_son = demander(
        &lance,
        &format!("GET /media/films/{CONV}/{SON}/0?key={}", cle(SON, "film")),
        &[],
        b"",
    )
    .await
    .json();
    assert_eq!((film_son["frames"].as_u64(), film_son.get("stripUrl")), (Some(0), None));
    // L'onde d'un son pour sa tuile des Archives ; une vidéo n'en a pas (dit sans erreur).
    let onde = demander(
        &lance,
        &format!("GET /media/waves/{CONV}/{SON}/0?key={}", cle(SON, "wave")),
        &[],
        b"",
    )
    .await;
    assert_eq!(onde.statut, 200);
    assert_eq!(onde.json()["levels"].as_array().unwrap().len(), 40);
    let aucune = demander(
        &lance,
        &format!("GET /media/waves/{CONV}/{VIDEO}/0?key={}", cle(VIDEO, "wave")),
        &[],
        b"",
    )
    .await;
    assert_eq!(
        (
            aucune.statut,
            aucune.json()["levels"].clone(),
            aucune.entete("cache-control")
        ),
        (200, Value::Null, Some("no-store"))
    );
    // Une clé fausse, une adresse qui n'en est pas une.
    let refus = demander(
        &lance,
        &format!("GET /media/films/{CONV}/{VIDEO}/0?key={}", cle(VIDEO, "strip")),
        &[],
        b"",
    )
    .await;
    assert_eq!(refus.statut, 401);
    let ailleurs = demander(
        &lance,
        &format!("GET /media/films/{CONV}/pas-une-prise/0?key=x"),
        &[],
        b"",
    )
    .await;
    assert_eq!(ailleurs.statut, 404);
    // Les deux prises téléchargées en une archive ; une prise qui n'en est pas une est laissée de côté.
    let demande = serde_json::json!({ "takes": [
        { "conversationId": CONV, "id": VIDEO }, { "conversationId": CONV, "id": SON, "index": 0 },
        { "conversationId": CONV, "id": "aaaaaaaa-0000-4000-8000-000000000009" } ] });
    let archive = demander(
        &lance,
        "POST /api/takes/zip",
        &[("Content-Type", "application/json")],
        demande.to_string().as_bytes(),
    )
    .await;
    assert_eq!(archive.statut, 200, "{}", String::from_utf8_lossy(&archive.corps));
    let dite = archive.json();
    assert_eq!(dite["name"], "Axolithe · 2 prises.zip");
    let zip = demander(&lance, &format!("GET {}", dite["url"].as_str().unwrap()), &[], b"").await;
    assert_eq!((zip.statut, zip.entete("content-type")), (200, Some("application/zip")));
    assert_eq!(
        zip.entete("content-length").unwrap().parse::<usize>().unwrap(),
        zip.corps.len()
    );
    assert_eq!(&zip.corps[..2], b"PK");
    assert!(
        zip.entete("content-disposition")
            .unwrap()
            .contains("filename*=UTF-8''Axolithe%20%C2%B7%202%20prises.zip")
    );
    let aucune = demander(
        &lance,
        "POST /api/takes/zip",
        &[("Content-Type", "application/json")],
        b"{\"takes\":[]}",
    )
    .await;
    assert_eq!(
        (aucune.statut, aucune.json()["error"].as_str()),
        (404, Some("Aucun fichier à télécharger."))
    );
    // Plus qu'une archive n'en tient : dit, jamais coupée en silence.
    let prises: Vec<Value> = (0..5001)
        .map(|_| serde_json::json!({ "conversationId": CONV, "id": VIDEO }))
        .collect();
    let trop = json_de(&lance, "POST /api/takes/zip", serde_json::json!({ "takes": prises })).await;
    assert_eq!(
        (trop.statut, trop.json()["error"].as_str()),
        (
            413,
            Some("Une archive tient 5 000 prises au plus : choisissez-en moins.")
        )
    );
    arreter(lance).await;
}

async fn json_de(lance: &Lance, ligne: &str, corps: Value) -> Reponse {
    demander(
        lance,
        ligne,
        &[("Content-Type", "application/json")],
        corps.to_string().as_bytes(),
    )
    .await
}

/// Les fichiers qu'une bobine garde d'elle-même, son film gardé comme prise, un fichier par prise ; au processeur,
/// avec le FFmpeg de cette machine (sans lui, l'essai le dit et vérifie seulement les refus).
#[tokio::test]
async fn les_fichiers_d_une_bobine_et_ses_exports() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_dans(dossier.path()).await;
    let bobine_id = "00000900-0000-4000-8000-000000000000";
    // Les refus d'abord : ils ne demandent pas FFmpeg.
    let refus = json_de(
        &lance,
        "POST /api/montages/autoexport",
        serde_json::json!({ "id": "x" }),
    )
    .await;
    assert_eq!(
        (refus.statut, refus.json()["error"].as_str()),
        (400, Some("Bobine invalide."))
    );
    let refus = demander(&lance, "GET /api/montages/autoexport?id=x", &[], b"").await;
    assert_eq!(refus.statut, 400);
    let refus = json_de(
        &lance,
        "POST /api/montages/export",
        serde_json::json!({ "project": "inbox", "id": bobine_id, "conversation": CONV }),
    )
    .await;
    assert_eq!(
        (refus.statut, refus.json()["error"].as_str()),
        (404, Some("Cette bobine n’existe plus."))
    );
    let Some(ffmpeg) = axolithe_media::ffmpeg::Ffmpeg::trouver(&dossier.path().join("nulle-part")).await else {
        eprintln!("pas de FFmpeg sur cette machine : l'export d'une bobine n'est pas essayé");
        arreter(lance).await;
        return;
    };
    let donnees = lance.etat.dossiers.donnees.clone();
    json_de(
        &lance,
        "POST /api/history/save",
        serde_json::json!({ "id": CONV, "messages": [{ "role": "user", "content": "un renard" }] }),
    )
    .await;
    std::fs::create_dir_all(donnees.join("output").join("video")).unwrap();
    let video = donnees.join("output").join("video").join("clip.mp4");
    let mut arguments = axolithe_media::ffmpeg::debut();
    arguments.extend(axolithe_media::ffmpeg::args([
        "-f",
        "lavfi",
        "-i",
        "color=c=green:size=320x180:rate=24:duration=2",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
    ]));
    arguments.push(axolithe_media::ffmpeg::fichier(&video));
    axolithe_media::ffmpeg::lancer(
        &ffmpeg.ffmpeg,
        &arguments,
        Default::default(),
        &axolithe_core::Annulation::new(),
        |_| {},
    )
    .await
    .unwrap();
    {
        let base = axolithe_store::Base::ouvrir(&donnees.join("axolithe.sqlite")).unwrap();
        let mut connexion = base.tenir();
        let session = axolithe_store::prises::Session::default();
        let mut fiche = prise(VIDEO, "video", "video", "clip.mp4");
        fiche["parameters"] = serde_json::json!({ "width": 320, "height": 180, "fps": 24, "frames": 48 });
        axolithe_store::prises::mettre(&mut connexion, &session, &fiche, true).unwrap();
    }
    let bobine = serde_json::json!({
        "schemaVersion": 1, "id": bobine_id, "name": "Le phare", "format": "16:9", "width": 1344, "height": 768, "fps": 24,
        "plans": [
            { "id": "00000001-0000-4000-8000-000000000000", "source": { "conversationId": CONV, "runId": VIDEO }, "kind": "video", "from": 0, "to": 2 },
            { "id": "00000002-0000-4000-8000-000000000000", "source": { "conversationId": CONV, "runId": VIDEO }, "kind": "video", "from": 0, "to": 1 },
        ],
        "sounds": [],
    });
    let gardee = json_de(
        &lance,
        "POST /api/montages/save",
        serde_json::json!({ "montage": bobine }),
    )
    .await;
    assert_eq!(gardee.statut, 200, "{}", String::from_utf8_lossy(&gardee.corps));
    // Gardée : ses fichiers se font d'eux-mêmes, une fois les changements arrêtés.
    let demandee = json_de(
        &lance,
        "POST /api/montages/autoexport",
        serde_json::json!({ "id": bobine_id }),
    )
    .await;
    assert_eq!(demandee.statut, 202);
    let etat = attendre_au_plus(FILM, "l'assemblage de la bobine", async || {
        let chemin = format!("GET /api/montages/autoexport?id={bobine_id}");
        let etat = demander(&lance, &chemin, &[], b"").await.json();
        if etat["state"] == "idle" && !etat["assembly"].is_null() {
            Ok(etat)
        } else {
            Err(etat)
        }
    })
    .await;
    let film = etat["assembly"]["file"]
        .as_str()
        .unwrap_or_else(|| panic!("l'assemblage de la bobine : {etat}"));
    assert!(film.starts_with("bobines/Le phare/"), "{etat}");
    assert!(donnees.join("output").join(film).is_file(), "{etat}");
    // Le film exporté à la main, gardé comme prise de la conversation, sa fiche dans son fichier.
    let refus = json_de(
        &lance,
        "POST /api/montages/export",
        serde_json::json!({ "project": "inbox", "id": bobine_id, "conversation": "pas-une-conversation" }),
    )
    .await;
    assert_eq!(
        (refus.statut, refus.json()["error"].as_str()),
        (400, Some("Conversation du film invalide."))
    );
    let exporte = json_de(
        &lance,
        "POST /api/montages/export",
        serde_json::json!({ "project": "inbox", "id": bobine_id, "conversation": CONV }),
    )
    .await;
    assert_eq!(exporte.statut, 200, "{}", String::from_utf8_lossy(&exporte.corps));
    let fiche = exporte.json();
    assert_eq!(
        (
            fiche["mediaType"].as_str(),
            fiche["workflowName"].as_str(),
            fiche["prompt"].as_str()
        ),
        (Some("video"), Some("Bobine"), Some("Le phare"))
    );
    assert_eq!(fiche["parameters"]["frames"], 72);
    assert_eq!(fiche["parameters"]["watermark"], "eclipse");
    let source = &fiche["outputs"][0]["source"];
    let fichier = donnees
        .join("output")
        .join(source["subfolder"].as_str().unwrap())
        .join(source["filename"].as_str().unwrap());
    assert!(axolithe_media::fiche::lire(&fichier).is_some(), "{}", fichier.display());
    // Un fichier par prise, dans un dossier à lui ; le suivant dans le dossier libre suivant.
    for attendu in ["bobines/Le phare 2", "bobines/Le phare 3"] {
        let prises = json_de(
            &lance,
            "POST /api/montages/export-takes",
            serde_json::json!({ "id": bobine_id }),
        )
        .await;
        assert_eq!(prises.statut, 200, "{}", String::from_utf8_lossy(&prises.corps));
        assert_eq!(
            prises.json(),
            serde_json::json!({ "folder": attendu, "files": ["01.mp4", "02.mp4"] })
        );
        assert!(donnees.join("output").join(attendu).join("01.mp4").is_file());
    }
    // La page lâche l'export (rechargée, fermée) pendant qu'il se fait : le film est fait et gardé comme prise quand
    // même, comme avant ; rien d'écrit à moitié ne reste.
    let films = || {
        let base = axolithe_store::Base::ouvrir(&donnees.join("axolithe.sqlite")).unwrap();
        let connexion = base.tenir();
        let session = axolithe_store::prises::Session::default();
        axolithe_store::prises::liste(&connexion, &session, CONV, false, false)
            .unwrap()
            .iter()
            .filter(|prise| prise["workflowName"] == "Bobine")
            .count()
    };
    assert_eq!(films(), 1);
    let corps = serde_json::json!({ "project": "inbox", "id": bobine_id, "conversation": CONV }).to_string();
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    flux.write_all(
        format!(
            "POST /api/montages/export HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\nHost: 127.0.0.1:{}\r\n\
             Authorization: Bearer {}\r\nContent-Type: application/json\r\n\r\n{corps}",
            corps.len(),
            lance.adresse.port(),
            lance.etat.jeton
        )
        .as_bytes(),
    )
    .await
    .unwrap();
    attendre_que("l'export commencé", async || {
        let en_cours = lance.etat.file.en_cours();
        let commence = en_cours.iter().any(|(genre, _)| *genre == Genre::ExportBobine);
        if commence { Ok(()) } else { Err(format!("{en_cours:?}")) }
    })
    .await;
    drop(flux);
    attendre_au_plus(FILM, "le film d'un export lâché par la page", async || {
        let gardes = films();
        if gardes == 2 { Ok(()) } else { Err(gardes) }
    })
    .await;
    let provisoires: Vec<_> = std::fs::read_dir(donnees.join("output").join("video"))
        .unwrap()
        .flatten()
        .map(|entree| entree.file_name().to_string_lossy().into_owned())
        .filter(|nom| nom.contains(".tmp."))
        .collect();
    assert!(provisoires.is_empty(), "{provisoires:?}");
    arreter(lance).await;
}

/// Une bobine supprimée définitivement emporte le son apporté pour elle seule ; celui qu'une autre joue aussi reste.
#[tokio::test]
async fn une_bobine_effacee_pour_de_bon_emporte_ses_sons() {
    let dossier = axolithe_essais::dossier().unwrap();
    let ici = dossier.path().join("données").join("montages").join("sons");
    std::fs::create_dir_all(&ici).unwrap();
    let son = |n: u32| format!("aaaaaaaa-0000-4000-8000-{n:012}.wav");
    for n in [1, 2] {
        std::fs::write(ici.join(son(n)), wav()).unwrap();
        std::fs::write(ici.join(son(n)).with_extension("json"), b"{}").unwrap();
    }
    let lance = lancer_dans(dossier.path()).await;
    let id = |n: u32| format!("{n:08}-0000-4000-8000-000000000000");
    let geste = async |geste: &str, corps: Value| {
        let fait = json_de(&lance, &format!("POST /api/montages/{geste}"), corps).await;
        assert_eq!(fait.statut, 200, "{geste} : {}", String::from_utf8_lossy(&fait.corps));
    };
    for (bobine, siens) in [(1, vec![1, 2]), (2, vec![2])] {
        let sons: Vec<Value> = siens
            .into_iter()
            .map(|n| {
                serde_json::json!({
                    "id": id(10 + n), "source": { "file": son(n) }, "track": "effects", "at": n, "from": 0, "to": 1,
                })
            })
            .collect();
        let montage = serde_json::json!({
            "schemaVersion": 1, "id": id(bobine), "name": "Le phare", "format": "16:9", "width": 1344, "height": 768,
            "fps": 24, "plans": [], "sounds": sons,
        });
        geste("save", serde_json::json!({ "montage": montage })).await;
    }
    geste("remove", serde_json::json!({ "id": id(1) })).await;
    assert!(ici.join(son(1)).is_file(), "à la corbeille, elle peut revenir");
    geste("erase", serde_json::json!({ "id": id(1), "confirm": true })).await;
    assert!(!ici.join(son(1)).exists() && !ici.join(son(1)).with_extension("json").exists());
    assert!(ici.join(son(2)).is_file());
    arreter(lance).await;
}

/// Les sons que chaque projet avait à lui : rangés ensemble au lancement, et un projet qui part n'en emporte aucun.
#[tokio::test]
async fn les_sons_d_avant_sont_ranges_au_lancement_et_restent_quand_un_projet_part() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_dans(dossier.path()).await;
    let cree = json_de(
        &lance,
        "POST /api/projects/save",
        serde_json::json!({ "name": "Le port" }),
    )
    .await;
    assert_eq!(cree.statut, 200, "{}", String::from_utf8_lossy(&cree.corps));
    let projet = cree.json()["project"]["id"].as_str().unwrap().to_string();
    arreter(lance).await;
    let son = "aaaaaaaa-0000-4000-8000-0000000000aa.wav";
    let montages = dossier.path().join("données").join("montages");
    let avant = montages.join(&projet).join("sons");
    std::fs::create_dir_all(&avant).unwrap();
    std::fs::write(avant.join(son), wav()).unwrap();
    let lance = lancer_dans(dossier.path()).await;
    assert!(montages.join("sons").join(son).is_file());
    assert!(!montages.join(&projet).exists());
    let parti = json_de(
        &lance,
        "POST /api/projects/delete",
        serde_json::json!({ "id": projet, "confirm": true }),
    )
    .await;
    assert_eq!(parti.statut, 200, "{}", String::from_utf8_lossy(&parti.corps));
    assert!(montages.join("sons").join(son).is_file());
    arreter(lance).await;
}
