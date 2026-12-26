//! Les connexions et leurs clés (tests/remote-chat.mjs, remote-review.mjs, openrouter.mjs) : la clé au coffre, jamais
//! dans la base ni rendue à la page ; jamais envoyée à une autre adresse ; une écriture qui ne pourrait pas garder
//! les autres connexions n'écrit rien. Puis la connexion à OpenRouter et le modèle du chat (ses options, son choix,
//! ses formes allégées).

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use axolithe_core::Annulation;
use axolithe_core::coffre::{Coffre, CoffreEnMemoire, NomDeCle};
use axolithe_core::file::Case;
use axolithe_store::Base;
use axolithe_store::reglages::{self, Cle};
use serde_json::{Value, json};
use uuid::Uuid;

use super::faux::{Envoi, Faux, Recue};
use crate::chatgpt::{self, CompteChatGpt};
use crate::claude::AccesClaude;
use crate::connexions::{
    Connexion, Connexions, adresse_du_service, cle_d_api, connexion_de, hote_proche, sur_cette_machine,
};
use crate::modele::{ModeleDistant, brouillon};
use crate::openrouter::{ConnexionOpenRouter, ROUTEUR_GRATUIT, refus_de_l_echange};
use crate::{Demande, Fournisseur};

struct Lieu {
    base: Base,
    coffre: Arc<dyn Coffre>,
    connexions: Arc<Connexions>,
    // Effacés après tout le reste : la base doit être fermée (Windows refuse sinon).
    _dossier: tempfile::TempDir,
}

fn lieu() -> Lieu {
    let dossier = tempfile::tempdir().unwrap();
    let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
    let coffre: Arc<dyn Coffre> = Arc::new(CoffreEnMemoire::default());
    let connexions = Arc::new(Connexions::new(base.clone(), coffre.clone()));
    Lieu {
        _dossier: dossier,
        base,
        coffre,
        connexions,
    }
}

async fn gardees(lieu: &Lieu) -> Value {
    reglages::lire(&lieu.base, Cle::Distants)
        .await
        .unwrap()
        .unwrap_or(Value::Null)
}

#[tokio::test]
async fn une_cle_est_au_coffre_jamais_dans_la_base_ni_rendue() {
    let lieu = lieu();
    let gardee = lieu
        .connexions
        .garder(&json!({ "preset": "mistral", "model": "mistral-medium-latest", "key": "Bearer sk-secret-1", "vision": true }))
        .await
        .unwrap();
    assert_eq!(
        [&gardee["name"], &gardee["baseUrl"], &gardee["hasKey"]],
        [&json!("Mistral"), &json!("https://api.mistral.ai/v1"), &json!(true)]
    );
    assert!(gardee.get("key").is_none());
    let id = Uuid::parse_str(gardee["id"].as_str().unwrap()).unwrap();
    let liste = lieu.connexions.liste().await.unwrap();
    assert!(!liste.to_string().contains("sk-secret"));
    // La page lit le fournisseur de chaque connexion, tel que les Autorisations le règlent.
    assert_eq!(
        (
            &liste["connections"][0]["fournisseur"],
            &liste["connections"][0]["proche"]
        ),
        (&json!("service:api.mistral.ai"), &json!(false))
    );
    assert!(!gardees(&lieu).await.to_string().contains("sk-secret"));
    assert_eq!(
        lieu.coffre.lire(NomDeCle::Connexion(id)).unwrap().as_deref(),
        Some("sk-secret-1")
    );
    assert_eq!(
        lieu.connexions.une(id).await.unwrap().cle,
        "sk-secret-1",
        "le « Bearer » collé avec elle est retiré"
    );
    // Enregistrée sans clé : celle gardée reste ; avec une vide : retirée.
    let mut saisie = gardee.clone();
    saisie["model"] = json!("mistral-large-latest");
    lieu.connexions.garder(&saisie).await.unwrap();
    assert_eq!(lieu.connexions.une(id).await.unwrap().cle, "sk-secret-1");
    saisie["key"] = json!("");
    lieu.connexions.garder(&saisie).await.unwrap();
    assert_eq!(lieu.connexions.une(id).await.unwrap().cle, "");
    lieu.connexions.choisir_active(Some(id)).await.unwrap();
    assert_eq!(lieu.connexions.active().await.unwrap().unwrap().connexion.id, id);
    lieu.connexions.retirer(id).await.unwrap();
    assert_eq!(
        lieu.connexions.liste().await.unwrap(),
        json!({ "connections": [], "active": null })
    );
}

#[tokio::test]
async fn une_cle_ne_va_jamais_a_une_autre_adresse() {
    let lieu = lieu();
    let premiere = lieu
        .connexions
        .garder(&json!({ "preset": "custom", "baseUrl": "https://a.example/v1", "model": "m", "key": "sk-secret-a1" }))
        .await
        .unwrap();
    let id = Uuid::parse_str(premiere["id"].as_str().unwrap()).unwrap();
    let mut ailleurs = premiere.clone();
    ailleurs["baseUrl"] = json!("https://b.example/v1");
    lieu.connexions.garder(&ailleurs).await.unwrap();
    assert_eq!(lieu.connexions.une(id).await.unwrap().cle, "");
    let autre = lieu
        .connexions
        .garder(&json!({ "preset": "custom", "baseUrl": "https://c.example/v1", "model": "m", "key": "sk-secret-c1" }))
        .await
        .unwrap();
    let mut meme_hote = autre.clone();
    meme_hote["baseUrl"] = json!("https://c.example/api/v1");
    lieu.connexions.garder(&meme_hote).await.unwrap();
    let autre_id = Uuid::parse_str(autre["id"].as_str().unwrap()).unwrap();
    assert_eq!(lieu.connexions.une(autre_id).await.unwrap().cle, "sk-secret-c1");
    // « Tester la connexion » d'une connexion dont l'adresse a changé dans l'éditeur : sans sa clé.
    let saisie =
        json!({ "id": autre_id.to_string(), "preset": "custom", "baseUrl": "https://d.example/v1", "model": "m" });
    assert_eq!(brouillon(&lieu.connexions, &saisie, false).await.unwrap().cle, "");
    let meme =
        json!({ "id": autre_id.to_string(), "preset": "custom", "baseUrl": "https://c.example/v2", "model": "m" });
    assert_eq!(
        brouillon(&lieu.connexions, &meme, false).await.unwrap().cle,
        "sk-secret-c1"
    );
    // La clé changée d'un fournisseur de la liste est dite (ses créations cloud sont coupées).
    let mut changees = lieu.connexions.cles_changees();
    let routeur = lieu
        .connexions
        .garder(&json!({ "preset": "openrouter", "model": "m", "key": "sk-or-v1-0123456789" }))
        .await
        .unwrap();
    assert!(changees.try_recv().is_err());
    let mut nouvelle = routeur.clone();
    nouvelle["key"] = json!("sk-or-v1-autre-0123");
    lieu.connexions.garder(&nouvelle).await.unwrap();
    assert_eq!(changees.try_recv().unwrap(), "openrouter");
    assert_eq!(
        lieu.coffre.lire(NomDeCle::OpenRouter).unwrap().as_deref(),
        Some("sk-or-v1-autre-0123")
    );
    // Un fournisseur de la liste n'a qu'une connexion : une nouvelle prend la place de la sienne.
    lieu.connexions
        .garder(&json!({ "preset": "openrouter", "model": "n" }))
        .await
        .unwrap();
    let routeurs: Vec<Value> = lieu.connexions.liste().await.unwrap()["connections"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|connexion| connexion["preset"] == "openrouter")
        .cloned()
        .collect();
    assert_eq!(routeurs.len(), 1);
    assert_eq!(
        (routeurs[0]["id"].clone(), routeurs[0]["model"].clone()),
        (routeur["id"].clone(), json!("n"))
    );
}

#[tokio::test]
async fn une_ecriture_garde_les_connexions_illisibles_et_refuse_une_liste_abimee() {
    let lieu = lieu();
    let saisie =
        json!({ "name": "Exemple", "preset": "custom", "baseUrl": "https://example.com/v1", "model": "model" });
    reglages::ecrire(&lieu.base, Cle::Distants, &json!({ "connections": "abîmé" }))
        .await
        .unwrap();
    for echec in [
        lieu.connexions.garder(&saisie).await.err(),
        lieu.connexions.choisir_active(None).await.err(),
    ] {
        assert_eq!(echec.unwrap().texte(), "Le fichier des connexions ne se lit pas.");
    }
    assert_eq!(gardees(&lieu).await, json!({ "connections": "abîmé" }));
    let ecartee = json!({ "name": "Exemple", "preset": "custom", "baseUrl": "http://example.com/v1", "model": "model", "id": Uuid::new_v4().to_string() });
    reglages::ecrire(
        &lieu.base,
        Cle::Distants,
        &json!({ "active": ecartee["id"], "connections": [ecartee] }),
    )
    .await
    .unwrap();
    assert_eq!(
        lieu.connexions.liste().await.unwrap(),
        json!({ "connections": [], "active": null })
    );
    let gardee = lieu.connexions.garder(&saisie).await.unwrap();
    assert_eq!(gardees(&lieu).await["active"], ecartee["id"]);
    lieu.connexions
        .retirer(Uuid::parse_str(gardee["id"].as_str().unwrap()).unwrap())
        .await
        .unwrap();
    assert_eq!(gardees(&lieu).await["connections"], json!([ecartee]));
    lieu.connexions.choisir_active(None).await.unwrap();
    assert_eq!(gardees(&lieu).await["connections"], json!([ecartee]));
}

#[test]
fn les_adresses_et_les_cles_ecrites() {
    assert_eq!(
        adresse_du_service(Some(&json!("https://openrouter.ai/api/v1/chat/completions/"))).unwrap(),
        "https://openrouter.ai/api/v1"
    );
    assert_eq!(
        adresse_du_service(Some(&json!(" http://127.0.0.1:11434/v1 "))).unwrap(),
        "http://127.0.0.1:11434/v1"
    );
    assert_eq!(
        adresse_du_service(Some(&json!("http://192.168.1.20:1234/v1/models"))).unwrap(),
        "http://192.168.1.20:1234/v1"
    );
    assert_eq!(
        adresse_du_service(Some(&json!("https://a.example/?x=1#y"))).unwrap(),
        "https://a.example"
    );
    let refus = |adresse: &str| adresse_du_service(Some(&json!(adresse))).unwrap_err().texte();
    assert!(refus("http://api.example.com/v1").contains("https://"));
    assert_eq!(
        refus("https://user:pass@api.example.com/v1"),
        "Mettez la clé dans son champ, pas dans l’adresse."
    );
    assert!(refus("ftp://a.example").starts_with("L’adresse du serveur commence par https://"));
    assert!(refus("pas une adresse").starts_with("Indiquez l’adresse complète"));
    assert_eq!(refus("https://a.example/\u{7}"), "Adresse du serveur invalide.");
    assert!(
        connexion_de(&json!({ "preset": "openai", "model": "" }))
            .unwrap_err()
            .texte()
            .starts_with("Indiquez le nom du modèle")
    );
    assert_eq!(
        connexion_de(&json!({ "preset": "openai", "model": "m", "contextSize": 100 }))
            .unwrap_err()
            .texte(),
        "Taille de contexte invalide."
    );
    assert_eq!(
        connexion_de(&json!({ "preset": "openai", "model": "m", "effort": "énorme" }))
            .unwrap_err()
            .texte(),
        "Force de réflexion invalide."
    );
    // Un mot que la liste d'un fournisseur propose s'enregistre, même inconnu d'Axolithe.
    assert!(connexion_de(&json!({ "preset": "openai", "model": "m", "effort": "ultra" })).is_ok());
    assert_eq!(
        connexion_de(&json!({ "preset": "openai", "model": "m", "id": "ABC" }))
            .unwrap_err()
            .texte(),
        "Identifiant de connexion invalide."
    );
    assert_eq!(connexion_de(&json!([1])).unwrap_err().texte(), "Connexion invalide.");
    let (_, claude) = connexion_de(&json!({ "preset": "claude", "name": "Mon Claude", "baseUrl": "https://ailleurs.example", "model": "m", "contextSize": 8192.0 })).unwrap();
    assert_eq!(
        (claude.nom.as_str(), claude.adresse.as_str(), claude.contexte),
        ("Claude", "https://api.anthropic.com", 8192)
    );
    assert_eq!(cle_d_api(Some(&json!("  bearer  sk-1 "))).unwrap(), "sk-1");
    assert_eq!(cle_d_api(Some(&json!("Bearerx"))).unwrap(), "Bearerx");
    assert!(
        cle_d_api(Some(&json!("sk 1")))
            .unwrap_err()
            .texte()
            .starts_with("La clé d’API ne contient pas d’espace")
    );
    let proches = [
        "localhost",
        "10.0.0.2",
        "nas.local",
        "nas",
        "box.lan",
        "192.168.1.2",
        "100.64.1.2",
        "[::1]",
        "fe80::1",
    ];
    assert!(proches.iter().all(|hote| hote_proche(hote)), "{proches:?}");
    for loin in [
        "api.openai.com",
        "10.example.com",
        "192.168.evil.com",
        "100.200.1.2",
        "8.8.8.8",
    ] {
        assert!(!hote_proche(loin), "{loin}");
    }
    assert!(sur_cette_machine("http://127.0.0.1:11434/v1") && sur_cette_machine("http://[::1]:1/v1"));
    assert!(!sur_cette_machine("http://127.example.com/v1") && !sur_cette_machine("http://192.168.1.2/v1"));
}

#[test]
fn le_fournisseur_d_une_connexion_est_son_compte_ou_l_hote_de_son_service() {
    let fournisseur = |saisie: Value| {
        let (_, champs) = connexion_de(&saisie).unwrap();
        Connexion {
            id: Uuid::new_v4(),
            champs,
        }
        .autorisation()
    };
    // OpenRouter reste OpenRouter, même quand il sert un modèle de Claude.
    assert_eq!(
        fournisseur(json!({"preset": "openrouter", "model": "anthropic/claude-sonnet-4.5"})),
        ("openrouter".to_string(), false)
    );
    assert_eq!(
        fournisseur(json!({"preset": "claude", "model": "claude-sonnet-4-5"})),
        ("claude".to_string(), false)
    );
    // Un service par son hôte (port compris s'il n'est pas celui d'usage), quel que soit son nom ou son modèle.
    let mistral = json!({"preset": "mistral", "baseUrl": "https://api.mistral.ai/v1", "model": "mistral-large"});
    assert_eq!(fournisseur(mistral), ("service:api.mistral.ai".to_string(), false));
    let autre_modele =
        json!({"preset": "custom", "name": "Le même", "baseUrl": "https://API.mistral.ai", "model": "x"});
    assert_eq!(fournisseur(autre_modele).0, "service:api.mistral.ai");
    // Un serveur de la maison ou de cette machine est proche.
    assert_eq!(
        fournisseur(json!({"preset": "custom", "baseUrl": "http://192.168.1.20:8080/v1", "model": "q"})),
        ("service:192.168.1.20:8080".to_string(), true)
    );
    assert_eq!(
        fournisseur(json!({"preset": "ollama", "baseUrl": "http://127.0.0.1:11434/v1", "model": "q"})),
        ("service:127.0.0.1:11434".to_string(), true)
    );
}

/// Un faux OpenRouter : l'échange du code, ses modèles, ses réponses.
async fn faux_openrouter() -> Faux {
    Faux::lancer(|recue: &Recue| {
        let chemin = recue.chemin.split('?').next().unwrap_or_default();
        match chemin {
            "/api/v1/auth/keys" => {
                let corps = recue.json();
                match corps["code"].as_str() {
                    Some("expire") => Envoi::json(403, &json!({ "error": { "message": "Authorization code expired" } })),
                    Some(_) if corps["code_challenge_method"] == "S256" => Envoi::json(200, &json!({ "key": "sk-or-v1-faite-0123456789", "user_id": "u" })),
                    _ => Envoi::json(400, &json!({ "error": { "message": "Invalid code_challenge_method" } })),
                }
            }
            "/api/v1/models" => {
                if recue.entete("authorization") != Some("Bearer sk-or-v1-faite-0123456789") {
                    return Envoi::json(401, &json!({ "error": { "message": "No auth credentials found" } }));
                }
                Envoi::json(
                    200,
                    &json!({ "data": [
                        { "id": "paid/model", "supported_parameters": ["tools", "reasoning"], "architecture": { "input_modalities": ["text", "image"] }, "context_length": 200_000 },
                        { "id": "open/model:free", "name": "Ouvert" },
                        { "id": "no/tools", "supported_parameters": ["temperature"] },
                    ] }),
                )
            }
            "/api/v1/chat/completions" => {
                let corps = recue.json();
                if corps.get("reasoning").is_some() && corps["model"] == "refuse/force" {
                    return Envoi::json(400, &json!({ "error": { "message": "Provider returned error" } }));
                }
                Envoi::sse(&[
                    (None, json!({ "choices": [{ "delta": { "content": "ok" }, "finish_reason": "stop" }] }).to_string()),
                    (None, "[DONE]".into()),
                ])
            }
            _ => Envoi::json(404, &json!({ "error": { "message": "Not found" } })),
        }
    })
    .await
}

fn modele_distant(lieu: &Lieu, horloge: Arc<AtomicI64>) -> ModeleDistant {
    let chatgpt = CompteChatGpt::new(
        lieu.coffre.clone(),
        "http://127.0.0.1:9".into(),
        "http://127.0.0.1:9/v1".into(),
        Arc::new(|_: &str| {}),
        chatgpt::horloge_du_systeme(),
    );
    let claude = AccesClaude {
        adresse: "http://127.0.0.1:9".into(),
        reessais: 0,
    };
    ModeleDistant::new(
        lieu.connexions.clone(),
        chatgpt,
        claude,
        Arc::new(move || horloge.load(Ordering::SeqCst)),
    )
}

#[tokio::test]
async fn la_connexion_a_openrouter_puis_son_modele_choisi_dans_la_barre() {
    let lieu = lieu();
    let faux = faux_openrouter().await;
    let ouvertes: Arc<Mutex<Vec<String>>> = Arc::default();
    let dites: Arc<Mutex<Vec<Uuid>>> = Arc::default();
    let (ouvrir, dire) = (ouvertes.clone(), dites.clone());
    let connexion = ConnexionOpenRouter::new(
        lieu.connexions.clone(),
        format!("{}/openrouter", faux.base),
        format!("{}/api/v1", faux.base),
        Arc::new(move |adresse: &str| ouvrir.lock().unwrap().push(adresse.into())),
        Arc::new(move |id| {
            dire.lock().unwrap().push(id);
            Box::pin(async {})
        }),
    );
    assert_eq!(
        connexion.statut(),
        json!({ "pending": false, "error": "", "created": null })
    );
    let adresse = connexion.commencer().await.unwrap()["url"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(ouvertes.lock().unwrap().as_slice(), std::slice::from_ref(&adresse));
    let (debut, requete) = adresse.split_once('?').unwrap();
    assert_eq!(debut, format!("{}/openrouter/auth", faux.base));
    let parametres: Vec<(String, String)> = url::form_urlencoded::parse(requete.as_bytes()).into_owned().collect();
    let noms: Vec<&str> = parametres.iter().map(|(nom, _)| nom.as_str()).collect();
    assert_eq!(
        noms,
        [
            "callback_url",
            "code_challenge",
            "code_challenge_method",
            "key_label",
            "state"
        ]
    );
    let valeur = |nom: &str| parametres.iter().find(|(sien, _)| sien == nom).unwrap().1.clone();
    assert_eq!(
        (
            valeur("code_challenge_method"),
            valeur("key_label"),
            valeur("code_challenge").len()
        ),
        ("S256".into(), "Axolithe".into(), 43)
    );
    let retour = valeur("callback_url");
    assert!(retour.starts_with("http://localhost:") && retour.ends_with("/openrouter/callback"));
    let port = retour
        .trim_start_matches("http://localhost:")
        .split('/')
        .next()
        .unwrap()
        .to_string();
    let retour = format!("http://127.0.0.1:{port}/openrouter/callback");
    let client = axolithe_net::client().unwrap();
    assert_eq!(
        client
            .get(format!("http://127.0.0.1:{port}/autre"))
            .send()
            .await
            .unwrap()
            .status(),
        404
    );
    // Un navigateur qui lit la page d'avance ne finit rien et ne dépense pas le code.
    for (nom, valeur) in [("Sec-Purpose", "prefetch"), ("Purpose", "prefetch")] {
        let reponse = client
            .get(format!("{retour}?code=x&state={}", valeur))
            .header(nom, valeur)
            .send()
            .await
            .unwrap();
        assert_eq!(reponse.status(), 503);
    }
    // Une page d'une autre tentative : refusée, rien d'échangé.
    let perimee = client.get(format!("{retour}?code=x&state=autre")).send().await.unwrap();
    assert_eq!(perimee.status(), 400);
    assert!(
        perimee
            .text()
            .await
            .unwrap()
            .contains("ne correspond plus à une demande d’Axolithe")
    );
    assert_eq!(connexion.statut()["pending"], true);
    let revenu = client
        .get(format!("{retour}?code=bon&state={}", valeur("state")))
        .send()
        .await
        .unwrap();
    assert_eq!(revenu.status(), 200);
    assert!(
        revenu
            .text()
            .await
            .unwrap()
            .contains("Axolithe est connecté à votre compte OpenRouter")
    );
    let echange = faux
        .recues()
        .into_iter()
        .find(|recue| recue.chemin == "/api/v1/auth/keys")
        .unwrap()
        .json();
    let cles: Vec<&String> = echange.as_object().unwrap().keys().collect();
    assert_eq!(cles, ["code", "code_verifier", "code_challenge_method"]);
    use base64::Engine as _;
    use sha2::Digest as _;
    let defi = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(sha2::Sha256::digest(echange["code_verifier"].as_str().unwrap()));
    assert_eq!(defi, valeur("code_challenge"));
    let statut = connexion.statut();
    assert_eq!(
        (statut["pending"].clone(), statut["error"].clone()),
        (json!(false), json!(""))
    );
    let faite = lieu.connexions.liste().await.unwrap()["connections"][0].clone();
    assert_eq!(
        [
            &faite["id"],
            &faite["preset"],
            &faite["name"],
            &faite["baseUrl"],
            &faite["model"],
            &faite["hasKey"]
        ],
        [
            &statut["created"],
            &json!("openrouter"),
            &json!("OpenRouter"),
            &json!(format!("{}/api/v1", faux.base)),
            &json!(ROUTEUR_GRATUIT),
            &json!(true)
        ]
    );
    assert_eq!(
        lieu.coffre.lire(NomDeCle::OpenRouter).unwrap().as_deref(),
        Some("sk-or-v1-faite-0123456789")
    );
    let id = Uuid::parse_str(faite["id"].as_str().unwrap()).unwrap();
    assert_eq!(dites.lock().unwrap().as_slice(), [id]);
    // Fini : la page d'Axolithe n'écoute plus.
    assert!(
        client
            .get(format!("{retour}?code=x&state={}", valeur("state")))
            .send()
            .await
            .is_err()
    );

    // Le modèle du chat : ses modèles avec la clé gardée, les gratuits d'abord, l'outil exigé.
    let horloge = Arc::new(AtomicI64::new(1_000_000));
    let chat = modele_distant(&lieu, horloge.clone());
    assert!(
        chat.utiliser(Some(id)).await.unwrap(),
        "le modèle local quitte la carte"
    );
    let options = chat.options(false, &Annulation::new()).await.unwrap();
    let ids: Vec<&str> = options["models"]
        .as_array()
        .unwrap()
        .iter()
        .map(|modele| modele["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, [ROUTEUR_GRATUIT, "open/model:free", "paid/model"]);
    assert_eq!(
        (options["effort"].clone(), options["efforts"].clone()),
        (json!(""), json!([]))
    );
    let options = chat.choisir(Some(&json!("paid/model")), None).await.unwrap();
    assert_eq!(
        (
            options["model"].clone(),
            options["effort"].clone(),
            options["efforts"].clone()
        ),
        (json!("paid/model"), json!("medium"), json!(["low", "medium", "high"]))
    );
    let decrit = chat.decrire().unwrap();
    assert_eq!(
        (
            decrit["vision"].clone(),
            decrit["contextSize"].clone(),
            decrit["kind"].clone(),
            decrit["leaves"].clone()
        ),
        (json!(true), json!(200_000), json!("openrouter"), json!(false))
    );
    assert_eq!(
        chat.choisir(Some(&json!("inconnu/modele")), None)
            .await
            .unwrap_err()
            .texte(),
        "Ce modèle n’est pas proposé par ce service."
    );
    assert_eq!(
        chat.choisir(None, Some(&json!("max"))).await.unwrap_err().texte(),
        "Cette force de réflexion n’est pas proposée pour ce modèle."
    );
    // Reconnecté : la même connexion, son modèle gardé, sa clé remplacée.
    let encore = connexion.commencer().await.unwrap()["url"]
        .as_str()
        .unwrap()
        .to_string();
    let parametres: Vec<(String, String)> = url::form_urlencoded::parse(encore.split_once('?').unwrap().1.as_bytes())
        .into_owned()
        .collect();
    let valeur = |nom: &str| parametres.iter().find(|(sien, _)| sien == nom).unwrap().1.clone();
    let port = valeur("callback_url")
        .trim_start_matches("http://localhost:")
        .split('/')
        .next()
        .unwrap()
        .to_string();
    let refus = client
        .get(format!("http://127.0.0.1:{port}/openrouter/callback"))
        .send()
        .await
        .unwrap();
    assert_eq!(refus.status(), 400, "refusée dans la page : sans code ni état");
    assert_eq!(
        connexion.statut()["error"],
        "Connexion refusée dans la page d’OpenRouter : aucune clé n’a été créée."
    );
    let encore = connexion.commencer().await.unwrap()["url"]
        .as_str()
        .unwrap()
        .to_string();
    let parametres: Vec<(String, String)> = url::form_urlencoded::parse(encore.split_once('?').unwrap().1.as_bytes())
        .into_owned()
        .collect();
    let valeur = |nom: &str| parametres.iter().find(|(sien, _)| sien == nom).unwrap().1.clone();
    assert_eq!(
        connexion.statut(),
        json!({ "pending": true, "error": "", "created": null })
    );
    let port = valeur("callback_url")
        .trim_start_matches("http://localhost:")
        .split('/')
        .next()
        .unwrap()
        .to_string();
    let expire = client
        .get(format!(
            "http://127.0.0.1:{port}/openrouter/callback?code=expire&state={}",
            valeur("state")
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(expire.status(), 400);
    assert_eq!(
        connexion.statut()["error"],
        "Le code de connexion d’OpenRouter a expiré (dix minutes). Recommencez."
    );
    let liste = lieu.connexions.liste().await.unwrap();
    assert_eq!(
        (
            liste["connections"].as_array().unwrap().len(),
            liste["connections"][0]["model"].clone()
        ),
        (1, json!("paid/model"))
    );
    let encore = connexion.commencer().await.unwrap()["url"]
        .as_str()
        .unwrap()
        .to_string();
    // Le second clic d'un double clic, une fois la page ouverte : la même, ouverte une seule fois.
    let deja = ouvertes.lock().unwrap().len();
    connexion.ouverte_a(std::time::Instant::now() + std::time::Duration::from_secs(3600));
    assert_eq!(connexion.commencer().await.unwrap()["url"], encore);
    assert_eq!(ouvertes.lock().unwrap().len(), deja);
    // Annulée avant de revenir : sa page n'écoute plus.
    connexion.annuler();
    assert_eq!(connexion.statut()["pending"], false);
    let parametres: Vec<(String, String)> = url::form_urlencoded::parse(encore.split_once('?').unwrap().1.as_bytes())
        .into_owned()
        .collect();
    let port = parametres[0]
        .1
        .trim_start_matches("http://localhost:")
        .split('/')
        .next()
        .unwrap()
        .to_string();
    assert!(
        client
            .get(format!("http://127.0.0.1:{port}/openrouter/callback"))
            .send()
            .await
            .is_err()
    );
}

#[tokio::test]
async fn un_refus_passager_ne_laisse_plus_la_force_de_cote_jusqu_a_la_fermeture() {
    let lieu = lieu();
    let refus = Arc::new(Mutex::new(0usize));
    let reste = refus.clone();
    let faux = Faux::lancer(move |recue: &Recue| {
        if recue.chemin.ends_with("/models") {
            return Envoi::json(
                200,
                &json!({ "data": [{ "id": "a/m", "supported_parameters": ["tools", "reasoning"] }] }),
            );
        }
        let mut reste = reste.lock().unwrap();
        if *reste > 0 {
            *reste -= 1;
            return Envoi::json(400, &json!({ "error": { "message": "Provider returned error" } }));
        }
        Envoi::sse(&[
            (
                None,
                json!({ "choices": [{ "delta": { "content": "ok" }, "finish_reason": "stop" }] }).to_string(),
            ),
            (None, "[DONE]".into()),
        ])
    })
    .await;
    let horloge = Arc::new(AtomicI64::new(1_000_000));
    let chat = modele_distant(&lieu, horloge.clone());
    let gardee = lieu
        .connexions
        .garder(&json!({ "preset": "openrouter", "baseUrl": format!("{}/api/v1", faux.base), "model": "a/m", "key": "sk-or-v1-0123456789" }))
        .await
        .unwrap();
    chat.utiliser(Some(Uuid::parse_str(gardee["id"].as_str().unwrap()).unwrap()))
        .await
        .unwrap();
    chat.choisir(None, Some(&json!("high"))).await.unwrap();
    let corps = json!({ "messages": [{ "role": "user", "content": "bonjour" }], "stream": true, "temperature": 0.7, "stream_options": { "include_usage": true } });
    let demander = || async {
        let avant = faux.nombre();
        let reponse = chat
            .repondre(Demande {
                corps: corps.clone(),
                breve: false,
                case: Case::default(),
                annulation: Annulation::new(),
            })
            .await;
        if let Ok(reponse) = reponse {
            super::compatible::morceaux(reponse).await;
        }
        faux.recues()[avant..]
            .iter()
            .map(|recue| {
                recue
                    .json()
                    .pointer("/reasoning/effort")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .collect::<Vec<_>>()
    };
    let haut = || Some("high".to_string());
    assert_eq!(demander().await, [haut()]);
    assert_eq!(chat.options(false, &Annulation::new()).await.unwrap()["ignored"], false);
    // Refusée deux fois puis prise sous sa forme la plus légère, sans la force : gardée, et la barre le dit.
    *refus.lock().unwrap() = 2;
    assert_eq!(demander().await, [haut(), haut(), None]);
    assert_eq!(demander().await, [None]);
    assert_eq!(chat.options(false, &Annulation::new()).await.unwrap()["ignored"], true);
    // Un quart d'heure plus tard, la demande entière est réessayée.
    horloge.fetch_add(14 * 60_000, Ordering::SeqCst);
    assert_eq!(demander().await, [None]);
    horloge.fetch_add(2 * 60_000, Ordering::SeqCst);
    assert_eq!(demander().await, [haut()]);
    // L'utilisateur choisit une force dans la barre : la demande entière tout de suite.
    *refus.lock().unwrap() = 2;
    assert_eq!(demander().await, [haut(), haut(), None]);
    assert_eq!(
        chat.choisir(None, Some(&json!("medium"))).await.unwrap()["ignored"],
        false
    );
    assert_eq!(demander().await, [Some("medium".to_string())]);
    // Une demande brève qui doit s'alléger ne change pas la forme de la conversation.
    *refus.lock().unwrap() = 2;
    let breve = chat
        .repondre(Demande {
            corps: json!({ "messages": [], "stream": false, "temperature": 0.2 }),
            breve: true,
            case: Case::default(),
            annulation: Annulation::new(),
        })
        .await;
    assert!(breve.is_ok());
    assert_eq!(demander().await, [Some("medium".to_string())]);
    // Le contexte d'un modèle distant : estimé.
    assert_eq!(chat.compter(&corps).await.unwrap().precision, crate::Precision::Rough);
}

#[test]
fn un_refus_de_l_echange_dit_a_l_utilisateur() {
    let dit = |statut, corps: &str| refus_de_l_echange(statut, &json!(corps)).texte();
    assert!(
        dit(403, r#"{"error":{"message":"Invalid code or code_verifier"}}"#)
            .starts_with("OpenRouter refuse le code de connexion")
    );
    assert!(dit(503, "").contains("ne répond pas pour l’instant (erreur 503)"));
    assert!(dit(405, "Method Not Allowed").contains("erreur 405) (Method Not Allowed)"));
    assert!(
        [403, 400, 500]
            .iter()
            .all(|statut| refus_de_l_echange(*statut, &json!("")).statut == 502)
    );
}
