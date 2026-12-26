//! La vérification d'un workflow contre sa famille (`validateNativeWorkflow` et ce qu'il appelle), ce qui tient lieu
//! d'une valeur absente (`standIn`, `madePolicy`, `madeLora`), les réglages rendus à l'utilisateur (`ownSettings`),
//! l'empreinte (`workflowFingerprint`) et les parties changées d'une version à l'autre (`changedParts`).
//!
//! Une valeur refusée l'est dans les mots de l'utilisateur, sous le nom que Paramètres › Modèles donne au réglage
//! (« Étapes : entre 1 et 50. ») ; ce que seul l'éditeur envoie de travers est refusé dans les mots anglais de
//! l'ancien serveur.

use axolithe_core::json::{self, canonique, entier, fini, longueur, nombre, nombre_js, sans_espaces_autour, vrai};
use axolithe_core::{Code, Probleme};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::{CALCULES, Workflow, cles, egal_js, identifiant, liste_de, objet_de, refus, texte};
use crate::familles::Familles;
use crate::noms::{est_reglage, nom, nom_du_choix};

/// Un réglage tel qu'une famille ou un workflow le décrit (`spec`, `policy`).
pub type Spec = Map<String, Value>;

/// Comment un réglage est tenu (`policy`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Politique {
    /// Sa valeur ; l'utilisateur la change pour une création, dans ses bornes.
    Fixe,
    /// Axolithe le donne (une part de la demande), `default` sinon.
    Modele,
    /// Tiré au hasard (la graine).
    Hasard,
    /// Éteint (un LoRA).
    Eteint,
}

impl Politique {
    pub fn de(politique: Option<&Value>) -> Option<Politique> {
        match politique?.get("policy")?.as_str()? {
            "fixed" => Some(Politique::Fixe),
            "model" => Some(Politique::Modele),
            "random" => Some(Politique::Hasard),
            "off" => Some(Politique::Eteint),
            _ => None,
        }
    }
}

/// La famille d'un workflow, telle qu'elle est écrite (`family(name)`).
pub fn famille<'a>(familles: &'a Familles, nom: &str) -> Result<&'a Map<String, Value>, Probleme> {
    familles
        .manifestes
        .get(nom)
        .and_then(Value::as_object)
        .ok_or_else(|| refus("Unsupported pipeline"))
}

/// `decimal` : un nombre tel que l'application l'écrit à l'utilisateur, « 0,6 ».
fn decimal(valeur: &Value) -> String {
    let texte = match valeur {
        Value::Number(n) => n.as_f64().map_or_else(|| n.to_string(), nombre_js),
        Value::String(texte) => texte.clone(),
        Value::Bool(oui) => oui.to_string(),
        Value::Null => "null".into(),
        Value::Array(_) | Value::Object(_) => valeur.to_string(),
    };
    texte.replacen('.', ",", 1)
}

/// Une valeur telle que l'éditeur la montre (« vide », « Brouillon », « 0,6 »).
fn montree(valeur: &Value) -> String {
    match valeur {
        Value::String(texte) if texte.is_empty() => "vide".into(),
        Value::String(texte) => nom_du_choix(texte).map_or_else(|| decimal(valeur), str::to_string),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => decimal(valeur),
    }
}

fn borne(spec: &Spec, cle: &str) -> Option<f64> {
    spec.get(cle).filter(|valeur| !valeur.is_null()).and_then(Value::as_f64)
}

/// Les valeurs qu'un nombre peut prendre, en mots (`rangeText`) : « entre 0,6 et 0,7 », « 1 au moins »…
pub fn bornes_dites(spec: &Spec, nom_du_reglage: &str) -> Probleme {
    let bas = spec.get("min").filter(|v| !v.is_null()).map(decimal);
    let haut = spec.get("max").filter(|v| !v.is_null()).map(decimal);
    let probleme = |code| Probleme::new(code).avec("nom", nom_du_reglage);
    match (bas, haut) {
        (Some(bas), haut) if vrai(spec.get("exclusiveMin")) => match haut {
            None => probleme(Code::ReglagePlusDe).avec("bas", bas),
            Some(haut) => probleme(Code::ReglagePlusDeEtAuPlus)
                .avec("bas", bas)
                .avec("haut", haut),
        },
        (Some(bas), Some(haut)) => probleme(Code::ReglageEntre).avec("bas", bas).avec("haut", haut),
        (Some(bas), None) => probleme(Code::ReglageAuMoins).avec("bas", bas),
        (None, haut) => probleme(Code::ReglageAuPlus).avec("haut", haut.unwrap_or_else(|| "undefined".into())),
    }
}

/// Refuse une valeur qu'un réglage ne peut pas prendre (`valueMatches`), dans les mots de l'utilisateur.
pub fn convient(valeur: Option<&Value>, spec: &Spec, etiquette: &str) -> Result<(), Probleme> {
    let nom = nom(etiquette);
    let dit = |code| Err(Probleme::new(code).avec("nom", nom));
    match spec.get("type").and_then(Value::as_str) {
        Some("string") => {
            let max = borne(spec, "maxLength").unwrap_or(8000.0);
            let Some(texte) = valeur.and_then(Value::as_str) else {
                return dit(Code::ReglageTexteAttendu);
            };
            if vrai(spec.get("nonempty")) && sans_espaces_autour(texte).is_empty() {
                return dit(Code::ReglageTexteVide);
            }
            if longueur(texte) as f64 > max {
                return Err(Probleme::new(Code::ReglageTexteTropLong)
                    .avec("nom", nom)
                    .avec("max", nombre_js(max)));
            }
        }
        Some("boolean") => {
            if !valeur.is_some_and(Value::is_boolean) {
                return dit(Code::ReglageOuiOuNon);
            }
        }
        genre => {
            let entier_voulu = genre == Some("integer");
            let bon = match fini(valeur) {
                Some(n) => !entier_voulu || (n.fract() == 0.0 && n.abs() <= json::ENTIER_SUR),
                None => false,
            };
            if !bon {
                return dit(if entier_voulu {
                    Code::ReglageNombreEntier
                } else {
                    Code::ReglageNombre
                });
            }
        }
    }
    if let Some(n) = valeur.and_then(Value::as_f64) {
        let sous = borne(spec, "min").is_some_and(|min| n < min || (vrai(spec.get("exclusiveMin")) && n == min));
        if sous || borne(spec, "max").is_some_and(|max| n > max) {
            return Err(bornes_dites(spec, nom));
        }
        if let Some(pas) = borne(spec, "multipleOf").filter(|pas| *pas != 0.0) {
            let reste = n % pas;
            if reste != 0.0 && !reste.is_nan() {
                return Err(Probleme::new(Code::ReglageMultiple)
                    .avec("nom", nom)
                    .avec("pas", nombre_js(pas)));
            }
        }
    }
    if let Some(choix) = spec.get("choices").filter(|choix| !choix.is_null()) {
        let liste = liste_de(Some(choix));
        let pris = valeur.is_some_and(|valeur| liste.iter().any(|un| egal_js(un, valeur)));
        if !pris {
            return Err(if liste.len() <= 8 {
                Probleme::new(Code::ReglageUneDesValeurs)
                    .avec("nom", nom)
                    .avec("valeurs", liste.iter().map(montree).collect::<Vec<_>>().join(", "))
            } else {
                Probleme::new(Code::ReglageValeurAutorisee).avec("nom", nom)
            });
        }
    }
    Ok(())
}

/// Le réglage peut-il prendre cette valeur (`fits`) ?
pub fn va(valeur: &Value, spec: &Spec) -> bool {
    convient(Some(valeur), spec, "").is_ok()
}

fn donne<'a>(objet: &'a Spec, cle: &str) -> Option<&'a Value> {
    objet.get(cle).filter(|valeur| !valeur.is_null())
}

/// Les bornes d'un réglage dans un workflow (`effective`) : les siennes, sinon celles de sa famille.
pub fn effectif(politique: &Spec, spec: &Spec) -> Spec {
    let mut pris = spec.clone();
    for cle in ["min", "max", "maxLength", "choices"] {
        match donne(politique, cle).or_else(|| donne(spec, cle)) {
            Some(valeur) => {
                pris.insert(cle.into(), valeur.clone());
            }
            None => {
                pris.shift_remove(cle);
            }
        }
    }
    // Un minimum que la famille exclut (un débruitage au-dessus de 0) l'est à ce minimum seulement : celui qu'un
    // workflow relève (0,6 pour Krea 2) est une valeur comme une autre.
    if vrai(spec.get("exclusiveMin")) {
        let exclu = match donne(politique, "min") {
            None => true,
            Some(min) => spec.get("min").is_some_and(|sien| egal_js(min, sien)),
        };
        pris.insert("exclusiveMin".into(), Value::Bool(exclu));
    }
    pris
}

/// Ce qui tient lieu de la valeur d'un réglage laissé à l'assistant sans rien de donné (`standIn`) : son défaut ;
/// sinon celle que sa famille donne à un workflow neuf (`template`), ramenée dans ce que le workflow permet ; sinon
/// la seule qu'il permet. Rien quand il n'y en a pas : le réglage doit alors être donné.
pub fn remplacant(politique: &Spec, spec: &Spec, modele: Option<&Value>) -> Option<Value> {
    if let Some(defaut) = politique.get("default") {
        return Some(defaut.clone());
    }
    let permis = effectif(politique, spec);
    let donne_par_modele = modele.and_then(|modele| {
        if modele.get("policy").and_then(Value::as_str) == Some("fixed") {
            modele.get("value")
        } else {
            modele.get("default")
        }
    });
    let mut candidats: Vec<Value> = donne_par_modele.cloned().into_iter().collect();
    let choix = permis.get("choices").filter(|choix| !choix.is_null());
    if let Some(n) = fini(donne_par_modele) {
        let liste = liste_de(choix);
        if !liste.is_empty() && liste.iter().all(Value::is_number) {
            let pres = liste.iter().skip(1).fold(&liste[0], |meilleur, un| {
                let ecart = |v: &Value| (v.as_f64().unwrap_or(f64::NAN) - n).abs();
                if ecart(un) < ecart(meilleur) { un } else { meilleur }
            });
            candidats.push(pres.clone());
        } else if choix.is_none() {
            let mut proche = borne(&permis, "max")
                .unwrap_or(f64::INFINITY)
                .min(borne(&permis, "min").unwrap_or(f64::NEG_INFINITY).max(n));
            if let Some(pas) = borne(&permis, "multipleOf").filter(|pas| *pas != 0.0) {
                proche = arrondi(proche / pas) * pas;
            }
            candidats.push(nombre(proche));
        }
    }
    let liste = liste_de(choix);
    if liste.len() == 1 {
        candidats.push(liste[0].clone());
    }
    if let (Some(min), Some(max)) = (donne(&permis, "min"), donne(&permis, "max"))
        && egal_js(min, max)
    {
        candidats.push(min.clone());
    }
    candidats.into_iter().find(|valeur| va(valeur, &permis))
}

/// `Math.round` : l'entier le plus proche, une moitié vers le haut.
pub(crate) fn arrondi(valeur: f64) -> f64 {
    let bas = valeur.floor();
    if valeur - bas >= 0.5 { bas + 1.0 } else { bas }
}

fn spec_de<'a>(manifeste: &'a Map<String, Value>, nom: &str) -> &'a Spec {
    objet_de(objet_de(manifeste.get("parameters")).get(nom))
}

fn modele_de<'a>(manifeste: &'a Map<String, Value>, nom: &str) -> Option<&'a Value> {
    manifeste.get("template")?.get("parameters")?.get(nom)
}

/// Un réglage tel qu'il est fait (`madePolicy`) : laissé à l'assistant, avec ce qui tient lieu de son défaut.
pub fn politique_faite(workflow: &Workflow, nom: &str, familles: &Familles) -> Option<Spec> {
    let politique = workflow.parametres().get(nom)?.as_object()?;
    if Politique::de(Some(&Value::Object(politique.clone()))) != Some(Politique::Modele)
        || politique.contains_key("default")
    {
        return Some(politique.clone());
    }
    let Ok(manifeste) = famille(familles, workflow.pipeline()) else {
        return Some(politique.clone());
    };
    let mut faite = politique.clone();
    if let Some(valeur) = remplacant(politique, spec_de(manifeste, nom), modele_de(manifeste, nom)) {
        faite.insert("default".into(), valeur);
    }
    Some(faite)
}

/// Ce qu'un LoRA laissé à l'assistant sans défaut est fait avec : éteint, à l'intensité d'un LoRA ajouté.
pub fn lora_eteint() -> Value {
    json!({ "policy": "fixed", "value": false })
}

pub fn lora_intensite() -> Value {
    json!({ "policy": "fixed", "value": 1 })
}

/// L'intensité d'un LoRA telle que sa famille la borne (`family.loras.strength`, `{ type: 'number' }` sinon).
pub fn spec_intensite(manifeste: &Map<String, Value>) -> Spec {
    manifeste
        .get("loras")
        .and_then(|loras| loras.get("strength"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_else(|| objet_spec(json!({ "type": "number" })))
}

pub(crate) fn objet_spec(valeur: Value) -> Spec {
    match valeur {
        Value::Object(objet) => objet,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    }
}

fn reglee(politique: Option<&Value>, spec: &Spec, modele: &Value) -> Option<Value> {
    let objet = politique?.as_object()?;
    if Politique::de(politique) != Some(Politique::Modele) || objet.contains_key("default") {
        return politique.cloned();
    }
    let mut faite = objet.clone();
    if let Some(valeur) = remplacant(objet, spec, Some(modele)) {
        faite.insert("default".into(), valeur);
    }
    Some(Value::Object(faite))
}

/// Un LoRA tel qu'il est fait (`madeLora`) : son interrupteur et son intensité avec ce qui tient lieu de leur défaut.
pub fn lora_fait(lora: &Map<String, Value>, manifeste: &Map<String, Value>) -> Map<String, Value> {
    let mut fait = lora.clone();
    let booleen = objet_spec(json!({ "type": "boolean" }));
    if let Some(active) = reglee(lora.get("enabled"), &booleen, &lora_eteint()) {
        fait.insert("enabled".into(), active);
    }
    if let Some(intensite) = reglee(lora.get("strength"), &spec_intensite(manifeste), &lora_intensite()) {
        fait.insert("strength".into(), intensite);
    }
    fait
}

/// Le fichier d'un composant laissé à l'assistant (`componentStandIn`) : son défaut, sinon le premier permis.
pub fn composant_remplacant(politique: &Map<String, Value>) -> Option<&str> {
    politique
        .get("default")
        .and_then(Value::as_str)
        .or_else(|| liste_de(politique.get("choices")).first().and_then(Value::as_str))
}

/// Les rôles des entrées avec lesquelles seules un réglage est lu (`onlyWith.role`, ou plusieurs : `roles`).
pub fn roles_seuls(spec: &Spec) -> Vec<&str> {
    let Some(seul) = spec.get("onlyWith").filter(|seul| vrai(Some(seul))) else {
        return Vec::new();
    };
    match seul.get("roles").filter(|roles| !roles.is_null()) {
        Some(roles) => liste_de(Some(roles)).iter().filter_map(Value::as_str).collect(),
        None => vec![seul.get("role").and_then(Value::as_str).unwrap_or("undefined")],
    }
}

/// Ce que le workflow resserre d'un réglage (`checkNarrowing`), dans ce que sa famille permet ; les bornes qui
/// s'appliquent alors.
fn resserre(politique: &Spec, spec: &Spec, etiquette: &str) -> Result<Spec, Probleme> {
    let genre = spec.get("type").and_then(Value::as_str);
    for cle in ["min", "max"] {
        let Some(valeur) = politique.get(cle) else {
            continue;
        };
        let n = fini(Some(valeur));
        let hors = match (n, borne(spec, cle)) {
            (None, _) => true,
            (Some(_), _) if !matches!(genre, Some("number" | "integer")) => true,
            (Some(n), Some(sienne)) => {
                if cle == "min" {
                    n < sienne
                } else {
                    n > sienne
                }
            }
            (Some(_), None) => false,
        };
        if hors {
            return Err(refus(format!("Invalid {etiquette} {cle} range")));
        }
    }
    if let (Some(min), Some(max)) = (borne(politique, "min"), borne(politique, "max"))
        && min > max
    {
        return Err(refus(format!("Invalid {etiquette} range")));
    }
    if let Some(longueur_max) = politique.get("maxLength") {
        let n = entier(Some(longueur_max));
        let hors = genre != Some("string")
            || n.is_none_or(|n| n < 1 || borne(spec, "maxLength").is_some_and(|max| n as f64 > max));
        if hors {
            return Err(refus(format!("Invalid {etiquette} maxLength")));
        }
    }
    if let Some(choix) = politique.get("choices") {
        let liste = choix.as_array().filter(|liste| !liste.is_empty() && liste.len() <= 256);
        let uniques = liste.is_some_and(|liste| {
            liste
                .iter()
                .enumerate()
                .all(|(rang, un)| !liste[..rang].iter().any(|autre| egal_js(autre, un)))
        });
        if !uniques {
            return Err(refus(format!("Invalid {etiquette} choices")));
        }
        for valeur in liste_de(Some(choix)) {
            convient(Some(valeur), spec, etiquette)?;
        }
    }
    let pris = effectif(politique, spec);
    if let (Some(min), Some(max)) = (borne(&pris, "min"), borne(&pris, "max"))
        && min > max
    {
        return Err(refus(format!("Invalid {etiquette} range")));
    }
    if let Some(choix) = politique.get("choices") {
        for valeur in liste_de(Some(choix)) {
            convient(Some(valeur), &pris, etiquette)?;
        }
    }
    Ok(pris)
}

/// Ce qu'un réglage peut être (`validatePolicy`).
fn verifier_politique(
    politique: Option<&Value>,
    spec: &Spec,
    etiquette: &str,
    hasard: bool,
    eteint: bool,
) -> Result<(), Probleme> {
    let Some(objet) = politique.and_then(Value::as_object) else {
        return Err(refus(format!("Invalid {etiquette} policy")));
    };
    let genre_faux = || {
        objet
            .get("type")
            .is_some_and(|genre| Some(genre) != spec.get("type").filter(|g| !g.is_null()))
    };
    match Politique::de(politique) {
        Some(Politique::Eteint) if eteint => {
            cles(politique, &["policy"], &format!("{etiquette} off policy"))?;
            return Ok(());
        }
        Some(Politique::Fixe) => {
            // « Fixe » tient Axolithe à sa valeur ; l'utilisateur la change pour une création, dans les bornes que
            // le workflow lui donne.
            cles(
                politique,
                &[
                    "policy",
                    "value",
                    "description",
                    "type",
                    "min",
                    "max",
                    "maxLength",
                    "choices",
                ],
                &format!("{etiquette} fixed policy"),
            )?;
            if genre_faux() {
                return Err(refus(format!("Invalid {etiquette} type")));
            }
            convient(objet.get("value"), &resserre(objet, spec, etiquette)?, etiquette)?;
        }
        Some(Politique::Hasard) if hasard => {
            cles(
                politique,
                &["policy", "type", "description"],
                &format!("{etiquette} random policy"),
            )?;
            if objet.get("type").is_some_and(|genre| genre != "integer") {
                return Err(refus("Random seed type must be integer"));
            }
        }
        Some(Politique::Modele) => {
            cles(
                politique,
                &[
                    "policy",
                    "type",
                    "default",
                    "min",
                    "max",
                    "maxLength",
                    "choices",
                    "description",
                ],
                &format!("{etiquette} model policy"),
            )?;
            if genre_faux() {
                return Err(refus(format!("Invalid {etiquette} type")));
            }
            let pris = resserre(objet, spec, etiquette)?;
            if let Some(defaut) = objet.get("default") {
                convient(Some(defaut), &pris, etiquette)?;
            }
        }
        Some(Politique::Eteint | Politique::Hasard) | None => {
            return Err(refus(format!("Unsupported {etiquette} policy")));
        }
    }
    if objet.contains_key("description") {
        texte(
            objet.get("description"),
            1000,
            &format!("{etiquette} description"),
            false,
        )?;
    }
    Ok(())
}

/// Le nom du fichier d'un composant (`fileName`) : retrouvé sur un autre ordinateur.
fn nom_de_fichier(objet: &Map<String, Value>, etiquette: &str) -> Result<(), Probleme> {
    let Some(fichier) = objet.get("file") else {
        return Ok(());
    };
    let bon = fichier
        .as_str()
        .is_some_and(|nom| !nom.is_empty() && longueur(nom) <= 255 && !nom.contains(['\\', '/', '\0']));
    if bon {
        Ok(())
    } else {
        Err(refus(format!("Invalid {etiquette} file name")))
    }
}

/// `componentPolicy`.
fn verifier_composant(politique: Option<&Value>, etiquette: &str) -> Result<(), Probleme> {
    match politique.and_then(|p| p.get("policy")).and_then(Value::as_str) {
        Some("fixed") => {
            let objet = cles(
                politique,
                &["policy", "asset", "file"],
                &format!("{etiquette} component policy"),
            )?;
            identifiant(objet.get("asset"), "asset id")?;
            nom_de_fichier(objet, etiquette)
        }
        Some("model") => {
            let objet = cles(
                politique,
                &["policy", "choices", "default", "description"],
                &format!("{etiquette} component policy"),
            )?;
            let choix = objet.get("choices").and_then(Value::as_array);
            let bons = choix.is_some_and(|choix| {
                !choix.is_empty()
                    && choix.len() <= 128
                    && choix
                        .iter()
                        .enumerate()
                        .all(|(rang, un)| !choix[..rang].iter().any(|autre| egal_js(autre, un)))
            });
            if !bons {
                return Err(refus(format!("Select compatible {etiquette} asset choices")));
            }
            let choix = liste_de(objet.get("choices"));
            for un in choix {
                identifiant(Some(un), "asset id")?;
            }
            if let Some(defaut) = objet.get("default")
                && !choix.iter().any(|un| egal_js(un, defaut))
            {
                return Err(refus(format!("Invalid {etiquette} default asset")));
            }
            if objet.contains_key("description") {
                texte(
                    objet.get("description"),
                    1000,
                    &format!("{etiquette} description"),
                    false,
                )?;
            }
            Ok(())
        }
        Some(_) | None => Err(refus(format!("Unsupported {etiquette} component policy"))),
    }
}

fn modele_de_prompt(valeur: Option<&Value>, etiquette: &str) -> Result<(), Probleme> {
    texte(valeur, 16000, etiquette, true)?;
    if valeur
        .and_then(Value::as_str)
        .unwrap_or_default()
        .matches("{{prompt}}")
        .count()
        != 1
    {
        return Err(refus(format!(
            "{etiquette} must contain exactly one {{{{prompt}}}} placeholder"
        )));
    }
    Ok(())
}

const CHAMPS_ENRICHISSEMENT: [&str; 9] = [
    "template",
    "maxTokens",
    "temperature",
    "topK",
    "topP",
    "minP",
    "repetitionPenalty",
    "seed",
    "suffix",
];

/// `expansionConfig`.
fn verifier_enrichissement(valeur: Option<&Value>) -> Result<(), Probleme> {
    let objet = cles(valeur, &CHAMPS_ENRICHISSEMENT, "prompt expansion")?;
    if CHAMPS_ENRICHISSEMENT.iter().any(|cle| !objet.contains_key(*cle)) {
        return Err(refus("Prompt expansion requires every sampling setting"));
    }
    modele_de_prompt(objet.get("template"), "Prompt expansion template")?;
    texte(objet.get("suffix"), 8000, "Prompt expansion suffix", false)?;
    let specs = [
        ("maxTokens", json!({ "type": "integer", "min": 1, "max": 4096 })),
        (
            "temperature",
            json!({ "type": "number", "min": 0, "max": 5, "exclusiveMin": true }),
        ),
        ("topK", json!({ "type": "integer", "min": 0, "max": 1000 })),
        (
            "topP",
            json!({ "type": "number", "min": 0, "max": 1, "exclusiveMin": true }),
        ),
        ("minP", json!({ "type": "number", "min": 0, "max": 1 })),
        (
            "repetitionPenalty",
            json!({ "type": "number", "min": 0, "max": 10, "exclusiveMin": true }),
        ),
        (
            "seed",
            json!({ "type": "integer", "min": 0, "max": 9_007_199_254_740_991_i64 }),
        ),
    ];
    for (nom, spec) in specs {
        convient(objet.get(nom), &objet_spec(spec), &format!("Prompt expansion {nom}"))?;
    }
    Ok(())
}

/// `jsonValue` : des valeurs JSON, sans clé dangereuse, 32 niveaux au plus.
fn valeur_json(valeur: &Value, profondeur: usize) -> Result<(), Probleme> {
    if profondeur > 32 {
        return Err(refus("Workflow JSON is too deeply nested"));
    }
    match valeur {
        Value::Array(liste) => liste.iter().try_for_each(|un| valeur_json(un, profondeur + 1)),
        Value::Object(objet) => objet.iter().try_for_each(|(cle, un)| {
            if matches!(cle.as_str(), "__proto__" | "constructor" | "prototype") {
                return Err(refus("Unsafe workflow JSON key"));
            }
            valeur_json(un, profondeur + 1)
        }),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => Ok(()),
    }
}

fn sans_calcules(objet: &Map<String, Value>, calcules: &[&str]) -> Map<String, Value> {
    objet
        .iter()
        .filter(|(cle, _)| !calcules.contains(&cle.as_str()))
        .map(|(cle, valeur)| (cle.clone(), valeur.clone()))
        .collect()
}

/// L'empreinte SHA-256 d'une forme canonique.
pub fn sha256(texte: &str) -> String {
    hex::encode(Sha256::digest(texte.as_bytes()))
}

const CHAMPS: [&str; 24] = [
    "schemaVersion",
    "id",
    "name",
    "description",
    "enabled",
    "pipeline",
    "mediaType",
    "components",
    "parameters",
    "loras",
    "references",
    "profiles",
    "promptTemplate",
    "promptExpansion",
    "optional",
    "digest",
    "ready",
    "unavailableReason",
    "automatic",
    "builtin",
    "customized",
    "update",
    "base",
    "unavailableKind",
];

/// Vérifie un workflow (`validateNativeWorkflow`) et le rend tel qu'il se garde : nom sans espaces autour, sans ce
/// que le catalogue ajoute en listant, avec son empreinte (`digest`, en dernier).
pub fn verifier(entree: &Value, familles: &Familles) -> Result<Workflow, Probleme> {
    let entree = json::normaliser(entree.clone());
    valeur_json(&entree, 0)?;
    let Some(objet) = entree.as_object() else {
        return Err(refus("Invalid workflow"));
    };
    if json::ecrire(&entree).len() as u64 > super::TAILLE_MAX {
        return Err(refus("Workflow exceeds the 2 MiB size limit"));
    }
    if objet.contains_key("importDraft") {
        return verifier_brouillon(objet, familles);
    }
    cles(Some(&entree), &CHAMPS, "workflow fields")?;
    if objet.get("schemaVersion").and_then(Value::as_f64) != Some(1.0) {
        return Err(refus("Unsupported native workflow schemaVersion"));
    }
    identifiant(objet.get("id"), "workflow id")?;
    texte(objet.get("name"), 120, "Workflow name", true)?;
    texte(objet.get("description"), 2000, "Workflow description", false)?;
    if !objet.get("enabled").is_some_and(Value::is_boolean) {
        return Err(refus("Workflow enabled must be boolean"));
    }
    let manifeste = objet
        .get("pipeline")
        .and_then(Value::as_str)
        .map_or_else(|| Err(refus("Unsupported pipeline")), |nom| famille(familles, nom))?;
    let etiquette_famille = manifeste.get("label").and_then(Value::as_str).unwrap_or_default();
    if manifeste.get("mediaType") != objet.get("mediaType") {
        return Err(refus("Unsupported pipeline or mediaType"));
    }
    let traits: Vec<&str> = liste_de(manifeste.get("features"))
        .iter()
        .filter_map(Value::as_str)
        .collect();
    let composants_famille = objet_de(manifeste.get("components"));
    let roles: Vec<&str> = composants_famille.keys().map(String::as_str).collect();
    let composants = cles(objet.get("components"), &roles, "component roles")?;
    // Un composant requis absent (un tokenizer ajouté plus tard à une famille) laisse le workflow lisible ; la
    // disponibilité et la création prennent son fichier dans les dossiers des réglages.
    for (role, politique) in composants {
        verifier_composant(Some(politique), role)?;
        let spec = objet_de(composants_famille.get(role));
        if let Some(permises) = spec.get("policies").filter(|p| vrai(Some(p))) {
            let permises = liste_de(Some(permises));
            let sienne = politique.get("policy").unwrap_or(&Value::Null);
            if !permises.iter().any(|une| egal_js(une, sienne)) {
                let etiquette = spec
                    .get("label")
                    .and_then(Value::as_str)
                    .filter(|e| !e.is_empty())
                    .unwrap_or(role);
                let liste: Vec<String> = permises
                    .iter()
                    .map(|une| une.as_str().map_or_else(|| une.to_string(), str::to_string))
                    .collect();
                return Err(refus(format!("{etiquette} must be {}", liste.join(" or "))));
            }
        }
    }
    let specs = objet_de(manifeste.get("parameters"));
    let noms: Vec<&str> = specs.keys().map(String::as_str).collect();
    let parametres = cles(objet.get("parameters"), &noms, "parameters")?;
    for requis in liste_de(manifeste.get("requiredParameters")) {
        let requis = requis.as_str().unwrap_or_default();
        if !parametres.contains_key(requis) {
            return Err(refus(format!("Missing required parameter {requis}")));
        }
    }
    for (nom, politique) in parametres {
        verifier_politique(Some(politique), objet_de(specs.get(nom)), nom, nom == "seed", false)?;
    }
    // Les entrées facultatives : connues de la famille, à part des réglages (ni le Studio, ni Axolithe, ni la page
    // Modèles ne les voient), données de la main de l'utilisateur seulement. Pas données, rien d'elles ne part.
    if let Some(facultatifs) = objet.get("optional") {
        if !facultatifs.is_object() {
            return Err(refus("Invalid optional parameters"));
        }
        for (nom, spec) in cles(Some(facultatifs), &noms, "optional parameters")? {
            if parametres.contains_key(nom) {
                return Err(refus(format!("Optional parameter {nom} is already a parameter")));
            }
            if !spec.is_object() {
                return Err(refus(format!("Invalid optional {nom}")));
            }
            let spec = cles(
                Some(spec),
                &["type", "min", "max", "description"],
                &format!("optional {nom}"),
            )?;
            let sien = objet_de(specs.get(nom));
            if spec.get("type").is_some_and(|genre| Some(genre) != sien.get("type")) {
                return Err(refus(format!("Invalid {nom} type")));
            }
            resserre(spec, sien, nom)?;
            if spec.contains_key("description") {
                texte(spec.get("description"), 1000, &format!("{nom} description"), false)?;
            }
        }
    }
    if objet.contains_key("promptTemplate") {
        if !traits.contains(&"promptTemplate") {
            return Err(refus(format!("{etiquette_famille} does not support prompt templates")));
        }
        modele_de_prompt(objet.get("promptTemplate"), "Prompt template")?;
    }
    if objet.contains_key("promptExpansion") {
        if !traits.contains(&"promptExpansion") {
            return Err(refus(format!("{etiquette_famille} does not support prompt expansion")));
        }
        verifier_enrichissement(objet.get("promptExpansion"))?;
    }
    if let Some(enrichi) = parametres.get("expandPrompt").filter(|e| vrai(Some(e)))
        && (enrichi.get("policy").and_then(Value::as_str) == Some("model")
            || enrichi.get("value") == Some(&Value::Bool(true)))
        && !objet.contains_key("promptExpansion")
    {
        return Err(refus(
            "Enabled prompt expansion requires explicit template and sampling settings",
        ));
    }
    let limites = manifeste.get("loras").filter(|l| !l.is_null());
    let plus = limites.and_then(|l| l.get("max")).and_then(Value::as_f64);
    let plus = if limites.is_some() { plus } else { Some(0.0) };
    let loras = objet.get("loras").and_then(Value::as_array);
    if loras.is_none_or(|loras| plus.is_some_and(|max| loras.len() as f64 > max)) {
        return Err(refus(format!("Too many LoRAs for {etiquette_famille}")));
    }
    let intensite = objet_de(limites.and_then(|l| l.get("strength")));
    let booleen = objet_spec(json!({ "type": "boolean" }));
    let mut vus: Vec<&str> = Vec::new();
    for lora in liste_de(objet.get("loras")) {
        let lora_objet = cles(
            Some(lora),
            &["id", "asset", "file", "description", "enabled", "strength"],
            "LoRA",
        )?;
        let id = identifiant(lora_objet.get("id"), "LoRA id")?;
        identifiant(lora_objet.get("asset"), "LoRA asset")?;
        nom_de_fichier(lora_objet, "LoRA")?;
        texte(lora_objet.get("description"), 1000, "LoRA description", false)?;
        if vus.contains(&id) {
            return Err(refus("Duplicate LoRA id"));
        }
        vus.push(id);
        // Nommé comme l'éditeur montre le LoRA (son usage), pas par son identifiant.
        let appele = appele(lora_objet);
        verifier_politique(
            lora_objet.get("enabled"),
            &booleen,
            &format!("Activation {appele}"),
            false,
            true,
        )?;
        verifier_politique(
            lora_objet.get("strength"),
            intensite,
            &format!("Intensité {appele}"),
            false,
            false,
        )?;
    }
    let places = objet.get("references").and_then(Value::as_array);
    if places.is_none_or(|places| places.len() > 64) {
        return Err(refus("References must be an array of at most 64 entries"));
    }
    let roles_famille = objet_de(manifeste.get("roles"));
    let mut ids: Vec<&str> = Vec::new();
    for place in liste_de(objet.get("references")) {
        let place = cles(
            Some(place),
            &["id", "role", "required", "name", "description"],
            "reference slot",
        )?;
        let id = identifiant(place.get("id"), "reference id")?;
        let role_connu = place
            .get("role")
            .and_then(Value::as_str)
            .is_some_and(|role| roles_famille.contains_key(role));
        if ids.contains(&id) || !role_connu || !place.get("required").is_some_and(Value::is_boolean) {
            return Err(refus("Invalid or duplicate reference slot/role"));
        }
        ids.push(id);
        if place.contains_key("name") {
            texte(place.get("name"), 120, "Reference name", true)?;
        }
        if place.contains_key("description") {
            texte(place.get("description"), 1000, "Reference description", false)?;
        }
    }
    for (role, spec) in roles_famille {
        let max = spec.get("max").filter(|m| !m.is_null()).cloned().unwrap_or(json!(1));
        let prises = liste_de(objet.get("references"))
            .iter()
            .filter(|place| place.get("role").and_then(Value::as_str) == Some(role))
            .count();
        if max.as_f64().is_some_and(|max| prises as f64 > max) {
            let etiquette = spec.get("label").and_then(Value::as_str).unwrap_or("undefined");
            return Err(refus(format!(
                "{etiquette_famille} accepts at most {} {etiquette} slot(s)",
                max.as_f64().map_or_else(|| max.to_string(), nombre_js)
            )));
        }
    }
    if let Some(profils) = objet.get("profiles") {
        let Some(permis) = manifeste.get("profiles").filter(|p| vrai(Some(p))) else {
            return Err(refus(format!(
                "{etiquette_famille} does not support draft/final profiles"
            )));
        };
        let permis: Vec<&str> = liste_de(Some(permis)).iter().filter_map(Value::as_str).collect();
        for (etape, profil) in cles(Some(profils), &["draft", "final"], "video profiles")? {
            let profil = cles(Some(profil), &["parameters"], &format!("{etape} profile"))?;
            let valeurs = cles(
                profil.get("parameters"),
                &permis,
                &format!("{etape} profile parameters"),
            )?;
            for (nom, valeur) in valeurs {
                if !parametres.contains_key(nom) {
                    return Err(refus(format!("Profile parameter {nom} must be declared")));
                }
                convient(Some(valeur), objet_de(specs.get(nom)), &format!("{etape} {nom}"))?;
            }
        }
    }
    let mut garde = sans_calcules(objet, &CALCULES);
    let nom = garde
        .get("name")
        .and_then(Value::as_str)
        .map(|nom| sans_espaces_autour(nom).to_string())
        .unwrap_or_default();
    garde.insert("name".into(), Value::String(nom));
    let empreinte = sha256(&canonique(&Value::Object(garde.clone())));
    garde.insert("digest".into(), Value::String(empreinte));
    Ok(Workflow::verifie(garde))
}

/// Comment l'éditeur nomme un LoRA dans une phrase : « du LoRA « Un style » ».
pub(crate) fn appele(lora: &Map<String, Value>) -> String {
    let description = lora
        .get("description")
        .and_then(Value::as_str)
        .filter(|d| !d.is_empty());
    let id = lora.get("id").and_then(Value::as_str).unwrap_or_default();
    format!("du LoRA « {} »", description.unwrap_or(id))
}

/// Un brouillon importé avant que l'importation ne parte : lu, listé « à vérifier », jamais lancé.
fn verifier_brouillon(objet: &Map<String, Value>, familles: &Familles) -> Result<Workflow, Probleme> {
    let meta = cles(
        objet.get("importDraft"),
        &["source", "format", "files", "extras", "warnings", "blockers"],
        "import draft",
    )?;
    let format_connu = meta
        .get("format")
        .and_then(Value::as_str)
        .is_some_and(|format| ["atelier", "comfy-api", "comfy-editor"].contains(&format));
    let extras = meta.get("extras").and_then(Value::as_array);
    if !meta.get("source").is_some_and(Value::is_object)
        || !format_connu
        || !meta.get("files").is_some_and(Value::is_object)
        || extras.is_none_or(|extras| extras.len() > 4096)
    {
        return Err(refus("Invalid workflow import draft"));
    }
    for cle in ["warnings", "blockers"] {
        let liste = meta.get(cle).and_then(Value::as_array);
        let bonne = liste.is_some_and(|liste| {
            liste.len() <= 256
                && liste
                    .iter()
                    .all(|un| un.as_str().is_some_and(|texte| longueur(texte) <= 4000))
        });
        if !bonne {
            return Err(refus("Invalid import warnings"));
        }
    }
    for (cle, valeur) in objet_de(meta.get("files")) {
        identifiant(Some(&Value::String(cle.clone())), "import file")?;
        texte(Some(valeur), 4096, "Imported filename", false)?;
    }
    for extra in liste_de(meta.get("extras")) {
        let extra = cles(Some(extra), &["id", "label", "value"], "imported setting")?;
        identifiant(extra.get("id"), "id")?;
        texte(extra.get("label"), 300, "Imported setting label", true)?;
        if !extra.contains_key("value") {
            return Err(refus("Missing imported setting value"));
        }
    }
    if vrai(objet.get("enabled")) {
        let bloquants: Vec<&str> = liste_de(meta.get("blockers"))
            .iter()
            .filter_map(Value::as_str)
            .collect();
        if !bloquants.is_empty() {
            return Err(Probleme::new(Code::BrouillonBloque).avec("raisons", bloquants.join(" ")));
        }
        let mut sans = objet.clone();
        sans.shift_remove("importDraft");
        return verifier(&Value::Object(sans), familles);
    }
    identifiant(objet.get("id"), "workflow id")?;
    texte(objet.get("name"), 120, "Workflow name", true)?;
    texte(objet.get("description"), 2000, "Workflow description", false)?;
    let pipeline = objet.get("pipeline").and_then(Value::as_str);
    let pipeline_bon = pipeline.is_some_and(|nom| nom.is_empty() || familles.manifestes.contains_key(nom));
    let loras = objet.get("loras").and_then(Value::as_array);
    let places = objet.get("references").and_then(Value::as_array);
    if objet.get("schemaVersion").and_then(Value::as_f64) != Some(1.0)
        || objet.get("enabled") != Some(&Value::Bool(false))
        || !pipeline_bon
        || !objet.get("components").is_some_and(Value::is_object)
        || !objet.get("parameters").is_some_and(Value::is_object)
        || loras.is_none_or(|l| l.len() > 256)
        || places.is_none_or(|p| p.len() > 256)
    {
        return Err(refus("Invalid imported workflow fields"));
    }
    for politique in objet_de(objet.get("components")).values() {
        verifier_composant(Some(politique), "imported component")?;
    }
    for politique in objet_de(objet.get("parameters")).values() {
        let genre = politique.get("policy").and_then(Value::as_str);
        if !politique.is_object() || !matches!(genre, Some("fixed" | "model" | "random")) {
            return Err(refus("Invalid imported parameter"));
        }
        let valeur_simple = matches!(
            politique.get("value"),
            Some(Value::String(_) | Value::Number(_) | Value::Bool(_))
        );
        if genre == Some("fixed") && !valeur_simple {
            return Err(refus("Invalid imported parameter value"));
        }
    }
    let booleen = objet_spec(json!({ "type": "boolean" }));
    let nombre_spec = objet_spec(json!({ "type": "number" }));
    for lora in liste_de(objet.get("loras")) {
        identifiant(lora.get("id"), "id")?;
        identifiant(lora.get("asset"), "id")?;
        nom_de_fichier(objet_de(Some(lora)), "imported LoRA")?;
        let description = lora
            .get("description")
            .filter(|d| !d.is_null())
            .cloned()
            .unwrap_or(json!(""));
        texte(Some(&description), 1000, "LoRA description", false)?;
        verifier_politique(lora.get("enabled"), &booleen, "imported LoRA activation", false, true)?;
        verifier_politique(
            lora.get("strength"),
            &nombre_spec,
            "imported LoRA strength",
            false,
            false,
        )?;
    }
    for place in liste_de(objet.get("references")) {
        identifiant(place.get("id"), "id")?;
        texte(place.get("role"), 120, "Reference role", false)?;
        if place.get("name").is_some() {
            texte(place.get("name"), 120, "Reference name", false)?;
        }
    }
    let mut garde = sans_calcules(objet, &CALCULES[..7]);
    let empreinte = sha256(&canonique(&Value::Object(garde.clone())));
    garde.insert("digest".into(), Value::String(empreinte));
    Ok(Workflow::verifie(garde))
}

/// Un réglage n'est jamais laissé à Axolithe (`ownSettings`, décision du 19/11) : ce qu'un workflow d'avant lui
/// laissait est fait à sa valeur par défaut, « Fixe », bornes gardées. Ce qui fait partie d'une demande (`DEMANDES`)
/// reste comme le workflow le dit ; l'intensité d'un LoRA est un réglage aussi. Rien quand rien n'est à changer.
pub fn reglages_propres(workflow: &Workflow, familles: &Familles) -> Option<Map<String, Value>> {
    if workflow.import_draft().is_some() || !workflow.objet().get("parameters").is_some_and(Value::is_object) {
        return None;
    }
    let mut change = false;
    let mut parametres = Map::new();
    for (nom, politique) in workflow.parametres() {
        let faite = (est_reglage(nom) && Politique::de(Some(politique)) == Some(Politique::Modele))
            .then(|| politique_faite(workflow, nom, familles))
            .flatten();
        match faite.as_ref().and_then(|faite| faite.get("default")) {
            Some(defaut) => {
                let mut tenue = Map::new();
                tenue.insert("policy".into(), json!("fixed"));
                tenue.insert("value".into(), defaut.clone());
                for cle in ["min", "max"] {
                    if let Some(borne) = politique.get(cle) {
                        tenue.insert(cle.into(), borne.clone());
                    }
                }
                if let Some(choix) = politique.get("choices").filter(|c| vrai(Some(c))) {
                    tenue.insert("choices".into(), choix.clone());
                }
                if let Some(longueur) = politique.get("maxLength").filter(|l| vrai(Some(l))) {
                    tenue.insert("maxLength".into(), longueur.clone());
                }
                parametres.insert(nom.clone(), Value::Object(tenue));
                change = true;
            }
            None => {
                parametres.insert(nom.clone(), politique.clone());
            }
        }
    }
    let manifeste = famille(familles, workflow.pipeline()).ok();
    let loras: Vec<Value> = workflow
        .loras()
        .iter()
        .map(|lora| {
            let (Some(objet), Some(manifeste)) = (lora.as_object(), manifeste) else {
                return lora.clone();
            };
            if Politique::de(objet.get("strength")) != Some(Politique::Modele) {
                return lora.clone();
            }
            let fait = lora_fait(objet, manifeste);
            let Some(defaut) = fait.get("strength").and_then(|s| s.get("default")) else {
                return lora.clone();
            };
            change = true;
            let mut tenu = objet.clone();
            tenu.insert("strength".into(), json!({ "policy": "fixed", "value": defaut }));
            Value::Object(tenu)
        })
        .collect();
    if !change {
        return None;
    }
    let mut objet = workflow.objet().clone();
    objet.insert("parameters".into(), Value::Object(parametres));
    objet.insert("loras".into(), Value::Array(loras));
    Some(objet)
}

/// Un workflow tel qu'il se garde et se fait (`settledWorkflow`) : vérifié, ses réglages à lui.
pub fn stabiliser(entree: &Value, familles: &Familles) -> Result<Workflow, Probleme> {
    let workflow = verifier(entree, familles)?;
    match reglages_propres(&workflow, familles) {
        None => Ok(workflow),
        Some(propre) => verifier(&Value::Object(propre), familles),
    }
}

/// Ce qu'un workflow fait, à part sa façon d'être gardé (`workflowFingerprint`) : les noms de fichiers ajoutés à
/// l'enregistrement, une description vide et les champs du catalogue ne comptent pas.
pub fn empreinte(entree: &Value) -> String {
    fn nettoye(valeur: &Value) -> Value {
        match valeur {
            Value::Object(objet) => Value::Object(
                objet
                    .iter()
                    .filter(|(cle, valeur)| {
                        cle.as_str() != "file" && !(cle.as_str() == "description" && valeur.as_str() == Some(""))
                    })
                    .map(|(cle, valeur)| (cle.clone(), nettoye(valeur)))
                    .collect(),
            ),
            Value::Array(liste) => Value::Array(liste.iter().map(nettoye).collect()),
            autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => autre.clone(),
        }
    }
    let garde = match entree {
        Value::Object(objet) => Value::Object(sans_calcules(objet, &CALCULES)),
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_)) => autre.clone(),
    };
    sha256(&canonique(&nettoye(&garde)))
}

/// Les parties d'un workflow dont la valeur ou la politique diffère d'une version à l'autre (`changedParts`), comme
/// le Studio les montre : chaque réglage par son nom, chaque LoRA (`lora:<id>`), les profils (`profiles`).
pub fn parties_changees(avant: Option<&Value>, apres: Option<&Value>) -> Vec<String> {
    fn simplement(valeur: Option<&Value>) -> String {
        match valeur {
            Some(Value::Object(objet)) => {
                let mut reste = objet.clone();
                reste.shift_remove("description");
                canonique(&Value::Object(reste))
            }
            Some(autre) => canonique(autre),
            None => "null".into(),
        }
    }
    fn parametres(cote: Option<&Value>) -> Option<&Map<String, Value>> {
        cote.and_then(|w| w.get("parameters")).and_then(Value::as_object)
    }
    let mut noms: Vec<&String> = Vec::new();
    for cote in [parametres(avant), parametres(apres)].into_iter().flatten() {
        for nom in cote.keys() {
            if !noms.contains(&nom) {
                noms.push(nom);
            }
        }
    }
    let mut parties: Vec<String> = noms
        .into_iter()
        .filter(|nom| {
            simplement(parametres(avant).and_then(|p| p.get(*nom)))
                != simplement(parametres(apres).and_then(|p| p.get(*nom)))
        })
        .cloned()
        .collect();
    let loras = |cote: Option<&Value>| -> Vec<(String, String)> {
        let mut vus: Vec<(String, String)> = Vec::new();
        for lora in liste_de(cote.and_then(|w| w.get("loras"))) {
            let id = lora.get("id").map_or_else(
                || "undefined".into(),
                |id| id.as_str().map_or_else(|| id.to_string(), str::to_string),
            );
            let forme = simplement(Some(lora));
            match vus.iter_mut().find(|(sien, _)| *sien == id) {
                Some(deja) => deja.1 = forme,
                None => vus.push((id, forme)),
            }
        }
        vus
    };
    let (etait, est) = (loras(avant), loras(apres));
    let mut ids: Vec<&String> = etait.iter().map(|(id, _)| id).collect();
    for (id, _) in &est {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let forme =
        |liste: &[(String, String)], id: &str| liste.iter().find(|(sien, _)| sien == id).map(|(_, f)| f.clone());
    for id in ids {
        if forme(&etait, id) != forme(&est, id) {
            parties.push(format!("lora:{id}"));
        }
    }
    let profils = |cote: Option<&Value>| canonique(cote.and_then(|w| w.get("profiles")).unwrap_or(&Value::Null));
    if profils(avant) != profils(apres) {
        parties.push("profiles".into());
    }
    parties
}
