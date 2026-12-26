//! Des agents en fond, par le serveur lancé pour de vrai et un faux modèle (un service « compatible OpenAI » sur cet ordinateur) :
//! supprimer leur conversation ou leur projet, l'enregistrer sans leur appel, ou redémarrer Axolithe les arrête, sans que rien ne les
//! attende ni ne reparte.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axolithe_core::chemins::Dossiers;
use axolithe_essais::{AU_PLUS, attendre_que};
use axolithe_outils::commande::Interprete;
use axolithe_server::{ChoixCoffre, Lance, Options, ReglesControle, Relanceur, lancer};
use serde_json::{Value, json};

const UNE: &str = "aaaaaaaa-0000-4000-8000-000000000001";
const AUTRE: &str = "aaaaaaaa-0000-4000-8000-000000000002";

fn recevoir(flux: &mut TcpStream) -> Option<Value> {
    let (mut lu, mut morceau) = (Vec::new(), [0u8; 8192]);
    loop {
        if let Some(fin) = lu.windows(4).position(|f| f == b"\r\n\r\n") {
            let tete = String::from_utf8_lossy(&lu[..fin]).to_lowercase();
            let longueur = tete.lines().find_map(|ligne| ligne.strip_prefix("content-length:"));
            let longueur: usize = longueur.and_then(|n| n.trim().parse().ok()).unwrap_or(0);
            if lu.len() >= fin + 4 + longueur {
                return Some(serde_json::from_slice(&lu[fin + 4..]).unwrap_or_default());
            }
        }
        let n = flux.read(&mut morceau).ok().filter(|n| *n > 0)?;
        lu.extend_from_slice(&morceau[..n]);
    }
}

/// Le faux modèle : à « Agents : 2. », deux agents, qui ne répondent jamais ; à « Une commande. », une commande à accepter ; à « Une longue commande. », une qui écrit trop pour lui ; à tout autre message, « Voilà. ». (Un service distant a
/// quatre places : à quatre agents, plus rien d'autre ne passerait.)
fn faux_modele() -> String {
    let ecoute = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/v1", ecoute.local_addr().unwrap());
    std::thread::spawn(move || {
        for prise in ecoute.incoming() {
            let mut prise = prise.unwrap();
            std::thread::spawn(move || {
                let Some(demande) = recevoir(&mut prise) else { return };
                let messages = demande["messages"].as_array().cloned().unwrap_or_default();
                let premier = messages.iter().find(|un| un["role"] == "user");
                let dit = |un: Option<&Value>| un.and_then(|un| un["content"].as_str()).unwrap_or_default().to_string();
                if dit(premier).starts_with("You are a subagent") {
                    // La demande reste ouverte jusqu'à ce qu'Axolithe la lâche.
                    let _ = prise.read(&mut [0; 16]);
                    return;
                }
                let (genre, corps) = if messages.is_empty() {
                    ("application/json", json!({ "data": [{ "id": "essai" }] }).to_string())
                } else {
                    let dernier = dit(messages.last());
                    let combien = dernier
                        .strip_prefix("Agents : ")
                        .and_then(|n| n.trim_end_matches('.').parse().ok());
                    let combien: usize = combien.unwrap_or(0);
                    let appel = |rang: usize| {
                        let arguments = json!({"description": format!("Devis {rang}"), "prompt": "Lis.", "subagent_type": "explore"});
                        json!({"index": rang, "id": format!("call_{rang}"), "type": "function", "function": {"name": "task", "arguments": arguments.to_string()}})
                    };
                    let commande = json!({"index": 0, "id": "call_c", "type": "function", "function": {"name": "shell", "arguments": r#"{"command": "echo x > neuf.txt"}"#}});
                    let lignes = if Interprete::detecter().est_powershell() {
                        "1..20000"
                    } else {
                        "seq 20000"
                    };
                    let longue = json!({"index": 0, "id": "call_l", "type": "function", "function": {"name": "shell", "arguments": json!({"command": lignes}).to_string()}});
                    let (delta, fin) = match combien {
                        _ if dernier == "Une commande." => (json!({"tool_calls": [commande]}), "tool_calls"),
                        _ if dernier == "Une longue commande." => (json!({"tool_calls": [longue]}), "tool_calls"),
                        0 => (json!({"content": "Voilà."}), "stop"),
                        n => (
                            json!({"tool_calls": (0..n).map(appel).collect::<Vec<_>>()}),
                            "tool_calls",
                        ),
                    };
                    let choix = json!({"choices": [{"index": 0, "delta": delta, "finish_reason": fin}]});
                    ("text/event-stream", format!("data: {choix}\n\ndata: [DONE]\n\n"))
                };
                let texte = format!(
                    "HTTP/1.1 200 X\r\nContent-Type: {genre}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{corps}",
                    corps.len()
                );
                let _ = prise.write_all(texte.as_bytes());
            });
        }
    });
    base
}

struct Banc {
    lance: Lance,
    relances: Arc<Mutex<u32>>,
    _dossiers: [axolithe_essais::Dossier; 2],
}

impl Banc {
    async fn new() -> Self {
        let [donnees, public] = [0; 2].map(|_| axolithe_essais::dossier().unwrap());
        fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
        let relances: Arc<Mutex<u32>> = Arc::default();
        let comptees = relances.clone();
        let options = Options {
            port: 0,
            dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
            coffre: ChoixCoffre::Memoire,
            controle: ReglesControle {
                relanceur: Relanceur::new(move |_| {
                    *comptees.lock().unwrap() += 1;
                    Ok(())
                }),
                ..ReglesControle::default()
            },
        };
        let banc = Banc {
            lance: lancer(options).await.unwrap(),
            relances,
            _dossiers: [donnees, public],
        };
        let connexion = json!({ "preset": "custom", "name": "Essai", "baseUrl": faux_modele(), "model": "essai", "key": "", "contextSize": 32_768 });
        let gardee = banc.poster("/api/remote/save", connexion).await;
        banc.poster("/api/remote/select", json!({ "id": gardee["saved"]["id"] }))
            .await;
        banc
    }

    async fn demander(&self, ligne: &str, corps: Value) -> (u16, Value) {
        let (port, jeton) = (self.lance.adresse.port(), self.lance.etat.jeton.clone());
        let (ligne, corps) = (ligne.to_string(), corps.to_string());
        let texte = tokio::task::spawn_blocking(move || {
            let mut flux = TcpStream::connect(("127.0.0.1", port)).unwrap();
            flux.set_read_timeout(Some(AU_PLUS)).unwrap();
            let demande = format!(
                "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {jeton}\r\n\
                 Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{corps}",
                corps.len()
            );
            flux.write_all(demande.as_bytes()).unwrap();
            let mut texte = String::new();
            flux.read_to_string(&mut texte).unwrap();
            texte
        })
        .await
        .unwrap();
        let (tete, corps) = texte.split_once("\r\n\r\n").unwrap();
        let statut = tete.split(' ').nth(1).unwrap().parse().unwrap();
        (statut, serde_json::from_str(corps).unwrap_or(Value::Null))
    }

    async fn poster(&self, chemin: &str, corps: Value) -> Value {
        let (statut, dit) = self.demander(&format!("POST {chemin}"), corps).await;
        assert!(statut < 300, "{chemin} : {statut} {dit}");
        dit
    }

    async fn lire(&self, chemin: &str) -> Value {
        self.demander(&format!("GET {chemin}"), json!({})).await.1
    }

    async fn en_cours(&self) -> Vec<Value> {
        self.lire("/api/tours").await["tours"].as_array().cloned().unwrap()
    }

    async fn deux_agents(&self, conversation: &str, projet: &str) {
        self.des_agents(conversation, projet, 2).await;
    }

    /// Dans `conversation`, des agents au travail, et l'utilisateur qui parle d'autre chose : plus que leurs tours, en fond.
    async fn des_agents(&self, conversation: &str, projet: &str, combien: usize) {
        let avant = self.en_cours().await.len();
        let message = |dit: &str| json!({ "conversationId": conversation, "project": projet, "message": { "role": "user", "content": dit } });
        self.poster("/api/tours", message(&format!("Agents : {combien}.")))
            .await;
        attendre_que("les agents chez le modèle", async || {
            let tours = self.en_cours().await;
            let au_modele = tours
                .iter()
                .filter(|un| un["racine"] == conversation && un["etat"] == "modele")
                .count();
            if au_modele == combien {
                Ok(())
            } else {
                Err(json!(tours))
            }
        })
        .await;
        let depose = self.poster("/api/tours", message("C'est quoi, le HT ?")).await;
        assert!(depose["enAttente"].is_object(), "{depose}");
        attendre_que("la réponse finie, eux en fond", async || {
            let tours = self.en_cours().await;
            let en_fond = tours
                .iter()
                .filter(|un| un["fond"]["principale"] == conversation)
                .count();
            if en_fond == combien && tours.len() == avant + combien {
                Ok(())
            } else {
                Err(json!(tours))
            }
        })
        .await;
    }

    /// Plus aucun tour, et aucun ne commence.
    async fn plus_rien(&self) {
        attendre_que("plus aucun tour", async || {
            let tours = self.en_cours().await;
            if tours.is_empty() { Ok(()) } else { Err(json!(tours)) }
        })
        .await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(self.en_cours().await.is_empty());
    }

    async fn dits(&self, conversation: &str) -> Vec<String> {
        let lue = self.lire(&format!("/api/history/{conversation}")).await;
        let messages = lue["messages"].as_array().cloned().unwrap_or_default();
        messages
            .iter()
            .map(|m| m["content"].as_str().unwrap_or_default().to_string())
            .collect()
    }
}

/// La conversation à la corbeille : ses agents ne la retiennent pas. Rendue, elle apprend ce qu'ils sont devenus avec le message
/// suivant. Une autre au modèle la retient, comme avant, sans qu'aucun ne s'arrête pour rien.
#[tokio::test(flavor = "multi_thread")]
async fn supprimer_la_conversation_arrete_ses_agents_en_fond() {
    let banc = Banc::new().await;
    banc.des_agents(AUTRE, "inbox", 1).await;
    banc.deux_agents(UNE, "inbox").await;
    let (statut, dit) = banc
        .demander("POST /api/history/delete", json!({"id": UNE, "confirm": true}))
        .await;
    assert_eq!(statut, 409, "{dit}");
    assert_eq!(banc.en_cours().await.len(), 3);
    banc.lance
        .etat
        .boucle()
        .arreter_ceux_en_fond(|principale, _| principale == AUTRE)
        .await;
    let supprimee = banc
        .poster("/api/history/delete", json!({"id": UNE, "confirm": true}))
        .await;
    assert_eq!(supprimee["trashed"], true);
    banc.plus_rien().await;
    banc.poster("/api/history/restore", json!({"id": UNE})).await;
    banc.poster(
        "/api/tours",
        json!({"conversationId": UNE, "project": "inbox", "message": {"role": "user", "content": "Alors ?"}}),
    )
    .await;
    banc.plus_rien().await;
    let dits = banc.dits(UNE).await;
    let coupes: usize = dits
        .iter()
        .map(|dit| dit.matches("Interrupted before it finished.").count())
        .sum();
    assert_eq!(coupes, 2, "{dits:?}");
}

/// Le projet supprimé : les agents de ses conversations s'arrêtent, elles restent sans projet.
#[tokio::test(flavor = "multi_thread")]
async fn supprimer_le_projet_arrete_les_agents_en_fond_de_ses_conversations() {
    let banc = Banc::new().await;
    let projet = banc.poster("/api/projects/save", json!({"name": "Toiture"})).await["project"]["id"].clone();
    banc.deux_agents(UNE, projet.as_str().unwrap()).await;
    banc.poster("/api/projects/delete", json!({"id": projet, "confirm": true}))
        .await;
    banc.plus_rien().await;
    assert!(banc.dits(UNE).await.contains(&"Voilà.".to_string()));
}

/// Une de ses conversations attend un accord : la commande acceptée ensuite partirait dans le dossier d'un projet qui n'est plus.
/// Refusé avant d'arrêter quoi que ce soit, comme pour déplacer cette conversation ; un autre projet n'est pas retenu.
#[tokio::test(flavor = "multi_thread")]
async fn un_projet_dont_une_conversation_attend_un_accord_ne_se_supprime_pas() {
    let banc = Banc::new().await;
    let creer =
        async |nom: &str| banc.poster("/api/projects/save", json!({"name": nom})).await["project"]["id"].clone();
    let (projet, autre) = (creer("Toiture").await, creer("Cave").await);
    banc.poster(
        "/api/tours",
        json!({"conversationId": UNE, "project": projet, "message": {"role": "user", "content": "Une commande."}}),
    )
    .await;
    attendre_que("la demande d'accord", async || {
        let tours = banc.en_cours().await;
        if tours.iter().any(|un| un["etat"] == "attente") {
            Ok(())
        } else {
            Err(json!(tours))
        }
    })
    .await;
    let tour = banc.en_cours().await[0]["id"].as_str().unwrap().to_string();
    let supprimer = |id: &Value| json!({"id": id, "confirm": true});
    let (statut, dit) = banc.demander("POST /api/projects/delete", supprimer(&projet)).await;
    assert_eq!(
        (statut, &dit["code"]),
        (409, &json!("projet-pas-fini-supprimer")),
        "{dit}"
    );
    let deplacee = banc
        .demander("POST /api/projects/move", json!({"id": UNE, "projectId": autre}))
        .await;
    assert_eq!(
        (deplacee.0, &deplacee.1["code"]),
        (409, &json!("conversation-pas-finie-deplacer"))
    );
    assert_eq!(banc.en_cours().await.len(), 1);
    banc.poster("/api/projects/delete", supprimer(&autre)).await;
    banc.poster(&format!("/api/tours/{tour}/arreter"), json!({})).await;
    banc.plus_rien().await;
    banc.poster("/api/projects/delete", supprimer(&projet)).await;
}

/// La page enregistre la conversation sans l'appel (« Régénérer », « Modifier ») : ils s'arrêtent, et personne n'en apprend rien.
#[tokio::test(flavor = "multi_thread")]
async fn la_conversation_enregistree_sans_leur_appel_arrete_les_agents() {
    let banc = Banc::new().await;
    banc.deux_agents(UNE, "inbox").await;
    let gardee = banc.lire(&format!("/api/history/{UNE}")).await;
    let enregistrer = |messages: Value, revision: &Value| json!({"id": UNE, "messages": messages, "incomplete": false, "projectId": "inbox", "revision": revision});
    // Telle quelle : ils continuent.
    let telle = banc
        .poster(
            "/api/history/save",
            enregistrer(gardee["messages"].clone(), &gardee["revision"]),
        )
        .await;
    assert_eq!(banc.en_cours().await.len(), 2);
    let sans = json!([{"role": "user", "content": "Autre chose."}, {"role": "assistant", "content": "Bien."}]);
    banc.poster(
        "/api/history/save",
        enregistrer(sans, &telle["conversation"]["revision"]),
    )
    .await;
    banc.plus_rien().await;
    banc.poster(
        "/api/tours",
        json!({"conversationId": UNE, "project": "inbox", "message": {"role": "user", "content": "Alors ?"}}),
    )
    .await;
    banc.plus_rien().await;
    assert_eq!(banc.dits(UNE).await, ["Autre chose.", "Bien.", "Alors ?", "Voilà."]);
}

/// « Redémarrer », accepté dans la page : ils s'arrêtent avec Axolithe. La relance d'elle-même, elle, attend leur fin.
#[tokio::test(flavor = "multi_thread")]
async fn redemarrer_arrete_les_agents_en_fond_et_part() {
    let banc = Banc::new().await;
    banc.deux_agents(UNE, "inbox").await;
    let (statut, _) = banc.demander("POST /api/relaunch", json!({})).await;
    assert_eq!((statut, banc.en_cours().await.len()), (409, 2));
    banc.poster("/api/relaunch", json!({"always": true})).await;
    assert_eq!(*banc.relances.lock().unwrap(), 1);
    banc.plus_rien().await;
}

/// Ce qu'une commande a écrit de trop long pour le modèle est gardé entier avec sa conversation, et part avec elle.
#[tokio::test(flavor = "multi_thread")]
async fn un_resultat_garde_entier_part_avec_sa_conversation() {
    let banc = Banc::new().await;
    let connexions = banc.lire("/api/remote").await["connections"].clone();
    let niveau = json!({"fournisseur": connexions[0]["fournisseur"], "niveau": "tout-autoriser"});
    banc.poster("/api/agent/settings", niveau).await;
    let message = json!({"role": "user", "content": "Une longue commande."});
    banc.poster(
        "/api/tours",
        json!({"conversationId": UNE, "project": "inbox", "message": message}),
    )
    .await;
    banc.plus_rien().await;
    let lue = banc.lire(&format!("/api/history/{UNE}")).await;
    let dit = lue["messages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|un| un["role"] == "tool");
    let dit = dit.unwrap()["content"].as_str().unwrap().to_string();
    let garde = dit.split_once("full output saved to ").expect(&dit).1;
    let garde = std::path::PathBuf::from(garde.split_once(']').unwrap().0);
    assert!(fs::read_to_string(&garde).unwrap().contains("\n19999"));
    for geste in ["delete", "erase"] {
        banc.poster(&format!("/api/history/{geste}"), json!({"id": UNE, "confirm": true}))
            .await;
    }
    assert!(!garde.exists(), "{}", garde.display());
}
