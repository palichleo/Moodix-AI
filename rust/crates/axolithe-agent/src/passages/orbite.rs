//! Ce que le serveur lit de « Changer la caméra » d'une vidéo faite (public/camera-orbit.mjs) : les bornes d'un
//! modèle et ce qu'une caméra placée à la main donne. Une pose est `{ azimuth, elevation, distance }` : des degrés à
//! droite de la caméra du clip, des degrés au-dessus, et son éloignement en multiple de celui de cette caméra (1 :
//! aussi loin). Ce que le modèle tient se dit en deux zones (sûre, possible), chacune une ellipse sur l'azimut et
//! l'élévation ; au-delà, ce qu'il n'a jamais appris, qui n'est pas fait. Ni une caméra trop près de celle du clip.
//! Le reste du module (dessin, brouillon, tailles proposées) sert la page.

use axolithe_core::{Code, Probleme};
use axolithe_store::js;
use serde_json::{Map, Value, json};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Intervalle {
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Distance {
    pub min: f64,
    pub max: f64,
    /// Le modèle ne tient pas l'éloignement, et dit pourquoi.
    pub indisponible: Option<String>,
}

/// Une zone : jusqu'où sur le côté caméra à niveau, jusqu'où au-dessus et au-dessous face au clip.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Zone {
    pub azimut: f64,
    pub haut: f64,
    pub bas: f64,
}

/// Ce que cet ordinateur a pris pour ses propres changements de caméra.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fait {
    pub pixels: f64,
    pub images: f64,
    pub secondes: f64,
}

/// Les bornes d'un outil (`orbitBounds`).
#[derive(Debug, Clone, PartialEq)]
pub struct Bornes {
    pub azimut: Intervalle,
    pub elevation: Intervalle,
    pub distance: Distance,
    pub sure: Zone,
    pub possible: Zone,
    /// Les degrés depuis la caméra du clip sous lesquels rien n'est fait.
    pub pres: f64,
    /// Les pixels de la taille conseillée tant que cet ordinateur n'a fait aucun changement de caméra.
    pub conseille: f64,
    /// Les secondes de travail par seconde de vidéo au-delà desquelles le Studio prévient.
    pub patience: f64,
    pub faits: Vec<Fait>,
}

/// Ce avec quoi l'outil se dessine quand le serveur ne dit rien d'une borne (ce que l'auteur de CrossView-Warp
/// donne).
pub fn bornes_par_defaut() -> Bornes {
    Bornes {
        azimut: Intervalle { min: -90.0, max: 90.0 },
        elevation: Intervalle { min: -35.0, max: 45.0 },
        distance: Distance {
            min: 0.5,
            max: 2.0,
            indisponible: None,
        },
        sure: Zone {
            azimut: 45.0,
            haut: 30.0,
            bas: 20.0,
        },
        possible: Zone {
            azimut: 90.0,
            haut: 45.0,
            bas: 35.0,
        },
        pres: 5.0,
        conseille: 589_824.0,
        patience: 60.0,
        faits: Vec::new(),
    }
}

/// Un nombre fini (`typeof value === 'number' && Number.isFinite(value)`).
pub(crate) fn reel(valeur: Option<&Value>) -> Option<f64> {
    js::fini(valeur)
}

/// Les bornes d'un outil, chacune celle du serveur quand il la donne entière, celle par défaut sinon.
pub fn bornes(refilm: Option<&Value>) -> Bornes {
    let defaut = bornes_par_defaut();
    let champ = |cle: &str| refilm.and_then(|refilm| refilm.get(cle));
    let axe = |cle: &str, defaut: Intervalle| {
        let propre = champ(cle);
        match (
            reel(propre.and_then(|p| p.get("min"))),
            reel(propre.and_then(|p| p.get("max"))),
        ) {
            (Some(min), Some(max)) if min < max => Intervalle { min, max },
            (Some(_) | None, Some(_) | None) => defaut,
        }
    };
    let loin = champ("distance");
    let distance = match (
        reel(loin.and_then(|l| l.get("min"))),
        reel(loin.and_then(|l| l.get("max"))),
    ) {
        (Some(min), Some(max)) if min > 0.0 && min <= max => Distance {
            min,
            max,
            indisponible: loin
                .and_then(|l| l.get("unavailable"))
                .and_then(Value::as_str)
                .filter(|dit| !dit.is_empty())
                .map(str::to_string),
        },
        (Some(_) | None, Some(_) | None) => defaut.distance.clone(),
    };
    let zone = |cle: &str, defaut: Zone| {
        let propre = champ("zones").and_then(|zones| zones.get(cle));
        let valeur = |nom: &str| reel(propre.and_then(|p| p.get(nom))).filter(|v| *v > 0.0);
        match (valeur("azimuth"), valeur("up"), valeur("down")) {
            (Some(azimut), Some(haut), Some(bas)) => Zone { azimut, haut, bas },
            (Some(_) | None, Some(_) | None, Some(_) | None) => defaut,
        }
    };
    let positif = |cle: &str, defaut: f64, zero_permis: bool| {
        reel(champ(cle))
            .filter(|v| if zero_permis { *v >= 0.0 } else { *v > 0.0 })
            .unwrap_or(defaut)
    };
    let faits = champ("made")
        .and_then(Value::as_array)
        .map(|lignes| {
            lignes
                .iter()
                .filter_map(|ligne| {
                    let v = |nom: &str| reel(ligne.get(nom)).filter(|v| *v > 0.0);
                    Some(Fait {
                        pixels: v("pixels")?,
                        images: v("frames")?,
                        secondes: v("seconds")?,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Bornes {
        azimut: axe("azimuth", defaut.azimut),
        elevation: axe("elevation", defaut.elevation),
        distance,
        sure: zone("safe", defaut.sure),
        possible: zone("maybe", defaut.possible),
        pres: positif("near", defaut.pres, true),
        conseille: positif("advised", defaut.conseille, false),
        patience: positif("patience", defaut.patience, false),
        faits,
    }
}

impl Bornes {
    /// Les bornes telles que la page les lit.
    pub fn json(&self) -> Map<String, Value> {
        let n = js::nombre;
        let intervalle = |i: Intervalle| json!({ "min": n(i.min), "max": n(i.max) });
        let zone = |z: Zone| json!({ "azimuth": n(z.azimut), "up": n(z.haut), "down": n(z.bas) });
        let mut distance = Map::new();
        distance.insert("min".into(), n(self.distance.min));
        distance.insert("max".into(), n(self.distance.max));
        if let Some(dit) = &self.distance.indisponible {
            distance.insert("unavailable".into(), json!(dit));
        }
        let mut sortie = Map::new();
        sortie.insert("azimuth".into(), intervalle(self.azimut));
        sortie.insert("elevation".into(), intervalle(self.elevation));
        sortie.insert("distance".into(), Value::Object(distance));
        sortie.insert(
            "zones".into(),
            json!({ "safe": zone(self.sure), "maybe": zone(self.possible) }),
        );
        sortie.insert("near".into(), n(self.pres));
        sortie.insert("advised".into(), n(self.conseille));
        sortie.insert("patience".into(), n(self.patience));
        sortie.insert(
            "made".into(),
            Value::Array(
                self.faits
                    .iter()
                    .map(|f| json!({ "pixels": n(f.pixels), "frames": n(f.images), "seconds": n(f.secondes) }))
                    .collect(),
            ),
        );
        sortie
    }
}

/// Une pose.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pose {
    pub azimut: f64,
    pub elevation: f64,
    pub distance: f64,
}

impl Pose {
    pub fn json(&self) -> Value {
        json!({
            "azimuth": js::nombre(self.azimut),
            "elevation": js::nombre(self.elevation),
            "distance": js::nombre(self.distance),
        })
    }
}

/// Une caméra : une pose tenue tout le clip, ou deux, du début à la fin.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Camera {
    Fixe(Pose),
    Mouvement { debut: Pose, fin: Pose },
}

/// Où une pose se tient dans ce que le modèle sait faire.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    Sure,
    Possible,
    Hors,
    Pres,
}

fn dans(pose: &Pose, zone: &Zone) -> bool {
    let hauteur = if pose.elevation >= 0.0 { zone.haut } else { zone.bas };
    (pose.azimut / zone.azimut).powi(2) + (pose.elevation / hauteur).powi(2) <= 1.0
}

/// « safe », « maybe » ou « out » (`orbitZone`).
pub fn zone(pose: &Pose, bornes: &Bornes) -> Place {
    if dans(pose, &bornes.sure) {
        Place::Sure
    } else if dans(pose, &bornes.possible) {
        Place::Possible
    } else {
        Place::Hors
    }
}

/// Ce qu'une caméra donne (`orbitWorst`) : hors du modèle quand une de ses poses l'est, trop près quand elle quitte
/// à peine celle du clip (la pose tenue ; les deux bouts d'une caméra qui bouge), sinon la moins sûre de ses poses.
pub fn pire(camera: &Camera, bornes: &Bornes) -> Place {
    let poses: Vec<&Pose> = match camera {
        Camera::Fixe(pose) => vec![pose],
        Camera::Mouvement { debut, fin } => vec![debut, fin],
    };
    let zones: Vec<Place> = poses.iter().map(|pose| zone(pose, bornes)).collect();
    if zones.contains(&Place::Hors) {
        return Place::Hors;
    }
    if !poses
        .iter()
        .any(|pose| pose.azimut.hypot(pose.elevation) >= bornes.pres)
    {
        return Place::Pres;
    }
    if zones.contains(&Place::Possible) {
        Place::Possible
    } else {
        Place::Sure
    }
}

/// Pourquoi la caméra n'est pas faite (`orbitRefusal`), ou rien.
pub fn refus(camera: &Camera, bornes: &Bornes) -> Option<Probleme> {
    match pire(camera, bornes) {
        Place::Hors => Some(Probleme::new(Code::OrbiteHors)),
        Place::Pres => Some(Probleme::new(Code::OrbitePres)),
        Place::Sure | Place::Possible => None,
    }
}
