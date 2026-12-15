//! Ce que les outils disent des réglages d'un workflow (lib/native-workflows.mjs : `effective`, `standIn`,
//! `madePolicy`, `madeLora`, `referenceLora`, `onlyRoles`, `policySchema`, et les LoRA de `workflowSchema`).
//! Les workflows et les familles sont lus tels qu'écrits (JSON), comme l'ancien code les lisait.
//!
//! Le reste de la validation des workflows est au catalogue (étape 5a) ; ces fonctions-ci y passeront quand il
//! sera porté, le catalogue en ayant besoin aussi.

use serde_json::{Map, Value, json};

use crate::valeur::{champ, contient, defini, fini, possede, vaut, vrai};

/// Un réglage tel que le workflow le permet (`effective`) : les bornes du workflow, sinon celles de la famille.
/// Un champ absent du résultat est `undefined`.
pub fn effectif(politique: Option<&Value>, spec: Option<&Value>) -> Map<String, Value> {
    let mut resultat = spec.and_then(Value::as_object).cloned().unwrap_or_default();
    for cle in ["min", "max", "maxLength", "choices"] {
        match defini(politique, cle).or_else(|| champ(spec, cle)) {
            Some(valeur) => {
                resultat.insert(cle.to_string(), valeur.clone());
            }
            None => {
                resultat.shift_remove(cle);
            }
        }
    }
    if vrai(champ(spec, "exclusiveMin")) {
        let min = champ(politique, "min");
        let exclu = min.is_none()
            || min
                .zip(champ(spec, "min"))
                .is_some_and(|(a, b)| crate::valeur::identiques(a, b));
        resultat.insert("exclusiveMin".into(), Value::Bool(exclu));
    }
    resultat
}

/// Si un réglage peut prendre cette valeur (`fits`, `valueMatches` sans son refus).
fn convient(valeur: &Value, spec: &Map<String, Value>) -> bool {
    let spec_v = Value::Object(spec.clone());
    let spec = Some(&spec_v);
    let type_ = crate::valeur::texte(spec, "type");
    match type_ {
        Some("string") => {
            let Some(texte) = valeur.as_str() else { return false };
            let max = fini(champ(spec, "maxLength")).unwrap_or(8000.0);
            if vrai(champ(spec, "nonempty")) && moodix_store::js::sans_espaces_autour(texte).is_empty() {
                return false;
            }
            if moodix_store::js::longueur(texte) as f64 > max {
                return false;
            }
        }
        Some("boolean") => {
            if !valeur.is_boolean() {
                return false;
            }
        }
        _ => {
            let Some(x) = valeur.as_f64() else { return false };
            if type_ == Some("integer") && crate::valeur::entier_sur(Some(valeur)).is_none() {
                return false;
            }
            if !x.is_finite() {
                return false;
            }
        }
    }
    // Les bornes ne se comparent qu'à un nombre (aucune famille n'en donne à un texte ni à une case).
    if let Some(x) = valeur.as_f64() {
        if let Some(min) = champ(spec, "min").and_then(Value::as_f64)
            && (x < min || (vrai(champ(spec, "exclusiveMin")) && x == min))
        {
            return false;
        }
        if let Some(max) = champ(spec, "max").and_then(Value::as_f64)
            && x > max
        {
            return false;
        }
        if let Some(pas) = fini(champ(spec, "multipleOf")).filter(|pas| *pas != 0.0)
            && x % pas != 0.0
        {
            return false;
        }
    }
    if let Some(choix) = champ(spec, "choices").and_then(Value::as_array)
        && !choix.iter().any(|un| crate::valeur::identiques(un, valeur))
    {
        return false;
    }
    true
}

/// La valeur faite quand rien n'est donné pour un réglage laissé à l'assistant (`standIn`).
pub fn remplacant(politique: Option<&Value>, spec: Option<&Value>, modele: Option<&Value>) -> Option<Value> {
    if possede(politique, "default") {
        return champ(politique, "default").cloned();
    }
    let permis = effectif(politique, spec);
    let permis_v = Value::Object(permis.clone());
    let donne = if vaut(modele, "policy", "fixed") {
        champ(modele, "value")
    } else {
        champ(modele, "default")
    };
    let mut candidats: Vec<Option<Value>> = vec![donne.cloned()];
    if let Some(x) = fini(donne) {
        let choix = champ(Some(&permis_v), "choices");
        let liste = choix.and_then(Value::as_array);
        if liste.is_some_and(|liste| !liste.is_empty() && liste.iter().all(Value::is_number)) {
            let liste = liste.map_or(&[][..], Vec::as_slice);
            let mut meilleur = &liste[0];
            for un in &liste[1..] {
                let (a, b) = (un.as_f64().unwrap_or(f64::NAN), meilleur.as_f64().unwrap_or(f64::NAN));
                if (a - x).abs() < (b - x).abs() {
                    meilleur = un;
                }
            }
            candidats.push(Some(meilleur.clone()));
        } else if choix.is_none() {
            let haut = champ(Some(&permis_v), "max")
                .and_then(Value::as_f64)
                .unwrap_or(f64::INFINITY);
            let bas = champ(Some(&permis_v), "min")
                .and_then(Value::as_f64)
                .unwrap_or(f64::NEG_INFINITY);
            let mut proche = haut.min(bas.max(x));
            if let Some(pas) = fini(champ(Some(&permis_v), "multipleOf")).filter(|pas| *pas != 0.0) {
                proche = moodix_store::js::arrondi(proche / pas) * pas;
            }
            candidats.push(Some(crate::json::nombre(proche)));
        }
    }
    if let Some(liste) = champ(Some(&permis_v), "choices").and_then(Value::as_array)
        && liste.len() == 1
    {
        candidats.push(Some(liste[0].clone()));
    }
    if let (Some(min), Some(max)) = (champ(Some(&permis_v), "min"), champ(Some(&permis_v), "max"))
        && crate::valeur::identiques(min, max)
    {
        candidats.push(Some(min.clone()));
    }
    candidats.into_iter().flatten().find(|valeur| convient(valeur, &permis))
}

/// La famille d'un workflow, telle qu'écrite.
pub fn famille<'a>(familles: &'a Map<String, Value>, workflow: &Value) -> Option<&'a Value> {
    crate::valeur::texte(Some(workflow), "pipeline").and_then(|nom| familles.get(nom))
}

/// Un réglage du workflow tel qu'il est fait (`madePolicy`) : laissé à l'assistant, avec son défaut de remplacement.
pub fn politique_faite(familles: &Map<String, Value>, workflow: &Value, nom: &str) -> Option<Value> {
    let politique = champ(champ(Some(workflow), "parameters"), nom);
    if !vaut(politique, "policy", "model") || possede(politique, "default") {
        return politique.cloned();
    }
    let manifeste = famille(familles, workflow);
    let spec = champ(champ(manifeste, "parameters"), nom);
    let modele = champ(champ(champ(manifeste, "template"), "parameters"), nom);
    let mut faite = politique.cloned()?;
    if let (Some(valeur), Some(objet)) = (remplacant(politique, spec, modele), faite.as_object_mut()) {
        objet.insert("default".into(), valeur);
    }
    Some(faite)
}

/// Un LoRA tel qu'il est fait (`madeLora`) : son interrupteur et son intensité avec leurs remplaçants.
pub fn lora_fait(familles: &Map<String, Value>, lora: &Value, pipeline: &str) -> Value {
    let regler = |politique: Option<&Value>, spec: &Value, modele: &Value| -> Option<Value> {
        if !vaut(politique, "policy", "model") || possede(politique, "default") {
            return politique.cloned();
        }
        let mut faite = politique.cloned()?;
        if let (Some(valeur), Some(objet)) = (remplacant(politique, Some(spec), Some(modele)), faite.as_object_mut()) {
            objet.insert("default".into(), valeur);
        }
        Some(faite)
    };
    let force = champ(champ(familles.get(pipeline), "loras"), "strength")
        .cloned()
        .unwrap_or_else(|| json!({"type": "number"}));
    let mut fait = lora.clone();
    if let Some(objet) = fait.as_object_mut() {
        if let Some(valeur) = regler(
            champ(Some(lora), "enabled"),
            &json!({"type": "boolean"}),
            &json!({"policy": "fixed", "value": false}),
        ) {
            objet.insert("enabled".into(), valeur);
        }
        if let Some(valeur) = regler(
            champ(Some(lora), "strength"),
            &force,
            &json!({"policy": "fixed", "value": 1}),
        ) {
            objet.insert("strength".into(), valeur);
        }
    }
    fait
}

/// Les rôles des entrées avec lesquelles seulement un réglage est lu (`onlyRoles`).
pub fn roles_seulement(spec: Option<&Value>) -> Vec<Value> {
    let avec = champ(spec, "onlyWith");
    if !vrai(avec) {
        return Vec::new();
    }
    match defini(avec, "roles") {
        Some(Value::Array(roles)) => roles.clone(),
        Some(autre) => vec![autre.clone()],
        None => vec![champ(avec, "role").cloned().unwrap_or(Value::Null)],
    }
}

/// Le LoRA dont dépendent les références de sujet d'un workflow (`referenceLora`), par son rang.
pub fn lora_des_references(familles: &Map<String, Value>, workflow: &Value) -> Option<usize> {
    let roles = champ(famille(familles, workflow), "roles");
    let demande = crate::valeur::liste(Some(workflow), "references").iter().any(|place| {
        let role = crate::valeur::texte(Some(place), "role").unwrap_or_default();
        vrai(champ(champ(roles, role), "requiresLora"))
    });
    if !demande {
        return None;
    }
    crate::valeur::liste(Some(workflow), "loras")
        .iter()
        .position(|lora| vaut(champ(Some(lora), "enabled"), "policy", "model"))
}

/// Le schéma d'un réglage (`policySchema`).
pub fn schema_du_reglage(politique: Option<&Value>, spec: Option<&Value>) -> Map<String, Value> {
    let choisi = effectif(politique, spec);
    let mut schema = Map::new();
    schema.insert("type".into(), champ(spec, "type").cloned().unwrap_or(Value::Null));
    if let Some(min) = choisi.get("min") {
        let cle = if vrai(choisi.get("exclusiveMin")) {
            "exclusiveMinimum"
        } else {
            "minimum"
        };
        schema.insert(cle.into(), min.clone());
    }
    if let Some(max) = choisi.get("max") {
        schema.insert("maximum".into(), max.clone());
    }
    if let Some(longueur) = choisi.get("maxLength") {
        schema.insert("maxLength".into(), longueur.clone());
    }
    if vrai(choisi.get("nonempty")) {
        schema.insert("minLength".into(), json!(1));
    }
    if vrai(choisi.get("multipleOf"))
        && let Some(pas) = choisi.get("multipleOf")
    {
        schema.insert("multipleOf".into(), pas.clone());
    }
    if vrai(choisi.get("choices"))
        && let Some(choix) = choisi.get("choices")
    {
        schema.insert("enum".into(), choix.clone());
    }
    if vrai(champ(politique, "description"))
        && let Some(description) = champ(politique, "description")
    {
        schema.insert("description".into(), description.clone());
    }
    if possede(politique, "default") {
        schema.insert(
            "default".into(),
            champ(politique, "default").cloned().unwrap_or(Value::Null),
        );
    }
    schema
}

/// Les LoRA que le modèle peut régler (la propriété `loras` de `workflowSchema`), ou rien.
pub fn loras_du_schema(familles: &Map<String, Value>, workflow: &Value) -> Option<Value> {
    let pipeline = crate::valeur::texte(Some(workflow), "pipeline").unwrap_or_default();
    let lie = lora_des_references(familles, workflow);
    let force = champ(champ(familles.get(pipeline), "loras"), "strength");
    let mut loras = Map::new();
    for (rang, lora) in crate::valeur::liste(Some(workflow), "loras").iter().enumerate() {
        if Some(rang) == lie {
            continue;
        }
        let allume = champ(Some(lora), "enabled");
        if vaut(allume, "policy", "off") || (vaut(allume, "policy", "fixed") && !vrai(champ(allume, "value"))) {
            continue;
        }
        let fait = lora_fait(familles, lora, pipeline);
        let mut reglable = Map::new();
        if vaut(allume, "policy", "model") {
            reglable.insert(
                "enabled".into(),
                Value::Object(schema_du_reglage(
                    champ(Some(&fait), "enabled"),
                    Some(&json!({"type": "boolean"})),
                )),
            );
        }
        if vaut(champ(Some(lora), "strength"), "policy", "model") {
            reglable.insert(
                "strength".into(),
                Value::Object(schema_du_reglage(champ(Some(&fait), "strength"), force)),
            );
        }
        if !reglable.is_empty() {
            let mut entree = Map::new();
            entree.insert("type".into(), json!("object"));
            entree.insert("properties".into(), Value::Object(reglable));
            entree.insert("additionalProperties".into(), json!(false));
            if let Some(description) = champ(Some(lora), "description") {
                entree.insert("description".into(), description.clone());
            }
            let id = crate::valeur::texte(Some(lora), "id").unwrap_or_default().to_string();
            loras.insert(id, Value::Object(entree));
        }
    }
    (!loras.is_empty()).then(|| json!({"type": "object", "properties": loras, "additionalProperties": false}))
}

/// `familyPrompt(pipeline, verbe)` : ce qu'une famille dit de son prompt pour ce verbe, ou ''.
pub fn prompt_de_famille<'a>(familles: &'a Map<String, Value>, pipeline: &str, verbe: &str) -> &'a str {
    crate::valeur::texte(champ(familles.get(pipeline), "prompts"), verbe).unwrap_or_default()
}

/// `family(pipeline).chatFirst?.includes(verbe)`.
pub fn mene_le_chat(familles: &Map<String, Value>, pipeline: &str, verbe: &str) -> bool {
    contient(champ(familles.get(pipeline), "chatFirst"), verbe)
}
