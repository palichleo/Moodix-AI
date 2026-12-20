//! L'agent vu de la page, par le serveur lancé pour de vrai : le Workspace d'un projet, choisi, gardé avec lui et
//! partagé par ses conversations ; un dossier qui n'existe pas refusé.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;
use std::time::Duration;

use moodix_core::chemins::Dossiers;
use moodix_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

struct Reponse {
    statut: u16,
    corps: Vec<u8>,
}

impl Reponse {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.corps)
            .unwrap_or_else(|_| panic!("JSON attendu : {}", String::from_utf8_lossy(&self.corps)))
    }
}

/// Une demande HTTP/1.1 écrite à la main ; la réponse lue jusqu'à la fermeture (son corps tel quel, octets compris).
async fn demander(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &[u8]) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nContent-Length: {}\r\nAuthorization: Bearer {}\r\n",
        lance.adresse.port(),
        corps.len(),
        lance.etat.jeton
    );
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    texte.push_str("\r\n");
    flux.write_all(texte.as_bytes()).await.unwrap();
    flux.write_all(corps).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(Duration::from_secs(60), flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|morceau| morceau == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8(octets[..fin].to_vec()).unwrap();
    let statut = tete.lines().next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    Reponse {
        statut,
        corps: octets[fin + 4..].to_vec(),
    }
}

async fn poster(lance: &Lance, chemin: &str, corps: Value) -> Reponse {
    demander(
        lance,
        &format!("POST {chemin}"),
        &[("Content-Type", "application/json"), ("X-Moodix-Tab", "onglet-1")],
        corps.to_string().as_bytes(),
    )
    .await
}

async fn lire(lance: &Lance, chemin: &str) -> Reponse {
    demander(lance, &format!("GET {chemin}"), &[], b"").await
}

async fn lancer_sur(donnees: &Path) -> (Lance, tempfile::TempDir) {
    let public = tempfile::tempdir().unwrap();
    std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
    let dossiers = Dossiers::depuis(donnees.to_path_buf(), None, public.path().to_path_buf());
    (
        lancer(Options {
            port: 0,
            dossiers,
            coffre: ChoixCoffre::Memoire,
            controle: Default::default(),
        })
        .await
        .unwrap(),
        public,
    )
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(Duration::from_secs(10), lance.fini)
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn le_workspace_d_un_projet_se_choisit_se_garde_et_se_retire() {
    let donnees = tempfile::tempdir().unwrap();
    let dossier = tempfile::tempdir().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let projet = poster(&lance, "/api/projects/save", json!({"name": "Phare"}))
        .await
        .json()["project"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    // Pas de Workspace au début : l'agent travaillerait sur tout l'ordinateur. La capacité est éteinte.
    let vue = lire(&lance, &format!("/api/agent?project={projet}")).await.json();
    assert_eq!(vue, json!({"agent": false, "workspace": null}));
    let choisi = poster(
        &lance,
        "/api/agent/workspace",
        json!({"project": projet, "path": dossier.path().to_string_lossy()}),
    )
    .await;
    assert_eq!(choisi.statut, 200);
    let gardee = choisi.json();
    let chemin = gardee["workspace"]["path"].as_str().unwrap().to_string();
    assert_eq!(
        Path::new(&chemin).canonicalize().unwrap(),
        dossier.path().canonicalize().unwrap()
    );
    assert_eq!(
        gardee["workspace"]["name"],
        dossier.path().file_name().unwrap().to_string_lossy().as_ref()
    );
    assert_eq!(gardee["workspace"]["exists"], true);
    // Gardé avec le projet ; « Sans projet » n'en a pas.
    assert_eq!(
        lire(&lance, &format!("/api/agent?project={projet}")).await.json(),
        gardee
    );
    assert_eq!(lire(&lance, "/api/agent").await.json()["workspace"], Value::Null);
    // Un dossier qui n'existe pas est refusé, et l'ancien reste.
    let absent = poster(
        &lance,
        "/api/agent/workspace",
        json!({"project": projet, "path": dossier.path().join("absent").to_string_lossy()}),
    )
    .await;
    assert_eq!(absent.statut, 404);
    assert_eq!(absent.json()["code"], "dossier-absent");
    assert_eq!(
        lire(&lance, &format!("/api/agent?project={projet}")).await.json(),
        gardee
    );
    // Retiré : tout l'ordinateur.
    let retire = poster(&lance, "/api/agent/workspace", json!({"project": projet, "path": null})).await;
    assert_eq!(retire.json()["workspace"], Value::Null);
    // Un projet inconnu, un chemin qui n'est pas un texte : refusés.
    let inconnu = poster(
        &lance,
        "/api/agent/workspace",
        json!({"project": "aaaaaaaa-0000-4000-8000-000000000009", "path": null}),
    )
    .await;
    assert_eq!(inconnu.statut, 404);
    let faux = poster(&lance, "/api/agent/workspace", json!({"project": projet, "path": 3})).await;
    assert_eq!(faux.statut, 400);
    arreter(lance).await;
}
