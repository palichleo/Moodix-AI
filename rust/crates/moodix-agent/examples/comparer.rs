//! Le côté Rust de rust/outils/comparer-agent.mjs : lit des cas (JSON, sur l'entrée), rend pour chacun le texte que
//! moodix-agent produit (JSON, sur la sortie). Le script fait produire le même texte à l'ancien code et compare.
//!
//!   comparer <dossier des familles> < cas.json > sorties.json

use std::io::Read;

use moodix_agent::avis::{Avis, avis_demandes, outil_avis};
use moodix_agent::catalogue::Catalogue;
use moodix_agent::choix::Choix;
use moodix_agent::corps::{self, Connexion, Contexte};
use moodix_agent::formulation::Formulation;
use moodix_agent::json::{ecrire, lire, nombre_js};
use moodix_agent::valeur::{champ, entier, texte};
use moodix_agent::{citees, directeur, film, images, remarques, suite, table, transcription};
use serde_json::{Map, Value, json};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let familles = std::env::args().nth(1).ok_or("dossier des familles attendu")?;
    let familles = moodix_models::familles::lire(std::path::Path::new(&familles)).map_err(|e| e.texte())?;
    let mut entree = String::new();
    std::io::stdin().read_to_string(&mut entree)?;
    let cas: Vec<Value> = serde_json::from_str(&entree)?;
    let sorties: Vec<Value> = cas.iter().map(|un| Value::String(un_cas(un, &familles))).collect();
    // Écrit avec le même écrivain que le texte envoyé : le script relit ces textes tels quels.
    println!("{}", ecrire(&Value::Array(sorties)));
    Ok(())
}

fn un_cas(cas: &Value, familles: &moodix_models::familles::Familles) -> String {
    let genre = texte(Some(cas), "genre").unwrap_or_default();
    match genre {
        "nombre" => nombre_js(cas["x"].as_f64().unwrap_or(f64::NAN)),
        "json" => {
            lire(texte(Some(cas), "texte").unwrap_or_default()).map_or_else(|| "ILLISIBLE".into(), |v| ecrire(&v))
        }
        "phrase" => phrase(cas),
        "definitions" => {
            let workflows = cas["workflows"].as_array().cloned().unwrap_or_default();
            let catalogue = Catalogue {
                workflows: &workflows,
                familles,
            };
            let formulation = if cas["wording"] == "capable" {
                Formulation::Capable
            } else {
                Formulation::Rails
            };
            let faites = catalogue.definitions(champ(Some(cas), "available"), formulation);
            let clips = faites.clips.map_or(Value::Null, |c| {
                json!({"name": c.name, "longest": c.longest, "others": c.others.iter().map(|(n, l)| json!({"name": n, "longest": l})).collect::<Vec<_>>()})
            });
            ecrire(&json!({"tools": faites.outils, "clips": clips}))
        }
        "page" => {
            let messages = cas["messages"].as_array().cloned().unwrap_or_default();
            let fermes = transcription::appels_fermes(&messages);
            let propres = texte(Some(cas), "conversationInstructions");
            ecrire(&Value::Array(transcription::messages_de_la_page(
                &fermes,
                propres,
                cas["empty"] == true,
                texte(Some(cas), "global").unwrap_or_default(),
            )))
        }
        "serie" => {
            let contenus: Vec<String> = cas["contents"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|c| c.as_str().unwrap_or_default().to_string())
                .collect();
            transcription_serie(&contenus, cas)
        }
        "corps" => corps_entier(cas, familles),
        "directeur" => directeur_du_cas(cas, familles),
        autre => format!("genre inconnu : {autre}"),
    }
}

fn transcription_serie(contenus: &[String], cas: &Value) -> String {
    let total = cas["total"].as_u64().unwrap_or(0) as usize;
    moodix_agent::serie::contenu_de_serie(contenus, total, texte(Some(cas), "stopped").unwrap_or_default())
}

fn phrase(cas: &Value) -> String {
    let messages = cas["messages"].as_array().cloned().unwrap_or_default();
    let dernier = messages
        .last()
        .map(|m| film::mots_du_contenu(champ(Some(m), "content")))
        .unwrap_or_default();
    let appel = json!({"id": "call_1", "type": "function", "function": {"name": "extend_video", "arguments": "{\"prompt\":\"x\"}"}});
    let cites: Vec<Value> = citees::cites_dans(&dernier)
        .into_iter()
        .map(|c| json!({"kind": if c.genre == citees::Genre::Prise { "take" } else { "ref" }, "number": c.numero}))
        .collect();
    let film = film::demande_de_film("", &messages, false).map_or(Value::Null, |d| d.json(&Value::Null));
    ecrire(&json!({
        "marks": avis_demandes(&messages).iter().map(|a: &Avis| a.nom()).collect::<Vec<_>>(),
        "markTool": outil_avis(&messages, false, false).is_some(),
        "images": images::images_demandees(&messages),
        "reel": film::demande_de_bobine(&messages),
        "film": film,
        "suite": suite::suite_non_demandee(&messages, &appel),
        "cited": cites,
        "refs": moodix_store::references::cites::numeros_cites(&messages),
        "named": remarques::prises_nommees(&dernier).iter().map(|n| moodix_agent::json::nombre(*n)).collect::<Vec<_>>(),
        "takeTools": remarques::outils_des_prises(&messages, false, false).len(),
    }))
}

fn corps_entier(cas: &Value, familles: &moodix_models::familles::Familles) -> String {
    let demande = &cas["body"];
    let local = cas["local"] == true;
    let vision = cas["vision"] == true;
    let wording = if cas["wording"] == "capable" {
        Formulation::Capable
    } else {
        Formulation::Rails
    };
    let entree = if !local && !vision {
        corps::sans_images(demande)
    } else {
        demande.clone()
    };
    let mut charge = match corps::charge(&entree, vision, &cas["maxOutputTokens"], false) {
        Ok(charge) => charge,
        Err(probleme) => return format!("ERREUR {}", probleme.texte()),
    };
    let workflows = cas["workflows"].as_array().cloned().unwrap_or_default();
    let references: Vec<_> = cas["references"]
        .as_array()
        .into_iter()
        .flatten()
        .map(article_de)
        .collect();
    let creations = cas["runs"].as_array().cloned().unwrap_or_default();
    let prises = cas["takes"].as_array().cloned().unwrap_or_default();
    let ailleurs_donnes = cas["elsewhere"].clone();
    let ailleurs = move |manquants: &[Avis]| -> corps::Ailleurs {
        manquants
            .iter()
            .filter_map(|avis| {
                let lieux: Vec<(String, usize)> = ailleurs_donnes[avis.nom()]
                    .as_array()?
                    .iter()
                    .map(|l| {
                        (
                            texte(Some(l), "name").unwrap_or_default().to_string(),
                            l["count"].as_u64().unwrap_or(0) as usize,
                        )
                    })
                    .collect();
                Some((*avis, lieux))
            })
            .collect()
    };
    let etat = etat_du_cas(
        cas,
        &Catalogue {
            workflows: &workflows,
            familles,
        },
    );
    let contexte = Contexte {
        formulation: wording,
        vision,
        demande,
        references: &references,
        creations: &creations,
        prises: &prises,
        nom_du_projet: texte(Some(cas), "projectName").unwrap_or_default(),
        ailleurs: &ailleurs,
        catalogue: Catalogue {
            workflows: &workflows,
            familles,
        },
        creations_offertes: cas["enabled"] == true,
        sans_accord: cas["allowed"] == true,
        tours: entier(champ(Some(cas), "turns")).unwrap_or(0),
        tours_max: entier(champ(Some(cas), "maxIterations")).unwrap_or(0),
        lectures: entier(champ(Some(cas), "reads")).unwrap_or(0),
        table: etat.as_ref(),
    };
    let outils = corps::avec_outils(&mut charge, &contexte);
    let messages = demande["messages"].as_array().cloned().unwrap_or_default();
    let film_demande = if wording == Formulation::Rails
        && film::demande_de_bobine(&messages)
        && outils
            .definitions
            .iter()
            .any(|o| o["function"]["name"] == film::OUTIL_FILM)
    {
        let arguments = ecrire(
            &json!({"request": moodix_store::texte::debut(&film::dernier_demande(&messages), film::DEMANDE_MAX)}),
        );
        let appel = json!({"id": "call_film", "type": "function", "function": {"name": film::OUTIL_FILM, "arguments": arguments}});
        film::demande_de_film(&arguments, &messages, false).map_or_else(|p| json!(p.texte()), |d| d.json(&appel))
    } else {
        Value::Null
    };
    let envoye = match texte(Some(cas), "preset") {
        None => corps::corps_local(
            texte(Some(cas), "profile").and_then(moodix_models::profils::Architecture::depuis),
            moodix_models::reglages::Temperature::Auto,
            &charge,
        ),
        Some("chatgpt" | "claude") => charge.clone(),
        Some(preset) => {
            let connexion = Connexion {
                preset,
                model: texte(Some(cas), "model").unwrap_or_default(),
                effort: texte(Some(cas), "effort").unwrap_or_default(),
            };
            corps::corps_allege(
                &corps::corps_distant(&charge, &connexion, false),
                cas["level"].as_u64().unwrap_or(0) as u8,
            )
        }
    };
    ecrire(&json!({"sent": ecrire(&envoye), "film": film_demande}))
}

/// Une référence du cas, comme le store la donne (`uses`, `usedAt` à part).
fn article_de(item: &Value) -> moodix_store::references::Article {
    let mut montre = item.as_object().cloned().unwrap_or_default();
    let usages = montre.shift_remove("uses").and_then(|u| u.as_i64()).unwrap_or(0);
    let date = montre
        .shift_remove("usedAt")
        .and_then(|d| d.as_str().map(str::to_string))
        .unwrap_or_default();
    moodix_store::references::Article {
        montre,
        utilisations: usages,
        dernier_usage: date,
    }
}

/// L'état du directeur pour un cas (`state()`), ou rien quand rien n'est choisi et qu'aucun compte ne crée (`#idle`).
fn etat_du_cas(cas: &Value, catalogue: &Catalogue<'_>) -> Option<directeur::Etat> {
    let choix = Choix::lire(champ(Some(cas), "choices"));
    let cree = cas["creating"] == true;
    if choix.vides() && !cree {
        return None;
    }
    let nuages = cas["cloudModels"].as_array().cloned().unwrap_or_default();
    let mut entrees = table::entrees_de_la_table(catalogue, &nuages, Some(&choix.added), &choix.offered).ok()?;
    directeur::appliquer_mots(&mut entrees, &choix);
    // Les prix du faux service cloud du script : celui du premier compte, aucun quand son catalogue ne se lit pas.
    let illisible = cas["pricesFail"] == true;
    for entree in entrees.iter_mut().filter(|e| e["where"] == "cloud") {
        let prix = entree["routes"][0]["price"].as_f64().filter(|p| p.is_finite());
        let Some(objet) = entree.as_object_mut() else { continue };
        match (illisible, prix) {
            (false, Some(p)) => {
                objet.insert("priceFrom".into(), json!(p));
                objet.insert("priceLabel".into(), json!(format!("dès {}", nombre_js(p))));
            }
            (false, None) => {}
            (true, _) => {
                let sans = "Prix inconnu avant la création : jamais proposé";
                objet.insert("ready".into(), json!(false));
                objet.insert("reason".into(), json!(sans));
                objet.insert("priceFrom".into(), Value::Null);
                objet.insert("priceLabel".into(), json!(sans));
            }
        }
    }
    Some(directeur::Etat::nouveau(entrees, choix))
}

fn directeur_du_cas(cas: &Value, familles: &moodix_models::familles::Familles) -> String {
    let workflows = cas["workflows"].as_array().cloned().unwrap_or_default();
    let catalogue = Catalogue {
        workflows: &workflows,
        familles,
    };
    let choix = Choix::lire(champ(Some(cas), "choices"));
    let cree = cas["creating"] == true;
    let inactif = choix.vides() && !cree;
    let etat = etat_du_cas(cas, &catalogue);
    let tout = {
        // La table de la page se lit toujours, même sans choix.
        let mut entrees = table::entrees_de_la_table(
            &catalogue,
            &cas["cloudModels"].as_array().cloned().unwrap_or_default(),
            Some(&choix.added),
            &choix.offered,
        )
        .unwrap_or_default();
        directeur::appliquer_mots(&mut entrees, &choix);
        etat.clone()
            .unwrap_or_else(|| directeur::Etat::nouveau(entrees, choix.clone()))
    };
    let page = directeur::table_de_la_page(&tout.entrees, &tout.choix, &tout.defauts, cree, false);
    let premiers = if inactif {
        Map::new()
    } else {
        let locales = table::entrees_locales(&catalogue).unwrap_or_default();
        let defauts = table::defauts(&locales, &choix);
        directeur::premiers(&locales, &defauts)
    };
    let mut diriges = Vec::new();
    for demande in cas["demandes"].as_array().into_iter().flatten() {
        let verbe = demande["verb"].as_str().unwrap_or_default();
        let arguments = demande["args"].as_object().cloned().unwrap_or_default();
        let Some(etat) = etat.as_ref() else {
            diriges.push(Value::Null);
            continue;
        };
        let donnees = donnees_de(verbe, &arguments);
        diriges.push(
            match directeur::diriger(
                &etat.entrees,
                &etat.defauts,
                verbe,
                &arguments,
                demande["byHand"] == true,
                &donnees,
            ) {
                Ok(None) => Value::Null,
                Ok(Some(directeur::Dirige::Local { arguments, notes })) => json!({"args": arguments, "notes": notes}),
                Ok(Some(directeur::Dirige::Cloud {
                    entree,
                    arguments,
                    notes,
                })) => json!({"cloud": entree, "args": arguments, "notes": notes}),
                Err(probleme) => json!(format!("ERREUR {}", probleme.texte())),
            },
        );
    }
    let formulation = if cas["wording"] == "capable" {
        Formulation::Capable
    } else {
        Formulation::Rails
    };
    let mut faites = catalogue.definitions(champ(Some(cas), "available"), formulation);
    if let Some(etat) = etat.as_ref() {
        directeur::adapter(
            &mut faites.outils,
            &mut faites.clips,
            &etat.entrees,
            &etat.defauts,
            &etat.choix.words,
            champ(Some(cas), "available"),
            formulation == Formulation::Capable,
        );
    }
    let clips = faites.clips.map_or(Value::Null, |c| {
        json!({"name": c.name, "longest": c.longest, "others": c.others.iter().map(|(n, l)| json!({"name": n, "longest": l})).collect::<Vec<_>>()})
    });
    ecrire(&json!({"table": page, "firsts": premiers, "steers": diriges, "tools": faites.outils, "clips": clips}))
}

/// `givenOf(verb, args, mediaOf)`, le `mediaOf` du script : le `media` de la source, sinon une image.
fn donnees_de(verbe: &str, arguments: &Map<String, Value>) -> Vec<(String, Vec<Map<String, Value>>)> {
    let mut donnees = Vec::new();
    for (role, _) in moodix_agent::textes::taches()[verbe]["roles"]
        .as_object()
        .into_iter()
        .flatten()
    {
        let Some(valeur) = arguments.get(role).filter(|v| !v.is_null()) else {
            continue;
        };
        let liste: Vec<&Value> = match valeur {
            Value::Array(l) => l.iter().collect(),
            autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => {
                vec![autre]
            }
        };
        let sources: Vec<Map<String, Value>> = liste
            .into_iter()
            .filter(|s| s.is_object() || s.is_array())
            .map(|s| {
                let media = s
                    .get("media")
                    .filter(|m| !m.is_null())
                    .cloned()
                    .unwrap_or(json!("image"));
                let mut source = Map::new();
                source.insert("media".into(), media);
                source
            })
            .collect();
        if !sources.is_empty() {
            donnees.push((role.clone(), sources));
        }
    }
    donnees
}
