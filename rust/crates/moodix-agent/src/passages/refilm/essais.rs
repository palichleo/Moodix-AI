//! Les essais de tests/refilm.mjs (« the camera, the format and the sheet of a clip ») et de tests/camera-orbit.mjs
//! qui portent sur ce que le serveur lit (les bornes, les zones, les refus). Ceux qui passent par le catalogue et
//! le moteur des outils viendront avec eux.

use serde_json::json;

use super::*;
use crate::passages::essais_communs::manifestes;
use crate::passages::orbite::{Place, bornes_par_defaut, pire, zone};

const LONG: &str = "Vidéo trop longue pour changer son angle : 20 s au plus.";
const FORME: &str = "Taille : elle garde le format de la vidéo, à 10 % près.";
const HORS: &str = "Hors de ce que le modèle sait faire : il n’a pas appris cet angle.";
const PRES: &str = "Trop près de la caméra de la vidéo : à si peu d’écart, le modèle se comporte mal.";

fn les_bornes() -> Bornes {
    bornes(manifestes().get("ltx25_refilm")).unwrap()
}

fn refus<T: std::fmt::Debug>(fait: Result<T, Probleme>) -> String {
    fait.unwrap_err().texte()
}

#[test]
fn la_camera_le_format_et_la_fiche_d_un_clip_comme_le_moteur_les_lit() {
    let b = les_bornes();
    let tenue = camera(&json!({ "camera": { "azimuth": 30, "elevation": 10 } }), &b).unwrap();
    assert_eq!(
        tenue.fiche(),
        json!({ "camera": { "azimuth": 30, "elevation": 10, "distance": 1 } })
    );
    let bouge = camera(
        &json!({
            "camera": { "azimuth": 30, "elevation": 10, "distance": 1 },
            "camera_start": { "azimuth": 0, "elevation": 0, "distance": 1 },
            "pivot": { "x": 0.25, "y": 0.5 },
        }),
        &b,
    )
    .unwrap();
    assert_eq!(
        parametres(&bouge, None),
        json!({
            "azimuth": 30, "elevation": 10, "distance": 1,
            "start_azimuth": 0, "start_elevation": 0, "start_distance": 1,
            "pivot_x": 0.25, "pivot_y": 0.5,
        })
    );
    assert_eq!(
        bouge.fiche(),
        json!({
            "camera": { "azimuth": 30, "elevation": 10, "distance": 1 },
            "camera_start": { "azimuth": 0, "elevation": 0, "distance": 1 },
            "pivot": { "x": 0.25, "y": 0.5 },
        })
    );
    assert_eq!(
        refus(camera(&json!({ "camera": { "azimuth": 91, "elevation": 0 } }), &b)),
        HORS
    );
    let format_de = |clip: Value| format(&clip, &b);
    let images = |clip: Value| format_de(clip).unwrap().images;
    assert_eq!(
        format_de(json!({ "width": 768, "height": 448, "frames": 121, "fps": 24 })).unwrap(),
        Format {
            taille: Taille {
                largeur: 768,
                hauteur: 448
            },
            images: 121
        }
    );
    assert_eq!(
        format_de(json!({ "width": 790, "height": 435, "frames": 100, "fps": 24 })).unwrap(),
        Format {
            taille: Taille {
                largeur: 768,
                hauteur: 416
            },
            images: 97
        }
    );
    assert_eq!(
        images(json!({ "width": 768, "height": 448, "frames": 81, "fps": 16 })),
        121
    );
    assert_eq!(
        images(json!({ "width": 768, "height": 448, "frames": 150, "fps": 30000.0 / 1001.0 })),
        113
    );
    for (largeur, hauteur) in [
        (832, 480),
        (1024, 576),
        (576, 1024),
        (1280, 704),
        (1600, 896),
        (896, 1600),
        (4096, 2304),
    ] {
        assert_eq!(
            format_de(json!({ "width": largeur, "height": hauteur, "frames": 121, "fps": 24 })).unwrap(),
            Format {
                taille: Taille { largeur, hauteur },
                images: 121
            }
        );
    }
    assert_eq!(
        images(json!({ "width": 1600, "height": 896, "frames": 488, "fps": 24 })),
        481
    );
    assert_eq!(
        images(json!({ "width": 768, "height": 448, "frames": 2400, "fps": 120 })),
        473
    );
    for (clip, dit) in [
        (
            json!({ "width": 768, "height": 448, "frames": 121, "fps": 7.5 }),
            "Cette vidéo est à 7,5 images par seconde : la caméra se change sur une vidéo de 12 à 120 images par seconde.",
        ),
        (
            json!({ "width": 60, "height": 448, "frames": 121, "fps": 24 }),
            "Vidéo trop petite pour changer son angle : il lui faut 64 pixels de côté au moins.",
        ),
        (
            json!({ "width": 768, "height": 448, "frames": 8, "fps": 24 }),
            "Vidéo trop courte pour changer son angle : il lui faut au moins 9 images.",
        ),
        (json!({ "width": 768, "height": 448, "frames": 489, "fps": 24 }), LONG),
        (json!({ "width": 768, "height": 448, "frames": 2401, "fps": 48 }), LONG),
        (
            json!({ "width": 768, "height": 448, "frames": 121, "fps": null }),
            "La vidéo à refilmer ne dit pas sa taille, sa longueur ou sa cadence : son angle ne peut pas être changé.",
        ),
    ] {
        assert_eq!(refus(format_de(clip.clone())), dit, "{clip}");
    }
    let taille_de = |choisie: Value, largeur: i64, hauteur: i64| {
        let clip = json!({ "width": largeur, "height": hauteur, "frames": 121, "fps": 24 });
        let fait = format(&clip, &b).unwrap().taille;
        taille(Some(&choisie), fait, &clip, &b)
    };
    let t = |largeur, hauteur| Taille { largeur, hauteur };
    assert_eq!(taille_de(Value::Null, 1600, 896).unwrap(), t(1600, 896));
    assert_eq!(taille_de(Value::Null, 790, 435).unwrap(), t(768, 416));
    for (l, h) in [
        (1600, 896),
        (1280, 704),
        (1024, 576),
        (768, 448),
        (640, 352),
        (1600, 864),
    ] {
        assert_eq!(
            taille_de(json!({ "width": l, "height": h }), 1600, 896).unwrap(),
            t(l, h)
        );
    }
    for (l, h) in [(1632, 896), (1600, 928), (2048, 1152)] {
        assert_eq!(
            refus(taille_de(json!({ "width": l, "height": h }), 1600, 896)),
            "Taille : au plus 1600 × 896, la taille de la vidéo."
        );
    }
    for (l, h) in [(896, 896), (1024, 640), (896, 576)] {
        assert_eq!(refus(taille_de(json!({ "width": l, "height": h }), 1600, 896)), FORME);
    }
    assert_eq!(
        taille_de(json!({ "width": 576, "height": 1024 }), 1080, 1920).unwrap(),
        t(576, 1024)
    );
    assert_eq!(
        taille_de(json!({ "width": 1056, "height": 1920 }), 1080, 1920).unwrap(),
        t(1056, 1920)
    );
    assert_eq!(
        refus(taille_de(json!({ "width": 1088, "height": 1920 }), 1080, 1920)),
        "Taille : au plus 1056 × 1920, la taille de la vidéo."
    );
    assert_eq!(
        taille_de(json!({ "width": 64, "height": 64 }), 95, 64).unwrap(),
        t(64, 64)
    );
    assert_eq!(
        taille_de(json!({ "width": 96, "height": 64 }), 160, 96).unwrap(),
        t(96, 64)
    );
    assert_eq!(
        refus(taille_de(json!({ "width": 352, "height": 320 }), 1000, 1000)),
        FORME
    );
    for choisie in [
        json!({ "width": 1000, "height": 576 }),
        json!({ "width": 32, "height": 64 }),
        json!({ "width": 1024.5, "height": 576 }),
        json!({ "width": "1024", "height": 576 }),
        json!({}),
        json!("big"),
    ] {
        assert_eq!(
            refus(taille_de(choisie.clone(), 1600, 896)),
            "Taille : une largeur et une hauteur en multiples de 32, de 64 pixels au moins.",
            "{choisie}"
        );
    }
    assert_eq!(trop_long(20.0).texte(), LONG);
    let seule = CameraDemandee {
        camera: tenue.camera,
        debut: None,
        pivot: None,
    };
    assert_eq!(
        parametres(
            &seule,
            Some(&json!({ "width": 1600, "height": 896, "frames": 121, "fps": 24 }))
        ),
        json!({ "azimuth": 30, "elevation": 10, "distance": 1, "source_width": 1600, "source_height": 896 })
    );
    let fiche = json!({ "outputs": [{ "width": 1536, "height": 896 }], "parameters": { "width": 768, "height": 448, "frames": 121, "fps": 24 } });
    assert_eq!(
        clip(&fiche, 0, None),
        json!({ "width": 1536, "height": 896, "frames": 121, "fps": 24 })
    );
    let autre = json!({ "outputs": [{ "width": 1536, "height": 896 }], "parameters": { "frames": 241 } });
    assert_eq!(
        clip(&autre, 0, Some(&json!({ "width": 768, "height": 448, "fps": 48 }))),
        json!({ "width": 768, "height": 448, "frames": 241, "fps": 48 })
    );
    let suite = json!({ "frames": 241, "fps": 24, "continuation": { "overlapFrames": 9, "sourceFrames": 241, "newFrames": 232 } });
    assert_eq!(
        clip(
            &json!({ "outputs": [{ "width": 1024, "height": 1024 }], "parameters": suite }),
            0,
            None
        )["frames"],
        473
    );
}

#[test]
fn ce_qui_n_est_pas_fait_est_dit_en_mots() {
    let b = les_bornes();
    let tenue = |pose: Value| camera(&json!({ "camera": pose }), &b);
    let bien = json!({ "azimuth": 30, "elevation": 10, "distance": 1 });
    assert_eq!(
        refus(tenue(json!({ "azimuth": 80, "elevation": 40, "distance": 1 }))),
        HORS
    );
    assert_eq!(
        refus(tenue(json!({ "azimuth": 3, "elevation": 2, "distance": 1 }))),
        PRES
    );
    assert_eq!(
        refus(camera(
            &json!({ "camera": { "azimuth": 3, "elevation": 0 }, "camera_start": { "azimuth": 2, "elevation": 1 } }),
            &b
        )),
        PRES
    );
    let loin = b.orbite.distance.indisponible.clone().unwrap();
    assert_eq!(
        refus(tenue(json!({ "azimuth": 30, "elevation": 10, "distance": 1.5 }))),
        loin
    );
    let invalide = "Caméra : angles ou distance invalides.";
    assert_eq!(
        refus(tenue(json!({ "azimuth": "30", "elevation": 10, "distance": 1 }))),
        invalide
    );
    assert_eq!(
        refus(tenue(
            json!({ "azimuth": 30, "elevation": 10, "distance": 1, "roll": 5 })
        )),
        invalide
    );
    assert_eq!(
        refus(camera(&json!({}), &b)),
        "Caméra : la position de la caméra manque."
    );
    assert_eq!(
        refus(camera(&json!({ "camera": bien, "pivot": { "x": 1.5, "y": 0.5 } }), &b)),
        "Caméra : le point autour duquel elle tourne se donne de 0 à 1, sur la largeur et la hauteur de la première image."
    );
    let fiche = |parametres: Value| clip(&json!({ "parameters": parametres }), 0, None);
    assert_eq!(
        refus(format(
            &fiche(json!({ "width": 768, "height": 448, "frames": 41, "fps": 8 })),
            &b
        )),
        "Cette vidéo est à 8 images par seconde : la caméra se change sur une vidéo de 12 à 120 images par seconde."
    );
    let longue = json!({ "width": 768, "height": 448, "frames": 249, "fps": 24, "continuation": { "overlapFrames": 9, "sourceFrames": 241, "newFrames": 249 } });
    assert_eq!(refus(format(&fiche(longue), &b)), LONG);
    let suite = json!({ "width": 768, "height": 448, "frames": 81, "fps": 24, "continuation": { "overlapFrames": 9, "sourceFrames": 97, "newFrames": 72 } });
    assert_eq!(format(&fiche(suite), &b).unwrap().images, 169);
}

#[test]
fn ou_une_camera_se_tient_dans_ce_que_le_modele_sait_faire() {
    let defaut = bornes_par_defaut();
    let a = |azimut, elevation| Pose {
        azimut,
        elevation,
        distance: 1.0,
    };
    let z = |az, el| zone(&a(az, el), &defaut);
    for (az, el) in [
        (0.0, 0.0),
        (45.0, 0.0),
        (-45.0, 0.0),
        (0.0, 30.0),
        (0.0, -20.0),
        (30.0, 20.0),
    ] {
        assert_eq!(z(az, el), Place::Sure);
    }
    for (az, el) in [
        (45.0, 30.0),
        (-45.0, -20.0),
        (46.0, 0.0),
        (0.0, 31.0),
        (0.0, -21.0),
        (90.0, 0.0),
        (0.0, 45.0),
        (0.0, -35.0),
        (60.0, 30.0),
    ] {
        assert_eq!(z(az, el), Place::Possible);
    }
    for (az, el) in [
        (90.0, 45.0),
        (-90.0, -35.0),
        (91.0, 0.0),
        (0.0, 46.0),
        (0.0, -36.0),
        (70.0, 40.0),
        (180.0, 0.0),
    ] {
        assert_eq!(z(az, el), Place::Hors);
    }
    let fixe = |pose| pire(&Camera::Fixe(pose), &defaut);
    let bouge = |debut, fin| pire(&Camera::Mouvement { debut, fin }, &defaut);
    assert_eq!(bouge(a(80.0, 40.0), a(50.0, 0.0)), Place::Hors);
    assert_eq!(bouge(a(30.0, 0.0), a(50.0, 0.0)), Place::Possible);
    assert_eq!(fixe(a(30.0, 0.0)), Place::Sure);
    let pres: Vec<Place> = [
        a(0.0, 0.0),
        a(4.0, 0.0),
        a(3.0, 3.0),
        a(5.0, 0.0),
        a(0.0, -5.0),
        a(4.0, 4.0),
    ]
    .into_iter()
    .map(fixe)
    .collect();
    assert_eq!(
        pres,
        [
            Place::Pres,
            Place::Pres,
            Place::Pres,
            Place::Sure,
            Place::Sure,
            Place::Sure
        ]
    );
    assert_eq!(bouge(a(0.0, 0.0), a(40.0, 0.0)), Place::Sure);
    assert_eq!(bouge(a(40.0, 0.0), a(0.0, 0.0)), Place::Sure);
    assert_eq!(bouge(a(0.0, 0.0), a(2.0, 1.0)), Place::Pres);
    assert_eq!(bouge(a(0.0, 0.0), a(90.0, 45.0)), Place::Hors);
    assert_eq!(
        pire(&Camera::Fixe(a(0.0, 0.0)), &orbite::bornes(Some(&json!({ "near": 0 })))),
        Place::Sure
    );
    let autre = orbite::bornes(Some(
        &json!({ "zones": { "safe": { "azimuth": 30, "up": 20, "down": 20 } } }),
    ));
    assert_eq!(zone(&a(40.0, 0.0), &autre), Place::Possible);
}

#[test]
fn les_bornes_sont_celles_du_serveur_quand_il_les_donne_entieres() {
    let defaut = bornes_par_defaut();
    assert_eq!(
        Value::Object(defaut.json()),
        json!({
            "azimuth": { "min": -90, "max": 90 },
            "elevation": { "min": -35, "max": 45 },
            "distance": { "min": 0.5, "max": 2 },
            "zones": { "safe": { "azimuth": 45, "up": 30, "down": 20 }, "maybe": { "azimuth": 90, "up": 45, "down": 35 } },
            "near": 5,
            "advised": 589824,
            "patience": 60,
            "made": [],
        })
    );
    assert_eq!(orbite::bornes(None), defaut);
    let propres = orbite::bornes(Some(&json!({
        "azimuth": { "min": -60, "max": 60, "safe": [-30, 30] },
        "elevation": { "min": 0, "max": 45 },
        "distance": { "min": 3, "max": 1 },
        "zones": { "safe": { "azimuth": 30, "up": 20, "down": 10 }, "maybe": { "azimuth": 60, "up": 0, "down": 35 } },
        "near": 8,
        "advised": 400000,
        "patience": 30,
        "made": [{ "pixels": 344064, "frames": 121, "seconds": 113, "size": "768 × 448" }, { "pixels": 0, "frames": 121, "seconds": 9 }, { "pixels": 10, "frames": "121", "seconds": 9 }, null],
    })));
    assert_eq!(
        Value::Object(propres.json()),
        json!({
            "azimuth": { "min": -60, "max": 60 },
            "elevation": { "min": 0, "max": 45 },
            "distance": { "min": 0.5, "max": 2 },
            "zones": { "safe": { "azimuth": 30, "up": 20, "down": 10 }, "maybe": { "azimuth": 90, "up": 45, "down": 35 } },
            "near": 8,
            "advised": 400000,
            "patience": 30,
            "made": [{ "pixels": 344064, "frames": 121, "seconds": 113 }],
        })
    );
    for aucune in [
        json!({ "azimuth": { "min": 90, "max": -90 } }),
        json!({ "azimuth": { "min": "0", "max": 90 } }),
        json!({ "near": -1 }),
        json!({ "near": "5" }),
        json!({ "advised": 0 }),
        json!({ "patience": "60" }),
        json!({ "made": "x" }),
    ] {
        assert_eq!(orbite::bornes(Some(&aucune)), defaut, "{aucune}");
    }
    let tenue = orbite::bornes(Some(
        &json!({ "distance": { "min": 1, "max": 1, "unavailable": "La distance ne marche pas." } }),
    ));
    assert_eq!(
        tenue.distance.indisponible.as_deref(),
        Some("La distance ne marche pas.")
    );
    assert_eq!(
        orbite::bornes(Some(
            &json!({ "distance": { "min": 0.8, "max": 1.2, "unavailable": 7 } })
        ))
        .distance
        .indisponible,
        None
    );
    assert_eq!(les_bornes().json()["mostFrames"], 481);
    assert_eq!(bornes(Some(&json!({ "family": "x" }))), None);
    assert_eq!(
        bornes(Some(&json!({ "refilm": {} }))).unwrap().json()["mostFrames"],
        Value::Null
    );
}

#[test]
fn un_nombre_s_ecrit_comme_une_phrase_francaise() {
    assert_eq!(decimal(5.0, 1), "5");
    assert_eq!(decimal(5.5, 1), "5,5");
    assert_eq!(decimal(29.97, 2), "29,97");
    assert_eq!(decimal(-0.04, 1), "0");
    assert_eq!(prompt(None), "crossview");
}
