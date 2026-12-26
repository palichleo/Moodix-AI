//! Les programmes que l'agent laisse tourner, vus du serveur : leurs routes, le fil, la conversation supprimée, Axolithe fermé,
//! planté, relancé ou mis à jour. Ce programme d'essais joue aussi le programme lancé (`role_site`). Que le serveur ne leur
//! réponde pas est essayé dans `commande_piegee.rs`.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use axolithe_core::Annulation;
use axolithe_core::ancien_nom::CAUSE_DE_L_APPLICATION;
use axolithe_core::chemins::Dossiers;
use axolithe_core::evenements::Recu;
use axolithe_essais::{AU_PLUS, attendre_que};
use axolithe_machine::processus::vivant;
use axolithe_outils::commande::Interprete;
use axolithe_outils::{Accord, Boite, Contexte, Demande, FinDeCommande, Limites, Rendu, Workspace, outils_d_agent};
use axolithe_server::{ChoixCoffre, Lance, Options, ReglesControle, Relanceur, lancer};
use axolithe_store::arrivees::{self, Origine};
use axolithe_store::programmes;
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

const DOSSIER: &str = "ESSAI_SITE";
const UNE: &str = "aaaaaaaa-0000-4000-8000-000000000001";
const AUTRE: &str = "aaaaaaaa-0000-4000-8000-000000000002";

/// Un site : il dit son adresse, son numéro de processus, puis chaque demande reçue.
#[test]
fn role_site() {
    let Some(dossier) = std::env::var_os(DOSSIER) else {
        return;
    };
    let ecoute = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    println!("\nLocal: http://localhost:{}/", ecoute.local_addr().unwrap().port());
    fs::write(PathBuf::from(dossier).join("pid"), std::process::id().to_string()).unwrap();
    for (rang, client) in ecoute.incoming().enumerate() {
        let mut client = client.unwrap();
        let _ = client.read(&mut [0; 4096]);
        println!("demande {rang}");
        let _ = client.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 7\r\n\r\nbonjour");
    }
}

/// Sous Linux et Mac, ce programme joue aussi le gardien (`axolithe garde <pid> -- …`).
#[cfg(unix)]
#[test]
fn role_gardien() {
    let arguments: Vec<std::ffi::OsString> = std::env::args_os().collect();
    let Some(separation) = arguments.iter().position(|argument| argument == "--") else {
        return;
    };
    let serveur: u32 = arguments[separation - 1].to_str().unwrap().parse().unwrap();
    std::process::exit(axolithe_machine::processus::garde::garder(
        serveur,
        &arguments[separation + 1],
        &arguments[separation + 2..],
    ));
}

struct Oui;

impl Accord for Oui {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async { true })
    }
}

struct Banc {
    lance: Lance,
    donnees: axolithe_essais::Dossier,
    _public: axolithe_essais::Dossier,
    travail: axolithe_essais::Dossier,
    relances: Arc<Mutex<u32>>,
}

async fn lancer_sur(donnees: &Path, public: &Path, relances: &Arc<Mutex<u32>>) -> Lance {
    #[cfg(unix)]
    axolithe_machine::processus::definir_gardien(
        std::env::current_exe().unwrap(),
        ["role_gardien", "--exact", "--nocapture", "-q"]
            .map(Into::into)
            .to_vec(),
    );
    fs::write(public.join("index.html"), "<!doctype html>").unwrap();
    let relances = relances.clone();
    let options = Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.to_path_buf(), None, public.to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle: ReglesControle {
            relanceur: Relanceur::new(move |_| {
                *relances.lock().unwrap() += 1;
                Ok(())
            }),
            ..ReglesControle::default()
        },
    };
    lancer(options).await.unwrap()
}

impl Banc {
    async fn new() -> Self {
        let dossier = || axolithe_essais::dossier().unwrap();
        let (donnees, public, travail) = (dossier(), dossier(), dossier());
        let relances = Arc::default();
        Banc {
            lance: lancer_sur(donnees.path(), public.path(), &relances).await,
            donnees,
            _public: public,
            travail,
            relances,
        }
    }

    /// Ce que le modèle de `conversation` aurait, les programmes offerts.
    fn boite(&self, conversation: &str) -> Boite {
        outils_d_agent(axolithe_outils::Options {
            creation: true,
            workspace: Workspace::dossier(self.travail.path()).unwrap(),
            limites: Limites {
                octets: 16 * 1024,
                dossier: None,
            },
            images: None,
            interprete: Some(Interprete::detecter()),
            web: None,
            recherche: None,
        })
        .avec_programmes(&self.lance.etat.programmes.pour(conversation))
    }

    /// Lance le site pour `conversation` et le laisse ouvert ; son numéro, et celui de son processus.
    async fn site(&self, conversation: &str) -> (u32, u32) {
        let programme = std::env::current_exe().unwrap().to_string_lossy().replace('\\', "/");
        let dossier = self.travail.path().join(conversation);
        fs::create_dir_all(&dossier).unwrap();
        let _ = fs::remove_file(dossier.join("pid"));
        let vers = dossier.to_string_lossy().replace('\\', "/");
        let suite = format!("'{programme}' role_site --exact --nocapture -q");
        let commande = if Interprete::detecter().est_powershell() {
            format!("$env:{DOSSIER}='{vers}'; & {suite}")
        } else {
            format!("{DOSSIER}='{vers}' {suite}")
        };
        let arguments = json!({"command": commande, "background": true}).to_string();
        let annulation = Annulation::new();
        let contexte = Contexte {
            accord: &Oui,
            annulation: &annulation,
            lanceur: None,
            messager: None,
            ecoute: None,
            temoin: None,
        };
        // La boîte ne vit que le temps de l'appel : le programme, lui, reste.
        let sortie = self.boite(conversation).appeler("shell", &arguments, &contexte).await;
        let Rendu::Commande {
            fin: FinDeCommande::Continue(numero),
            ..
        } = sortie.unwrap().rendu
        else {
            panic!("le site ne continue pas");
        };
        let pid = attendre_que("le numéro du site", async || {
            let ecrit = fs::read_to_string(dossier.join("pid")).unwrap_or_default();
            ecrit.parse::<u32>().map_err(|_| ecrit)
        })
        .await;
        (numero, pid)
    }

    /// Une demande de la page ; son statut et son corps.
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

    async fn lire(&self, chemin: &str) -> Value {
        let (statut, dit) = self.demander(&format!("GET {chemin}"), json!({})).await;
        assert_eq!(statut, 200, "{chemin} : {dit}");
        dit
    }

    async fn conversation(&self, id: &str) {
        let messages =
            json!([{"role": "user", "content": "Lance le site."}, {"role": "assistant", "content": "Lancé."}]);
        let (statut, dit) = self
            .demander("POST /api/history/save", json!({"id": id, "messages": messages}))
            .await;
        assert_eq!(statut, 200, "{dit}");
    }

    /// Les avis qui attendent le modèle dans `conversation`.
    async fn avis(&self, conversation: &'static str) -> Vec<String> {
        let prendre = move |connexion: &mut _| {
            let pris = arrivees::prendre(connexion, conversation, 9)?;
            arrivees::rendre(connexion, &pris.iter().map(|un| un.id).collect::<Vec<_>>())?;
            assert!(pris.iter().all(|un| un.origine == Origine::Programme));
            Ok(pris)
        };
        let pris = self.lance.etat.base.faire(prendre).await.unwrap();
        let texte = |un: arrivees::Arrivee| un.nouveau["message"]["content"].as_str().unwrap().to_string();
        pris.into_iter().map(texte).collect()
    }

    async fn arreter(self) -> axolithe_essais::Dossier {
        self.lance.etat.arret.annuler();
        tokio::time::timeout(AU_PLUS, self.lance.fini).await.unwrap().unwrap();
        self.donnees
    }
}

fn visiter(adresse: &str) -> std::io::Result<String> {
    let port: u16 = adresse
        .trim_end_matches('/')
        .rsplit(':')
        .next()
        .unwrap()
        .parse()
        .unwrap();
    let mut flux = TcpStream::connect(("127.0.0.1", port))?;
    flux.write_all(b"GET / HTTP/1.1\r\n\r\n")?;
    let mut texte = String::new();
    flux.read_to_string(&mut texte)?;
    Ok(texte)
}

async fn mort(pid: u32) {
    attendre_que("le programme vraiment arrêté", async || {
        if vivant(pid) { Err(pid) } else { Ok(()) }
    })
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn la_page_voit_un_programme_suit_sa_sortie_et_l_arrete() {
    let banc = Banc::new().await;
    assert_eq!(banc.lire("/api/programmes").await, json!({"programmes": []}));
    let (numero, pid) = banc.site(UNE).await;
    assert_eq!(numero, 1);

    // Tout ce que l'écran demandera, en une vue.
    let liste = banc.lire("/api/programmes").await;
    let vue = liste["programmes"][0].clone();
    let adresse = vue["adresse"].as_str().unwrap().to_string();
    let cles: Vec<&str> = vue.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        cles,
        [
            "conversation",
            "numero",
            "commande",
            "dossier",
            "automatique",
            "etat",
            "cause",
            "code",
            "derniere",
            "adresse",
            "depuis",
            "fini"
        ]
    );
    assert_eq!((&vue["conversation"], &vue["numero"]), (&json!(UNE), &json!(1)));
    assert_eq!((&vue["etat"], &vue["automatique"]), (&json!("en-cours"), &json!(false)));
    assert!(vue["commande"].as_str().unwrap().contains("role_site"));
    assert_eq!(
        (&vue["code"], &vue["cause"], &vue["fini"]),
        (&Value::Null, &Value::Null, &Value::Null)
    );
    assert_eq!(banc.lire(&format!("/api/programmes?conversation={UNE}")).await, liste);
    assert_eq!(
        banc.lire(&format!("/api/programmes?conversation={AUTRE}")).await,
        json!({"programmes": []})
    );

    // Sa sortie à la demande, puis la suite seulement.
    let sortie = format!("/api/programmes/{UNE}/1/sortie");
    let lue = banc.lire(&sortie).await;
    assert!(
        lue["texte"].as_str().unwrap().contains(&format!("Local: {adresse}")),
        "{lue}"
    );
    assert_eq!(lue["coupee"], false);
    let position = lue["position"].as_u64().unwrap();
    assert!(visiter(&adresse).unwrap().ends_with("bonjour"));
    let suite = attendre_que("la suite de sa sortie", async || {
        let suite = banc.lire(&format!("{sortie}?depuis={position}")).await;
        if suite["texte"] == "" { Err(suite) } else { Ok(suite) }
    })
    .await;
    assert_eq!(
        (&suite["texte"], &suite["coupee"]),
        (&json!("demande 0\n"), &json!(false))
    );

    // Arrêté par l'utilisateur : la page le sait, le modèle aussi.
    let (statut, dit) = banc
        .demander(&format!("POST /api/programmes/{UNE}/1/arreter"), json!({}))
        .await;
    assert_eq!(statut, 200);
    let vue = &dit["programme"];
    assert_eq!((&vue["etat"], &vue["cause"]), (&json!("arrete"), &json!("utilisateur")));
    assert!(vue["fini"].is_string() && vue["adresse"].is_null(), "{vue}");
    mort(pid).await;
    assert!(visiter(&adresse).is_err());
    let avis = banc.avis(UNE).await;
    assert!(
        avis.len() == 1 && avis[0].contains("The user stopped program 1 ("),
        "{avis:?}"
    );
    // Ni un message en attente pour la page, ni une seconde fin pour un second clic.
    assert_eq!(
        banc.lire(&format!("/api/arrivees?conversation={UNE}")).await,
        json!({"arrivees": []})
    );
    let (statut, encore) = banc
        .demander(&format!("POST /api/programmes/{UNE}/1/arreter"), json!({}))
        .await;
    assert_eq!((statut, &encore["programme"]), (200, vue));
    assert_eq!(banc.avis(UNE).await.len(), 1);

    // Fini, il reste avec sa conversation, sa sortie aussi.
    assert_eq!(banc.lire("/api/programmes").await, json!({"programmes": []}));
    let gardes = banc.lire(&format!("/api/programmes?conversation={UNE}")).await;
    assert_eq!(&gardes["programmes"][0], vue);
    let lue = banc.lire(&format!("{sortie}?depuis={position}")).await;
    assert!(
        lue["texte"].as_str().unwrap().contains("Local: ") && lue["coupee"] == true,
        "{lue}"
    );
    for absent in [
        format!("GET /api/programmes/{UNE}/2/sortie"),
        format!("POST /api/programmes/{AUTRE}/1/arreter"),
        "GET /api/programmes/..%2F..%2Fjournaux/1/sortie".into(),
    ] {
        assert_eq!(banc.demander(&absent, json!({})).await.0, 404, "{absent}");
    }

    // Le fil l'a dit : son départ, son adresse, sa dernière ligne, sa fin.
    let dernier = banc.lance.etat.fil.dernier();
    let mut suite = banc.lance.etat.fil.suivre(Some(0));
    let mut dits = Vec::new();
    loop {
        match suite.prochain().await {
            Recu::Evenement(evenement) => {
                if evenement.genre.nom() == "programme" {
                    dits.push(evenement.donnees.clone());
                }
                if evenement.numero >= dernier {
                    break;
                }
            }
            Recu::Trou => panic!("le fil n'a pas tout gardé"),
        }
    }
    assert_eq!(dits[0]["etat"], "en-cours");
    assert!(dits.iter().any(|dit| dit["adresse"] == adresse.as_str()));
    assert_eq!(dits.last().unwrap(), vue);
    assert_eq!(dits.iter().filter(|dit| dit["etat"] == "arrete").count(), 1);
    banc.arreter().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn la_conversation_supprimee_arrete_ses_programmes_et_leur_sortie_part_avec_elle() {
    let banc = Banc::new().await;
    for id in [UNE, AUTRE] {
        banc.conversation(id).await;
    }
    let ((_, sien), (_, autre)) = (banc.site(UNE).await, banc.site(AUTRE).await);
    let fichier = banc
        .donnees
        .path()
        .join("history")
        .join(UNE)
        .join("programmes")
        .join("1.log");
    assert!(fichier.is_file());

    // Une suppression que la page fait d'elle-même est refusée : elle a du contenu. Rien ne s'arrête.
    let seule = json!({"id": UNE, "confirm": true, "reason": "studio-empty"});
    let (_, refus) = banc.demander("POST /api/history/delete", seule).await;
    assert!(refus["trashed"] != true, "{refus}");
    let (statut, dit) = banc
        .demander("POST /api/history/delete", json!({"id": UNE, "confirm": true}))
        .await;
    assert_eq!((statut, &dit["trashed"]), (200, &json!(true)));
    mort(sien).await;
    assert!(vivant(autre), "l'autre conversation garde le sien");
    // À la corbeille, elle peut revenir : le modèle saura que son site ne tourne plus.
    let avis = banc.avis(UNE).await;
    assert!(
        avis.len() == 1 && avis[0].contains("the user had deleted this conversation"),
        "{avis:?}"
    );
    assert!(fichier.is_file());

    let (statut, _) = banc
        .demander("POST /api/history/erase", json!({"id": UNE, "confirm": true}))
        .await;
    assert_eq!(statut, 200);
    assert!(!fichier.exists());
    assert!(banc.avis(UNE).await.is_empty());
    assert_eq!(
        banc.lire(&format!("/api/programmes?conversation={UNE}")).await,
        json!({"programmes": []})
    );

    // Tout l'historique effacé : plus rien ne tourne.
    let (statut, dit) = banc.demander("POST /api/history/clear", json!({"confirm": true})).await;
    assert_eq!(statut, 200, "{dit}");
    mort(autre).await;
    assert_eq!(banc.lire("/api/programmes").await, json!({"programmes": []}));
    banc.arreter().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn axolithe_ferme_arrete_tout_et_relance_le_dit_sans_rien_reprendre() {
    let banc = Banc::new().await;
    banc.conversation(UNE).await;
    let (_, premier) = banc.site(UNE).await;
    let (_, second) = banc.site(AUTRE).await;
    // Ce que la page demande avant de fermer.
    assert_eq!(
        banc.lire("/api/programmes").await["programmes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    // Un programme ne retient ni une relance ni une mise à jour (la même règle : `systeme::occupe`, `ce_qui_finit`).
    let (statut, dit) = banc.demander("POST /api/relaunch", json!({"always": true})).await;
    assert_eq!((statut, *banc.relances.lock().unwrap()), (202, 1), "{dit}");
    assert!(vivant(premier), "la relance demandée n'est pas encore l'arrêt");
    let pour_relancer = json!({"onlyIfIdle": true, "installationId": banc.lance.etat.installation,
        "sourceRevision": banc.lance.etat.revision});
    let (statut, dit) = banc.demander("POST /api/shutdown", pour_relancer).await;
    assert_eq!(statut, 202, "{dit}");

    let donnees = banc.arreter().await;
    // Arrêtés avant que le serveur n'ait fini : le suivant n'en trouve aucun.
    assert!(!vivant(premier) && !vivant(second));
    let suivant = relance(donnees).await;
    assert_eq!(suivant.lire("/api/programmes").await, json!({"programmes": []}));
    let vus = suivant.lire(&format!("/api/programmes?conversation={UNE}")).await;
    let vue = &vus["programmes"][0];
    assert_eq!(
        (&vue["etat"], &vue["cause"]),
        (&json!("arrete"), &json!(CAUSE_DE_L_APPLICATION))
    );
    assert!(vue["fini"].is_string());
    for conversation in [UNE, AUTRE] {
        let avis = suivant.avis(conversation).await;
        assert!(
            avis.len() == 1 && avis[0].contains("is no longer running: Axolithe was closed"),
            "{avis:?}"
        );
        assert!(avis[0].contains("Local: http://localhost:"), "{avis:?}");
    }
    // Son numéro n'est pas redonné.
    assert_eq!(suivant.site(UNE).await.0, 2);
    suivant.arreter().await;
}

/// Un serveur de plus sur les mêmes données.
async fn relance(donnees: axolithe_essais::Dossier) -> Banc {
    let dossier = || axolithe_essais::dossier().unwrap();
    let (public, travail) = (dossier(), dossier());
    let relances = Arc::default();
    Banc {
        lance: lancer_sur(donnees.path(), public.path(), &relances).await,
        donnees,
        _public: public,
        travail,
        relances,
    }
}

/// Axolithe planté : le système a tué ses programmes avec lui (`axolithe-machine/tests/processus.rs`), personne n'a écrit leur
/// fin. Le suivant la dit, une fois.
#[tokio::test(flavor = "multi_thread")]
async fn apres_un_plantage_un_programme_d_avant_n_est_jamais_dit_en_cours() {
    let banc = Banc::new().await;
    let donnees = banc.arreter().await;
    {
        let base = axolithe_store::Base::ouvrir(&donnees.path().join("axolithe.sqlite")).unwrap();
        let mut connexion = base.tenir();
        let laisse = programmes::Programme {
            conversation: UNE.into(),
            numero: 0,
            commande: "npm run dev".into(),
            dossier: "/site".into(),
            automatique: false,
            etat: programmes::Etat::EnCours,
            derniere: String::new(),
            adresse: None,
            lance_le: "2026-12-24T09:00:00.000Z".into(),
            fini_le: None,
        };
        assert_eq!(programmes::commencer(&mut connexion, &laisse).unwrap(), 1);
        let fichier = programmes::sortie(&donnees.path().join("history"), UNE, 1).unwrap();
        fs::create_dir_all(fichier.parent().unwrap()).unwrap();
        fs::write(fichier, format!("{}\nprêt\nGET /\n\n", "é".repeat(50_000))).unwrap();
    }
    let mut donnees = donnees;
    for _ in 0..2 {
        let suivant = relance(donnees).await;
        assert_eq!(suivant.lire("/api/programmes").await, json!({"programmes": []}));
        let vus = suivant.lire(&format!("/api/programmes?conversation={UNE}")).await;
        let vue = &vus["programmes"][0];
        assert_eq!(
            (&vue["etat"], &vue["cause"]),
            (&json!("arrete"), &json!(CAUSE_DE_L_APPLICATION))
        );
        // Quand il a planté, personne ne le sait.
        assert_eq!((&vue["derniere"], &vue["fini"]), (&json!("GET /"), &Value::Null));
        let avis = suivant.avis(UNE).await;
        assert!(
            avis.len() == 1 && avis[0].contains("Program 1 (`npm run dev`) is no longer running"),
            "{avis:?}"
        );
        assert!(avis[0].ends_with("prêt\nGET /\n</axolithe_program>"), "{avis:?}");
        donnees = suivant.arreter().await;
    }
}

/// La route de mise au point lance un vrai programme par l'outil du modèle : la page s'essaie avec lui, sans modèle.
#[cfg(debug_assertions)]
#[tokio::test(flavor = "multi_thread")]
async fn la_page_s_essaie_avec_un_vrai_programme_sans_modele() {
    let banc = Banc::new().await;
    let dossier = banc.travail.path().to_string_lossy().into_owned();
    let lancer = async |conversation: &str, commande: &str| {
        let corps = json!({"conversationId": conversation, "dossier": dossier, "commande": commande});
        banc.demander("POST /api/essai/programme", corps).await
    };
    let (statut, dit) = lancer(UNE, "echo pret; sleep 120").await;
    let vue = &dit["programme"];
    assert_eq!(statut, 200, "{dit}");
    assert_eq!(
        (&vue["numero"], &vue["etat"], &vue["derniere"]),
        (&json!(1), &json!("en-cours"), &json!("pret"))
    );
    assert_eq!(vue["commande"], "echo pret; sleep 120");
    assert!(
        dit["lu"]
            .as_str()
            .unwrap()
            .starts_with("Program 1 is running in the background"),
        "{dit}"
    );
    assert_eq!(banc.lire("/api/programmes").await["programmes"], json!([vue]));
    // Déjà fini : sa fin.
    let (_, dit) = lancer(UNE, "echo pris; exit 3").await;
    assert_eq!(
        (&dit["programme"]["etat"], &dit["programme"]["code"]),
        (&json!("fini"), &json!(3)),
        "{dit}"
    );
    // Pas parti : la raison que le modèle lirait, pas le programme d'avant.
    let (statut, dit) = lancer(UNE, " ").await;
    assert_eq!(
        (statut, dit),
        (
            200,
            json!({"programme": null, "lu": "Error: command must not be empty"})
        )
    );
    assert_eq!(lancer("pas-un-identifiant", "echo x").await.0, 400);
    banc.arreter().await;
}

/// Un faux service « compatible OpenAI » : il répond « Bien. » à tout, et rend la première demande qui donne des outils.
fn faux_service() -> (String, std::sync::mpsc::Receiver<Value>) {
    let ecoute = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let base = format!("http://{}/v1", ecoute.local_addr().unwrap());
    let (dire, dit) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for client in ecoute.incoming() {
            let (mut client, mut lu, mut morceau) = (client.unwrap(), Vec::new(), [0; 16 * 1024]);
            let entiere = |lu: &[u8]| -> Option<Vec<u8>> {
                let fin = lu.windows(4).position(|suite| suite == b"\r\n\r\n")? + 4;
                let tete = String::from_utf8_lossy(&lu[..fin]).to_lowercase();
                let longueur = tete
                    .lines()
                    .find_map(|ligne| ligne.strip_prefix("content-length:")?.trim().parse().ok());
                Some(lu.get(fin..fin + longueur.unwrap_or(0))?.to_vec())
            };
            let corps = loop {
                if let Some(corps) = entiere(&lu) {
                    break corps;
                }
                match client.read(&mut morceau) {
                    Ok(n) if n > 0 => lu.extend_from_slice(&morceau[..n]),
                    _ => break Vec::new(),
                }
            };
            let demande: Value = serde_json::from_slice(&corps).unwrap_or_default();
            if demande["tools"].is_array() {
                let _ = dire.send(demande);
            }
            let reponse = "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Bien.\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
            let _ = write!(
                client,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{reponse}",
                reponse.len()
            );
        }
    });
    (base, dit)
}

/// Ce qu'un vrai serveur donne au modèle : de quoi ranger, et laisser tourner un programme là où ses demandes se reconnaissent.
#[tokio::test(flavor = "multi_thread")]
async fn le_modele_recoit_de_quoi_ranger_et_laisser_tourner() {
    let banc = Banc::new().await;
    let (base, demandes) = faux_service();
    let poster = async |chemin: &str, corps: Value| {
        let (statut, dit) = banc.demander(&format!("POST {chemin}"), corps).await;
        assert!((200..300).contains(&statut), "{chemin} : {statut} {dit}");
        dit
    };
    let service = json!({"preset": "custom", "name": "Essai", "baseUrl": base, "model": "essai", "key": "essai"});
    let id = poster("/api/remote/save", service).await["saved"]["id"].clone();
    poster("/api/remote/select", json!({"id": id})).await;
    let travail = banc.travail.path().to_string_lossy().into_owned();
    poster("/api/agent/workspace", json!({"project": "inbox", "path": travail})).await;
    let message = json!({"role": "user", "content": "Bonjour."});
    poster(
        "/api/tours",
        json!({"conversationId": UNE, "project": "inbox", "message": message}),
    )
    .await;
    let demande = tokio::task::spawn_blocking(move || demandes.recv_timeout(AU_PLUS))
        .await
        .unwrap()
        .unwrap();
    let outils = demande["tools"].as_array().unwrap();
    let outil = |nom: &str| outils.iter().find(|un| un["function"]["name"] == nom);
    assert!(outil("move").is_some(), "{outils:?}");
    let offerts = axolithe_outils::programmes::OFFERTS;
    assert_eq!(outil("stop_program").is_some(), offerts);
    let shell = outil("shell").unwrap();
    assert_eq!(
        shell["function"]["parameters"]["properties"]["background"].is_object(),
        offerts
    );
    banc.arreter().await;
}
