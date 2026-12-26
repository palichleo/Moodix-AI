//! Ce que dit un appel d'outil écrit en texte : celui que le moteur n'a pas su relire (son erreur donne la suite de ce
//! que le modèle a écrit), ou celui que le modèle a mis dans ses mots. Rien n'est deviné : un outil non offert, un appel
//! coupé, un paramètre inconnu ou d'un autre type donnent rien.

use serde_json::{Map, Value};

use super::{Recherche, appel_ecrit_a};
use crate::motif;
use crate::motifs::trouve;
use crate::valeur::{champ, texte};

motif!(balise, r"^<function=([-\w]+)>([\s\S]*)</function>$", "");
motif!(parametre, r"<parameter=([-\w]+)>([\s\S]*?)</parameter>", "");
motif!(nombre, r"^-?\d+(\.\d+)?$", "");
// La forme de Mistral, jusqu'à ses arguments ; le moteur en retire parfois les marques.
motif!(
    mistral,
    r"^(?:\[TOOL_CALLS\])?([-\w]+)(?:\[CALL_ID\]\w+)?(?:\[ARGS\])?(?=\{)",
    ""
);
// Le nom qu'un appel donne à son outil, dans l'une ou l'autre forme.
motif!(
    nomme,
    r#"<function=([-\w]+)|"name"\s*:\s*"([-\w]+)"|\[TOOL_CALLS\]([-\w]+)|([-\w]+)(?:\[ARGS\])?\{""#,
    ""
);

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
    let dit = axolithe_store::js::sans_espaces_autour(texte);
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

/// L'appel qui commence le texte, tel que le gabarit d'un modèle l'écrit (`written`), et ce qui le suit.
fn ecrit(texte: &str) -> Option<(Ecrit, &str)> {
    if let Ok(Some(tete)) = mistral().captures(texte) {
        let nom = tete.get(1).map_or("", |m| m.as_str()).to_string();
        let suite = &texte[tete.get(0).map_or(0, |m| m.end())..];
        let mut lus = serde_json::Deserializer::from_str(suite).into_iter::<Value>();
        let Some(Ok(Value::Object(arguments))) = lus.next() else {
            return None;
        };
        return Some((Ecrit::Json { nom, arguments }, &suite[lus.byte_offset()..]));
    }
    let (corps, suite) = match texte.strip_prefix("<tool_call>") {
        Some(dedans) => dedans.split_once("</tool_call>")?,
        // La balise de dedans, seule.
        None if texte.starts_with("<function=") => texte.split_at(texte.find("</function>")? + "</function>".len()),
        None => return None,
    };
    let corps = axolithe_store::js::sans_espaces_autour(corps);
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
        return axolithe_store::js::sans_espaces_autour(&reste)
            .is_empty()
            .then_some((Ecrit::Balises { nom, parametres }, suite));
    }
    let lu = crate::json::lire(corps)?;
    let nom = crate::valeur::texte(Some(&lu), "name")?.to_string();
    let arguments = champ(Some(&lu), "arguments").and_then(Value::as_object)?.clone();
    Some((Ecrit::Json { nom, arguments }, suite))
}

/// Ce que le modèle avait écrit là où le moteur s'est arrêté, dans l'erreur de llama.cpp : « Failed to parse input at
/// pos 693: … ». Rien : une autre erreur.
pub fn suite_refusee(message: &str) -> Option<&str> {
    let reste = message.strip_prefix("Failed to parse input at pos ")?;
    let suite = reste.trim_start_matches(|c: char| c.is_ascii_digit());
    (suite.len() < reste.len()).then(|| suite.strip_prefix(": ").unwrap_or(suite))
}

/// Les appels écrits dans `texte`, `(nom, arguments en JSON)` dans l'ordre. Tous, ou aucun : l'un d'eux illisible, rien
/// ne part, et le modèle recommence. `definitions` : les outils offerts ; `attendu` : le nom de l'appel que le moteur
/// avait commencé à lire ('' : n'importe lequel).
pub fn appels_ecrits(texte: &str, definitions: &[Value], attendu: &str) -> Option<Vec<(String, String)>> {
    let noms = noms_offerts(definitions);
    let mut lus = Vec::new();
    let mut reste = texte;
    while let Some(debut) = appel_ecrit_a(reste, Recherche::AppelSur(&noms), false) {
        let (appel, suite) = ecrit(reste[debut..].trim_start())?;
        lus.push(verifie(appel, definitions)?);
        reste = suite;
    }
    let premier = lus.first()?;
    (attendu.is_empty() || premier.0 == attendu).then_some(lus)
}

/// L'outil offert que nomme un appel illisible ; rien : il n'en nomme aucun.
pub fn outil_nomme(texte: &str, definitions: &[Value]) -> Option<String> {
    let trouve = nomme().captures(texte).ok().flatten()?;
    let nom = trouve.iter().skip(1).flatten().next()?.as_str();
    noms_offerts(definitions).into_iter().find(|offert| offert == nom)
}

/// Les noms des outils offerts.
pub fn noms_offerts(definitions: &[Value]) -> Vec<String> {
    definitions
        .iter()
        .filter_map(|definition| texte(champ(Some(definition), "function"), "name"))
        .map(str::to_string)
        .collect()
}

/// L'appel, si son outil est offert et si ses paramètres sont les siens.
fn verifie(appel: Ecrit, definitions: &[Value]) -> Option<(String, String)> {
    let nom = match &appel {
        Ecrit::Balises { nom, .. } | Ecrit::Json { nom, .. } => nom.clone(),
    };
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
