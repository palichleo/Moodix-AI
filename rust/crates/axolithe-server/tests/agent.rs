//! L'agent vu de la page, par le serveur lancé pour de vrai : le Workspace d'un projet, choisi, gardé avec lui et
//! partagé par ses conversations ; un dossier qui n'existe pas refusé ; le niveau de chaque fournisseur.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;

use axolithe_core::chemins::Dossiers;
use axolithe_essais::AU_PLUS;
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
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
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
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
        &[("Content-Type", "application/json"), ("X-Axolithe-Tab", "onglet-1")],
        corps.to_string().as_bytes(),
    )
    .await
}

async fn lire(lance: &Lance, chemin: &str) -> Reponse {
    demander(lance, &format!("GET {chemin}"), &[], b"").await
}

async fn lancer_sur(donnees: &Path) -> (Lance, axolithe_essais::Dossier) {
    let public = axolithe_essais::dossier().unwrap();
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
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn le_workspace_d_un_projet_se_choisit_se_garde_et_se_retire() {
    let donnees = axolithe_essais::dossier().unwrap();
    let dossier = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let projet = poster(&lance, "/api/projects/save", json!({"name": "Phare"}))
        .await
        .json()["project"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    // Pas de Workspace au début : l'agent travaille sur tout l'ordinateur. La capacité est allumée par défaut.
    let vue = lire(&lance, &format!("/api/agent?project={projet}")).await.json();
    assert_eq!(
        vue,
        json!({"agent": true, "creation": true, "workspace": null, "niveaux": {}, "retenus": [], "avertis": []})
    );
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
    let sans = lire(&lance, "/api/agent").await.json();
    assert_eq!(sans["workspace"], Value::Null);
    // Le projet par défaut sans Workspace : le dossier d'où l'agent part ; ailleurs, rien n'en est dit.
    assert!(Path::new(sans["travaux"].as_str().unwrap()).ends_with("travaux"));
    assert!(gardee.get("travaux").is_none());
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
    assert!(retire.json().get("travaux").is_none());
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

#[tokio::test(flavor = "multi_thread")]
async fn un_dossier_du_projet_par_defaut_devient_un_projet_une_seule_fois() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let vide = lire(&lance, "/api/agent/travaux").await.json();
    assert_eq!(vide["travaux"], json!([]));
    let dossier = Path::new(vide["path"].as_str().unwrap()).join("compteur-de-mots");
    std::fs::create_dir_all(&dossier).unwrap();
    std::fs::write(dossier.join("AGENTS.md"), "# Compteur\n\nCompte les mots.\n").unwrap();
    let vu = lire(&lance, "/api/agent/travaux").await.json()["travaux"][0].clone();
    assert_eq!(vu["folder"], "compteur-de-mots");
    assert_eq!(vu["about"], "Compteur : Compte les mots.");
    assert_eq!(vu["project"], Value::Null);
    let faire = |corps| poster(&lance, "/api/agent/travaux/projet", corps);
    let projet = faire(json!({"folder": "compteur-de-mots"})).await.json()["project"].clone();
    assert_eq!(projet["name"], "Compteur de mots");
    let id = projet["id"].as_str().unwrap();
    // Le dossier est son Workspace, là où il était.
    let agent = lire(&lance, &format!("/api/agent?project={id}")).await.json();
    assert_eq!(agent["workspace"]["path"], vu["path"]);
    assert_eq!(
        lire(&lance, "/api/agent/travaux").await.json()["travaux"][0]["project"],
        id
    );
    // Redemandé : le même projet.
    assert_eq!(
        faire(json!({"folder": "compteur-de-mots", "name": "Autre"}))
            .await
            .json()["project"],
        projet
    );
    // Un nom de dossier de la liste, jamais un chemin.
    for faux in [json!({"folder": "../"}), json!({"folder": "inconnu"}), json!({})] {
        assert_eq!(faire(faux).await.statut, 404);
    }
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn le_niveau_d_un_fournisseur_se_garde_meme_deconnecte_et_un_accord_retenu_s_oublie() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    // Le réglage `agent` déjà écrit garde ses autres clés.
    axolithe_store::reglages::ecrire(
        &lance.etat.base,
        axolithe_store::reglages::Cle::Agent,
        &json!({"allume": true}),
    )
    .await
    .unwrap();
    for niveau in ["tout-autoriser", "workspace", "toujours-demander"] {
        let vue = poster(
            &lance,
            "/api/agent/settings",
            json!({"fournisseur": "claude", "niveau": niveau}),
        )
        .await;
        assert_eq!(vue.statut, 200);
        assert_eq!(vue.json()["niveaux"], json!({"claude": niveau}));
        assert_eq!(vue.json()["agent"], true);
    }
    // Un autre fournisseur à côté ; aucun compte n'est connecté ici : le niveau est gardé pour quand il le sera.
    poster(
        &lance,
        "/api/agent/settings",
        json!({"fournisseur": "service:192.168.1.20:8080", "niveau": "tout-autoriser"}),
    )
    .await;
    assert_eq!(
        lire(&lance, "/api/agent").await.json()["niveaux"],
        json!({"claude": "toujours-demander", "service:192.168.1.20:8080": "tout-autoriser"})
    );
    // L'ancien réglage général, un niveau inconnu, un fournisseur sans niveau : refusés, rien ne change.
    for refuse in [
        json!({"accords": "tout"}),
        json!({"fournisseur": "claude", "niveau": "demander"}),
        json!({"fournisseur": "claude"}),
        json!({"fournisseur": "", "niveau": "workspace"}),
    ] {
        assert_eq!(
            poster(&lance, "/api/agent/settings", refuse.clone()).await.statut,
            400,
            "{refuse}"
        );
    }
    assert_eq!(
        lire(&lance, "/api/agent").await.json()["niveaux"]["claude"],
        "toujours-demander"
    );
    // Un accord retenu (par une réponse de l'utilisateur, ici écrit directement) se lit, puis s'oublie.
    let npm = axolithe_store::accords::Retenu::Commande("npm test".into());
    {
        let npm = npm.clone();
        lance
            .etat
            .base
            .faire(move |connexion| axolithe_store::accords::retenir(connexion, "inbox", &npm))
            .await
            .unwrap();
    }
    assert_eq!(
        lire(&lance, "/api/agent").await.json()["retenus"],
        json!([{"genre": "commande", "commande": "npm test"}])
    );
    let oublie = poster(
        &lance,
        "/api/agent/accords/forget",
        json!({"project": "inbox", "genre": "commande", "commande": "npm test"}),
    )
    .await;
    assert_eq!(oublie.json()["retenus"], json!([]));
    let faux = poster(&lance, "/api/agent/accords/forget", json!({"genre": "tout"})).await;
    assert_eq!(faux.statut, 400);
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn les_tours_se_lisent_tous_ou_pour_une_conversation() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    assert_eq!(lire(&lance, "/api/tours").await.json(), json!({"tours": []}));
    // Rien ne tourne et rien ne bloque : `bloque` est absent.
    let route = "/api/tours?conversation=aaaaaaaa-0000-4000-8000-000000000010";
    assert_eq!(lire(&lance, route).await.json(), json!({"tour": null}));
    assert_eq!(lire(&lance, "/api/tours?conversation=faux").await.statut, 400);
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn une_reponse_d_accord_mal_formee_est_refusee_avant_d_aller_au_tour() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let route = "/api/tours/aaaaaaaa-0000-4000-8000-000000000010/reponse";
    for faux in [
        json!({"accord": {"id": "q", "choix": "oui"}}),
        json!({"accord": {"id": "", "choix": "allow"}}),
        json!({"accord": {"choix": "always"}}),
        json!({"accord": {"choix": "revoir"}}),
    ] {
        assert_eq!(poster(&lance, route, faux).await.statut, 400);
    }
    // Bien formée, elle va au tour : ici, il n'existe pas.
    let reponse = poster(&lance, route, json!({"accord": {"id": "q", "choix": "allow"}})).await;
    assert_eq!(reponse.statut, 404);
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn un_appel_garde_se_relit_par_son_adresse() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let conversation = "aaaaaaaa-0000-4000-8000-000000000011";
    let gardee = poster(
        &lance,
        "/api/history/save",
        json!({"id": conversation, "messages": [
            {"role": "user", "content": "Lis."},
            {"role": "assistant", "content": "", "tool_calls": [
                {"id": "call_1", "type": "function", "function": {"name": "read", "arguments": "{\"path\":\"a.txt\"}"}}
            ]},
            {"role": "tool", "tool_call_id": "call_1", "content": "1: un"},
        ]}),
    )
    .await;
    assert_eq!(gardee.statut, 200);
    let relu = lire(&lance, &format!("/api/history/{conversation}/appels/call_1")).await;
    assert_eq!(relu.statut, 200);
    assert_eq!(
        relu.json(),
        json!({"nom": "read", "arguments": "{\"path\":\"a.txt\"}", "resultat": "1: un"})
    );
    let absent = lire(&lance, &format!("/api/history/{conversation}/appels/call_2")).await;
    assert_eq!(absent.statut, 404);
    assert_eq!(absent.json()["code"], "appel-absent");
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn creation_et_agent_s_allument_seuls_et_l_une_des_deux_reste_toujours() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    // Par défaut : la Création et l'Agent allumés.
    let vue = lire(&lance, "/api/agent").await.json();
    assert_eq!(
        (vue["creation"].clone(), vue["agent"].clone()),
        (json!(true), json!(true))
    );
    let vue = poster(&lance, "/api/agent/settings", json!({"agent": true}))
        .await
        .json();
    assert_eq!(vue["agent"], true);
    let vue = poster(&lance, "/api/agent/settings", json!({"creation": false}))
        .await
        .json();
    assert_eq!(
        (vue["creation"].clone(), vue["agent"].clone()),
        (json!(false), json!(true))
    );
    // Les deux éteintes : refusé, rien ne change.
    let refuse = poster(&lance, "/api/agent/settings", json!({"agent": false})).await;
    assert_eq!(refuse.statut, 400);
    assert_eq!(refuse.json()["code"], "capacites-toutes-eteintes");
    assert_eq!(lire(&lance, "/api/agent").await.json()["agent"], true);
    let faux = poster(&lance, "/api/agent/settings", json!({"creation": "non"})).await;
    assert_eq!(faux.statut, 400);
    let vue = poster(&lance, "/api/agent/settings", json!({"creation": true, "agent": false}))
        .await
        .json();
    assert_eq!(
        (vue["creation"].clone(), vue["agent"].clone()),
        (json!(true), json!(false))
    );
    // Éteint par l'utilisateur, l'Agent le reste (seul le défaut a changé).
    assert_eq!(lire(&lance, "/api/agent").await.json()["agent"], false);
    // Le coût des capacités n'est plus dit (la carte « Capacités » est partie) : sa route non plus.
    let couts = lire(&lance, "/api/agent/couts").await.statut;
    assert!(matches!(couts, 404 | 405), "{couts}");
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn un_modele_distant_s_annonce_une_fois_par_dossier_et_par_service() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let annonce = |service: &str, dossier: Value| json!({"service": service, "path": dossier});
    let vue = poster(
        &lance,
        "/api/agent/averti",
        annonce("api.anthropic.com", json!("F:\\phare")),
    )
    .await;
    assert_eq!(vue.statut, 200);
    // La même annonce deux fois n'est gardée qu'une fois ; un autre service, ou tout l'ordinateur, à part.
    poster(
        &lance,
        "/api/agent/averti",
        annonce("api.anthropic.com", json!("F:\\phare")),
    )
    .await;
    poster(
        &lance,
        "/api/agent/averti",
        annonce("openrouter.ai", json!("F:\\phare")),
    )
    .await;
    let vue = poster(&lance, "/api/agent/averti", annonce("api.anthropic.com", Value::Null))
        .await
        .json();
    assert_eq!(
        vue["avertis"],
        json!([
            {"service": "api.anthropic.com", "dossier": "F:\\phare"},
            {"service": "openrouter.ai", "dossier": "F:\\phare"},
            {"service": "api.anthropic.com", "dossier": ""},
        ])
    );
    // Les copies des créations partent aussi chez ce service : retenu à part, une fois, avec un dossier ou sans.
    let mut copies = annonce("api.anthropic.com", json!("F:\\phare"));
    copies["images"] = json!(true);
    poster(&lance, "/api/agent/averti", copies).await;
    let seules = json!({"service": "openrouter.ai", "images": true});
    let vue = poster(&lance, "/api/agent/averti", seules).await.json();
    assert_eq!(
        vue["avertis"].as_array().unwrap()[3..],
        [
            json!({"service": "api.anthropic.com", "images": true}),
            json!({"service": "openrouter.ai", "images": true}),
        ]
    );
    assert_eq!(
        poster(&lance, "/api/agent/averti", annonce(" ", Value::Null))
            .await
            .statut,
        400
    );
    assert_eq!(
        poster(&lance, "/api/agent/averti", annonce("x", json!(3))).await.statut,
        400
    );
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn les_messages_en_attente_se_lisent_et_un_message_parti_ne_se_modifie_ni_ne_se_retire() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let conversation = "aaaaaaaa-0000-4000-8000-000000000011";
    let liste = lire(&lance, &format!("/api/arrivees?conversation={conversation}")).await;
    assert_eq!(liste.statut, 200);
    assert_eq!(liste.json(), json!({"arrivees": []}));
    // Une conversation mal nommée : refusé.
    assert_eq!(lire(&lance, "/api/arrivees?conversation=x").await.statut, 400);
    // Un message qui n'attend pas (parti, retiré, jamais déposé) : ni modifié ni retiré, et la page le sait.
    let modifie = poster(
        &lance,
        "/api/arrivees/7/modifier",
        json!({"conversationId": conversation, "message": {"role": "user", "content": "Autre."}}),
    )
    .await;
    assert_eq!(modifie.statut, 409);
    assert_eq!(modifie.json()["code"], "arrivee-deja-partie");
    let retire = poster(
        &lance,
        "/api/arrivees/7/retirer",
        json!({"conversationId": conversation}),
    )
    .await;
    assert_eq!(retire.statut, 409);
    assert_eq!(
        poster(&lance, "/api/arrivees/7/retirer", json!({"conversationId": "x"}))
            .await
            .statut,
        400
    );
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn l_icone_d_un_site_lu_est_rendue_si_elle_est_gardee_et_rien_d_autre() {
    let donnees = axolithe_essais::dossier().unwrap();
    let icones = donnees.path().join("tmp").join("icones");
    std::fs::create_dir_all(&icones).unwrap();
    std::fs::write(icones.join("docs.rs"), b"\x89PNG\r\n\x1a\nicone").unwrap();
    // Gardée par erreur avec un autre contenu : jamais rendue.
    std::fs::write(icones.join("piege.test"), b"<svg><script>alert(1)</script></svg>").unwrap();
    std::fs::write(donnees.path().join("secret.txt"), b"secret").unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    let lue = demander(&lance, "GET /api/web/icone/docs.rs", &[], b"").await;
    assert_eq!(lue.statut, 200);
    assert_eq!(lue.corps, b"\x89PNG\r\n\x1a\nicone");
    // Sans icône, ou une icône qui n'en est pas une : rien (204), sans erreur pour le navigateur.
    for chemin in ["/api/web/icone/absente.test", "/api/web/icone/piege.test"] {
        let vide = lire(&lance, chemin).await;
        assert_eq!((vide.statut, vide.corps.len()), (204, 0), "{chemin}");
    }
    // Un nom qui n'est pas celui d'un site.
    for chemin in ["/api/web/icone/..%2F..%2Fsecret.txt", "/api/web/icone/Docs.rs"] {
        assert_eq!(lire(&lance, chemin).await.statut, 404, "{chemin}");
    }
    arreter(lance).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn la_cle_d_exa_se_garde_dans_le_coffre_se_dit_gardee_et_ne_se_rend_jamais() {
    let donnees = axolithe_essais::dossier().unwrap();
    let (lance, _public) = lancer_sur(donnees.path()).await;
    assert_eq!(lire(&lance, "/api/web/exa").await.json(), json!({"hasKey": false}));
    let cle = "exa-cle-secrete-42";
    let gardee = poster(&lance, "/api/web/exa/cle", json!({"key": format!("  {cle} ")})).await;
    assert_eq!((gardee.statut, gardee.json()), (200, json!({"hasKey": true})));
    let lue = lire(&lance, "/api/web/exa").await;
    assert_eq!(lue.json(), json!({"hasKey": true}));
    assert!(!String::from_utf8_lossy(&lue.corps).contains(cle));
    // Dans le coffre, pas ailleurs dans les données.
    assert_eq!(
        lance
            .etat
            .coffre
            .lire(axolithe_core::coffre::NomDeCle::Exa)
            .unwrap()
            .as_deref(),
        Some(cle)
    );
    // Une clé avec un blanc dedans est refusée ; vide, elle est retirée.
    assert_ne!(
        poster(&lance, "/api/web/exa/cle", json!({"key": "a b"})).await.statut,
        200
    );
    let retiree = poster(&lance, "/api/web/exa/cle", json!({"key": ""})).await;
    assert_eq!(retiree.json(), json!({"hasKey": false}));
    assert_eq!(
        lance.etat.coffre.lire(axolithe_core::coffre::NomDeCle::Exa).unwrap(),
        None
    );
    arreter(lance).await;
}
