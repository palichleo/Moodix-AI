//! Le directeur des modèles (lib/model-director.mjs) et ce que Moodix AI lit de la table (`adaptTools` de
//! lib/model-prompt.mjs) : la page Modèles lit la table (`table_de_la_page`), Moodix AI reçoit ses outils adaptés
//! (`adapter`), chaque demande de création passe par `diriger` avant d'être routée. Des fonctions pures : l'état
//! (les entrées de la table, les choix, les défauts) est lu par l'appelant ; « rien de choisi et aucun compte qui
//! crée » (`#idle`) se décide chez lui, qui n'appelle alors ni `adapter` ni `diriger`.

use serde_json::{Map, Value, json};

use crate::catalogue::{Clips, schema_de_role, tache_capable};
use crate::choix::Choix;
use crate::film::mots_du_clip;
use crate::garde::{Donnees, autres, donnees_du_role, note_detour, note_personne, verifier};
use crate::table::{ROLE_ENGLISH, USAGES, defaut_implicite, dit_de, mot_du_role};
use crate::textes::taches;
use crate::valeur::{champ, defini, liste, texte, vaut, vrai};
use moodix_core::{Code, Probleme};

/// L'usage d'une demande, d'après son verbe et ce qu'elle donne (`usageFor`).
pub fn usage_pour(verbe: &str, donnees: &Donnees) -> Option<&'static str> {
    let donne = |role: &str| !donnees_du_role(donnees, role).is_empty();
    match verbe {
        "create_image" => Some(if donne("source") || donne("reference") {
            "image_edit"
        } else {
            "image"
        }),
        "create_video" => Some(if donne("start_image") { "animate" } else { "video" }),
        "create_audio" => None,
        autre => USAGES.iter().find(|usage| usage.verb == autre).map(|usage| usage.id),
    }
}

/// Le nom par lequel un modèle CLOUD se passe dans `workflow` : « Nom (CLOUD) » quand un modèle local porte le
/// même (`cloudCallName`).
pub fn nom_d_appel_cloud(entree: &Value, entrees: &[Value]) -> String {
    let nom = crate::valeur::dit(champ(Some(entree), "name"));
    let pris = entrees
        .iter()
        .any(|autre| vaut(Some(autre), "where", "local") && texte(Some(autre), "name") == Some(nom.as_str()));
    if pris { format!("{nom} (CLOUD)") } else { nom }
}

/// Ce que devient une demande (`steer`).
#[derive(Debug, Clone, PartialEq)]
pub enum Dirige {
    /// Un workflow local à prendre (ou les arguments tels quels, avec une note).
    Local {
        arguments: Map<String, Value>,
        notes: Vec<String>,
    },
    /// Une proposition CLOUD.
    Cloud {
        entree: Value,
        arguments: Map<String, Value>,
        notes: Vec<String>,
    },
}

fn trouver<'a>(entrees: &'a [Value], id: Option<&Value>) -> Option<&'a Value> {
    let id = id?;
    entrees.iter().find(|entree| champ(Some(entree), "id") == Some(id))
}

/// `steer({ verb, args, byHand, mediaOf })`, l'état lu : `entrees`, `defauts` (`{usage: {id, explicit, lost?}}`).
/// Rien : rien ne change. Une erreur : aucun modèle prêt ne fait ce qui est demandé (`nobodyNote`).
pub fn diriger(
    entrees: &[Value],
    defauts: &Map<String, Value>,
    verbe: &str,
    arguments: &Map<String, Value>,
    a_la_main: bool,
    donnees: &Donnees,
) -> Result<Option<Dirige>, Probleme> {
    if !taches().contains_key(verbe) || arguments.contains_key("reuse_output") {
        return Ok(None);
    }
    let dit = arguments.get("workflow").and_then(Value::as_str);
    let nomme = dit.and_then(|dit| {
        entrees
            .iter()
            .find(|e| {
                vaut(Some(e), "where", "local")
                    && (texte(Some(e), "id") == Some(dit) || texte(Some(e), "name") == Some(dit))
            })
            .or_else(|| {
                entrees.iter().find(|e| {
                    vaut(Some(e), "where", "cloud")
                        && (a_la_main || vrai(champ(Some(e), "offered")))
                        && (nom_d_appel_cloud(e, entrees) == dit || texte(Some(e), "id") == Some(dit))
                })
            })
    });
    if nomme.is_some_and(|n| vaut(Some(n), "where", "local")) || (dit.is_some() && nomme.is_none()) {
        return Ok(None);
    }
    let usage = usage_pour(verbe, donnees);
    let defaut = usage.and_then(|usage| defauts.get(usage));
    let pris = if !a_la_main && vrai(champ(defaut, "explicit")) {
        trouver(entrees, champ(defaut, "id"))
    } else {
        None
    };
    let main = vrai(champ(taches().get(verbe), "hand"));
    let choisi = nomme.or(pris.filter(|p| vrai(champ(Some(p), "offered")) || main));
    let perdu = if nomme.is_none() && !a_la_main {
        trouver(entrees, champ(defaut, "lost"))
    } else {
        None
    };
    let mut reste = arguments.clone();
    reste.shift_remove("workflow");
    let Some(choisi) = choisi else {
        if let Some(perdu) = perdu.filter(|p| vaut(Some(p), "where", "cloud")) {
            let raison = texte(Some(perdu), "reason")
                .filter(|r| !r.is_empty())
                .unwrap_or("compte coupé");
            let note = format!(
                "{} (CLOUD), choisi par défaut, n’est pas disponible : {raison}.",
                crate::valeur::dit(champ(Some(perdu), "name"))
            );
            return Ok(Some(Dirige::Local {
                arguments: arguments.clone(),
                notes: vec![note],
            }));
        }
        if a_la_main || !entrees.iter().any(|e| vaut(Some(e), "where", "cloud")) {
            return Ok(None);
        }
        let locales = entrees.iter().filter(|e| {
            vaut(Some(e), "where", "local")
                && vrai(champ(Some(e), "offered"))
                && vrai(champ(champ(Some(e), "uses"), verbe))
        });
        if locales.into_iter().any(|e| verifier(e, verbe, donnees).ok) {
            return Ok(None);
        }
        let nuages: Vec<&Value> = autres(entrees, verbe, donnees, &[], None)
            .into_iter()
            .filter(|e| vaut(Some(e), "where", "cloud"))
            .collect();
        let Some(premier) = nuages.first() else { return Ok(None) };
        let note = format!(
            "Aucun modèle de cet ordinateur ne le fait : la proposition passe par {} (CLOUD).",
            crate::valeur::dit(champ(Some(premier), "name"))
        );
        return Ok(Some(Dirige::Cloud {
            entree: (*premier).clone(),
            arguments: reste,
            notes: vec![note],
        }));
    };
    let vers = |entree: &Value, notes: Vec<String>| {
        if vaut(Some(entree), "where", "cloud") {
            Dirige::Cloud {
                entree: entree.clone(),
                arguments: reste.clone(),
                notes,
            }
        } else {
            let mut arguments = reste.clone();
            arguments.insert(
                "workflow".into(),
                champ(Some(entree), "id").cloned().unwrap_or(Value::Null),
            );
            Dirige::Local { arguments, notes }
        }
    };
    let refus = verifier(choisi, verbe, donnees);
    if refus.ok {
        return Ok(Some(vers(choisi, Vec::new())));
    }
    let premier = usage.and_then(|usage| defaut_implicite(usage, entrees));
    let exclus = [texte(Some(choisi), "id").unwrap_or_default()];
    let suivants = autres(entrees, verbe, donnees, &exclus, premier.as_deref());
    let Some(autre) = suivants.first() else {
        return Err(Probleme::new(Code::AgentPersonne).avec("note", note_personne(&refus)));
    };
    Ok(Some(vers(autre, vec![note_detour(&refus, autre)])))
}

/// Le modèle LOCAL choisi par défaut, par verbe du Studio (`firsts`) : celui qu'il a en main en s'ouvrant.
pub fn premiers(entrees: &[Value], defauts: &Map<String, Value>) -> Map<String, Value> {
    let mut resultat = Map::new();
    for verbe in taches().keys() {
        let usage = USAGES
            .iter()
            .find(|u| u.verb == verbe && u.role.is_none() && vrai(champ(defauts.get(u.id), "explicit")));
        let entree = usage.and_then(|u| trouver(entrees, champ(defauts.get(u.id), "id")));
        if let Some(entree) = entree.filter(|e| vaut(Some(e), "where", "local")) {
            resultat.insert(verbe.clone(), champ(Some(entree), "id").cloned().unwrap_or(Value::Null));
        }
    }
    resultat
}

/// La page Modèles : une ligne par usage (PAR DÉFAUT, AUSSI), et chaque modèle avec ce qu'il prend (`table()`).
pub fn table_de_la_page(
    entrees: &[Value],
    choix: &Choix,
    defauts: &Map<String, Value>,
    cloud_actif: bool,
    lecture: bool,
) -> Value {
    let usages: Vec<Value> = USAGES
        .iter()
        .map(|usage| {
            let modeles: Vec<&Value> = entrees
                .iter()
                .filter(|e| crate::valeur::contient(champ(Some(e), "usages"), usage.id))
                .filter_map(|e| champ(Some(e), "id"))
                .collect();
            let defaut = defauts.get(usage.id).cloned().unwrap_or(Value::Null);
            let aussi: Vec<Value> = modeles
                .iter()
                .filter(|id| Some(**id) != champ(Some(&defaut), "id"))
                .map(|id| (*id).clone())
                .collect();
            let mut ligne = Map::new();
            ligne.insert("id".into(), json!(usage.id));
            ligne.insert("label".into(), json!(usage.label));
            ligne.insert("verb".into(), json!(usage.verb));
            ligne.insert(
                "hand".into(),
                json!(champ(taches().get(usage.verb), "hand") == Some(&Value::Bool(true))),
            );
            ligne.insert("default".into(), defaut);
            ligne.insert("also".into(), Value::Array(aussi));
            if modeles.is_empty() {
                ligne.insert("off".into(), json!("Aucun modèle ne le fait ici."));
            }
            Value::Object(ligne)
        })
        .collect();
    let modeles: Vec<Value> = entrees
        .iter()
        .map(|entree| {
            let mut objet = entree.as_object().cloned().unwrap_or_default();
            for cle in ["kindText", "chatFirst", "preference"] {
                objet.shift_remove(cle);
            }
            let id = texte(Some(entree), "id").unwrap_or_default();
            objet.insert("words".into(), choix.words.get(id).cloned().unwrap_or(Value::Null));
            let dits: Map<String, Value> = champ(Some(entree), "uses")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .map(|(verbe, _)| (verbe.clone(), dit_de(entree, verbe)))
                .collect();
            objet.insert("said".into(), Value::Object(dits));
            let pour: Vec<Value> = USAGES
                .iter()
                .filter(|usage| texte(defauts.get(usage.id), "id") == Some(id))
                .map(|usage| json!(usage.id))
                .collect();
            objet.insert("defaultFor".into(), Value::Array(pour));
            Value::Object(objet)
        })
        .collect();
    json!({"usages": usages, "models": modeles, "cloud": {"on": cloud_actif, "reading": lecture}})
}

// ——— Ce que Moodix AI lit de la table (lib/model-prompt.mjs) ———

fn usage_en_anglais(id: &str) -> &str {
    match id {
        "image" => "a new image from a description",
        "image_edit" => "changing an image",
        "video" => "a video from a description",
        "animate" => "animating an image",
        "extend" => "continuing a video",
        "replace" => "replacing a character",
        "music" => "music",
        "sound" => "sound effects",
        "upscale" => "upscaling",
        "interpolate" => "smoothing a video",
        autre => autre,
    }
}

/// `x.toFixed(chiffres)` de JavaScript : arrondi de la valeur exacte, une moitié vers le plus grand.
fn a_virgule_fixe(x: f64, chiffres: usize) -> String {
    let exact = format!("{:.*}", chiffres + 40, x.abs());
    let (entiers, decimales) = exact.split_once('.').unwrap_or((&exact, ""));
    let mut tous: Vec<u8> = entiers
        .bytes()
        .chain(decimales.bytes().take(chiffres))
        .map(|o| o - b'0')
        .collect();
    let reste = &decimales[chiffres.min(decimales.len())..];
    if reste.starts_with(|c: char| c >= '5') {
        let mut rang = tous.len();
        loop {
            if rang == 0 {
                tous.insert(0, 1);
                break;
            }
            rang -= 1;
            if tous[rang] == 9 {
                tous[rang] = 0;
            } else {
                tous[rang] += 1;
                break;
            }
        }
    }
    let texte: String = tous.iter().map(|c| char::from(b'0' + c)).collect();
    let coupe = texte.len() - chiffres;
    let corps = if chiffres == 0 {
        texte
    } else {
        format!("{}.{}", &texte[..coupe], &texte[coupe..])
    };
    if x < 0.0 && corps.bytes().any(|o| o != b'0' && o != b'.') {
        format!("-{corps}")
    } else {
        corps
    }
}

/// Un prix en dollars (`usd`).
fn dollars(valeur: Option<f64>) -> String {
    match valeur.filter(|v| v.is_finite()) {
        Some(v) => format!("{} $", a_virgule_fixe(v, if v < 0.1 { 3 } else { 2 })),
        None => String::new(),
    }
}

/// Ce qu'un modèle prend et ne prend pas pour un verbe, en anglais (`canSay`).
pub fn peut_dire(entree: &Value, verbe: &str) -> String {
    let Some(usage) = champ(champ(Some(entree), "uses"), verbe).filter(|u| vrai(Some(u))) else {
        return String::new();
    };
    let mut prend = Vec::new();
    let mut refuse = Vec::new();
    for (role, spec) in champ(taches().get(verbe), "roles")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        if vrai(champ(Some(spec), "hand")) {
            continue;
        }
        let compte = champ(champ(Some(usage), "roles"), role)
            .and_then(Value::as_f64)
            .unwrap_or(0.0);
        let mots = mot_du_role(&ROLE_ENGLISH, role).unwrap_or(role);
        if compte != 0.0 {
            prend.push(if vrai(champ(Some(spec), "many")) && compte > 1.0 {
                format!("{mots} (up to {})", crate::json::nombre_js(compte))
            } else {
                mots.to_string()
            });
        } else {
            refuse.push(mots.to_string());
        }
    }
    let video = crate::valeur::contient(
        champ(champ(champ(taches().get(verbe), "roles"), "source"), "media"),
        "video",
    );
    if vaut(Some(entree), "where", "cloud")
        && champ(champ(Some(usage), "fromComputer"), "video") == Some(&Value::Bool(false))
        && video
    {
        refuse.push("a video from this computer".into());
    }
    if champ(Some(entree), "realPeople") == Some(&Value::Bool(false)) {
        refuse.push("photos of real people".into());
    }
    let groupes: Vec<Vec<&str>> = liste(Some(usage), "apart")
        .iter()
        .map(|g| {
            g.as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
        })
        .filter(|g| g.iter().any(|role| vrai(champ(champ(Some(usage), "roles"), role))))
        .collect();
    let mut parties = vec![if prend.is_empty() {
        "takes the prompt only".to_string()
    } else {
        format!("takes {}", prend.join(", "))
    }];
    if !refuse.is_empty() {
        parties.push(format!("does not take {}", refuse.join(", ")));
    }
    if groupes.len() > 1 {
        let dits: Vec<String> = groupes
            .iter()
            .map(|g| {
                g.iter()
                    .map(|role| mot_du_role(&ROLE_ENGLISH, role).unwrap_or_default())
                    .collect::<Vec<_>>()
                    .join(" or ")
            })
            .collect();
        parties.push(format!("never {}", dits.join(" with ")));
    }
    if let Some(durees) = champ(Some(usage), "durations").filter(|d| vrai(Some(d))) {
        parties.push(format!(
            "{} to {} seconds",
            crate::valeur::dit(champ(Some(durees), "min")),
            crate::valeur::dit(champ(Some(durees), "max"))
        ));
    }
    parties.join("; ")
}

/// Comment un modèle CLOUD est dit : son nom, CLOUD, son prix, l'accord (`cloudLabel`).
fn etiquette_cloud(entree: &Value) -> String {
    let prix = champ(Some(entree), "priceFrom")
        .and_then(Value::as_f64)
        .filter(|p| p.is_finite());
    let depuis = prix.map_or(String::new(), |p| format!(", from {}", dollars(Some(p))));
    format!(
        "{} (CLOUD, paid{depuis}: the user agrees to its price before anything runs)",
        crate::valeur::dit(champ(Some(entree), "name"))
    )
}

/// La longueur d'un clip quand l'utilisateur a choisi le modèle par défaut d'une vidéo (`clipsWith`).
fn clips_avec(clips: &Clips, entree: &Value) -> Clips {
    let mut tous: Vec<(String, f64)> = vec![(clips.name.clone(), clips.longest)];
    tous.extend(clips.others.iter().cloned());
    let nom = crate::valeur::dit(champ(Some(entree), "name"));
    let sien = tous.iter().position(|(n, _)| *n == nom);
    let plus_long = sien.map(|rang| tous[rang].1).or_else(|| {
        champ(
            champ(champ(champ(Some(entree), "uses"), "create_video"), "durations"),
            "max",
        )
        .and_then(Value::as_f64)
    });
    match plus_long.filter(|p| *p != 0.0 && !p.is_nan()) {
        Some(longest) => Clips {
            name: nom,
            longest,
            others: tous
                .into_iter()
                .enumerate()
                .filter(|(rang, _)| Some(*rang) != sien)
                .map(|(_, autre)| autre)
                .collect(),
        },
        None => clips.clone(),
    }
}

/// Les lignes de la liste des modèles d'une description (`namesOf`).
fn lignes_des_noms(description: &str) -> Vec<&str> {
    let Some(debut) = description.find("\nWorkflows:\n") else {
        return Vec::new();
    };
    let fin = description[debut..].find("\nSources:").map(|f| debut + f);
    let partie = &description[debut + 12..fin.unwrap_or(description.len()).max(debut + 12)];
    partie.split('\n').filter(|ligne| ligne.starts_with("- ")).collect()
}

crate::motif!(defaut_de_modele, r"(?<![A-Za-z0-9_])(Modèle [^.:;]*?) par défaut,?", "");
crate::motif!(
    defaut_nomme,
    r"\s*:?\s*([^.:;]+?) est l[’'][^.:;]*? par défaut(?=\.)",
    ""
);
crate::motif!(pas_lettre, r"[^\p{L}\p{N}]+", "u");

/// Les lignes de la liste sans ce qui dit « par défaut » un modèle qui ne l'est pas (`withoutOtherDefaults`).
fn sans_autres_defauts(description: &str, entrees: &[Value], gardes: &[&Value]) -> String {
    let nu = |texte: &str| crate::motifs::remplacer_tout(pas_lettre(), &texte.to_lowercase(), "");
    let nomme = |sujet: &str, nom: &str| {
        let (s, n) = (nu(sujet), nu(nom));
        !s.is_empty() && (n.contains(&s) || s.contains(&n))
    };
    description
        .split('\n')
        .map(|ligne| {
            if !ligne.starts_with("- ") {
                return ligne.to_string();
            }
            let sien = entrees.iter().find(|e| {
                vaut(Some(e), "where", "local")
                    && (ligne.starts_with(&format!("- {}: ", crate::valeur::dit(champ(Some(e), "id"))))
                        || ligne.starts_with(&format!("- {}. ", crate::valeur::dit(champ(Some(e), "name")))))
            });
            let mut sortie = String::new();
            let mut fin = 0;
            for trouve in defaut_nomme().captures_iter(ligne).flatten() {
                let tout = trouve.get(0).map_or(0..0, |m| m.range());
                let sujet = trouve.get(1).map_or("", |m| m.as_str());
                sortie.push_str(&ligne[fin..tout.start]);
                if gardes
                    .iter()
                    .any(|e| nomme(sujet, &crate::valeur::dit(champ(Some(e), "name"))))
                {
                    sortie.push_str(&ligne[tout.clone()]);
                }
                fin = tout.end;
            }
            sortie.push_str(&ligne[fin..]);
            let est_garde = sien.is_some_and(|s| gardes.iter().any(|g| std::ptr::eq(*g, s)));
            if sien.is_some() && !est_garde {
                let mut remplace = String::new();
                let mut fin = 0;
                for trouve in defaut_de_modele().captures_iter(&sortie).flatten() {
                    let tout = trouve.get(0).map_or(0..0, |m| m.range());
                    remplace.push_str(&sortie[fin..tout.start]);
                    remplace.push_str(trouve.get(1).map_or("", |m| m.as_str()));
                    fin = tout.end;
                }
                remplace.push_str(&sortie[fin..]);
                remplace
            } else {
                sortie
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// L'outil d'un verbe que seuls des modèles CLOUD font (`buildTool`).
fn outil_cloud(verbe: &str, nuages: &[&Value], disponibles: Option<&Value>, capable: bool) -> Option<Value> {
    let tache = if capable {
        tache_capable(verbe)?
    } else {
        taches().get(verbe)?.clone()
    };
    let tache = Some(&tache);
    let mut proprietes = Map::new();
    let mut requis: Vec<Value> = Vec::new();
    if let Some(prompt) = defini(tache, "prompt").filter(|p| vrai(Some(p))) {
        proprietes.insert(
            "prompt".into(),
            json!({"type": "string", "minLength": 1, "maxLength": 8000, "description": prompt}),
        );
        requis.push(json!("prompt"));
    }
    for (role, spec) in champ(tache, "roles").and_then(Value::as_object).into_iter().flatten() {
        if vrai(champ(Some(spec), "hand")) {
            continue;
        }
        let capacite = nuages
            .iter()
            .map(|e| {
                champ(champ(champ(champ(Some(e), "uses"), verbe), "roles"), role)
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0)
            })
            .fold(0.0, f64::max);
        if capacite == 0.0 {
            continue;
        }
        let Some(schema) = schema_de_role(champ(Some(spec), "media").unwrap_or(&Value::Null), disponibles, capable)
        else {
            continue;
        };
        let description = champ(Some(spec), "description").cloned();
        let propriete = if vrai(champ(Some(spec), "many")) {
            let mut objet = Map::new();
            objet.insert("type".into(), json!("array"));
            objet.insert("items".into(), schema);
            objet.insert("maxItems".into(), crate::json::nombre(capacite));
            if let Some(d) = description {
                objet.insert("description".into(), d);
            }
            Value::Object(objet)
        } else {
            let mut objet = schema.as_object().cloned().unwrap_or_default();
            if let Some(d) = description {
                objet.insert("description".into(), d);
            }
            Value::Object(objet)
        };
        proprietes.insert(role.clone(), propriete);
    }
    let durees: Vec<&Value> = nuages
        .iter()
        .filter_map(|e| champ(champ(champ(Some(e), "uses"), verbe), "durations").filter(|d| vrai(Some(d))))
        .collect();
    let video = texte(tache, "output") == Some("video");
    if video && !durees.is_empty() {
        let bas = durees
            .iter()
            .filter_map(|d| champ(Some(d), "min").and_then(Value::as_f64))
            .fold(f64::INFINITY, f64::min);
        let haut = durees
            .iter()
            .filter_map(|d| champ(Some(d), "max").and_then(Value::as_f64))
            .fold(f64::NEG_INFINITY, f64::max);
        proprietes.insert(
            "duration".into(),
            json!({"type": ["number", "null"], "minimum": crate::json::nombre(bas), "maximum": crate::json::nombre(haut), "description": "Clip length in seconds, when the user gave one; null when they gave none."}),
        );
        requis.push(json!("duration"));
    }
    let mut formats: Vec<Value> = Vec::new();
    for entree in nuages {
        for format in liste(champ(champ(Some(entree), "uses"), verbe), "formats") {
            if !formats.contains(format) {
                formats.push(format.clone());
            }
        }
    }
    if !formats.is_empty() {
        proprietes.insert(
            "format".into(),
            json!({"type": "string", "enum": formats, "description": "Picture format, only when the user asks for one (\"vertical\" is 9:16, \"paysage\" 16:9)."}),
        );
    }
    if video {
        proprietes.insert(
            "intention".into(),
            json!({"type": "string", "minLength": 1, "maxLength": 2000, "description": "One or two sentences in the user’s language, shown on the card of the proposal: what it will be."}),
        );
        requis.push(json!("intention"));
    }
    for (cle, spec) in champ(tache, "arguments")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        proprietes.insert(cle.clone(), spec.clone());
    }
    let sources = if capable {
        "\nSources: {\"take\": n} the take « PRISE n » of the project; {\"ref\": n} the reference #refN of the project; {\"image\": n} the n-th image the user attached in this conversation (0 = first)."
    } else {
        ""
    };
    Some(json!({
        "type": "function",
        "function": {
            "name": verbe,
            "description": format!("{} {}{sources}", crate::valeur::dit(champ(tache, "summary")), crate::valeur::dit(champ(tache, "guidance"))),
            "parameters": {"type": "object", "properties": proprietes, "required": requis, "additionalProperties": false},
        },
    }))
}

/// Un modèle en ligne, prêt et proposé, crée à la place de cet ordinateur.
pub fn cree_en_ligne(entrees: &[Value]) -> bool {
    entrees
        .iter()
        .any(|e| vaut(Some(e), "where", "cloud") && vrai(champ(Some(e), "offered")) && vrai(champ(Some(e), "ready")))
}

/// Les outils tels que Moodix AI les reçoit, d'après la table (`adaptTools`) : changés en place, la longueur d'un
/// clip avec eux. `entrees` : la table, mots de l'utilisateur appliqués ; `defauts` : `{usage: {id, explicit}}`.
pub fn adapter(
    outils: &mut Vec<Value>,
    clips: &mut Option<Clips>,
    entrees: &[Value],
    defauts: &Map<String, Value>,
    mots: &Map<String, Value>,
    disponibles: Option<&Value>,
    capable: bool,
) {
    let par_id = |id: Option<&Value>| trouver(entrees, id);
    let nuage: Vec<&Value> = entrees
        .iter()
        .filter(|e| vaut(Some(e), "where", "cloud") && vrai(champ(Some(e), "offered")) && vrai(champ(Some(e), "ready")))
        .collect();
    for (verbe, tache) in taches() {
        if vrai(champ(Some(tache), "hand")) {
            continue;
        }
        let nuages: Vec<&Value> = nuage
            .iter()
            .copied()
            .filter(|e| vrai(champ(champ(Some(e), "uses"), verbe)))
            .collect();
        let usages: Vec<&crate::table::Usage> = USAGES.iter().filter(|u| u.verb == verbe).collect();
        let choisis: Vec<&&crate::table::Usage> = usages
            .iter()
            .filter(|u| {
                let defaut = defauts.get(u.id);
                vrai(champ(defaut, "explicit"))
                    && par_id(champ(defaut, "id")).is_some_and(|e| vrai(champ(Some(e), "offered")))
            })
            .collect();
        let rang = outils
            .iter()
            .position(|o| texte(champ(Some(o), "function"), "name") == Some(verbe.as_str()));
        let reecrit = rang.is_some_and(|rang| {
            let description = texte(champ(Some(&outils[rang]), "function"), "description").unwrap_or_default();
            lignes_des_noms(description).iter().any(|ligne| {
                entrees.iter().any(|e| {
                    vaut(Some(e), "where", "local")
                        && texte(Some(e), "id").is_some_and(|id| mots.contains_key(id))
                        && ligne.contains(&format!("{}. ", crate::valeur::dit(champ(Some(e), "name"))))
                })
            })
        });
        if nuages.is_empty() && choisis.is_empty() && !reecrit {
            continue;
        }
        let rang = match rang {
            Some(rang) => rang,
            None => {
                if nuages.is_empty() {
                    continue;
                }
                let Some(outil) = outil_cloud(verbe, &nuages, disponibles, capable) else {
                    continue;
                };
                outils.push(outil);
                outils.len() - 1
            }
        };
        let Some(fonction) = outils[rang].get_mut("function").and_then(Value::as_object_mut) else {
            continue;
        };
        let mut description = fonction
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        for entree in entrees {
            let id = texte(Some(entree), "id").unwrap_or_default();
            let original = texte(Some(entree), "original").filter(|o| !o.is_empty());
            if vaut(Some(entree), "where", "local")
                && let (Some(mot), Some(original)) = (mots.get(id).and_then(Value::as_str), original)
            {
                let nom = crate::valeur::dit(champ(Some(entree), "name"));
                let avant = format!("{nom}. {original}");
                let apres = format!("{nom}. {mot}");
                description = description
                    .split('\n')
                    .map(|ligne| {
                        if ligne.starts_with("- ") && ligne.contains(&avant) {
                            ligne.replacen(&avant, &apres, 1)
                        } else {
                            ligne.to_string()
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
            }
        }
        if !choisis.is_empty() {
            let gardes: Vec<&Value> = usages
                .iter()
                .filter_map(|u| par_id(champ(defauts.get(u.id), "id")))
                .collect();
            description = sans_autres_defauts(&description, entrees, &gardes);
        }
        let lignes: Vec<String> = nuages
            .iter()
            .map(|e| {
                let id = texte(Some(e), "id").unwrap_or_default();
                let quand = mots.get(id).map_or_else(
                    || crate::valeur::dit(champ(Some(e), "description")),
                    |m| crate::valeur::dit(Some(m)),
                );
                format!("- {}. {quand} ({})", etiquette_cloud(e), peut_dire(e, verbe))
            })
            .collect();
        if !lignes.is_empty() {
            let a = description.find("\nSources:");
            let liste = format!(
                "{}{}",
                if description.contains("\nWorkflows:\n") {
                    "\n"
                } else {
                    "\nWorkflows:\n"
                },
                lignes.join("\n")
            );
            description = match a {
                None => format!("{description}{liste}"),
                Some(a) => format!("{}{liste}{}", &description[..a], &description[a..]),
            };
            let appeles: Vec<Value> = nuages.iter().map(|e| json!(nom_d_appel_cloud(e, entrees))).collect();
            let parametres = fonction.get_mut("parameters").and_then(Value::as_object_mut);
            if let Some(proprietes) = parametres
                .and_then(|p| p.get_mut("properties"))
                .and_then(Value::as_object_mut)
            {
                let enumere = proprietes
                    .get("workflow")
                    .and_then(|w| w.get("enum"))
                    .and_then(Value::as_array)
                    .cloned();
                match enumere {
                    Some(mut liste) => {
                        for appele in appeles {
                            if !liste.contains(&appele) {
                                liste.push(appele);
                            }
                        }
                        if let Some(workflow) = proprietes.get_mut("workflow").and_then(Value::as_object_mut) {
                            workflow.insert("enum".into(), Value::Array(liste));
                        }
                    }
                    None => {
                        let mut siens: Vec<Value> = lignes_des_noms(&description)
                            .iter()
                            .filter_map(|ligne| {
                                let local = entrees.iter().find(|e| {
                                    vaut(Some(e), "where", "local")
                                        && (ligne
                                            .starts_with(&format!("- {}: ", crate::valeur::dit(champ(Some(e), "id"))))
                                            || ligne.starts_with(&format!(
                                                "- {}. ",
                                                crate::valeur::dit(champ(Some(e), "name"))
                                            )))
                                })?;
                                let id = crate::valeur::dit(champ(Some(local), "id"));
                                Some(if ligne.starts_with(&format!("- {id}: ")) {
                                    json!(id)
                                } else {
                                    champ(Some(local), "name").cloned().unwrap_or(Value::Null)
                                })
                            })
                            .collect();
                        siens.extend(appeles);
                        proprietes.insert(
                            "workflow".into(),
                            json!({"type": "string", "enum": siens, "description": "Only when the user names one of the workflows listed above. Omit it otherwise: the application uses the default one, or the one that takes what you pass."}),
                        );
                    }
                }
            }
        }
        let dits: Vec<String> = choisis
            .iter()
            .filter_map(|u| {
                let entree = par_id(champ(defauts.get(u.id), "id"))?;
                let qui = if vaut(Some(entree), "where", "cloud") {
                    etiquette_cloud(entree)
                } else {
                    crate::valeur::dit(champ(Some(entree), "name"))
                };
                let plus = if vaut(Some(entree), "where", "local")
                    && vrai(champ(champ(champ(Some(entree), "uses"), verbe), "durations"))
                {
                    " Another length asked is made at the nearest length it allows."
                } else {
                    ""
                };
                Some(format!(
                    "Default for {}: {qui}; it {}.{plus}",
                    usage_en_anglais(u.id),
                    peut_dire(entree, verbe)
                ))
            })
            .collect();
        if choisis.iter().any(|u| u.id == "video")
            && let Some(anciens) = clips.clone()
            && let Some(entree) = par_id(champ(defauts.get("video"), "id"))
        {
            let nouveaux = clips_avec(&anciens, entree);
            if let Some(duree) = fonction
                .get_mut("parameters")
                .and_then(|p| p.get_mut("properties"))
                .and_then(|p| p.get_mut("duration"))
                .and_then(Value::as_object_mut)
                && let Some(texte) = duree.get("description").and_then(Value::as_str).map(str::to_string)
            {
                duree.insert(
                    "description".into(),
                    json!(texte.replacen(&mots_du_clip(&anciens), &mots_du_clip(&nouveaux), 1)),
                );
            }
            *clips = Some(nouveaux);
        }
        if !dits.is_empty() {
            let bloc = format!("\n{}", dits.join("\n"));
            description = match description.find("\nWorkflows:\n") {
                None => format!("{description}{bloc}"),
                Some(a) => format!("{}{bloc}{}", &description[..a], &description[a..]),
            };
        }
        fonction.insert("description".into(), json!(description));
    }
}

/// Le modèle par défaut choisi pour l'usage d'un appel, à la place d'un workflow que l'utilisateur n'a pas nommé
/// (`withChosenDefault` de lib/unnamed-workflow.mjs), sans le test des mots de l'utilisateur, que fait l'appelant
/// (`moodix_create::modele_nomme::nomme`, avec `noms_d_appel`). Rien : l'appel reste tel quel.
pub fn defaut_choisi(
    arguments: &Map<String, Value>,
    verbe: &str,
    entrees: &[Value],
    defauts: &Map<String, Value>,
) -> Option<DefautChoisi> {
    let dit = arguments.get("workflow").and_then(Value::as_str)?;
    let passe = entrees
        .iter()
        .find(|e| {
            vaut(Some(e), "where", "local")
                && (texte(Some(e), "id") == Some(dit) || texte(Some(e), "name") == Some(dit))
        })
        .or_else(|| {
            entrees.iter().find(|e| {
                vaut(Some(e), "where", "cloud")
                    && (texte(Some(e), "id") == Some(dit) || nom_d_appel_cloud(e, entrees) == dit)
            })
        })?;
    if !vrai(champ(champ(Some(passe), "uses"), verbe)) {
        return None;
    }
    let donnees: Vec<(String, Vec<Map<String, Value>>)> = champ(taches().get(verbe), "roles")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter_map(|(role, _)| {
            let valeur = arguments.get(role)?;
            let liste: Vec<&Value> = match valeur {
                Value::Array(l) => l.iter().collect(),
                autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => {
                    vec![autre]
                }
            };
            let sources: Vec<Map<String, Value>> = liste
                .iter()
                .filter(|v| v.is_object() || v.is_array())
                .map(|_| Map::new())
                .collect();
            (!sources.is_empty()).then(|| (role.clone(), sources))
        })
        .collect();
    let usage = if verbe == "create_audio" {
        let sortes: Vec<&crate::table::Usage> = USAGES
            .iter()
            .filter(|u| u.verb == verbe && crate::valeur::contient(champ(Some(passe), "usages"), u.id))
            .collect();
        if sortes.len() == 1 { Some(sortes[0].id) } else { None }
    } else {
        usage_pour(verbe, &donnees)
    };
    let choisi = usage.and_then(|u| defauts.get(u));
    let entree = if vrai(champ(choisi, "explicit")) {
        trouver(entrees, champ(choisi, "id"))
    } else {
        None
    }?;
    if champ(Some(entree), "id") == champ(Some(passe), "id") {
        return None;
    }
    let mut reste = arguments.clone();
    reste.shift_remove("workflow");
    if verbe == "create_audio" {
        let nom = if vaut(Some(entree), "where", "cloud") {
            json!(nom_d_appel_cloud(entree, entrees))
        } else {
            champ(Some(entree), "id").cloned().unwrap_or(Value::Null)
        };
        reste.insert("workflow".into(), nom);
    }
    Some(DefautChoisi {
        arguments: reste,
        noms: noms_d_appel(passe),
    })
}

/// Ce que `defaut_choisi` propose, et les noms du modèle passé que les messages de l'utilisateur peuvent dire.
#[derive(Debug, Clone, PartialEq)]
pub struct DefautChoisi {
    pub arguments: Map<String, Value>,
    pub noms: Vec<String>,
}

/// Les noms par lesquels l'utilisateur appelle un modèle (`calledBy`) : ce qui est entre parenthèses dans son nom,
/// sinon son nom sans « Upscale », « Musique »…, et sa famille.
pub fn noms_d_appel(entree: &Value) -> Vec<String> {
    let nom = crate::valeur::dit(champ(Some(entree), "name"));
    let entre = nom
        .find('(')
        .and_then(|a| nom[a + 1..].find(')').map(|b| nom[a + 1..a + 1 + b].to_string()))
        .filter(|t| !t.is_empty());
    let premier = entre.unwrap_or_else(|| crate::motifs::remplacer_tout(generique(), &nom, ""));
    vec![premier, texte(Some(entree), "family").unwrap_or_default().to_string()]
}

crate::motif!(generique, r"^(?:upscale|musique|bruitages|interpoler)\s+", "i");

/// L'état de la table tel que le directeur le lit (`state()`) : les entrées (mots de l'utilisateur appliqués, prix
/// lus par l'appelant), les choix, et le défaut de chaque usage qui en découle.
#[derive(Debug, Clone, Default)]
pub struct Etat {
    pub entrees: Vec<Value>,
    pub choix: Choix,
    pub defauts: Map<String, Value>,
}

impl Etat {
    /// `entrees` : celles de la table (`table::entrees_de_la_table`), passées par `appliquer_mots` puis par les prix
    /// du cloud ; les défauts se lisent ensuite (`defaultsOf`).
    pub fn nouveau(entrees: Vec<Value>, choix: Choix) -> Etat {
        let defauts = crate::table::defauts(&entrees, &choix);
        Etat {
            entrees,
            choix,
            defauts,
        }
    }
}

/// « Quand il le choisit » réécrit : la description que Moodix AI lit d'un modèle (`state()`).
pub fn appliquer_mots(entrees: &mut [Value], choix: &Choix) {
    for entree in entrees {
        let id = texte(Some(entree), "id").unwrap_or_default().to_string();
        if let (Some(mots), Some(objet)) = (choix.mots_de(&id).map(str::to_string), entree.as_object_mut()) {
            objet.insert("description".into(), json!(mots));
        }
    }
}
