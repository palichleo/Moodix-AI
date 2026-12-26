//! Le corps envoyé aux fournisseurs, comparé au caractère près à celui de l'ancien serveur. `corps-anciens.json` est
//! écrit par `rust/outils/corps-distants.mjs` : ce que l'ancien code (et la bibliothèque officielle de Claude) a
//! envoyé à un faux fournisseur pour chaque demande. Ici, les mêmes demandes partent du code Rust vers un faux
//! fournisseur qui répond de la même façon.

use std::sync::Arc;

use axolithe_core::Annulation;
use axolithe_core::coffre::{Coffre, CoffreEnMemoire, NomDeCle};
use serde_json::{Value, json};
use uuid::Uuid;

use super::faux::{Envoi, Faux, Recue};
use crate::chatgpt::{self, CompteChatGpt};
use crate::claude::{self, AccesClaude};
use crate::compatible::{self, Allegement};
use crate::connexions::{AvecCle, Champs, Connexion};
use crate::{Reponse, flux};

const ANCIENS: &str = include_str!("corps-anciens.json");

/// Les mêmes règles que le faux fournisseur de `corps-distants.mjs`.
fn repondre(recue: &Recue) -> Envoi {
    let corps = recue.json();
    let a = |cle: &str| corps.get(cle).is_some();
    if recue.chemin.starts_with("/compatible/") {
        if corps["model"] == "refuse-champs" && a("temperature") {
            return Envoi::json(422, &json!({ "message": "Extra inputs are not permitted" }));
        }
        if corps["model"] == "refuse-force" && a("reasoning") {
            return Envoi::json(400, &json!({ "error": { "message": "Provider returned error" } }));
        }
        if corps["stream"] != json!(true) {
            return Envoi::json(
                200,
                &json!({ "choices": [{ "index": 0, "message": { "role": "assistant", "content": "Bonjour" }, "finish_reason": "stop" }] }),
            );
        }
        return Envoi::sse(&[
            (
                None,
                json!({ "choices": [{ "index": 0, "delta": { "content": "Bonjour" } }] }).to_string(),
            ),
            (
                None,
                json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": "stop" }] }).to_string(),
            ),
            (None, "[DONE]".into()),
        ]);
    }
    if recue.chemin.starts_with("/chatgpt/") {
        if corps["model"] == "refuse-resume" && corps.pointer("/reasoning/summary").is_some() {
            return Envoi::json(
                400,
                &json!({ "error": { "message": "Unsupported parameter: reasoning.summary" } }),
            );
        }
        return Envoi::sse(&[
            (
                Some("response.output_text.delta"),
                json!({ "type": "response.output_text.delta", "delta": "Bonjour" }).to_string(),
            ),
            (
                Some("response.completed"),
                json!({ "type": "response.completed", "response": { "usage": { "input_tokens": 3, "output_tokens": 1 } } }).to_string(),
            ),
        ]);
    }
    Envoi::sse(&[
        (Some("message_start"), json!({ "type": "message_start", "message": { "id": "msg_1", "type": "message", "role": "assistant", "content": [], "model": corps["model"], "usage": { "input_tokens": 3, "output_tokens": 1 } } }).to_string()),
        (Some("content_block_start"), json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } }).to_string()),
        (Some("content_block_delta"), json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Bonjour" } }).to_string()),
        (Some("content_block_stop"), json!({ "type": "content_block_stop", "index": 0 }).to_string()),
        (Some("message_delta"), json!({ "type": "message_delta", "delta": { "stop_reason": "end_turn" }, "usage": { "output_tokens": 2 } }).to_string()),
        (Some("message_stop"), json!({ "type": "message_stop" }).to_string()),
    ])
}

fn texte(valeur: &Value, cle: &str) -> String {
    valeur[cle].as_str().unwrap_or_default().to_string()
}

async fn vider(reponse: Reponse) -> String {
    match reponse {
        Reponse::Flux(mut morceaux) => {
            use futures_util::StreamExt;
            let mut dit = String::new();
            while let Some(morceau) = morceaux.next().await {
                if let Ok(flux::Morceau::Json(valeur)) = morceau
                    && let Some(mots) = valeur.pointer("/choices/0/delta/content").and_then(Value::as_str)
                {
                    dit.push_str(mots);
                }
            }
            dit
        }
        Reponse::Entiere(valeur) => valeur
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
    }
}

/// Les en-têtes que l'ancien serveur envoyait et que le service lit (l'agent de l'utilisateur et ceux de la
/// bibliothèque, `x-stainless-*`, ne comptent pas).
const UTILES: [&str; 5] = [
    "content-type",
    "authorization",
    "accept",
    "anthropic-version",
    "anthropic-beta",
];

#[tokio::test]
async fn le_corps_envoye_est_celui_de_l_ancien_serveur_au_caractere_pres() {
    let faux = Faux::lancer(repondre).await;
    let cas: Vec<Value> = serde_json::from_str(ANCIENS).unwrap();
    let coffre: Arc<dyn Coffre> = Arc::new(CoffreEnMemoire::default());
    coffre
        .ecrire(
            NomDeCle::ChatGpt,
            &json!({ "access_token": "jeton-du-juge", "expires_at": 9_999_999_999_999i64 }).to_string(),
        )
        .unwrap();
    let compte = CompteChatGpt::new(
        coffre,
        format!("{}/chatgpt", faux.base),
        format!("{}/chatgpt/v1", faux.base),
        Arc::new(|_: &str| {}),
        chatgpt::horloge_du_systeme(),
    );
    let acces = AccesClaude {
        adresse: format!("{}/anthropic", faux.base),
        reessais: claude::REESSAIS,
    };
    let annulation = Annulation::new();
    let (mut requetes, mut corps_identiques, mut entetes_identiques) = (0, 0, 0);
    let mut ecarts = Vec::new();
    for un in &cas {
        let nom = texte(un, "nom");
        let avant = faux.nombre();
        let breve = un["breve"] == json!(true);
        let entree = &un["entree"];
        let dit = match un["fournisseur"].as_str().unwrap() {
            "compatible" => {
                let connexion = &un["connexion"];
                let avec_cle = AvecCle {
                    connexion: Connexion {
                        id: Uuid::nil(),
                        champs: Champs {
                            nom: "Essai".into(),
                            preset: texte(connexion, "preset"),
                            adresse: format!("{}/compatible/v1", faux.base),
                            modele: texte(connexion, "model"),
                            vision: false,
                            contexte: 131_072,
                            effort: texte(connexion, "effort"),
                        },
                    },
                    cle: texte(connexion, "key"),
                };
                let niveau = un["niveau"].as_u64().unwrap() as u8;
                let allegement = Allegement {
                    niveau,
                    retenir: Box::new(|_| {}),
                };
                compatible::demander(&avec_cle, entree, breve, allegement, &annulation, None).await
            }
            "chatgpt" => {
                let reglage = chatgpt::Reglage {
                    modele: texte(&un["reglage"], "model"),
                    effort: texte(&un["reglage"], "effort"),
                    rapide: texte(&un["reglage"], "quick"),
                };
                compte.repondre(entree, &reglage, breve, &annulation).await
            }
            _ => {
                let reglage = claude::Reglage {
                    modele: texte(&un["reglage"], "model"),
                    effort: texte(&un["reglage"], "effort"),
                    rapide: texte(&un["reglage"], "quick"),
                };
                acces
                    .repondre(entree, "cle-du-juge-0123456789", &reglage, breve, &annulation)
                    .await
            }
        };
        let dit = match dit {
            Ok(reponse) => vider(reponse).await,
            Err(echec) => panic!("{nom} : {}", echec.probleme()),
        };
        assert_eq!(dit, "Bonjour", "{nom}");
        let recues: Vec<Recue> = faux.recues()[avant..].to_vec();
        let anciens = un["envoyes"].as_array().unwrap();
        assert_eq!(recues.len(), anciens.len(), "{nom} : nombre de requêtes");
        for (recue, ancien) in recues.iter().zip(anciens) {
            requetes += 1;
            let chemin = recue.chemin.clone();
            // Mistral refusait les identifiants d'un autre service : les siens (24/12), le reste au caractère près.
            let mut attendu = texte(ancien, "corps");
            if un["connexion"]["preset"] == json!("mistral") {
                for message in entree["messages"].as_array().unwrap() {
                    for appel in message["tool_calls"].as_array().into_iter().flatten() {
                        let id = texte(appel, "id");
                        let sien = compatible::id_pour_le_service(&id, 9, true);
                        attendu = attendu.replace(&format!("\"{id}\""), &format!("\"{sien}\""));
                    }
                }
            }
            if recue.corps == attendu && chemin == texte(ancien, "chemin") && recue.methode == texte(ancien, "methode")
            {
                corps_identiques += 1;
            } else {
                ecarts.push(format!("{nom} : corps ou chemin différent ({chemin})"));
            }
            let memes = UTILES.iter().all(|nom| {
                let ancien = ancien["entetes"].get(*nom).and_then(Value::as_str);
                // `accept: */*` est celui de fetch et de reqwest par défaut.
                ancien == recue.entete(nom)
            });
            if memes {
                entetes_identiques += 1;
            } else {
                ecarts.push(format!("{nom} : en-têtes différents {:?}", recue.entetes));
            }
        }
    }
    println!(
        "{} demandes, {requetes} requêtes : {corps_identiques} corps identiques, {entetes_identiques} en-têtes identiques",
        cas.len()
    );
    assert!(ecarts.is_empty(), "{}", ecarts.join("\n"));
}
