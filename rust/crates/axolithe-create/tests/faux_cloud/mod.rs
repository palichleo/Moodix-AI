//! De faux services cloud qui imitent les réponses documentées d'OpenRouter et de Runware (d'après
//! tests/fixtures/fake-cloud.mjs, avec ses catalogues) : catalogue, envoi, suivi, fichier à récupérer, refus. Aucun
//! appel ne part vers un vrai service. Chaque requête est notée pour vérifier ce qui part.
//!
//! Le prompt décide du scénario : « CREDIT » (402), « PERSON » (vraie personne refusée), « BOOM » (panne à l'envoi),
//! « FAIL » (la tâche échoue chez le fournisseur), « HANG » (la connexion coupée après l'envoi), « SLOW » (aucune
//! réponse), « HTML » (une page à la place du fichier), « REJECT » / « REFUSE » (Runware : refus dans `errors`),
//! « GONE » (la création est faite, son fichier ne se récupère plus), « LATE » (la vidéo est prise, la réponse tarde),
//! « GHOST » (la vidéo est prise, le premier suivi ne la connaît pas encore).

#![allow(dead_code, reason = "chaque fichier d'essais n'utilise pas tout le faux service")]

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

pub const PNG_BASE64: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

pub fn png() -> Vec<u8> {
    base64::engine::general_purpose::STANDARD.decode(PNG_BASE64).unwrap()
}

pub fn mp4() -> Vec<u8> {
    let mut octets = vec![0, 0, 0, 24];
    octets.extend_from_slice(b"ftypisom");
    octets.extend_from_slice(&[0; 12]);
    octets
}

pub fn wav() -> Vec<u8> {
    let mut octets = b"RIFF".to_vec();
    octets.extend_from_slice(&[0; 4]);
    octets.extend_from_slice(b"WAVEfmt ");
    octets.extend_from_slice(&[0; 24]);
    octets
}

pub fn catalogue(nom: &str) -> Value {
    let chemin = format!("{}/../../../tests/fixtures/{nom}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_slice(&std::fs::read(chemin).unwrap()).unwrap()
}

/// Une requête reçue.
#[derive(Debug, Clone)]
pub struct Recue {
    pub methode: String,
    pub chemin: String,
    pub auth: Option<String>,
    pub corps: Value,
    pub entetes: HashMap<String, String>,
}

#[derive(Debug, Clone, Default)]
pub struct Travail {
    lent: bool,
    pub suivis: u64,
    pub rate: bool,
    pub html: bool,
    pub perdu: bool,
    pub refuse: bool,
    image: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Sorte {
    OpenRouter,
    Runware,
}

pub struct Etat {
    sorte: Sorte,
    /// Relectures « en cours » avant la fin.
    pub suivis: u64,
    pub travaux: HashMap<String, Travail>,
    pub ordre: Vec<String>,
    pub catalogue: Value,
}

#[derive(Clone)]
pub struct Faux {
    pub origine: String,
    pub base: String,
    pub base_catalogue: String,
    pub journal: Arc<Mutex<Vec<Recue>>>,
    pub etat: Arc<Mutex<Etat>>,
}

enum Reponse {
    Json(u16, Value),
    Octets(&'static str, Vec<u8>, Vec<(&'static str, &'static str)>),
    /// Le travail est pris ; la réponse n'arrive qu'après un moment.
    Tardive(u16, Value),
    /// La connexion coupée sans réponse.
    Coupee,
    /// Aucune réponse, jamais.
    Rien,
}

impl Faux {
    pub fn recues(&self) -> Vec<Recue> {
        self.journal.lock().unwrap().clone()
    }

    pub fn envois(&self, chemin: &str) -> usize {
        self.recues()
            .iter()
            .filter(|recue| recue.methode == "POST" && recue.chemin == chemin)
            .count()
    }

    /// Les tâches de Runware envoyées d'un genre.
    pub fn taches(&self, genre: &str) -> usize {
        self.recues()
            .iter()
            .filter(|recue| recue.corps.pointer("/0/taskType").and_then(Value::as_str) == Some(genre))
            .count()
    }

    pub fn finir(&self, travail: &str) {
        if let Some(travail) = self.etat.lock().unwrap().travaux.get_mut(travail) {
            travail.suivis = 0;
        }
        self.etat.lock().unwrap().suivis = 0;
    }

    pub fn travaux(&self) -> Vec<String> {
        self.etat.lock().unwrap().ordre.clone()
    }
}

async fn lancer(sorte: Sorte, suivis: u64, catalogue: Value) -> Faux {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origine = format!("http://{}", ecoute.local_addr().unwrap());
    let (base, base_catalogue) = match sorte {
        Sorte::OpenRouter => (format!("{origine}/api/v1"), format!("{origine}/api/v1")),
        Sorte::Runware => (format!("{origine}/v1"), format!("{origine}/docs/models")),
    };
    let faux = Faux {
        origine,
        base,
        base_catalogue,
        journal: Arc::new(Mutex::new(Vec::new())),
        etat: Arc::new(Mutex::new(Etat {
            sorte,
            suivis,
            travaux: HashMap::new(),
            ordre: Vec::new(),
            catalogue,
        })),
    };
    let servi = faux.clone();
    tokio::spawn(async move {
        while let Ok((flux, _)) = ecoute.accept().await {
            let servi = servi.clone();
            tokio::spawn(async move { servir(servi, flux).await });
        }
    });
    faux
}

/// Un faux OpenRouter : `/api/v1/...`, avec la clé `sk-or-test`.
pub async fn openrouter(suivis: u64) -> Faux {
    lancer(Sorte::OpenRouter, suivis, catalogue("cloud-openrouter-catalog.json")).await
}

/// Un faux Runware : `/v1` (tâches, clé `rw-test`), `/docs/models/...` (catalogue public), `/files/...` (sorties).
pub async fn runware(suivis: u64) -> Faux {
    lancer(Sorte::Runware, suivis, catalogue("cloud-runware-catalog.json")).await
}

async fn lire_requete(flux: &mut TcpStream) -> Option<(String, String, HashMap<String, String>, Vec<u8>)> {
    let mut lu = Vec::new();
    let mut tampon = [0u8; 8192];
    let fin = loop {
        let n = flux.read(&mut tampon).await.ok()?;
        if n == 0 {
            return None;
        }
        lu.extend_from_slice(&tampon[..n]);
        if let Some(fin) = lu.windows(4).position(|morceau| morceau == b"\r\n\r\n") {
            break fin;
        }
    };
    let tete = String::from_utf8_lossy(&lu[..fin]).to_string();
    let mut lignes = tete.split("\r\n");
    let premiere = lignes.next()?.to_owned();
    let mut morceaux = premiere.split(' ');
    let methode = morceaux.next()?.to_owned();
    let cible = morceaux.next()?.to_owned();
    let entetes: HashMap<String, String> = lignes
        .filter_map(|ligne| ligne.split_once(':'))
        .map(|(nom, valeur)| (nom.trim().to_ascii_lowercase(), valeur.trim().to_owned()))
        .collect();
    let longueur: usize = entetes
        .get("content-length")
        .and_then(|longueur| longueur.parse().ok())
        .unwrap_or(0);
    let mut corps = lu[fin + 4..].to_vec();
    while corps.len() < longueur {
        let n = flux.read(&mut tampon).await.ok()?;
        if n == 0 {
            break;
        }
        corps.extend_from_slice(&tampon[..n]);
    }
    Some((methode, cible, entetes, corps))
}

async fn servir(faux: Faux, mut flux: TcpStream) {
    let Some((methode, cible, entetes, corps)) = lire_requete(&mut flux).await else {
        return;
    };
    let chemin = cible.split('?').next().unwrap_or_default().to_owned();
    let corps: Value = if corps.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&corps).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&corps).into()))
    };
    let recue = Recue {
        methode: methode.clone(),
        chemin: chemin.clone(),
        auth: entetes.get("authorization").cloned(),
        corps: corps.clone(),
        entetes,
    };
    faux.journal.lock().unwrap().push(recue.clone());
    let sorte = faux.etat.lock().unwrap().sorte;
    let reponse = match sorte {
        Sorte::OpenRouter => openrouter_repond(&faux, &recue),
        Sorte::Runware => runware_repond(&faux, &recue),
    };
    let (statut, genre, octets, en_plus) = match reponse {
        Reponse::Json(statut, valeur) => (statut, "application/json", valeur.to_string().into_bytes(), Vec::new()),
        Reponse::Tardive(statut, valeur) => {
            tokio::time::sleep(Duration::from_millis(300)).await;
            (statut, "application/json", valeur.to_string().into_bytes(), Vec::new())
        }
        Reponse::Octets(genre, octets, en_plus) => (200, genre, octets, en_plus),
        Reponse::Coupee => return,
        Reponse::Rien => {
            tokio::time::sleep(Duration::from_secs(600)).await;
            return;
        }
    };
    let mut tete = format!(
        "HTTP/1.1 {statut} OK\r\nContent-Type: {genre}\r\nContent-Length: {}\r\nConnection: close\r\n",
        octets.len()
    );
    for (nom, valeur) in en_plus {
        tete.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    tete.push_str("\r\n");
    let _ = flux.write_all(tete.as_bytes()).await;
    let _ = flux.write_all(&octets).await;
    let _ = flux.shutdown().await;
}

fn openrouter_repond(faux: &Faux, recue: &Recue) -> Reponse {
    let origine = &faux.origine;
    let chemin = recue.chemin.as_str();
    let mut etat = faux.etat.lock().unwrap();
    match chemin {
        "/api/v1/videos/models" => return Reponse::Json(200, etat.catalogue["videos"].clone()),
        "/api/v1/images/models" => return Reponse::Json(200, etat.catalogue["images"].clone()),
        "/api/v1/models" => return Reponse::Json(200, etat.catalogue["models"].clone()),
        _ => {}
    }
    if let Some(modele) = chemin
        .strip_prefix("/api/v1/images/models/")
        .and_then(|reste| reste.strip_suffix("/endpoints"))
    {
        return match etat.catalogue["endpoints"].get(modele) {
            Some(trouve) => Reponse::Json(200, trouve.clone()),
            None => Reponse::Json(404, json!({})),
        };
    }
    // Une clé dont l'étiquette serait la clé entière : Axolithe ne doit pas la rendre.
    if recue.auth.as_deref() == Some("Bearer sk-or-redite") && recue.chemin == "/api/v1/key" {
        return Reponse::Json(200, json!({ "data": { "label": "sk-or-redite" } }));
    }
    if recue.auth.as_deref() != Some("Bearer sk-or-test") {
        return Reponse::Json(
            401,
            json!({ "error": { "code": 401, "message": "No auth credentials found" } }),
        );
    }
    let prompt = recue
        .corps
        .get("prompt")
        .or_else(|| recue.corps.get("input"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    if recue.methode == "POST" {
        if prompt.contains("CREDIT") {
            return Reponse::Json(
                402,
                json!({ "error": { "code": 402, "message": "Insufficient credits" } }),
            );
        }
        if prompt.contains("PERSON") {
            return Reponse::Json(
                400,
                json!({ "error": { "code": 400, "message": "Input image may contain real person" } }),
            );
        }
        if prompt.contains("BOOM") {
            return Reponse::Json(502, json!({ "error": { "code": 502, "message": "Bad gateway" } }));
        }
        if prompt.contains("HANG") {
            return Reponse::Coupee;
        }
        if prompt.contains("SLOW") {
            return Reponse::Rien;
        }
    }
    if recue.methode == "POST" && chemin == "/api/v1/videos" {
        let id = format!("gen-vid-{}", etat.travaux.len() + 1);
        etat.travaux.insert(
            id.clone(),
            Travail {
                rate: prompt.contains("FAIL"),
                html: prompt.contains("HTML"),
                perdu: prompt.contains("GONE"),
                lent: prompt.contains("GHOST"),
                ..Travail::default()
            },
        );
        etat.ordre.push(id.clone());
        let pris = json!({ "id": id, "polling_url": format!("{origine}/api/v1/videos/{id}"), "status": "pending" });
        return if prompt.contains("LATE") {
            Reponse::Tardive(202, pris)
        } else {
            Reponse::Json(202, pris)
        };
    }
    if let Some(id) = chemin
        .strip_prefix("/api/v1/videos/")
        .and_then(|reste| reste.strip_suffix("/content"))
    {
        let travail = etat.travaux.get(id).cloned().unwrap_or_default();
        if travail.perdu {
            return Reponse::Json(410, json!({ "error": { "code": 410, "message": "Gone" } }));
        }
        return if travail.html {
            Reponse::Octets("text/html", b"<html>oops</html>".to_vec(), Vec::new())
        } else {
            Reponse::Octets("video/mp4", mp4(), Vec::new())
        };
    }
    if let Some(id) = chemin.strip_prefix("/api/v1/videos/") {
        let suivis = etat.suivis;
        let Some(travail) = etat.travaux.get_mut(id) else {
            return Reponse::Json(404, json!({ "error": { "code": 404, "message": "Not found" } }));
        };
        travail.suivis += 1;
        if travail.lent && travail.suivis == 1 {
            return Reponse::Json(404, json!({ "error": { "code": 404, "message": "Not found" } }));
        }
        if travail.suivis <= suivis {
            return Reponse::Json(
                200,
                json!({ "id": id, "status": "in_progress", "status_detail": "generating", "progress": 40 }),
            );
        }
        if travail.rate {
            return Reponse::Json(
                200,
                json!({ "id": id, "status": "failed", "error": "Content blocked by provider moderation" }),
            );
        }
        return Reponse::Json(
            200,
            json!({
                "id": id,
                "status": "completed",
                "unsigned_urls": [format!("{origine}/api/v1/videos/{id}/content?index=0")],
                "usage": { "cost": 0.37 },
            }),
        );
    }
    if recue.methode == "POST" && chemin == "/api/v1/images" {
        let faite = json!({ "created": 1, "data": [{ "b64_json": PNG_BASE64, "media_type": "image/png" }], "usage": { "cost": 0.028 } });
        return if prompt.contains("LATE") {
            Reponse::Tardive(200, faite)
        } else {
            Reponse::Json(200, faite)
        };
    }
    if recue.methode == "POST" && chemin == "/api/v1/audio/speech" {
        return Reponse::Octets("audio/wav", wav(), vec![("X-Generation-Id", "gen-audio-1")]);
    }
    if chemin == "/api/v1/key" {
        return Reponse::Json(
            200,
            json!({ "data": { "label": "sk-or-v1-abc...789", "limit": null, "limit_remaining": null, "usage": 1.2, "usage_daily": 0.4, "usage_weekly": 0.9, "usage_monthly": 1.2 } }),
        );
    }
    Reponse::Json(404, json!({ "error": { "code": 404, "message": "Unknown" } }))
}

fn runware_repond(faux: &Faux, recue: &Recue) -> Reponse {
    let origine = &faux.origine;
    let chemin = recue.chemin.as_str();
    let mut etat = faux.etat.lock().unwrap();
    if chemin == "/docs/models/index.json" {
        return Reponse::Json(200, etat.catalogue["index"].clone());
    }
    if let Some(doc) = chemin
        .strip_prefix("/docs/models/")
        .and_then(|reste| reste.strip_suffix("/schema.json"))
    {
        return match etat.catalogue["schemas"].get(doc) {
            Some(schema) => Reponse::Json(200, schema.clone()),
            None => Reponse::Json(404, json!({})),
        };
    }
    if chemin == "/files/gone.mp4" {
        return Reponse::Json(404, json!({}));
    }
    if chemin.starts_with("/files/") {
        return if chemin.ends_with(".mp4") {
            Reponse::Octets("video/mp4", mp4(), Vec::new())
        } else {
            Reponse::Octets("image/png", png(), Vec::new())
        };
    }
    if chemin != "/v1" || recue.methode != "POST" {
        return Reponse::Json(404, json!({}));
    }
    if recue.auth.as_deref() != Some("Bearer rw-test") {
        return Reponse::Json(
            401,
            json!({ "errors": [{ "code": "invalidApiKey", "message": "Invalid API key" }] }),
        );
    }
    let mut reponses = Vec::new();
    let mut tardive = false;
    let suivis = etat.suivis;
    for tache in recue.corps.as_array().cloned().unwrap_or_default() {
        let prompt = tache["positivePrompt"].as_str().unwrap_or_default().to_owned();
        let id = tache["taskUUID"].as_str().unwrap_or_default().to_owned();
        if prompt.contains("CREDIT") {
            return Reponse::Json(
                402,
                json!({ "errors": [{ "code": "insufficientCredits", "message": "Insufficient" }] }),
            );
        }
        match tache["taskType"].as_str() {
            Some("videoInference") => {
                if prompt.contains("REFUSE") {
                    return Reponse::Json(
                        200,
                        json!({ "data": [], "errors": [{ "taskUUID": id, "code": "invalidPrompt", "message": "Refused" }] }),
                    );
                }
                etat.travaux.insert(
                    id.clone(),
                    Travail {
                        rate: prompt.contains("FAIL"),
                        refuse: prompt.contains("REJECT"),
                        perdu: prompt.contains("GONE"),
                        lent: prompt.contains("SLOW"),
                        ..Travail::default()
                    },
                );
                etat.ordre.push(id.clone());
                // La tâche est prise (et payée), sa réponse se perd.
                if prompt.contains("LOST") {
                    return Reponse::Coupee;
                }
                reponses.push(json!({ "taskType": "videoInference", "taskUUID": id, "status": "processing" }));
            }
            Some("getResponse") => {
                let travail = etat.travaux.get_mut(&id).unwrap();
                travail.suivis += 1;
                // Un intermédiaire qui n'a pas attendu : le travail continue.
                if travail.lent && travail.suivis == 1 {
                    return Reponse::Json(408, json!({}));
                }
                if travail.suivis <= suivis {
                    reponses.push(json!({ "taskType": "videoInference", "taskUUID": id, "status": "processing" }));
                } else if travail.refuse {
                    return Reponse::Json(
                        200,
                        json!({ "data": [], "errors": [{ "taskUUID": id, "code": "contentModeration", "message": "Blocked by moderation" }] }),
                    );
                } else if travail.rate {
                    reponses.push(json!({ "taskUUID": id, "status": "error", "error": { "code": "failed", "message": "Provider failed" } }));
                } else if travail.image {
                    reponses.push(image_de_runware(&id));
                } else {
                    let fichier = if travail.perdu { "gone" } else { "video" };
                    reponses.push(json!({
                        "taskType": "videoInference",
                        "taskUUID": id,
                        "status": "success",
                        "videoUUID": "00000000-0000-4000-8000-000000000000",
                        "videoURL": format!("{origine}/files/{fichier}.mp4"),
                        "cost": 0.41,
                    }));
                }
            }
            Some("imageInference") => {
                etat.travaux.insert(
                    id.clone(),
                    Travail {
                        image: true,
                        ..Travail::default()
                    },
                );
                if prompt.contains("LOST") {
                    return Reponse::Coupee;
                }
                tardive = prompt.contains("LATE");
                reponses.push(image_de_runware(&id));
            }
            Some(_) | None => {}
        }
    }
    let reponse = json!({ "data": reponses });
    if tardive {
        Reponse::Tardive(200, reponse)
    } else {
        Reponse::Json(200, reponse)
    }
}

fn image_de_runware(id: &str) -> Value {
    json!({
        "taskType": "imageInference",
        "taskUUID": id,
        "imageUUID": "00000000-0000-4000-8000-000000000001",
        "imageBase64Data": PNG_BASE64,
        "cost": 0.02,
    })
}
