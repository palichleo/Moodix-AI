//! La recherche par Exa contre un faux Exa sur cet ordinateur (le faux Internet des essais) : ce qui est envoyé, les
//! résultats lus dans le flux d'événements, chaque refus d'Exa rendu avec sa raison, le schéma de l'outil relu une
//! seule fois quand Exa refuse les arguments. Rien ne sort sur le réseau.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "des essais : un échec fait tomber l'essai"
)]

use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axolithe_core::Annulation;
use axolithe_net::exa::{ErreurRecherche, Exa, Resultat};
use axolithe_net::toile::{Annuaire, Faux, Ipv4Seulement, Toile};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

type Repondre = dyn Fn(&Value) -> (u16, &'static str, String) + Send + Sync;

/// Un faux Exa : il note chaque demande (son corps JSON) et répond `repondre(corps)`.
async fn faux_exa(
    repondre: impl Fn(&Value) -> (u16, &'static str, String) + Send + Sync + 'static,
) -> (String, Arc<Mutex<Vec<Value>>>) {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = ecoute.local_addr().unwrap().port();
    let recues = Arc::new(Mutex::new(Vec::new()));
    let notees = recues.clone();
    let repondre: Arc<Repondre> = Arc::new(repondre);
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let (repondre, notees) = (repondre.clone(), notees.clone());
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut tampon = [0u8; 8192];
                let corps = loop {
                    match flux.read(&mut tampon).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => lu.extend_from_slice(&tampon[..n]),
                    }
                    let Some(fin) = lu.windows(4).position(|w| w == b"\r\n\r\n") else {
                        continue;
                    };
                    let tete = String::from_utf8_lossy(&lu[..fin]).to_lowercase();
                    let longueur: usize = tete
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length:"))
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(0);
                    if lu.len() >= fin + 4 + longueur {
                        break serde_json::from_slice::<Value>(&lu[fin + 4..fin + 4 + longueur]).unwrap_or(Value::Null);
                    }
                };
                notees.lock().unwrap().push(corps.clone());
                let (statut, genre, texte) = repondre(&corps);
                let reponse = format!(
                    "HTTP/1.1 {statut} X\r\nConnection: close\r\nContent-Type: {genre}\r\nContent-Length: {}\r\n\r\n{texte}",
                    texte.len()
                );
                let _ = flux.write_all(reponse.as_bytes()).await;
                let _ = flux.shutdown().await;
            });
        }
    });
    (format!("http://exa.test:{port}/mcp"), recues)
}

fn exa(adresse: &str) -> Exa {
    let toile = Toile::pour_essais(
        &[("exa.test", "127.0.0.1".parse().unwrap())],
        &["127.0.0.1".parse().unwrap()],
    )
    .unwrap();
    Exa::pour_essais(toile, adresse)
}

/// Une réponse JSON-RPC en flux d'événements, comme Exa.
fn flux(resultat: Value) -> String {
    format!(
        "event: message\ndata: {}\n\n",
        json!({"jsonrpc": "2.0", "id": 1, "result": resultat})
    )
}

const TEXTE: &str = "Title: Le format AVIF\nURL: https://exemple.test/avif\nPublished: N/A\nAuthor: N/A\nHighlights:\nAVIF est un format d'image.\n\n---\n\nTitle: WebView2\nURL: https://autre.test/webview2\nPublished: 2026-01-02T00:00:00.000Z\nAuthor: N/A\nHighlights:\nWebView2 affiche l'AVIF.";

#[tokio::test]
async fn une_recherche_part_sans_cle_et_ses_resultats_sont_lus() {
    let (adresse, recues) = faux_exa(|_| {
        (
            200,
            "text/event-stream",
            flux(json!({"content": [{"type": "text", "text": TEXTE}]})),
        )
    })
    .await;
    let lus = exa(&adresse)
        .chercher("webview2 avif encode", &Annulation::new())
        .await
        .unwrap();
    assert_eq!(lus.len(), 2);
    assert_eq!(
        lus[1],
        Resultat {
            adresse: "https://autre.test/webview2".into(),
            titre: Some("WebView2".into()),
            publie: Some("2026-01-02T00:00:00.000Z".into()),
            contenu: Some("WebView2 affiche l'AVIF.".into()),
        }
    );
    let envoyees = recues.lock().unwrap().clone();
    assert_eq!(envoyees.len(), 1, "un seul appel, sans session");
    assert_eq!(envoyees[0]["method"], "tools/call");
    assert_eq!(
        envoyees[0]["params"],
        json!({"name": "web_search_exa", "arguments": {"query": "webview2 avif encode", "numResults": 8, "objective": "webview2 avif encode"}})
    );
}

#[tokio::test]
async fn chaque_refus_d_exa_est_rendu_avec_sa_raison() {
    for (statut, attendu) in [
        (429, ErreurRecherche::Limite),
        (401, ErreurRecherche::Refus(401)),
        (403, ErreurRecherche::Refus(403)),
        (502, ErreurRecherche::Statut(502)),
    ] {
        let (adresse, _) = faux_exa(move |_| (statut, "text/plain", "non".into())).await;
        assert_eq!(
            exa(&adresse).chercher("x", &Annulation::new()).await,
            Err(attendu),
            "{statut}"
        );
    }
    // Un quota épuisé : 200, mais une erreur de l'outil, dite telle quelle.
    let (adresse, _) = faux_exa(|_| {
        (200, "text/event-stream", flux(json!({"isError": true, "content": [{"type": "text", "text": "Free tier limit reached. Try again later."}]})))
    })
    .await;
    assert_eq!(
        exa(&adresse).chercher("x", &Annulation::new()).await,
        Err(ErreurRecherche::Service(
            "Free tier limit reached. Try again later.".into()
        ))
    );
    // Une page d'erreur à la place d'une réponse : le service a changé.
    let (adresse, _) = faux_exa(|_| (200, "text/html", "<html>Bad gateway</html>".into())).await;
    assert!(matches!(
        exa(&adresse).chercher("x", &Annulation::new()).await,
        Err(ErreurRecherche::Change(_))
    ));
}

#[tokio::test]
async fn la_limite_gratuite_se_reconnait_a_son_marqueur_et_le_modele_lit_le_message_entier() {
    // La forme du serveur MCP d'Exa 3.7.0 (src/utils/errorHandler.ts) : un résultat `isError` marqué.
    let message = "You've hit Exa's free MCP rate limit. Create a free Exa account to get your own usage allowance.";
    let (adresse, _) = faux_exa(move |_| {
        (
            200,
            "text/event-stream",
            flux(json!({"content": [{"type": "text", "text": message}], "isError": true, "_meta": {"ai.exa/rateLimited": true}})),
        )
    })
    .await;
    let erreur = exa(&adresse).chercher("x", &Annulation::new()).await.unwrap_err();
    assert_eq!(erreur, ErreurRecherche::LimiteGratuite(message.into()));
    assert_eq!(erreur.pour_le_modele(), format!("Web search rate limited: {message}"));
    assert_eq!(erreur.code(), "limite");
    // La même phrase sans le marqueur n'est pas reconnue : seule la forme compte.
    let (adresse, _) = faux_exa(move |_| {
        (
            200,
            "text/event-stream",
            flux(json!({"content": [{"type": "text", "text": message}], "isError": true})),
        )
    })
    .await;
    assert_eq!(
        exa(&adresse).chercher("x", &Annulation::new()).await,
        Err(ErreurRecherche::Service(message.into()))
    );
}

#[tokio::test]
async fn des_arguments_refuses_en_resultat_is_error_font_aussi_relire_le_schema() {
    let (adresse, recues) = faux_exa(|corps| match corps["method"].as_str() {
        Some("tools/list") => (
            200,
            "text/event-stream",
            flux(json!({"tools": [{"name": "web_search_exa", "inputSchema": {"type": "object", "properties": {"query": {"type": "string"}}}}]})),
        ),
        _ if corps["params"]["arguments"].get("objective").is_some() => (
            200,
            "text/event-stream",
            flux(json!({"isError": true, "content": [{"type": "text", "text": "MCP error -32602: Input validation error: unknown key objective"}]})),
        ),
        _ => (200, "text/event-stream", flux(json!({"content": [{"type": "text", "text": TEXTE}]}))),
    })
    .await;
    assert_eq!(
        exa(&adresse).chercher("avif", &Annulation::new()).await.unwrap().len(),
        2
    );
    assert_eq!(recues.lock().unwrap().len(), 3);
}

#[tokio::test]
async fn aucun_resultat_est_une_liste_vide_que_l_outil_dira() {
    let (adresse, _) = faux_exa(|_| {
        (
            200,
            "application/json",
            json!({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": ""}]}}).to_string(),
        )
    })
    .await;
    assert_eq!(exa(&adresse).chercher("x", &Annulation::new()).await, Ok(Vec::new()));
}

#[tokio::test]
async fn des_arguments_refuses_font_relire_le_schema_une_seule_fois() {
    // Exa n'accepte plus `objective` ni `numResults` : il les refuse, sa liste dit ce qu'il connaît.
    let (adresse, recues) = faux_exa(|corps| match corps["method"].as_str() {
        Some("tools/list") => (
            200,
            "text/event-stream",
            flux(json!({"tools": [{"name": "web_search_exa", "inputSchema": {"type": "object", "properties": {"query": {"type": "string"}}}}]})),
        ),
        _ if corps["params"]["arguments"].get("objective").is_some() => (
            200,
            "application/json",
            json!({"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": "Invalid params"}}).to_string(),
        ),
        _ => (200, "text/event-stream", flux(json!({"content": [{"type": "text", "text": TEXTE}]}))),
    })
    .await;
    assert_eq!(
        exa(&adresse).chercher("avif", &Annulation::new()).await.unwrap().len(),
        2
    );
    let envoyees = recues.lock().unwrap().clone();
    assert_eq!(
        envoyees
            .iter()
            .map(|e| e["method"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["tools/call", "tools/list", "tools/call"]
    );
    assert_eq!(envoyees[2]["params"]["arguments"], json!({"query": "avif"}));
    // L'outil n'existe plus : dit, sans autre essai.
    let (adresse, recues) = faux_exa(|corps| match corps["method"].as_str() {
        Some("tools/list") => (200, "text/event-stream", flux(json!({"tools": [{"name": "autre"}]}))),
        _ => (
            200,
            "application/json",
            json!({"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": "Invalid params"}}).to_string(),
        ),
    })
    .await;
    assert_eq!(
        exa(&adresse).chercher("avif", &Annulation::new()).await,
        Err(ErreurRecherche::Change("tool web_search_exa not found".into()))
    );
    assert_eq!(recues.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn l_arret_de_l_utilisateur_coupe_la_recherche() {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = ecoute.local_addr().unwrap().port();
    // Un Exa qui ne répond jamais.
    tokio::spawn(async move {
        let mut gardes = Vec::new();
        while let Ok((flux, _)) = ecoute.accept().await {
            gardes.push(flux);
        }
    });
    let annulation = Annulation::new();
    let arret = annulation.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(200)).await;
        arret.annuler();
    });
    let adresse = format!("http://exa.test:{port}/mcp");
    assert_eq!(
        exa(&adresse).chercher("x", &annulation).await,
        Err(ErreurRecherche::Arrete)
    );
}

#[tokio::test]
async fn le_client_d_exa_ne_joint_un_nom_que_par_ipv4() {
    let ip = |t: &str| t.parse::<IpAddr>().unwrap();
    let mut table = std::collections::HashMap::new();
    table.insert(
        "mcp.exa.ai".to_string(),
        vec![ip("2606:4700::6810:1"), ip("104.18.0.1")],
    );
    let annuaire = Ipv4Seulement(Arc::new(Faux(table)));
    assert_eq!(annuaire.chercher("mcp.exa.ai").await.unwrap(), [ip("104.18.0.1")]);
}

#[tokio::test]
async fn un_envoi_vers_la_maison_est_refuse_comme_une_page() {
    let refus = exa("http://192.168.1.1/mcp").chercher("x", &Annulation::new()).await;
    assert_eq!(
        refus,
        Err(ErreurRecherche::Reseau(
            "Refused: this address is on this computer or its local network (192.168.1.1). Only public web addresses can be fetched.".into()
        ))
    );
}

#[tokio::test]
async fn la_cle_d_exa_part_dans_son_en_tete_jamais_dans_l_adresse_ni_dans_une_erreur() {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = ecoute.local_addr().unwrap().port();
    let demandes = Arc::new(Mutex::new(Vec::<String>::new()));
    let notees = demandes.clone();
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let mut lu = Vec::new();
            let mut tampon = [0u8; 8192];
            while !lu.windows(4).any(|w| w == b"\r\n\r\n") {
                match flux.read(&mut tampon).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => lu.extend_from_slice(&tampon[..n]),
                }
            }
            notees.lock().unwrap().push(String::from_utf8_lossy(&lu).to_lowercase());
            // Une clé refusée : le serveur répond 401.
            let _ = flux
                .write_all(b"HTTP/1.1 401 X\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
                .await;
            let _ = flux.shutdown().await;
        }
    });
    let cle = "cle-secrete-0123456789";
    let erreur = exa(&format!("http://exa.test:{port}/mcp"))
        .avec_cle(Some(cle.into()))
        .chercher("x", &Annulation::new())
        .await
        .unwrap_err();
    assert_eq!(erreur, ErreurRecherche::Refus(401));
    assert!(!erreur.pour_le_modele().contains(cle));
    let vue = demandes.lock().unwrap()[0].clone();
    assert!(vue.starts_with("post /mcp http/1.1"), "{vue}");
    assert!(vue.contains(&format!("x-api-key: {cle}")), "{vue}");
    // Injoignable : le message de réseau ne dit pas la clé non plus.
    let injoignable = exa("http://inconnu.test/mcp")
        .avec_cle(Some(cle.into()))
        .chercher("x", &Annulation::new())
        .await
        .unwrap_err();
    assert!(!format!("{injoignable:?}").contains(cle));
    // Sans clé, pas d'en-tête.
    let _ = exa(&format!("http://exa.test:{port}/mcp"))
        .chercher("x", &Annulation::new())
        .await;
    assert!(!demandes.lock().unwrap()[1].contains("x-api-key"));
}
