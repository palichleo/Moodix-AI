//! Lire une valeur JSON comme l'ancien code la lisait en JavaScript : un champ absent est `undefined`, `??` saute
//! aussi `null`, une valeur « vraie » suit les règles de JavaScript, un entier est `Number.isInteger`.

use serde_json::{Map, Value};

/// `valeur?.[cle]` : rien quand la valeur n'est pas un objet ou n'a pas ce champ.
pub fn champ<'a>(valeur: Option<&'a Value>, cle: &str) -> Option<&'a Value> {
    valeur?.as_object()?.get(cle)
}

/// `valeur?.[cle] ?? …` : rien aussi pour `null`.
pub fn defini<'a>(valeur: Option<&'a Value>, cle: &str) -> Option<&'a Value> {
    champ(valeur, cle).filter(|trouve| !trouve.is_null())
}

/// Un texte (`typeof x === 'string'`).
pub fn texte<'a>(valeur: Option<&'a Value>, cle: &str) -> Option<&'a str> {
    champ(valeur, cle).and_then(Value::as_str)
}

/// Un objet (`typeof x === 'object' && !Array.isArray(x)` et pas `null`).
pub fn objet<'a>(valeur: Option<&'a Value>, cle: &str) -> Option<&'a Map<String, Value>> {
    champ(valeur, cle).and_then(Value::as_object)
}

/// Une liste (`Array.isArray`).
pub fn liste<'a>(valeur: Option<&'a Value>, cle: &str) -> &'a [Value] {
    champ(valeur, cle).and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// `!!x`.
pub fn vrai(valeur: Option<&Value>) -> bool {
    moodix_store::js::vrai(valeur)
}

/// `valeur?.[cle] === texte`.
pub fn vaut(valeur: Option<&Value>, cle: &str, attendu: &str) -> bool {
    texte(valeur, cle) == Some(attendu)
}

/// Un nombre fini (`typeof x === 'number' && Number.isFinite(x)`).
pub fn fini(valeur: Option<&Value>) -> Option<f64> {
    valeur.and_then(Value::as_f64).filter(|x| x.is_finite())
}

/// `Number.isInteger(x)` : l'entier, s'il en est un.
pub fn entier(valeur: Option<&Value>) -> Option<i64> {
    let x = fini(valeur)?;
    (x.fract() == 0.0 && x.abs() < 9.3e18).then_some(x as i64)
}

/// `Number.isSafeInteger(x)`.
pub fn entier_sur(valeur: Option<&Value>) -> Option<i64> {
    entier(valeur).filter(|n| n.unsigned_abs() < (1 << 53))
}

/// `Object.hasOwn(objet, cle)`.
pub fn possede(valeur: Option<&Value>, cle: &str) -> bool {
    champ(valeur, cle).is_some()
}

/// `liste.includes(texte)` pour une liste JSON.
pub fn contient(liste: Option<&Value>, attendu: &str) -> bool {
    liste
        .and_then(Value::as_array)
        .is_some_and(|liste| liste.iter().any(|element| element.as_str() == Some(attendu)))
}

/// Deux valeurs égales au sens de `===` (deux nombres égaux, deux textes égaux ; jamais deux objets).
pub fn identiques(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::String(x), Value::String(y)) => x == y,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Null, Value::Null) => true,
        _ => false,
    }
}

/// `String(x)` d'une valeur simple, comme un gabarit `${x}` l'écrit (`undefined` pour rien).
pub fn dit(valeur: Option<&Value>) -> String {
    match valeur {
        None => "undefined".to_string(),
        Some(Value::Null) => "null".to_string(),
        Some(Value::Bool(oui)) => oui.to_string(),
        Some(Value::Number(nombre)) => crate::json::nombre_json(nombre),
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(liste)) => liste
            .iter()
            .map(|element| match element {
                Value::Null => String::new(),
                autre @ (Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) | Value::Object(_)) => {
                    dit(Some(autre))
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".to_string(),
    }
}

/// Le message JSON d'un rôle donné (`message?.role === role`).
pub fn role_est(message: &Value, role: &str) -> bool {
    vaut(Some(message), "role", role)
}

/// Un message écrit par l'utilisateur, pas ajouté par l'application en son nom (`internal`).
pub fn ecrit_par_l_utilisateur(message: &Value) -> bool {
    role_est(message, "user") && !vrai(champ(Some(message), "internal"))
}
