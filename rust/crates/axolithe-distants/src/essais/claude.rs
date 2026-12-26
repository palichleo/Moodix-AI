//! Claude par la clé de sa Console (tests/claude.mjs, remote-second-review.mjs) : la conversation comme l'API
//! Messages la prend, son flux lu (réflexion, mots, un appel, repli, refus, coupure), ses modèles, ses refus dits à
//! l'utilisateur, ses réessais : une limite avec son délai, une surcharge, jamais une demande qui a pu être comptée.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use axolithe_core::Annulation;
use axolithe_essais::PortMuet;
use serde_json::{Value, json};

use super::compatible::morceaux;
use super::faux::{Envoi, Faux, Recue};
use crate::claude::{AccesClaude, PAR_DEFAUT, Reglage, messages_claude, requete_claude};
use crate::{Echec, Reponse};

const CLE: &str = "sk-ant-essai-0123456789";

fn sse(evenements: &[Value]) -> Envoi {
    let blocs: Vec<(Option<&str>, String)> = evenements
        .iter()
        .map(|evenement| (evenement["type"].as_str(), evenement.to_string()))
        .collect();
    Envoi::sse(&blocs)
}

fn bonjour() -> Envoi {
    sse(&[
        json!({ "type": "message_start", "message": { "usage": { "input_tokens": 40, "output_tokens": 1 } } }),
        json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } }),
        json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Bonjour" } }),
        json!({ "type": "message_delta", "delta": { "stop_reason": "end_turn" }, "usage": { "output_tokens": 3 } }),
        json!({ "type": "message_stop" }),
    ])
}

fn acces(faux: &Faux, reessais: u32) -> AccesClaude {
    AccesClaude {
        adresse: faux.base.clone(),
        reessais,
    }
}

fn reglage(modele: &str) -> Reglage {
    Reglage {
        modele: modele.into(),
        effort: "high".into(),
        rapide: String::new(),
    }
}

async fn demander(acces: &AccesClaude, texte: &str, modele: &str) -> Result<(Vec<Value>, Option<Echec>), Echec> {
    let corps = json!({ "messages": [{ "role": "user", "content": texte }], "stream": true });
    let reponse = acces
        .repondre(&corps, CLE, &reglage(modele), false, &Annulation::new())
        .await?;
    Ok(morceaux(reponse).await)
}

#[test]
fn la_conversation_comme_l_api_messages_la_prend() {
    let (systeme, messages) = messages_claude(&[
        json!({ "role": "system", "content": "Tu es Axolithe." }),
        json!({ "role": "user", "content": [{ "type": "text", "text": "Un bateau" }, { "type": "image_url", "image_url": { "url": "data:image/png;base64,AAAA" } }] }),
        json!({ "role": "assistant", "content": "Je le crée.", "reasoning_content": "pensée", "tool_calls": [{ "id": "call_1", "type": "function", "function": { "name": "create_image", "arguments": "{\"prompt\":\"boat\"}" } }] }),
        json!({ "role": "tool", "tool_call_id": "call_1", "content": "{\"status\":\"success\"}" }),
        json!({ "role": "user", "internal": true, "content": [{ "type": "text", "text": "Voici la copie." }] }),
        json!({ "role": "assistant", "content": "" }),
        json!({ "role": "user", "content": "Merci" }),
        json!({ "role": "assistant", "content": "", "tool_calls": [{ "id": "toolu_2", "type": "function", "function": { "name": "create_image", "arguments": "{}" } }] }),
        json!({ "role": "tool", "tool_call_id": "toolu_2", "content": "{\"status\":\"error\",\"error\":\"La génération a échoué.\"}" }),
    ]);
    assert_eq!(systeme, "Tu es Axolithe.");
    let formes: Vec<(String, Vec<String>)> = messages
        .iter()
        .map(|message| {
            (
                message["role"].as_str().unwrap().to_string(),
                message["content"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|bloc| bloc["type"].as_str().unwrap().to_string())
                    .collect(),
            )
        })
        .collect();
    let forme = |role: &str, blocs: &[&str]| {
        (
            role.to_string(),
            blocs.iter().map(|bloc| bloc.to_string()).collect::<Vec<_>>(),
        )
    };
    assert_eq!(
        formes,
        [
            forme("user", &["text", "image"]),
            forme("assistant", &["text", "tool_use"]),
            forme("user", &["tool_result", "text", "text"]),
            forme("assistant", &["tool_use"]),
            forme("user", &["tool_result"]),
        ]
    );
    assert_eq!(
        messages[0]["content"][1]["source"],
        json!({ "type": "base64", "media_type": "image/png", "data": "AAAA" })
    );
    assert_eq!(
        messages[1]["content"][1],
        json!({ "type": "tool_use", "id": "call_1", "name": "create_image", "input": { "prompt": "boat" } })
    );
    assert_eq!(
        messages[2]["content"][0],
        json!({ "type": "tool_result", "tool_use_id": "call_1", "content": "{\"status\":\"success\"}" })
    );
    assert_eq!(messages[4]["content"][0]["is_error"], true);
    // Une conversation qui commencerait par Axolithe commence par l'utilisateur.
    let (_, messages) = messages_claude(&[
        json!({ "role": "assistant", "content": "Bonjour" }),
        json!({ "role": "user", "content": "Salut" }),
    ]);
    assert_eq!(messages[0]["content"][0]["text"], "(début de la conversation)");
}

#[test]
fn la_demande_reflexion_adaptative_un_appel_a_la_fois_sans_temperature() {
    let corps = json!({
        "messages": [{ "role": "system", "content": "S" }, { "role": "user", "content": "U" }],
        "stream": true, "temperature": 0.7, "top_p": 0.95, "top_k": 20, "max_tokens": 4096,
        "tools": [{ "type": "function", "function": { "name": "create_image", "description": "Crée", "parameters": { "type": "object" } } }],
        "chat_template_kwargs": { "enable_thinking": true },
    });
    let (requete, betas) = requete_claude(&corps, &reglage(PAR_DEFAUT), false);
    assert_eq!(
        [
            &requete["model"],
            &requete["system"],
            &requete["max_tokens"],
            &requete["output_config"],
            &requete["thinking"]
        ],
        [
            &json!(PAR_DEFAUT),
            &json!("S"),
            &json!(64000),
            &json!({ "effort": "high" }),
            &json!({ "type": "adaptive", "display": "summarized" })
        ]
    );
    for cle in ["temperature", "top_p", "top_k", "chat_template_kwargs", "betas"] {
        assert!(requete.get(cle).is_none(), "{cle}");
    }
    assert_eq!(
        requete["tools"],
        json!([{ "name": "create_image", "description": "Crée", "input_schema": { "type": "object" }, "eager_input_streaming": true }])
    );
    assert_eq!(
        requete["tool_choice"],
        json!({ "type": "auto", "disable_parallel_tool_use": true })
    );
    assert_eq!(
        (requete["fallbacks"].clone(), betas),
        (json!("default"), Some(vec!["server-side-fallback-2026-07-01"]))
    );
    assert!(requete_claude(&corps, &reglage("claude-haiku-5-5"), false).1.is_none());
    // Une décision rapide : la plus faible force (celle que sa liste dit, sinon « low ») ; non diffusé, moins de place.
    let rapide = json!({ "messages": [{ "role": "user", "content": "x" }], "stream": false, "chat_template_kwargs": { "enable_thinking": false } });
    let mut moyen = reglage("claude-x");
    moyen.rapide = "medium".into();
    assert_eq!(
        requete_claude(&rapide, &moyen, false).0["output_config"]["effort"],
        "medium"
    );
    assert_eq!(
        requete_claude(&rapide, &reglage("claude-x"), false).0["max_tokens"],
        16000
    );
    let breve = requete_claude(&rapide, &reglage(PAR_DEFAUT), true).0;
    assert_eq!(
        (breve["max_tokens"].clone(), breve.get("cache_control")),
        (json!(400), None)
    );
    let mut vide = reglage(PAR_DEFAUT);
    vide.effort = String::new();
    assert_eq!(
        requete_claude(&json!({ "messages": [] }), &vide, false).0["output_config"]["effort"],
        "medium"
    );
}

#[tokio::test]
async fn le_flux_reflexion_mots_un_appel_sa_fin_et_son_usage() {
    let faux = Faux::lancer(|recue: &Recue| {
        let texte = recue.json()["messages"][0]["content"][0]["text"].as_str().unwrap_or_default().to_string();
        match texte.as_str() {
            "appel" => sse(&[
                json!({ "type": "message_start", "message": { "usage": { "input_tokens": 20, "cache_read_input_tokens": 100, "output_tokens": 1 } } }),
                json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "" } }),
                json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "thinking_delta", "thinking": "Je réfléchis." } }),
                json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "text", "text": "" } }),
                json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "text_delta", "text": "Je le crée." } }),
                json!({ "type": "content_block_start", "index": 2, "content_block": { "type": "tool_use", "id": "toolu_1", "name": "create_image", "input": {} } }),
                json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "{\"prompt\":" } }),
                json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "\"boat\"}" } }),
                json!({ "type": "content_block_start", "index": 3, "content_block": { "type": "tool_use", "id": "toolu_2", "name": "create_video", "input": {} } }),
                json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" }, "usage": { "output_tokens": 30 } }),
                json!({ "type": "message_stop" }),
            ]),
            "repli" => sse(&[
                json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "tool_use", "id": "toolu_premier", "name": "create_image", "input": {} } }),
                json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "input_json_delta", "partial_json": "{\"prompt\":\"un" } }),
                json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "fallback" } }),
                json!({ "type": "content_block_start", "index": 2, "content_block": { "type": "tool_use", "id": "toolu_second", "name": "create_image", "input": {} } }),
                json!({ "type": "content_block_stop", "index": 2 }),
                json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" } }),
                json!({ "type": "message_stop" }),
            ]),
            "refus" => sse(&[
                json!({ "type": "message_delta", "delta": { "stop_reason": "refusal", "stop_details": { "category": "cyber" } } }),
                json!({ "type": "message_stop" }),
            ]),
            "longueur" => sse(&[json!({ "type": "message_delta", "delta": { "stop_reason": "max_tokens" } }), json!({ "type": "message_stop" })]),
            "inachevé" => sse(&[json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "x" } })]),
            "coupé" => {
                let mut envoi = sse(&[json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "x" } })]);
                envoi.coupe = true;
                envoi
            }
            _ => bonjour(),
        }
    })
    .await;
    let acces = acces(&faux, 0);
    let (lus, fin) = demander(&acces, "appel", PAR_DEFAUT).await.unwrap();
    assert!(fin.is_none());
    let dit = |lus: &[Value], cle: &str| {
        lus.iter()
            .filter_map(|lu| lu.pointer(&format!("/choices/0/delta/{cle}")).and_then(Value::as_str))
            .collect::<String>()
    };
    assert_eq!(
        (dit(&lus, "reasoning_content"), dit(&lus, "content")),
        ("Je réfléchis.".to_string(), "Je le crée.".to_string())
    );
    let appels: Vec<&Value> = lus
        .iter()
        .filter_map(|lu| lu.pointer("/choices/0/delta/tool_calls/0"))
        .collect();
    assert_eq!(appels.len(), 1);
    assert_eq!(
        *appels[0],
        json!({ "index": 0, "id": "toolu_1", "type": "function", "function": { "name": "create_image", "arguments": "{\"prompt\":\"boat\"}" } })
    );
    assert_eq!(lus[lus.len() - 2]["choices"][0]["finish_reason"], "tool_calls");
    assert_eq!(
        lus.last().unwrap()["usage"],
        json!({ "prompt_tokens": 120, "completion_tokens": 30, "total_tokens": 150, "prompt_tokens_details": { "cached_tokens": 100 } })
    );
    // Après un repli au milieu de la réponse, seul l'appel du modèle qui répond est gardé ; sans argument : `{}`.
    let (lus, _) = demander(&acces, "repli", PAR_DEFAUT).await.unwrap();
    let appels: Vec<&Value> = lus
        .iter()
        .filter_map(|lu| lu.pointer("/choices/0/delta/tool_calls/0"))
        .collect();
    assert_eq!(
        (
            appels.len(),
            appels[0]["id"].clone(),
            appels[0]["function"]["arguments"].clone()
        ),
        (1, json!("toolu_second"), json!("{}"))
    );
    let (_, fin) = demander(&acces, "refus", PAR_DEFAUT).await.unwrap();
    assert!(
        fin.unwrap()
            .probleme()
            .texte()
            .starts_with("Claude a refusé de répondre à cette demande (motif : cyber).")
    );
    let (lus, _) = demander(&acces, "longueur", PAR_DEFAUT).await.unwrap();
    assert_eq!(lus[lus.len() - 2]["choices"][0]["finish_reason"], "length");
    let (_, fin) = demander(&acces, "inachevé", PAR_DEFAUT).await.unwrap();
    assert_eq!(
        fin.unwrap().probleme().texte(),
        "La réponse de Claude a été interrompue. La réponse reçue est conservée."
    );
    let (_, fin) = demander(&acces, "coupé", PAR_DEFAUT).await.unwrap();
    assert_eq!(
        fin.unwrap().probleme().texte(),
        "La connexion à Claude a été coupée pendant la réponse. La réponse reçue est conservée."
    );
    // Non diffusé (une demande du Studio) : ses mots en JSON.
    let entiere = acces
        .repondre(
            &json!({ "messages": [{ "role": "user", "content": "bonjour" }], "stream": false }),
            CLE,
            &reglage(PAR_DEFAUT),
            false,
            &Annulation::new(),
        )
        .await
        .unwrap();
    let Reponse::Entiere(entiere) = entiere else { panic!() };
    assert_eq!(entiere["choices"][0]["message"]["content"], "Bonjour");
    assert!(
        faux.recues()
            .iter()
            .all(|recue| recue.entete("authorization") == Some(&format!("Bearer {CLE}")))
    );
}

#[tokio::test]
async fn une_erreur_au_milieu_du_flux_est_dite() {
    let faux = Faux::lancer(|recue: &Recue| {
        let erreur = if recue.json()["model"] == "pauvre" {
            json!({ "type": "error", "error": { "type": "billing_error", "message": "Payment required" } })
        } else {
            json!({ "type": "error", "error": { "type": "overloaded_error", "message": "Overloaded" } })
        };
        Envoi::sse(&[
            (
                Some("message_start"),
                json!({ "type": "message_start", "message": { "usage": {} } }).to_string(),
            ),
            (Some("ping"), json!({ "type": "ping" }).to_string()),
            (Some("error"), erreur.to_string()),
        ])
    })
    .await;
    let (_, fin) = demander(&acces(&faux, 2), "x", "claude-haiku-5-5").await.unwrap();
    assert_eq!(
        fin.unwrap().probleme().texte(),
        "Claude a répondu par une erreur (Overloaded)."
    );
    let (_, fin) = demander(&acces(&faux, 2), "x", "pauvre").await.unwrap();
    assert!(
        fin.unwrap()
            .probleme()
            .texte()
            .starts_with("Crédit épuisé sur votre compte Claude Console")
    );
    // Une réponse commencée n'est jamais redemandée.
    assert_eq!(faux.nombre(), 2);
}

#[tokio::test]
async fn les_refus_de_l_api_et_les_reessais() {
    let essais = Arc::new(AtomicUsize::new(0));
    let compte = essais.clone();
    let faux = Faux::lancer(move |recue: &Recue| {
        let n = compte.fetch_add(1, Ordering::SeqCst);
        let erreur = |statut: u16, genre: &str, message: &str| {
            Envoi::json(
                statut,
                &json!({ "type": "error", "error": { "type": genre, "message": message } }),
            )
        };
        match recue.json()["model"].as_str().unwrap_or_default() {
            "cle" => erreur(401, "authentication_error", "invalid x-api-key"),
            "acces" => erreur(403, "permission_error", "nope"),
            "claude-missing" => erreur(404, "not_found_error", "model: claude-missing"),
            "credit" => erreur(402, "billing_error", "Payment required"),
            "solde" => erreur(400, "invalid_request_error", "Your credit balance is too low"),
            "demande" => erreur(400, "invalid_request_error", "messages: bad"),
            "conflit" => Envoi::texte(409, "text/plain", "Conflit"),
            "surcharge" => erreur(529, "overloaded_error", "Overloaded"),
            // Une limite avec son délai, puis la réponse.
            "limite" if n.is_multiple_of(2) => {
                erreur(429, "rate_limit_error", "Rate limited").avec_entete("retry-after", "1")
            }
            "long" => erreur(429, "rate_limit_error", "Rate limited").avec_entete("retry-after", "3600"),
            "jamais" => erreur(500, "api_error", "Internal").avec_entete("x-should-retry", "false"),
            _ => bonjour(),
        }
    })
    .await;
    let acces = acces(&faux, 2);
    let dit = |resultat: Result<(Vec<Value>, Option<Echec>), Echec>| resultat.err().unwrap();
    let cle = dit(demander(&acces, "x", "cle").await);
    assert!(cle.compte_perdu());
    assert_eq!(
        cle.probleme().texte(),
        "La clé d’API Claude est refusée. Vérifiez-la dans Paramètres › Cloud (console.anthropic.com › API Keys)."
    );
    let refuse = dit(demander(&acces, "x", "acces").await);
    assert!(refuse.compte_perdu());
    assert_eq!(
        refuse.probleme().texte(),
        "Claude refuse l’accès avec cette clé (nope)."
    );
    let inconnu = dit(demander(&acces, "x", "claude-missing").await);
    assert!(!inconnu.compte_perdu());
    assert!(
        inconnu
            .probleme()
            .texte()
            .starts_with("Modèle Claude inconnu : « claude-missing » (model: claude-missing).")
    );
    for modele in ["credit", "solde"] {
        assert!(
            dit(demander(&acces, "x", modele).await)
                .probleme()
                .texte()
                .starts_with("Crédit épuisé"),
            "{modele}"
        );
    }
    assert_eq!(
        dit(demander(&acces, "x", "demande").await).probleme().texte(),
        "Claude refuse la demande (messages: bad)."
    );
    let avant = faux.nombre();
    assert_eq!(
        dit(demander(&acces, "x", "conflit").await).probleme().texte(),
        "Claude a répondu par une erreur (409 Conflit)."
    );
    assert_eq!(
        faux.nombre(),
        avant + 3,
        "un verrou : réessayé deux fois, comme la bibliothèque"
    );
    let avant = faux.nombre();
    assert!(
        dit(demander(&acces, "x", "surcharge").await)
            .probleme()
            .texte()
            .starts_with("Claude est surchargé ou en panne passagère (erreur 529) (Overloaded).")
    );
    assert_eq!(faux.nombre(), avant + 3);
    // Le délai demandé est attendu, puis la demande passe.
    essais.store(0, Ordering::SeqCst);
    let depuis = Instant::now();
    let (lus, fin) = demander(&acces, "x", "limite").await.unwrap();
    assert!(fin.is_none() && !lus.is_empty());
    assert!(depuis.elapsed() >= Duration::from_millis(900));
    // Un délai trop long n'est pas attendu : la limite est dite tout de suite.
    let avant = faux.nombre();
    assert!(
        dit(demander(&acces, "x", "long").await)
            .probleme()
            .texte()
            .starts_with("Limite d’utilisation de Claude atteinte (Rate limited).")
    );
    assert_eq!(faux.nombre(), avant + 1);
    let avant = faux.nombre();
    dit(demander(&acces, "x", "jamais").await);
    assert_eq!(faux.nombre(), avant + 1, "x-should-retry: false");
}

#[tokio::test]
async fn un_arret_coupe_aussi_l_attente_d_un_reessai_et_un_service_absent_ou_lent_est_dit() {
    let faux = Faux::lancer(|_| {
        Envoi::json(
            429,
            &json!({ "type": "error", "error": { "type": "rate_limit_error", "message": "x" } }),
        )
        .avec_entete("retry-after", "30")
    })
    .await;
    let annulation = Annulation::new();
    let arret = annulation.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        arret.annuler();
    });
    let depuis = Instant::now();
    let corps = json!({ "messages": [{ "role": "user", "content": "x" }], "stream": true });
    let echec = acces(&faux, 2)
        .repondre(&corps, CLE, &reglage("m"), false, &annulation)
        .await
        .err()
        .unwrap();
    assert!(matches!(echec, Echec::Arrete));
    assert!(depuis.elapsed() < Duration::from_secs(25));
    // Pas de serveur : la connexion n'a pas pu s'ouvrir, réessayée puis dite.
    let muet = PortMuet::new().unwrap();
    let absent = AccesClaude {
        adresse: format!("http://127.0.0.1:{}", muet.port()),
        reessais: 0,
    };
    let echec = absent
        .repondre(&corps, CLE, &reglage("m"), false, &Annulation::new())
        .await
        .err()
        .unwrap();
    assert_eq!(
        echec.probleme().texte(),
        "api.anthropic.com ne répond pas : le serveur est-il démarré, et son adresse juste ?"
    );
    // Une liste qui ne répond jamais : « ne répond pas à temps », jamais une attente sans fin (30 s ici : seulement
    // vérifiée par le temps donné, `reseau::borne`).
    let muet = Faux::lancer(|_| Envoi::muet()).await;
    let lent = AccesClaude {
        adresse: muet.base.clone(),
        reessais: 0,
    };
    let arret = Annulation::new();
    let coupe = arret.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        coupe.annuler();
    });
    assert!(matches!(lent.modeles(CLE, &arret).await, Err(Echec::Arrete)));
}

#[tokio::test]
async fn les_modeles_de_la_cle_seulement_ceux_du_jour() {
    let faux = Faux::lancer(|recue: &Recue| {
        let capacites = |adaptative: bool, efforts: &[&str]| {
            let mut effort = serde_json::Map::new();
            effort.insert("supported".into(), json!(!efforts.is_empty()));
            for niveau in ["low", "medium", "high", "xhigh", "max"] {
                effort.insert(niveau.into(), json!({ "supported": efforts.contains(&niveau) }));
            }
            json!({ "thinking": { "types": { "adaptive": { "supported": adaptative } } }, "effort": effort, "image_input": { "supported": true } })
        };
        if recue.chemin.contains("after_id=") {
            return Envoi::json(
                200,
                &json!({ "data": [{ "id": "claude-sonnet-4-6", "display_name": "Claude Sonnet 4.6", "capabilities": capacites(true, &["low", "medium", "high", "max"]) }], "has_more": false }),
            );
        }
        Envoi::json(
            200,
            &json!({
                "data": [
                    { "id": "claude-opus-5-5", "display_name": "Claude Opus 5.5", "max_input_tokens": 1_000_000, "capabilities": capacites(true, &["low", "medium", "high", "xhigh", "max"]) },
                    { "id": "claude-haiku-4-5", "display_name": "Claude Haiku 4.5", "capabilities": capacites(false, &[]) },
                    { "id": "claude-3-5-sonnet-20241022", "display_name": "Ancien", "capabilities": capacites(true, &["low"]) },
                ],
                "has_more": true, "last_id": "claude-3-5-sonnet-20241022",
            }),
        )
    })
    .await;
    let modeles = serde_json::to_value(acces(&faux, 0).modeles(CLE, &Annulation::new()).await.unwrap()).unwrap();
    assert_eq!(
        modeles,
        json!([
            { "id": "claude-opus-5-5", "name": "Claude Opus 5.5", "efforts": ["low", "medium", "high", "xhigh", "max"], "vision": true, "context": 1_000_000 },
            { "id": "claude-sonnet-4-6", "name": "Claude Sonnet 4.6", "efforts": ["low", "medium", "high", "max"], "vision": true },
        ])
    );
    let chemins: Vec<String> = faux.recues().iter().map(|recue| recue.chemin.clone()).collect();
    assert_eq!(
        chemins,
        [
            "/v1/models?limit=100",
            "/v1/models?limit=100&after_id=claude-3-5-sonnet-20241022"
        ]
    );
    assert_eq!(faux.recues()[0].entete("anthropic-version"), Some("2026-10-21"));
    // Aucun modèle du jour listé : ceux connus.
    let vide = Faux::lancer(|_| Envoi::json(200, &json!({ "data": [] }))).await;
    let connus = acces(&vide, 0).modeles(CLE, &Annulation::new()).await.unwrap();
    assert_eq!(
        connus.iter().map(|modele| modele.id.as_str()).collect::<Vec<_>>(),
        [
            "claude-opus-5-5",
            "claude-sonnet-5-5",
            "claude-haiku-5-5",
            "claude-fable-5-2"
        ]
    );
    // Une clé refusée : un refus du compte.
    let refuse = Faux::lancer(|_| {
        Envoi::json(
            401,
            &json!({ "type": "error", "error": { "type": "authentication_error", "message": "invalid x-api-key" } }),
        )
    })
    .await;
    let echec = acces(&refuse, 0).modeles(CLE, &Annulation::new()).await.err().unwrap();
    assert!(echec.compte_perdu());
    assert!(
        acces(&refuse, 0)
            .modeles("", &Annulation::new())
            .await
            .err()
            .unwrap()
            .probleme()
            .texte()
            .starts_with("Associez d’abord votre clé")
    );
}

#[tokio::test]
async fn l_agent_allume_tous_les_appels_de_la_reponse_chacun_a_son_rang() {
    let faux = Faux::lancer(|_: &Recue| {
        let appel = |bloc: u8, id: &str, nom: &str| json!({ "type": "content_block_start", "index": bloc, "content_block": { "type": "tool_use", "id": id, "name": nom, "input": {} } });
        let mots = |bloc: u8, mots: &str| json!({ "type": "content_block_delta", "index": bloc, "delta": { "type": "input_json_delta", "partial_json": mots } });
        sse(&[
            appel(0, "toolu_perdu", "read"),
            json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "fallback" } }),
            appel(2, "toolu_1", "read"),
            appel(3, "toolu_2", "glob"),
            mots(3, "{\"y\":"),
            mots(2, "{\"x\":1}"),
            mots(3, "2}"),
            appel(4, "toolu_3", "todowrite"),
            json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" } }),
            json!({ "type": "message_stop" }),
        ])
    })
    .await;
    let corps = json!({
        "messages": [{ "role": "user", "content": "x" }], "stream": true, "parallel_tool_calls": true,
        "tools": [{ "type": "function", "function": { "name": "read" } }],
    });
    let reponse = acces(&faux, 0)
        .repondre(&corps, CLE, &reglage(PAR_DEFAUT), false, &Annulation::new())
        .await
        .unwrap();
    let (lus, fin) = morceaux(reponse).await;
    assert!(fin.is_none());
    let appels: Vec<Value> = lus
        .iter()
        .filter_map(|lu| lu.pointer("/choices/0/delta/tool_calls/0"))
        .map(|appel| {
            json!([
                appel["index"],
                appel["id"],
                appel["function"]["name"],
                appel["function"]["arguments"]
            ])
        })
        .collect();
    // Ceux du modèle qui répond, après le repli d'Anthropic ; sans argument : `{}`.
    assert_eq!(
        appels,
        [
            json!([0, "toolu_1", "read", "{\"x\":1}"]),
            json!([1, "toolu_2", "glob", "{\"y\":2}"]),
            json!([2, "toolu_3", "todowrite", "{}"]),
        ]
    );
    // Plusieurs appels permis : rien ne les coupe dans la demande.
    assert_eq!(
        faux.recues.lock().unwrap()[0].json()["tool_choice"],
        json!({ "type": "auto" })
    );
}

/// Un autre modèle a pu écrire des arguments encodés deux fois, ou qui ne sont pas un objet : l'API Messages refuse tout
/// `input` qui n'en est pas un, et la conversation entière avec lui.
#[test]
fn les_arguments_d_un_autre_modele_restent_un_objet_pour_claude() {
    for (arguments, attendu) in [
        (r#""{\"path\":\"a.txt\"}""#, json!({ "path": "a.txt" })),
        (r#""a.txt""#, json!({})),
        ("[1]", json!({})),
        ("null", json!({})),
        ("", json!({})),
    ] {
        let (_, messages) = messages_claude(&[
            json!({ "role": "user", "content": "Lis" }),
            json!({ "role": "assistant", "content": "", "tool_calls": [{ "id": "c1", "type": "function", "function": { "name": "read", "arguments": arguments } }] }),
            json!({ "role": "tool", "tool_call_id": "c1", "content": "ok" }),
        ]);
        assert_eq!(messages[1]["content"][0]["input"], attendu, "{arguments}");
    }
}

/// La réponse est entière dès `message_stop` : une connexion coupée après lui ne la fait pas dire coupée, et ses appels
/// d'outil passent. Une fenêtre pleine se dit comme une longueur atteinte.
#[tokio::test]
async fn une_coupure_apres_la_fin_ne_perd_rien_et_une_fenetre_pleine_est_une_longueur() {
    let faux = Faux::lancer(|recue| {
        let pleine = recue.corps.contains("pleine");
        let raison = if pleine { "model_context_window_exceeded" } else { "tool_use" };
        let mut envoi = sse(&[
            json!({ "type": "message_start", "message": { "usage": { "input_tokens": 1 } } }),
            json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "tool_use", "id": "toolu_1", "name": "read" } }),
            json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "input_json_delta", "partial_json": "{}" } }),
            json!({ "type": "message_delta", "delta": { "stop_reason": raison }, "usage": { "output_tokens": 2 } }),
            json!({ "type": "message_stop" }),
        ]);
        envoi.coupe = true;
        envoi
    })
    .await;
    for (texte, attendue) in [("lis", "tool_calls"), ("pleine", "length")] {
        let (lus, echec) = demander(&acces(&faux, 0), texte, "claude-opus-5-5").await.unwrap();
        assert!(echec.is_none(), "{:?}", echec.map(|echec| echec.probleme().texte()));
        assert_eq!(
            lus[0].pointer("/choices/0/delta/tool_calls/0/id"),
            Some(&json!("toolu_1"))
        );
        assert_eq!(lus[1].pointer("/choices/0/finish_reason"), Some(&json!(attendue)));
    }
}
