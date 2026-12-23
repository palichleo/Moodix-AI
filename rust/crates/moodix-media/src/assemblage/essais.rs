//! Repris de runner/tests/test_montage.py : les règles et le graphe au caractère près, puis de vrais films quand
//! un FFmpeg est là.

use super::*;
use crate::essais_communs::{ffmpeg_d_essai, force, images_rvb, lavfi, point, son_mono};

/// Un dossier avec des fichiers de chaque genre (vides : les règles ne lisent pas leur contenu).
struct Dossier {
    _garde: tempfile::TempDir,
    racine: PathBuf,
}

impl Dossier {
    fn new() -> Dossier {
        let garde = tempfile::tempdir().unwrap();
        let racine = garde.path().join("sortie été");
        for (dossier, nom) in [
            ("video", "silent.mp4"),
            ("video", "heard.mp4"),
            ("image", "red.png"),
            ("son", "music.wav"),
        ] {
            fs::create_dir_all(racine.join(dossier)).unwrap();
            fs::write(racine.join(dossier).join(nom), b"x").unwrap();
        }
        Dossier { _garde: garde, racine }
    }

    fn chemin(&self, dossier: &str, nom: &str) -> PathBuf {
        self.racine.join(dossier).join(nom)
    }

    /// Comme `Folder.asked` : un clip muet de 1,5 s, un clip avec son, une image, une musique.
    fn demande(&self) -> Demande {
        Demande {
            largeur: 320,
            hauteur: 180,
            cadence: 24,
            plans: vec![
                plan(
                    self.chemin("video", "silent.mp4"),
                    GenrePlan::Video,
                    0.0,
                    1.5,
                    Cadre::Ajuste,
                    1.0,
                ),
                plan(
                    self.chemin("video", "heard.mp4"),
                    GenrePlan::Video,
                    0.5,
                    1.5,
                    Cadre::Remplit,
                    0.5,
                ),
                plan(
                    self.chemin("image", "red.png"),
                    GenrePlan::Image,
                    0.0,
                    1.0,
                    Cadre::Ajuste,
                    1.0,
                ),
            ],
            sons: vec![SonDemande {
                chemin: self.chemin("son", "music.wav"),
                a: 0.5,
                de: 0.0,
                jusqua: 10.0,
                volume: 0.3,
            }],
            filigrane: None,
        }
    }
}

fn plan(chemin: PathBuf, genre: GenrePlan, de: f64, jusqua: f64, cadre: Cadre, volume: f64) -> PlanDemande {
    PlanDemande {
        chemin,
        a: None,
        genre,
        de,
        jusqua,
        cadre,
        volume,
        deja_marque: false,
    }
}

fn raison(demande: &Demande) -> String {
    let probleme = verifier(demande).unwrap_err();
    probleme.texte()
}

#[test]
fn ce_qui_est_demande_est_verifie() {
    let dossier = Dossier::new();
    let film = verifier(&dossier.demande()).unwrap();
    assert_eq!(duree(&film), 3.5);
    assert_eq!(
        film.plans.iter().map(|plan| plan.genre).collect::<Vec<_>>(),
        [GenrePlan::Video, GenrePlan::Video, GenrePlan::Image]
    );
    let premier = dossier.demande().plans[0].clone();
    type Changement = Box<dyn Fn(&mut Demande)>;
    let cas: Vec<(Changement, &str)> = vec![
        (Box::new(|d| d.plans.clear()), "1 to 200 plans"),
        (Box::new(|d| d.largeur = 321), "film width"),
        (Box::new(|d| d.hauteur = 64), "film height"),
        (Box::new(|d| d.cadence = 0), "film rate"),
        (
            Box::new(|d| d.plans[0].chemin = d.plans[0].chemin.with_file_name("gone.mp4")),
            "n’existe plus",
        ),
        (
            Box::new(|d| d.plans[0].chemin = d.plans[2].chemin.clone()),
            "not a file of that kind",
        ),
        (
            Box::new(|d| d.plans[0].genre = GenrePlan::Image),
            "not a file of that kind",
        ),
        (Box::new(|d| d.plans[0].jusqua = 0.05), "invalid length"),
        (Box::new(|d| d.plans[0].volume = 3.0), "invalid volume"),
        (
            Box::new(|d| d.plans[0].chemin = PathBuf::from("relatif.mp4")),
            "invalid path",
        ),
        (
            Box::new(|d| d.sons[0].chemin = d.plans[2].chemin.clone()),
            "not a file of that kind",
        ),
        (Box::new(|d| d.sons[0].a = -1.0), "invalid time"),
        (Box::new(|d| d.sons[0].de = f64::NAN), "invalid time"),
    ];
    for (changer, dit) in cas {
        let mut demande = dossier.demande();
        demande.plans[0] = premier.clone();
        changer(&mut demande);
        let texte = raison(&demande);
        assert!(texte.contains(dit), "{dit} : {texte}");
    }
}

#[test]
fn une_prise_ramenee_au_plus_court_est_prise_quoi_qu_en_fasse_la_virgule_flottante() {
    let dossier = Dossier::new();
    for (de, jusqua) in [(0.983, 1.083), (1.1, 1.2)] {
        assert!(jusqua - de < 0.1, "en virgule flottante, sous le plus court");
        let mut demande = dossier.demande();
        demande.plans.truncate(1);
        (demande.plans[0].de, demande.plans[0].jusqua) = (de, jusqua);
        (demande.sons[0].de, demande.sons[0].jusqua) = (de, jusqua);
        let film = verifier(&demande).unwrap();
        assert_eq!((film.plans[0].de, film.plans[0].jusqua), (de, jusqua));
        assert_eq!((film.sons[0].de, film.sons[0].jusqua), (de, jusqua));
    }
    for son in [false, true] {
        let mut demande = dossier.demande();
        if son {
            (demande.sons[0].de, demande.sons[0].jusqua) = (1.0, 1.099);
        } else {
            (demande.plans[0].de, demande.plans[0].jusqua) = (1.0, 1.099);
        }
        assert!(raison(&demande).contains("invalid length"));
    }
    let mut entier = dossier.demande();
    entier.plans.truncate(1);
    (entier.plans[0].de, entier.plans[0].jusqua) = (0.1, 600.1);
    assert_eq!(duree(&verifier(&entier).unwrap()), 600.0);
    (entier.plans[0].de, entier.plans[0].jusqua) = (0.0, 600.001);
    assert!(raison(&entier).contains("invalid length"));
}

#[test]
fn un_instant_va_aussi_loin_qu_un_film_peut_aller() {
    let dossier = Dossier::new();
    let loin = 199.0 * 600.0;
    let mut demande = dossier.demande();
    demande.plans.truncate(1);
    demande.plans[0].a = Some(loin);
    demande.sons[0].a = loin;
    let film = verifier(&demande).unwrap();
    assert_eq!((film.plans[0].a, film.sons[0].a), (loin, loin));
    assert_eq!(PLUS_LOIN, 120_000.0);
    let mut au_dela = demande.clone();
    au_dela.plans[0].a = Some(200.0 * 600.0 + 1.0);
    au_dela.sons.clear();
    assert!(raison(&au_dela).contains("Plan 1: invalid time"));
    let mut son = demande.clone();
    son.sons[0].a = 200.0 * 600.0 + 1.0;
    assert!(raison(&son).contains("Son 1: invalid time"));
    let mut dans_le_fichier = demande;
    dans_le_fichier.sons.clear();
    (dans_le_fichier.plans[0].de, dans_le_fichier.plans[0].jusqua) = (36_001.0, 36_002.0);
    assert!(raison(&dans_le_fichier).contains("Plan 1: invalid time"));
}

/// Le graphe de `Folder.asked` avec L'Éclipse, au caractère près, tel que le moteur Python le faisait.
const GRAPHE_FILIGRANE: &str = concat!(
    "[0:v]fps=24,trim=start_frame=0:end_frame=36,tpad=stop_mode=clone:stop_duration=1.5,setpts=PTS-STARTPTS,",
    "scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:black,trim=end_frame=36,",
    "setsar=1,format=yuv420p[v0];",
    "anullsrc=r=48000:cl=stereo,atrim=end_sample=72000[a0];",
    "[1:v]fps=24,trim=start_frame=12:end_frame=36,tpad=stop_mode=clone:stop_duration=1,setpts=PTS-STARTPTS,",
    "scale=320:180:force_original_aspect_ratio=increase,crop=320:180,trim=end_frame=24,setsar=1,format=yuv420p[v1];",
    "[1:a]atrim=start=0.5:end=1.5,asetpts=PTS-STARTPTS,volume=0.5,aresample=48000,",
    "aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=end_sample=48000[a1];",
    "[2:v]scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:black,fps=24,",
    "tpad=stop_mode=clone:stop_duration=1,trim=end_frame=24,setsar=1,format=yuv420p[v2];",
    "anullsrc=r=48000:cl=stereo,atrim=end_sample=48000[a2];",
    "[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[plain][clips];",
    "[3:a]atrim=start=0:end=3,asetpts=PTS-STARTPTS,volume=0.3,aresample=48000,",
    "aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=500:all=1[s0];",
    "[4:v]scale=28:28:flags=area,format=rgba[mark];",
    "[plain][mark]overlay=x=292:y=152:format=auto,format=yuv420p[film];",
    "[clips][s0]amix=inputs=2:duration=first:normalize=0[sound]",
);

const ENTENDUS: [bool; 3] = [false, true, false];

#[test]
fn chaque_plan_est_coupe_mis_a_taille_et_a_sa_longueur_puis_joint_et_mele() {
    let dossier = Dossier::new();
    let film = verifier(&dossier.demande()).unwrap();
    let (entrees, filtres, son, total) = graphe(&film, &ENTENDUS, None);
    assert_eq!((son, total), ("[sound]", 3.5));
    assert_eq!(entrees.len(), 4);
    // Une image est montrée pendant sa longueur ; les vidéos sont lues telles quelles.
    assert_eq!(entrees[2].boucle.as_deref(), Some("1"));
    assert!(entrees[0].boucle.is_none());
    let parts: Vec<&str> = filtres.split(';').collect();
    assert!(parts[0].starts_with(
        "[0:v]fps=24,trim=start_frame=0:end_frame=36,tpad=stop_mode=clone:stop_duration=1.5,setpts=PTS-STARTPTS,scale=320:180:force_original_aspect_ratio=decrease"
    ));
    assert!(parts[0].contains("pad=320:180:(ow-iw)/2:(oh-ih)/2:black,trim=end_frame=36,"));
    assert!(parts[2].starts_with("[1:v]fps=24,trim=start_frame=12:end_frame=36,"));
    assert!(parts[2].contains("scale=320:180:force_original_aspect_ratio=increase,crop=320:180,trim=end_frame=24"));
    assert_eq!(parts[1], "anullsrc=r=48000:cl=stereo,atrim=end_sample=72000[a0]");
    assert!(parts[3].contains("[1:a]atrim=start=0.5:end=1.5,asetpts=PTS-STARTPTS,volume=0.5,"));
    assert!(parts[3].ends_with("apad,atrim=end_sample=48000[a1]"));
    assert!(parts[4].starts_with("[2:v]scale="));
    assert_eq!(parts[6], "[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[film][clips]");
    assert!(parts[7].contains("[3:a]atrim=start=0:end=3,asetpts=PTS-STARTPTS,volume=0.3,"));
    assert!(parts[7].ends_with("adelay=500:all=1[s0]"));
    assert_eq!(parts[8], "[clips][s0]amix=inputs=2:duration=first:normalize=0[sound]");
    // Sans son posé dessous, le film a le son de ses clips ; un son posé après sa fin est laissé de côté.
    for sons in [
        vec![],
        vec![SonDemande {
            a: 3.5,
            ..dossier.demande().sons[0].clone()
        }],
    ] {
        let film = verifier(&Demande {
            sons,
            ..dossier.demande()
        })
        .unwrap();
        let (entrees, filtres, son, _) = graphe(&film, &ENTENDUS, None);
        assert_eq!((son, entrees.len(), filtres.contains("amix")), ("[clips]", 3, false));
    }
    // Un clip dont le son est coupé est muet.
    let mut muet = dossier.demande();
    muet.plans[1].volume = 0.0;
    let filtres = graphe(&verifier(&muet).unwrap(), &ENTENDUS, None).1;
    assert!(filtres.contains("anullsrc=r=48000:cl=stereo,atrim=end_sample=48000[a1]"));
}

#[test]
fn un_trou_avant_un_plan_est_noir_et_muet() {
    let dossier = Dossier::new();
    let mut demande = dossier.demande();
    demande.sons.clear();
    demande.plans[0].a = Some(0.5);
    demande.plans[1].a = Some(3.0);
    let film = verifier(&demande).unwrap();
    assert_eq!(
        film.plans.iter().map(|plan| plan.a).collect::<Vec<_>>(),
        [0.5, 3.0, 4.0]
    );
    assert_eq!((duree(&film), trous(&film)), (5.0, vec![(0, 0.5), (1, 1.0)]));
    let (entrees, filtres, son, total) = graphe(&film, &ENTENDUS, None);
    let parts: Vec<&str> = filtres.split(';').collect();
    assert_eq!(
        parts[0],
        "color=c=black:s=320x180:r=24,trim=end_frame=12,setsar=1,format=yuv420p[g0]"
    );
    assert_eq!(parts[1], "anullsrc=r=48000:cl=stereo,atrim=end_sample=24000[h0]");
    assert!(parts.contains(&"color=c=black:s=320x180:r=24,trim=end_frame=24,setsar=1,format=yuv420p[g1]"));
    assert_eq!(
        *parts.last().unwrap(),
        "[g0][h0][v0][a0][g1][h1][v1][a1][v2][a2]concat=n=5:v=1:a=1[film][clips]"
    );
    assert_eq!((son, total, entrees.len()), ("[clips]", 5.0, 3));
    assert!(trous(&verifier(&dossier.demande()).unwrap()).is_empty());
    demande.plans[1].a = Some(1.9);
    assert!(raison(&demande).contains("Plan 2: starts before the end of the plan before it"));
    demande.plans[1].a = Some(-1.0);
    assert!(raison(&demande).contains("invalid time"));
}

#[test]
fn le_film_suit_les_instants_de_sa_bobine() {
    let dossier = Dossier::new();
    let mut demande = dossier.demande();
    demande.plans = (0..6)
        .map(|rang| PlanDemande {
            a: Some(milli(f64::from(rang) * 1.063)),
            ..plan(
                dossier.chemin("video", "silent.mp4"),
                GenrePlan::Video,
                0.0,
                1.063,
                Cadre::Remplit,
                1.0,
            )
        })
        .collect();
    let film = verifier(&demande).unwrap();
    assert_eq!(
        images_des_plans(&film),
        [(0, 26), (26, 25), (51, 26), (77, 25), (102, 26), (128, 25)]
    );
    assert_eq!(duree(&film), 6.375);
}

#[test]
fn le_filigrane_est_a_4_pour_cent_du_petit_cote_ou_la_ou_tiktok_ne_couvre_rien() {
    let (large, haut, x, y, octets) = place_du_filigrane(Filigrane::Eclipse, 1920, 1080);
    assert_eq!(octets, Filigrane::Eclipse.image(1080).3);
    assert_eq!((large, haut), (169, 169));
    assert_eq!(
        (x + 124, y + 124),
        ((1920.0f64 - 43.2).round() as i64, (1080.0f64 - 43.2).round() as i64)
    );
    let (large, haut, x, y, octets) = place_du_filigrane(Filigrane::EclipseNom, 1920, 1088);
    let rapport: f64 = 1088.0 / 2160.0;
    assert_eq!(octets, Filigrane::EclipseNom.image(2160).3);
    assert_eq!(
        (large, haut),
        ((619.0 * rapport).round() as u32, (272.0 * rapport).round() as u32)
    );
    assert!((x as f64 + 534.0 * rapport - (1920.0 - 0.04 * 1088.0)).abs() <= 0.5);
    assert!((y as f64 + 176.0 * rapport - (1088.0 - 0.04 * 1088.0)).abs() <= 0.5);
    let (large, haut, x, _, _) = place_du_filigrane(Filigrane::Eclipse, 512, 512);
    assert_eq!(
        (large, haut),
        (
            (336.0f64 * 512.0 / 2160.0).round() as u32,
            (336.0f64 * 512.0 / 2160.0).round() as u32
        )
    );
    assert!((x as f64 + 247.0 * 512.0 / 2160.0 - (512.0 - 0.04 * 512.0)).abs() <= 0.5);
    for (largeur, hauteur) in [(1088u32, 1920u32), (576, 1024), (448, 768)] {
        let (_, _, x, y, _) = place_du_filigrane(Filigrane::EclipseNom, largeur, hauteur);
        let faite = if largeur == 1080 { 1080 } else { 2160 };
        let rapport = f64::from(largeur) / f64::from(faite);
        let (_, _, (gauche, dessus, _, _), _) = Filigrane::EclipseNom.image(faite);
        assert!((x as f64 + f64::from(gauche) * rapport - f64::from(largeur) * 150.0 / 1080.0).abs() <= 0.5);
        assert!((y as f64 + f64::from(dessus) * rapport - f64::from(hauteur) * 270.0 / 1920.0).abs() <= 0.5);
    }
    // 3:4 n'est pas celui de TikTok : dans le coin.
    assert!(place_du_filigrane(Filigrane::Eclipse, 768, 1024).3 > 512);
    // Ses images, à la taille que dit sa table.
    for nom in [Filigrane::Eclipse, Filigrane::EclipseNom] {
        for faite in [1080, 2160] {
            let (large, haut, _, octets) = nom.image(faite);
            assert_eq!(&octets[12..16], b"IHDR");
            let lire = |a: usize| u32::from_be_bytes([octets[a], octets[a + 1], octets[a + 2], octets[a + 3]]);
            assert_eq!((lire(16), lire(20)), (large, haut));
        }
    }
}

#[test]
fn le_filigrane_est_un_des_notres_et_pose_en_dernier() {
    let dossier = Dossier::new();
    assert_eq!(Filigrane::depuis_nom("../../secret.png"), None);
    assert_eq!(Filigrane::depuis_nom("aucun"), None);
    let film = verifier(&Demande {
        filigrane: Some(Filigrane::Eclipse),
        ..dossier.demande()
    })
    .unwrap();
    let image = dossier.racine.join("filigrane.png");
    let (entrees, filtres, son, _) = graphe(&film, &ENTENDUS, Some(&image));
    assert_eq!(entrees.len(), 5);
    assert_eq!(entrees[4].chemin, image);
    assert_eq!(filtres, GRAPHE_FILIGRANE);
    assert_eq!(son, "[sound]");
    let (entrees, filtres, _, _) = graphe(&verifier(&dossier.demande()).unwrap(), &ENTENDUS, None);
    assert_eq!(entrees.len(), 4);
    assert!(!filtres.contains("overlay"));
}

fn pose(dossier: &Dossier, demande: Demande, marques: &[usize]) -> String {
    let mut demande = Demande {
        filigrane: Some(Filigrane::Eclipse),
        ..demande
    };
    for rang in marques {
        demande.plans[*rang].deja_marque = true;
    }
    let filtres = graphe(
        &verifier(&demande).unwrap(),
        &ENTENDUS,
        Some(&dossier.racine.join("f.png")),
    )
    .1;
    filtres
        .split(';')
        .find(|part| part.starts_with("[plain][mark]overlay="))
        .unwrap()
        .to_owned()
}

fn quand(dossier: &Dossier, demande: Demande, marques: &[usize]) -> String {
    pose(dossier, demande, marques)
        .split("enable='")
        .nth(1)
        .unwrap()
        .split('\'')
        .next()
        .unwrap()
        .to_owned()
}

#[test]
fn le_filigrane_n_est_jamais_pose_sur_une_prise_qui_en_porte_un() {
    let dossier = Dossier::new();
    assert_eq!(
        pose(&dossier, dossier.demande(), &[1]),
        "[plain][mark]overlay=x=292:y=152:format=auto:enable='not(between(n,36,59))',format=yuv420p[film]"
    );
    assert_eq!(
        quand(&dossier, dossier.demande(), &[0, 2]),
        "not(between(n,0,35)+between(n,60,83))"
    );
    assert_eq!(
        quand(&dossier, dossier.demande(), &[0, 1, 2]),
        "not(between(n,0,35)+between(n,36,59)+between(n,60,83))"
    );
    let mut troue = dossier.demande();
    troue.sons.clear();
    troue.plans[0].a = Some(0.5);
    troue.plans[1].a = Some(3.0);
    assert_eq!(
        images_des_plans(&verifier(&troue).unwrap()),
        [(12, 36), (72, 24), (96, 24)]
    );
    assert_eq!(quand(&dossier, troue.clone(), &[1]), "not(between(n,72,95))");
    assert_eq!(
        quand(&dossier, troue, &[0, 2]),
        "not(between(n,12,47)+between(n,96,119))"
    );
    let mut inegal = dossier.demande();
    inegal.plans[0].jusqua = 1.03;
    inegal.plans[1].a = Some(1.24);
    inegal.plans[1].jusqua = 1.51;
    assert_eq!(
        images_des_plans(&verifier(&inegal).unwrap()),
        [(0, 25), (30, 24), (54, 24)]
    );
    assert_eq!(quand(&dossier, inegal.clone(), &[1]), "not(between(n,30,53))");
    assert_eq!(quand(&dossier, inegal, &[2]), "not(between(n,54,77))");
    // Dit d'une prise d'un film sans filigrane : rien non plus.
    let mut dit = dossier.demande();
    dit.plans[1].deja_marque = true;
    assert_eq!(
        graphe(&verifier(&dit).unwrap(), &ENTENDUS, None).1,
        graphe(&verifier(&dossier.demande()).unwrap(), &ENTENDUS, None).1
    );
}

#[test]
fn une_ligne_trop_longue_se_lit_depuis_le_dossier_commun() {
    let commun = dossier_commun([
        Path::new("/a/b/sortie/video/x.mp4"),
        Path::new("/a/b/sortie/image/y.png"),
        Path::new("/a/b/montages/p/sons/z.wav"),
    ]);
    assert_eq!(commun, Some(PathBuf::from("/a/b")));
    assert_eq!(
        relatif(Path::new("/a/b/sortie/video/x.mp4"), Path::new("/a/b")),
        Some(PathBuf::from("./sortie/video/x.mp4"))
    );
    assert_eq!(relatif(Path::new("/c/x.mp4"), Path::new("/a/b")), None);
}

#[test]
fn les_nombres_comme_ffmpeg_et_python_les_lisaient() {
    assert_eq!(secondes(1.5), "1.5");
    assert_eq!(secondes(0.0), "0");
    assert_eq!(secondes(3.0), "3");
    assert_eq!(secondes(1.0625), "1.062");
    assert_eq!(volume_ecrit(1.0), "1.0");
    assert_eq!(volume_ecrit(0.3), "0.3");
    assert_eq!(nombre_js(1.0), "1");
    assert_eq!(nombre_js(0.5), "0.5");
}

// ---------------------------------------------------------------- de vrais films, quand FFmpeg est là

struct Vrai {
    _garde: tempfile::TempDir,
    racine: PathBuf,
    travail: PathBuf,
    muet: PathBuf,
    entendu: PathBuf,
    rouge: PathBuf,
    musique: PathBuf,
}

async fn vrais_fichiers(ffmpeg: &Ffmpeg) -> Vrai {
    let garde = tempfile::tempdir().unwrap();
    // Des accents et des espaces partout : les noms passent tels quels.
    let racine = garde.path().join("sorties d’été");
    fs::create_dir_all(&racine).unwrap();
    let encode = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
    let muet = lavfi(
        ffmpeg,
        &racine.join("muet bleu.mp4"),
        &["color=c=blue:size=320x180:rate=16:duration=2"],
        &encode,
    )
    .await;
    let mut avec_son = encode.to_vec();
    avec_son.extend(["-c:a", "aac"]);
    let entendu = lavfi(
        ffmpeg,
        &racine.join("vert entendu.mp4"),
        &[
            "color=c=green:size=256x256:rate=24:duration=2",
            "sine=frequency=440:duration=2",
        ],
        &avec_son,
    )
    .await;
    let rouge = lavfi(
        ffmpeg,
        &racine.join("rouge.png"),
        &["color=c=red:size=100x100"],
        &["-frames:v", "1"],
    )
    .await;
    let musique = lavfi(
        ffmpeg,
        &racine.join("musique.wav"),
        &["sine=frequency=220:duration=10"],
        &[],
    )
    .await;
    Vrai {
        travail: garde.path().join("travail"),
        _garde: garde,
        racine,
        muet,
        entendu,
        rouge,
        musique,
    }
}

impl Vrai {
    fn demande(&self) -> Demande {
        Demande {
            largeur: 320,
            hauteur: 180,
            cadence: 24,
            plans: vec![
                plan(self.muet.clone(), GenrePlan::Video, 0.0, 1.5, Cadre::Ajuste, 1.0),
                plan(self.entendu.clone(), GenrePlan::Video, 0.5, 1.5, Cadre::Remplit, 0.5),
                plan(self.rouge.clone(), GenrePlan::Image, 0.0, 1.0, Cadre::Ajuste, 1.0),
            ],
            sons: vec![SonDemande {
                chemin: self.musique.clone(),
                a: 0.5,
                de: 0.0,
                jusqua: 10.0,
                volume: 0.3,
            }],
            filigrane: None,
        }
    }
}

fn travail<'a>(ffmpeg: &'a Ffmpeg, vrai: &'a Vrai, annulation: &'a Annulation) -> Travail<'a> {
    Travail {
        ffmpeg,
        travail: &vrai.travail,
        annulation,
        priorite_basse: true,
        // À la plus basse priorité, un ordinateur occupé laisse très peu à FFmpeg.
        delai: Some(Duration::from_secs(20 * 60)),
        processeur_seul: false,
    }
}

fn proche(trouve: [i32; 3], voulu: [i32; 3]) -> bool {
    trouve.iter().zip(voulu).all(|(a, b)| (a - b).abs() < 60)
}

#[tokio::test]
async fn le_film_est_un_fichier_a_sa_taille_sa_cadence_et_sa_longueur() {
    let Some(ffmpeg) = ffmpeg_d_essai("le film").await else {
        return;
    };
    let vrai = vrais_fichiers(&ffmpeg).await;
    let annulation = Annulation::new();
    let sortie = vrai
        .racine
        .join("bobines")
        .join("Le renard en hiver")
        .join("film été.mp4");
    let mut dits = Vec::new();
    let fait = assembler(
        &vrai.demande(),
        &sortie,
        Ecriture::Neuf,
        &travail(&ffmpeg, &vrai, &annulation),
        |faites, total| dits.push((faites, total)),
    )
    .await
    .unwrap();
    assert_eq!((fait.secondes, fait.images), (3.5, 84));
    assert_eq!(dits.last(), Some(&(3.5, 3.5)));
    let images = images_rvb(&ffmpeg, &sortie, 320, 180).await;
    assert_eq!(images.len(), 84, "3,5 s à 24 images par seconde");
    assert!(proche(point(&images[10], 320, 160, 90), [0, 0, 255]));
    assert!(proche(point(&images[48], 320, 160, 90), [0, 128, 0]));
    assert!(
        proche(point(&images[48], 320, 5, 90), [0, 128, 0]),
        "le clip carré remplit l'image"
    );
    assert!(proche(point(&images[75], 320, 160, 90), [255, 0, 0]));
    assert!(
        proche(point(&images[75], 320, 5, 90), [0, 0, 0]),
        "l'image entière, du noir à côté"
    );
    let sonde = crate::sonde::sonder(&ffmpeg, &sortie, &annulation).await.unwrap();
    assert_eq!(sonde.son.unwrap().frequence, 48_000);
    // Rien d'autre laissé : ni à côté du film, ni dans le dossier de travail.
    assert_eq!(fs::read_dir(sortie.parent().unwrap()).unwrap().count(), 1);
    assert_eq!(fs::read_dir(&vrai.travail).unwrap().count(), 0);
    // Jamais écrit par-dessus.
    let taille = fs::metadata(&sortie).unwrap().len();
    let refus = assembler(
        &vrai.demande(),
        &sortie,
        Ecriture::Neuf,
        &travail(&ffmpeg, &vrai, &annulation),
        |_, _| {},
    )
    .await
    .unwrap_err();
    assert_eq!(refus.code, Code::FichierDejaLa);
    assert_eq!(fs::metadata(&sortie).unwrap().len(), taille);
}

#[tokio::test]
async fn un_trou_est_noir_et_muet_dans_le_film() {
    let Some(ffmpeg) = ffmpeg_d_essai("le trou").await else {
        return;
    };
    let vrai = vrais_fichiers(&ffmpeg).await;
    let annulation = Annulation::new();
    let entendu = |a| PlanDemande {
        a: Some(a),
        ..plan(vrai.entendu.clone(), GenrePlan::Video, 0.0, 1.0, Cadre::Remplit, 1.0)
    };
    let demande = Demande {
        plans: vec![entendu(0.0), entendu(2.0)],
        sons: vec![],
        ..vrai.demande()
    };
    let sortie = vrai.racine.join("trou.mp4");
    let fait = assembler(
        &demande,
        &sortie,
        Ecriture::Neuf,
        &travail(&ffmpeg, &vrai, &annulation),
        |_, _| {},
    )
    .await
    .unwrap();
    assert_eq!(fait.secondes, 3.0);
    let images = images_rvb(&ffmpeg, &sortie, 320, 180).await;
    assert_eq!(images.len(), 72);
    assert!(proche(point(&images[12], 320, 160, 90), [0, 128, 0]));
    assert!(
        point(&images[36], 320, 160, 90).iter().all(|valeur| *valeur < 30),
        "noir dans le trou"
    );
    assert!(proche(point(&images[60], 320, 160, 90), [0, 128, 0]));
    let son = son_mono(&ffmpeg, &sortie, 48_000).await;
    assert!(force(&son, 48_000, 0.2, 0.8) > 0.05);
    assert!(force(&son, 48_000, 1.2, 1.8) < 0.005);
    assert!(force(&son, 48_000, 2.2, 2.8) > 0.05);
}

#[tokio::test]
async fn chaque_prise_commence_a_l_image_la_plus_proche_de_son_instant() {
    let Some(ffmpeg) = ffmpeg_d_essai("les instants").await else {
        return;
    };
    let vrai = vrais_fichiers(&ffmpeg).await;
    let annulation = Annulation::new();
    let bleu = plan(vrai.muet.clone(), GenrePlan::Video, 0.0, 1.063, Cadre::Remplit, 1.0);
    let vert = plan(vrai.entendu.clone(), GenrePlan::Video, 0.0, 1.063, Cadre::Remplit, 0.0);
    let plans = (0..6)
        .map(|rang| PlanDemande {
            a: Some(milli(f64::from(rang) * 1.063)),
            ..(if rang % 2 == 1 { vert.clone() } else { bleu.clone() })
        })
        .collect();
    let musique = SonDemande {
        chemin: vrai.musique.clone(),
        a: 5.315,
        de: 0.0,
        jusqua: 1.0,
        volume: 1.0,
    };
    let demande = Demande {
        plans,
        sons: vec![musique],
        ..vrai.demande()
    };
    let sortie = vrai.racine.join("instants.mp4");
    let fait = assembler(
        &demande,
        &sortie,
        Ecriture::Neuf,
        &travail(&ffmpeg, &vrai, &annulation),
        |_, _| {},
    )
    .await
    .unwrap();
    assert_eq!((fait.images, fait.secondes), (153, 6.375));
    let images = images_rvb(&ffmpeg, &sortie, 320, 180).await;
    assert_eq!(images.len(), 153);
    let bleus: Vec<bool> = images
        .iter()
        .map(|image| {
            let [_, vert, bleu] = point(image, 320, 160, 90);
            bleu > vert
        })
        .collect();
    let mut debuts = vec![0];
    debuts.extend((1..bleus.len()).filter(|&rang| bleus[rang] != bleus[rang - 1]));
    assert_eq!(debuts, [0, 26, 51, 77, 102, 128]);
    let son = son_mono(&ffmpeg, &sortie, 48_000).await;
    let entendu = son.iter().position(|valeur| valeur.abs() > 0.02).unwrap() as f64 / 48_000.0;
    assert!((entendu - 128.0 / 24.0).abs() < 0.5 / 24.0 + 0.005, "{entendu}");
    assert!((son.len() as f64 / 48_000.0 - 153.0 / 24.0).abs() < 0.05);
}

#[tokio::test]
async fn un_clip_est_coupe_sur_ses_propres_images() {
    let Some(ffmpeg) = ffmpeg_d_essai("les images comptées").await else {
        return;
    };
    let vrai = vrais_fichiers(&ffmpeg).await;
    let annulation = Annulation::new();
    let compte = lavfi(
        &ffmpeg,
        &vrai.racine.join("compte.mp4"),
        &["nullsrc=size=128x128:rate=24,geq=lum=16+N:cb=128:cr=128"],
        &["-frames:v", "145", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p"],
    )
    .await;
    let clip = |a, de, jusqua| PlanDemande {
        a: Some(a),
        ..plan(compte.clone(), GenrePlan::Video, de, jusqua, Cadre::Ajuste, 1.0)
    };
    let demande = Demande {
        plans: vec![clip(0.0, 0.0, 3.042), clip(3.042, 3.042, 6.042)],
        sons: vec![],
        ..vrai.demande()
    };
    let sortie = vrai.racine.join("compte film.mp4");
    assembler(
        &demande,
        &sortie,
        Ecriture::Neuf,
        &travail(&ffmpeg, &vrai, &annulation),
        |_, _| {},
    )
    .await
    .unwrap();
    // La lumière du milieu de l'image, sur le plan de sa luminance.
    let mut arguments = crate::ffmpeg::debut();
    arguments.push("-i".into());
    arguments.push(crate::ffmpeg::fichier(&sortie));
    arguments.extend(args(["-f", "rawvideo", "-pix_fmt", "yuv420p", "pipe:1"]));
    let gris = crate::ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, Lancement::default(), &annulation, |_| {})
        .await
        .unwrap();
    let eclairees: Vec<i64> = gris
        .chunks(320 * 180 * 3 / 2)
        .map(|image| {
            let mut somme = 0i64;
            for y in 60..120 {
                for x in 130..190 {
                    somme += i64::from(image[y * 320 + x]);
                }
            }
            (somme as f64 / 3600.0).round() as i64 - 16
        })
        .collect();
    assert_eq!(
        eclairees,
        (0..145).collect::<Vec<i64>>(),
        "chaque image de la prise une fois, dans son ordre"
    );
}

#[tokio::test]
async fn un_film_arrete_ne_laisse_rien_et_un_son_doit_en_etre_un() {
    let Some(ffmpeg) = ffmpeg_d_essai("l'arrêt").await else {
        return;
    };
    let vrai = vrais_fichiers(&ffmpeg).await;
    let annulation = Annulation::new();
    let sortie = vrai.racine.join("arrêté.mp4");
    let long = Demande {
        largeur: 1920,
        hauteur: 1080,
        plans: vec![plan(
            vrai.rouge.clone(),
            GenrePlan::Image,
            0.0,
            600.0,
            Cadre::Ajuste,
            1.0,
        )],
        sons: vec![],
        ..vrai.demande()
    };
    let arret = annulation.clone();
    let debut = std::time::Instant::now();
    let tache = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(1500)).await;
        arret.annuler();
    });
    let refus = assembler(
        &long,
        &sortie,
        Ecriture::Neuf,
        &travail(&ffmpeg, &vrai, &annulation),
        |_, _| {},
    )
    .await
    .unwrap_err();
    tache.await.unwrap();
    assert_eq!(refus.code, Code::TravailArrete);
    assert!(debut.elapsed() < moodix_essais::AU_PLUS, "arrêté aussitôt");
    assert!(!sortie.exists());
    let restes: Vec<_> = fs::read_dir(&vrai.racine)
        .unwrap()
        .flatten()
        .filter(|entree| entree.file_name().to_string_lossy().contains(".tmp"))
        .collect();
    assert!(restes.is_empty(), "rien de laissé : {restes:?}");
    assert_eq!(fs::read_dir(&vrai.travail).unwrap().count(), 0);
    // Un son posé sous le film doit en être un.
    let mut muet = vrai.demande();
    muet.sons[0].chemin = vrai.muet.clone();
    let refus = assembler(
        &muet,
        &vrai.racine.join("muet.mp4"),
        Ecriture::Neuf,
        &travail(&ffmpeg, &vrai, &Annulation::new()),
        |_, _| {},
    )
    .await
    .unwrap_err();
    assert_eq!(refus.texte(), "Son 1 : ce fichier n’a pas de son.");
}

#[tokio::test]
async fn le_filigrane_est_dans_le_coin_et_nulle_part_ailleurs() {
    let Some(ffmpeg) = ffmpeg_d_essai("le filigrane").await else {
        return;
    };
    let vrai = vrais_fichiers(&ffmpeg).await;
    let annulation = Annulation::new();
    let bleu = lavfi(
        &ffmpeg,
        &vrai.racine.join("bleu-1080.mp4"),
        &["color=c=0x2040a0:size=1080x1080:rate=24:duration=1"],
        &["-c:v", "libx264", "-pix_fmt", "yuv420p"],
    )
    .await;
    let mut films = Vec::new();
    for filigrane in [Some(Filigrane::Eclipse), None] {
        let demande = Demande {
            largeur: 1080,
            hauteur: 1080,
            cadence: 24,
            plans: vec![plan(bleu.clone(), GenrePlan::Video, 0.0, 1.0, Cadre::Remplit, 1.0)],
            sons: vec![],
            filigrane,
        };
        let sortie = vrai.racine.join(format!("filigrane {}.mp4", filigrane.is_some()));
        assembler(
            &demande,
            &sortie,
            Ecriture::Neuf,
            &travail(&ffmpeg, &vrai, &annulation),
            |_, _| {},
        )
        .await
        .unwrap();
        films.push(images_rvb(&ffmpeg, &sortie, 1080, 1080).await);
    }
    let (marque, propre) = (&films[0][12], &films[1][12]);
    let mut xs = Vec::new();
    let mut ys = Vec::new();
    for y in 0..1080 {
        for x in 0..1080 {
            let (a, b) = (point(marque, 1080, x, y), point(propre, 1080, x, y));
            if a.iter().zip(b).map(|(a, b)| (a - b).abs()).max().unwrap() > 24 {
                xs.push(x);
                ys.push(y);
            }
        }
    }
    assert!(!xs.is_empty(), "le filigrane est dans le film");
    let (min_x, max_x) = (*xs.iter().min().unwrap(), *xs.iter().max().unwrap());
    let (min_y, max_y) = (*ys.iter().min().unwrap(), *ys.iter().max().unwrap());
    assert!(
        1080 - 43 - 81 - 12 <= min_x && max_x <= 1080 - 43 + 12,
        "{min_x} {max_x}"
    );
    assert!(
        1080 - 43 - 81 - 12 <= min_y && max_y <= 1080 - 43 + 12,
        "{min_y} {max_y}"
    );
    assert!(*point(marque, 1080, 1080 - 43 - 40, 1080 - 43 - 8).iter().min().unwrap() > 170);
}

#[tokio::test]
async fn le_son_d_une_prise_seule_a_son_volume() {
    let Some(ffmpeg) = ffmpeg_d_essai("le son seul").await else {
        return;
    };
    let vrai = vrais_fichiers(&ffmpeg).await;
    let annulation = Annulation::new();
    let sortie = vrai.racine.join("Prise 14.wav");
    ecrire_son(
        &vrai.musique,
        1.0,
        2.5,
        0.5,
        &sortie,
        &travail(&ffmpeg, &vrai, &annulation),
    )
    .await
    .unwrap();
    let sonde = crate::sonde::sonder(&ffmpeg, &sortie, &annulation).await.unwrap();
    assert!((sonde.duree.unwrap() - 2.5).abs() < 0.01);
    let son = son_mono(&ffmpeg, &sortie, 48_000).await;
    let entier = son_mono(&ffmpeg, &vrai.musique, 48_000).await;
    let rapport = force(&son, 48_000, 0.0, 2.0) / force(&entier, 48_000, 1.0, 3.0);
    assert!((rapport - 0.5).abs() < 0.02, "{rapport}");
    let refus = ecrire_son(
        &vrai.muet,
        0.0,
        1.0,
        1.0,
        &vrai.racine.join("muet.wav"),
        &travail(&ffmpeg, &vrai, &annulation),
    )
    .await
    .unwrap_err();
    assert_eq!(refus.texte(), "Ce fichier n’a pas de son.");
}

/// Une création tient la carte : le film est écrit par libx264, même quand l'encodeur de la carte a été choisi
/// (jamais lancé ici : l'essai ne touche pas à la carte).
#[tokio::test]
async fn une_creation_sur_la_carte_fait_ecrire_le_film_par_le_processeur() {
    let Some(ffmpeg) = ffmpeg_d_essai("le film au processeur").await else {
        return;
    };
    let vrai = vrais_fichiers(&ffmpeg).await;
    let carte = ffmpeg.avec_encodeur(Encodeur::Nvenc);
    let annulation = Annulation::new();
    let sortie = vrai.racine.join("pendant une création.mp4");
    let fait = assembler(
        &vrai.demande(),
        &sortie,
        Ecriture::Neuf,
        &Travail {
            processeur_seul: true,
            ..travail(&carte, &vrai, &annulation)
        },
        |_, _| {},
    )
    .await
    .unwrap();
    assert_eq!(fait.encodeur, Encodeur::Libx264);
    let octets = fs::read(&sortie).unwrap();
    assert!(octets.windows(4).any(|morceau| morceau == b"x264"), "écrit par libx264");
}
