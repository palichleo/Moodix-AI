//! Les usages de la table des modèles et les mots des rôles (les constantes de lib/model-table.mjs). Le reste de la
//! table (ses entrées, les choix, le garde-fou, le directeur) n'est pas encore porté : voir rust/PORTAGE.md.

/// Une chose qu'Axolithe sait faire, avec le verbe qui la fait et l'entrée qu'il faut savoir prendre.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Usage {
    pub id: &'static str,
    pub verb: &'static str,
    pub role: Option<&'static str>,
    pub from_text: bool,
    pub label: &'static str,
}

const fn usage(
    id: &'static str,
    verb: &'static str,
    role: Option<&'static str>,
    from_text: bool,
    label: &'static str,
) -> Usage {
    Usage {
        id,
        verb,
        role,
        from_text,
        label,
    }
}

/// `USAGES`, dans leur ordre. `music` et `sound` se distinguent par ce que leur modèle dit faire (`kind`).
pub const USAGES: [Usage; 12] = [
    usage("image", "create_image", None, true, "Créer une image"),
    usage(
        "image_edit",
        "create_image",
        Some("source"),
        false,
        "Retoucher une image",
    ),
    usage("video", "create_video", None, true, "Créer une vidéo"),
    usage(
        "animate",
        "create_video",
        Some("start_image"),
        false,
        "Animer une image",
    ),
    usage("extend", "extend_video", None, false, "Prolonger une vidéo"),
    usage("replace", "replace_character", None, false, "Remplacer un personnage"),
    usage("camera", "refilm_video", None, false, "Changer d’angle"),
    usage("music", "create_audio", None, false, "Musique"),
    usage("sound", "create_audio", None, false, "Bruitages"),
    usage("object", "create_object", None, false, "Objet 3D"),
    usage("upscale", "upscale", None, false, "Agrandir"),
    usage("interpolate", "interpolate", None, false, "Interpoler"),
];

/// `usageOf`.
pub fn usage_de(id: &str) -> Option<&'static Usage> {
    USAGES.iter().find(|usage| usage.id == id)
}

/// Le nom en français d'un rôle, pour l'utilisateur (`ROLE_WORDS`).
pub const ROLE_WORDS: [(&str, &str); 5] = [
    ("source", "une image ou une vidéo à reprendre"),
    ("start_image", "une image de début"),
    ("end_image", "une image de fin"),
    ("reference", "des sujets"),
    ("guide", "une vidéo guide"),
];

/// Les mêmes, dits au modèle de chat (`ROLE_ENGLISH`).
pub const ROLE_ENGLISH: [(&str, &str); 5] = [
    ("source", "a source"),
    ("start_image", "a start image"),
    ("end_image", "an end image"),
    ("reference", "reference images"),
    ("guide", "a guide video"),
];

/// Le mot d'un rôle dans une des deux listes.
pub fn mot_du_role(liste: &[(&'static str, &'static str)], role: &str) -> Option<&'static str> {
    liste.iter().find(|(sien, _)| *sien == role).map(|(_, mot)| *mot)
}

// ——— La table des modèles (lib/model-table.mjs) : une entrée par modèle local ou CLOUD, en JSON ———

use serde_json::{Map, Value, json};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::catalogue::{Catalogue, FORMATS};
use crate::textes::taches;
use crate::valeur::{champ, contient, defini, liste, texte, vaut, vrai};
use axolithe_core::Probleme;

/// Ce qu'un modèle de musique ou de bruitages dit être (`kind` de `USAGES`), cherché sans casse (ASCII).
fn sorte_dite(usage: &str, dit: &str) -> bool {
    let bas = dit.to_ascii_lowercase();
    let mots: &[&str] = match usage {
        "music" => &["music", "musique", "song", "chanson"],
        "sound" => &["sound", "bruit", "effect", "ambien"],
        _ => &[],
    };
    mots.iter().any(|mot| bas.contains(mot))
}

fn a_une_sorte(usage: &Usage) -> bool {
    matches!(usage.id, "music" | "sound")
}

crate::motif!(fabricant, r"^[^:]{1,40}:\s*", "");
crate::motif!(decimale, r"(\d)\.(\d)", "");

/// Le nom d'un modèle cloud sans « ByteDance: » (`cloudName`).
pub fn nom_cloud(nom: &str) -> String {
    let sans = crate::motifs::remplacer_tout(fabricant(), nom, "");
    let net = axolithe_store::js::sans_espaces_autour(&sans);
    if net.is_empty() {
        nom.to_string()
    } else {
        net.to_string()
    }
}

/// L'identifiant d'un modèle cloud, le même par tous les comptes (`cloudId`).
pub fn id_cloud(nom: &str) -> String {
    let simple = crate::motifs::remplacer_tout(fabricant(), nom, "");
    let mut avec_tirets = String::new();
    let mut fin = 0;
    for trouve in decimale().captures_iter(&simple).flatten() {
        let tout = trouve.get(0).map_or(0..0, |m| m.range());
        avec_tirets.push_str(&simple[fin..tout.start]);
        avec_tirets.push_str(&format!(
            "{}-{}",
            trouve.get(1).map_or("", |m| m.as_str()),
            trouve.get(2).map_or("", |m| m.as_str())
        ));
        fin = tout.end;
    }
    avec_tirets.push_str(&simple[fin..]);
    let bas: String = avec_tirets
        .to_lowercase()
        .nfkd()
        .filter(|c| !is_combining_mark(*c))
        .collect();
    let mut tirets = String::new();
    for c in bas.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            tirets.push(c);
        } else if !tirets.ends_with('-') {
            tirets.push('-');
        }
    }
    let net = tirets.trim_matches('-');
    let coupe = axolithe_store::texte::debut(net, 80).trim_end_matches('-');
    if coupe.is_empty() {
        format!("cloud:{}", axolithe_store::medias::modele_en_nom(&simple))
    } else {
        format!("cloud:{coupe}")
    }
}

fn dixieme(valeur: Option<f64>) -> Value {
    valeur.filter(|v| v.is_finite()).map_or(Value::Null, |v| {
        crate::json::nombre(axolithe_store::js::arrondi(v * 10.0) / 10.0)
    })
}

/// Ce qu'un workflow local prend pour un verbe (`localUse`).
fn usage_local(catalogue: &Catalogue<'_>, workflow: &Value, verbe: &str) -> Result<Value, Probleme> {
    let manifeste = crate::politiques::famille(catalogue.familles, workflow);
    let tache = taches().get(verbe);
    let mut roles: Map<String, Value> = Map::new();
    let mut medias: Vec<(String, Vec<Value>)> = Vec::new();
    for place in catalogue.places_du_verbe(workflow, verbe) {
        let role = champ(
            champ(manifeste, "roles"),
            texte(Some(place), "role").unwrap_or_default(),
        );
        let Some(comme) = texte(role, "as").filter(|c| !c.is_empty()) else {
            continue;
        };
        if vrai(champ(champ(champ(tache, "roles"), comme), "hand")) {
            continue;
        }
        let compte = roles.get(comme).and_then(Value::as_i64).unwrap_or(0) + 1;
        roles.insert(comme.to_string(), json!(compte));
        let media = champ(role, "media").cloned().unwrap_or(Value::Null);
        match medias.iter_mut().find(|(r, _)| r == comme) {
            Some((_, sortes)) if !sortes.contains(&media) => sortes.push(media),
            Some(_) => {}
            None => medias.push((comme.to_string(), vec![media])),
        }
    }
    let mut besoins: Vec<String> = champ(tache, "roles")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, spec)| vrai(champ(Some(spec), "required")))
        .map(|(role, _)| role.clone())
        .collect();
    for place in liste(Some(workflow), "references")
        .iter()
        .filter(|p| vrai(champ(Some(p), "required")))
    {
        if let Some(comme) = texte(
            champ(
                champ(manifeste, "roles"),
                texte(Some(place), "role").unwrap_or_default(),
            ),
            "as",
        ) {
            besoins.push(comme.to_string());
        }
    }
    let mut uniques: Vec<String> = Vec::new();
    for besoin in besoins.into_iter().filter(|b| !b.is_empty()) {
        if !uniques.contains(&besoin) {
            uniques.push(besoin);
        }
    }
    let ensemble: Vec<Value> = liste(manifeste, "exclusive")
        .iter()
        .map(|groupe| {
            Value::Array(
                groupe
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|role| role.as_str().is_some_and(|r| vrai(roles.get(r))))
                    .cloned()
                    .collect(),
            )
        })
        .filter(|groupe| groupe.as_array().is_some_and(|g| !g.is_empty()))
        .collect();
    let longueurs = if vaut(Some(workflow), "mediaType", "video") {
        catalogue.longueurs(workflow, verbe)
    } else {
        None
    };
    let secondes = longueurs.as_ref().map(|(s, _)| s.clone()).unwrap_or_default();
    let durees = if secondes.is_empty() {
        Value::Null
    } else {
        json!({
            "min": dixieme(secondes.first().copied()),
            "max": dixieme(secondes.last().copied()),
            "standard": dixieme(longueurs.as_ref().and_then(|(_, standard)| *standard)),
        })
    };
    let formats = if vaut(Some(workflow), "mediaType", "video") && Catalogue::dimensionne(workflow) {
        json!(FORMATS)
    } else {
        Value::Null
    };
    Ok(json!({
        "roles": roles,
        "media": medias.into_iter().map(|(r, s)| (r, Value::Array(s))).collect::<Map<String, Value>>(),
        "apart": if ensemble.len() > 1 { Value::Array(ensemble) } else { json!([]) },
        "needs": uniques,
        "fromComputer": {"video": true, "audio": true},
        "durations": durees,
        "formats": formats,
    }))
}

/// Les usages qu'une entrée sert, d'après ce qu'elle prend par verbe (`usagesOf`).
pub fn usages_de(entree: &Value) -> Vec<Value> {
    USAGES
        .iter()
        .filter(|usage| {
            let Some(sien) = champ(champ(Some(entree), "uses"), usage.verb).filter(|u| vrai(Some(u))) else {
                return false;
            };
            if let Some(role) = usage.role
                && !vrai(champ(champ(Some(sien), "roles"), role))
            {
                return false;
            }
            if usage.from_text && !liste(Some(sien), "needs").is_empty() {
                return false;
            }
            if a_une_sorte(usage) {
                let dit = crate::valeur::dit(defini(Some(entree), "kindText"));
                let dit = if defini(Some(entree), "kindText").is_none() {
                    String::new()
                } else {
                    dit
                };
                let premier = dit.split([':', ',', '.']).next().unwrap_or_default();
                let sortes: Vec<&Usage> = USAGES
                    .iter()
                    .filter(|u| a_une_sorte(u) && u.verb == usage.verb && sorte_dite(u.id, premier))
                    .collect();
                return if sortes.is_empty() {
                    vaut(Some(entree), "where", "cloud")
                } else {
                    sortes.iter().any(|u| u.id == usage.id)
                };
            }
            true
        })
        .map(|usage| json!(usage.id))
        .collect()
}

/// Les entrées locales : un workflow, une entrée (`localEntries`).
pub fn entrees_locales(catalogue: &Catalogue<'_>) -> Result<Vec<Value>, Probleme> {
    let mut entrees = Vec::new();
    for workflow in catalogue.workflows {
        let Some(manifeste) = crate::politiques::famille(catalogue.familles, workflow) else {
            continue;
        };
        if vrai(champ(Some(workflow), "importDraft")) {
            continue;
        }
        let mut usages = Map::new();
        for verbe in taches().keys() {
            if catalogue.sert(workflow, verbe) {
                usages.insert(verbe.clone(), usage_local(catalogue, workflow, verbe)?);
            }
        }
        if usages.is_empty() {
            continue;
        }
        let pret = champ(Some(workflow), "ready") == Some(&Value::Bool(true));
        let description = defini(Some(workflow), "description").cloned().unwrap_or(json!(""));
        let original = defini(champ(Some(workflow), "base"), "description")
            .or_else(|| defini(Some(workflow), "description"))
            .cloned()
            .unwrap_or(json!(""));
        let raison = if pret {
            json!("")
        } else {
            champ(Some(workflow), "unavailableReason")
                .filter(|r| vrai(Some(r)))
                .cloned()
                .unwrap_or(json!(""))
        };
        let mut entree = json!({
            "id": champ(Some(workflow), "id"),
            "name": champ(Some(workflow), "name"),
            "where": "local",
            "family": champ(Some(workflow), "pipeline"),
            "media": champ(Some(workflow), "mediaType"),
            "description": description,
            "original": original,
            "ready": pret,
            "reason": raison,
            "offered": champ(Some(workflow), "enabled") != Some(&Value::Bool(false)),
            "builtin": champ(Some(workflow), "builtin") == Some(&Value::Bool(true)),
            "uses": usages,
            "kindText": defini(Some(manifeste), "chooseFor").cloned().unwrap_or(json!("")),
            "chatFirst": defini(Some(manifeste), "chatFirst").cloned().unwrap_or(json!([])),
            "preference": defini(Some(manifeste), "preference").cloned().unwrap_or(json!(0)),
            "realPeople": true,
            "sound": null,
            "limits": [],
        });
        let sert = usages_de(&entree);
        if let Some(objet) = entree.as_object_mut() {
            objet.insert("usages".into(), Value::Array(sert));
        }
        entrees.push(entree);
    }
    Ok(entrees)
}

/// Ce que deux comptes d'un même modèle prennent tous les deux (`narrower`).
fn plus_etroit(a: &Value, b: &Value) -> Value {
    let mut roles = Map::new();
    for (role, compte) in champ(Some(a), "roles").and_then(Value::as_object).into_iter().flatten() {
        if let Some(autre) = champ(champ(Some(b), "roles"), role).filter(|c| vrai(Some(c))) {
            let (x, y) = (compte.as_f64().unwrap_or(f64::NAN), autre.as_f64().unwrap_or(f64::NAN));
            roles.insert(role.clone(), crate::json::nombre(x.min(y)));
        }
    }
    let tous_deux = |x: Option<&Value>, y: Option<&Value>| -> Value {
        let (x, y) = (x.filter(|v| vrai(Some(v))), y.filter(|v| vrai(Some(v))));
        match (x, y) {
            (Some(x), Some(y)) => Value::Array(
                x.as_array()
                    .into_iter()
                    .flatten()
                    .filter(|item| y.as_array().is_some_and(|l| l.contains(item)))
                    .cloned()
                    .collect(),
            ),
            _ => defini(x.map(|_| a).and(x).map(|_| a), "")
                .cloned()
                .or_else(|| x.or(y).cloned())
                .unwrap_or(Value::Null),
        }
    };
    let medias: Map<String, Value> = roles
        .keys()
        .map(|role| {
            let mis = tous_deux(
                champ(champ(Some(a), "media"), role),
                champ(champ(Some(b), "media"), role),
            );
            (role.clone(), if mis.is_null() { json!([]) } else { mis })
        })
        .collect();
    let mut ensembles: Vec<Value> = Vec::new();
    for groupe in liste(Some(a), "apart").iter().chain(liste(Some(b), "apart")) {
        let joint = crate::valeur::dit(Some(groupe));
        if !ensembles.iter().any(|autre| crate::valeur::dit(Some(autre)) == joint) {
            ensembles.push(groupe.clone());
        }
    }
    let mut besoins: Vec<Value> = Vec::new();
    for besoin in liste(Some(a), "needs").iter().chain(liste(Some(b), "needs")) {
        if !besoins.contains(besoin) {
            besoins.push(besoin.clone());
        }
    }
    let (da, db) = (
        champ(Some(a), "durations").filter(|d| vrai(Some(d))),
        champ(Some(b), "durations").filter(|d| vrai(Some(d))),
    );
    let durees = match (da, db) {
        (Some(da), Some(db)) => {
            let n = |d: &Value, k: &str| champ(Some(d), k).and_then(Value::as_f64).unwrap_or(f64::NAN);
            let mut d = json!({"min": crate::json::nombre(n(da, "min").max(n(db, "min"))), "max": crate::json::nombre(n(da, "max").min(n(db, "max")))});
            if vrai(champ(Some(da), "list"))
                && vrai(champ(Some(db), "list"))
                && let Some(objet) = d.as_object_mut()
            {
                objet.insert(
                    "list".into(),
                    tous_deux(champ(Some(da), "list"), champ(Some(db), "list")),
                );
            }
            d
        }
        _ => defini(Some(a), "durations")
            .or_else(|| defini(Some(b), "durations"))
            .cloned()
            .unwrap_or(Value::Null),
    };
    let depuis = |sorte: &str| {
        vrai(champ(champ(Some(a), "fromComputer"), sorte)) && vrai(champ(champ(Some(b), "fromComputer"), sorte))
    };
    json!({
        "roles": roles,
        "media": medias,
        "apart": ensembles,
        "needs": besoins,
        "fromComputer": {"video": depuis("video"), "audio": depuis("audio")},
        "durations": durees,
        "formats": tous_deux(champ(Some(a), "formats"), champ(Some(b), "formats")),
    })
}

/// Les entrées cloud (`cloudEntries`) : un même modèle par deux comptes réuni en une entrée. `ajoutes` : les modèles
/// ajoutés par l'utilisateur, seuls à entrer (rien : tous) ; `offerts` : `{id: proposé à Axolithe}`.
pub fn entrees_cloud(modeles: &[Value], ajoutes: Option<&[String]>, offerts: &Map<String, Value>) -> Vec<Value> {
    let mut entrees: Vec<Value> = Vec::new();
    for modele in modeles {
        let nom = crate::valeur::dit(champ(Some(modele), "name"));
        let nom = if champ(Some(modele), "name").is_none_or(Value::is_null) {
            String::new()
        } else {
            nom
        };
        let id = id_cloud(&nom);
        if ajoutes.is_some_and(|liste| !liste.contains(&id)) {
            continue;
        }
        let mut route = json!({
            "account": champ(Some(modele), "account"),
            "providerModel": champ(Some(modele), "providerModel"),
            "price": defini(Some(modele), "price").cloned().unwrap_or(Value::Null),
        });
        if vrai(champ(Some(modele), "unread"))
            && let Some(objet) = route.as_object_mut()
        {
            objet.insert("unread".into(), json!(true));
        }
        let limites: Vec<Value> = liste(Some(modele), "limits").to_vec();
        if let Some(trouvee) = entrees.iter_mut().find(|e| texte(Some(e), "id") == Some(id.as_str())) {
            let Some(objet) = trouvee.as_object_mut() else { continue };
            if let Some(Value::Array(routes)) = objet.get_mut("routes") {
                routes.push(route);
            }
            let usages = objet
                .get("uses")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let mut nouveaux = Map::new();
            for (verbe, sien) in usages {
                if let Some(autre) = champ(champ(Some(modele), "uses"), &verbe).filter(|u| vrai(Some(u))) {
                    nouveaux.insert(verbe, plus_etroit(&sien, autre));
                }
            }
            objet.insert("uses".into(), Value::Object(nouveaux));
            let mut toutes = objet
                .get("limits")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            for limite in limites {
                if !toutes.contains(&limite) {
                    toutes.push(limite);
                }
            }
            objet.insert("limits".into(), Value::Array(toutes));
            if champ(Some(modele), "realPeople") == Some(&Value::Bool(false)) {
                objet.insert("realPeople".into(), json!(false));
            }
            continue;
        }
        let description = defini(Some(modele), "description").cloned().unwrap_or(json!(""));
        let mut uniques: Vec<Value> = Vec::new();
        for limite in limites {
            if !uniques.contains(&limite) {
                uniques.push(limite);
            }
        }
        entrees.push(json!({
            "id": id,
            "name": nom_cloud(&nom),
            "where": "cloud",
            "maker": defini(Some(modele), "maker").cloned().unwrap_or(json!("")),
            "media": champ(Some(modele), "media"),
            "description": description,
            "original": description,
            "ready": true,
            "reason": "",
            "offered": offerts.get(&id) != Some(&Value::Bool(false)),
            "uses": champ(Some(modele), "uses"),
            "kindText": description,
            "realPeople": defini(Some(modele), "realPeople").cloned().unwrap_or(Value::Null),
            "sound": defini(Some(modele), "sound").cloned().unwrap_or(Value::Null),
            "limits": uniques,
            "routes": [route],
        }));
    }
    for entree in &mut entrees {
        let sert = usages_de(entree);
        if let Some(objet) = entree.as_object_mut() {
            objet.insert("usages".into(), Value::Array(sert));
        }
    }
    entrees.retain(|e| !liste(Some(e), "usages").is_empty());
    entrees
}

/// Les entrées de la table (`modelTable(...).entries`) : les locales, puis les cloud.
pub fn entrees_de_la_table(
    catalogue: &Catalogue<'_>,
    modeles_cloud: &[Value],
    ajoutes: Option<&[String]>,
    offerts: &Map<String, Value>,
) -> Result<Vec<Value>, Probleme> {
    let mut entrees = entrees_locales(catalogue)?;
    entrees.extend(entrees_cloud(modeles_cloud, ajoutes, offerts));
    Ok(entrees)
}

/// Ce qu'un modèle prend pour un verbe, en phrases de la page (`saidOf`) ; `null` s'il ne le fait pas.
pub fn dit_de(entree: &Value, verbe: &str) -> Value {
    let Some(sien) = champ(champ(Some(entree), "uses"), verbe).filter(|u| vrai(Some(u))) else {
        return Value::Null;
    };
    let mot = |role: &str| mot_du_role(&ROLE_WORDS, role).unwrap_or(role).to_string();
    let mut prend: Vec<String> = Vec::new();
    let mut refuse: Vec<String> = Vec::new();
    let roles = champ(taches().get(verbe), "roles");
    for (role, spec) in roles.and_then(Value::as_object).into_iter().flatten() {
        if vrai(champ(Some(spec), "hand")) {
            continue;
        }
        let compte = champ(champ(Some(sien), "roles"), role)
            .and_then(Value::as_f64)
            .unwrap_or(0.0);
        if compte != 0.0 {
            prend.push(if vrai(champ(Some(spec), "many")) && compte > 1.0 {
                format!("{} ({} au plus)", mot(role), crate::json::nombre_js(compte))
            } else {
                mot(role)
            });
        } else {
            refuse.push(mot(role));
        }
    }
    if vaut(Some(entree), "where", "cloud") {
        if vrai(champ(champ(Some(sien), "roles"), "source"))
            && champ(champ(Some(sien), "fromComputer"), "video") == Some(&Value::Bool(false))
            && contient(champ(champ(roles, "source"), "media"), "video")
        {
            refuse.push("une vidéo de cet ordinateur".into());
        }
        if champ(Some(entree), "realPeople") == Some(&Value::Bool(false)) {
            refuse.push("les photos de vraies personnes".into());
        }
    }
    let ensembles = liste(Some(sien), "apart");
    if ensembles.len() > 1 {
        refuse.push(
            ensembles
                .iter()
                .map(|g| {
                    g.as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(mot)
                        .collect::<Vec<_>>()
                        .join(" ou ")
                })
                .collect::<Vec<_>>()
                .join(" avec "),
        );
    }
    let mut dit = Map::new();
    dit.insert("takes".into(), json!(prend));
    dit.insert("refuses".into(), json!(refuse));
    if let Some(d) = champ(Some(sien), "durations") {
        dit.insert("durations".into(), d.clone());
    }
    if let Some(f) = champ(Some(sien), "formats") {
        dit.insert("formats".into(), f.clone());
    }
    Value::Object(dit)
}

/// Comment Axolithe choisit quand rien n'est nommé (`implicitDefault`) : le modèle qui mène le verbe dans le chat,
/// un prêt avant un à télécharger, la préférence de sa famille, un livré ; sans modèle local, le premier CLOUD.
pub fn defaut_implicite(usage: &str, entrees: &[Value]) -> Option<String> {
    let spec = usage_de(usage)?;
    let mut locales: Vec<&Value> = entrees
        .iter()
        .filter(|e| {
            vaut(Some(e), "where", "local")
                && contient(champ(Some(e), "usages"), usage)
                && vrai(champ(Some(e), "offered"))
        })
        .collect();
    let rang = |e: &Value| {
        [
            f64::from(u8::from(contient(champ(Some(e), "chatFirst"), spec.verb))),
            f64::from(u8::from(vrai(champ(Some(e), "ready")))),
            defini(Some(e), "preference").and_then(Value::as_f64).unwrap_or(0.0),
            f64::from(u8::from(vrai(champ(Some(e), "builtin")))),
        ]
    };
    locales.sort_by(|a, b| {
        let (x, y) = (rang(a), rang(b));
        match x.iter().zip(y.iter()).find(|(u, v)| u != v) {
            Some((u, v)) => v.partial_cmp(u).unwrap_or(std::cmp::Ordering::Equal),
            None => axolithe_models::bibliotheque::comparer_noms(
                texte(Some(a), "id").unwrap_or_default(),
                texte(Some(b), "id").unwrap_or_default(),
            ),
        }
    });
    let premier = locales.first().copied().or_else(|| {
        entrees.iter().find(|e| {
            vaut(Some(e), "where", "cloud")
                && vrai(champ(Some(e), "offered"))
                && contient(champ(Some(e), "usages"), usage)
        })
    });
    premier.and_then(|e| texte(Some(e), "id")).map(str::to_string)
}

/// Le modèle par défaut de chaque usage, `{usage: {id, explicit, lost?}}` (`defaultsOf`).
pub fn defauts(entrees: &[Value], choix: &crate::choix::Choix) -> Map<String, Value> {
    let mut resultat = Map::new();
    for usage in &USAGES {
        let demande = choix.defaults.get(usage.id).and_then(Value::as_str);
        let entree = demande.and_then(|id| entrees.iter().find(|e| texte(Some(e), "id") == Some(id)));
        let valide = entree.filter(|e| {
            contient(champ(Some(e), "usages"), usage.id)
                && (vaut(Some(e), "where", "local") || vrai(champ(Some(e), "ready")))
        });
        let implicite = defaut_implicite(usage.id, entrees);
        let valeur = match valide {
            Some(e) if texte(Some(e), "id") != implicite.as_deref() => {
                json!({"id": champ(Some(e), "id"), "explicit": true})
            }
            _ => {
                let mut objet = Map::new();
                objet.insert("id".into(), implicite.map_or(Value::Null, Value::String));
                objet.insert("explicit".into(), json!(false));
                if let Some(demande) = demande.filter(|_| valide.is_none()) {
                    objet.insert("lost".into(), json!(demande));
                }
                Value::Object(objet)
            }
        };
        resultat.insert(usage.id.into(), valeur);
    }
    resultat
}
