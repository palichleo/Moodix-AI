//! Un appel que le moteur du chat n'a pas su relire, lu ici (lib/refused-call.mjs). Son erreur dit où il s'est
//! arrêté et donne la suite de ce que le modèle a écrit, l'appel lui-même. Rien n'est deviné : un outil non offert,
//! un appel coupé, un paramètre inconnu ou d'un autre type donnent rien.

use serde_json::{Map, Value};

use crate::motif;
use crate::motifs::trouve;
use crate::valeur::{champ, texte};

motif!(debut, r"^Failed to parse input at pos \d+: ", "");
motif!(balise, r"^<function=([-\w]+)>([\s\S]*)</function>$", "");
motif!(parametre, r"<parameter=([-\w]+)>([\s\S]*?)</parameter>", "");
motif!(nombre, r"^-?\d+(\.\d+)?$", "");

/// Les types qu'un paramètre peut avoir (`typesOf`).
fn types_de(schema: Option<&Value>) -> Vec<String> {
    let Some(schema) = schema.filter(|s| s.is_object() || s.is_array()) else {
        return Vec::new();
    };
    let mut types: Vec<String> = match champ(Some(schema), "type") {
        Some(Value::Array(liste)) => liste.iter().map(|t| crate::valeur::dit(Some(t))).collect(),
        Some(t) if crate::valeur::vrai(Some(t)) => vec![crate::valeur::dit(Some(t))],
        _ => Vec::new(),
    };
    let variantes =
        crate::valeur::defini(Some(schema), "anyOf").or_else(|| crate::valeur::defini(Some(schema), "oneOf"));
    for variante in variantes.and_then(Value::as_array).into_iter().flatten() {
        types.extend(types_de(Some(variante)));
    }
    types
}

/// La valeur d'un paramètre écrit en texte, dans le type que son schéma demande (`valueOf`).
fn valeur_de(texte: &str, schema: Option<&Value>) -> Option<Value> {
    let types = types_de(schema);
    let a = |t: &str| types.iter().any(|sien| sien == t);
    let dit = moodix_store::js::sans_espaces_autour(texte);
    if a("null") && dit == "null" {
        return Some(Value::Null);
    }
    if a("boolean") && (dit == "true" || dit == "false") {
        return Some(Value::Bool(dit == "true"));
    }
    if (a("number") || a("integer")) && trouve(nombre(), dit) {
        let x: f64 = dit.parse().unwrap_or(f64::NAN);
        if a("number") || (x.is_finite() && x.fract() == 0.0) {
            return Some(crate::json::nombre(x));
        }
    }
    if (a("object") || a("array"))
        && let Some(lu) = crate::json::lire(dit)
        && (lu.is_object() || lu.is_array())
        && (lu.is_array() == !a("object") || (a("object") && a("array")))
    {
        return Some(lu);
    }
    if a("string") || types.is_empty() {
        let sans_debut = texte
            .strip_prefix("\r\n")
            .or_else(|| texte.strip_prefix('\n'))
            .unwrap_or(texte);
        let sans_fin = sans_debut
            .strip_suffix("\r\n")
            .or_else(|| sans_debut.strip_suffix('\n'))
            .unwrap_or(sans_debut);
        return Some(Value::String(sans_fin.to_string()));
    }
    None
}

enum Ecrit {
    Balises {
        nom: String,
        parametres: Vec<(String, String)>,
    },
    Json {
        nom: String,
        arguments: Map<String, Value>,
    },
}

/// Le premier appel du texte tel que le gabarit du modèle l'écrit (`written`).
fn ecrit(texte: &str) -> Option<Ecrit> {
    let ouvre = texte.find("<tool_call>")?;
    let ferme = ouvre + texte[ouvre..].find("</tool_call>")?;
    let corps = moodix_store::js::sans_espaces_autour(&texte[ouvre + "<tool_call>".len()..ferme]);
    if let Ok(Some(balisee)) = balise().captures(corps) {
        let dedans = balisee.get(2).map_or("", |m| m.as_str());
        let mut reste = dedans.to_string();
        let mut parametres = Vec::new();
        for trouve in parametre().captures_iter(dedans).flatten() {
            let tout = trouve.get(0).map_or("", |m| m.as_str());
            parametres.push((
                trouve.get(1).map_or("", |m| m.as_str()).to_string(),
                trouve.get(2).map_or("", |m| m.as_str()).to_string(),
            ));
            reste = reste.replacen(tout, "", 1);
        }
        let nom = balisee.get(1).map_or("", |m| m.as_str()).to_string();
        return moodix_store::js::sans_espaces_autour(&reste)
            .is_empty()
            .then_some(Ecrit::Balises { nom, parametres });
    }
    let lu = crate::json::lire(corps)?;
    let nom = crate::valeur::texte(Some(&lu), "name")?.to_string();
    let arguments = champ(Some(&lu), "arguments").and_then(Value::as_object)?.clone();
    Some(Ecrit::Json { nom, arguments })
}

/// L'appel refusé par le moteur, `(nom, arguments en JSON)`, lu dans le message de son erreur (`refusedCall`).
/// `definitions` : les outils offerts ; `attendu` : le nom de l'appel que le moteur avait commencé à lire ('' :
/// n'importe lequel).
pub fn appel_refuse(message: &str, definitions: &[Value], attendu: &str) -> Option<(String, String)> {
    let debut_trouve = debut().find(message).ok().flatten()?;
    let appel = ecrit(&message[debut_trouve.end()..])?;
    let nom = match &appel {
        Ecrit::Balises { nom, .. } | Ecrit::Json { nom, .. } => nom.clone(),
    };
    if !attendu.is_empty() && nom != attendu {
        return None;
    }
    let outil = definitions
        .iter()
        .map(|definition| champ(Some(definition), "function"))
        .find(|fonction| texte(*fonction, "name") == Some(nom.as_str()))??;
    let parametres = champ(Some(outil), "parameters");
    let proprietes = champ(parametres, "properties")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let mut arguments = Map::new();
    match appel {
        Ecrit::Json { arguments: donnes, .. } => {
            if donnes.keys().any(|cle| !proprietes.contains_key(cle)) {
                return None;
            }
            arguments = donnes;
        }
        Ecrit::Balises { parametres: lus, .. } => {
            for (cle, dit) in lus {
                if !proprietes.contains_key(&cle) || arguments.contains_key(&cle) {
                    return None;
                }
                let valeur = valeur_de(&dit, proprietes.get(&cle))?;
                arguments.insert(cle, valeur);
            }
        }
    }
    for requis in crate::valeur::liste(parametres, "required") {
        if !requis.as_str().is_some_and(|cle| arguments.contains_key(cle)) {
            return None;
        }
    }
    Some((nom, crate::json::ecrire(&Value::Object(arguments))))
}
