//! « Changer la caméra » d'une vidéo faite (le verbe `refilm_video`), côté serveur (lib/refilm.mjs) : la caméra
//! placée à la main dans le Studio, vérifiée avant toute proposition, et la taille à laquelle le clip est filmé de
//! nouveau. Les règles sont celles de la famille (`refilm` de runner/families/ltx25_refilm.json), dites dans les mots
//! du Studio ; le moteur tient les mêmes sur le fichier lui-même (runner/video/refilm.py).
//!
//! Le verbe est de la main de l'utilisateur seulement : jamais offert à Axolithe, il ne demande ni prompt (le clip
//! dit ce qui est filmé ; le travail reçoit le mot de l'auteur du LoRA) ni durée (celle du clip, ramenée à ce que le
//! modèle prend). Seul ce qui ne peut pas être fait est refusé : un clip grand ou long prend plus de temps, jamais
//! refusé pour cela.

use axolithe_core::{Code, Probleme};
use axolithe_store::js;
use serde_json::{Map, Value, json};

use super::orbite::{self, Camera, Intervalle, Pose};

pub const REFILM: &str = "refilm_video";
/// Ce à quoi le modèle filme ; le clip est retimé dessus.
const CADENCE: f64 = 24.0;
const CLES_POSE: [&str; 3] = ["azimuth", "elevation", "distance"];

/// Un nombre comme une phrase française l'écrit : 5 → « 5 », 5.5 → « 5,5 », 29.97 → « 29,97 » (`decimal`).
pub fn decimal(valeur: f64, chiffres: i32) -> String {
    let echelle = 10f64.powi(chiffres);
    // (`+ 0.0` : un zéro négatif s'écrit « 0 », comme `toFixed`.)
    let arrondi = (valeur * echelle + 0.5).floor() / echelle + 0.0;
    let mut texte = format!("{arrondi:.prec$}", prec = chiffres.max(0) as usize);
    if texte.contains('.') {
        texte = texte.trim_end_matches('0').trim_end_matches('.').to_string();
    }
    texte.replace('.', ",")
}

/// Un clip plus long que ce que le modèle filme (`longSaid`).
pub fn trop_long(secondes: f64) -> Probleme {
    Probleme::new(Code::RefilmTropLong).avec("secondes", decimal(secondes, 1))
}

/// Ce qu'une famille tient de la caméra et des clips (`refilmBounds`).
#[derive(Debug, Clone, PartialEq)]
pub struct Bornes {
    pub orbite: orbite::Bornes,
    /// Les cadences des clips qu'elle prend.
    pub cadence_source: Intervalle,
    /// Le plus d'images qu'elle filme (la dernière de ses `frames` : 481, 20 s à 24 par seconde) ; l'infini sans
    /// liste.
    pub images_max: f64,
    /// La part dont une taille choisie peut s'écarter de la forme du clip.
    pub forme: f64,
}

impl Bornes {
    /// Les bornes telles que la page les lit (`mostFrames` infini s'écrit `null`, comme `JSON.stringify`).
    pub fn json(&self) -> Value {
        let mut sortie = self.orbite.json();
        sortie.insert(
            "sourceFps".into(),
            json!({ "min": js::nombre(self.cadence_source.min), "max": js::nombre(self.cadence_source.max) }),
        );
        sortie.insert("mostFrames".into(), js::nombre(self.images_max));
        sortie.insert("shape".into(), js::nombre(self.forme));
        Value::Object(sortie)
    }
}

/// Les bornes d'une famille, rien pour une famille sans `refilm`.
pub fn bornes(manifeste: Option<&Value>) -> Option<Bornes> {
    let propre = manifeste?
        .get("refilm")
        .filter(|propre| propre.is_object() || propre.is_array())?;
    let cadence = propre.get("sourceFps");
    let cadence_source = match (
        orbite::reel(cadence.and_then(|c| c.get("min"))),
        orbite::reel(cadence.and_then(|c| c.get("max"))),
    ) {
        (Some(min), Some(max)) if min > 0.0 && min <= max => Intervalle { min, max },
        (Some(_) | None, Some(_) | None) => Intervalle {
            min: CADENCE,
            max: CADENCE,
        },
    };
    let images = manifeste?
        .get("parameters")
        .and_then(|p| p.get("frames"))
        .and_then(|f| f.get("choices"));
    let images_max = match images.and_then(Value::as_array) {
        Some(liste) if !liste.is_empty() && liste.iter().all(|i| js::entier(Some(i)).is_some()) => {
            liste.iter().filter_map(Value::as_f64).fold(f64::NEG_INFINITY, f64::max)
        }
        Some(_) | None => f64::INFINITY,
    };
    Some(Bornes {
        orbite: orbite::bornes(Some(propre)),
        cadence_source,
        images_max,
        forme: orbite::reel(propre.get("shape"))
            .filter(|forme| *forme >= 0.0)
            .unwrap_or(0.1),
    })
}

fn objet(valeur: &Value) -> Option<&Map<String, Value>> {
    valeur.as_object()
}

/// Une pose telle que le Studio l'envoie, dans les barres et l'éloignement du modèle ; refusée en mots.
fn pose(valeur: &Value, bornes: &Bornes) -> Result<Pose, Probleme> {
    let invalide = || Probleme::new(Code::RefilmCameraInvalide);
    let Some(cles) = objet(valeur) else {
        return Err(invalide());
    };
    if cles.keys().any(|cle| !CLES_POSE.contains(&cle.as_str())) {
        return Err(invalide());
    }
    // Une pose sans éloignement est aussi loin que la caméra du clip, comme le Studio la dessine.
    let distance = match cles.get("distance") {
        None | Some(Value::Null) => Some(1.0),
        Some(valeur) => orbite::reel(Some(valeur)),
    };
    let (Some(azimut), Some(elevation), Some(distance)) = (
        orbite::reel(cles.get("azimuth")),
        orbite::reel(cles.get("elevation")),
        distance,
    ) else {
        return Err(invalide());
    };
    let loin = &bornes.orbite.distance;
    if distance < loin.min || distance > loin.max {
        return Err(match &loin.indisponible {
            Some(dit) => Probleme::new(Code::RefilmDistanceIndisponible).avec("raison", dit),
            None => Probleme::new(Code::RefilmDistance)
                .avec("min", decimal(loin.min, 1))
                .avec("max", decimal(loin.max, 1)),
        });
    }
    let (az, el) = (&bornes.orbite.azimut, &bornes.orbite.elevation);
    if azimut < az.min || azimut > az.max || elevation < el.min || elevation > el.max {
        return Err(Probleme::new(Code::OrbiteHors));
    }
    Ok(Pose {
        azimut,
        elevation,
        distance,
    })
}

/// La caméra d'une demande telle qu'elle sera faite (`refilmCamera`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CameraDemandee {
    /// La pose tenue, ou celle de la fin.
    pub camera: Pose,
    /// Celle du début quand elle bouge.
    pub debut: Option<Pose>,
    /// Le point autour duquel elle tourne, en fractions de la première image.
    pub pivot: Option<(f64, f64)>,
}

impl CameraDemandee {
    /// Ce que la fiche de la prise garde de sa caméra (`refilmSheet`, relu par le Studio).
    pub fn fiche(&self) -> Value {
        let mut fiche = Map::new();
        fiche.insert("camera".into(), self.camera.json());
        if let Some(debut) = &self.debut {
            fiche.insert("camera_start".into(), debut.json());
        }
        if let Some((x, y)) = self.pivot {
            fiche.insert("pivot".into(), json!({ "x": js::nombre(x), "y": js::nombre(y) }));
        }
        Value::Object(fiche)
    }
}

/// `camera`, `camera_start`, `pivot` d'une demande, refusés dans les mots du Studio : une pose hors de ce que le
/// modèle a appris, ou qui quitte à peine la caméra du clip.
pub fn camera(demande: &Value, bornes: &Bornes) -> Result<CameraDemandee, Probleme> {
    let champ = |cle: &str| demande.get(cle).filter(|valeur| !valeur.is_null());
    let Some(fin) = champ("camera") else {
        return Err(Probleme::new(Code::RefilmCameraManque));
    };
    let fin = pose(fin, bornes)?;
    let debut = champ("camera_start").map(|debut| pose(debut, bornes)).transpose()?;
    let tenue = match debut {
        Some(debut) => Camera::Mouvement { debut, fin },
        None => Camera::Fixe(fin),
    };
    if let Some(refus) = orbite::refus(&tenue, &bornes.orbite) {
        return Err(refus);
    }
    let pivot = match champ("pivot") {
        None => None,
        Some(point) => {
            let lu = objet(point).and_then(|cles| {
                if cles.keys().any(|cle| cle != "x" && cle != "y") {
                    return None;
                }
                let dans = |cle: &str| {
                    cles.get(cle)
                        .and_then(Value::as_f64)
                        .filter(|v| (0.0..=1.0).contains(v))
                };
                Some((dans("x")?, dans("y")?))
            });
            Some(lu.ok_or_else(|| Probleme::new(Code::RefilmPivot))?)
        }
    };
    Ok(CameraDemandee {
        camera: fin,
        debut,
        pivot,
    })
}

/// Le clip qu'est une prise, autant que sa fiche le dit (`clipOf`) : `{ width, height, frames, fps }`. Les images
/// du fichier d'une suite : le clip qu'elle continue puis ce qu'elle ajoute (`continuation`).
pub fn clip(fiche: &Value, rang: usize, format: Option<&Value>) -> Value {
    let sortie = fiche.get("outputs").and_then(|sorties| sorties.get(rang));
    let parametres = fiche.get("parameters");
    let defini = |valeur: Option<&Value>| valeur.filter(|v| !v.is_null()).cloned();
    let premier = |cle: &str| {
        defini(format.and_then(|f| f.get(cle)))
            .or_else(|| defini(sortie.and_then(|s| s.get(cle))))
            .or_else(|| defini(parametres.and_then(|p| p.get(cle))))
    };
    let suite = parametres.and_then(|p| p.get("continuation"));
    let positif = |cle: &str| {
        suite
            .and_then(|s| s.get(cle))
            .and_then(Value::as_f64)
            .filter(|v| *v > 0.0)
    };
    let images = match (positif("sourceFrames"), positif("newFrames")) {
        (Some(avant), Some(ajoutees)) => Some(js::nombre(avant + ajoutees)),
        (Some(_) | None, Some(_) | None) => defini(parametres.and_then(|p| p.get("frames"))),
    };
    let cadence = match js::fini(parametres.and_then(|p| p.get("fps"))) {
        Some(cadence) => js::nombre(cadence),
        None => format
            .and_then(|f| f.get("fps"))
            .filter(|v| !v.is_null())
            .cloned()
            .unwrap_or(Value::Null),
    };
    let mut clip = Map::new();
    for (cle, valeur) in [
        ("width", premier("width")),
        ("height", premier("height")),
        ("frames", images),
    ] {
        if let Some(valeur) = valeur {
            clip.insert(cle.into(), valeur);
        }
    }
    clip.insert("fps".into(), cadence);
    Value::Object(clip)
}

/// Une taille : largeur et hauteur.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Taille {
    pub largeur: i64,
    pub hauteur: i64,
}

/// Ce à quoi un clip est filmé de nouveau sans taille choisie (`refilmFormat`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Format {
    pub taille: Taille,
    pub images: i64,
}

/// Sa taille ramenée aux multiples de 32 en son milieu, et les images à 24 par seconde que sa longueur couvre,
/// 8n + 1 (output_format de runner/video/refilm.py). Refusé en mots pour une cadence que le modèle ne prend pas, un
/// clip trop petit, trop court, ou plus long que ce que le modèle filme ; jamais pour le temps qu'il prend.
pub fn format(clip: &Value, bornes: &Bornes) -> Result<Format, Probleme> {
    let entier = |cle: &str| js::entier(clip.get(cle)).filter(|v| *v > 0);
    let (Some(largeur), Some(hauteur), Some(images), Some(cadence)) = (
        entier("width"),
        entier("height"),
        entier("frames"),
        js::fini(clip.get("fps")).filter(|v| *v > 0.0),
    ) else {
        return Err(Probleme::new(Code::RefilmInconnue));
    };
    let source = bornes.cadence_source;
    if cadence < source.min || cadence > source.max {
        return Err(Probleme::new(Code::RefilmCadence)
            .avec("cadence", decimal(cadence, 2))
            .avec("min", decimal(source.min, 1))
            .avec("max", decimal(source.max, 1)));
    }
    let taille = Taille {
        largeur: largeur / 32 * 32,
        hauteur: hauteur / 32 * 32,
    };
    if taille.largeur.min(taille.hauteur) < 64 {
        return Err(Probleme::new(Code::RefilmTropPetite));
    }
    let couvertes = (((images - 1) as f64 / cadence) * CADENCE + 1e-6).floor() as i64 + 1;
    let compte = (couvertes - 1).div_euclid(8) * 8 + 1;
    if compte < 9 {
        return Err(Probleme::new(Code::RefilmTropCourte));
    }
    if compte as f64 > bornes.images_max {
        return Err(trop_long((bornes.images_max - 1.0) / CADENCE));
    }
    Ok(Format { taille, images: compte })
}

/// La taille à laquelle un clip est filmé (`refilmSize`) : `taille` quand le Studio en a choisi une, sinon la
/// sienne ramenée aux multiples de 32 (`fait`), toujours prise. Une taille choisie est en multiples de 32, de 64
/// pixels au moins, au plus celle du clip, et garde sa forme à `bornes.forme` près (de `clip`, sa propre taille).
pub fn taille(taille: Option<&Value>, fait: Taille, clip: &Value, bornes: &Bornes) -> Result<Taille, Probleme> {
    let Some(taille) = taille.filter(|t| !t.is_null()) else {
        return Ok(fait);
    };
    let lue = objet(taille).and_then(|cles| {
        if cles.keys().any(|cle| cle != "width" && cle != "height") {
            return None;
        }
        let cote = |cle: &str| js::entier(cles.get(cle)).filter(|v| *v >= 64 && v % 32 == 0);
        Some(Taille {
            largeur: cote("width")?,
            hauteur: cote("height")?,
        })
    });
    let Some(choisie) = lue else {
        return Err(Probleme::new(Code::RefilmTaille));
    };
    if choisie == fait {
        return Ok(choisie);
    }
    if choisie.largeur > fait.largeur || choisie.hauteur > fait.hauteur {
        return Err(Probleme::new(Code::RefilmTailleMax)
            .avec("largeur", fait.largeur)
            .avec("hauteur", fait.hauteur));
    }
    // Les mêmes opérations que le moteur, pour que les deux trouvent la même chose au bord.
    let nombre = |cle: &str| clip.get(cle).and_then(Value::as_f64).unwrap_or(f64::NAN);
    let ecart = (choisie.largeur as f64 * nombre("height")) / (choisie.hauteur as f64 * nombre("width")) - 1.0;
    if ecart.abs() > bornes.forme {
        return Err(Probleme::new(Code::RefilmForme).avec("part", decimal(bornes.forme * 100.0, 1)));
    }
    Ok(choisie)
}

/// Les paramètres du travail pour une caméra, comme le moteur les lit, et la taille du clip telle que sa fiche la
/// dit (`refilmParameters`), que le moteur compare à son fichier.
pub fn parametres(camera: &CameraDemandee, clip: Option<&Value>) -> Value {
    let mut sortie = Map::new();
    let n = js::nombre;
    sortie.insert("azimuth".into(), n(camera.camera.azimut));
    sortie.insert("elevation".into(), n(camera.camera.elevation));
    sortie.insert("distance".into(), n(camera.camera.distance));
    if let Some(debut) = &camera.debut {
        sortie.insert("start_azimuth".into(), n(debut.azimut));
        sortie.insert("start_elevation".into(), n(debut.elevation));
        sortie.insert("start_distance".into(), n(debut.distance));
    }
    if let Some((x, y)) = camera.pivot {
        sortie.insert("pivot_x".into(), n(x));
        sortie.insert("pivot_y".into(), n(y));
    }
    if let Some(clip) = clip.filter(|clip| !clip.is_null()) {
        for (cle, nom) in [("source_width", "width"), ("source_height", "height")] {
            if let Some(valeur) = clip.get(nom) {
                sortie.insert(cle.into(), valeur.clone());
            }
        }
    }
    Value::Object(sortie)
}

/// Le mot que le travail reçoit pour prompt : celui avec lequel l'auteur du LoRA l'a entraîné (le modèle de la
/// famille).
pub fn prompt(manifeste: Option<&Value>) -> Value {
    manifeste
        .and_then(|m| m.get("template"))
        .and_then(|t| t.get("parameters"))
        .and_then(|p| p.get("prompt"))
        .and_then(|p| p.get("value"))
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or_else(|| json!("crossview"))
}

#[cfg(test)]
mod essais;
