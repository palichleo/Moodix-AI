//! Rejoue, pour chaque cas de `rust/outils/comparer-creation.mjs`, ses étapes sur moodix-create : une demande, des
//! changements sur la carte, « Générer », « Relancer », « Modifier la proposition », « Refaire ». Une ligne par cas :
//! `{"etapes": [...], "prises": [...]}`, chaque étape la proposition montrée, le travail reçu par le moteur avec la
//! fiche de la prise, ou le refus et ses mots.
//!
//! `comparer_creation <cas.json> <dossier de travail>`

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "outil de comparaison : une erreur de son monde factice l'arrête"
)]

#[path = "../tests/commun/mod.rs"]
mod commun;

use std::process::ExitCode;
use std::time::Duration;

use moodix_create::demande::Contexte;
use moodix_create::execution::Acceptation;
use moodix_store::prises;
use serde_json::{Map, Value, json};

#[tokio::main]
async fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().collect();
    let (Some(chemin), Some(dossier)) = (arguments.get(1), arguments.get(2)) else {
        eprintln!("comparer_creation <cas.json> <dossier de travail>");
        return ExitCode::FAILURE;
    };
    let lu: Value = serde_json::from_slice(&std::fs::read(chemin).unwrap()).unwrap();
    let dossier = std::path::PathBuf::from(dossier);
    let _ = std::fs::remove_dir_all(&dossier);
    let banc = commun::banc_dans_le_monde(
        &dossier,
        lu.get("capacites").and_then(Value::as_object).cloned(),
        lu.get("offre").filter(|o| !o.is_null()).cloned(),
    );
    let conversation = lu["conversation"].as_str().unwrap().to_string();
    if let Some(style) = lu.get("style").and_then(Value::as_str) {
        std::fs::create_dir_all(dossier.join("loras")).unwrap();
        std::fs::write(dossier.join("loras").join(style), "un lora").unwrap();
    }
    for prise in lu["prises"].as_array().unwrap() {
        let id = prise["id"].as_str().unwrap();
        let (dossier_media, nom) = (
            lu["fichiers"][id][0].as_str().unwrap(),
            lu["fichiers"][id][1].as_str().unwrap(),
        );
        let chemin = dossier.join("sorties").join(dossier_media);
        std::fs::create_dir_all(&chemin).unwrap();
        std::fs::write(chemin.join(nom), commun::PNG).unwrap();
        let entree = prise.clone();
        let session = std::sync::Arc::default();
        banc.base
            .faire(move |c| prises::mettre(c, &session, &entree, true))
            .await
            .unwrap();
    }
    for (nom, octets) in lu.get("pieces").and_then(Value::as_object).into_iter().flatten() {
        use base64::Engine as _;
        let chemin = dossier.join("donnees").join("history").join(&conversation);
        std::fs::create_dir_all(&chemin).unwrap();
        let octets = base64::engine::general_purpose::STANDARD
            .decode(octets.as_str().unwrap())
            .unwrap();
        std::fs::write(chemin.join(nom), octets).unwrap();
    }
    if let Some(gardes) = lu.get("prereglages").filter(|g| !g.is_null()) {
        moodix_store::reglages::ecrire(&banc.base, moodix_store::reglages::Cle::PrereglagesStudio, gardes)
            .await
            .unwrap();
    }
    let mut sortie = String::new();
    for un in lu["cas"].as_array().unwrap() {
        let ligne = un_cas(&banc, &conversation, un).await;
        sortie.push_str(&moodix_core::json::ecrire(&ligne));
        sortie.push('\n');
    }
    print!("{sortie}");
    ExitCode::SUCCESS
}

/// `"$PRISE"` : la dernière prise faite dans ce cas ; `"$PRISE1"`, `"$PRISE2"`… : la première, la deuxième.
fn remplacer(valeur: &Value, prises: &[String]) -> Value {
    match valeur {
        Value::String(texte) if texte.starts_with("$PRISE") => {
            let rang = texte["$PRISE".len()..].parse::<usize>().ok();
            let id = match rang {
                Some(r) => prises.get(r.wrapping_sub(1)),
                None => prises.last(),
            };
            json!(id.cloned().unwrap_or_else(|| texte.clone()))
        }
        Value::Array(liste) => Value::Array(liste.iter().map(|v| remplacer(v, prises)).collect()),
        Value::Object(objet) => Value::Object(
            objet
                .iter()
                .map(|(cle, v)| (cle.clone(), remplacer(v, prises)))
                .collect::<Map<String, Value>>(),
        ),
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => autre.clone(),
    }
}

fn refus(texte: String) -> Value {
    json!({ "k": "REFUS", "t": texte })
}

/// Une proposition rendue : montrée (`P`), ou autre chose (un téléchargement à faire, une question).
fn rendue(vue: &Value) -> (Value, bool) {
    if vue.get("kind").is_some() || vue.get("missing").is_some() {
        (json!({ "k": "AUTRE", "v": vue }), false)
    } else {
        (json!({ "k": "P", "v": vue }), true)
    }
}

async fn un_cas(banc: &commun::Banc, conversation: &str, un: &Value) -> Value {
    // Le dernier numéro de prise donné avant ce cas : les numéros du cas se comparent à partir de lui.
    let numero = banc
        .base
        .faire(|c| prises::dernier_numero(c, moodix_store::projets::INBOX))
        .await
        .unwrap();
    let mut etapes = Vec::new();
    let mut prises: Vec<String> = Vec::new();
    let mut courante: Option<Value> = None;
    let mut acceptee: Option<Value> = None;
    for etape in un["etapes"].as_array().unwrap() {
        let resultat = match etape["op"].as_str().unwrap() {
            "appel" => {
                let args = remplacer(&etape["args"], &prises);
                let appel = json!({
                    "id": "call_comparaison00000000001",
                    "type": "function",
                    "function": { "name": etape["verbe"], "arguments": moodix_core::json::ecrire(&args) },
                });
                let contexte = Contexte {
                    conversation: conversation.to_string(),
                    tour: uuid::Uuid::new_v4().to_string(),
                    a_la_main: etape.get("chat") != Some(&Value::Bool(true)),
                    messages: etape
                        .get("messages")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default(),
                    citees: etape
                        .get("cited")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default(),
                    gardes: etape.get("saved") == Some(&Value::Bool(true)),
                    ..Contexte::default()
                };
                courante = None;
                match banc.createur.proposer(&[appel], contexte).await {
                    Ok(vue) => {
                        let (dite, montree) = rendue(&vue);
                        if montree {
                            courante = Some(vue);
                        }
                        dite
                    }
                    Err(r) => refus(r.texte()),
                }
            }
            "reviser" => match if etape.get("acceptee") == Some(&Value::Bool(true)) {
                &acceptee
            } else {
                &courante
            } {
                None => json!({ "k": "SANS" }),
                Some(vue) => {
                    let edits = remplacer(&etape["edits"], &prises);
                    match banc
                        .createur
                        .reviser(&json!({
                            "requestId": vue["requestId"],
                            "approvalToken": vue["approvalToken"],
                            "edits": edits,
                        }))
                        .await
                    {
                        Ok(vue) => {
                            courante = Some(vue.clone());
                            json!({ "k": "P", "v": vue })
                        }
                        Err(r) => refus(r.texte()),
                    }
                }
            },
            "accepter" => match courante.take() {
                None => json!({ "k": "SANS" }),
                Some(vue) => {
                    // Refusée, la proposition est peut-être encore là, ou partie (l'étape suivante le dit) ; acceptée, elle
                    // se relance.
                    let (dit, faite) = accepter(banc, &vue).await;
                    if dit["k"] == "REFUS" {
                        courante = Some(vue.clone());
                    }
                    prises.extend(faite);
                    acceptee = Some(vue);
                    dit
                }
            },
            "relancer" => match &acceptee {
                None => json!({ "k": "SANS" }),
                Some(vue) => {
                    let id = vue["requestId"].as_str().unwrap_or_default();
                    let modifier = etape.get("modifier") == Some(&Value::Bool(true));
                    match banc.createur.relancer(id, modifier).await {
                        Ok(vue) => {
                            courante = Some(vue.clone());
                            json!({ "k": "P", "v": vue })
                        }
                        Err(r) => refus(r.texte()),
                    }
                }
            },
            "refaire" => match prises.last() {
                None => json!({ "k": "SANS" }),
                Some(id) => match banc.createur.refaire(conversation, id, 0).await {
                    Ok(vue) => {
                        let (dite, montree) = rendue(&vue);
                        courante = montree.then_some(vue);
                        dite
                    }
                    Err(r) => refus(r.texte()),
                },
            },
            autre => panic!("étape inconnue : {autre}"),
        };
        etapes.push(resultat);
    }
    json!({ "etapes": etapes, "prises": prises, "numero": numero })
}

/// « Générer » : le travail que le moteur reçoit et la fiche de la prise rangée, ou ce qui l'a empêché.
async fn accepter(banc: &commun::Banc, vue: &Value) -> (Value, Option<String>) {
    let avant = banc.moteur.recus().len();
    let acceptation = Acceptation {
        id: vue["requestId"].as_str().unwrap_or_default().to_string(),
        permission: Some("once".into()),
        jeton: vue["approvalToken"].as_str().map(str::to_string),
        studio: true,
        onglet: String::new(),
        bobine: None,
    };
    if let Err(r) = banc.createur.accepter(acceptation).await {
        return (refus(r.texte()), None);
    }
    for _ in 0..1000 {
        if let Some(etat) = banc.createur.etat_dit(false)
            && matches!(etat["state"].as_str(), Some("done" | "error" | "cancelled"))
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let recus = banc.moteur.recus();
    if recus.len() == avant {
        let erreur = banc
            .createur
            .etat_dit(false)
            .and_then(|e| e.get("error").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_default();
        return (json!({ "k": "RIEN", "t": erreur }), None);
    }
    let fiche = banc
        .createur
        .etat_dit(false)
        .and_then(|e| e.get("record").cloned())
        .unwrap_or(Value::Null);
    let id = fiche.get("id").and_then(Value::as_str).map(str::to_string);
    (
        json!({ "k": "T", "v": { "travail": recus.last().unwrap(), "fiche": fiche } }),
        id,
    )
}
