//! Les formats d'image et leurs tailles (public/formats.mjs, ce que le serveur en lit) : une liste courte et nette
//! par format. Chaque taille est un multiple de 32 (la grille latente des modèles de vidéo) et garde son rapport à
//! 1 % près, sauf les tailles de MiniMax (768 × 448, 1344 × 768), rangées en 16:9.
//!
//! La page garde sa copie (`public/formats.mjs`) tant qu'elle n'est pas générée d'ici : les deux listes se tiennent
//! pareilles, un essai de la page les compare (tests/formats.mjs).

use serde_json::Value;

/// Une taille d'image.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Taille {
    pub largeur: i64,
    pub hauteur: i64,
}

const fn t(largeur: i64, hauteur: i64) -> Taille {
    Taille { largeur, hauteur }
}

/// Un format : son nom (« 16:9 »), son rapport, ses tailles.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Format {
    pub id: &'static str,
    pub rapport: f64,
    tailles: &'static [Taille],
    tournees: bool,
}

const PAYSAGE: [Taille; 6] = [
    t(512, 288),
    t(768, 448),
    t(1024, 576),
    t(1344, 768),
    t(1600, 896),
    t(1920, 1088),
];
const CLASSIQUE: [Taille; 7] = [
    t(384, 288),
    t(512, 384),
    t(640, 480),
    t(768, 576),
    t(1024, 768),
    t(1280, 960),
    t(1536, 1152),
];
const PHOTO: [Taille; 7] = [
    t(384, 256),
    t(576, 384),
    t(768, 512),
    t(960, 640),
    t(1152, 768),
    t(1344, 896),
    t(1536, 1024),
];
const CARRE: [Taille; 6] = [
    t(384, 384),
    t(512, 512),
    t(768, 768),
    t(1024, 1024),
    t(1280, 1280),
    t(1536, 1536),
];
const CINEMA: [Taille; 4] = [t(672, 288), t(896, 384), t(1344, 576), t(1792, 768)];

const fn format(id: &'static str, rapport: f64, tailles: &'static [Taille], tournees: bool) -> Format {
    Format {
        id,
        rapport,
        tailles,
        tournees,
    }
}

/// Les formats, dans l'ordre de la page (`FORMATS`).
pub const FORMATS: [Format; 8] = [
    format("16:9", 16.0 / 9.0, &PAYSAGE, false),
    format("9:16", 9.0 / 16.0, &PAYSAGE, true),
    format("1:1", 1.0, &CARRE, false),
    format("4:3", 4.0 / 3.0, &CLASSIQUE, false),
    format("3:4", 3.0 / 4.0, &CLASSIQUE, true),
    format("3:2", 3.0 / 2.0, &PHOTO, false),
    format("2:3", 2.0 / 3.0, &PHOTO, true),
    format("21:9", 21.0 / 9.0, &CINEMA, false),
];

fn tourner(liste: &[Taille], tournees: bool) -> Vec<Taille> {
    liste
        .iter()
        .map(|taille| {
            if tournees {
                t(taille.hauteur, taille.largeur)
            } else {
                *taille
            }
        })
        .collect()
}

impl Format {
    /// Ses tailles, de la plus petite à la plus grande.
    pub fn tailles(&self) -> Vec<Taille> {
        tourner(self.tailles, self.tournees)
    }
}

/// Le format de ce nom.
pub fn format_nomme(id: &str) -> Option<&'static Format> {
    FORMATS.iter().find(|format| format.id == id)
}

/// Les deux tailles de plus que Krea 2 fait dans chaque format paysage (`further`) ; un portrait les tourne.
fn plus_loin(id: &str) -> Option<(&'static [Taille], bool)> {
    const SEIZE: [Taille; 2] = [t(2240, 1248), t(2560, 1440)];
    const UN: [Taille; 2] = [t(1792, 1792), t(2048, 2048)];
    const QUATRE: [Taille; 2] = [t(1792, 1344), t(2048, 1536)];
    const TROIS: [Taille; 2] = [t(1728, 1152), t(1920, 1280)];
    const VINGT: [Taille; 2] = [t(2240, 960), t(2688, 1152)];
    Some(match id {
        "16:9" => (&SEIZE, false),
        "9:16" => (&SEIZE, true),
        "1:1" => (&UN, false),
        "4:3" => (&QUATRE, false),
        "3:4" => (&QUATRE, true),
        "3:2" => (&TROIS, false),
        "2:3" => (&TROIS, true),
        "21:9" => (&VINGT, false),
        _ => return None,
    })
}

/// Les tailles d'une famille qui a ses listes à elle (`FAMILY_SIZES`) : Krea 2, un modèle d'images, laisse les deux
/// plus petites tailles de chaque liste et va deux tailles plus loin (mesuré jusqu'à 2560 × 1440 sur une carte de
/// 12 Go, 18/11/2026).
pub fn tailles_de_famille(famille: &str, format: &Format) -> Option<Vec<Taille>> {
    if famille != "krea2" {
        return None;
    }
    let mut liste: Vec<Taille> = format.tailles().into_iter().skip(2).collect();
    if let Some((plus, tournees)) = plus_loin(format.id) {
        liste.extend(tourner(plus, tournees));
    }
    Some(liste)
}

/// Un côté convient-il aux bornes d'un réglage (`min`, `max`, `multipleOf` d'une famille) ?
fn convient(valeur: i64, spec: Option<&Value>) -> bool {
    let borne = |cle: &str| spec.and_then(|spec| spec.get(cle)).and_then(Value::as_f64);
    let v = valeur as f64;
    borne("min").is_none_or(|min| v >= min)
        && borne("max").is_none_or(|max| v <= max)
        && borne("multipleOf")
            .filter(|pas| *pas != 0.0)
            .is_none_or(|pas| v % pas == 0.0)
}

/// Le modèle prend-il cette taille (`sizeFits`) ? `largeur`, `hauteur` : ses bornes.
pub fn taille_convient(taille: Taille, largeur: Option<&Value>, hauteur: Option<&Value>) -> bool {
    convient(taille.largeur, largeur) && convient(taille.hauteur, hauteur)
}

/// Les tailles d'un format que le modèle prend (`sizesFor`), dans les listes de sa famille quand elle en a.
pub fn tailles_pour(
    format: &Format,
    largeur: Option<&Value>,
    hauteur: Option<&Value>,
    famille: Option<&str>,
) -> Vec<Taille> {
    famille
        .and_then(|famille| tailles_de_famille(famille, format))
        .unwrap_or_else(|| format.tailles())
        .into_iter()
        .filter(|taille| taille_convient(*taille, largeur, hauteur))
        .collect()
}

/// Le format d'une taille, à 4 % près de son rapport (`formatOf`).
pub fn format_de(largeur: f64, hauteur: f64) -> Option<&'static Format> {
    if !(largeur > 0.0 && hauteur > 0.0) {
        return None;
    }
    let mut meilleur: Option<(&'static Format, f64)> = None;
    for format in &FORMATS {
        let ecart = (largeur / hauteur / format.rapport - 1.0).abs();
        if ecart <= 0.04 && meilleur.is_none_or(|(_, avant)| ecart < avant) {
            meilleur = Some((format, ecart));
        }
    }
    meilleur.map(|(format, _)| format)
}

/// Le format le plus proche d'un rapport, même loin (`nearestFormat` sans liste).
pub fn format_le_plus_proche(largeur: f64, hauteur: f64) -> Option<&'static Format> {
    if !(largeur > 0.0 && hauteur > 0.0) {
        return None;
    }
    format_de(largeur, hauteur).or_else(|| {
        let distance = |format: &Format| (largeur / hauteur / format.rapport).ln().abs();
        FORMATS.iter().reduce(|meilleur, format| {
            if distance(format) < distance(meilleur) {
                format
            } else {
                meilleur
            }
        })
    })
}

/// Dans `liste`, la taille la plus proche de `points` sur une échelle de rapports (`nearestSize`).
pub fn taille_la_plus_proche(liste: &[Taille], points: f64) -> Option<Taille> {
    let mut meilleure: Option<(Taille, f64)> = None;
    for taille in liste {
        let distance = ((taille.largeur * taille.hauteur) as f64 / points).ln().abs();
        if meilleure.is_none_or(|(_, avant)| distance < avant) {
            meilleure = Some((*taille, distance));
        }
    }
    meilleure.map(|(taille, _)| taille)
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn chaque_taille_est_nette_dans_son_format() {
        for format in &FORMATS {
            let tailles = format.tailles();
            for taille in &tailles {
                let minimax = matches!(
                    (taille.largeur, taille.hauteur),
                    (768, 448) | (1344, 768) | (448, 768) | (768, 1344)
                );
                assert_eq!(taille.largeur % 32, 0);
                assert_eq!(taille.hauteur % 32, 0);
                let ecart = (taille.largeur as f64 / taille.hauteur as f64 / format.rapport - 1.0).abs();
                assert!(minimax || ecart <= 0.01, "{} {taille:?}", format.id);
                assert_eq!(
                    format_de(taille.largeur as f64, taille.hauteur as f64).map(|f| f.id),
                    Some(format.id)
                );
            }
        }
    }

    #[test]
    fn krea_2_a_ses_listes() {
        let seize = format_nomme("16:9").unwrap();
        let liste = tailles_de_famille("krea2", seize).unwrap();
        assert_eq!(liste.first(), Some(&t(1024, 576)));
        assert_eq!(liste.last(), Some(&t(2560, 1440)));
        let portrait = tailles_de_famille("krea2", format_nomme("9:16").unwrap()).unwrap();
        assert_eq!(portrait.last(), Some(&t(1440, 2560)));
        assert!(tailles_de_famille("ltx25", seize).is_none());
    }

    #[test]
    fn les_tailles_qu_un_modele_prend() {
        let carre = format_nomme("1:1").unwrap();
        let bornes = json!({ "min": 512, "max": 1024, "multipleOf": 64 });
        let prises = tailles_pour(carre, Some(&bornes), Some(&bornes), None);
        assert_eq!(prises, vec![t(512, 512), t(768, 768), t(1024, 1024)]);
        assert_eq!(taille_la_plus_proche(&prises, 700.0 * 700.0), Some(t(768, 768)));
        assert_eq!(format_de(1280.0, 800.0), None);
        assert_eq!(format_le_plus_proche(1280.0, 800.0).map(|f| f.id), Some("3:2"));
    }
}
