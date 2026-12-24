//! Ce que le petit modèle local reçoit ne change pas d'un caractère (tests/model-wording.mjs, premier et deuxième
//! essais) : les définitions des outils pour les workflows livrés, les notes de l'application, et une demande
//! entière telle que llama.cpp la reçoit, comparées à tests/fixtures/rails-wording.json.

#![allow(clippy::unwrap_used, reason = "des essais : un échec fait tomber l'essai")]

use std::fs;
use std::path::{Path, PathBuf};

use moodix_agent::catalogue::Catalogue;
use moodix_agent::corps::{self, Contexte};
use moodix_agent::formulation::Formulation;
use moodix_agent::references::{message_des_citees, outil_references, texte_du_catalogue};
use moodix_agent::sorties::outil_sortie;
use moodix_agent::textes::consignes;
use moodix_models::reglages::Temperature;
use serde_json::{Value, json};

fn racine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn reference() -> Value {
    let texte = fs::read_to_string(racine().join("tests/fixtures/rails-wording.json")).unwrap();
    serde_json::from_str(&texte).unwrap()
}

fn familles() -> moodix_models::familles::Familles {
    moodix_models::familles::lire(&racine().join("runner/families")).unwrap()
}

/// Les workflows livrés, tous prêts, comme sur un ordinateur qui a tous leurs fichiers.
fn livres() -> Vec<Value> {
    let mut noms: Vec<PathBuf> = fs::read_dir(racine().join("runner/workflows"))
        .unwrap()
        .map(|entree| entree.unwrap().path())
        .filter(|chemin| chemin.extension().is_some_and(|e| e == "json"))
        .collect();
    noms.sort();
    noms.iter()
        .map(|chemin| {
            let mut workflow: Value = serde_json::from_str(&fs::read_to_string(chemin).unwrap()).unwrap();
            workflow["ready"] = json!(true);
            workflow["builtin"] = json!(true);
            workflow
        })
        .collect()
}

const R1: &str = "11111111-1111-4111-8111-111111111111";
const R2: &str = "22222222-2222-4222-8222-222222222222";
const O1: &str = "33333333-3333-4333-8333-333333333333";
const O2: &str = "44444444-4444-4444-8444-444444444444";

#[test]
fn le_modele_local_recoit_les_definitions_et_les_notes_de_la_reference() {
    let attendu = &reference()["wording"];
    let familles = familles();
    let workflows = livres();
    let catalogue = Catalogue {
        workflows: &workflows,
        familles: &familles,
    };
    let riche = json!({
        "images": 1,
        "resources": [{"id": R1, "type": "image", "reference": 1}, {"id": R2, "type": "video", "reference": 2}],
        "takes": [{"take": 1, "mediaType": "image"}, {"take": 2, "mediaType": "video"}, {"take": 3, "mediaType": "video"}],
        "outputs": [
            {"id": O1, "mediaType": "video", "count": 1, "workflowId": "e06b6ac9-0d3f-4538-b9ff-bf41cf3ef38f", "draft": true, "take": 2, "numbered": true},
            {"id": O2, "mediaType": "image", "count": 2, "workflowId": "fefb88eb-8311-4409-b636-6efbb42e952c", "draft": false},
        ],
    });
    let neuf = json!({"images": 0, "resources": [], "takes": [], "outputs": []});
    for (nom, disponibles) in [("generic", None), ("fresh", Some(&neuf)), ("rich", Some(&riche))] {
        let faites = catalogue.definitions(disponibles, Formulation::Rails);
        assert_eq!(Value::Array(faites.outils), attendu["definitions"][nom], "{nom}");
    }
    assert_eq!(outil_references(Formulation::Rails), attendu["resourceTool"]);
    assert_eq!(
        outil_sortie(&[json!({"id": O1, "outputs": [{}]})]),
        attendu["outputTool"]
    );
    assert_eq!(
        outil_sortie(&[json!({"id": O2, "outputs": [{"take": 4}, {"take": 5}]})]),
        attendu["outputToolTakes"]
    );
    let entrees = [
        json!({"id": R1, "reference": 1, "label": "#ref1", "name": "renard.png", "description": "Un renard roux", "type": "image"}),
        json!({"id": R2, "reference": 2, "label": "#ref2", "name": "neige.mp4", "description": "", "type": "video", "duration": 4}),
    ];
    assert_eq!(
        json!(texte_du_catalogue(
            &entrees.iter().map(article_de).collect::<Vec<_>>(),
            &[1],
            Formulation::Rails
        )),
        attendu["resourceCatalog"]
    );
    assert_eq!(json!(consignes().carte), attendu["cardBrief"]);
    assert_eq!(json!(consignes().prompt_mince), attendu["thin"]);
    assert_eq!(json!(consignes().suite_non_demandee), attendu["suite"]);
    assert_eq!(json!(consignes().references_non_vues), attendu["seen"]);
    let laissee = json!({"label": "#ref1", "id": R1, "reference": 1});
    let roles = ["start_image".to_string(), "reference".to_string()];
    assert_eq!(
        json!(message_des_citees(&[&laissee], Some(&roles), "create_video")),
        attendu["cited"]
    );
    assert_eq!(
        json!([consignes().echec, consignes().echec_passe, consignes().sans_reponse]),
        attendu["failed"]
    );
}

#[test]
fn une_demande_entiere_arrive_a_llama_cpp_comme_dans_la_reference() {
    let reference = reference();
    let familles = familles();
    // Le workflow que l'essai de l'ancien code enregistre (localMoodix), prêt.
    let workflows = vec![json!({
        "schemaVersion": 1, "id": "rails-image", "name": "Image locale", "description": "Creer une image", "enabled": true,
        "pipeline": "krea2", "mediaType": "image",
        "components": {"model": {"policy": "fixed", "asset": "model"}, "textEncoder": {"policy": "fixed", "asset": "textEncoder"}, "tokenizer": {"policy": "fixed", "asset": "tokenizer"}, "vae": {"policy": "fixed", "asset": "vae"}},
        "parameters": {"prompt": {"policy": "model", "type": "string"}, "seed": {"policy": "fixed", "value": 5}, "width": {"policy": "fixed", "value": 512}, "height": {"policy": "fixed", "value": 512}, "steps": {"policy": "fixed", "value": 8}, "cfg": {"policy": "fixed", "value": 1}, "denoise": {"policy": "fixed", "value": 1}},
        "loras": [], "references": [], "ready": true,
    })];
    let mut messages = reference["request"]["messages"].as_array().unwrap().clone();
    messages[0] = json!({"role": "system", "content": format!("{}\n\nContexte fourni par l’utilisateur au démarrage de cette conversation :\nTout en noir et blanc.", consignes().ligne_locale)});
    let demande = json!({
        "messages": messages, "conversationId": "55555555-5555-4555-8555-555555555555",
        "turnId": "66666666-6666-4666-8666-666666666666", "thinking": false, "project": "inbox",
    });
    let mut charge = corps::charge(&demande, false, &json!(4096), false).unwrap();
    let ailleurs = |_: &[moodix_agent::avis::Avis]| Vec::new();
    let contexte = Contexte {
        formulation: Formulation::Rails,
        vision: false,
        demande: &demande,
        references: &[],
        creations: &[],
        prises: &[],
        nom_du_projet: "",
        ailleurs: &ailleurs,
        catalogue: Catalogue {
            workflows: &workflows,
            familles: &familles,
        },
        creations_offertes: true,
        sans_accord: false,
        tours: 0,
        tours_max: 5,
        lectures: 0,
        table: None,
    };
    corps::avec_outils(&mut charge, &contexte);
    let envoye = corps::corps_local(None, Temperature::Auto, &charge);
    let recu = json!({"messages": envoye["messages"], "tools": envoye["tools"], "tool_choice": envoye["tool_choice"]});
    assert_eq!(
        moodix_agent::json::ecrire(&recu),
        moodix_agent::json::ecrire(&reference["request"])
    );
}

/// « Tout autoriser » : l'outil d'une vidéo ne demande plus d'accord en mots ; rien d'autre ne change, et un outil qui n'en
/// demandait pas reste tel quel.
#[test]
fn tout_autoriser_retire_l_accord_en_mots_d_une_video() {
    use moodix_agent::textes::taches;
    let outil = |nom: &str| {
        let dit = format!(
            "{} {}\nWorkflows:\n- Un modèle",
            taches()[nom]["summary"].as_str().unwrap(),
            taches()[nom]["guidance"].as_str().unwrap()
        );
        json!({ "type": "function", "function": { "name": nom, "description": dit, "parameters": {} } })
    };
    let demander = vec![outil("create_video"), outil("extend_video"), outil("create_image")];
    let mut autoriser = demander.clone();
    moodix_agent::catalogue::sans_accord(&mut autoriser);
    for rang in 0..2 {
        let (avant, apres) = (&demander[rang]["function"], &autoriser[rang]["function"]);
        let dit = |f: &Value| f["description"].as_str().unwrap().to_string();
        assert!(
            dit(avant).contains("agree") && !dit(apres).contains("Before generating"),
            "{apres}"
        );
        assert!(dit(apres).ends_with("\nWorkflows:\n- Un modèle"));
        assert_eq!(avant["parameters"], apres["parameters"]);
    }
    assert_eq!(demander[2], autoriser[2]);
}

/// Une image jointe a son numéro de référence juste avant elle, quand il est connu ; sans lui, elle part comme avant,
/// et rien n'est écrit devant une image que l'application a jointe elle-même.
#[test]
fn une_image_jointe_dit_son_numero_de_reference_juste_avant_elle() {
    let cas = &reference()["images"];
    let demande = json!({ "messages": cas["sent"], "project": "inbox" });
    let charge = corps::charge(&demande, true, &json!(4096), false).unwrap();
    assert_eq!(
        moodix_agent::json::ecrire(&corps::corps_local(None, Temperature::Auto, &charge)["messages"]),
        moodix_agent::json::ecrire(&cas["received"])
    );
    // `{"image": n}` compte les images, pas leurs numéros.
    assert_eq!(corps::images_jointes(demande["messages"].as_array().unwrap()), 2);
    // Un modèle qui ne voit pas les images n'en reçoit pas le numéro non plus.
    let aveugle = corps::charge(&corps::sans_images(&demande), false, &json!(4096), false).unwrap();
    assert!(!aveugle["messages"][1].to_string().contains("#ref5"));
}

/// Les quatre niveaux de réflexion du modèle local. Instant et High envoient la requête d'avant (« Off », « On »),
/// au caractère près ; Low et Medium y ajoutent seulement leur budget, et un modèle distant ne le reçoit pas.
#[test]
fn le_niveau_de_reflexion_arrive_a_llama_cpp() {
    let corps_pour = |reflexion: Value| {
        let mut demande = json!({ "messages": [{ "role": "user", "content": "Bonjour" }], "project": "inbox" });
        if !reflexion.is_null() {
            demande["thinking"] = reflexion;
        }
        corps::charge(&demande, false, &json!(4096), false).unwrap()
    };
    let avant = corps_pour(Value::Null);
    assert_eq!(avant["chat_template_kwargs"], json!({ "enable_thinking": true }));
    assert!(avant.get("reasoning_budget_tokens").is_none());
    assert_eq!(
        moodix_agent::json::ecrire(&corps_pour(json!(true))),
        moodix_agent::json::ecrire(&avant)
    );
    let instant = corps_pour(json!(false));
    assert_eq!(instant["chat_template_kwargs"], json!({ "enable_thinking": false }));
    assert!(instant.get("reasoning_budget_tokens").is_none());
    for (niveau, budget) in [("low", 256), ("medium", 1024), ("retenue", 0)] {
        let mut envoye = corps_pour(json!(niveau));
        assert_eq!(envoye["reasoning_budget_tokens"], budget, "{niveau}");
        let connexion = corps::Connexion {
            preset: "openrouter",
            model: "m",
            effort: "",
        };
        assert!(
            corps::corps_distant(&envoye, &connexion, false)
                .get("reasoning_budget_tokens")
                .is_none()
        );
        // Sans son budget, c'est la requête de « On ».
        envoye.as_object_mut().unwrap().shift_remove("reasoning_budget_tokens");
        assert_eq!(moodix_agent::json::ecrire(&envoye), moodix_agent::json::ecrire(&avant));
    }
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

/// Les seules choses ajoutées à la requête du modèle local pour la vue de la réflexion : `"timings_per_token": true` et
/// `"return_progress": true`, à la fin, pour que llama.cpp dise ses vitesses dans chaque morceau et où il en est de sa
/// lecture. Un compte des jetons ne les porte pas, et aucun service distant ne les reçoit.
#[test]
fn le_moteur_local_dit_ses_vitesses_dans_chaque_morceau_et_rien_d_autre_ne_change() {
    let demande = json!({ "messages": [{ "role": "user", "content": "Bonjour" }], "project": "inbox" });
    let envoye = corps::charge(&demande, false, &json!(4096), false).unwrap();
    let compte = corps::charge(&demande, false, &json!(4096), true).unwrap();
    assert_eq!(envoye["timings_per_token"], true);
    assert_eq!(envoye["return_progress"], true);
    assert!(compte.get("timings_per_token").is_none() && compte.get("return_progress").is_none());
    let ecrit = moodix_agent::json::ecrire(&envoye);
    assert!(ecrit.ends_with(
        r#""chat_template_kwargs":{"enable_thinking":true},"timings_per_token":true,"return_progress":true}"#
    ));
    // Sans elles, c'est exactement la requête d'avant.
    let mut sans = envoye.clone();
    for cle in ["timings_per_token", "return_progress"] {
        sans.as_object_mut().unwrap().shift_remove(cle);
    }
    assert_eq!(
        moodix_agent::json::ecrire(&sans),
        r#"{"model":"local","messages":[{"role":"user","content":"Bonjour"}],"stream":true,"stream_options":{"include_usage":true},"temperature":0.7,"top_p":0.95,"top_k":20,"max_tokens":4096,"reasoning_format":"deepseek","chat_template_kwargs":{"enable_thinking":true}}"#
    );
    let connexion = corps::Connexion {
        preset: "openrouter",
        model: "m",
        effort: "",
    };
    let distant = corps::corps_distant(&envoye, &connexion, false);
    assert!(distant.get("timings_per_token").is_none() && distant.get("return_progress").is_none());
}

/// Les étapes d'un tour, son bilan et son plan, gardés avec un message de Moodix (`etapes`, `bilan`, `taches`), ne
/// partent jamais : le modèle, local ou distant, reçoit la même requête, au caractère près, que s'ils n'étaient pas
/// là.
#[test]
fn les_etapes_gardees_avec_un_message_ne_partent_pas_au_modele() {
    let corps_pour = |etapes: Option<Value>| {
        let mut moodix = json!({ "role": "assistant", "content": "Voilà.", "reasoning_content": "Un phare." });
        if let Some(etapes) = etapes {
            moodix["etapes"] = etapes;
            moodix["bilan"] = json!({ "ms": 72000, "lus": 1760, "ecrits": 58 });
            moodix["taches"] = json!([{ "texte": "Un phare", "etat": "faite" }]);
        }
        let demande = json!({
            "messages": [{ "role": "user", "content": "Un phare." }, moodix, { "role": "user", "content": "Merci." }],
            "project": "inbox",
        });
        corps::charge(&demande, false, &json!(4096), false).unwrap()
    };
    let sans = corps_pour(None);
    let avec = corps_pour(Some(json!([
        { "genre": "pense", "ms": 4000, "resume": "Un phare." },
        { "genre": "genere", "ms": 48000, "resume": "Krea 2", "appel": "call_1" },
        { "genre": "ecrit", "ms": 5, "resume": "a.txt", "appel": "call_2", "plus": 12, "moins": 3, "cree": true },
        { "genre": "delegue", "ms": 9000, "resume": "2 sous-agents", "appels": ["call_3", "call_4"] },
    ])));
    assert_eq!(moodix_agent::json::ecrire(&avec), moodix_agent::json::ecrire(&sans));
    assert_eq!(
        moodix_agent::json::ecrire(&corps::corps_local(None, Temperature::Auto, &avec)),
        moodix_agent::json::ecrire(&corps::corps_local(None, Temperature::Auto, &sans))
    );
    let connexion = corps::Connexion {
        preset: "openrouter",
        model: "m",
        effort: "",
    };
    let distant = corps::corps_distant(&avec, &connexion, false);
    assert_eq!(
        moodix_agent::json::ecrire(&distant),
        moodix_agent::json::ecrire(&corps::corps_distant(&sans, &connexion, false))
    );
    for envoye in [&distant, &avec] {
        let ecrit = moodix_agent::json::ecrire(envoye);
        assert!(!ecrit.contains("etapes") && !ecrit.contains("bilan") && !ecrit.contains("taches"));
    }
}
