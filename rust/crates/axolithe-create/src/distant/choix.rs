//! Les réglages d'une création payante, comme ceux d'une création d'ici (`crate::choix`) : son format et sa durée,
//! parmi ceux que son modèle dit faire. Un clic change son prix, donc son accord.

use axolithe_core::textes::texte as phrase;
use axolithe_core::{Code, Probleme};
use axolithe_store::js::nombre;
use serde_json::{Map, Value, json};

use super::creation::Nuage;
use super::modele::{Durees, Media, ModeleDistant};
use crate::choix::{Possible, durees, ligne, ligne_de};

/// Les formats qu'il dit faire.
fn formats<'a>(nuage: &Nuage, modele: &'a ModeleDistant) -> &'a [String] {
    modele
        .usage(nuage.demande.verbe)
        .and_then(|usage| usage.formats.as_deref())
        .unwrap_or_default()
}

/// Les durées qu'il dit faire, quand la sienne se choisit.
fn durees_de<'a>(nuage: &Nuage, modele: &'a ModeleDistant) -> Option<&'a Durees> {
    nuage.demande.secondes?;
    modele.usage(nuage.demande.verbe)?.durees.as_ref()
}

/// Son cadre : ce que le service rendra, sans la taille exacte, qu'il choisit.
pub(super) fn cadre(nuage: &Nuage) -> Value {
    let mut cadre = Map::new();
    cadre.insert("media".into(), json!(nuage.media.nom()));
    if let Some(format) = &nuage.demande.format {
        cadre.insert("format".into(), json!(format));
    }
    if let Some(secondes) = nuage.demande.secondes {
        cadre.insert("secondes".into(), nombre(secondes));
    }
    Value::Object(cadre)
}

fn ligne_du_format(nuage: &Nuage, modele: &ModeleDistant) -> Option<Value> {
    if nuage.media == Media::Audio {
        return None;
    }
    let formats = formats(nuage, modele);
    let actuel = nuage.demande.format.as_deref();
    if formats.is_empty() && actuel.is_none() {
        return None;
    }
    let mot = actuel.map_or_else(|| phrase(Code::ChoixFormatLibre, &[]), str::to_owned);
    let mut liste: Vec<Possible> = formats
        .iter()
        .map(|format| Possible {
            mot: format.clone(),
            choisi: Some(format.as_str()) == actuel,
            change: Some(json!({ "format": format })),
            eteint: None,
        })
        .collect();
    if !liste.iter().any(|possible| possible.choisi) {
        liste.insert(
            0,
            Possible {
                mot: mot.clone(),
                choisi: true,
                change: None,
                eteint: None,
            },
        );
    }
    Some(ligne("format", &mot, None, liste))
}

fn ligne_de_la_duree(nuage: &Nuage, modele: &ModeleDistant) -> Option<Value> {
    let actuelle = nuage.demande.secondes?;
    let possibles = match durees_de(nuage, modele) {
        Some(Durees { liste: Some(liste), .. }) if !liste.is_empty() => {
            let mut possibles: Vec<(f64, f64)> = liste.iter().map(|s| (*s, *s)).collect();
            possibles.sort_by(|a, b| a.0.total_cmp(&b.0));
            durees::parmi(&possibles, (actuelle, actuelle))
                .into_iter()
                .map(|(secondes, _)| secondes)
                .collect()
        }
        Some(bornes) => durees::entre(bornes.min, bornes.max, actuelle),
        None => vec![actuelle],
    };
    ligne_de(
        "duree",
        possibles
            .into_iter()
            .map(|secondes| {
                (
                    durees::mot(secondes),
                    secondes == actuelle,
                    json!({ "duration": nombre(secondes) }),
                )
            })
            .collect(),
    )
}

/// Ses réglages, dans leur ordre ; son modèle ne se change pas : un autre a un autre compte, un autre prix.
pub(super) fn choix(nuage: &Nuage, modele: &ModeleDistant) -> Value {
    let mut lignes = vec![ligne("modele", &nuage.nom, None, Vec::new())];
    lignes.extend(ligne_du_format(nuage, modele));
    lignes.extend(ligne_de_la_duree(nuage, modele));
    Value::Array(lignes)
}

/// Un format ou une durée changés sur sa carte, s'il les fait ; vrai : la demande n'est plus la même.
pub(super) fn changer(
    nuage: &mut Nuage,
    modele: &ModeleDistant,
    changements: &Map<String, Value>,
) -> Result<bool, Probleme> {
    let refus = || Probleme::new(Code::CloudSeChangeParSonPrompt);
    let mut change = false;
    if let Some(format) = changements.get("format") {
        let format = format
            .as_str()
            .filter(|format| formats(nuage, modele).iter().any(|sien| sien == format))
            .ok_or_else(refus)?;
        nuage.demande.format = Some(format.to_owned());
        change = true;
    }
    if let Some(duree) = changements.get("duration") {
        let secondes = duree.as_f64().filter(|s| s.is_finite()).ok_or_else(refus)?;
        let faite = durees_de(nuage, modele).is_some_and(|durees| match &durees.liste {
            Some(liste) if !liste.is_empty() => liste.contains(&secondes),
            Some(_) | None => secondes >= durees.min && secondes <= durees.max,
        });
        if !faite {
            return Err(refus());
        }
        nuage.demande.secondes = Some(secondes);
        change = true;
    }
    Ok(change)
}
