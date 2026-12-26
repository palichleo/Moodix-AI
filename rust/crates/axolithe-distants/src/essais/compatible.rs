//! Un service « compatible OpenAI » (tests/remote-chat.mjs, remote-review.mjs, remote-second-review.mjs) : la
//! demande, ses formes allégées, ses refus dits à l'utilisateur, son flux lu comme celui de llama.cpp, coupé,
//! arrêté, un caractère accentué coupé entre deux paquets.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axolithe_core::Annulation;
use axolithe_essais::{AU_PLUS, PortMuet};
use futures_util::StreamExt;
use serde_json::{Value, json};
use uuid::Uuid;

use super::faux::{Envoi, Faux, Piece};
use crate::compatible::{
    self, Allegement, EtatDesAppels, corps_distant, corps_minimal, evenement_normalise, refus_du_service,
};
use crate::connexions::{AvecCle, Champs, Connexion};
use crate::flux::Morceau;
use crate::{Echec, Precision, Reponse};

pub fn connexion(preset: &str, adresse: &str, modele: &str, cle: &str, effort: &str) -> AvecCle {
    AvecCle {
        connexion: Connexion {
            id: Uuid::nil(),
            champs: Champs {
                nom: "Essai".into(),
                preset: preset.into(),
                adresse: adresse.into(),
                modele: modele.into(),
                vision: false,
                contexte: 131_072,
                effort: effort.into(),
            },
        },
        cle: cle.into(),
    }
}

fn sans_allegement() -> Allegement<'static> {
    Allegement {
        niveau: 0,
        retenir: Box::new(|_| {}),
    }
}

/// Les morceaux d'une réponse en flux, l'erreur qui l'a finie comprise.
pub async fn morceaux(reponse: Reponse) -> (Vec<Value>, Option<Echec>) {
    let Reponse::Flux(mut flux) = reponse else {
        panic!("pas un flux")
    };
    let mut lus = Vec::new();
    while let Some(morceau) = flux.next().await {
        match morceau {
            Ok(Morceau::Json(valeur)) => lus.push(valeur),
            Ok(Morceau::Illisible(texte)) => lus.push(json!({ "illisible": texte })),
            Err(echec) => return (lus, Some(echec)),
        }
    }
    (lus, None)
}

fn dit(echec: Option<Echec>) -> String {
    echec.map(|echec| echec.probleme().texte()).unwrap_or_default()
}

#[test]
fn la_demande_laisse_ce_que_seul_llama_cpp_connait() {
    let corps = json!({
        "model": "local",
        "messages": [
            { "role": "user", "content": "bonjour" },
            { "role": "assistant", "content": "salut", "reasoning_content": "pensée gardée" },
            { "role": "user", "content": "encore" },
        ],
        "stream": true,
        "stream_options": { "include_usage": true },
        "temperature": 0.7,
        "top_p": 0.95,
        "top_k": 20,
        "max_tokens": 4096,
        "reasoning_format": "deepseek",
        "chat_template_kwargs": { "enable_thinking": true },
        "reasoning_budget_tokens": 256,
        "timings_per_token": true,
        "return_progress": true,
        "tools": [{ "type": "function", "function": { "name": "create_image", "parameters": {} } }],
        "tool_choice": "auto",
        "parallel_tool_calls": false,
    });
    let envoye = corps_distant(&corps, &connexion("openrouter", "", "qwen/qwen3-235b", "", ""), false);
    assert_eq!(envoye["model"], "qwen/qwen3-235b");
    // Les vitesses de llama.cpp à chaque morceau ne sont demandées qu'au moteur local.
    for cle in [
        "top_k",
        "reasoning_format",
        "chat_template_kwargs",
        "max_tokens",
        "reasoning_budget_tokens",
        "timings_per_token",
        "return_progress",
    ] {
        assert!(envoye.get(cle).is_none(), "{cle}");
    }
    assert!(envoye["messages"][1].get("reasoning_content").is_none());
    assert_eq!(corps["messages"][1]["reasoning_content"], "pensée gardée");
    let openai = corps_distant(&corps, &connexion("openai", "", "gpt-4.1", "", ""), false);
    assert!(openai.get("temperature").is_none() && openai.get("top_p").is_none());
    assert!(
        corps_distant(&corps, &connexion("mistral", "", "m", "", ""), false)
            .get("stream_options")
            .is_none()
    );
    let minimal: Vec<String> = corps_minimal(&envoye).as_object().unwrap().keys().cloned().collect();
    assert_eq!(minimal, ["model", "messages", "stream", "tools", "tool_choice"]);
    // Une demande brève : une limite à la réponse, aucune réflexion pour OpenRouter ; la conversation, aucune limite.
    let titre = json!({ "messages": [], "stream": false, "max_tokens": 40, "chat_template_kwargs": { "enable_thinking": false } });
    let routeur = connexion("openrouter", "", "m", "", "high");
    let breve = corps_distant(&titre, &routeur, true);
    assert_eq!(
        (breve["max_tokens"].clone(), breve["reasoning"].clone()),
        (json!(400), json!({ "effort": "none" }))
    );
    assert_eq!(
        corps_distant(&titre, &routeur, false)["reasoning"],
        json!({ "effort": "low" })
    );
    let openai = corps_distant(&titre, &connexion("openai", "", "m", "", ""), true);
    assert_eq!(
        (openai["max_completion_tokens"].clone(), openai.get("max_tokens")),
        (json!(400), None)
    );
}

#[test]
fn un_evenement_est_lu_comme_celui_de_llama_cpp() {
    let mut etat = EtatDesAppels::default();
    let lu = evenement_normalise(
        json!({ "choices": [{ "delta": { "reasoning": "je pense" } }] }),
        "h",
        &mut etat,
    );
    assert_eq!(lu["choices"][0]["delta"], json!({ "reasoning_content": "je pense" }));
    let mistral = evenement_normalise(
        json!({ "choices": [{ "delta": { "content": [
            { "type": "thinking", "thinking": [{ "type": "text", "text": "hmm" }] },
            { "type": "text", "text": "Voilà" },
        ] } }] }),
        "h",
        &mut EtatDesAppels::default(),
    );
    assert_eq!(
        mistral["choices"][0]["delta"],
        json!({ "content": "Voilà", "reasoning_content": "hmm" })
    );
    let deux = evenement_normalise(
        json!({ "choices": [{ "delta": { "tool_calls": [
            { "index": 0, "id": "a", "function": { "name": "x" } },
            { "index": 1, "id": "b", "function": { "name": "y" } },
        ] } }] }),
        "h",
        &mut EtatDesAppels::default(),
    );
    assert_eq!(deux["choices"][0]["delta"]["tool_calls"].as_array().unwrap().len(), 1);
    let erreur = evenement_normalise(
        json!({ "error": { "message": "Rate limit exceeded" } }),
        "openrouter.ai",
        &mut etat,
    );
    assert_eq!(
        erreur["error"],
        "openrouter.ai a interrompu la réponse : Rate limit exceeded"
    );
    let sans_detail = evenement_normalise(json!({ "error": true }), "h", &mut etat);
    assert_eq!(sans_detail["error"], "h a interrompu la réponse : erreur sans détail.");
}

#[test]
fn un_refus_de_repondre_se_lit() {
    let mut etat = EtatDesAppels::new(false);
    let lu = evenement_normalise(
        json!({ "choices": [{ "delta": { "content": null, "refusal": "Je ne peux pas." } }] }),
        "h",
        &mut etat,
    );
    assert_eq!(lu["choices"][0]["delta"], json!({ "content": "Je ne peux pas." }));
}

#[test]
fn un_refus_est_dit_a_l_utilisateur_jamais_en_401() {
    let dit =
        |statut, corps: Value| refus_du_service(statut, &json!(corps.to_string()), "api.mistral.ai", "mistral-medium");
    let refuse = dit(401, json!({ "message": "Unauthorized" }));
    assert_eq!(refuse.statut, 502);
    assert_eq!(
        refuse.texte(),
        "La clé d’API est refusée par api.mistral.ai (Unauthorized). Vérifiez-la dans Paramètres › Axolithe."
    );
    assert!(
        dit(404, json!({ "error": { "message": "Invalid model: mistral-medium" } }))
            .texte()
            .starts_with("Modèle inconnu chez api.mistral.ai : « mistral-medium »")
    );
    assert!(
        dit(404, json!({ "error": "Not Found" }))
            .texte()
            .starts_with("Adresse introuvable")
    );
    assert!(
        dit(402, json!({ "error": { "message": "Insufficient credits" } }))
            .texte()
            .starts_with("Crédit épuisé")
    );
    assert!(
        dit(429, json!({ "error": { "message": "quota" } }))
            .texte()
            .starts_with("Limite ou quota atteint")
    );
    assert!(dit(503, json!({})).texte().contains("panne passagère (erreur 503)"));
    assert!(
        dit(422, json!({ "detail": [{ "msg": "Extra inputs are not permitted" }] }))
            .texte()
            .contains("refuse la demande (erreur 422) (Extra inputs are not permitted)")
    );
    // « ne sait pas appeler d'outils » et « ne voit pas les images » seulement pour les refus qui le disent.
    assert!(
        dit(
            404,
            json!({ "error": { "message": "No endpoints found that support tool use." } })
        )
        .texte()
        .contains("ne sait pas appeler d’outils")
    );
    assert!(
        dit(
            400,
            json!({ "error": { "message": "This model does not support image input" } })
        )
        .texte()
        .contains("ne voit pas les images")
    );
    assert!(
        dit(
            400,
            json!({ "error": { "message": "This model does not support tools" } })
        )
        .texte()
        .contains("ne sait pas appeler d’outils")
    );
    for (statut, message) in [
        (400, "Invalid tool_call_id: call_1 was not found in the tool results"),
        (400, "messages.2: tool result must follow a tool call"),
        (400, "Image exceeds the maximum size of 5 MB"),
        (401, "Invalid API key for tools endpoint"),
    ] {
        let texte = dit(statut, json!({ "error": { "message": message } })).texte();
        assert!(
            !texte.contains("ne sait pas appeler") && !texte.contains("ne voit pas"),
            "{message}"
        );
    }
    // Un texte qui n'est pas du JSON : court, tel quel.
    assert!(
        refus_du_service(405, &json!("Method  Not\nAllowed"), "h", "m")
            .texte()
            .ends_with("(Method Not Allowed).")
    );
}

#[tokio::test]
async fn un_champ_refuse_fait_redemander_plus_leger_et_la_forme_qui_passe_est_gardee() {
    let faux = Faux::lancer(|recue| {
        if recue.json().get("temperature").is_some() {
            return Envoi::json(422, &json!({ "message": "Extra inputs are not permitted" }));
        }
        Envoi::sse(&[
            (
                None,
                json!({ "choices": [{ "delta": { "content": "Bonjour" } }] }).to_string(),
            ),
            (
                None,
                json!({ "choices": [{ "delta": {}, "finish_reason": "stop" }] }).to_string(),
            ),
        ])
    })
    .await;
    let service = connexion("mistral", &format!("{}/v1", faux.base), "m", "k", "");
    let garde = Arc::new(Mutex::new(None));
    let retenu = garde.clone();
    let reponse = compatible::demander(
        &service,
        &json!({ "messages": [{ "role": "user", "content": "hi" }], "stream": true, "temperature": 0.7 }),
        false,
        Allegement {
            niveau: 0,
            retenir: Box::new(move |niveau| *retenu.lock().unwrap() = Some(niveau)),
        },
        &Annulation::new(),
        None,
    )
    .await
    .unwrap();
    let (lus, fin) = morceaux(reponse).await;
    assert!(fin.is_none());
    let recues = faux.recues();
    assert_eq!(recues.len(), 2);
    assert_eq!(recues[0].chemin, "/v1/chat/completions");
    assert_eq!(recues[0].entete("authorization"), Some("Bearer k"));
    let cles: Vec<String> = recues[1].json().as_object().unwrap().keys().cloned().collect();
    assert_eq!(cles, ["messages", "stream", "model"]);
    assert_eq!(lus[0]["choices"][0]["delta"]["content"], "Bonjour");
    // Un service qui finit sans « [DONE] » : entier quand même, il a dit sa fin.
    assert_eq!(lus.len(), 2);
    assert_eq!(*garde.lock().unwrap(), Some(1));
}

#[tokio::test]
async fn un_flux_coupe_au_milieu_est_dit_avec_le_nom_du_service() {
    let faux = Faux::lancer(|_| {
        let mut envoi = Envoi::sse(&[(
            None,
            json!({ "choices": [{ "delta": { "content": "Bon" } }] }).to_string(),
        )]);
        envoi.coupe = true;
        envoi
    })
    .await;
    let service = connexion("custom", &format!("{}/v1", faux.base), "m", "", "");
    let corps = json!({ "messages": [{ "role": "user", "content": "x" }], "stream": true });
    let reponse = compatible::demander(&service, &corps, false, sans_allegement(), &Annulation::new(), None)
        .await
        .unwrap();
    let (lus, fin) = morceaux(reponse).await;
    assert_eq!(lus.len(), 1);
    let hote = faux.base.trim_start_matches("http://");
    assert_eq!(
        dit(fin),
        format!("La connexion à {hote} a été coupée pendant la réponse. La réponse reçue est conservée.")
    );
    // Fini sans son dernier mot ni sa fin : dit aussi.
    let sans_fin = Faux::lancer(|_| {
        Envoi::sse(&[(
            None,
            json!({ "choices": [{ "delta": { "content": "Bon" } }] }).to_string(),
        )])
    })
    .await;
    let service = connexion("custom", &format!("{}/v1", sans_fin.base), "m", "", "");
    let reponse = compatible::demander(&service, &corps, false, sans_allegement(), &Annulation::new(), None)
        .await
        .unwrap();
    let hote = sans_fin.base.trim_start_matches("http://");
    assert_eq!(
        dit(morceaux(reponse).await.1),
        format!("La réponse de {hote} s’est arrêtée avant sa fin. La réponse reçue est conservée.")
    );
}

#[tokio::test]
async fn un_accent_coupe_entre_deux_paquets_et_une_erreur_au_milieu() {
    let premier = format!(
        "data: {}\n\n",
        json!({ "choices": [{ "delta": { "content": "Bonjour, ça va ? 🙂" } }] })
    );
    let octets = premier.into_bytes();
    // Coupé au milieu de « ç » (deux octets), puis au milieu de 🙂 (quatre).
    let c = octets.iter().position(|octet| *octet == 0xc3).unwrap() + 1;
    let e = octets.iter().position(|octet| *octet == 0xf0).unwrap() + 2;
    let pieces = vec![
        Piece::Octets(octets[..c].to_vec()),
        Piece::Pause(Duration::from_millis(20)),
        Piece::Octets(octets[c..e].to_vec()),
        Piece::Pause(Duration::from_millis(20)),
        Piece::Octets(octets[e..].to_vec()),
        Piece::Octets(format!("data: {}\n\n", json!({ "error": { "message": "Surcharge" } })).into_bytes()),
        Piece::Octets(b"data: {pas du json\n\n".to_vec()),
        Piece::Octets(
            format!(
                "data: {}\n\ndata: [DONE]\n\n",
                json!({ "choices": [{ "delta": {}, "finish_reason": "stop" }] })
            )
            .into_bytes(),
        ),
    ];
    let faux = Faux::lancer(move |_| Envoi {
        statut: 200,
        entetes: vec![("Content-Type".into(), "text/event-stream; charset=utf-8".into())],
        pieces: pieces.clone(),
        coupe: false,
    })
    .await;
    let service = connexion("custom", &format!("{}/v1", faux.base), "m", "", "");
    let corps = json!({ "messages": [], "stream": true });
    let reponse = compatible::demander(&service, &corps, false, sans_allegement(), &Annulation::new(), None)
        .await
        .unwrap();
    let (lus, fin) = morceaux(reponse).await;
    assert!(fin.is_none());
    assert_eq!(lus[0]["choices"][0]["delta"]["content"], "Bonjour, ça va ? 🙂");
    // Une erreur au milieu est dite, le flux continue.
    let hote = faux.base.trim_start_matches("http://");
    assert_eq!(lus[1]["error"], format!("{hote} a interrompu la réponse : Surcharge"));
    assert_eq!(lus[2]["illisible"], "{pas du json");
    assert_eq!(lus[3]["choices"][0]["finish_reason"], "stop");
}

#[tokio::test]
async fn un_arret_coupe_la_demande_tout_de_suite() {
    let faux = Faux::lancer(|_| Envoi {
        statut: 200,
        entetes: vec![("Content-Type".into(), "text/event-stream".into())],
        pieces: vec![
            Piece::Octets(
                format!(
                    "data: {}\n\n",
                    json!({ "choices": [{ "delta": { "content": "Bon" } }] })
                )
                .into_bytes(),
            ),
            Piece::Attendre,
        ],
        coupe: false,
    })
    .await;
    let service = connexion("custom", &format!("{}/v1", faux.base), "m", "", "");
    let annulation = Annulation::new();
    let reponse = compatible::demander(
        &service,
        &json!({ "messages": [], "stream": true }),
        false,
        sans_allegement(),
        &annulation,
        None,
    )
    .await
    .unwrap();
    let Reponse::Flux(mut flux) = reponse else { panic!() };
    assert!(flux.next().await.unwrap().is_ok());
    let depuis = Instant::now();
    let arret = annulation.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        arret.annuler();
    });
    assert!(matches!(flux.next().await, Some(Err(Echec::Arrete))));
    assert!(flux.next().await.is_none());
    assert!(depuis.elapsed() < AU_PLUS);
}

#[tokio::test]
async fn trop_lent_ou_absent_est_dit_jamais_comme_une_erreur_locale() {
    let faux = Faux::lancer(|_| Envoi::muet()).await;
    let service = connexion("custom", &format!("{}/v1", faux.base), "m", "", "");
    let corps = json!({ "messages": [], "stream": false });
    let echec = compatible::demander(
        &service,
        &corps,
        false,
        sans_allegement(),
        &Annulation::new(),
        Some(Duration::from_millis(80)),
    )
    .await
    .err()
    .unwrap();
    let probleme = echec.probleme();
    assert_eq!(probleme.statut, 502);
    assert!(
        probleme
            .texte()
            .ends_with("ne répond pas à temps : vérifiez la connexion à Internet.")
    );
    // Un serveur qui n'est pas là.
    let muet = PortMuet::new().unwrap();
    let absent = connexion("custom", &format!("http://127.0.0.1:{}/v1", muet.port()), "m", "", "");
    let echec = compatible::demander(&absent, &corps, false, sans_allegement(), &Annulation::new(), None)
        .await
        .err()
        .unwrap();
    assert_eq!(
        echec.probleme().texte(),
        format!(
            "127.0.0.1:{} ne répond pas : le serveur est-il démarré, et son adresse juste ?",
            muet.port()
        )
    );
}

#[tokio::test]
async fn une_page_web_n_est_pas_un_service_et_une_cle_repetee_n_est_pas_montree() {
    let page = Faux::lancer(|_| Envoi::texte(200, "text/html", "<html>Bienvenue</html>")).await;
    let service = connexion("custom", &page.base, "m", "", "");
    let echec = compatible::demander(
        &service,
        &compatible::corps_d_essai(),
        false,
        sans_allegement(),
        &Annulation::new(),
        None,
    )
    .await
    .err()
    .unwrap();
    assert!(
        echec
            .probleme()
            .texte()
            .contains("ne répond pas comme un service de modèles compatible OpenAI")
    );
    let cle = "sk-very-secret-key-123";
    let bavard = Faux::lancer(|recue| {
        let repetee = recue.entete("authorization").unwrap_or_default().to_string();
        Envoi::json(
            401,
            &json!({ "error": { "message": format!("Invalid key {repetee}") } }),
        )
    })
    .await;
    let service = connexion("custom", &format!("{}/v1", bavard.base), "m", cle, "");
    let texte = compatible::demander(
        &service,
        &compatible::corps_d_essai(),
        false,
        sans_allegement(),
        &Annulation::new(),
        None,
    )
    .await
    .err()
    .unwrap()
    .probleme()
    .texte();
    assert!(texte.contains("refusée") && !texte.contains(cle), "{texte}");
    // « Tester la connexion » : ce que le modèle a répondu, en quelques mots.
    let ok = compatible::reponse_d_essai(
        &json!({ "choices": [{ "message": { "content": "  OK\n" } }] }),
        "https://a.example/v1",
    )
    .unwrap();
    assert_eq!(ok, json!({ "ok": true, "said": "OK" }));
    assert!(compatible::reponse_d_essai(&json!({ "hello": 1 }), "https://a.example/v1").is_err());
}

#[tokio::test]
async fn les_appels_comme_d_autres_services_les_ecrivent() {
    let faux = Faux::lancer(|_| {
        Envoi::sse(&[
            (None, json!({ "choices": [{ "delta": { "tool_calls": [{ "id": "functions.create_image:0", "function": { "name": "create_image", "arguments": "{\"prompt\":" } }] } }] }).to_string()),
            (None, json!({ "choices": [{ "delta": { "tool_calls": [{ "function": { "arguments": "\"boat\"}" } }] } }] }).to_string()),
            (None, json!({ "choices": [{ "delta": { "tool_calls": [{ "id": "functions.create_video:1", "function": { "name": "create_video", "arguments": "{}" } }] } }] }).to_string()),
            (None, json!({ "choices": [{ "delta": {}, "finish_reason": "stop" }] }).to_string()),
            (None, "[DONE]".into()),
        ])
    })
    .await;
    let service = connexion("custom", &format!("{}/v1", faux.base), "m", "", "");
    let corps = json!({ "messages": [], "stream": true });
    let (lus, _) = morceaux(
        compatible::demander(&service, &corps, false, sans_allegement(), &Annulation::new(), None)
            .await
            .unwrap(),
    )
    .await;
    let appels: Vec<&Value> = lus
        .iter()
        .filter_map(|lu| lu.pointer("/choices/0/delta/tool_calls/0"))
        .collect();
    assert_eq!(appels.len(), 2, "le second appel est laissé");
    assert_eq!(appels[0]["id"], "functions_create_image_0");
    assert_eq!(appels[0]["index"], 0);
    assert_eq!(lus.last().unwrap()["choices"][0]["finish_reason"], "tool_calls");
    // Un appel venu sans identifiant en reçoit un à sa fin.
    let mut etat = EtatDesAppels::default();
    evenement_normalise(
        json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 0, "function": { "name": "x", "arguments": "{}" } }] } }] }),
        "h",
        &mut etat,
    );
    let fin = evenement_normalise(
        json!({ "choices": [{ "delta": {}, "finish_reason": "tool_calls" }] }),
        "h",
        &mut etat,
    );
    let id = fin["choices"][0]["delta"]["tool_calls"][0]["id"].as_str().unwrap();
    assert!(id.starts_with("call_") && id.len() == 29);
    assert_eq!(compatible::id_d_appel("functions.x:0🙂"), "functions_x_0__");
}

#[tokio::test]
async fn les_modeles_listes_et_le_contexte_estime() {
    let faux = Faux::lancer(|_| {
        Envoi::json(200, &json!({ "data": [{ "id": "b-2" }, { "id": "A-1" }, { "slug": "a-1" }, { "id": "b-2" }, { "name": "c" }, { "id": 7 }] }))
    })
    .await;
    let service = connexion("custom", &format!("{}/v1", faux.base), "m", "k", "");
    let ids = compatible::lister(&service, &Annulation::new()).await.unwrap();
    assert_eq!(ids, ["a-1", "A-1", "b-2", "c"]);
    assert_eq!(faux.recues()[0].chemin, "/v1/models");
    let compte = compatible::estimer(&json!({ "messages": [{ "role": "user", "content": "x".repeat(360) }] }));
    assert_eq!((compte.used, compte.precision), (104, Precision::Rough));
    let image = compatible::estimer(&json!({ "messages": [{ "role": "user", "content": [{ "type": "image_url" }] }] }));
    assert_eq!(image.precision, Precision::TextOnly);
}

/// Les appels d'une réponse comme la boucle les assemble (nom et arguments bout à bout, l'identifiant dit), et sa fin.
fn assembles(plusieurs: bool, morceaux: &[Value], fin: &str) -> (Vec<(String, String, String)>, Value) {
    let mut etat = EtatDesAppels::new(plusieurs);
    let mut appels: Vec<(String, String, String)> = Vec::new();
    let mut raison = Value::Null;
    let derniers = json!({ "choices": [{ "delta": {}, "finish_reason": fin }] });
    let parties = morceaux
        .iter()
        .map(|parties| json!({ "choices": [{ "delta": { "tool_calls": parties } }] }));
    for evenement in parties.chain([derniers]) {
        let lu = evenement_normalise(evenement, "h", &mut etat);
        raison = lu["choices"][0]["finish_reason"].clone();
        for partie in lu["choices"][0]["delta"]["tool_calls"].as_array().into_iter().flatten() {
            let rang = usize::try_from(partie["index"].as_u64().unwrap()).unwrap();
            assert!(rang <= appels.len(), "les rangs se suivent");
            if rang == appels.len() {
                appels.push(Default::default());
            }
            let (id, nom, arguments) = &mut appels[rang];
            if let Some(dit) = partie["id"].as_str() {
                *id = dit.into();
            }
            nom.push_str(
                partie
                    .pointer("/function/name")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
            );
            arguments.push_str(
                partie
                    .pointer("/function/arguments")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
            );
        }
    }
    (appels, raison)
}

#[test]
fn tous_les_appels_d_une_reponse_quelle_que_soit_la_facon_de_les_ecrire() {
    let un = |mots: &str| json!({ "name": "read", "arguments": mots });
    let deux = |mots: &str| json!({ "name": "glob", "arguments": mots });
    let suite = |mots: &str| json!({ "arguments": mots });
    let formes: Vec<(&str, Vec<Value>)> = vec![
        (
            "la forme d'OpenAI, arguments entremêlés",
            vec![
                json!([{ "index": 0, "id": "a", "function": un("") }]),
                json!([{ "index": 1, "id": "b", "function": deux("") }]),
                json!([{ "index": 0, "function": suite("{\"x\":") }, { "index": 1, "function": suite("{\"y\"") }]),
                json!([{ "index": 1, "function": suite(":2}") }]),
                json!([{ "index": 0, "function": suite("1}") }]),
            ],
        ),
        (
            "le même indice, deux identifiants",
            vec![
                json!([{ "index": 0, "id": "a", "function": un("{\"x\":") }]),
                json!([{ "index": 0, "function": suite("1}") }]),
                json!([{ "index": 0, "id": "b", "function": deux("{\"y\":") }]),
                json!([{ "index": 0, "function": suite("2}") }]),
            ],
        ),
        (
            "le même indice, deux identifiants redits et entremêlés",
            vec![
                json!([{ "index": 0, "id": "a", "function": un("{\"x\":") }, { "index": 0, "id": "b", "function": deux("{\"y\":") }]),
                json!([{ "index": 0, "id": "a", "function": suite("1}") }, { "index": 0, "id": "b", "function": suite("2}") }]),
            ],
        ),
        (
            "sans indice",
            vec![
                json!([{ "id": "a", "function": un("{\"x\":") }]),
                json!([{ "function": suite("1}") }]),
                json!([{ "id": "b", "function": deux("{\"y\":2}") }]),
            ],
        ),
        (
            "sans identifiant",
            vec![
                json!([{ "index": 0, "function": un("{\"x\":1}") }]),
                json!([{ "index": 1, "function": deux("{\"y\":2}") }]),
            ],
        ),
        (
            "entiers dans un seul morceau",
            vec![json!([
                { "index": 0, "id": "a", "function": un("{\"x\":1}") },
                { "index": 1, "id": "b", "function": deux("{\"y\":2}") },
            ])],
        ),
        (
            "entiers dans un seul morceau, ni indice ni identifiant",
            vec![json!([{ "function": un("{\"x\":1}") }, { "function": deux("{\"y\":2}") }])],
        ),
        (
            "entiers, un par morceau, au même indice et sans identifiant",
            vec![
                json!([{ "index": 0, "function": un("{\"x\":1}") }]),
                json!([{ "index": 0, "function": deux("{\"y\":2}") }]),
            ],
        ),
        (
            "le même identifiant à deux indices",
            vec![
                json!([{ "index": 0, "id": "a", "function": un("{\"x\":1}") }]),
                json!([{ "index": 1, "id": "a", "function": deux("{\"y\":2}") }]),
            ],
        ),
        (
            "un identifiant neuf à chaque morceau, l'indice juste",
            vec![
                json!([{ "index": 0, "id": "a", "function": un("") }]),
                json!([{ "index": 0, "id": "a2", "function": suite("{\"x\":1}") }]),
                json!([{ "index": 1, "id": "b", "function": deux("") }]),
                json!([{ "index": 1, "id": "b2", "function": suite("{\"y\":2}") }]),
            ],
        ),
    ];
    for (forme, morceaux) in &formes {
        for fin in ["tool_calls", "stop"] {
            let (appels, raison) = assembles(true, morceaux, fin);
            let dits: Vec<(&str, &str)> = appels
                .iter()
                .map(|(_, nom, dit)| (nom.as_str(), dit.as_str()))
                .collect();
            assert_eq!(dits, [("read", "{\"x\":1}"), ("glob", "{\"y\":2}")], "{forme}, {fin}");
            assert!(appels.iter().all(|(id, ..)| !id.is_empty()), "{forme} : {appels:?}");
            assert_eq!(raison, "tool_calls", "{forme}, {fin}");
        }
        // L'agent éteint : le premier appel seulement, entier.
        let (appels, raison) = assembles(false, morceaux, "tool_calls");
        assert_eq!(appels.len(), 1, "{forme}");
        assert_eq!(
            (appels[0].1.as_str(), appels[0].2.as_str()),
            ("read", "{\"x\":1}"),
            "{forme}"
        );
        assert_eq!(raison, "tool_calls");
    }
    // L'identifiant d'un appel reste le premier que le service a dit.
    assert_eq!(assembles(true, &formes[9].1, "stop").0[1].0, "b");
}

/// Arrêtée avant ses mots, une réponse reste vide dans la conversation : Mistral refusait alors chaque message suivant.
#[test]
fn une_reponse_restee_vide_n_est_pas_renvoyee_au_service() {
    let corps = json!({ "messages": [
        { "role": "user", "content": "Un phare" },
        { "role": "assistant", "content": "", "reasoning_content": "Voyons" },
        { "role": "user", "content": "Alors ?" },
        { "role": "assistant", "content": "", "tool_calls": [{ "id": "a", "type": "function", "function": { "name": "read", "arguments": "{}" } }] },
        { "role": "tool", "tool_call_id": "a", "content": "" },
    ] });
    for preset in ["mistral", "openrouter", "custom"] {
        let envoye = corps_distant(&corps, &connexion(preset, "", "m", "", ""), false);
        let roles: Vec<&str> = envoye["messages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["role"].as_str().unwrap())
            .collect();
        assert_eq!(roles, ["user", "user", "assistant", "tool"], "{preset}");
    }
}

fn avec_un_appel(id: &str) -> Value {
    json!({ "stream": true, "messages": [
        { "role": "user", "content": "Lis" },
        { "role": "assistant", "content": "", "tool_calls": [{ "id": id, "type": "function", "function": { "name": "read", "arguments": "{}" } }] },
        { "role": "tool", "tool_call_id": id, "content": "ok" },
    ] })
}

/// Un modèle en ligne pris au milieu d'une conversation : les identifiants d'un autre service sont refaits comme le
/// sien les prend, le même pour l'appel et son résultat.
#[test]
fn les_identifiants_d_un_autre_service_sont_ceux_que_celui_ci_prend() {
    let lus = |preset: &str, id: &str| {
        let envoye = corps_distant(&avec_un_appel(id), &connexion(preset, "", "m", "", ""), false);
        let appel = envoye["messages"][1]["tool_calls"][0]["id"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(envoye["messages"][2]["tool_call_id"], json!(appel));
        appel
    };
    // Mistral : neuf lettres ou chiffres, rien d'autre.
    let un = lus("mistral", "toolu_01A09q90qw90lq917835lq9");
    assert!(
        un.len() == 9 && un.bytes().all(|octet| octet.is_ascii_alphanumeric()),
        "{un}"
    );
    assert_ne!(un, lus("mistral", "toolu_01A09q90qw90lq917835lq8"));
    assert_eq!(lus("mistral", "D681PevKs"), "D681PevKs");
    // OpenAI : quarante au plus.
    assert!(lus("openai", &"a".repeat(128)).len() <= 40);
    assert_eq!(lus("openai", "call_abc"), "call_abc");
    // Les autres : tel quel.
    assert_eq!(
        lus("openrouter", "toolu_01A09q90qw90lq917835lq9"),
        "toolu_01A09q90qw90lq917835lq9"
    );
}

/// Un service qui répond par une erreur au milieu du flux, ou par 200 et un JSON d'erreur : sa raison, jamais la clé.
#[tokio::test]
async fn une_erreur_dans_une_reponse_acceptee_dit_sa_raison_sans_la_cle() {
    let cle = "sk-very-secret-key-123";
    for genre in ["flux", "json"] {
        let faux = Faux::lancer(move |_| {
            let erreur = json!({ "error": { "message": format!("Upstream refused {cle}") } });
            if genre == "flux" {
                Envoi::sse(&[(None, erreur.to_string())])
            } else {
                Envoi::json(200, &erreur)
            }
        })
        .await;
        let service = connexion("custom", &faux.base, "m", cle, "");
        let reponse = compatible::demander(
            &service,
            &avec_un_appel("c1"),
            false,
            sans_allegement(),
            &Annulation::new(),
            None,
        )
        .await
        .unwrap();
        let (lus, echec) = morceaux(reponse).await;
        let texte = format!("{} {}", json!(lus), dit(echec));
        assert!(
            texte.contains("Upstream refused") && !texte.contains(cle),
            "{genre} : {texte}"
        );
        // « Tester la connexion » : la même raison.
        if genre == "json" {
            let texte = compatible::demander(
                &service,
                &compatible::corps_d_essai(),
                false,
                sans_allegement(),
                &Annulation::new(),
                None,
            )
            .await
            .err()
            .map(|echec| echec.probleme().texte())
            .unwrap_or_default();
            assert!(texte.contains("Upstream refused") && !texte.contains(cle), "{texte}");
        }
    }
}

/// La fin dite, puis la connexion coupée : la réponse est entière.
#[tokio::test]
async fn une_coupure_apres_la_fin_dite_n_est_pas_une_erreur() {
    let faux = Faux::lancer(|_| {
        let mut envoi = Envoi::sse(&[(
            None,
            json!({ "choices": [{ "index": 0, "delta": { "content": "Bon" }, "finish_reason": "stop" }] }).to_string(),
        )]);
        envoi.coupe = true;
        envoi
    })
    .await;
    let reponse = compatible::demander(
        &connexion("custom", &faux.base, "m", "", ""),
        &avec_un_appel("c1"),
        false,
        sans_allegement(),
        &Annulation::new(),
        None,
    )
    .await
    .unwrap();
    let (lus, echec) = morceaux(reponse).await;
    assert_eq!((lus.len(), dit(echec).as_str()), (1, ""));
}

/// Une passerelle peut vouloir sa clé dans son adresse : un échec du réseau ne l'écrit ni dans la phrase ni au journal.
#[tokio::test]
async fn un_echec_du_reseau_ne_garde_pas_l_adresse_entiere() {
    // Un port pris où rien n'écoute : relâché, un autre essai pouvait y répondre.
    let prise = tokio::net::TcpSocket::new_v4().unwrap();
    prise.bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let port = prise.local_addr().unwrap().port();
    let service = connexion(
        "custom",
        &format!("http://127.0.0.1:{port}/sk-dans-l-adresse/v1"),
        "m",
        "",
        "",
    );
    let probleme = compatible::demander(
        &service,
        &compatible::corps_d_essai(),
        false,
        sans_allegement(),
        &Annulation::new(),
        None,
    )
    .await
    .err()
    .unwrap()
    .probleme();
    let tout = format!("{} {probleme}", probleme.cause_journal().unwrap_or_default());
    assert!(!tout.contains("sk-dans-l-adresse"), "{tout}");
}
