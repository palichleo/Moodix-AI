//! Les passages dédiés, appelés un par un sur une grille de cas, pour les comparer à l'ancien code :
//!
//!   passages <cas.json> <sorties.json>
//!
//! `cas.json` : `[{ "f": "<fonction>", "a": [<arguments>] }]`, écrit par rust/outils/comparer-passages.mjs, qui fait
//! la même chose avec l'ancien code et compare. Chaque sortie est la valeur rendue, ou `{"error": "<phrase>"}`.

use std::process::ExitCode;

use std::path::PathBuf;
use std::sync::OnceLock;

use moodix_agent::passages::{arrangeur, maquette, plan, refaire, refilm, scene, studio, titre, video};
use moodix_core::Probleme;
use serde_json::{Value, json};

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let [cas, sorties] = arguments.as_slice() else {
        eprintln!("passages <cas.json> <sorties.json>");
        return ExitCode::FAILURE;
    };
    let lu = match std::fs::read(cas) {
        Ok(lu) => lu,
        Err(erreur) => {
            eprintln!("{cas} : {erreur}");
            return ExitCode::FAILURE;
        }
    };
    let cas = match moodix_core::json::lire(&lu) {
        Ok(serde_json::Value::Array(cas)) => cas,
        Ok(_) | Err(_) => {
            eprintln!("cas.json : une liste attendue");
            return ExitCode::FAILURE;
        }
    };
    let rendus: Vec<serde_json::Value> = cas.iter().map(appeler).collect();
    match std::fs::write(sorties, serde_json::Value::Array(rendus).to_string()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(erreur) => {
            eprintln!("{sorties} : {erreur}");
            ExitCode::FAILURE
        }
    }
}

fn arg(cas: &Value, rang: usize) -> &Value {
    cas.get("a").and_then(|a| a.get(rang)).unwrap_or(&Value::Null)
}

fn vrai(valeur: &Value) -> bool {
    moodix_store::js::vrai(Some(valeur))
}

fn depot() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn familles() -> &'static moodix_models::familles::Familles {
    static FAMILLES: OnceLock<moodix_models::familles::Familles> = OnceLock::new();
    FAMILLES.get_or_init(|| moodix_models::familles::lire(&depot().join("runner/families")).unwrap_or_default())
}

fn liste(valeur: &Value) -> &[Value] {
    valeur.as_array().map(Vec::as_slice).unwrap_or_default()
}

/// Ce qu'un appel rend, ou sa phrase d'erreur comme l'ancien code la levait.
fn rendu(fait: Result<Value, Probleme>) -> Value {
    fait.unwrap_or_else(|probleme| json!({ "error": probleme.texte() }))
}

/// Les bornes d'un manifeste, ou l'erreur que l'ancien code levait en les lisant sans elles.
fn bornes_refilm(manifeste: &Value) -> Result<refilm::Bornes, Probleme> {
    refilm::bornes(Some(manifeste)).ok_or_else(|| Probleme::interne("Cannot read properties of null"))
}

/// Une fonction de l'ancien code, par son nom, appelée avec les arguments du cas.
fn appeler(cas: &Value) -> Value {
    let a = |rang| arg(cas, rang);
    match cas.get("f").and_then(Value::as_str).unwrap_or_default() {
        "titleRequest" => titre::demande(a(0), vrai(&a(1)["vision"])).unwrap_or(Value::Null),
        "shortTitle" => json!(titre::titre_court(a(0))),
        "enrichMessages" => {
            let options = a(1);
            let demande = studio::Enrichir {
                prompt: a(0),
                verbe: &options["verb"],
                preferences: options["preferences"].as_str().unwrap_or_default(),
                famille: &options["family"],
                images: liste(&options["pictures"]),
            };
            studio::messages(&demande, moodix_agent::textes::taches(), &familles().manifestes)
        }
        "enrichedPrompt" => json!(studio::prompt_enrichi(a(0))),
        "refilmBounds" => refilm::bornes(Some(a(0))).map_or(Value::Null, |bornes| bornes.json()),
        "refilmCamera" => rendu(bornes_refilm(a(1)).and_then(|bornes| refilm::camera(a(0), &bornes)).map(|camera| camera.fiche())),
        "refilmParameters" => rendu(
            bornes_refilm(a(1))
                .and_then(|bornes| refilm::camera(a(0), &bornes))
                .map(|camera| refilm::parametres(&camera, a(0).get("clip"))),
        ),
        "clipOf" => refilm::clip(a(0), a(1).as_u64().unwrap_or(0) as usize, a(2).as_object().map(|_| a(2))),
        "refilmFormat" => rendu(bornes_refilm(a(1)).and_then(|bornes| refilm::format(a(0), &bornes)).map(|fait| {
            json!({ "width": fait.taille.largeur, "height": fait.taille.hauteur, "frames": fait.images })
        })),
        "refilmSize" => rendu(bornes_refilm(a(2)).and_then(|bornes| {
            let fait = refilm::format(a(1), &bornes)?;
            refilm::taille(Some(a(0)), fait.taille, a(1), &bornes)
                .map(|t| json!({ "width": t.largeur, "height": t.hauteur }))
        })),
        "refilmPrompt" => refilm::prompt(Some(a(0))),
        "remakeHeld" => json!(refaire::retenue(a(0)).map(|probleme| probleme.texte()).unwrap_or_default()),
        "remakeVerb" => rendu(refaire::verbe(a(0), a(1), &familles().manifestes)),
        "refilmAgain" => refaire::refilm_de_nouveau(a(0)),
        "remakeArgs" => refaire::arguments(a(0)),
        "remakeOverrides" => refaire::changements(a(0)),
        "readFrames" => {
            let octets: Vec<u8> = liste(a(0)).iter().map(|o| o.as_u64().unwrap_or(0) as u8).collect();
            rendu(maquette::lire_images(&octets).map(|lues| {
                json!({ "frames": lues.images.len(), "width": lues.largeur, "height": lues.hauteur })
            }))
        }
        "sourceRef" => rendu(maquette::reference_de_source(a(0))),
        "readArrangement" => rendu(
            arrangeur::lecture::lire(a(0)).map(|lu| json!({ "arrangement": lu.plan, "problems": lu.problemes })),
        ),
        "briefMissing" => json!(video::annonce_manquante(liste(a(0)), a(1), vrai(&a(2)["talked"]))),
        "seenBefore" => json!(video::vue_avant(liste(a(0)), a(1))),
        "sceneMessages" => {
            let o = a(0);
            scene::messages(liste(&o["frames"]), &o["character"], &o["asked"], &o["draft"])
        }
        "characterPrompt" => json!(scene::prompt_du_personnage(a(0))),
        "characterOf" => json!(scene::personnage_de(a(0))),
        "lastReplacement" => scene::dernier_remplacement(liste(a(0)), a(1)).unwrap_or(Value::Null),
        "askedSince" => json!(scene::demande_depuis(liste(a(0)))),
        "planMessages" => {
            let o = a(0);
            let durees = |o: &Value| {
                let n = |cle: &str| o[cle].as_f64().unwrap_or(f64::NAN);
                o.is_object().then(|| plan::Durees { min: n("min"), max: n("max"), habituelle: n("standard") })
            };
            let demande = plan::Plan {
                debut: o["start"].as_str().unwrap_or_default(),
                fin: o["end"].as_str().unwrap_or_default(),
                secondes: o["seconds"].as_f64().unwrap_or(f64::NAN),
                suite: o["verb"] == "extend_video",
                avant: o["previous"].as_str().unwrap_or_default(),
                preferences: o["preferences"].as_str().unwrap_or_default(),
                different: vrai(&o["different"]),
                durees: durees(&o["lengths"]),
            };
            plan::messages(&demande, moodix_agent::textes::taches())
        }
        "lengthOf" => {
            let n = |cle: &str| a(1)[cle].as_f64().unwrap_or(f64::NAN);
            let durees = plan::Durees { min: n("min"), max: n("max"), habituelle: n("standard") };
            let (prompt, secondes) = plan::duree_de(a(0).as_str().unwrap_or_default(), &durees);
            json!({ "prompt": prompt, "seconds": secondes })
        }
        "sameWords" => json!(plan::memes_mots(a(0), a(1))),
        "arrangeMessages" => {
            let o = a(0);
            let longueurs = o["lengths"].clone();
            let longueur_de = move |source: &Value| -> Option<f64> {
                let cle = source.get("runId").and_then(Value::as_str).unwrap_or("undefined");
                longueurs.get(cle).and_then(Value::as_f64)
            };
            let demande = arrangeur::demande::Demande {
                bobine: &o["montage"],
                prises: liste(&o["takes"]),
                longueur_de: if o["lengths"].is_object() { Some(&longueur_de) } else { None },
                demande: &o["request"],
                avant: liste(&o["previous"]),
                preferences: o["preferences"].as_str().unwrap_or_default(),
                plus: o["most"].as_f64().unwrap_or(f64::NAN),
                simple: vrai(&o["simple"]),
                distribution: liste(&o["cast"]),
            };
            arrangeur::demande::messages(&demande)
        }
        "castText" => json!(arrangeur::demande::texte_de_distribution(liste(a(0)))),
        "retryMessage" => arrangeur::demande::message_de_reprise(a(0).as_str().unwrap_or_default(), vrai(&a(1)["simple"])),
        // Le premier endroit où un motif trouve, en unités UTF-16 comme `exec` : [début, texte, groupes…], ou null.
        "motif" => {
            let nom = a(0).as_str().unwrap_or_default();
            let texte = a(1).as_str().unwrap_or_default();
            let Some((_, motif)) = moodix_agent::passages::motifs().into_iter().find(|(n, _)| *n == nom) else {
                return json!({ "error": format!("motif inconnu : {nom}") });
            };
            motif.captures(texte).map_or(Value::Null, |trouve| {
                let debut = texte[..trouve.get(0).map_or(0, |m| m.start())].encode_utf16().count();
                let mut sortie = vec![json!(debut)];
                sortie.extend(trouve.iter().map(|g| g.map_or(Value::Null, |g| json!(g.as_str()))));
                Value::Array(sortie)
            })
        }
        autre => json!({ "error": format!("fonction inconnue : {autre}") }),
    }
}
