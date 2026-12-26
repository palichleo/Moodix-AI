//! Les préférences de la page (server.mjs, `preferences.json`) : garder l'historique, la salle (public/room.mjs
//! `roomSettings`), le watermark des exports (public/watermark.mjs) et les cartes de chaque
//! moteur (public/graphics-cards.mjs `gpuChoices`) et les derniers modèles de chat utilisés (le menu du modèle,
//! public/model-menu.mjs). Ce qui est valable est gardé, le reste revient par défaut.

use axolithe_core::{Code, Probleme};
use serde_json::{Map, Number, Value, json};

use crate::js::espace;
use crate::texte::debut;

const SALLES: [&str; 6] = ["salle", "ecran", "nuit", "velours", "tirage", "lavande"];
const ECLAIRAGES: [&str; 4] = ["essence", "anodisee", "irisee", "prise"];
/// La version des réglages du fond (public/room.mjs, `FOND`) : avant elle, « prise » et 40 étaient ceux de départ.
const FOND: i64 = 2;
const LUMIERES: [&str; 3] = ["plusieurs", "une", "discret"];
const GRAINS: [&str; 2] = ["poudre", "aucun"];
const ANCIENS_GRAINS: [&str; 3] = ["fin", "film", "gros"];
const FILTRES: [&str; 3] = ["diffusion", "lumiere", "centre"];
pub const WATERMARKS: [&str; 3] = ["aucun", "eclipse", "eclipse-nom"];
const LIGNES: [&str; 2] = ["generation", "llm"];
const CLES: [&str; 6] = ["saveHistory", "memory", "room", "watermark", "gpus", "recentModels"];
/// Les derniers modèles de chat utilisés, au plus.
pub const RECENTS_MAX: usize = 5;

/// Un nombre comme JavaScript l'écrit : un entier sans « .0 ».
fn nombre_js(valeur: f64) -> Value {
    if valeur.fract() == 0.0 && valeur.abs() < 9_007_199_254_740_992.0 {
        // Un entier exact sous 2^53.
        Value::Number(Number::from(valeur as i64))
    } else {
        Number::from_f64(valeur).map_or(Value::Null, Value::Number)
    }
}

/// `Number(valeur)` de JavaScript, pour ce qu'une préférence peut contenir.
fn nombre(valeur: Option<&Value>) -> f64 {
    match valeur {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(vrai)) => f64::from(u8::from(*vrai)),
        Some(Value::Number(nombre)) => nombre.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(texte)) => {
            let texte = texte.trim_matches(espace);
            if texte.is_empty() {
                0.0
            } else {
                texte.parse().unwrap_or(f64::NAN)
            }
        }
        Some(Value::Array(liste)) if liste.is_empty() => 0.0,
        Some(Value::Array(_) | Value::Object(_)) => f64::NAN,
    }
}

fn choisir(valeur: Option<&Value>, liste: &[&str], defaut: &str) -> String {
    valeur
        .and_then(Value::as_str)
        .filter(|choix| liste.contains(choix))
        .unwrap_or(defaut)
        .to_string()
}

/// Un réglage de la salle complet et valide (`roomSettings`).
pub fn salle(enregistree: &Map<String, Value>) -> Value {
    let avant = enregistree
        .get("fond")
        .and_then(Value::as_i64)
        .is_none_or(|fond| fond < FOND);
    let dose = nombre(enregistree.get("dose"));
    let dose = if dose.is_finite() && !(avant && dose == 40.0) {
        nombre_js(((dose / 5.0 + 0.5).floor() * 5.0).clamp(0.0, 100.0))
    } else {
        json!(70)
    };
    let eclairage = match choisir(enregistree.get("lighting"), &ECLAIRAGES, "essence") {
        ancien if avant && ancien == "prise" => "essence".to_string(),
        choisi => choisi,
    };
    let grain = match enregistree.get("grain").and_then(Value::as_str) {
        Some(ancien) if ANCIENS_GRAINS.contains(&ancien) => "poudre".to_string(),
        Some(_) | None => choisir(enregistree.get("grain"), &GRAINS, "poudre"),
    };
    let filtres: Vec<&str> = match enregistree.get("filters") {
        Some(Value::Array(donnes)) => FILTRES
            .into_iter()
            .filter(|filtre| donnes.iter().any(|donne| donne.as_str() == Some(filtre)))
            .collect(),
        Some(_) | None => vec!["diffusion", "lumiere"],
    };
    json!({
        "room": choisir(enregistree.get("room"), &SALLES, "salle"),
        "lighting": eclairage,
        "light": choisir(enregistree.get("light"), &LUMIERES, "plusieurs"),
        "grain": grain,
        "dose": dose,
        "motion": if enregistree.get("motion").and_then(Value::as_str) == Some("fige") { "fige" } else { "24" },
        "filters": filtres,
        "fond": FOND,
    })
}

fn identifiant_de_carte(texte: &str) -> bool {
    let mut caracteres = texte.chars();
    caracteres.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && texte.len() <= 80
        && caracteres.all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '.' | '_' | '-'))
}

/// `String(valeur)` de JavaScript pour un choix de carte.
fn texte_js(valeur: &Value) -> String {
    match valeur {
        Value::String(texte) => texte.clone(),
        Value::Null => "null".into(),
        Value::Bool(vrai) => vrai.to_string(),
        Value::Number(nombre) => nombre.to_string(),
        Value::Array(_) | Value::Object(_) => String::new(),
    }
}

/// Les cartes de chaque moteur, quoi qu'il ait été écrit (`gpuChoices`).
pub fn cartes(valeur: &Value) -> Value {
    let vide = Map::new();
    let donne = valeur.as_object().unwrap_or(&vide);
    let connues = donne.get("cards").and_then(Value::as_object).unwrap_or(&vide);
    let mut resultat = Map::new();
    for ligne in LIGNES {
        let choix = donne.get(ligne).map_or_else(|| "auto".to_string(), texte_js);
        let valable = ["auto", "all", "cpu"].contains(&choix.as_str()) || identifiant_de_carte(&choix);
        resultat.insert(ligne.into(), json!(if valable { choix } else { "auto".into() }));
    }
    let mut cartes = Map::new();
    for ligne in LIGNES {
        let id = resultat[ligne].as_str().unwrap_or("auto").to_string();
        if ["auto", "all", "cpu"].contains(&id.as_str()) || cartes.contains_key(&id) {
            continue;
        }
        let carte = connues.get(&id).filter(|carte| carte.is_object());
        let nom = carte
            .and_then(|carte| carte.get("name"))
            .and_then(Value::as_str)
            .map(|nom| nom.trim_matches(espace))
            .filter(|nom| !nom.is_empty())
            .map_or_else(|| "Carte graphique".to_string(), |nom| debut(nom, 80).to_string());
        let memoire = nombre(carte.and_then(|carte| carte.get("memory")));
        let memoire = if memoire.is_finite() && memoire > 0.0 {
            nombre_js(memoire)
        } else {
            json!(0)
        };
        cartes.insert(id, json!({ "name": nom, "memory": memoire }));
    }
    resultat.insert("cards".into(), Value::Object(cartes));
    Value::Object(resultat)
}

/// Les derniers modèles de chat utilisés, du plus récent au plus ancien : un local par son profil
/// (`{kind: "local", id, name, note}`), un distant par sa connexion et son modèle (`{kind: "remote", id, model, name,
/// note}`). Ceux qui n'ont pas cette forme sont laissés, un même modèle n'y est qu'une fois.
pub fn recents(valeur: &Value) -> Value {
    let texte = |objet: &Map<String, Value>, cle: &str, max: usize| -> Option<String> {
        let lu = objet.get(cle)?.as_str()?.trim_matches(espace);
        (!lu.is_empty()).then(|| debut(lu, max).to_string())
    };
    let mut gardes: Vec<Value> = Vec::new();
    for entree in valeur.as_array().map(Vec::as_slice).unwrap_or_default() {
        let Some(objet) = entree.as_object() else { continue };
        let genre = objet.get("kind").and_then(Value::as_str);
        let (Some(id), Some(nom)) = (texte(objet, "id", 200), texte(objet, "name", 200)) else {
            continue;
        };
        let mut garde = Map::new();
        match genre {
            Some("local") => {
                garde.insert("kind".into(), json!("local"));
                garde.insert("id".into(), json!(id));
            }
            Some("remote") => {
                let Some(modele) = texte(objet, "model", 300) else {
                    continue;
                };
                garde.insert("kind".into(), json!("remote"));
                garde.insert("id".into(), json!(id));
                garde.insert("model".into(), json!(modele));
            }
            Some(_) | None => continue,
        }
        garde.insert("name".into(), json!(nom));
        garde.insert("note".into(), json!(texte(objet, "note", 80).unwrap_or_default()));
        let meme = |autre: &Value| {
            autre["kind"] == garde["kind"] && autre["id"] == garde["id"] && autre.get("model") == garde.get("model")
        };
        if gardes.iter().any(meme) {
            continue;
        }
        gardes.push(Value::Object(garde));
        if gardes.len() == RECENTS_MAX {
            break;
        }
    }
    Value::Array(gardes)
}

/// Les préférences relues d'un fichier enregistré : ce qui est valable, le reste par défaut.
pub fn relire(enregistrees: Option<&Value>) -> Value {
    let mut preferences = Map::new();
    preferences.insert("saveHistory".into(), json!(true));
    let Some(enregistrees) = enregistrees.and_then(Value::as_object) else {
        return Value::Object(preferences);
    };
    if let Some(garder) = enregistrees.get("saveHistory").and_then(Value::as_bool) {
        preferences.insert("saveHistory".into(), json!(garder));
    }
    if let Some(retenir) = enregistrees.get("memory").and_then(Value::as_bool) {
        preferences.insert("memory".into(), json!(retenir));
    }
    if let Some(piece) = enregistrees.get("room").and_then(Value::as_object) {
        preferences.insert("room".into(), salle(piece));
    }
    if let Some(watermark) = enregistrees
        .get("watermark")
        .and_then(Value::as_str)
        .filter(|watermark| WATERMARKS.contains(watermark))
    {
        preferences.insert("watermark".into(), json!(watermark));
    }
    if let Some(choix) = enregistrees.get("gpus") {
        preferences.insert("gpus".into(), cartes(choix));
    }
    if let Some(liste) = enregistrees.get("recentModels") {
        preferences.insert("recentModels".into(), recents(liste));
    }
    Value::Object(preferences)
}

/// Les préférences changées par `/api/preferences` : `{...actuelles, ...demande}`, la demande vérifiée.
pub fn changer(actuelles: &Value, demande: &Map<String, Value>) -> Result<Value, Probleme> {
    if demande.is_empty() || demande.keys().any(|cle| !CLES.contains(&cle.as_str())) {
        return Err(Probleme::new(Code::PreferencesInvalides));
    }
    let mut verifiee = demande.clone();
    if let Some(choix) = demande.get("gpus") {
        if !choix.is_object() {
            return Err(Probleme::new(Code::CartesInvalides));
        }
        verifiee.insert("gpus".into(), cartes(choix));
    }
    if let Some(liste) = demande.get("recentModels") {
        if !liste.is_array() {
            return Err(Probleme::new(Code::PreferencesInvalides));
        }
        verifiee.insert("recentModels".into(), recents(liste));
    }
    if demande.get("saveHistory").is_some_and(|garder| !garder.is_boolean()) {
        return Err(Probleme::new(Code::ChoixHistoriqueInvalide));
    }
    if demande.get("memory").is_some_and(|retenir| !retenir.is_boolean()) {
        return Err(Probleme::new(Code::PreferencesInvalides));
    }
    if let Some(piece) = demande.get("room") {
        let Some(piece) = piece.as_object() else {
            return Err(Probleme::new(Code::ReglagesInterfaceInvalides));
        };
        verifiee.insert("room".into(), salle(piece));
    }
    if demande.get("watermark").is_some_and(|watermark| {
        !watermark
            .as_str()
            .is_some_and(|watermark| WATERMARKS.contains(&watermark))
    }) {
        return Err(Probleme::new(Code::WatermarkInvalide));
    }
    let mut suivantes = actuelles.as_object().cloned().unwrap_or_default();
    for (cle, valeur) in verifiee {
        suivantes.insert(cle, valeur);
    }
    Ok(Value::Object(suivantes))
}

/// Si l'historique est gardé.
pub fn garde_l_historique(preferences: &Value) -> bool {
    preferences.get("saveHistory").and_then(Value::as_bool).unwrap_or(true)
}

/// Si Axolithe se souvient d'une conversation à l'autre : oui tant que l'utilisateur ne l'a pas éteint, et jamais sans
/// l'historique.
pub fn se_souvient(preferences: &Value) -> bool {
    garde_l_historique(preferences) && preferences.get("memory").and_then(Value::as_bool).unwrap_or(true)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_salle_garde_ce_qui_est_valable_le_reste_par_defaut() {
        let lue = salle(
            json!({"room": "nuit", "grain": "film", "dose": 33, "filters": ["centre", "x"], "motion": "fige"})
                .as_object()
                .unwrap(),
        );
        assert_eq!(
            lue,
            json!({"room": "nuit", "lighting": "essence", "light": "plusieurs", "grain": "poudre", "dose": 35, "motion": "fige", "filters": ["centre"], "fond": 2})
        );
        assert_eq!(salle(&Map::new())["dose"], json!(70));
        assert_eq!(salle(json!({"dose": 300}).as_object().unwrap())["dose"], json!(100));
    }

    #[test]
    fn les_reglages_de_depart_d_avant_l_essence_prennent_les_nouveaux_un_choix_est_garde() {
        let lue = |enregistree: Value| {
            let lue = salle(enregistree.as_object().unwrap());
            (lue["lighting"].clone(), lue["dose"].clone())
        };
        assert_eq!(
            lue(json!({"lighting": "prise", "dose": 40})),
            (json!("essence"), json!(70))
        );
        assert_eq!(
            lue(json!({"lighting": "irisee", "dose": 55})),
            (json!("irisee"), json!(55))
        );
        assert_eq!(
            lue(json!({"lighting": "prise", "dose": 40, "fond": 2})),
            (json!("prise"), json!(40))
        );
    }

    #[test]
    fn les_cartes_gardent_les_choix_valables_et_le_nom_des_cartes_choisies() {
        let choix = cartes(
            // « Dictée » n'a plus de ligne : son ancien choix s'en va.
            &json!({"llm": "GPU-abc", "generation": "../x", "dictation": "GPU-def", "cards": {"GPU-abc": {"name": "  RTX  ", "memory": "12"}}}),
        );
        assert_eq!(
            choix,
            json!({"generation": "auto", "llm": "GPU-abc", "cards": {"GPU-abc": {"name": "RTX", "memory": 12}}})
        );
    }

    #[test]
    fn une_preference_inconnue_ou_mal_formee_est_refusee() {
        let actuelles = json!({"saveHistory": true});
        assert_eq!(
            changer(&actuelles, &Map::new()).unwrap_err().code,
            Code::PreferencesInvalides
        );
        let refus = |demande: Value| changer(&actuelles, demande.as_object().unwrap()).unwrap_err().code;
        assert_eq!(refus(json!({"theme": "jour"})), Code::PreferencesInvalides);
        assert_eq!(refus(json!({"saveHistory": "non"})), Code::ChoixHistoriqueInvalide);
        assert_eq!(refus(json!({"gpus": []})), Code::CartesInvalides);
        assert_eq!(refus(json!({"room": "nuit"})), Code::ReglagesInterfaceInvalides);
        assert_eq!(refus(json!({"watermark": "autre"})), Code::WatermarkInvalide);
        assert_eq!(refus(json!({"setup": "done"})), Code::PreferencesInvalides);
        let suivantes = changer(
            &actuelles,
            json!({"saveHistory": false, "watermark": "aucun"}).as_object().unwrap(),
        )
        .unwrap();
        assert_eq!(suivantes, json!({"saveHistory": false, "watermark": "aucun"}));
        assert!(!garde_l_historique(&suivantes));
    }

    #[test]
    fn les_derniers_modeles_utilises_gardent_leur_forme_et_cinq_au_plus() {
        let actuelles = json!({"saveHistory": true});
        let demande = json!({"recentModels": [
            {"kind": "remote", "id": "c1", "model": "claude-sonnet-5-5", "name": "Claude Sonnet 5.5", "note": "Claude", "plus": 1},
            {"kind": "local", "id": "p1", "name": "  DeepSeek 9B  ", "note": "Q6_K"},
            {"kind": "local", "id": "p1", "name": "Le même", "note": ""},
            {"kind": "remote", "id": "c1", "name": "Sans modèle"},
            {"kind": "cloud", "id": "x", "name": "Inconnu"},
            {"kind": "local", "name": "Sans id"},
            "non",
            {"kind": "local", "id": "p2", "name": "MiMo 9B"},
            {"kind": "local", "id": "p3", "name": "Qwen3.6 27B", "note": "Q4_K_M"},
            {"kind": "local", "id": "p4", "name": "NemoChonk", "note": "IQ3_XXS"},
            {"kind": "local", "id": "p5", "name": "De trop"},
        ]});
        let suivantes = changer(&actuelles, demande.as_object().unwrap()).unwrap();
        assert_eq!(
            suivantes["recentModels"],
            json!([
                {"kind": "remote", "id": "c1", "model": "claude-sonnet-5-5", "name": "Claude Sonnet 5.5", "note": "Claude"},
                {"kind": "local", "id": "p1", "name": "DeepSeek 9B", "note": "Q6_K"},
                {"kind": "local", "id": "p2", "name": "MiMo 9B", "note": ""},
                {"kind": "local", "id": "p3", "name": "Qwen3.6 27B", "note": "Q4_K_M"},
                {"kind": "local", "id": "p4", "name": "NemoChonk", "note": "IQ3_XXS"},
            ])
        );
        // Relues telles quelles ; autre chose qu'une liste est refusé.
        assert_eq!(relire(Some(&suivantes))["recentModels"], suivantes["recentModels"]);
        assert_eq!(
            changer(&actuelles, json!({"recentModels": "p1"}).as_object().unwrap())
                .unwrap_err()
                .code,
            Code::PreferencesInvalides
        );
    }

    #[test]
    fn des_preferences_illisibles_reviennent_par_defaut() {
        assert_eq!(relire(None), json!({"saveHistory": true}));
        assert_eq!(
            relire(Some(&json!({"theme": "jour", "saveHistory": false, "setup": "done"}))),
            json!({"saveHistory": false})
        );
    }

    #[test]
    fn la_memoire_est_allumee_tant_qu_on_ne_l_eteint_pas_et_jamais_sans_l_historique() {
        let neuves = relire(None);
        assert!(se_souvient(&neuves));
        let eteinte = changer(&neuves, json!({"memory": false}).as_object().unwrap()).unwrap();
        assert!(!se_souvient(&relire(Some(&eteinte))));
        let sans_historique = changer(&neuves, json!({"saveHistory": false}).as_object().unwrap()).unwrap();
        assert!(!se_souvient(&sans_historique));
        assert!(changer(&neuves, json!({"memory": "non"}).as_object().unwrap()).is_err());
    }
}
