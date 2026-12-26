//! « Continuer avec ChatGPT » (tests/remote-chat.mjs, remote-review.mjs, remote-second-review.mjs) : la connexion
//! par le navigateur, le jeton d'identité vérifié, les jetons dans le coffre, renouvelés (une fois, même demandés à
//! deux), expirés puis reconnectés, la demande faite comme l'API Responses la prend et sa réponse lue.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axolithe_core::coffre::{Coffre, CoffreEnMemoire, NomDeCle};
use axolithe_core::{Annulation, Code};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::compatible::morceaux;
use super::faux::{Envoi, Faux, Piece, Recue};
use crate::chatgpt::{self, CompteChatGpt, Reglage, refus_chatgpt, requete_allegee, requete_responses};
use crate::{Echec, Reponse};

const PNG: &str = "data:image/png;base64,AAAA";

/// Ce que le faux serveur de connexion sait.
#[derive(Default)]
struct Connu {
    /// Les paramètres de la page de connexion ouverte.
    autorisation: Vec<(String, String)>,
    renouvellements: usize,
    refuser_le_renouvellement: bool,
    /// Un jeton de renouvellement ne sert qu'une fois : le dernier donné, et ce que sa réponse met à venir.
    renouvellement_attendu: Option<String>,
    renouvellement_lent: Duration,
    refuser_l_acces: usize,
    revoques: Vec<String>,
}

struct FauxChatGpt {
    faux: Faux,
    connu: Arc<Mutex<Connu>>,
    ouvertes: Arc<Mutex<Vec<String>>>,
    horloge: Arc<AtomicI64>,
}

fn maintenant() -> i64 {
    chatgpt::horloge_du_systeme()()
}

fn formulaire(corps: &str) -> Vec<(String, String)> {
    url::form_urlencoded::parse(corps.as_bytes()).into_owned().collect()
}

fn champ<'a>(champs: &'a [(String, String)], nom: &str) -> Option<&'a str> {
    champs
        .iter()
        .find(|(sien, _)| sien == nom)
        .map(|(_, valeur)| valeur.as_str())
}

async fn faux_chatgpt() -> FauxChatGpt {
    let rng = SystemRandom::new();
    let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
    let paire = Arc::new(EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng).unwrap());
    let point = paire.public_key().as_ref().to_vec();
    let jwk = json!({
        "kty": "EC", "crv": "P-256", "kid": "cle-essai", "alg": "ES256",
        "x": URL_SAFE_NO_PAD.encode(&point[1..33]), "y": URL_SAFE_NO_PAD.encode(&point[33..]),
    });
    let connu: Arc<Mutex<Connu>> = Arc::default();
    let base: Arc<Mutex<String>> = Arc::default();
    let (etat, adresse) = (connu.clone(), base.clone());
    let faux = Faux::lancer(move |recue: &Recue| {
        let base = adresse.lock().unwrap().clone();
        let chemin = recue.chemin.split('?').next().unwrap_or_default().to_string();
        let mut connu = etat.lock().unwrap();
        match chemin.as_str() {
            "/.well-known/openid-configuration" => Envoi::json(
                200,
                &json!({ "issuer": base, "jwks_uri": format!("{base}/jwks"), "revocation_endpoint": format!("{base}/revoke") }),
            ),
            "/jwks" => Envoi::json(200, &json!({ "keys": [jwk.clone()] })),
            "/revoke" => {
                let jeton = champ(&formulaire(&recue.corps), "token").unwrap_or_default().to_string();
                connu.revoques.push(jeton);
                Envoi::json(200, &json!({}))
            }
            "/api/accounts/oauth/token" => {
                let champs = formulaire(&recue.corps);
                if champ(&champs, "grant_type") == Some("authorization_code") {
                    let defi = URL_SAFE_NO_PAD.encode(Sha256::digest(champ(&champs, "code_verifier").unwrap_or_default()));
                    let bon = champ(&champs, "code") == Some("le-code")
                        && champ(&champs, "client_id") == Some("oaiapp_essai")
                        && Some(defi.as_str()) == champ(&connu.autorisation, "code_challenge")
                        && champ(&champs, "redirect_uri") == champ(&connu.autorisation, "redirect_uri");
                    if !bon {
                        return Envoi::json(400, &json!({ "error": "invalid_grant" }));
                    }
                    let tete = URL_SAFE_NO_PAD.encode(json!({ "alg": "ES256", "kid": "cle-essai", "typ": "JWT" }).to_string());
                    let corps = URL_SAFE_NO_PAD.encode(
                        json!({
                            "iss": base, "aud": "oaiapp_essai", "sub": "utilisateur-1", "email": "lecteur@example.com",
                            "nonce": champ(&connu.autorisation, "nonce"), "exp": maintenant() / 1000 + 3600,
                        })
                        .to_string(),
                    );
                    let signature = paire.sign(&SystemRandom::new(), format!("{tete}.{corps}").as_bytes()).unwrap();
                    return Envoi::json(
                        200,
                        &json!({
                            "access_token": "acces-1", "refresh_token": "renouvellement-1",
                            "id_token": format!("{tete}.{corps}.{}", URL_SAFE_NO_PAD.encode(signature.as_ref())),
                            "token_type": "Bearer", "expires_in": 3600,
                            "scope": "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke",
                        }),
                    );
                }
                if connu.refuser_le_renouvellement {
                    return Envoi::json(400, &json!({ "error": { "code": "invalid_grant", "message": "Refresh token has expired" } }));
                }
                let donne = champ(&champs, "refresh_token").map(str::to_string);
                if connu.renouvellement_attendu.is_some() && connu.renouvellement_attendu != donne {
                    return Envoi::json(400, &json!({ "error": { "code": "refresh_token_reused", "message": "Already used" } }));
                }
                connu.renouvellements += 1;
                let n = connu.renouvellements + 1;
                connu.renouvellement_attendu = Some(format!("renouvellement-{n}"));
                let mut envoi = Envoi::json(200, &json!({ "access_token": format!("acces-{n}"), "refresh_token": format!("renouvellement-{n}"), "expires_in": 3600 }));
                envoi.pieces.insert(0, Piece::Pause(connu.renouvellement_lent));
                envoi
            }
            "/v1/models" => Envoi::json(
                200,
                &json!({ "models": [
                    { "slug": "gpt-essai", "display_name": "GPT Essai", "visibility": "list",
                      "supported_reasoning_levels": [{ "effort": "low" }, { "effort": "medium" }, "high", { "effort": "PAS BON" }] },
                    { "slug": "interne", "visibility": "hide" },
                    { "slug": "aveugle", "input_modalities": ["text"] },
                ] }),
            ),
            "/v1/responses" => {
                if connu.refuser_l_acces > 0 {
                    connu.refuser_l_acces -= 1;
                    return Envoi::json(401, &json!({ "detail": "non" }));
                }
                let demande = recue.json();
                if demande["model"] == "sans-resume" && demande.pointer("/reasoning/summary").is_some() {
                    return Envoi::json(400, &json!({ "error": { "message": "Unsupported parameter: reasoning.summary" } }));
                }
                let dernier = demande["input"].as_array().and_then(|entree| entree.last()).cloned().unwrap_or_default();
                let demande_texte = match &dernier["content"] {
                    Value::String(texte) => texte.clone(),
                    Value::Array(parties) => parties.iter().find_map(|partie| partie["text"].as_str()).unwrap_or_default().to_string(),
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => String::new(),
                };
                let evenement = |valeur: Value| (Some("x"), valeur.to_string());
                if demande_texte.starts_with("crée") {
                    return Envoi::sse(&[
                        evenement(json!({ "type": "response.output_item.added", "output_index": 1, "item": { "type": "function_call", "call_id": "call_1", "name": "axolithe.create_image", "arguments": "" } })),
                        evenement(json!({ "type": "response.function_call_arguments.delta", "output_index": 1, "delta": "{\"prompt\":\"A red" })),
                        evenement(json!({ "type": "response.function_call_arguments.delta", "output_index": 1, "delta": " boat\"}" })),
                        evenement(json!({ "type": "response.output_item.added", "output_index": 2, "item": { "type": "function_call", "call_id": "call_2", "name": "create_image", "arguments": "{}" } })),
                        evenement(json!({ "type": "response.completed", "response": { "usage": { "input_tokens": 120, "output_tokens": 12 } } })),
                    ]);
                }
                Envoi::sse(&[
                    evenement(json!({ "type": "response.reasoning_summary_text.delta", "delta": "Je salue." })),
                    evenement(json!({ "type": "response.reasoning_summary_part.added", "summary_index": 1 })),
                    evenement(json!({ "type": "response.output_text.delta", "delta": "Bon" })),
                    evenement(json!({ "type": "response.output_text.delta", "delta": "jour" })),
                    evenement(json!({ "type": "response.completed", "response": { "usage": { "input_tokens": 9000, "output_tokens": 2, "input_tokens_details": { "cached_tokens": 8704 } } } })),
                ])
            }
            _ => Envoi::json(404, &json!({})),
        }
    })
    .await;
    *base.lock().unwrap() = faux.base.clone();
    FauxChatGpt {
        faux,
        connu,
        ouvertes: Arc::default(),
        horloge: Arc::new(AtomicI64::new(maintenant())),
    }
}

impl FauxChatGpt {
    fn compte(&self, coffre: Arc<dyn Coffre>) -> Arc<CompteChatGpt> {
        let ouvertes = self.ouvertes.clone();
        let horloge = self.horloge.clone();
        CompteChatGpt::new(
            coffre,
            self.faux.base.clone(),
            format!("{}/v1", self.faux.base),
            Arc::new(move |adresse: &str| ouvertes.lock().unwrap().push(adresse.to_string())),
            Arc::new(move || horloge.load(Ordering::SeqCst)),
        )
    }

    fn derniere_ouverte(&self) -> Vec<(String, String)> {
        let adresse = self.ouvertes.lock().unwrap().last().cloned().unwrap();
        let parametres = formulaire(adresse.split_once('?').unwrap().1);
        self.connu.lock().unwrap().autorisation = parametres.clone();
        parametres
    }

    /// Le navigateur qui revient de la page de ChatGPT à celle d'Axolithe.
    async fn revenir(&self, requete: &str) -> (u16, String) {
        let parametres = self.derniere_ouverte();
        let retour = champ(&parametres, "redirect_uri").unwrap().to_string();
        let reponse = axolithe_net::client()
            .unwrap()
            .get(format!("{retour}?{requete}"))
            .send()
            .await
            .unwrap();
        let statut = reponse.status().as_u16();
        (statut, reponse.text().await.unwrap())
    }

    fn reponses(&self) -> Vec<Recue> {
        self.faux
            .recues()
            .into_iter()
            .filter(|recue| recue.chemin == "/v1/responses")
            .collect()
    }
}

fn fiche(coffre: &Arc<dyn Coffre>) -> Value {
    coffre
        .lire(NomDeCle::ChatGpt)
        .unwrap()
        .map(|texte| serde_json::from_str(&texte).unwrap())
        .unwrap_or(Value::Null)
}

async fn repondre(compte: &CompteChatGpt, texte: &str) -> Result<String, Echec> {
    let corps = json!({ "messages": [{ "role": "user", "content": texte }], "stream": true });
    let reglage = Reglage {
        modele: "gpt-essai".into(),
        ..Reglage::default()
    };
    let reponse = compte.repondre(&corps, &reglage, false, &Annulation::new()).await?;
    let (lus, fin) = morceaux(reponse).await;
    if let Some(echec) = fin {
        return Err(echec);
    }
    Ok(lus
        .iter()
        .filter_map(|lu| lu.pointer("/choices/0/delta/content").and_then(Value::as_str))
        .collect())
}

/// Le second clic d'un double clic arrive souvent une fois la première page ouverte : il ne la remplace pas. Plus tard,
/// c'est une demande neuve.
#[tokio::test]
async fn redemandee_a_l_instant_la_connexion_garde_sa_page() {
    let faux = faux_chatgpt().await;
    let compte = faux.compte(Arc::new(CoffreEnMemoire::default()));
    let premiere = compte.se_connecter().await.unwrap();
    compte.ouverte_a(Instant::now() + Duration::from_secs(3600));
    assert_eq!(compte.se_connecter().await.unwrap(), premiere);
    assert_eq!(faux.ouvertes.lock().unwrap().len(), 1);
    compte.ouverte_a(Instant::now().checked_sub(chatgpt::DOUBLE_CLIC).unwrap());
    assert_ne!(compte.se_connecter().await.unwrap(), premiere);
    assert_eq!(faux.ouvertes.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn la_connexion_de_la_voie_ouverte_le_jeton_verifie_les_jetons_dans_le_coffre() {
    let faux = faux_chatgpt().await;
    let coffre: Arc<dyn Coffre> = Arc::new(CoffreEnMemoire::default());
    let compte = faux.compte(coffre.clone());
    let jamais =
        json!({ "connected": false, "expired": false, "email": "", "plan": false, "pending": false, "error": "" });
    assert_eq!(compte.statut().await.unwrap(), jamais);
    // Deux demandes à la fois (un double clic) : une seule page d'Axolithe, une seule ouverte.
    let (une, deux) = tokio::join!(compte.se_connecter(), compte.se_connecter());
    assert_eq!(une.unwrap(), deux.unwrap());
    assert_eq!(faux.ouvertes.lock().unwrap().len(), 1);
    let parametres = faux.derniere_ouverte();
    let adresse = faux.ouvertes.lock().unwrap()[0].clone();
    assert!(adresse.starts_with(&format!("{}/api/accounts/authorize?", faux.faux.base)));
    let noms: Vec<&str> = parametres.iter().map(|(nom, _)| nom.as_str()).collect();
    assert_eq!(
        noms,
        [
            "client_id",
            "agent_name_hint",
            "ext_agent_host_id",
            "response_type",
            "redirect_uri",
            "scope",
            "resource",
            "state",
            "nonce",
            "code_challenge_method",
            "code_challenge"
        ]
    );
    assert_eq!(champ(&parametres, "client_id"), Some("dynamic_agent_client"));
    assert_eq!(champ(&parametres, "agent_name_hint"), Some("Axolithe"));
    assert_eq!(
        champ(&parametres, "scope"),
        Some("openid profile email offline_access resource.invoke chatgpt.tokens.use.direct")
    );
    assert_eq!(champ(&parametres, "resource"), Some("https://api.openai.com/v1"));
    let retour = champ(&parametres, "redirect_uri").unwrap();
    assert!(retour.starts_with("http://127.0.0.1:") && retour.ends_with("/auth/callback"));
    let hote = champ(&parametres, "ext_agent_host_id").unwrap().to_string();
    assert!(hote.starts_with("urn:uuid:") && hote.len() == 45);
    assert_eq!(compte.statut().await.unwrap()["pending"], true);
    // Une page d'une autre tentative est refusée ; la connexion attend toujours.
    let (statut, page) = faux.revenir("code=le-code&state=autre").await;
    assert_eq!(statut, 400);
    assert!(page.contains("ne correspond plus à une demande d’Axolithe"));
    let etat = champ(&parametres, "state").unwrap().to_string();
    let (statut, page) = faux
        .revenir(&format!(
            "code=le-code&state={etat}&client_id=oaiapp_essai&scope=openid"
        ))
        .await;
    assert_eq!(statut, 200, "{page}");
    assert!(page.contains("Axolithe est connecté à votre compte ChatGPT"));
    assert_eq!(
        compte.statut().await.unwrap(),
        json!({ "connected": true, "expired": false, "email": "lecteur@example.com", "plan": true, "pending": false, "error": "" })
    );
    let gardee = fiche(&coffre);
    assert_eq!(
        [
            &gardee["client_id"],
            &gardee["subject"],
            &gardee["access_token"],
            &gardee["ext_agent_host_id"]
        ],
        [
            &json!("oaiapp_essai"),
            &json!("utilisateur-1"),
            &json!("acces-1"),
            &json!(hote)
        ]
    );
    // Ses modèles, avec les forces que sa liste dit (aucune inventée), et s'il voit les images.
    let modeles = serde_json::to_value(compte.modeles(&Annulation::new()).await.unwrap()).unwrap();
    assert_eq!(
        modeles,
        json!([
            { "id": "gpt-essai", "name": "GPT Essai", "efforts": ["low", "medium", "high"], "vision": true },
            { "id": "aveugle", "name": "aveugle", "efforts": [], "vision": false },
        ])
    );

    // Une réponse : instructions, entrée, store false, ni température ni longueur ; lue comme des « chat completions ».
    let corps = json!({
        "messages": [
            { "role": "system", "content": "Tu es Axolithe." },
            { "role": "user", "content": [{ "type": "text", "text": "bonjour" }, { "type": "image_url", "image_url": { "url": PNG } }] },
        ],
        "stream": true, "temperature": 0.7, "max_tokens": 4096, "chat_template_kwargs": { "enable_thinking": false },
    });
    let reglage = Reglage {
        modele: "gpt-essai".into(),
        effort: String::new(),
        rapide: "low".into(),
    };
    let (lus, fin) = morceaux(
        compte
            .repondre(&corps, &reglage, false, &Annulation::new())
            .await
            .unwrap(),
    )
    .await;
    assert!(fin.is_none());
    let envoye = faux.reponses().last().unwrap().json();
    assert_eq!(envoye["instructions"], "Tu es Axolithe.");
    assert_eq!(
        (
            envoye["store"].clone(),
            envoye.get("temperature"),
            envoye["reasoning"].clone()
        ),
        (json!(false), None, json!({ "effort": "low", "summary": "auto" }))
    );
    assert_eq!(
        envoye["input"][0]["content"],
        json!([{ "type": "input_text", "text": "bonjour" }, { "type": "input_image", "image_url": PNG, "detail": "auto" }])
    );
    let dit = |cle: &str| {
        lus.iter()
            .filter_map(|lu| lu.pointer(&format!("/choices/0/delta/{cle}")).and_then(Value::as_str))
            .collect::<String>()
    };
    assert_eq!(
        (dit("content"), dit("reasoning_content")),
        ("Bonjour".to_string(), "Je salue.\n\n".to_string())
    );
    // Ce qui a été lu du cache, dit comme OpenAI le dit.
    assert_eq!(
        lus.last().unwrap()["usage"],
        json!({ "prompt_tokens": 9000, "completion_tokens": 2, "total_tokens": 9002, "prompt_tokens_details": { "cached_tokens": 8704 } })
    );

    // Un appel d'outil : le premier seulement, son nom sans l'espace, ses arguments au fil de l'eau.
    let (lus, _) = morceaux(
        compte
            .repondre(
                &json!({ "messages": [{ "role": "user", "content": "crée un bateau" }], "stream": true }),
                &reglage,
                false,
                &Annulation::new(),
            )
            .await
            .unwrap(),
    )
    .await;
    let appels: Vec<&Value> = lus
        .iter()
        .filter_map(|lu| lu.pointer("/choices/0/delta/tool_calls/0"))
        .collect();
    assert_eq!(appels[0]["id"], "call_1");
    assert_eq!(appels[0]["function"]["name"], "create_image");
    let arguments: String = appels
        .iter()
        .filter_map(|appel| appel.pointer("/function/arguments").and_then(Value::as_str))
        .collect();
    assert_eq!(arguments, "{\"prompt\":\"A red boat\"}");
    assert_eq!(
        lus.iter().rev().nth(1).unwrap()["choices"][0]["finish_reason"],
        "tool_calls"
    );

    // Près de sa fin, le jeton est renouvelé d'abord, et le nouveau sert.
    faux.horloge.fetch_add(3_590_000, Ordering::SeqCst);
    assert_eq!(repondre(&compte, "encore").await.unwrap(), "Bonjour");
    assert_eq!(
        faux.reponses().last().unwrap().entete("authorization"),
        Some("Bearer acces-2")
    );
    let renouvellement = faux
        .faux
        .recues()
        .into_iter()
        .rfind(|recue| recue.chemin == "/api/accounts/oauth/token")
        .unwrap();
    let champs = formulaire(&renouvellement.corps);
    assert_eq!(
        (champ(&champs, "grant_type"), champ(&champs, "client_id")),
        (Some("refresh_token"), Some("oaiapp_essai"))
    );

    // Expiré, demandé deux fois à la fois : un seul renouvellement.
    faux.horloge.fetch_add(3_590_000, Ordering::SeqCst);
    let avant = faux.connu.lock().unwrap().renouvellements;
    let (une, deux) = tokio::join!(repondre(&compte, "un"), repondre(&compte, "deux"));
    assert_eq!(
        (une.unwrap(), deux.unwrap()),
        ("Bonjour".to_string(), "Bonjour".to_string())
    );
    assert_eq!(faux.connu.lock().unwrap().renouvellements, avant + 1);
    // Refusé avant son heure (révoqué ailleurs) : renouvelé une fois, la demande refaite une fois.
    faux.connu.lock().unwrap().refuser_l_acces = 1;
    let demandes = faux.reponses().len();
    assert_eq!(repondre(&compte, "encore").await.unwrap(), "Bonjour");
    assert_eq!(faux.reponses().len(), demandes + 2);
    assert_eq!(faux.connu.lock().unwrap().renouvellements, avant + 2);

    // Déconnecté : révoqué chez OpenAI, les jetons et le compte partis, cet ordinateur gardé.
    assert_eq!(compte.se_deconnecter().await.unwrap(), json!({ "revoked": true }));
    assert_eq!(faux.connu.lock().unwrap().revoques, ["renouvellement-4"]);
    let apres = fiche(&coffre);
    for cle in [
        "access_token",
        "refresh_token",
        "id_token",
        "client_id",
        "email",
        "subject",
        "scopes",
    ] {
        assert!(apres.get(cle).is_none(), "{cle}");
    }
    assert_eq!(apres["ext_agent_host_id"], hote);
    compte.se_connecter().await.unwrap();
    let parametres = faux.derniere_ouverte();
    assert_eq!(
        (champ(&parametres, "client_id"), champ(&parametres, "agent_name_hint")),
        (Some("dynamic_agent_client"), Some("Axolithe"))
    );
    assert_eq!(champ(&parametres, "ext_agent_host_id"), Some(hote.as_str()));
    let etat = champ(&parametres, "state").unwrap().to_string();
    assert_eq!(faux.revenir(&format!("error=access_denied&state={etat}")).await.0, 400);
    assert_eq!(
        compte.statut().await.unwrap()["error"],
        "Connexion refusée dans la page de ChatGPT : rien n’a été enregistré."
    );
    let echec = repondre(&compte, "x").await.unwrap_err();
    assert!(echec.compte_perdu());
    assert_eq!(
        echec.probleme().texte(),
        "Connectez-vous d’abord à ChatGPT dans Paramètres › Cloud."
    );
}

#[tokio::test]
async fn un_compte_expire_le_dit_jusqu_a_la_reconnexion() {
    let faux = faux_chatgpt().await;
    let coffre: Arc<dyn Coffre> = Arc::new(CoffreEnMemoire::default());
    coffre
        .ecrire(
            NomDeCle::ChatGpt,
            &json!({ "client_id": "oaiapp_essai", "access_token": "vieux", "refresh_token": "parti", "expires_at": 0, "scopes": ["chatgpt.tokens.use.direct"], "ext_agent_host_id": "urn:uuid:x" }).to_string(),
        )
        .unwrap();
    faux.connu.lock().unwrap().refuser_le_renouvellement = true;
    let compte = faux.compte(coffre.clone());
    let echec = repondre(&compte, "x").await.unwrap_err();
    assert!(echec.compte_perdu());
    assert_eq!(
        echec.probleme().texte(),
        "La connexion à ChatGPT a expiré : reconnectez-vous dans Paramètres › Cloud."
    );
    let gardee = fiche(&coffre);
    assert_eq!(
        (
            gardee.get("access_token"),
            gardee.get("refresh_token"),
            &gardee["lapsed"]
        ),
        (None, None, &json!(true))
    );
    let statut = compte.statut().await.unwrap();
    assert_eq!(
        (statut["connected"].clone(), statut["expired"].clone()),
        (json!(false), json!(true))
    );
    // Reconnecté : le même enregistrement, la session repart, `expired` n'est plus dit.
    faux.connu.lock().unwrap().refuser_le_renouvellement = false;
    compte.se_connecter().await.unwrap();
    let parametres = faux.derniere_ouverte();
    assert_eq!(champ(&parametres, "client_id"), Some("oaiapp_essai"));
    assert_eq!(champ(&parametres, "agent_name_hint"), None);
    let etat = champ(&parametres, "state").unwrap().to_string();
    assert_eq!(faux.revenir(&format!("code=le-code&state={etat}")).await.0, 200);
    let statut = compte.statut().await.unwrap();
    assert_eq!(
        (statut["connected"].clone(), statut["expired"].clone()),
        (json!(true), json!(false))
    );
    assert_eq!(repondre(&compte, "x").await.unwrap(), "Bonjour");
}

/// Un compte connecté, son jeton d'accès à sa fin.
fn compte_a_renouveler(faux: &FauxChatGpt) -> (Arc<dyn Coffre>, Arc<CompteChatGpt>) {
    let coffre: Arc<dyn Coffre> = Arc::new(CoffreEnMemoire::default());
    let gardee = json!({
        "client_id": "oaiapp_essai", "access_token": "acces-1", "refresh_token": "renouvellement-1", "expires_at": 0,
        "scopes": ["chatgpt.tokens.use.direct"], "email": "lecteur@example.com",
    });
    coffre.ecrire(NomDeCle::ChatGpt, &gardee.to_string()).unwrap();
    let mut connu = faux.connu.lock().unwrap();
    connu.renouvellement_attendu = Some("renouvellement-1".into());
    connu.renouvellement_lent = Duration::from_millis(300);
    (coffre.clone(), faux.compte(coffre))
}

async fn renouvellement_demande(faux: &FauxChatGpt) {
    axolithe_essais::attendre_que("le renouvellement demandé", async || {
        match faux.connu.lock().unwrap().renouvellements {
            0 => Err(0),
            n => Ok(n),
        }
    })
    .await;
}

/// « Arrêter » pendant que la session se renouvelle : OpenAI a déjà repris l'ancien jeton. Le nouveau est gardé quand
/// même, sinon le message suivant disait la connexion expirée.
#[tokio::test]
async fn une_reponse_arretee_pendant_le_renouvellement_ne_perd_pas_la_session() {
    let faux = faux_chatgpt().await;
    let (coffre, compte) = compte_a_renouveler(&faux);
    let arret = Annulation::new();
    let corps = json!({ "messages": [{ "role": "user", "content": "x" }], "stream": true });
    let reglage = Reglage {
        modele: "gpt-essai".into(),
        ..Reglage::default()
    };
    let (reponse, ()) = tokio::join!(compte.repondre(&corps, &reglage, false, &arret), async {
        renouvellement_demande(&faux).await;
        arret.annuler();
    });
    assert!(matches!(reponse, Err(Echec::Arrete)));
    assert_eq!(repondre(&compte, "encore").await.unwrap(), "Bonjour");
    assert_eq!(fiche(&coffre)["refresh_token"], "renouvellement-2");
}

/// Déconnecté pendant que la session se renouvelle : elle ne revient pas derrière la déconnexion.
#[tokio::test]
async fn se_deconnecter_pendant_le_renouvellement_deconnecte() {
    let faux = faux_chatgpt().await;
    let (_, compte) = compte_a_renouveler(&faux);
    let (_, revoque) = tokio::join!(repondre(&compte, "x"), async {
        renouvellement_demande(&faux).await;
        compte.se_deconnecter().await.unwrap()
    });
    assert_eq!(revoque, json!({ "revoked": true }));
    let statut = compte.statut().await.unwrap();
    assert_eq!(
        (&statut["connected"], &statut["expired"]),
        (&json!(false), &json!(false))
    );
    assert_eq!(faux.connu.lock().unwrap().revoques, ["renouvellement-2"]);
}

#[tokio::test]
async fn un_modele_qui_refuse_le_resume_est_redemande_sans_la_force_gardee() {
    let faux = faux_chatgpt().await;
    let coffre: Arc<dyn Coffre> = Arc::new(CoffreEnMemoire::default());
    coffre
        .ecrire(
            NomDeCle::ChatGpt,
            &json!({ "access_token": "acces-1", "expires_at": maintenant() + 3_600_000 }).to_string(),
        )
        .unwrap();
    let compte = faux.compte(coffre);
    let reglage = Reglage {
        modele: "sans-resume".into(),
        effort: "high".into(),
        rapide: String::new(),
    };
    let reponse = compte
        .repondre(
            &json!({ "messages": [{ "role": "user", "content": "x" }] }),
            &reglage,
            false,
            &Annulation::new(),
        )
        .await
        .unwrap();
    let Reponse::Entiere(entiere) = reponse else { panic!() };
    assert_eq!(entiere["choices"][0]["message"]["content"], "Bonjour");
    let envoyees = faux.reponses();
    assert_eq!(envoyees.len(), 2);
    assert_eq!(envoyees[1].json()["reasoning"], json!({ "effort": "high" }));
}

#[test]
fn la_demande_responses_et_ses_formes() {
    let corps = json!({
        "messages": [
            { "role": "system", "content": "Consignes" },
            { "role": "user", "content": "crée un bateau" },
            { "role": "assistant", "content": "", "tool_calls": [{ "id": "call_1", "type": "function", "function": { "name": "create_image", "arguments": "{\"prompt\":\"boat\"}" } }] },
            { "role": "tool", "tool_call_id": "call_1", "content": "{\"status\":\"success\"}" },
        ],
        "tools": [{ "type": "function", "function": { "name": "create_image", "description": "Crée une image", "parameters": { "type": "object" } } }],
    });
    let requete = requete_responses(&corps, "gpt-essai", "", "", false);
    assert_eq!(
        requete["input"].as_array().unwrap()[1..],
        [
            json!({ "type": "function_call", "call_id": "call_1", "name": "create_image", "namespace": "axolithe", "arguments": "{\"prompt\":\"boat\"}" }),
            json!({ "type": "function_call_output", "call_id": "call_1", "output": "{\"status\":\"success\"}" }),
        ]
    );
    assert_eq!(requete["tools"][0]["type"], "namespace");
    assert_eq!(
        requete["tools"][0]["tools"][0],
        json!({ "type": "function", "name": "create_image", "description": "Crée une image", "parameters": { "type": "object" }, "strict": false })
    );
    assert_eq!(requete["parallel_tool_calls"], false);
    // La force choisie n'est jamais retirée en silence ; un tour rapide, la plus faible connue ; une demande brève,
    // pas de résumé.
    let allegee = requete_allegee(&requete_responses(&corps, "m", "high", "", false));
    assert_eq!(
        (allegee["reasoning"].clone(), allegee.get("tool_choice")),
        (json!({ "effort": "high" }), None)
    );
    let rapide = json!({ "messages": [{ "role": "user", "content": "x" }], "chat_template_kwargs": { "enable_thinking": false } });
    assert_eq!(
        requete_responses(&rapide, "m", "high", "minimal", false)["reasoning"]["effort"],
        "minimal"
    );
    assert!(
        requete_responses(&rapide, "m", "high", "", false)["reasoning"]
            .get("effort")
            .is_none()
    );
    assert_eq!(
        requete_responses(&rapide, "m", "high", "minimal", true)["reasoning"],
        json!({ "effort": "minimal" })
    );
    assert!(
        requete_responses(&rapide, "m", "high", "", true)
            .get("reasoning")
            .is_none()
    );
}

#[test]
fn les_refus_de_chatgpt_dits_a_l_utilisateur() {
    let dit = |statut, corps: Value| refus_chatgpt(statut, &json!(corps.to_string()));
    let perdu = dit(
        403,
        json!({ "error": { "code": "subscription_sharing_user_not_eligible" } }),
    );
    assert!(perdu.compte_perdu());
    assert_eq!(
        perdu.probleme().texte(),
        "Votre compte ChatGPT ne peut pas servir ici : il faut un abonnement ChatGPT Plus ou Pro."
    );
    assert_eq!(dit(401, json!({ "detail": "no" })).probleme().statut, 502);
    assert!(dit(401, json!({ "detail": "no" })).compte_perdu());
    assert!(
        dit(
            400,
            json!({ "error": { "message": "Unsupported value: reasoning.effort" } })
        )
        .probleme()
        .texte()
        .contains("ne prend pas la force")
    );
    assert!(
        refus_chatgpt(
            0,
            &json!({ "error": { "code": "rate_limit_exceeded", "message": "Rate limit reached" } })
        )
        .probleme()
        .texte()
        .starts_with("Trop de demandes")
    );
    assert_eq!(
        dit(503, json!({})).probleme().texte(),
        "Le service ChatGPT ne répond pas pour l’instant (erreur 503). Réessayez dans un moment."
    );
    assert_eq!(
        refus_chatgpt(418, &json!("pas  du json")).probleme().texte(),
        "ChatGPT refuse la demande (erreur 418) (pas du json)."
    );
    assert!(
        !dit(
            429,
            json!({ "error": { "code": "subscription_sharing_usage_limit_exceeded" } })
        )
        .compte_perdu()
    );
}

/// La limite de l'abonnement dure des heures, trop de demandes à la fois quelques secondes : seule la seconde se redemande.
#[test]
fn la_limite_de_l_abonnement_n_est_pas_trop_de_demandes() {
    let code = |erreur: Value| refus_chatgpt(429, &json!({ "error": erreur })).probleme().code;
    assert_eq!(
        code(json!({ "code": "subscription_sharing_usage_limit_exceeded" })),
        Code::ChatgptLimiteAtteinte
    );
    assert_eq!(code(json!({ "message": "Slow down" })), Code::ChatgptTropDeDemandes);
}

#[tokio::test]
async fn un_refus_de_repondre_se_lit() {
    let evenements = concat!(
        "data: {\"type\":\"response.refusal.delta\",\"delta\":\"Je ne peux pas \"}\n\n",
        "data: {\"type\":\"response.refusal.delta\",\"delta\":\"vous aider.\"}\n\n",
        "data: {\"type\":\"response.completed\",\"response\":{}}\n\n"
    );
    let lecteur = crate::reseau::LecteurSse::de(vec![Ok(evenements.into())], None);
    let entiere = crate::flux::entiere(chatgpt::morceaux(lecteur, false, Annulation::new()))
        .await
        .unwrap();
    assert_eq!(
        entiere.pointer("/choices/0/message/content"),
        Some(&json!("Je ne peux pas vous aider."))
    );
}

#[test]
fn la_signature_rs256_d_un_jeton() {
    // Un jeton signé par une clé RSA de 2048 bits jetée après (seules sa partie publique et la signature restent).
    let vecteur: Value = serde_json::from_str(include_str!("jeton-rs256.json")).unwrap();
    let jeton = vecteur["jeton"].as_str().unwrap();
    let (signe, signature) = jeton.rsplit_once('.').unwrap();
    let signature = URL_SAFE_NO_PAD.decode(signature).unwrap();
    let cle = json!({ "n": vecteur["n"], "e": vecteur["e"] });
    assert!(chatgpt::verifier(Some("RS256"), &cle, signe.as_bytes(), &signature));
    assert!(!chatgpt::verifier(Some("RS256"), &cle, b"autre", &signature));
    assert!(!chatgpt::verifier(Some("HS256"), &cle, signe.as_bytes(), &signature));
}

/// L'API Responses prend un identifiant d'appel de 64 caractères au plus ; l'historique en garde 128 d'un autre service.
#[test]
fn un_long_identifiant_d_un_autre_service_est_raccourci_pour_chatgpt() {
    let id = "a".repeat(128);
    let corps = json!({ "messages": [
        { "role": "user", "content": "Lis" },
        { "role": "assistant", "content": "", "tool_calls": [{ "id": id, "type": "function", "function": { "name": "read", "arguments": "{}" } }] },
        { "role": "tool", "tool_call_id": id, "content": "ok" },
    ] });
    let envoye = requete_responses(&corps, "m", "", "", false);
    let appel = envoye["input"][1]["call_id"].as_str().unwrap();
    assert!(appel.len() <= 64, "{appel}");
    assert_eq!(envoye["input"][2]["call_id"], json!(appel));
}
