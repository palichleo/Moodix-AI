//! Les maquettes par le serveur lancé pour de vrai : l'adresse qui en ouvre une et sa politique, ce qui est refusé, revenir à
//! une version.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;

use moodix_core::chemins::Dossiers;
use moodix_essais::AU_PLUS;
use moodix_server::{ChoixCoffre, Lance, Options, POLITIQUE_D_UNE_MAQUETTE, lancer};
use moodix_store::apercus::{self, Ecran, Origine};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const CONV: &str = "11111111-2222-4333-8444-555555555555";
const AUTRE: &str = "11111111-2222-4333-8444-666666666666";
const ECRAN: Ecran = Ecran {
    largeur: 1280,
    hauteur: 800,
};

struct Reponse {
    statut: u16,
    entetes: String,
    corps: String,
}

impl Reponse {
    fn json(&self) -> Value {
        serde_json::from_str(&self.corps).unwrap_or_else(|_| panic!("JSON attendu : {}", self.corps))
    }
    fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes.lines().find_map(|ligne| {
            let (sien, valeur) = ligne.split_once(':')?;
            sien.eq_ignore_ascii_case(nom).then(|| valeur.trim())
        })
    }
}

async fn demander(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &str) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
        lance.adresse.port(),
        corps.len()
    );
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    flux.write_all(format!("{texte}\r\n{corps}").as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let texte = String::from_utf8_lossy(&octets).into_owned();
    let (entetes, corps) = texte.split_once("\r\n\r\n").unwrap();
    Reponse {
        statut: entetes.split(' ').nth(1).unwrap().parse().unwrap(),
        entetes: entetes.to_string(),
        corps: corps.to_string(),
    }
}

/// Une demande de la page de Moodix, avec sa clé.
async fn api(lance: &Lance, ligne: &str, corps: Value) -> Reponse {
    let cle = format!("Bearer {}", lance.etat.jeton);
    demander(lance, ligne, &[("Authorization", &cle)], &corps.to_string()).await
}

async fn lancer_ici(dossier: &Path) -> Lance {
    let public = dossier.join("page");
    std::fs::create_dir_all(&public).unwrap();
    std::fs::write(public.join("index.html"), "<!doctype html>").unwrap();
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

/// Le fichier d'une maquette, écrit puis gardé comme quand le modèle le montre.
fn montrer(lance: &Lance, fichier: &Path, html: &str) {
    std::fs::write(fichier, html).unwrap();
    let historique = &lance.etat.dossiers.historique;
    apercus::garder(historique, CONV, fichier, html.as_bytes(), ECRAN, Origine::Montree).unwrap();
}

async fn versions(lance: &Lance) -> Vec<Value> {
    let reponse = api(lance, &format!("GET /api/apercus/{CONV}"), json!({})).await;
    assert_eq!(reponse.statut, 200, "{}", reponse.corps);
    reponse.json()["versions"].as_array().unwrap().clone()
}

#[tokio::test]
async fn une_version_s_ouvre_enfermee_et_la_politique_de_la_page_ne_bouge_pas() {
    let dossier = moodix_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let fichier = dossier.path().join("accueil.html");
    montrer(&lance, &fichier, "<!doctype html>\n<h1>Accueil</h1>");

    let adresse = versions(&lance).await[0]["adresse"].as_str().unwrap().to_string();
    let ouverte = demander(&lance, &format!("GET {adresse}"), &[("Sec-Fetch-Dest", "iframe")], "").await;
    assert_eq!(ouverte.statut, 200);
    assert_eq!(
        ouverte.entete("content-security-policy"),
        Some(POLITIQUE_D_UNE_MAQUETTE)
    );
    assert_eq!(ouverte.entete("content-type"), Some("text/html; charset=utf-8"));
    assert_eq!(ouverte.entete("x-dns-prefetch-control"), Some("off"));
    assert_eq!(ouverte.entete("cache-control"), Some("no-store"));
    assert!(ouverte.corps.starts_with("<!doctype html><script>"));
    assert!(ouverte.corps.ends_with("<h1 data-moodix-ligne=\"2\">Accueil</h1>"));
    // (La même, au caractère près : ce qu'elle interdit est ce qui la tient enfermée.)
    assert_eq!(
        POLITIQUE_D_UNE_MAQUETTE,
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; webrtc 'block'; frame-ancestors 'self'"
    );

    let vide = demander(&lance, "GET /apercu/vide", &[], "").await;
    assert_eq!(vide.entete("content-security-policy"), Some(POLITIQUE_D_UNE_MAQUETTE));
    assert_eq!(vide.corps, "<!doctype html><title></title>");

    // Le reste de Moodix garde la sienne, maquette ouverte ou refusée.
    for ligne in [
        "GET /",
        "GET /api/status",
        "GET /apercu/x/1",
        &format!("GET /api/apercus/{CONV}"),
    ] {
        let reponse = demander(&lance, ligne, &[], "").await;
        assert_eq!(
            reponse.entete("content-security-policy"),
            Some(moodix_server::securite::POLITIQUE_CONTENU),
            "{ligne}"
        );
    }
    arreter(lance).await;
}

#[tokio::test]
async fn une_cle_fausse_un_chemin_qui_remonte_et_une_demande_de_la_maquette_sont_refuses() {
    let dossier = moodix_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    montrer(&lance, &dossier.path().join("a.html"), "<p>a</p>");
    montrer(&lance, &dossier.path().join("b.html"), "<p>b</p>");
    let adresses: Vec<String> = versions(&lance)
        .await
        .iter()
        .map(|version| version["adresse"].as_str().unwrap().to_string())
        .collect();
    let cle = adresses[0].split_once("?key=").unwrap().1;
    let fausse = format!("{}{}", if cle.starts_with('0') { '1' } else { '0' }, &cle[1..]);
    for chemin in [
        format!("/apercu/{CONV}/1"),
        format!("/apercu/{CONV}/1?key="),
        format!("/apercu/{CONV}/1?key={fausse}"),
        // La clé d'une version n'ouvre ni une autre version, ni une autre conversation, ni un média.
        format!("/apercu/{CONV}/2?key={cle}"),
        format!("/apercu/{AUTRE}/1?key={cle}"),
        format!("/media/previews/{CONV}?key={cle}"),
        format!("/apercu/{CONV}/..%2F1?key={cle}"),
        format!("/apercu/{CONV}/1/..%2F..%2F1.json?key={fausse}"),
        format!("/apercu/..%2F{CONV}/1?key={cle}"),
    ] {
        let reponse = demander(&lance, &format!("GET {chemin}"), &[], "").await;
        assert!([401, 403].contains(&reponse.statut), "{chemin} : {}", reponse.statut);
        assert!(!reponse.corps.contains("<p"), "{chemin}");
    }
    // La bonne clé, mais un nom d'image qui remonte ; un chemin écrit avec `..`.
    for chemin in [
        format!("/apercu/{CONV}/1/..%2F1.html?key={cle}"),
        format!("/apercu/{CONV}/1/..%5C1.json?key={cle}"),
        format!("/apercu/{CONV}/1/1280x800.png?key={cle}"),
        format!("/apercu/{CONV}/../../moodix.db?key={cle}"),
        format!("/api/apercus/..%2F..%2F{CONV}"),
        "/api/apercus/..%2F../1/revenir".into(),
    ] {
        let reponse = api(&lance, &format!("GET {chemin}"), json!({})).await;
        assert!((400..500).contains(&reponse.statut), "{chemin} : {}", reponse.statut);
    }
    // Ouverte hors d'un cadre, elle pourrait changer d'adresse : refusée.
    let seule = demander(
        &lance,
        &format!("GET {}", adresses[0]),
        &[("Sec-Fetch-Dest", "document")],
        "",
    )
    .await;
    assert_eq!(seule.statut, 403);
    // Ce qu'elle demanderait elle-même vient d'une origine `null` : refusé partout, même avec la clé de la page.
    let jeton = format!("Bearer {}", lance.etat.jeton);
    for ligne in [
        "GET /api/status".to_string(),
        format!("GET /api/apercus/{CONV}"),
        format!("POST /api/apercus/{CONV}/1/revenir"),
    ] {
        let reponse = demander(&lance, &ligne, &[("Origin", "null"), ("Authorization", &jeton)], "{}").await;
        assert_eq!(
            (reponse.statut, reponse.json()["error"].clone()),
            (403, json!("Origine refusée.")),
            "{ligne}"
        );
        let sans_cle = demander(&lance, &ligne, &[], "{}").await;
        assert_eq!(sans_cle.statut, 401, "{ligne}");
    }
    arreter(lance).await;
}

#[tokio::test]
async fn revenir_a_une_version_remet_le_fichier_et_ne_perd_rien() {
    let dossier = moodix_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let fichier = dossier.path().join("accueil.html");
    montrer(&lance, &fichier, "<p>un</p>");
    montrer(&lance, &fichier, "<p>deux</p>");
    let dites = |versions: &[Value]| -> Vec<(u64, u64, bool, String)> {
        versions
            .iter()
            .map(|version| {
                (
                    version["numero"].as_u64().unwrap(),
                    version["version"].as_u64().unwrap(),
                    version["actuelle"].as_bool().unwrap(),
                    version["origine"].as_str().unwrap().to_string(),
                )
            })
            .collect()
    };
    let montree = || "montree".to_string();
    assert_eq!(
        dites(&versions(&lance).await),
        [(1, 1, false, montree()), (2, 2, true, montree())]
    );
    // L'utilisateur l'a changé dans un autre logiciel depuis : son état devient une version.
    std::fs::write(&fichier, "<p>à la main</p>").unwrap();
    let revenue = api(&lance, &format!("POST /api/apercus/{CONV}/1/revenir"), json!({})).await;
    assert_eq!(revenue.statut, 200, "{}", revenue.corps);
    assert_eq!(std::fs::read_to_string(&fichier).unwrap(), "<p>un</p>");
    let revenue = revenue.json();
    assert_eq!(revenue["gardee"], 3);
    assert_eq!(
        dites(revenue["versions"].as_array().unwrap()),
        [
            (1, 1, true, montree()),
            (2, 2, false, montree()),
            (3, 3, false, "remplacee".into())
        ]
    );
    // Revenir à ce qu'il était : rien de neuf à garder.
    let encore = api(&lance, &format!("POST /api/apercus/{CONV}/3/revenir"), json!({})).await;
    assert_eq!(encore.json()["gardee"], Value::Null);
    assert_eq!(std::fs::read_to_string(&fichier).unwrap(), "<p>à la main</p>");
    let absente = api(&lance, &format!("POST /api/apercus/{CONV}/9/revenir"), json!({})).await;
    assert_eq!(absente.statut, 404);
    arreter(lance).await;
}
