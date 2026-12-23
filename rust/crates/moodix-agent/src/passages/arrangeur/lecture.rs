//! Le plan d'une demande à l'arrangeur de la Bobine, lu dans la réponse du modèle (`readArrangement` de
//! public/montage-arrange.mjs) : avec bienveillance pour sa forme, avec rigueur pour son sens. Chaque élément laissé
//! de côté est dit en une phrase, dans les mots de l'écran (« bloc 3 », « prise 12 »), jamais avec un identifiant.
//! Le plan se pose sur la bobine dans la page (`withArrangement`), qui n'est pas portée ici.
//!
//! `{ say, fill: [{ block, text }], add: [{ text, seconds, link, start, end } | { take, seconds }] }`

use moodix_core::{Code, Probleme};
use moodix_store::js;
use serde_json::{Map, Value, json};

use super::tenue::Dit;
use crate::passages::texte::{BLANCS, couper, motif, s, trim};

/// Ce qu'un plan tient au plus : prises ajoutées, textes écrits, longueur de ce qu'il dit et d'un texte.
pub const PLAN_AJOUTS: usize = 24;
pub const PLAN_TEXTES: usize = 24;
pub const PLAN_DIT: usize = 400;
pub const PLAN_TEXTE: usize = 600;
/// Combien de `{` d'une réponse sont essayées avant de la dire illisible : un plan est près de son début.
const ESSAYEES: usize = 64;
const CLES_DU_PLAN: [&str; 3] = ["say", "fill", "add"];

/// Le plan lu, et une phrase par élément laissé de côté.
#[derive(Debug, Clone, PartialEq)]
pub struct Lu {
    /// `{ say, fill, add }`, tel que la page le pose.
    pub plan: Value,
    pub problemes: Vec<String>,
    /// Ce que la demande fixe, d’après le modèle (`asked`).
    pub dit: Dit,
}

fn est_plan(valeur: &Value) -> bool {
    valeur
        .as_object()
        .is_some_and(|objet| CLES_DU_PLAN.iter().any(|cle| objet.contains_key(*cle)))
}

/// Où l'objet ouvert en `ouvre` se ferme (accolades équilibrées, celles de ses textes non comptées).
fn fermeture(texte: &[u8], ouvre: usize) -> Option<usize> {
    let (mut profondeur, mut cite) = (0usize, false);
    let mut rang = ouvre;
    while rang < texte.len() {
        let octet = texte[rang];
        if cite {
            if octet == b'\\' {
                rang += 1;
            } else if octet == b'"' {
                cite = false;
            }
        } else if octet == b'"' {
            cite = true;
        } else if octet == b'{' {
            profondeur += 1;
        } else if octet == b'}' {
            profondeur = profondeur.saturating_sub(1);
            if profondeur == 0 {
                return Some(rang);
            }
        }
        rang += 1;
    }
    None
}

/// `json` sans les virgules avant une accolade ou un crochet fermant, que JSON refuse et que les modèles écrivent.
fn sans_virgules_finales(json: &str) -> String {
    let octets = json.as_bytes();
    let mut sortie = Vec::with_capacity(octets.len());
    let mut cite = false;
    let mut rang = 0;
    while rang < octets.len() {
        let octet = octets[rang];
        if cite {
            sortie.push(octet);
            if octet == b'\\' {
                if let Some(suivant) = octets.get(rang + 1) {
                    sortie.push(*suivant);
                }
                rang += 1;
            } else if octet == b'"' {
                cite = false;
            }
            rang += 1;
            continue;
        }
        if octet == b'"' {
            cite = true;
        }
        if octet == b',' {
            let reste = &json[rang + 1..];
            let apres = reste.trim_start_matches(super::super::texte::blanc);
            if apres.starts_with('}') || apres.starts_with(']') {
                rang += 1;
                continue;
            }
        }
        sortie.push(octet);
        rang += 1;
    }
    String::from_utf8(sortie).unwrap_or_default()
}

fn lu(json: &str) -> Option<Value> {
    moodix_core::json::lire(json.as_bytes())
        .ok()
        .or_else(|| moodix_core::json::lire(sans_virgules_finales(json).as_bytes()).ok())
}

/// Le plan d'une réponse : le premier objet équilibré que JSON lit et qui est un plan, seul, dans un bloc ```json
/// ou parmi des phrases ; un objet qui tient le plan comme champ (« { "plan": { … } } ») le donne.
fn plan_dans(texte: &str) -> Option<Map<String, Value>> {
    let octets = texte.as_bytes();
    let ouvrantes = octets
        .iter()
        .enumerate()
        .filter(|(_, o)| **o == b'{')
        .map(|(rang, _)| rang);
    for ouvre in ouvrantes.take(ESSAYEES) {
        let Some(ferme) = fermeture(octets, ouvre) else {
            continue;
        };
        let Some(Value::Object(trouve)) = lu(&texte[ouvre..=ferme]) else {
            continue;
        };
        if CLES_DU_PLAN.iter().any(|cle| trouve.contains_key(*cle)) {
            return Some(trouve);
        }
        if let Some(Value::Object(dedans)) = trouve.values().find(|valeur| est_plan(valeur)) {
            return Some(dedans.clone());
        }
    }
    None
}

motif!(
    /// Un texte fait de points, de « … » et de blancs : la forme du plan recopiée, pas un texte.
    gabarit,
    format!(r"^[{BLANCS}.…]*$")
);

/// Un texte du plan, sans blancs autour et coupé à `plus` caractères ; vide quand ce n'en est pas un.
fn texte_de(valeur: Option<&Value>, plus: usize) -> String {
    let texte = match valeur {
        Some(Value::String(texte)) => trim(&couper(trim(texte), plus)).to_string(),
        Some(_) | None => String::new(),
    };
    if gabarit().is_match(&texte) {
        String::new()
    } else {
        texte
    }
}

/// « 1er », « 2e » : un élément du plan comme une phrase le dit.
fn rang_dit(numero: usize) -> String {
    if numero == 1 {
        "1er".into()
    } else {
        format!("{numero}e")
    }
}

/// Ce que le plan a écrit, comme une phrase le cite.
fn cite(valeur: &Value) -> String {
    let texte = match valeur {
        Value::String(texte) => trim(texte).to_string(),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => {
            crate::json::ecrire(valeur)
        }
    };
    format!("« {} »", couper(&texte, 40))
}

motif!(
    secondes_dites,
    format!(
        "^{s}*([0-9]+(?:[.,][0-9]+)?){s}*(?:[sS]|[sS][eE][cC]|[sS][eE][cC][sS]|[sS][eE][cC][oO][nN][dD][eE][sS]?|[sS][eE][cC][oO][nN][dD][sS]?)?{s}*$",
        s = s()
    )
);

/// Des secondes : 4, « 4 », « 4 s », « 4,5 », « 5 secondes » ; rien quand absentes ou illisibles.
fn secondes(valeur: Option<&Value>) -> Option<f64> {
    match valeur {
        Some(Value::Number(nombre)) => nombre.as_f64().filter(|n| n.is_finite()),
        Some(Value::String(texte)) => secondes_dites()
            .captures(texte)
            .and_then(|trouve| trouve.get(1))
            .map(|chiffres| super::super::texte::nombre_lu(&chiffres.as_str().replace(',', "."))),
        Some(_) | None => None,
    }
}

/// « suite » pour une suite, par ses noms ; « cut » pour tout le reste.
fn lien(valeur: Option<&Value>) -> &'static str {
    let suite = valeur
        .and_then(Value::as_str)
        .map(|texte| trim(texte).to_lowercase())
        .is_some_and(|mot| matches!(mot.as_str(), "suite" | "continuation" | "continue"));
    if suite { "suite" } else { "cut" }
}

motif!(nu, format!("^(?:n[°o]\\.?{s}*)?#?{s}*([0-9]{{1,9}})$", s = s()));
motif!(
    /// L'état montré au modèle dit « image prise 6 », « video prise 4 » : recopié tel quel, avec des mots avant.
    nomme,
    format!(
        r"(?:^|[^\p{{L}}\p{{N}}])(?:prise|take){s}*(?:n[°o]\.?)?{s}*#?{s}*([0-9]{{1,9}})$",
        s = s()
    )
);

/// Le numéro d'une prise nommée par le plan.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Numero {
    Aucun,
    Lu(i64),
    Illisible,
}

fn numero(valeur: Option<&Value>) -> Numero {
    match valeur {
        None | Some(Value::Null) => Numero::Aucun,
        Some(valeur @ Value::Number(_)) => match js::entier(Some(valeur)) {
            Some(n) if n >= 0 => Numero::Lu(n),
            Some(_) | None => Numero::Illisible,
        },
        Some(Value::String(texte)) => {
            let mots = trim(texte).to_lowercase();
            if matches!(mots.as_str(), "" | "none" | "null" | "aucune" | "aucun" | "rien") {
                return Numero::Aucun;
            }
            nu().captures(&mots)
                .or_else(|| nomme().captures(&mots))
                .and_then(|trouve| trouve.get(1))
                .and_then(|chiffres| chiffres.as_str().parse().ok())
                .map_or(Numero::Illisible, Numero::Lu)
        }
        Some(Value::Bool(_) | Value::Array(_) | Value::Object(_)) => Numero::Illisible,
    }
}

motif!(
    bloc_dit,
    format!(
        "^{s}*(?:[bB][lL][oO][cC]|[bB][lL][oO][cC][kK])?{s}*#?{s}*([0-9]{{1,9}}){s}*$",
        s = s()
    )
);

/// Le numéro d'un bloc : 4, « 4 », « bloc 4 », « #4 ».
fn bloc(valeur: Option<&Value>) -> Option<i64> {
    match valeur {
        Some(valeur @ Value::Number(_)) => js::entier(Some(valeur)),
        Some(Value::String(texte)) => bloc_dit()
            .captures(texte)
            .and_then(|trouve| trouve.get(1))
            .and_then(|chiffres| chiffres.as_str().parse().ok()),
        Some(_) | None => None,
    }
}

/// Une liste du plan ; un élément seul est lu comme une liste de lui, tout autre chose est dit.
fn liste(valeur: Option<&Value>, pas_une_liste: Code, problemes: &mut Vec<String>) -> Vec<Value> {
    match valeur {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(liste)) => liste.clone(),
        Some(objet @ Value::Object(_)) => vec![objet.clone()],
        Some(Value::Bool(_) | Value::Number(_) | Value::String(_)) => {
            problemes.push(Probleme::new(pas_une_liste).texte());
            Vec::new()
        }
    }
}

fn dit(code: Code, rang: usize) -> Probleme {
    Probleme::new(code).avec("rang", rang_dit(rang + 1))
}

/// Un élément de `fill`, mis en forme, ou rien avec ce qui est laissé de côté dit.
fn texte_lu(element: &Value, rang: usize, problemes: &mut Vec<String>) -> Option<Value> {
    let Some(objet) = element.as_object() else {
        problemes.push(dit(Code::ArrangeTexteNonBloc, rang).texte());
        return None;
    };
    let texte = texte_de(objet.get("text"), PLAN_TEXTE);
    let Some(numero) = bloc(objet.get("block")) else {
        let quoi = objet
            .get("block")
            .map_or(String::new(), |bloc| format!(" ({})", cite(bloc)));
        problemes.push(dit(Code::ArrangeTexteSansBloc, rang).avec("cite", quoi).texte());
        return None;
    };
    if texte.is_empty() {
        problemes.push(dit(Code::ArrangeTexteVide, rang).avec("bloc", numero).texte());
        return None;
    }
    Some(json!({ "block": numero, "text": texte }))
}

/// Un élément de `add`, mis en forme : une prise du projet quand il en nomme une (elle l'emporte sur un texte :
/// elle est déjà faite), sinon une prise à créer ; rien avec ce qui est laissé de côté dit.
fn ajout_lu(element: &Value, rang: usize, problemes: &mut Vec<String>) -> Option<Value> {
    let Some(objet) = element.as_object() else {
        problemes.push(dit(Code::ArrangeAjoutInconnu, rang).texte());
        return None;
    };
    let prise = numero(objet.get("take"));
    let texte = texte_de(objet.get("text"), PLAN_TEXTE);
    let duree = secondes(objet.get("seconds")).map_or(Value::Null, js::nombre);
    if let Numero::Lu(prise) = prise {
        return Some(json!({ "take": prise, "seconds": duree }));
    }
    if prise == Numero::Illisible {
        let quoi = cite(objet.get("take").unwrap_or(&Value::Null));
        problemes.push(dit(Code::ArrangePriseIllisible, rang).avec("cite", quoi).texte());
    }
    if texte.is_empty() {
        if prise == Numero::Aucun {
            problemes.push(dit(Code::ArrangeAjoutVide, rang).texte());
        }
        return None;
    }
    let mut image = |cote: &str, dit_cote: &str| match numero(objet.get(cote)) {
        Numero::Lu(n) => json!(n),
        Numero::Aucun => Value::Null,
        Numero::Illisible => {
            let quoi = cite(objet.get(cote).unwrap_or(&Value::Null));
            problemes.push(
                dit(Code::ArrangeImageIllisible, rang)
                    .avec("cote", dit_cote)
                    .avec("cite", quoi)
                    .texte(),
            );
            Value::Null
        }
    };
    let debut = image("start", "début");
    let fin = image("end", "fin");
    Some(json!({ "text": texte, "seconds": duree, "link": lien(objet.get("link")), "start": debut, "end": fin }))
}

/// Un ajout écrit en entier (son texte JSON), lu comme dans la réponse entière : rien quand il ne se lit pas ; lu, il
/// peut ne rien poser (ni texte, ni prise).
pub(super) fn ajout_ecrit(ecrit: &str, rang: usize) -> Option<Option<Value>> {
    lu(ecrit).map(|element| ajout_lu(&element, rang, &mut Vec::new()))
}

/// `asked` : un champ absent, `null` ou illisible n'est pas tenu.
fn dit_lu(valeur: Option<&Value>) -> Dit {
    let Some(objet) = valeur.and_then(Value::as_object) else {
        return Dit::default();
    };
    Dit {
        secondes: secondes(objet.get("seconds")).filter(|s| *s > 0.0),
        prises: match numero(objet.get("shots")) {
            Numero::Lu(n) => usize::try_from(n).ok().filter(|n| *n > 0 && *n <= PLAN_AJOUTS),
            Numero::Aucun | Numero::Illisible => None,
        },
        reprises: objet.get("reuse").and_then(Value::as_array).map(|liste| {
            liste
                .iter()
                .filter_map(|element| match numero(Some(element)) {
                    Numero::Lu(n) => Some(n),
                    Numero::Aucun | Numero::Illisible => None,
                })
                .collect()
        }),
    }
}

/// Le plan lu dans la réponse du modèle (`readArrangement`) : les nombres en entiers, les textes coupés à leurs
/// limites, les champs inconnus laissés de côté. Un plan qui ne fait que dire quelque chose (« Je ne trouve pas la
/// prise 42. ») est lu. Refusé quand la réponse ne tient aucun objet, ou un qui ne dit, ne pose ni n'écrit rien.
pub fn lire(reponse: &Value) -> Result<Lu, Probleme> {
    let illisible = || Probleme::new(Code::ArrangeIllisible);
    let trouve = reponse.as_str().and_then(plan_dans).ok_or_else(illisible)?;
    let mut problemes = Vec::new();
    let dit = texte_de(trouve.get("say"), PLAN_DIT);
    let textes: Vec<Value> = liste(trouve.get("fill"), Code::ArrangeTextesPasListe, &mut problemes)
        .iter()
        .enumerate()
        .filter_map(|(rang, element)| texte_lu(element, rang, &mut problemes))
        .collect();
    let ajouts: Vec<Value> = liste(trouve.get("add"), Code::ArrangeAjoutsPasListe, &mut problemes)
        .iter()
        .enumerate()
        .filter_map(|(rang, element)| ajout_lu(element, rang, &mut problemes))
        .collect();
    if dit.is_empty() && textes.is_empty() && ajouts.is_empty() {
        return Err(illisible());
    }
    Ok(Lu {
        plan: json!({ "say": dit, "fill": textes, "add": ajouts }),
        problemes,
        dit: dit_lu(trouve.get("asked")),
    })
}

#[cfg(test)]
mod essais;
