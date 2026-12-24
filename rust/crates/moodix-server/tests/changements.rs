//! Ce que l'agent a changé sur le disque, par le serveur lancé pour de vrai : ce que la page en lit, remettre, rétablir, ce
//! qui est refusé, et ce que devient tout cela avec la conversation.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::fs;
use std::path::{Path, PathBuf};

use futures_util::future::BoxFuture;
use moodix_boucle::changements::{Auteur, TemoinDuTour};
use moodix_core::Annulation;
use moodix_core::chemins::Dossiers;
use moodix_essais::AU_PLUS;
use moodix_outils::{Accord, Contexte, Demande, Limites, Workspace, avec_les_deplacements, outils_d_agent};
use moodix_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const CONV: &str = "11111111-2222-4333-8444-555555555555";
const TOUR: &str = "11111111-2222-4333-8444-777777777777";

/// Une demande de la page, avec ou sans sa clé : le statut et le corps.
async fn api(lance: &Lance, ligne: &str, corps: Value, cle: bool) -> (u16, Value) {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let corps = corps.to_string();
    let jeton = if cle {
        format!("Authorization: Bearer {}\r\n", lance.etat.jeton)
    } else {
        String::new()
    };
    let texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\n{jeton}Content-Type: application/json\r\n\
         Content-Length: {}\r\n\r\n{corps}",
        lance.adresse.port(),
        corps.len()
    );
    flux.write_all(texte.as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let texte = String::from_utf8_lossy(&octets).into_owned();
    let (entetes, corps) = texte.split_once("\r\n\r\n").unwrap();
    (
        entetes.split(' ').nth(1).unwrap().parse().unwrap(),
        serde_json::from_str(corps).unwrap_or_else(|_| panic!("JSON attendu : {corps}")),
    )
}

async fn lire(lance: &Lance, ligne: &str) -> Value {
    let (statut, corps) = api(lance, &format!("GET {ligne}"), json!({}), true).await;
    assert_eq!(statut, 200, "{corps}");
    corps
}

async fn poster(lance: &Lance, ligne: &str, corps: Value) -> Value {
    let (statut, corps) = api(lance, &format!("POST {ligne}"), corps, true).await;
    assert_eq!(statut, 200, "{corps}");
    corps
}

async fn lancer_ici(dossier: &Path) -> Lance {
    let public = dossier.join("page");
    fs::create_dir_all(&public).unwrap();
    fs::write(public.join("index.html"), "<!doctype html>").unwrap();
    lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(dossier.join("donnees"), None, public),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap()
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

struct Oui;

impl Accord for Oui {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async { true })
    }
}

/// Une conversation gardée, et ce que l'agent a fait dans le dossier `travail` pour elle : un fichier modifié, un créé, un
/// déplacé, et une commande.
async fn une_reponse(lance: &Lance, travail: &Path) {
    fs::create_dir_all(travail).unwrap();
    for nom in ["a.txt", "b.txt"] {
        fs::write(travail.join(nom), "avant").unwrap();
    }
    let boite = avec_les_deplacements(outils_d_agent(moodix_outils::Options {
        creation: false,
        workspace: Workspace::dossier(travail).unwrap(),
        limites: Limites {
            octets: 50 * 1024,
            dossier: None,
        },
        images: None,
        interprete: Some(moodix_outils::commande::Interprete::detecter()),
        web: None,
        recherche: None,
    }));
    let historique = lance.etat.dossiers.historique.clone();
    for (appel, outil, arguments) in [
        ("call_0", "write", json!({"path": "a.txt", "content": "après"})),
        ("call_1", "write", json!({"path": "neuf/n.txt", "content": "neuf"})),
        (
            "call_2",
            "move",
            json!({"moves": [{"from": "b.txt", "to": "rangé/b.txt"}]}),
        ),
        ("call_3", "shell", json!({"command": "echo c > commande.txt"})),
    ] {
        let auteur = Auteur {
            reponse: TOUR.into(),
            appel: appel.into(),
            sous_agent: None,
        };
        let annulation = Annulation::new();
        let contexte = Contexte {
            accord: &Oui,
            annulation: &annulation,
            lanceur: None,
            messager: None,
            ecoute: None,
            temoin: TemoinDuTour::de(&historique, CONV, auteur),
        };
        let sortie = boite.appeler(outil, &arguments.to_string(), &contexte).await.unwrap();
        assert!(!sortie.echoue, "{}", sortie.rendu.texte());
    }
    let conversation = json!({
        "id": CONV,
        "messages": [{"role": "user", "content": "Range."}, {"role": "assistant", "content": "C'est rangé."}],
    });
    lance
        .etat
        .base
        .faire(move |connexion| {
            let entree = conversation.as_object().cloned().unwrap();
            moodix_store::conversations::enregistrer(connexion, &historique, &entree, &Default::default())
        })
        .await
        .unwrap();
}

fn la(travail: &Path, nom: &str) -> Option<String> {
    fs::read_to_string(travail.join(nom)).ok()
}

#[tokio::test]
async fn la_page_lit_ce_qu_une_reponse_a_change_la_remet_et_la_retablit() {
    let dossier = moodix_essais::dossier().unwrap();
    let travail = dossier.path().join("travail");
    let lance = lancer_ici(dossier.path()).await;
    let vide = lire(&lance, &format!("/api/changements/{CONV}")).await;
    assert_eq!(vide, json!({"reponses": [], "oublie": false, "enCours": false}));
    // Regarder ne crée rien.
    assert!(!lance.etat.dossiers.historique.join(CONV).exists());
    une_reponse(&lance, &travail).await;

    let mut vue = lire(&lance, &format!("/api/changements/{CONV}")).await;
    let quand = vue["reponses"][0]["quand"].take();
    assert!(quand.as_str().unwrap().ends_with('Z'));
    let chemin = |nom: &str| -> PathBuf {
        nom.split('/')
            .fold(travail.clone(), |chemin, partie| chemin.join(partie))
    };
    let fichier = |quoi: &str, nom: &str, de: Option<&str>, appel: &str, etat: &str| {
        json!({
            "quoi": quoi, "modifie": quoi == "modifie", "dossier": false,
            "chemin": chemin(nom), "nom": nom.rsplit('/').next().unwrap(), "de": de.map(chemin),
            "appels": [appel], "etat": etat, "raison": null,
        })
    };
    let fichiers = |etat: &str| {
        json!([
            fichier("modifie", "a.txt", None, "call_0", etat),
            fichier("cree", "neuf/n.txt", None, "call_1", etat),
            fichier("deplace", "rangé/b.txt", Some("b.txt"), "call_2", etat),
        ])
    };
    let reponse = |etat: &str, a_remettre: u32, a_retablir: u32| {
        json!([{
            "id": TOUR, "quand": null, "appels": ["call_0", "call_1", "call_2", "call_3"], "fichiers": fichiers(etat),
            "commande": true, "aRemettre": a_remettre, "aRetablir": a_retablir,
        }])
    };
    assert_eq!(vue["reponses"], reponse("fait", 3, 0));

    let prevoir = |sens: &str| format!("/api/changements/{CONV}/{TOUR}?sens={sens}");
    assert_eq!(
        lire(&lance, &prevoir("remettre")).await,
        json!({
            "sens": "remettre", "reviennent": 2, "deplaces": 1, "retires": ["n.txt"], "laisses": [], "commande": true,
        })
    );
    // Un fichier changé depuis reste ; les autres reviennent.
    fs::write(travail.join("a.txt"), "à vous").unwrap();
    let prevue = lire(&lance, &prevoir("remettre")).await;
    assert_eq!((&prevue["reviennent"], &prevue["deplaces"]), (&json!(1), &json!(1)));
    assert_eq!(la(&travail, "rangé/b.txt").as_deref(), Some("avant"));
    let remise = poster(&lance, &format!("/api/changements/{CONV}/{TOUR}/remettre"), json!({})).await;
    assert_eq!(remise["revenus"], 2);
    assert_eq!(
        remise["laisses"],
        json!([{"chemin": chemin("a.txt"), "nom": "a.txt", "raison": "change", "detail": null, "reponse": null}])
    );
    assert_eq!(remise["laisses"], prevue["laisses"]);
    assert_eq!(
        lire(&lance, &prevoir("retablir")).await,
        json!({
            "sens": "retablir", "reviennent": 2, "deplaces": 1, "retires": [], "laisses": [], "commande": true,
        })
    );
    assert_eq!(
        (&remise["reponses"][0]["aRemettre"], &remise["reponses"][0]["aRetablir"]),
        (&json!(1), &json!(2))
    );
    assert_eq!(la(&travail, "a.txt").as_deref(), Some("à vous"));
    assert_eq!(la(&travail, "b.txt").as_deref(), Some("avant"));
    assert!(!travail.join("neuf").exists() && !travail.join("rangé").exists());
    // Ce qu'une commande a fait n'est pas suivi : cela reste.
    assert!(travail.join("commande.txt").exists());
    let conversation = lire(&lance, &format!("/api/history/{CONV}")).await;
    let messages = conversation["messages"].as_array().unwrap();
    assert_eq!((messages.len(), messages.last().unwrap()), (3, &remise["message"]));
    assert_eq!(conversation["revision"], remise["revision"]);

    let retablie = poster(&lance, &format!("/api/changements/{CONV}/{TOUR}/retablir"), json!({})).await;
    assert_eq!((&retablie["revenus"], &retablie["laisses"]), (&json!(2), &json!([])));
    assert_eq!(la(&travail, "rangé/b.txt").as_deref(), Some("avant"));
    fs::write(travail.join("a.txt"), "après").unwrap();
    let remise = poster(&lance, &format!("/api/changements/{CONV}/{TOUR}/remettre"), json!({})).await;
    assert_eq!(remise["revenus"], 3);
    let mut toutes = remise["reponses"].clone();
    toutes[0]["quand"].take();
    assert_eq!(toutes, reponse("remis", 0, 3));
    assert_eq!(la(&travail, "a.txt").as_deref(), Some("avant"));
    arreter(lance).await;
}

#[tokio::test]
async fn sans_la_cle_ailleurs_ou_inconnue_la_remise_est_refusee_et_elle_part_avec_sa_conversation() {
    let dossier = moodix_essais::dossier().unwrap();
    let travail = dossier.path().join("travail");
    let lance = lancer_ici(dossier.path()).await;
    une_reponse(&lance, &travail).await;
    let remettre = format!("POST /api/changements/{CONV}/{TOUR}/remettre");
    assert_eq!(api(&lance, &remettre, json!({}), false).await.0, 401);
    for (ligne, statut, code) in [
        (
            format!("POST /api/changements/{CONV}/inconnue/remettre"),
            404,
            "boucle-tour-introuvable",
        ),
        (
            format!("POST /api/changements/{TOUR}/{TOUR}/remettre"),
            404,
            "boucle-tour-introuvable",
        ),
        (
            format!("POST /api/changements/..%2F{CONV}/{TOUR}/remettre"),
            400,
            "conversation-id-invalide",
        ),
        ("GET /api/changements/x".into(), 400, "conversation-id-invalide"),
        (
            format!("GET /api/changements/{CONV}/{TOUR}"),
            400,
            "boucle-demande-invalide",
        ),
        (
            format!("GET /api/changements/{CONV}/inconnue?sens=remettre"),
            404,
            "boucle-tour-introuvable",
        ),
    ] {
        let (recu, corps) = api(&lance, &ligne, json!({}), true).await;
        assert_eq!((recu, corps["code"].as_str()), (statut, Some(code)), "{ligne}");
    }
    assert_eq!(la(&travail, "a.txt").as_deref(), Some("après"));
    // À la corbeille, ses changements l'attendent ; effacée pour de bon, ils partent avec elle.
    let siens = lance.etat.dossiers.historique.join(CONV).join("changements");
    poster(&lance, "/api/history/delete", json!({"id": CONV, "confirm": true})).await;
    poster(&lance, "/api/history/restore", json!({"id": CONV})).await;
    assert_eq!(
        lire(&lance, &format!("/api/changements/{CONV}")).await["reponses"][0]["aRemettre"],
        3
    );
    poster(&lance, "/api/history/delete", json!({"id": CONV, "confirm": true})).await;
    assert!(siens.is_dir());
    poster(&lance, "/api/history/erase", json!({"id": CONV, "confirm": true})).await;
    assert!(!siens.exists());
    // Les fichiers de l'utilisateur, eux, ne bougent pas.
    assert_eq!(la(&travail, "a.txt").as_deref(), Some("après"));
    arreter(lance).await;
}
