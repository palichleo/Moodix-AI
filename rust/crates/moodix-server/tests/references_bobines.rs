//! Les routes des références, des bobines, de la Distribution et des vignettes, par le vrai serveur sur un dossier
//! de données vide (tests/resources.mjs, tests/distribution.mjs, tests/thumbnails.mjs : ce qui passe par HTTP).

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;
use std::time::Duration;

use moodix_core::chemins::Dossiers;
use moodix_core::file::{Acces, Demande, Genre, Lieu, Politique};
use moodix_server::securite::cle_media;
use moodix_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6rLkAAAAASUVORK5CYII=";
const C: &str = "11111111-1111-4111-8111-111111111111";
const P: &str = "22222222-2222-4222-8222-222222222222";

struct Reponse {
    statut: u16,
    entetes: Vec<(String, String)>,
    corps: Vec<u8>,
}

impl Reponse {
    fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes
            .iter()
            .find(|(cle, _)| cle.eq_ignore_ascii_case(nom))
            .map(|(_, valeur)| valeur.as_str())
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.corps)
            .unwrap_or_else(|_| panic!("JSON attendu : {}", String::from_utf8_lossy(&self.corps)))
    }

    fn erreur(&self) -> (u16, String) {
        (
            self.statut,
            self.json()["error"].as_str().unwrap_or_default().to_string(),
        )
    }
}

/// Une demande HTTP/1.1 écrite à la main, sa réponse lue jusqu'à la fermeture.
async fn demander(lance: &Lance, ligne: &str, entetes: &[(&str, &str)], corps: &[u8]) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let mut texte = format!(
        "{ligne} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\nHost: 127.0.0.1:{}\r\n",
        corps.len(),
        lance.adresse.port()
    );
    for (nom, valeur) in entetes {
        texte.push_str(&format!("{nom}: {valeur}\r\n"));
    }
    texte.push_str("\r\n");
    flux.write_all(texte.as_bytes()).await.unwrap();
    flux.write_all(corps).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|morceau| morceau == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8(octets[..fin].to_vec()).unwrap();
    let mut lignes = tete.lines();
    let statut = lignes.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let entetes: Vec<(String, String)> = lignes
        .filter_map(|ligne| ligne.split_once(':'))
        .map(|(nom, valeur)| (nom.trim().to_string(), valeur.trim().to_string()))
        .collect();
    let mut corps = octets[fin + 4..].to_vec();
    let decoupe = entetes
        .iter()
        .any(|(nom, valeur)| nom.eq_ignore_ascii_case("transfer-encoding") && valeur == "chunked");
    if decoupe {
        corps = recoller(&corps);
    }
    Reponse { statut, entetes, corps }
}

/// Un corps envoyé par morceaux (`Transfer-Encoding: chunked`), recollé.
fn recoller(octets: &[u8]) -> Vec<u8> {
    let mut sortie = Vec::new();
    let mut rang = 0;
    loop {
        let fin = rang + octets[rang..].windows(2).position(|paire| paire == b"\r\n").unwrap();
        let taille = usize::from_str_radix(std::str::from_utf8(&octets[rang..fin]).unwrap().trim(), 16).unwrap();
        if taille == 0 {
            return sortie;
        }
        sortie.extend_from_slice(&octets[fin + 2..fin + 2 + taille]);
        rang = fin + 2 + taille + 2;
    }
}

fn page(dossier: &Path) {
    std::fs::write(dossier.join("index.html"), "<!doctype html><title>Moodix</title>").unwrap();
}

struct Essai {
    donnees: moodix_essais::Dossier,
    public: moodix_essais::Dossier,
    lance: Option<Lance>,
}

impl Essai {
    async fn nouveau() -> Essai {
        let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
        page(public.path());
        let mut essai = Essai {
            donnees,
            public,
            lance: None,
        };
        essai.lancer().await;
        essai
    }

    async fn lancer(&mut self) {
        let dossiers = Dossiers::depuis(
            self.donnees.path().to_path_buf(),
            None,
            self.public.path().to_path_buf(),
        );
        self.lance = Some(
            lancer(Options {
                port: 0,
                dossiers,
                coffre: ChoixCoffre::Memoire,
                controle: Default::default(),
            })
            .await
            .unwrap(),
        );
    }

    fn lance(&self) -> &Lance {
        self.lance.as_ref().unwrap()
    }

    async fn arreter(&mut self) {
        let lance = self.lance.take().unwrap();
        lance.etat.arret.annuler();
        tokio::time::timeout(Duration::from_secs(10), lance.fini)
            .await
            .unwrap()
            .unwrap();
    }

    fn cle(&self) -> String {
        format!("Bearer {}", self.lance().etat.jeton)
    }

    async fn get(&self, chemin: &str) -> Reponse {
        let cle = self.cle();
        demander(self.lance(), &format!("GET {chemin}"), &[("Authorization", &cle)], b"").await
    }

    async fn post(&self, chemin: &str, corps: Value) -> Reponse {
        let cle = self.cle();
        let entetes = [("Authorization", cle.as_str()), ("Content-Type", "application/json")];
        demander(
            self.lance(),
            &format!("POST {chemin}"),
            &entetes,
            corps.to_string().as_bytes(),
        )
        .await
    }

    async fn envoyer(&self, octets: &[u8], nom: &str, projet: Option<&str>) -> Reponse {
        let cle = self.cle();
        let mut entetes = vec![
            ("Authorization", cle.as_str()),
            ("Content-Type", "image/png"),
            ("X-Resource-Name", nom),
        ];
        if let Some(projet) = projet {
            entetes.push(("X-Resource-Project", projet));
        }
        demander(self.lance(), "POST /api/resources/upload", &entetes, octets).await
    }

    /// Une référence envoyée puis préparée, comme la page le fait.
    async fn reference(&self, octets: &[u8], projet: Option<&str>) -> Value {
        let envoyee = self.envoyer(octets, "native.png", projet).await;
        assert_eq!(envoyee.statut, 201, "{}", String::from_utf8_lossy(&envoyee.corps));
        let patch = json!({
            "description": "Blue light reference",
            "prepared": { "width": 1, "height": 1, "frames": [{ "url": PNG, "time": null }] },
        });
        let preparee = self
            .post(
                "/api/resources/update",
                json!({ "id": envoyee.json()["id"], "patch": patch }),
            )
            .await;
        assert_eq!(preparee.statut, 200);
        preparee.json()
    }
}

fn png(suite: &str) -> Vec<u8> {
    let mut octets = base64::Engine::decode(
        &base64::engine::general_purpose::STANDARD,
        PNG.split_once(',').unwrap().1,
    )
    .unwrap();
    octets.extend(suite.as_bytes());
    octets
}

#[tokio::test]
async fn les_fichiers_d_une_reference_ont_leur_cle_leurs_parties_et_survivent_a_un_redemarrage() {
    let mut essai = Essai::nouveau().await;
    let octets = png("");
    let reference = essai.reference(&octets, None).await;
    let original = reference["originalUrl"].as_str().unwrap().to_string();
    assert_eq!(
        demander(essai.lance(), "GET /api/resources", &[], b"").await.statut,
        401
    );
    let partie = demander(
        essai.lance(),
        &format!("GET {original}"),
        &[("Range", "bytes=1-4")],
        b"",
    )
    .await;
    assert_eq!(partie.statut, 206);
    assert_eq!(
        partie.entete("content-range"),
        Some(format!("bytes 1-4/{}", octets.len()).as_str())
    );
    assert_eq!(partie.corps, octets[1..5]);
    let entier = demander(essai.lance(), &format!("GET {original}"), &[], b"").await;
    assert_eq!(
        (entier.statut, entier.entete("accept-ranges"), entier.corps.clone()),
        (200, Some("bytes"), octets.clone())
    );
    assert_eq!(entier.entete("content-type"), Some("image/png"));
    let hors = demander(
        essai.lance(),
        &format!("GET {original}"),
        &[("Range", "bytes=9999-")],
        b"",
    )
    .await;
    assert_eq!(
        (hors.statut, hors.entete("content-range")),
        (416, Some(format!("bytes */{}", octets.len()).as_str()))
    );
    let mauvaise_cle = original.split("key=").next().unwrap().to_string() + "key=wrong";
    assert_eq!(
        demander(essai.lance(), &format!("GET {mauvaise_cle}"), &[], b"")
            .await
            .erreur(),
        (401, "Accès refusé.".into())
    );
    let autre_partie = original.replace("/original?", "/preview?");
    assert_eq!(
        demander(essai.lance(), &format!("GET {autre_partie}"), &[], b"")
            .await
            .statut,
        401
    );
    assert_eq!(
        demander(essai.lance(), "GET /media/resources/x/original", &[], b"")
            .await
            .erreur(),
        (404, "Page introuvable.".into())
    );
    essai.arreter().await;
    essai.lancer().await;
    let liste = essai.get("/api/resources").await.json();
    assert_eq!(liste["resources"].as_array().unwrap().len(), 1);
    let relue = &liste["resources"][0];
    assert_eq!(relue["description"], "Blue light reference");
    assert_eq!(
        (relue["label"].as_str(), relue["project"].as_str()),
        (Some("#ref1"), Some("inbox"))
    );
    let apercu = relue["previewUrl"].as_str().unwrap().to_string();
    assert_eq!(
        demander(essai.lance(), &format!("GET {apercu}"), &[], b"").await.statut,
        200
    );
    let eteinte = essai
        .post(
            "/api/resources/update",
            json!({ "id": relue["id"], "patch": { "enabled": false } }),
        )
        .await;
    assert_eq!(eteinte.json()["enabled"], false);
    essai.arreter().await;
}

#[tokio::test]
async fn une_reference_appartient_a_son_projet_et_un_fichier_renvoye_est_celle_qu_il_est_deja() {
    let mut essai = Essai::nouveau().await;
    let une = essai.reference(&png("upload 1"), Some(P)).await;
    let deux = essai.reference(&png("upload 2"), None).await;
    assert_eq!(
        (une["project"].as_str(), une["label"].as_str()),
        (Some(P), Some("#ref1"))
    );
    assert_eq!(
        (deux["project"].as_str(), deux["label"].as_str()),
        (Some("inbox"), Some("#ref1"))
    );
    assert!(deux.get("uses").is_none());
    let encore = essai.envoyer(&png("upload 2"), "copie.png", None).await;
    assert_eq!(encore.statut, 200);
    let encore = encore.json();
    assert_eq!(
        (
            encore["existing"].as_bool(),
            encore["id"].clone(),
            encore["label"].clone()
        ),
        (Some(true), deux["id"].clone(), deux["label"].clone())
    );
    assert_eq!(
        essai.get("/api/resources").await.json()["resources"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let nom = essai.envoyer(&png("x"), "%E0%A4%A", None).await;
    assert_eq!(nom.erreur(), (400, "Nom de fichier invalide.".into()));
    let contenu = essai.envoyer(b"<script>bad</script>", "bad.png", None).await;
    assert_eq!(
        contenu.erreur(),
        (400, "Le contenu ne correspond pas au format du fichier.".into())
    );
    essai.arreter().await;
}

#[tokio::test]
async fn une_reference_supprimee_deux_fois_est_dite_partie() {
    let mut essai = Essai::nouveau().await;
    let reference = essai.reference(&png("deux fois"), None).await;
    assert_eq!(
        essai
            .post("/api/resources/delete", json!({ "id": reference["id"] }))
            .await
            .json(),
        json!({ "deleted": true })
    );
    let encore = essai
        .post("/api/resources/delete", json!({ "id": reference["id"] }))
        .await;
    assert_eq!(encore.erreur(), (404, "Ressource introuvable.".into()));
    assert_eq!(
        essai
            .post("/api/resources/delete", json!({ "id": "../outside" }))
            .await
            .statut,
        400
    );
    essai.arreter().await;
}

#[tokio::test]
async fn pendant_une_reponse_une_reference_prete_ne_change_pas_une_nouvelle_se_prepare() {
    let mut essai = Essai::nouveau().await;
    let prete = essai.reference(&png("prête"), None).await;
    let demande = Demande::new(Genre::ReponseChat, &[(Lieu::ModeleChat, Acces::Seul)], true);
    let place = essai
        .lance()
        .etat
        .file
        .prendre(demande, Politique::SiLibre)
        .await
        .unwrap();
    let refus = essai
        .post(
            "/api/resources/update",
            json!({ "id": prete["id"], "patch": { "enabled": false } }),
        )
        .await;
    assert_eq!(
        refus.erreur(),
        (
            409,
            "Attendez la fin de la réponse avant de modifier une ressource.".into()
        )
    );
    let suppression = essai.post("/api/resources/delete", json!({ "id": prete["id"] })).await;
    assert_eq!(
        suppression.erreur(),
        (
            409,
            "Attendez la fin de la réponse avant de supprimer une ressource.".into()
        )
    );
    // Une nouvelle s'envoie et se prépare pendant que l'autre client discute.
    let nouvelle = essai.reference(&png("nouvelle"), None).await;
    assert_eq!(nouvelle["ready"], true);
    drop(place);
    assert_eq!(
        essai
            .post("/api/resources/delete", json!({ "id": prete["id"] }))
            .await
            .statut,
        200
    );
    essai.arreter().await;
}

#[tokio::test]
async fn les_routes_de_la_distribution_dans_un_projet_qui_existe() {
    let mut essai = Essai::nouveau().await;
    assert_eq!(
        essai.get("/api/distribution/inbox").await.json(),
        json!({ "members": [] })
    );
    let gardee = essai
        .post(
            "/api/distribution/save",
            json!({ "project": "inbox", "member": { "name": "Mia", "always": "red raincoat" } }),
        )
        .await;
    assert_eq!((gardee.statut, gardee.json()["name"].clone()), (200, json!("Mia")));
    let noms: Vec<Value> = essai.get("/api/distribution/inbox").await.json()["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["name"].clone())
        .collect();
    assert_eq!(noms, [json!("Mia")]);
    assert_eq!(
        essai
            .post(
                "/api/distribution/save",
                json!({ "project": "inbox", "member": { "name": "mia" } })
            )
            .await
            .statut,
        400
    );
    let ailleurs = essai
        .post(
            "/api/distribution/save",
            json!({ "project": P, "member": { "name": "Léon" } }),
        )
        .await;
    assert_eq!(ailleurs.erreur(), (404, "Projet introuvable.".into()));
    let retire = essai
        .post(
            "/api/distribution/remove",
            json!({ "project": "inbox", "id": gardee.json()["id"] }),
        )
        .await;
    assert_eq!(retire.statut, 200);
    assert_eq!(
        essai.get("/api/distribution/inbox").await.json(),
        json!({ "members": [] })
    );
    assert_eq!(
        essai.get("/api/distribution/..%2Fx").await.erreur(),
        (400, "Projet invalide.".into())
    );
    assert_eq!(
        essai.get("/api/distribution/%E0%A4%A").await.erreur(),
        (400, "Adresse invalide.".into())
    );
    // Portée avec les prises : sans conversation nommée, refusée comme avant.
    assert_eq!(
        essai.post("/api/distribution/import", json!({})).await.erreur(),
        (400, "Conversation invalide.".into())
    );
    essai.arreter().await;
}

#[tokio::test]
async fn les_routes_des_bobines() {
    let mut essai = Essai::nouveau().await;
    let id = "00000900-0000-4000-8000-000000000000";
    let bobine = json!({
        "schemaVersion": 1, "id": id, "name": "Le phare", "format": "16:9", "width": 1344, "height": 768, "fps": 24,
        "plans": [{ "id": "00000001-0000-4000-8000-000000000000", "source": { "conversationId": C, "runId": "00000012-0000-4000-8000-000000000000" }, "kind": "video", "from": 0, "to": 5 }],
        "sounds": [],
    });
    let gardee = essai
        .post(
            "/api/montages/save",
            json!({ "project": "inbox", "montage": bobine, "archive": true }),
        )
        .await;
    assert_eq!(gardee.statut, 200);
    let gardee = gardee.json();
    assert_eq!(gardee["plans"][0]["at"], 0);
    assert_eq!(gardee["archived"]["name"], "Le phare");
    let liste = essai.get("/api/montages/inbox").await.json();
    assert_eq!(
        (
            liste["montages"][0]["id"].as_str(),
            liste["montages"][0]["seconds"].as_i64()
        ),
        (Some(id), Some(5))
    );
    assert_eq!(essai.get(&format!("/api/montages/inbox/{id}")).await.json(), gardee);
    assert_eq!(
        essai.get(&format!("/api/montages/inbox/{id}/plus")).await.erreur(),
        (404, "Bobine introuvable.".into())
    );
    // Plus précise que `{projet}` : les fichiers de la bobine (`exports.rs`), qui refusent un identifiant invalide.
    assert_eq!(
        essai.get("/api/montages/autoexport?id=x").await.erreur(),
        (400, "Bobine invalide.".into())
    );
    let renommee = essai
        .post(
            "/api/montages/rename",
            json!({ "project": "inbox", "id": id, "name": "Le port" }),
        )
        .await;
    assert_eq!(renommee.json(), json!({ "id": id, "name": "Le port" }));
    let ailleurs = essai
        .post("/api/montages/save", json!({ "project": P, "montage": bobine }))
        .await;
    assert_eq!(ailleurs.erreur(), (404, "Projet introuvable.".into()));
    let mauvaise = essai
        .post(
            "/api/montages/save",
            json!({ "project": "inbox", "montage": { "schemaVersion": 1 } }),
        )
        .await;
    assert_eq!(
        mauvaise.erreur(),
        (
            400,
            "Le nom de la bobine doit contenir entre 1 et 80 caractères.".into()
        )
    );
    assert_eq!(
        essai
            .post("/api/montages/remove", json!({ "project": "inbox", "id": id }))
            .await
            .json(),
        json!({ "removed": id })
    );
    assert_eq!(
        essai.get(&format!("/api/montages/inbox/{id}")).await.erreur(),
        (404, "Cette bobine n’existe plus.".into())
    );
    // Elle attend dans la Corbeille des Paramètres, à côté des conversations et des prises.
    let corbeille = essai.get("/api/history/trash").await.json();
    let mise = &corbeille["montages"][0];
    assert_eq!(
        (&mise["project"], &mise["id"], &mise["name"]),
        (&json!("inbox"), &json!(id), &json!("Le port"))
    );
    assert!(mise["deletedAt"].is_string());
    assert_eq!(
        essai
            .post("/api/montages/restore", json!({ "project": "inbox", "id": id }))
            .await
            .json(),
        json!({ "restored": id })
    );
    assert_eq!(
        essai.get(&format!("/api/montages/inbox/{id}")).await.json()["name"],
        "Le port"
    );
    assert_eq!(essai.get("/api/history/trash").await.json()["montages"], json!([]));
    // Supprimée de nouveau, puis effacée pour de bon : elle ne revient plus.
    essai
        .post("/api/montages/remove", json!({ "project": "inbox", "id": id }))
        .await;
    let effacer = |confirm: bool| json!({ "project": "inbox", "id": id, "confirm": confirm });
    assert_eq!(
        essai.post("/api/montages/erase", effacer(false)).await.erreur(),
        (400, "Confirmez l’effacement définitif de la bobine.".into())
    );
    assert_eq!(
        essai.post("/api/montages/erase", effacer(true)).await.json(),
        json!({ "erased": id })
    );
    assert_eq!(essai.get("/api/history/trash").await.json()["montages"], json!([]));
    assert_eq!(
        essai
            .post("/api/montages/restore", json!({ "project": "inbox", "id": id }))
            .await
            .erreur(),
        (404, "Cette bobine n’est plus dans la corbeille.".into())
    );
    assert_eq!(
        essai.get("/api/montages/save").await.erreur(),
        (400, "Projet invalide.".into())
    );
    essai.arreter().await;
}

#[tokio::test]
async fn une_vignette_est_servie_avec_sa_cle_et_gardee_par_le_navigateur() {
    let mut essai = Essai::nouveau().await;
    let creation = "c3333333-3333-4333-8333-333333333333";
    let partie = format!("{C}/{creation}/0");
    let adresse = format!(
        "/media/thumbs/{partie}?key={}",
        cle_media(&essai.lance().etat.secret_medias, &partie, "thumb")
    );
    assert_eq!(
        demander(essai.lance(), &format!("GET {adresse}"), &[], b"")
            .await
            .erreur(),
        (404, "Vignette introuvable.".into())
    );
    let mut jpeg = vec![0xff, 0xd8, 0xff, 0xe0];
    jpeg.extend([1u8; 64]);
    let cle = moodix_store::vignettes::cle(C, creation, "0").unwrap();
    moodix_store::vignettes::ecrire(
        &essai.lance().etat.base,
        essai.donnees.path(),
        &cle,
        jpeg.clone(),
        false,
    )
    .await
    .unwrap();
    let servie = demander(essai.lance(), &format!("GET {adresse}"), &[], b"").await;
    assert_eq!((servie.statut, servie.corps.clone()), (200, jpeg));
    assert_eq!(
        servie.entete("cache-control"),
        Some("private, max-age=31536000, immutable")
    );
    assert_eq!(servie.entete("content-type"), Some("image/jpeg"));
    let sans_cle = demander(essai.lance(), &format!("GET /media/thumbs/{partie}"), &[], b"").await;
    assert_eq!(sans_cle.erreur(), (401, "Accès refusé.".into()));
    assert_eq!(
        demander(
            essai.lance(),
            &format!("GET /media/thumbs/{C}/{creation}/1234"),
            &[],
            b""
        )
        .await
        .statut,
        404
    );
    // Portée avec les prises : une vignette sans sa prise est refusée comme avant.
    assert_eq!(
        essai.post("/api/gallery/thumbnail", json!({})).await.erreur(),
        (400, "Identifiant de galerie invalide.".into())
    );
    essai.arreter().await;
}

#[tokio::test]
async fn une_bobine_mise_de_cote_depuis_plus_de_trente_jours_part_au_lancement() {
    // Comme l'ancien serveur (`montages.purgeTrash()` au lancement, après la corbeille de l'historique).
    let mut essai = Essai::nouveau().await;
    let ancienne = "00000901-0000-4000-8000-000000000000";
    let recente = "00000902-0000-4000-8000-000000000000";
    for (id, nom) in [(ancienne, "La vieille"), (recente, "La neuve")] {
        let bobine = json!({ "schemaVersion": 1, "id": id, "name": nom, "format": "16:9", "width": 1344, "height": 768, "fps": 24, "plans": [], "sounds": [] });
        let gardee = essai
            .post("/api/montages/save", json!({ "project": "inbox", "montage": bobine }))
            .await;
        assert_eq!(gardee.statut, 200);
        let mise = essai
            .post("/api/montages/remove", json!({ "project": "inbox", "id": id }))
            .await;
        assert_eq!(mise.statut, 200);
    }
    essai.arreter().await;
    let base = moodix_store::Base::ouvrir(&essai.donnees.path().join("moodix.sqlite")).unwrap();
    base.tenir()
        .execute(
            "UPDATE bobines SET corbeille_le = '2026-01-01T00:00:00.000Z' WHERE id = ?1",
            [ancienne],
        )
        .unwrap();
    drop(base);
    essai.lancer().await;
    let restaurer = |id: &str| json!({ "project": "inbox", "id": id });
    assert_eq!(
        essai
            .post("/api/montages/restore", restaurer(ancienne))
            .await
            .erreur()
            .0,
        404
    );
    assert_eq!(
        essai.post("/api/montages/restore", restaurer(recente)).await.json(),
        json!({ "restored": recente })
    );
    essai.arreter().await;
}

/// Le film vu du Chat : une seule vue, un changement la rend de nouveau ; une révision passée n'écrit rien.
#[tokio::test]
async fn le_film_se_lit_et_se_change_du_chat() {
    let mut essai = Essai::nouveau().await;
    let id = "00000901-0000-4000-8000-000000000000";
    let plan = "00000001-0000-4000-8000-000000000000";
    let bobine = json!({
        "schemaVersion": 1, "id": id, "name": "Le phare", "format": "16:9", "width": 1344, "height": 768, "fps": 24,
        "plans": [{ "id": plan, "kind": "video", "from": 0, "to": 5, "todo": { "prompt": "Un phare" } }], "sounds": [],
    });
    let gardee = essai
        .post("/api/montages/save", json!({ "project": "inbox", "montage": bobine }))
        .await;
    assert_eq!(gardee.statut, 200);
    let lue = essai.get(&format!("/api/film?projet=inbox&id={id}")).await;
    assert_eq!(lue.statut, 200, "{:?}", lue.erreur());
    let vue = lue.json();
    assert_eq!(
        (&vue["projet"], &vue["id"], &vue["name"]),
        (&json!("inbox"), &json!(id), &json!("Le phare"))
    );
    assert_eq!(vue["revision"], gardee.json()["updatedAt"]);
    assert_eq!(
        (&vue["plans"][0]["etat"], &vue["plans"][0]["rang"]),
        (&json!("a-creer"), &json!(1))
    );

    let demande = |change: Value| json!({ "projet": "inbox", "id": id, "revision": vue["revision"], "change": change });
    let format = vue["choix"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["cle"] == "format")
        .unwrap();
    let autre = format["liste"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["mot"] == "9:16")
        .unwrap();
    let changee = essai.post("/api/film", demande(autre["change"].clone())).await;
    assert_eq!(changee.statut, 200, "{:?}", changee.erreur());
    let changee = changee.json();
    assert_ne!(changee["revision"], vue["revision"]);
    let relue = essai.get(&format!("/api/montages/inbox/{id}")).await.json();
    assert_eq!((&relue["format"], &relue["width"]), (&json!("9:16"), &json!(768)));
    // Changé du Chat, il est dans les Archives, comme une bobine changée dans le Studio.
    let archives = essai.get("/api/library?images=0").await.json();
    assert_eq!(archives["bobines"][0]["id"], json!(id));
    assert_eq!(
        essai.get(&format!("/api/film?projet=inbox&id={id}")).await.json(),
        changee
    );

    let passee = essai
        .post("/api/film", demande(json!({ "plan": plan, "secondes": 4 })))
        .await;
    assert_eq!(passee.statut, 409);
    assert_eq!(passee.json()["code"], "bobine-changee-depuis");
    assert_eq!(essai.get(&format!("/api/montages/inbox/{id}")).await.json(), relue);
    assert_eq!(
        essai
            .get("/api/film?projet=inbox&id=00000902-0000-4000-8000-000000000000")
            .await
            .statut,
        404
    );
    essai.arreter().await;
}
