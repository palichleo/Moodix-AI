//! Les modèles distants par le serveur lancé pour de vrai (tests/remote-chat.mjs, remote-review.mjs, claude.mjs,
//! openrouter.mjs) : les connexions, leur clé jamais rendue à la page, « Tester la connexion », la liste des
//! modèles, le choix pour le chat et l'état qui le dit. Un faux service sur 127.0.0.1 : aucun appel ne sort.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::sync::{Arc, Mutex};

use axolithe_core::chemins::Dossiers;
use axolithe_essais::{AU_PLUS, PortMuet, attendre_que};
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const CLE: &str = "sk-essai-du-serveur-0123456789";

async fn demander(lance: &Lance, ligne: &str, corps: Option<Value>) -> (u16, Value) {
    let corps = corps.map(|corps| corps.to_string()).unwrap_or_default();
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAuthorization: Bearer {}\r\n\r\n{corps}",
        lance.adresse.port(),
        corps.len(),
        lance.etat.jeton
    );
    flux.write_all(texte.as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|morceau| morceau == b"\r\n\r\n").unwrap();
    let statut = String::from_utf8_lossy(&octets[..fin])
        .split(' ')
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    let corps = String::from_utf8_lossy(&octets[fin + 4..]).into_owned();
    (statut, serde_json::from_str(&corps).unwrap_or(Value::String(corps)))
}

async fn poster(lance: &Lance, chemin: &str, corps: Value) -> (u16, Value) {
    demander(lance, &format!("POST {chemin}"), Some(corps)).await
}

async fn lire(lance: &Lance, chemin: &str) -> (u16, Value) {
    demander(lance, &format!("GET {chemin}"), None).await
}

/// Un faux service « compatible OpenAI » : sa liste de modèles et ses réponses, la clé vérifiée. Rend son adresse et
/// les en-têtes `Authorization` reçus.
async fn faux_service() -> (String, Arc<Mutex<Vec<String>>>) {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/v1", ecoute.local_addr().unwrap());
    let cles: Arc<Mutex<Vec<String>>> = Arc::default();
    let vues = cles.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut flux, _)) = ecoute.accept().await else {
                continue;
            };
            let vues = vues.clone();
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut morceau = [0u8; 4096];
                let (tete, reste) = loop {
                    let n = flux.read(&mut morceau).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    lu.extend_from_slice(&morceau[..n]);
                    if let Some(fin) = lu.windows(4).position(|f| f == b"\r\n\r\n") {
                        break (String::from_utf8_lossy(&lu[..fin]).into_owned(), lu[fin + 4..].to_vec());
                    }
                };
                let longueur: usize = tete
                    .lines()
                    .find_map(|ligne| {
                        ligne
                            .to_lowercase()
                            .strip_prefix("content-length:")
                            .map(|n| n.trim().parse().unwrap_or(0))
                    })
                    .unwrap_or(0);
                let mut corps = reste;
                while corps.len() < longueur {
                    let n = flux.read(&mut morceau).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    corps.extend_from_slice(&morceau[..n]);
                }
                let cle = tete
                    .lines()
                    .find_map(|ligne| {
                        ligne
                            .strip_prefix("authorization: ")
                            .or_else(|| ligne.strip_prefix("Authorization: "))
                    })
                    .unwrap_or_default()
                    .to_string();
                vues.lock().unwrap().push(cle.clone());
                let chemin = tete.split(' ').nth(1).unwrap_or_default().to_string();
                let (statut, reponse) = if cle != format!("Bearer {CLE}") {
                    (401, json!({ "error": { "message": "Clé refusée." } }))
                } else if chemin.ends_with("/models") {
                    (
                        200,
                        json!({ "object": "list", "data": [{ "id": "essai-2", "name": "Essai : Deux" }, { "id": "essai-1" }] }),
                    )
                } else {
                    (
                        200,
                        json!({ "choices": [{ "index": 0, "message": { "role": "assistant", "content": "OK" }, "finish_reason": "stop" }] }),
                    )
                };
                let corps = reponse.to_string();
                let texte = format!(
                    "HTTP/1.1 {statut} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{corps}",
                    corps.len()
                );
                let _ = flux.write_all(texte.as_bytes()).await;
            });
        }
    });
    (base, cles)
}

#[tokio::test]
async fn un_modele_d_un_autre_service_est_pris_avec_lui_ou_rien_ne_change() {
    let donnees = axolithe_essais::dossier().unwrap();
    let public = axolithe_essais::dossier().unwrap();
    std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
    let lance = lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap();
    let muet = PortMuet::new().unwrap();
    let en_panne = format!("http://127.0.0.1:{}/v1", muet.port());
    let (ici, ailleurs) = (faux_service().await.0, faux_service().await.0);
    let mut ids = Vec::new();
    for adresse in [&ici, &en_panne, &ailleurs] {
        let connexion =
            json!({ "preset": "custom", "name": "Service", "baseUrl": adresse, "model": "essai-1", "key": CLE });
        let (statut, garde) = poster(&lance, "/api/remote/save", connexion).await;
        assert_eq!(statut, 200, "{garde}");
        ids.push(garde["saved"]["id"].clone());
    }
    let en_usage = async || {
        let distant = lire(&lance, "/api/status").await.1["remote"].take();
        (distant["id"].clone(), distant["model"].clone())
    };
    // Le modèle local répond : un service en panne ne le remplace pas.
    let choix = |rang: usize, modele: &str| json!({ "id": ids[rang], "model": modele });
    let (statut, panne) = poster(&lance, "/api/remote/choice", choix(1, "essai-2")).await;
    assert_ne!(statut, 200, "{panne}");
    assert_eq!(en_usage().await, (Value::Null, Value::Null));
    // Un service répond : ni celui en panne, ni un modèle que l'autre ne propose pas.
    assert_eq!(poster(&lance, "/api/remote/choice", choix(0, "essai-2")).await.0, 200);
    for refuse in [choix(1, "essai-2"), choix(2, "inconnu")] {
        assert_ne!(poster(&lance, "/api/remote/choice", refuse).await.0, 200);
        assert_eq!(en_usage().await, (ids[0].clone(), json!("essai-2")));
    }
    let (statut, pris) = poster(&lance, "/api/remote/choice", choix(2, "essai-2")).await;
    assert_eq!((statut, &pris["options"]["model"]), (200, &json!("essai-2")));
    assert_eq!(en_usage().await, (ids[2].clone(), json!("essai-2")));
}

/// La jauge compte ce que le modèle reçoit : les consignes, que le résumé du début ne remplace pas, et les outils de l'agent.
#[tokio::test(flavor = "multi_thread")]
async fn la_jauge_compte_les_consignes_apres_un_resume_et_les_outils_de_l_agent() {
    let donnees = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(donnees.path()).await;
    let service = faux_service().await.0;
    let connexion =
        json!({ "preset": "custom", "name": "Service", "baseUrl": service, "model": "essai-1", "key": CLE });
    let id = poster(&lance, "/api/remote/save", connexion).await.1["saved"]["id"].clone();
    let choix = json!({ "id": id, "model": "essai-1" });
    assert_eq!(poster(&lance, "/api/remote/choice", choix).await.0, 200);
    let jauge = async |messages: Value| {
        let demande = json!({ "messages": messages, "tools": true, "resources": true, "project": "inbox" });
        let (statut, vue) = poster(&lance, "/api/context", demande).await;
        assert_eq!(statut, 200, "{vue}");
        vue["used"].as_u64().unwrap_or_else(|| panic!("pas de compte : {vue}"))
    };
    let consignes = json!({ "role": "system", "content": "consigne ".repeat(4_000) });
    let court = json!({ "role": "user", "content": "Et maintenant ?" });
    let entiere = jauge(json!([consignes, court])).await;
    let mut suite = court.clone();
    suite["allege"] = json!({ "resume": "<conversation-summary>Un phare.</conversation-summary>" });
    let ancien = json!({ "role": "user", "content": "Un phare." });
    let reponse = json!({ "role": "assistant", "content": "Voici." });
    let resumee = jauge(json!([consignes, ancien, reponse, suite])).await;
    assert!((entiere..entiere + 200).contains(&resumee), "{entiere} puis {resumee}");
    let sans_agent = json!({ "agent": false });
    assert_eq!(poster(&lance, "/api/agent/settings", sans_agent).await.0, 200);
    let sans_agent = jauge(json!([consignes, court])).await;
    assert!(
        sans_agent + 2_000 < entiere,
        "{sans_agent} sans l'agent, {entiere} avec"
    );
    // Une autre conversation où chercher : `recall` part aussi, et se compte.
    let autre = json!({ "id": "11111111-2222-4333-8444-555555555555", "projectId": "inbox", "messages": [court] });
    assert_eq!(poster(&lance, "/api/history/save", autre).await.0, 200);
    let avec_recall = jauge(json!([consignes, court])).await;
    assert!(
        (sans_agent + 100..sans_agent + 600).contains(&avec_recall),
        "{sans_agent} puis {avec_recall}"
    );
}

#[tokio::test]
async fn les_connexions_par_le_serveur_et_la_cle_jamais_rendue() {
    let donnees = axolithe_essais::dossier().unwrap();
    let public = axolithe_essais::dossier().unwrap();
    std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
    let lance = lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap();
    let (adresse, cles) = faux_service().await;
    let hote = adresse
        .trim_start_matches("http://")
        .trim_end_matches("/v1")
        .to_string();

    let (statut, vue) = lire(&lance, "/api/remote").await;
    assert_eq!(statut, 200);
    assert_eq!(
        (vue["connections"].clone(), vue["active"].clone()),
        (json!([]), Value::Null)
    );
    let presets: Vec<&String> = vue["presets"].as_object().unwrap().keys().collect();
    assert_eq!(
        presets,
        [
            "openrouter",
            "openai",
            "mistral",
            "groq",
            "ollama",
            "lmstudio",
            "custom",
            "chatgpt",
            "claude"
        ]
    );
    assert_eq!(
        vue["presets"]["claude"],
        json!({ "name": "Claude", "baseUrl": "https://api.anthropic.com", "key": true })
    );
    assert_eq!(
        vue["chatgpt"],
        json!({ "connected": false, "expired": false, "email": "", "plan": false, "pending": false, "error": "" })
    );
    assert_eq!(
        vue["openrouter"],
        json!({ "pending": false, "error": "", "created": null })
    );
    assert_eq!(lire(&lance, "/api/remote/options").await.1, json!({ "options": null }));

    // « Tester la connexion » : une clé fausse, la bonne, un serveur absent.
    let editeur = |cle: &str| json!({ "preset": "custom", "baseUrl": adresse, "model": "essai-1", "key": cle });
    let (statut, refus) = poster(&lance, "/api/remote/test", editeur("fausse")).await;
    assert_eq!(statut, 502);
    assert!(
        refus["error"]
            .as_str()
            .unwrap()
            .starts_with(&format!("La clé d’API est refusée par {hote}"))
    );
    assert_eq!(
        poster(&lance, "/api/remote/test", editeur(CLE)).await,
        (200, json!({ "ok": true, "said": "OK" }))
    );
    let muet = PortMuet::new().unwrap();
    let libre = muet.port();
    let (statut, absent) = poster(
        &lance,
        "/api/remote/test",
        json!({ "preset": "custom", "baseUrl": format!("http://127.0.0.1:{libre}/v1"), "model": "m" }),
    )
    .await;
    assert_eq!(statut, 502);
    assert!(
        absent["error"]
            .as_str()
            .unwrap()
            .contains("ne répond pas : le serveur est-il démarré")
    );
    let (_, liste) = poster(
        &lance,
        "/api/remote/models",
        json!({ "preset": "custom", "baseUrl": adresse, "key": CLE }),
    )
    .await;
    assert_eq!(
        liste,
        json!({ "models": [{ "id": "essai-1", "name": "essai-1" }, { "id": "essai-2", "name": "essai-2" }] })
    );
    // (20/12) OpenRouter par les noms de sa liste, comme le service en usage : le menu du modèle ne montre plus
    // l'identifiant d'un modèle quand son service a un nom pour lui.
    let (statut, routeur) = poster(
        &lance,
        "/api/remote/models",
        json!({ "preset": "openrouter", "baseUrl": adresse, "key": CLE }),
    )
    .await;
    assert_eq!(statut, 200, "{routeur}");
    let noms: Vec<(&str, &str)> = routeur["models"]
        .as_array()
        .unwrap()
        .iter()
        .map(|modele| (modele["id"].as_str().unwrap(), modele["name"].as_str().unwrap()))
        .collect();
    assert!(noms.contains(&("essai-2", "Essai : Deux")), "{noms:?}");
    assert!(
        noms.contains(&("essai-1", "essai-1")),
        "sans nom, son identifiant : {noms:?}"
    );

    // Enregistrée : la clé gardée, jamais rendue.
    let (statut, garde) = poster(
        &lance,
        "/api/remote/save",
        json!({ "preset": "custom", "name": "Service d’essai", "baseUrl": adresse, "model": "essai-1", "key": CLE, "vision": true }),
    )
    .await;
    assert_eq!(statut, 200, "{garde}");
    assert_eq!(garde["saved"]["hasKey"], true);
    assert!(!garde.to_string().contains(CLE));
    let id = garde["saved"]["id"].as_str().unwrap().to_string();
    let (_, vue) = lire(&lance, "/api/remote").await;
    assert!(!vue.to_string().contains(CLE), "la page ne voit jamais la clé");
    // Gardée sans clé écrite : « Tester la connexion » prend la sienne, à la même adresse seulement.
    let essai = json!({ "id": id, "preset": "custom", "baseUrl": adresse, "model": "essai-1" });
    assert_eq!(poster(&lance, "/api/remote/test", essai).await.0, 200);
    let vues = cles.lock().unwrap().len();
    let ailleurs =
        json!({ "id": id, "preset": "custom", "baseUrl": format!("http://127.0.0.1:{libre}/v1"), "model": "m" });
    assert_eq!(poster(&lance, "/api/remote/test", ailleurs).await.0, 502);
    assert_eq!(
        cles.lock().unwrap().len(),
        vues,
        "rien n'est parti vers l'autre adresse"
    );

    // Choisie pour le chat : prête aussitôt, et l'état le dit.
    let (statut, choisie) = poster(&lance, "/api/remote/select", json!({ "id": id })).await;
    assert_eq!(statut, 200, "{choisie}");
    let distant = &choisie["status"]["remote"];
    assert_eq!(
        [
            &choisie["status"]["state"],
            &distant["name"],
            &distant["model"],
            &distant["leaves"],
            &distant["kind"],
            &distant["host"]
        ],
        [
            &json!("ready"),
            &json!("Service d’essai"),
            &json!("essai-1"),
            &json!(false),
            &json!("api"),
            &json!(hote)
        ]
    );
    assert_eq!(lire(&lance, "/api/status").await.1["remote"]["id"], json!(id));
    let (_, options) = lire(&lance, "/api/remote/options?again=1").await;
    assert_eq!(options["options"]["models"].as_array().unwrap().len(), 2);
    assert_eq!(options["options"]["model"], "essai-1");
    let (statut, refuse) = poster(&lance, "/api/remote/choice", json!({ "model": "inconnu" })).await;
    assert_eq!(
        (statut, refuse["error"].clone()),
        (400, json!("Ce modèle n’est pas proposé par ce service."))
    );
    let (statut, choisi) = poster(&lance, "/api/remote/choice", json!({ "model": "essai-2" })).await;
    assert_eq!(
        (statut, choisi["status"]["remote"]["model"].clone()),
        (200, json!("essai-2"))
    );
    // Revenu au modèle local : la connexion reste dans la liste.
    let (_, local) = poster(&lance, "/api/remote/select", json!({ "id": null })).await;
    assert_eq!(local["status"]["remote"], Value::Null);
    assert_eq!(local["connections"].as_array().unwrap().len(), 1);
    let (_, retiree) = poster(&lance, "/api/remote/remove", json!({ "id": id })).await;
    assert_eq!(retiree["connections"], json!([]));
    assert_eq!(poster(&lance, "/api/remote/remove", json!({ "id": id })).await.0, 404);

    // Les fournisseurs de la liste : chacun son compte d'abord.
    let (statut, inconnu) = poster(&lance, "/api/remote/provider", json!({ "provider": "autre" })).await;
    assert_eq!((statut, inconnu["error"].clone()), (400, json!("Fournisseur inconnu.")));
    let (statut, routeur) = poster(&lance, "/api/remote/provider", json!({ "provider": "openrouter" })).await;
    assert_eq!(
        (statut, routeur["error"].clone()),
        (
            409,
            json!("Connectez-vous d’abord à OpenRouter (Se connecter à OpenRouter).")
        )
    );
    let (statut, compte) = poster(&lance, "/api/remote/provider", json!({ "provider": "chatgpt" })).await;
    assert_eq!(
        (statut, compte["error"].clone()),
        (409, json!("Connectez-vous d’abord à ChatGPT dans Paramètres › Cloud."))
    );
    let (statut, claude) = poster(
        &lance,
        "/api/remote/provider",
        json!({ "provider": "claude", "key": "  " }),
    )
    .await;
    assert_eq!(
        (statut, claude["error"].clone()),
        (
            409,
            json!("Collez d’abord votre clé d’API Claude (console.anthropic.com › API Keys).")
        )
    );
    let (statut, oublie) = poster(&lance, "/api/remote/forget", json!({ "provider": "claude" })).await;
    assert_eq!((statut, oublie["status"]["remote"].clone()), (200, Value::Null));
    let (statut, annule) = poster(&lance, "/api/remote/openrouter/cancel", json!({})).await;
    assert_eq!((statut, annule["openrouter"]["pending"].clone()), (200, json!(false)));
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

async fn lancer_sur(dossier: &std::path::Path) -> Lance {
    let public = dossier.join("public");
    std::fs::create_dir_all(&public).unwrap();
    std::fs::write(public.join("index.html"), "<!doctype html>").unwrap();
    lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(dossier.join("data"), None, public),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap()
}

/// OpenRouter choisi dans les Paramètres répond d'abord, comme choisi dans la barre du chat : sinon, le chat garde son modèle.
#[tokio::test]
async fn openrouter_qui_ne_repond_pas_n_est_pas_choisi() {
    let (adresse, _) = faux_service().await;
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let connexion = |cle: &str| json!({ "preset": "openrouter", "name": "OpenRouter", "baseUrl": adresse, "model": "essai-1", "key": cle });
    let (_, garde) = poster(&lance, "/api/remote/save", connexion("sk-refusee-0123456789")).await;
    let choisir = json!({ "provider": "openrouter" });
    let (statut, refus) = poster(&lance, "/api/remote/provider", choisir.clone()).await;
    assert_eq!(
        (statut, refus["error"].clone()),
        (
            502,
            json!("OpenRouter ne donne pas la liste de ses modèles (erreur 401).")
        )
    );
    assert_eq!(lire(&lance, "/api/status").await.1["remote"], Value::Null);
    let mut bonne = connexion(CLE);
    bonne["id"] = garde["saved"]["id"].clone();
    poster(&lance, "/api/remote/save", bonne).await;
    let (statut, choisi) = poster(&lance, "/api/remote/provider", choisir).await;
    assert_eq!(statut, 200, "{choisi}");
    assert_eq!(choisi["status"]["remote"]["model"], json!("essai-1"));
}

/// Un autre service choisi dans les Paramètres : sa clé refusée se dit là, et le chat garde son modèle. Éteint, il est choisi
/// quand même.
#[tokio::test]
async fn un_service_qui_refuse_sa_cle_n_est_pas_choisi() {
    let (adresse, _) = faux_service().await;
    let muet = PortMuet::new().unwrap();
    let eteint = format!("http://127.0.0.1:{}/v1", muet.port());
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let garder = async |adresse: &str, cle: &str| {
        let connexion =
            json!({ "preset": "custom", "name": "Service", "baseUrl": adresse, "model": "essai-1", "key": cle });
        let (statut, garde) = poster(&lance, "/api/remote/save", connexion).await;
        assert_eq!(statut, 200, "{garde}");
        json!({ "id": garde["saved"]["id"] })
    };
    let en_usage = async || lire(&lance, "/api/status").await.1["remote"]["id"].clone();
    let refuse = garder(&adresse, "sk-refusee-0123456789").await;
    let (statut, refus) = poster(&lance, "/api/remote/select", refuse.clone()).await;
    let dit = refus["error"].as_str().unwrap();
    assert!(
        statut >= 400 && dit.starts_with("La clé d’API est refusée par 127.0.0.1"),
        "{refus}"
    );
    assert_eq!(en_usage().await, Value::Null);
    for bon in [garder(&adresse, CLE).await, garder(&eteint, CLE).await] {
        let (statut, choisi) = poster(&lance, "/api/remote/select", bon.clone()).await;
        assert_eq!(statut, 200, "{choisi}");
        assert_ne!(poster(&lance, "/api/remote/select", refuse.clone()).await.0, 200);
        assert_eq!(en_usage().await, bon["id"]);
    }
}

/// D'un service en ligne à un modèle de cet ordinateur, en une demande : refusée, le service répond toujours.
#[tokio::test]
async fn revenir_a_un_modele_local_tout_ou_rien() {
    let (adresse, _) = faux_service().await;
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_sur(dossier.path()).await;
    let (_, garde) = poster(
        &lance,
        "/api/remote/save",
        json!({ "preset": "custom", "name": "Service", "baseUrl": adresse, "model": "essai-1", "key": CLE }),
    )
    .await;
    let id = garde["saved"]["id"].clone();
    poster(&lance, "/api/remote/select", json!({ "id": id })).await;
    let fichier = dossier.path().join("modele.gguf");
    std::fs::write(&fichier, b"GGUF\x03\0\0\0").unwrap();
    let (statut, ajoute) = poster(&lance, "/api/models/add", json!({ "modelPath": fichier })).await;
    assert_eq!(statut, 200, "{ajoute}");
    let local = ajoute["profile"]["id"].as_str().unwrap().to_owned();
    let chemin = async || lire(&lance, "/api/bootstrap").await.1["config"]["modelPath"].clone();
    let avant = chemin().await;

    let inconnu: String = local.chars().rev().collect();
    let (statut, _) = poster(&lance, "/api/models/select", json!({ "id": inconnu, "chat": true })).await;
    assert!(statut >= 400);
    assert_eq!(lire(&lance, "/api/status").await.1["remote"]["id"], id);
    assert_eq!(chemin().await, avant);

    let (statut, choisi) = poster(&lance, "/api/models/select", json!({ "id": local, "chat": true })).await;
    assert_eq!(statut, 200, "{choisi}");
    assert_eq!(choisi["status"]["remote"], Value::Null);
    assert_eq!(chemin().await, json!(fichier));
    // Déjà celui de la configuration : le chat lui revient quand même.
    poster(&lance, "/api/remote/select", json!({ "id": id })).await;
    let (_, encore) = poster(&lance, "/api/models/select", json!({ "id": local, "chat": true })).await;
    assert_eq!(encore["status"]["remote"], Value::Null);
}

/// La clé de la connexion OpenRouter du chat changée puis retirée : les créations cloud de ce compte, qui se payaient
/// avec elle, sont coupées (`suivre_les_cles` → `Distant::cle_changee`) ; l'utilisateur les rallume lui-même.
#[tokio::test]
async fn la_cle_openrouter_changee_coupe_les_creations_cloud() {
    let donnees = axolithe_essais::dossier().unwrap();
    let public = axolithe_essais::dossier().unwrap();
    std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
    let lance = lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap();
    let connexion = |cle: &str| json!({ "preset": "openrouter", "name": "OpenRouter", "baseUrl": "https://openrouter.ai/api/v1", "model": "openai/gpt-4o", "key": cle });
    let (statut, garde) = poster(&lance, "/api/remote/save", connexion(CLE)).await;
    assert_eq!(statut, 200, "{garde}");
    let id = garde["saved"]["id"].as_str().unwrap().to_string();
    let allumer =
        || json!({ "account": "openrouter", "on": true, "accord": { "adult": true, "understood": true, "cap": 10 } });
    let compte = |vue: &Value| {
        vue["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|compte| compte["id"] == "openrouter")
            .cloned()
            .unwrap()
    };
    let (statut, allume) = poster(&lance, "/api/cloud/creations", allumer()).await;
    assert_eq!(statut, 200, "{allume}");
    assert_eq!(compte(&allume)["creations"], true);
    let attendre_coupees = async |pourquoi: &str| {
        attendre_que(pourquoi, async || {
            let compte = compte(&lire(&lance, "/api/cloud").await.1);
            if compte["creations"] == false {
                Ok(())
            } else {
                Err(compte)
            }
        })
        .await;
    };

    // Une autre clé donnée à la même connexion : coupées.
    let mut nouvelle = connexion("sk-une-autre-cle-0123456789");
    nouvelle["id"] = json!(id);
    assert_eq!(poster(&lance, "/api/remote/save", nouvelle).await.0, 200);
    attendre_coupees("une clé changée coupe les créations").await;

    // Rallumées, puis la connexion retirée : coupées de nouveau.
    assert_eq!(poster(&lance, "/api/cloud/creations", allumer()).await.0, 200);
    assert_eq!(compte(&lire(&lance, "/api/cloud").await.1)["creations"], true);
    assert_eq!(poster(&lance, "/api/remote/remove", json!({ "id": id })).await.0, 200);
    attendre_coupees("une clé retirée coupe les créations").await;
}
