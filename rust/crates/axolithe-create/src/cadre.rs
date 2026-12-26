//! Le cadre d'une création : ce qu'elle sera vraiment (son média, sa taille d'arrivée, sa durée, l'image qui lui donne
//! sa forme). La page le dessine sans connaître aucun modèle.

use axolithe_agent::catalogue::Catalogue;
use axolithe_models::familles::Familles;
use serde_json::{Map, Value, json};

use crate::Media;
use crate::monde::Monde;
use crate::proposition::{Proposition, role_de_famille};

/// Les rôles d'une image ou d'une vidéo qui donne sa forme à une création (`as` de sa famille), dans leur ordre.
const ROLES_DE_FORME: [&str; 3] = ["start_image", "source", "end_image"];
/// Une image modifiée sans taille demandée fait à peu près un mégapixel, à des côtés multiples de 32.
const POINTS_D_UNE_RETOUCHE: f64 = 1024.0 * 1024.0;
/// Le plus grand côté que fait l'agrandissement par passes (runner/pipelines/seedvr2.py).
const COTE_MAX: f64 = 8192.0;

fn nombre(parametres: &Map<String, Value>, cle: &str) -> Option<f64> {
    axolithe_agent::valeur::fini(parametres.get(cle)).filter(|n| *n > 0.0)
}

/// `cote` au multiple de `pas` le plus proche, comme Python l'arrondit.
fn au_multiple(cote: f64, pas: f64) -> f64 {
    (cote / pas).round_ties_even() * pas
}

/// La taille d'une image ou d'une vidéo agrandie de `facteur`, `passes` fois, jamais au-delà de son plus grand côté.
fn agrandie(source: (f64, f64), facteur: f64, passes: f64, plus_grand: Option<f64>) -> (f64, f64) {
    let limite = plus_grand.unwrap_or(COTE_MAX).min(COTE_MAX);
    let (mut largeur, mut hauteur) = source;
    let mut faites = 0.0;
    while faites < passes {
        let (mut l, mut h) = (
            (largeur * facteur).round_ties_even(),
            (hauteur * facteur).round_ties_even(),
        );
        if l.max(h) > limite {
            let part = limite / l.max(h);
            l = (l * part).round_ties_even();
            h = (h * part).round_ties_even();
        }
        if faites > 0.0 && facteur > 1.0 && l.max(h) <= largeur.max(hauteur) {
            break;
        }
        (largeur, hauteur) = (l, h);
        faites += 1.0;
    }
    (largeur, hauteur)
}

/// La taille d'une image ou d'une vidéo agrandie d'un facteur fixe (runner/pipelines/realesrgan.py) : ramenée à des
/// côtés pairs seulement quand elle dépasse, ou pour une vidéo.
fn agrandie_d_un_coup(source: (f64, f64), facteur: f64, plus_grand: Option<f64>, video: bool) -> (f64, f64) {
    let (mut largeur, mut hauteur) = (source.0 * facteur, source.1 * facteur);
    if let Some(limite) = plus_grand.filter(|limite| largeur.max(hauteur) > *limite) {
        let part = limite / largeur.max(hauteur);
        let cote = |cote: f64| limite.min(au_multiple(cote * part, 2.0).max(2.0));
        (largeur, hauteur) = (cote(largeur), cote(hauteur));
    }
    if video {
        largeur += largeur % 2.0;
        hauteur += hauteur % 2.0;
    }
    (largeur, hauteur)
}

/// La taille qui sera faite, quand elle est connue.
pub(crate) fn taille(proposition: &Proposition, familles: &Familles) -> Option<(f64, f64)> {
    let catalogue = Catalogue {
        workflows: &[],
        familles,
    };
    let workflow = proposition.workflow.clone().en_valeur();
    let parametres = proposition.parametres();
    let dite = nombre(&parametres, "width").zip(nombre(&parametres, "height"));
    let source = proposition.carte.source;
    let fait = |tache: &str| catalogue.fait_la_tache(&workflow, tache);
    if fait("replace_character") {
        // La forme de la vidéo suivie, autour des points demandés (runner/pipelines/wan_scail2.py).
        let ((l, h), (sl, sh)) = (dite?, source?);
        let cote = |cote: f64| au_multiple(cote, 32.0).max(256.0);
        return Some((cote((l * h * sl / sh).sqrt()), cote((l * h * sh / sl).sqrt())));
    }
    if dite.is_some() {
        return dite;
    }
    let plus_grand = nombre(&parametres, "max_side");
    if fait("upscale") {
        if let Some(facteur) = nombre(&parametres, "scale") {
            let passes = nombre(&parametres, "passes").unwrap_or(1.0);
            return Some(agrandie(source?, facteur, passes, plus_grand));
        }
        let facteur = catalogue.agrandissement(&workflow)? as f64;
        return Some(agrandie_d_un_coup(source?, facteur, plus_grand, proposition.video()));
    }
    if fait("interpolate") {
        return source;
    }
    let (l, h) = source.filter(|_| proposition.media == Media::Image)?;
    Some((
        au_multiple((POINTS_D_UNE_RETOUCHE * l / h).sqrt(), 32.0),
        au_multiple((POINTS_D_UNE_RETOUCHE * h / l).sqrt(), 32.0),
    ))
}

/// La durée qui sera faite, en secondes, quand elle est connue ; pour une suite, ce qu'elle ajoute.
pub(crate) fn secondes(proposition: &Proposition, familles: &Familles) -> Option<f64> {
    let parametres = proposition.parametres();
    match proposition.media {
        Media::Audio => nombre(&parametres, "seconds"),
        Media::Video => {
            let catalogue = Catalogue {
                workflows: &[],
                familles,
            };
            if catalogue.fait_la_tache(&proposition.workflow.clone().en_valeur(), "replace_character") {
                return None;
            }
            let repris = if proposition.suite() {
                nombre(&parametres, "overlap_frames").unwrap_or(0.0)
            } else {
                0.0
            };
            nombre(&parametres, "frames")
                .zip(nombre(&parametres, "fps"))
                .map(|(images, fps)| (images - repris) / fps)
        }
        Media::Image | Media::Objet => None,
    }
}

/// L'entrée qui donne sa forme à la création.
pub(crate) fn entree_de_forme<'a>(proposition: &'a Proposition, familles: &Familles) -> Option<&'a Map<String, Value>> {
    ROLES_DE_FORME.iter().find_map(|comme| {
        proposition.entrees.iter().find(|entree| {
            let role = entree.get("role").and_then(Value::as_str).unwrap_or_default();
            role_de_famille(familles, proposition.workflow.pipeline(), role)
                .and_then(|r| r.get("as"))
                .and_then(Value::as_str)
                == Some(comme)
        })
    })
}

/// Le média d'une entrée.
pub(crate) fn media_de<'a>(proposition: &Proposition, familles: &'a Familles, entree: &Map<String, Value>) -> &'a str {
    let role = entree.get("role").and_then(Value::as_str).unwrap_or_default();
    role_de_famille(familles, proposition.workflow.pipeline(), role)
        .and_then(|r| r.get("media"))
        .and_then(Value::as_str)
        .unwrap_or("image")
}

/// L'adresse de l'image qui donne sa forme à la création.
fn image(proposition: &Proposition, monde: &dyn Monde, familles: &Familles) -> Option<String> {
    if !matches!(proposition.media, Media::Image | Media::Video) {
        return None;
    }
    let source = entree_de_forme(proposition, familles)?;
    monde.apercu(
        source,
        &proposition.conversation,
        media_de(proposition, familles, source),
    )
}

/// Ce que la page dessine : `{media, largeur, hauteur, secondes, image}`, ce qui n'est pas su absent.
pub(crate) fn cadre(proposition: &Proposition, monde: &dyn Monde, familles: &Familles) -> Value {
    let mut cadre = Map::new();
    cadre.insert("media".into(), json!(proposition.media.nom()));
    if let Some((largeur, hauteur)) = taille(proposition, familles) {
        cadre.insert("largeur".into(), json!(largeur as i64));
        cadre.insert("hauteur".into(), json!(hauteur as i64));
    }
    if let Some(secondes) = secondes(proposition, familles) {
        cadre.insert(
            "secondes".into(),
            axolithe_core::json::nombre((secondes * 1000.0).round() / 1000.0),
        );
    }
    if let Some(image) = image(proposition, monde, familles) {
        cadre.insert("image".into(), json!(image));
    }
    Value::Object(cadre)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_image_agrandie_ne_depasse_pas_son_plus_grand_cote() {
        assert_eq!(agrandie((1344.0, 768.0), 2.0, 1.0, None), (2688.0, 1536.0));
        assert_eq!(agrandie((3000.0, 3000.0), 2.0, 3.0, None), (8192.0, 8192.0));
        assert_eq!(agrandie((1000.0, 500.0), 4.0, 1.0, Some(2000.0)), (2000.0, 1000.0));
        assert_eq!(agrandie_d_un_coup((500.0, 300.0), 4.0, None, false), (2000.0, 1200.0));
        assert_eq!(
            agrandie_d_un_coup((2561.0, 1441.0), 2.0, Some(3840.0), true),
            (3840.0, 2160.0)
        );
    }
}
