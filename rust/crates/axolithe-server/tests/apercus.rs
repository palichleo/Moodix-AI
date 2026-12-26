//! Les maquettes par le serveur lancé pour de vrai : l'adresse qui en ouvre une et sa politique, ce qui est refusé, revenir à
//! une version, et ce que l'outil `preview` reçoit d'une page ouverte, ou sans page.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axolithe_core::Annulation;
use axolithe_core::chemins::Dossiers;
use axolithe_core::evenements::{Genre, Recu};
use axolithe_essais::AU_PLUS;
use axolithe_outils::apercu::{Aveugle, Ecran, Vitrine};
use axolithe_server::{ChoixCoffre, Lance, Options, POLITIQUE_D_UNE_MAQUETTE, VitrineDuServeur, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const CONV: &str = "11111111-2222-4333-8444-555555555555";
const AUTRE: &str = "11111111-2222-4333-8444-666666666666";
const ECRAN: Ecran = Ecran {
    largeur: 1280,
    hauteur: 800,
};
/// Un pixel, en PNG.
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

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

/// Une demande de la page d'Axolithe, avec sa clé.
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

/// Le fichier d'une maquette, écrit puis montré.
async fn montrer(vitrine: &VitrineDuServeur, fichier: &Path, html: &str) -> axolithe_outils::apercu::Gardee {
    std::fs::write(fichier, html).unwrap();
    let voisins = Vec::new();
    vitrine
        .garder(fichier, html.as_bytes().to_vec(), voisins, ECRAN)
        .await
        .unwrap()
}

async fn versions(lance: &Lance) -> Vec<Value> {
    let reponse = api(lance, &format!("GET /api/apercus/{CONV}"), json!({})).await;
    assert_eq!(reponse.statut, 200, "{}", reponse.corps);
    reponse.json()["versions"].as_array().unwrap().clone()
}

/// Une page ouverte : elle suit le fil, prend la première maquette à vérifier, et rend ce que `vu` dit.
async fn page_ouverte(lance: &Lance, vu: Value) -> Value {
    let mut fil = lance.etat.fil.suivre(None);
    let demande = tokio::time::timeout(AU_PLUS, async {
        loop {
            if let Recu::Evenement(evenement) = fil.prochain().await
                && evenement.genre == Genre::Apercu
            {
                return evenement.donnees.clone();
            }
        }
    })
    .await
    .unwrap();
    let id = demande["id"].as_str().unwrap().to_string();
    let prise = api(lance, &format!("POST /api/apercus/dessins/{id}/prendre"), json!({})).await;
    assert_eq!(prise.json(), json!({"prise": true}));
    let deux_fois = api(lance, &format!("POST /api/apercus/dessins/{id}/prendre"), json!({})).await;
    assert_eq!(deux_fois.json(), json!({"prise": false}));
    let rendue = api(lance, &format!("POST /api/apercus/dessins/{id}"), vu).await;
    assert_eq!(rendue.json(), json!({"recue": true}));
    let encore = api(lance, &format!("POST /api/apercus/dessins/{id}"), json!({})).await;
    assert_eq!(encore.json(), json!({"recue": false}));
    demande
}

#[tokio::test]
async fn une_version_s_ouvre_enfermee_et_la_politique_de_la_page_ne_bouge_pas() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let vitrine = VitrineDuServeur::new(&lance.etat, CONV);
    let fichier = dossier.path().join("accueil.html");
    montrer(&vitrine, &fichier, "<!doctype html>\n<h1>Accueil</h1>").await;

    let adresse = versions(&lance).await[0]["adresse"].as_str().unwrap().to_string();
    let ouverte = demander(&lance, &format!("GET {adresse}"), &[("Sec-Fetch-Dest", "iframe")], "").await;
    assert_eq!(ouverte.statut, 200);
    assert_eq!(
        ouverte.entete("content-security-policy"),
        Some(POLITIQUE_D_UNE_MAQUETTE)
    );
    assert_eq!(ouverte.entete("content-type"), Some("text/html; charset=utf-8"));
    assert_eq!(ouverte.entete("x-dns-prefetch-control"), Some("off"));
    // Sans lui, une maquette joignait un site par une page préparée d'avance ou par un appel vidéo (mesuré, Edge 159).
    assert_eq!(ouverte.entete("connection-allowlist"), Some("()"));
    assert_eq!(ouverte.entete("cache-control"), Some("no-store"));
    assert!(ouverte.corps.starts_with("<!doctype html><script>"));
    assert!(ouverte.corps.ends_with("<h1 data-axolithe-ligne=\"2\">Accueil</h1>"));
    // (La même, au caractère près : ce qu'elle interdit est ce qui la tient enfermée.)
    assert_eq!(
        POLITIQUE_D_UNE_MAQUETTE,
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; webrtc 'block'; frame-ancestors 'self'"
    );

    let vide = demander(&lance, "GET /apercu/vide", &[], "").await;
    assert_eq!(vide.entete("content-security-policy"), Some(POLITIQUE_D_UNE_MAQUETTE));
    assert_eq!(vide.entete("connection-allowlist"), Some("()"));
    assert_eq!(vide.corps, "<!doctype html><title></title>");

    // Le reste d'Axolithe garde la sienne, maquette ouverte ou refusée.
    for ligne in [
        "GET /",
        "GET /api/status",
        "GET /apercu/x/1",
        &format!("GET /api/apercus/{CONV}"),
    ] {
        let reponse = demander(&lance, ligne, &[], "").await;
        assert_eq!(
            reponse.entete("content-security-policy"),
            Some(axolithe_server::securite::POLITIQUE_CONTENU),
            "{ligne}"
        );
    }
    arreter(lance).await;
}

#[tokio::test]
async fn une_cle_fausse_un_chemin_qui_remonte_et_une_demande_de_la_maquette_sont_refuses() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let vitrine = VitrineDuServeur::new(&lance.etat, CONV);
    montrer(&vitrine, &dossier.path().join("a.html"), "<p>a</p>").await;
    montrer(&vitrine, &dossier.path().join("b.html"), "<p>b</p>").await;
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
        format!("/apercu/{CONV}/../../axolithe.db?key={cle}"),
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
        "POST /api/apercus/dessins/x".to_string(),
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
async fn ses_fichiers_voisins_sont_dans_la_page_et_ses_autres_pages_s_ouvrent_sans_rien_ouvrir_de_plus() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let vitrine = VitrineDuServeur::new(&lance.etat, CONV);
    let voisins = [
        ("style.css", "h1{color:red}"),
        ("contact.html", "<link rel=stylesheet href=style.css><h1>Contact</h1>"),
        ("à lire/prix.html", "<h1>Prix</h1>"),
        ("photo.png", "P"),
    ];
    let html = "<!doctype html><link rel=stylesheet href=style.css><img src=photo.png><script src=absent.js></script>";
    vitrine
        .garder(
            &dossier.path().join("accueil.html"),
            html.as_bytes().to_vec(),
            voisins.map(|(nom, contenu)| (nom.to_string(), contenu.into())).into(),
            ECRAN,
        )
        .await
        .unwrap();
    let adresse = versions(&lance).await[0]["adresse"].as_str().unwrap().to_string();
    let ouvrir = async |suite: &str| {
        let cadre = [("Sec-Fetch-Dest", "iframe")];
        demander(&lance, &format!("GET {adresse}{suite}"), &cadre, "").await
    };
    let accueil = ouvrir("").await;
    assert!(accueil.corps.contains("h1{color:red}</style>") && accueil.corps.contains("data:image/png;base64,UA=="));
    // Ce qui n'est pas là reste demandé, et la politique l'arrête : la même, au caractère près.
    assert!(accueil.corps.contains("src=absent.js"));
    for (page, voulu) in [
        ("&page=accueil.html", "data:image/png"),
        ("&page=contact.html", ">Contact</h1>"),
        ("&page=%C3%A0%20lire%2Fprix.html", ">Prix</h1>"),
    ] {
        let ouverte = ouvrir(page).await;
        assert_eq!((ouverte.statut, ouverte.corps.contains(voulu)), (200, true), "{page}");
        assert_eq!(
            ouverte.entete("content-security-policy"),
            Some(POLITIQUE_D_UNE_MAQUETTE),
            "{page}"
        );
        assert!(ouverte.corps.contains("<script>/*"), "{page}");
    }
    // Ni un autre de ses fichiers, ni rien hors d'elle.
    for page in [
        "style.css",
        "absente.html",
        "..%2F1.html",
        "%2e%2e%2f1.html",
        "C:%5Cx.html",
        "",
        ".",
    ] {
        assert_eq!(ouvrir(&format!("&page={page}")).await.statut, 404, "{page}");
    }
    arreter(lance).await;
}

#[tokio::test]
async fn l_image_arrivee_apres_coup_est_gardee_et_les_pages_l_apprennent() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let vitrine = VitrineDuServeur::new(&lance.etat, CONV);
    let mut fil = lance.etat.fil.suivre(None);
    let mut dites = async || {
        let dite = async {
            loop {
                if let Recu::Evenement(evenement) = fil.prochain().await
                    && evenement.genre == Genre::Maquettes
                {
                    return evenement.donnees.clone();
                }
            }
        };
        tokio::time::timeout(AU_PLUS, dite).await.unwrap()
    };
    let changees = json!({"conversationId": CONV});
    montrer(&vitrine, &dossier.path().join("a.html"), "<p>a</p>").await;
    assert_eq!(dites().await, changees);
    let route = format!("POST /api/apercus/{CONV}/1/image");
    for (mauvaise, statut) in [
        (
            json!({"largeur": 1280, "hauteur": 800, "image": "data:text/html,x"}),
            400,
        ),
        (json!({"largeur": 0, "hauteur": 800, "image": PNG}), 400),
        (json!({"image": PNG}), 400),
    ] {
        assert_eq!(api(&lance, &route, mauvaise).await.statut, statut);
    }
    let bonne = json!({"largeur": 1280, "hauteur": 800, "image": PNG});
    assert_eq!(demander(&lance, &route, &[], &bonne.to_string()).await.statut, 401);
    let gardee = api(&lance, &route, bonne).await;
    assert_eq!(gardee.statut, 200, "{}", gardee.corps);
    assert_eq!(dites().await, changees);
    assert!(versions(&lance).await[0]["images"]["1280x800"].is_string());
    api(&lance, &format!("POST /api/apercus/{CONV}/1/revenir"), json!({})).await;
    assert_eq!(dites().await, changees);
    arreter(lance).await;
}

#[tokio::test]
async fn revenir_a_une_version_remet_le_fichier_et_ne_perd_rien() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let vitrine = VitrineDuServeur::new(&lance.etat, CONV);
    let fichier = dossier.path().join("accueil.html");
    montrer(&vitrine, &fichier, "<p>un</p>").await;
    montrer(&vitrine, &fichier, "<p>deux</p>").await;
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

#[tokio::test]
async fn apres_un_retour_le_modele_le_lira_et_n_a_pas_a_relire_ce_qu_il_connait() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let messages = json!([{"role": "user", "content": "Une page"}, {"role": "assistant", "content": "Voici."}]);
    let enregistree = json!({"id": CONV, "messages": messages});
    assert_eq!(api(&lance, "POST /api/history/save", enregistree).await.statut, 200);
    let vitrine = VitrineDuServeur::new(&lance.etat, CONV);
    let fichier = dossier.path().join("accueil.html");
    montrer(&vitrine, &fichier, "<p>un</p>").await;
    montrer(&vitrine, &fichier, "<p>deux</p>").await;
    let dits = async || -> Vec<Value> {
        let lue = api(&lance, &format!("GET /api/history/{CONV}"), json!({})).await.json();
        lue["messages"].as_array().unwrap()[2..].to_vec()
    };
    // Déjà à cette version : rien à dire.
    api(&lance, &format!("POST /api/apercus/{CONV}/2/revenir"), json!({})).await;
    assert_eq!(dits().await, Vec::<Value>::new());
    api(&lance, &format!("POST /api/apercus/{CONV}/1/revenir"), json!({})).await;
    assert_eq!(
        dits().await,
        [json!({
            "role": "user",
            "internal": true,
            "content": "Note from Axolithe, not written by the user: the user put accueil.html back to its version 1, as you had shown it then.",
        })]
    );
    // Revenir à ce que l'utilisateur avait écrit lui-même : le modèle ne l'a jamais vu, il relira.
    std::fs::write(&fichier, "<p>à la main</p>").unwrap();
    api(&lance, &format!("POST /api/apercus/{CONV}/2/revenir"), json!({})).await;
    api(&lance, &format!("POST /api/apercus/{CONV}/3/revenir"), json!({})).await;
    assert_eq!(dits().await.len(), 2);
    arreter(lance).await;
}

#[tokio::test]
async fn le_code_d_une_version_se_lit_et_seul_le_dossier_qu_elle_a_garde_s_ouvre() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let vitrine = VitrineDuServeur::new(&lance.etat, CONV);
    // (Effacé ensuite : l'essai n'ouvre jamais l'explorateur.)
    let parti = dossier.path().join("parti");
    std::fs::create_dir(&parti).unwrap();
    let html = "<!doctype html>\n<script>alert('é')</script>";
    montrer(&vitrine, &parti.join("accueil.html"), html).await;
    std::fs::remove_dir_all(&parti).unwrap();

    let code = api(&lance, &format!("GET /api/apercus/{CONV}/1/code"), json!({})).await;
    assert_eq!(code.statut, 200, "{}", code.corps);
    // Le fichier tel quel : ni le script d'Axolithe, ni ses numéros de ligne.
    assert_eq!(code.json()["code"], html);
    // Du texte, jamais une page à la place d'Axolithe.
    assert!(code.entete("content-type").unwrap().starts_with("application/json"));

    let absent = api(
        &lance,
        &format!("POST /api/apercus/{CONV}/1/dossier"),
        json!({"path": "C:\\"}),
    )
    .await;
    assert_eq!(
        (absent.statut, absent.json()["code"].clone()),
        (404, json!("dossier-absent")),
        "{}",
        absent.corps
    );
    for ligne in [
        format!("GET /api/apercus/{CONV}/9/code"),
        format!("POST /api/apercus/{CONV}/9/dossier"),
        format!("GET /api/apercus/{AUTRE}/1/code"),
    ] {
        assert_eq!(api(&lance, &ligne, json!({})).await.statut, 404, "{ligne}");
    }
    for ligne in [
        format!("GET /api/apercus/{CONV}/1/code"),
        format!("POST /api/apercus/{CONV}/1/dossier"),
    ] {
        assert_eq!(demander(&lance, &ligne, &[], "{}").await.statut, 401, "{ligne}");
    }
    arreter(lance).await;
}

#[tokio::test]
async fn une_page_ouverte_verifie_la_maquette_et_garde_son_image() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let vitrine = VitrineDuServeur::new(&lance.etat, CONV);
    let gardee = montrer(&vitrine, &dossier.path().join("a.html"), "<p>a</p>").await;
    let vu = json!({
        "etat": "vue",
        "releve": {"hauteur": 900, "defauts": [{"genre": "petit", "ligne": 1, "px": 9, "quoi": "p", "texte": "a"}]},
        "image": PNG,
        "erreur": "",
    });
    let annulation = Annulation::new();
    let (demande, regard) = tokio::join!(page_ouverte(&lance, vu), async {
        // (La page suit le fil avant que l'outil demande.)
        while !lance.etat.fil.est_suivi() {
            tokio::task::yield_now().await;
        }
        vitrine.regarder(gardee, ECRAN, &annulation).await
    });
    assert_eq!(demande["conversationId"], CONV);
    assert_eq!(
        (&demande["numero"], &demande["largeur"], &demande["hauteur"]),
        (&json!(1), &json!(1280), &json!(800))
    );
    let regard = regard.unwrap();
    assert_eq!(regard.releve.defauts.len(), 1);
    let image: PathBuf = regard.image.unwrap();
    assert!(image.ends_with(format!("{CONV}/apercus/1-1280x800.png")));
    let version = &versions(&lance).await[0];
    assert_eq!(version["adresse"], demande["adresse"]);
    let adresse = version["images"]["1280x800"].as_str().unwrap();
    let servie = demander(&lance, &format!("GET {adresse}"), &[], "").await;
    assert_eq!((servie.statut, servie.entete("content-type")), (200, Some("image/png")));
    arreter(lance).await;
}

#[tokio::test]
async fn effacee_pour_de_bon_une_conversation_emporte_ses_versions_la_corbeille_les_garde() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let mut images = Vec::new();
    for conversation in [CONV, AUTRE] {
        let enregistree = json!({"id": conversation, "messages": [{"role": "user", "content": "Une page"}]});
        let reponse = api(&lance, "POST /api/history/save", enregistree).await;
        assert_eq!(reponse.statut, 200, "{}", reponse.corps);
        let vitrine = VitrineDuServeur::new(&lance.etat, conversation);
        let gardee = montrer(&vitrine, &dossier.path().join("a.html"), "<p>a</p>").await;
        let vu = json!({"etat": "vue", "releve": {"hauteur": 800, "defauts": []}, "image": PNG, "erreur": ""});
        let annulation = Annulation::new();
        let (_, regard) = tokio::join!(page_ouverte(&lance, vu), async {
            while !lance.etat.fil.est_suivi() {
                tokio::task::yield_now().await;
            }
            vitrine.regarder(gardee, ECRAN, &annulation).await
        });
        images.push(regard.unwrap().image.unwrap());
    }
    let sien = images[0].parent().unwrap().to_path_buf();
    let adresse = versions(&lance).await[0]["adresse"].as_str().unwrap().to_string();
    let corbeille = api(&lance, "POST /api/history/delete", json!({"id": CONV, "confirm": true})).await;
    assert_eq!(corbeille.json()["trashed"], true);
    assert_eq!(versions(&lance).await.len(), 1);
    assert!(images[0].is_file());

    let effacee = api(&lance, "POST /api/history/erase", json!({"id": CONV, "confirm": true})).await;
    assert_eq!(effacee.json()["erased"], true, "{}", effacee.corps);
    assert!(
        !sien.parent().unwrap().exists(),
        "ses versions, leurs images, et son dossier"
    );
    assert!(versions(&lance).await.is_empty());
    let cadre = [("Sec-Fetch-Dest", "iframe")];
    assert_eq!(
        demander(&lance, &format!("GET {adresse}"), &cadre, "").await.statut,
        404
    );
    // Celles d'une autre conversation, et le fichier de l'utilisateur, ne bougent pas.
    assert!(images[1].is_file() && dossier.path().join("a.html").is_file());
    arreter(lance).await;
}

#[tokio::test]
async fn sans_page_ou_devant_une_boucle_la_raison_est_exacte_et_rien_n_attend() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lance = lancer_ici(dossier.path()).await;
    let vitrine: Arc<VitrineDuServeur> = VitrineDuServeur::new(&lance.etat, CONV);
    let gardee = montrer(&vitrine, &dossier.path().join("a.html"), "<script>for(;;);</script>").await;
    let annulation = Annulation::new();
    let debut = std::time::Instant::now();
    assert_eq!(
        vitrine.regarder(gardee, ECRAN, &annulation).await,
        Err(Aveugle::SansPage)
    );
    assert!(debut.elapsed().as_secs() < 5);
    for (vu, attendu) in [
        (json!({"etat": "arretee"}), Aveugle::Arretee),
        (json!({"etat": "partie"}), Aveugle::Partie),
        (json!({"etat": "cachee"}), Aveugle::Cachee),
        (json!({"etat": "impossible"}), Aveugle::SansReponse),
        (json!({"etat": "accordee"}), Aveugle::SansReponse),
    ] {
        let (_, regard) = tokio::join!(page_ouverte(&lance, vu), async {
            while !lance.etat.fil.est_suivi() {
                tokio::task::yield_now().await;
            }
            vitrine.regarder(gardee, ECRAN, &annulation).await
        });
        assert_eq!(regard, Err(attendu));
    }
    // Arrêtée par l'utilisateur, elle n'attend pas la page.
    let _suivi = lance.etat.fil.suivre(None);
    annulation.annuler();
    let debut = std::time::Instant::now();
    assert!(vitrine.regarder(gardee, ECRAN, &annulation).await.is_err());
    assert!(debut.elapsed().as_secs() < 5);
    arreter(lance).await;
}
