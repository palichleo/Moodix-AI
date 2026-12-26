//! Ce que l'arrangeur lit d'une bobine et des prises du projet, repris de public/montage-model.mjs et de
//! public/take-length.mjs (le reste de ces modules sert la page) : la piste d'une prise, sa longueur, ce qu'une
//! prise à créer continue. Les instants des plans : `axolithe_store::bobines::modele::places`.

use axolithe_store::bobines::modele;
use axolithe_store::js;
use serde_json::Value;

use crate::passages::scene::{nombre_js, sans_casse};
use crate::passages::texte::motif;

/// Une image posée seule dure 3 s.
pub const IMAGE_FIXE: f64 = 3.0;
/// Une prise à créer dure de 1 à 60 s, 5 s quand rien ne le dit.
pub const A_CREER_COURTE: f64 = modele::A_CREER_PLUS_COURT;
pub const A_CREER_LONGUE: f64 = modele::A_CREER_PLUS_LONG;
pub const A_CREER_HABITUELLE: f64 = 5.0;
/// Deux plans qui se touchent à moins de ce temps près.
const PRES: f64 = 0.002;

/// Où va une création posée (`trackOf`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Piste {
    Video,
    Image,
    Musique,
    Effets,
    Objet,
}

motif!(
    musique,
    format!(
        "{}|{}-?{}|{}",
        sans_casse("musi"),
        sans_casse("ace"),
        sans_casse("step"),
        sans_casse("song")
    )
);

/// La piste d'une création : vidéo ou image sur les plans, musique ou effets sur les sons (un son du modèle de
/// musique, ou de plus de vingt secondes, est une musique) ; un objet 3D ne va sur aucune.
pub fn piste(fiche: &Value) -> Piste {
    let media = fiche.get("mediaType").filter(|m| js::vrai(Some(m)));
    match media.and_then(Value::as_str) {
        Some("object") => Piste::Objet,
        Some("video") => Piste::Video,
        Some("audio") => {
            let secondes = nombre_js(fiche.get("parameters").and_then(|p| p.get("seconds")));
            let secondes = if secondes.is_nan() { 0.0 } else { secondes };
            let nom = fiche
                .get("workflowName")
                .filter(|n| js::vrai(Some(n)))
                .map(crate::passages::studio::chaine_js);
            if nom.is_some_and(|nom| musique().is_match(&nom)) || secondes > 20.0 {
                Piste::Musique
            } else {
                Piste::Effets
            }
        }
        Some(_) | None => Piste::Image,
    }
}

/// La longueur d'un clip d'après ses réglages (`clipSeconds`) : celle d'une suite compte le clip qu'elle continue.
fn secondes_du_clip(parametres: Option<&Value>) -> Option<f64> {
    let cadence = match parametres.and_then(|p| p.get("fps")) {
        None => f64::NAN,
        Some(valeur) => nombre_js(Some(valeur)),
    };
    if cadence.is_nan() || cadence <= 0.0 {
        return None;
    }
    let suite = parametres.and_then(|p| p.get("continuation"));
    let de_la_suite = |cle: &str| match suite.and_then(|s| s.get(cle)) {
        None => f64::NAN,
        Some(valeur) => nombre_js(Some(valeur)),
    };
    let (avant, ajoutees) = (de_la_suite("sourceFrames"), de_la_suite("newFrames"));
    if avant > 0.0 && ajoutees > 0.0 {
        return Some((avant + ajoutees) / cadence);
    }
    let images = match parametres.and_then(|p| p.get("frames")) {
        None => f64::NAN,
        Some(valeur) => nombre_js(Some(valeur)),
    };
    (images > 0.0).then(|| images / cadence)
}

/// La longueur d'une création en secondes d'après sa fiche, au millième ; rien pour une image ou sans le savoir
/// (`takeSeconds`).
pub fn secondes_de_prise(fiche: Option<&Value>) -> Option<f64> {
    let parametres = fiche.and_then(|f| f.get("parameters"));
    let dites = match parametres.and_then(|p| p.get("seconds")) {
        None => f64::NAN,
        Some(valeur) => nombre_js(Some(valeur)),
    };
    let secondes = if dites > 0.0 {
        Some(dites)
    } else {
        secondes_du_clip(parametres)
    };
    secondes.filter(|s| *s > 0.0).map(js::au_millieme)
}

/// Un plan à créer.
pub fn a_creer(plan: &Value) -> bool {
    js::vrai(plan.get("todo"))
}

fn nombre(plan: &Value, cle: &str) -> f64 {
    plan.get(cle).and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn fin_de(plan: &Value) -> f64 {
    js::au_millieme(nombre(plan, "at") + (nombre(plan, "to") - nombre(plan, "from")))
}

/// La longueur d'une vidéo du projet d'après sa source (`lengthOf`), en secondes, ou rien.
pub type Longueur<'a> = &'a dyn Fn(&Value) -> Option<f64>;

/// Ce qu'une prise à créer continue (`linkOf`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Lien {
    /// Ce n'est pas un plan à créer.
    Faite,
    /// Elle commence sur une image.
    Image,
    /// Rien à continuer.
    Propre,
    /// Une suite qui ne touche plus ce qui est avant elle.
    Detachee,
    /// La suite d'une prise à créer, qui l'attend (`avant` : son numéro).
    Attente { avant: usize },
    /// Après une vidéo coupée avant sa fin, ou de longueur inconnue.
    Coupe { avant: usize },
    /// La suite d'une vidéo montrée jusqu'à sa fin, vers une image ou non.
    Suite { avant: usize, vers_image: bool },
}

/// Ce que le plan `id` continue, la bobine lue comme la Bobine la lit. `longueur` : la longueur d'une vidéo du
/// projet, en secondes, ou rien.
pub fn lien(bobine: &Value, id: &Value, longueur: Longueur<'_>) -> Lien {
    let plans = modele::places(
        bobine
            .get("plans")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default(),
    );
    let rang = plans
        .iter()
        .position(|plan| match (plan.get("id"), Some(id).filter(|id| !id.is_null())) {
            (Some(a), Some(b)) => crate::valeur::identiques(a, b),
            (None, None) => true,
            (Some(_), None) | (None, Some(_)) => false,
        });
    let Some(rang) = rang.filter(|rang| a_creer(&plans[*rang])) else {
        return Lien::Faite;
    };
    let plan = &plans[rang];
    if js::vrai(plan.get("photos").and_then(|p| p.get("start"))) {
        return Lien::Image;
    }
    if !js::vrai(plan.get("todo").and_then(|t| t.get("suite"))) {
        return Lien::Propre;
    }
    let colle = if rang == 0 {
        nombre(plan, "at") < PRES
    } else {
        (nombre(plan, "at") - fin_de(&plans[rang - 1])).abs() < PRES
    };
    if rang == 0 || !colle {
        return Lien::Detachee;
    }
    let avant = &plans[rang - 1];
    if a_creer(avant) {
        return Lien::Attente { avant: rang };
    }
    if avant.get("kind").and_then(Value::as_str) != Some("video") {
        return Lien::Detachee;
    }
    let entiere = longueur(avant.get("source").unwrap_or(&Value::Null));
    match entiere {
        Some(entiere) if entiere > 0.0 && (nombre(avant, "to") - entiere).abs() <= 0.06 => Lien::Suite {
            avant: rang,
            vers_image: js::vrai(plan.get("photos").and_then(|p| p.get("end"))),
        },
        Some(_) | None => Lien::Coupe { avant: rang },
    }
}
