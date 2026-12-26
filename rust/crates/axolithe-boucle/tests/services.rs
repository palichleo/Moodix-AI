//! Les trois services en ligne (« compatible OpenAI », Claude, ChatGPT) sous la boucle, contre un faux service HTTP qui
//! écrit plusieurs appels dans une même réponse : tous arrivent à la boucle, deux sous-agents sont chez le service en
//! même temps, et les résultats repartent dans la forme que chaque service exige. Aucun appel ne sort.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;
use std::sync::{Arc, Mutex};

use futures_util::FutureExt;
use futures_util::future::BoxFuture;
use serde_json::{Map, Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use axolithe_agent::formulation::Formulation;
use axolithe_boucle::conduite::{Boucle, ModeleActuel, Modeles, Nouveau, Services};
use axolithe_boucle::contexte::{CatalogueDuChat, VueDuModele};
use axolithe_boucle::creations::SansCreations;
use axolithe_boucle::tour::DemandeDuTour;
use axolithe_core::coffre::{Coffre, CoffreEnMemoire, NomDeCle};
use axolithe_core::evenements::Fil;
use axolithe_core::file::{Acces, File, Lieu};
use axolithe_core::{Annulation, Probleme};
use axolithe_distants::Fournisseur;
use axolithe_distants::chatgpt::{CompteChatGpt, horloge_du_systeme};
use axolithe_distants::claude::AccesClaude;
use axolithe_distants::connexions::Connexions;
use axolithe_distants::modele::ModeleDistant;
use axolithe_essais::{attendre_que, attendre_vu};
use axolithe_models::sortie::Sortie;
use axolithe_outils::commande::Interprete;
use axolithe_outils::image::Images;
use axolithe_outils::{Boite, Limites, Options, Workspace, outils_d_agent};
use axolithe_store::Base;
use axolithe_store::prises::Session;

const CONVERSATION: &str = "11111111-1111-4111-8111-111111111111";
/// Le message de l'utilisateur : un sous-agent ne le lit jamais, c'est ainsi que le faux service les distingue.
const MESSAGE: &str = "Délègue puis lis.";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Service {
    Compatible,
    Claude,
    ChatGpt,
}

/// Une réponse du service, dans son format : des mots, ou des appels `(identifiant, nom, arguments)`.
fn flux(service: Service, mots: &str, appels: &[(&str, &str, Value)]) -> String {
    let mut blocs: Vec<(&str, Value)> = Vec::new();
    match service {
        Service::Compatible => {
            let dit = |delta: Value| ("", json!({"choices": [{"index": 0, "delta": delta}]}));
            if !mots.is_empty() {
                blocs.push(dit(json!({"content": mots})));
            }
            for (rang, (id, nom, _)) in appels.iter().enumerate() {
                blocs.push(dit(
                    json!({"tool_calls": [{"index": rang, "id": id, "type": "function", "function": {"name": nom, "arguments": ""}}]}),
                ));
            }
            for (rang, (_, _, arguments)) in appels.iter().enumerate() {
                blocs.push(dit(
                    json!({"tool_calls": [{"index": rang, "function": {"arguments": arguments.to_string()}}]}),
                ));
            }
            let raison = if appels.is_empty() { "stop" } else { "tool_calls" };
            blocs.push((
                "",
                json!({"choices": [{"index": 0, "delta": {}, "finish_reason": raison}]}),
            ));
        }
        Service::Claude => {
            blocs.push((
                "message_start",
                json!({"type": "message_start", "message": {"usage": {"input_tokens": 20, "output_tokens": 1}}}),
            ));
            if !mots.is_empty() {
                blocs.push((
                    "content_block_start",
                    json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
                ));
                blocs.push((
                    "content_block_delta",
                    json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": mots}}),
                ));
            }
            for (rang, (id, nom, arguments)) in appels.iter().enumerate() {
                let bloc = rang + 1;
                blocs.push(("content_block_start", json!({"type": "content_block_start", "index": bloc, "content_block": {"type": "tool_use", "id": id, "name": nom, "input": {}}})));
                blocs.push(("content_block_delta", json!({"type": "content_block_delta", "index": bloc, "delta": {"type": "input_json_delta", "partial_json": arguments.to_string()}})));
                blocs.push((
                    "content_block_stop",
                    json!({"type": "content_block_stop", "index": bloc}),
                ));
            }
            let raison = if appels.is_empty() { "end_turn" } else { "tool_use" };
            blocs.push((
                "message_delta",
                json!({"type": "message_delta", "delta": {"stop_reason": raison}, "usage": {"output_tokens": 9}}),
            ));
            blocs.push(("message_stop", json!({"type": "message_stop"})));
        }
        Service::ChatGpt => {
            if !mots.is_empty() {
                blocs.push((
                    "x",
                    json!({"type": "response.output_text.delta", "output_index": 0, "delta": mots}),
                ));
            }
            for (rang, (id, nom, _)) in appels.iter().enumerate() {
                blocs.push(("x", json!({"type": "response.output_item.added", "output_index": rang + 1, "item": {"type": "function_call", "id": format!("fc_{rang}"), "call_id": id, "name": nom, "namespace": "axolithe", "arguments": ""}})));
            }
            for (rang, (_, _, arguments)) in appels.iter().enumerate() {
                blocs.push(("x", json!({"type": "response.function_call_arguments.delta", "output_index": rang + 1, "item_id": format!("fc_{rang}"), "delta": arguments.to_string()})));
            }
            blocs.push((
                "x",
                json!({"type": "response.completed", "response": {"usage": {"input_tokens": 20, "output_tokens": 9}}}),
            ));
        }
    }
    blocs
        .iter()
        .map(|(nom, donnees)| {
            let nom = if nom.is_empty() {
                String::new()
            } else {
                format!("event: {nom}\n")
            };
            format!("{nom}data: {donnees}\n\n")
        })
        .collect()
}

/// Ce que le faux service a vu.
#[derive(Default)]
struct Vu {
    /// Les demandes de la conversation principale, dans l'ordre.
    principales: Vec<Value>,
    /// Les sous-agents chez le service en ce moment, et le plus qu'il y en ait eu à la fois.
    presents: usize,
    au_plus: usize,
}

async fn recevoir(flux: &mut TcpStream) -> Option<Value> {
    let mut lu = Vec::new();
    let mut morceau = [0u8; 8192];
    loop {
        if let Some(fin) = lu.windows(4).position(|f| f == b"\r\n\r\n") {
            let tete = String::from_utf8_lossy(&lu[..fin]).to_lowercase();
            let longueur: usize = tete
                .lines()
                .find_map(|ligne| ligne.strip_prefix("content-length:"))
                .and_then(|n| n.trim().parse().ok())
                .unwrap_or(0);
            if lu.len() >= fin + 4 + longueur {
                return serde_json::from_slice(&lu[fin + 4..fin + 4 + longueur]).ok();
            }
        }
        let n = flux.read(&mut morceau).await.ok().filter(|n| *n > 0)?;
        lu.extend_from_slice(&morceau[..n]);
    }
}

/// Le faux service : la conversation principale lance deux sous-agents d'une réponse, puis lit une image et un texte
/// d'une réponse, puis finit. Un sous-agent n'a sa réponse que lorsque l'autre est là aussi.
async fn faux_service(service: Service) -> (String, Arc<Mutex<Vu>>) {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", ecoute.local_addr().unwrap());
    let vu: Arc<Mutex<Vu>> = Arc::default();
    let garde = vu.clone();
    tokio::spawn(async move {
        while let Ok((mut prise, _)) = ecoute.accept().await {
            let vu = garde.clone();
            tokio::spawn(async move {
                let Some(demande) = recevoir(&mut prise).await else {
                    return;
                };
                let corps = if demande.to_string().contains(MESSAGE) {
                    let combien = {
                        let mut vu = vu.lock().unwrap();
                        vu.principales.push(demande);
                        vu.principales.len()
                    };
                    let tache = |nom: &str| json!({"description": nom, "prompt": format!("Fais {nom}."), "subagent_type": "explore"});
                    match combien {
                        1 => flux(
                            service,
                            "Je délègue.",
                            &[("appel_un", "task", tache("un")), ("appel_deux", "task", tache("deux"))],
                        ),
                        2 => flux(
                            service,
                            "",
                            &[
                                ("appel_trois", "read", json!({"path": "vue.png"})),
                                ("appel_quatre", "read", json!({"path": "notes.txt"})),
                            ],
                        ),
                        _ => flux(service, "Tout est lu.", &[]),
                    }
                } else {
                    {
                        let mut vu = vu.lock().unwrap();
                        vu.presents += 1;
                        vu.au_plus = vu.au_plus.max(vu.presents);
                    }
                    attendre_vu("les deux sous-agents chez le service", || {
                        let ensemble = vu.lock().unwrap().au_plus;
                        if ensemble >= 2 { Ok(()) } else { Err(ensemble) }
                    })
                    .await;
                    vu.lock().unwrap().presents -= 1;
                    flux(service, "Rapport.", &[])
                };
                let texte = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{corps}",
                    corps.len()
                );
                let _ = prise.write_all(texte.as_bytes()).await;
            });
        }
    });
    (base, vu)
}

struct FaussesImages;

impl Images for FaussesImages {
    fn copie<'a>(&'a self, _: &'a Path, _: &'a Annulation) -> BoxFuture<'a, Result<String, Probleme>> {
        async { Ok("data:image/png;base64,iVBORw0KGgo=".to_string()) }.boxed()
    }
}

/// Le vrai modèle distant, tel que le serveur le donne à la boucle, et l'agent allumé.
struct EnLigne {
    modele: Arc<ModeleDistant>,
    workspace: std::path::PathBuf,
}

impl Modeles for EnLigne {
    fn actuel(&self) -> BoxFuture<'_, Result<ModeleActuel, Probleme>> {
        let modele: Arc<dyn Fournisseur> = self.modele.clone();
        async move {
            Ok((
                modele,
                VueDuModele {
                    formulation: Formulation::Capable,
                    local: false,
                    vision: true,
                    copies: true,
                    sortie: Sortie::Choisie(4096),
                    fenetre: None,
                    nom: "faux".into(),
                    fournisseur: axolithe_boucle::accords::Fournisseur::local(),
                },
            ))
        }
        .boxed()
    }

    fn attendre_pret<'a>(
        &'a self,
        _: &'a Annulation,
        _: &'a (dyn Fn() + Send + Sync),
    ) -> BoxFuture<'a, Result<(), Probleme>> {
        async { Ok(()) }.boxed()
    }

    fn distant(&self) -> bool {
        true
    }

    fn pret(&self) -> bool {
        true
    }

    fn catalogue(&self) -> BoxFuture<'_, Result<CatalogueDuChat, Probleme>> {
        async {
            Ok(CatalogueDuChat {
                workflows: Vec::new(),
                familles: Arc::default(),
                offertes: true,
                sans_accord: false,
                tours_max: 10,
                table: None,
            })
        }
        .boxed()
    }

    fn lieux_d_une_reponse(&self) -> Vec<(Lieu, Acces)> {
        vec![(Lieu::ModeleChat, Acces::Parmi(4))]
    }

    fn agent<'a>(&'a self, _: &'a str, _: &'a str) -> BoxFuture<'a, Result<Option<Boite>, Probleme>> {
        async move {
            Ok(Some(outils_d_agent(Options {
                workspace: Workspace::dossier(&self.workspace)?,
                creation: true,
                limites: Limites {
                    octets: 8 * 1024,
                    dossier: None,
                },
                images: Some(Arc::new(FaussesImages)),
                interprete: Some(Interprete::detecter()),
                web: None,
                recherche: None,
            })))
        }
        .boxed()
    }
}

/// Un tour entier chez `service` ; ce que le service a vu.
async fn un_tour_chez(service: Service) -> Arc<Mutex<Vu>> {
    let (adresse, vu) = faux_service(service).await;
    let dossier = axolithe_essais::dossier().unwrap();
    let workspace = axolithe_essais::dossier().unwrap();
    std::fs::write(workspace.path().join("notes.txt"), "bonjour\n").unwrap();
    std::fs::write(workspace.path().join("vue.png"), b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR").unwrap();
    let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
    let coffre: Arc<dyn Coffre> = Arc::new(CoffreEnMemoire::default());
    let session = json!({"access_token": "acces", "refresh_token": "suite", "expires_at": 9_999_999_999_999_i64});
    coffre.ecrire(NomDeCle::ChatGpt, &session.to_string()).unwrap();
    let connexions = Arc::new(Connexions::new(base.clone(), coffre.clone()));
    let saisie = match service {
        Service::Compatible => {
            json!({"preset": "custom", "baseUrl": format!("{adresse}/v1"), "model": "m", "vision": true})
        }
        Service::Claude => {
            json!({"preset": "claude", "model": "claude-haiku-5-5", "key": "cle-d-essai-0123456789", "vision": true})
        }
        Service::ChatGpt => json!({"preset": "chatgpt", "model": "gpt-essai", "vision": true}),
    };
    connexions.garder(&saisie).await.unwrap();
    let liste = connexions.liste().await.unwrap();
    let id = liste["connections"][0]["id"].as_str().unwrap().parse().unwrap();
    let modele = Arc::new(ModeleDistant::new(
        connexions,
        CompteChatGpt::new(
            coffre,
            adresse.clone(),
            format!("{adresse}/v1"),
            Arc::new(|_: &str| {}),
            horloge_du_systeme(),
        ),
        AccesClaude { adresse, reessais: 0 },
        horloge_du_systeme(),
    ));
    modele.utiliser(Some(id)).await.unwrap();
    let fil = Fil::new(1024);
    let boucle = Boucle::new(Arc::new(Services {
        base,
        donnees: dossier.path().to_path_buf(),
        historique_dossier: dossier.path().join("history"),
        session: Arc::new(Session::default()),
        file: File::new(),
        fil,
        modeles: Arc::new(EnLigne {
            modele,
            workspace: workspace.path().to_path_buf(),
        }),
        creations: Arc::new(SansCreations),
    }));
    let tour = boucle
        .commencer(Nouveau {
            conversation: CONVERSATION.into(),
            projet: "inbox".into(),
            message: json!({"role": "user", "content": MESSAGE}),
            copies: Map::new(),
            demande: DemandeDuTour::default(),
            consignes: None,
            revision: None,
            historique: true,
            messages: None,
            consignes_globales: String::new(),
            regenerer: false,
            au_fil: false,
        })
        .await
        .unwrap();
    let id = tour["id"].as_str().unwrap();
    let vue = attendre_que("la fin du tour", async || {
        let vue = boucle.lire(id).await.unwrap();
        if vue["etat"] == "fini" { Ok(vue) } else { Err(vue) }
    })
    .await;
    assert_eq!(vue["fin"]["complet"], true, "{vue}");
    vu
}

/// Les deux sous-agents d'une réponse ont été chez le service en même temps ; rend les demandes de la principale.
async fn deux_sous_agents_a_la_fois(service: Service) -> Vec<Value> {
    let vu = un_tour_chez(service).await;
    let vu = vu.lock().unwrap();
    assert_eq!(vu.au_plus, 2, "{service:?} : sous-agents chez le service en même temps");
    assert_eq!(vu.principales.len(), 3, "{service:?}");
    vu.principales.clone()
}

/// Les derniers éléments d'une demande, depuis le premier appel de la dernière réponse, réduits à `lire`.
fn fin_de(liste: &Value, combien: usize, lire: impl Fn(&Value) -> String) -> Vec<String> {
    let liste = liste.as_array().unwrap();
    liste[liste.len() - combien..].iter().map(lire).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn un_service_compatible_deux_sous_agents_a_la_fois_et_les_resultats_a_la_suite() {
    let demandes = deux_sous_agents_a_la_fois(Service::Compatible).await;
    assert_eq!(demandes[0]["parallel_tool_calls"], true);
    let lire = |message: &Value| {
        let appels: Vec<&str> = message["tool_calls"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|appel| appel["id"].as_str().unwrap())
            .collect();
        let id = message["tool_call_id"].as_str().unwrap_or_default();
        format!("{} {}{id}", message["role"].as_str().unwrap(), appels.join(" "))
    };
    assert_eq!(
        fin_de(&demandes[1]["messages"], 3, lire),
        ["assistant appel_un appel_deux", "tool appel_un", "tool appel_deux"]
    );
    // L'image lue vient après tous les résultats.
    assert_eq!(
        fin_de(&demandes[2]["messages"], 4, lire),
        [
            "assistant appel_trois appel_quatre",
            "tool appel_trois",
            "tool appel_quatre",
            "user "
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn claude_deux_sous_agents_a_la_fois_et_les_resultats_en_tete_du_message_suivant() {
    let demandes = deux_sous_agents_a_la_fois(Service::Claude).await;
    assert_eq!(demandes[0]["tool_choice"], json!({"type": "auto"}));
    let lire = |message: &Value| {
        let blocs: Vec<String> = message["content"]
            .as_array()
            .unwrap()
            .iter()
            .map(|bloc| {
                let id = bloc["id"].as_str().or(bloc["tool_use_id"].as_str()).unwrap_or_default();
                format!("{}:{id}", bloc["type"].as_str().unwrap())
            })
            .collect();
        format!("{} {}", message["role"].as_str().unwrap(), blocs.join(" "))
    };
    assert_eq!(
        fin_de(&demandes[1]["messages"], 2, lire),
        [
            "assistant text: tool_use:appel_un tool_use:appel_deux",
            "user tool_result:appel_un tool_result:appel_deux",
        ]
    );
    // Tous les résultats dans le message qui suit, avant tout autre contenu, l'image lue comprise.
    assert_eq!(
        fin_de(&demandes[2]["messages"], 2, lire),
        [
            "assistant tool_use:appel_trois tool_use:appel_quatre",
            "user tool_result:appel_trois tool_result:appel_quatre text: image:",
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn chatgpt_deux_sous_agents_a_la_fois_et_un_resultat_par_appel() {
    let demandes = deux_sous_agents_a_la_fois(Service::ChatGpt).await;
    assert_eq!(demandes[0]["parallel_tool_calls"], true);
    let lire = |element: &Value| {
        let genre = element["type"].as_str().or(element["role"].as_str()).unwrap();
        format!("{genre} {}", element["call_id"].as_str().unwrap_or_default())
    };
    assert_eq!(
        fin_de(&demandes[1]["input"], 4, lire),
        [
            "function_call appel_un",
            "function_call appel_deux",
            "function_call_output appel_un",
            "function_call_output appel_deux",
        ]
    );
    assert_eq!(
        fin_de(&demandes[2]["input"], 5, lire),
        [
            "function_call appel_trois",
            "function_call appel_quatre",
            "function_call_output appel_trois",
            "function_call_output appel_quatre",
            "user ",
        ]
    );
}
