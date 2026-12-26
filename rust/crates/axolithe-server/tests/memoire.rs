//! La mémoire, par le serveur lancé pour de vrai et un faux modèle en ligne : la question se pose après la réponse, laisse
//! passer l'utilisateur, survit à un arrêt, et ce qui est retenu se voit, se change et se rappelle.

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axolithe_core::chemins::Dossiers;
use axolithe_core::evenements::{Genre as Evenement, Recu};
use axolithe_core::file::Genre;
use axolithe_essais::{AU_PLUS, attendre_que};
use axolithe_server::{ChoixCoffre, Lance, Options, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const UNE: &str = "aaaaaaaa-0000-4000-8000-000000000001";
const DEUX: &str = "aaaaaaaa-0000-4000-8000-000000000002";
const ZOE: &str = "Je m'appelle Zoé.";
const NINA: &str = "Appelle-moi plutôt Nina.";
const PORTE: &str = "Je m'appelle Zoé. Ouvre la porte.";

/// Ce que le faux modèle a reçu : les questions de la mémoire, et les demandes des conversations.
#[derive(Default)]
struct Vu {
    questions: Vec<Value>,
    conversations: Vec<Value>,
    /// Une question qui dit « porte » n'a sa réponse qu'une fois celle-ci ouverte.
    ouverte: bool,
}

type Partage = Arc<Mutex<Vu>>;

async fn recevoir(flux: &mut TcpStream) -> Option<Vec<u8>> {
    let (mut lu, mut morceau) = (Vec::new(), [0u8; 8192]);
    loop {
        if let Some(fin) = lu.windows(4).position(|f| f == b"\r\n\r\n") {
            let tete = String::from_utf8_lossy(&lu[..fin]).to_lowercase();
            let longueur = tete.lines().find_map(|ligne| ligne.strip_prefix("content-length:"));
            let longueur: usize = longueur.and_then(|n| n.trim().parse().ok()).unwrap_or(0);
            if lu.len() >= fin + 4 + longueur {
                return Some(lu[fin + 4..].to_vec());
            }
        }
        let n = flux.read(&mut morceau).await.ok().filter(|n| *n > 0)?;
        lu.extend_from_slice(&morceau[..n]);
    }
}

/// Le message que cette question fait lire.
fn message_lu(question: &Value) -> String {
    let texte = question["messages"][1]["content"].as_str().unwrap();
    texte.split("<last_message>").nth(1).unwrap().to_string()
}

/// Ce que le faux modèle trouve dans un message : un nom, entouré de mots comme le font les services sans schéma ; un texte
/// qui ne se lit pas (« illisible ») ; rien.
fn trouve(message: &str) -> String {
    if message.contains("illisible") {
        return "Je ne sais pas.".into();
    }
    let nom = |dit: &str, note: &str| json!([{"said": dit, "note": note, "where": "everywhere"}]);
    let gardes = match message {
        nina if nina.contains(NINA) => nom(NINA, "S'appelle Nina."),
        zoe if zoe.contains("Zoé") => nom(ZOE, "S'appelle Zoé."),
        _ => json!([]),
    };
    format!("Voici :\n```json\n{}\n```\nVoilà.", json!({ "keep": gardes }))
}

/// Ce que le faux modèle répond quand on lui demande ce qui ne tient plus : « Nina » remplace « Zoé ».
fn tombe(consigne: &str, demande: &Value) -> Option<String> {
    if consigne.starts_with("Some lines were noted") {
        let montre = demande["messages"][1]["content"].to_string();
        let change = montre.contains(NINA) && montre.contains("1. S'appelle Zoé.");
        return Some(format!("{{\"line\": {}}}", u8::from(change)));
    }
    let seule = consigne.starts_with("One sentence was noted");
    let nina = demande["messages"][1]["content"].to_string().contains(NINA);
    let dit = match consigne {
        une if une.contains("has changed") => r#"{"changed": "yes"}"#,
        une if une.contains("still true") && nina => r#"{"still": "no"}"#,
        une if une.contains("still true") => r#"{"still": "yes"}"#,
        une if une.contains("true instead") => r#"{"instead": "yes"}"#,
        _ => r#"{"now": "S'appelle Nina."}"#,
    };
    seule.then(|| dit.into())
}

/// Une réponse entière, comme un service la rend.
fn entiere(texte: &str) -> String {
    json!({ "choices": [{ "index": 0, "message": { "role": "assistant", "content": texte } }] }).to_string()
}

async fn faux_modele(vu: Partage) -> String {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/v1", ecoute.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut prise, _)) = ecoute.accept().await {
            let vu = vu.clone();
            tokio::spawn(async move {
                let Some(corps) = recevoir(&mut prise).await else {
                    return;
                };
                let demande: Value = serde_json::from_slice(&corps).unwrap_or_default();
                let consigne = demande["messages"][0]["content"].as_str().unwrap_or_default();
                let (genre, dit) = if consigne.starts_with("You keep the memory of Axolithe") {
                    let message = message_lu(&demande);
                    vu.lock().unwrap().questions.push(demande);
                    while message.contains("porte") && !vu.lock().unwrap().ouverte {
                        let parti = tokio::time::timeout(Duration::from_millis(20), prise.read(&mut [0u8; 1])).await;
                        if parti.is_ok() {
                            return;
                        }
                    }
                    ("application/json", entiere(&trouve(&message)))
                } else if let Some(texte) = tombe(consigne, &demande) {
                    ("application/json", entiere(&texte))
                } else if demande["messages"].is_null() {
                    ("application/json", json!({ "data": [{ "id": "essai" }] }).to_string())
                } else {
                    vu.lock().unwrap().conversations.push(demande);
                    let mots = json!({ "choices": [{ "index": 0, "delta": { "content": "Voilà." } }] });
                    ("text/event-stream", format!("data: {mots}\n\ndata: [DONE]\n\n"))
                };
                let texte = format!(
                    "HTTP/1.1 200 X\r\nContent-Type: {genre}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{dit}",
                    dit.len()
                );
                let _ = prise.write_all(texte.as_bytes()).await;
            });
        }
    });
    base
}

struct Banc {
    lance: Lance,
    donnees: axolithe_essais::Dossier,
    public: axolithe_essais::Dossier,
    vu: Partage,
}

async fn lancer_sur(donnees: &Path, public: &Path) -> Lance {
    let options = Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.to_path_buf(), None, public.to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    };
    lancer(options).await.unwrap()
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

impl Banc {
    async fn new() -> Self {
        let dossier = || axolithe_essais::dossier().unwrap();
        let (donnees, public) = (dossier(), dossier());
        fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
        let lance = lancer_sur(donnees.path(), public.path()).await;
        let banc = Banc {
            lance,
            donnees,
            public,
            vu: Partage::default(),
        };
        banc.choisir_le_modele().await;
        banc
    }

    async fn choisir_le_modele(&self) {
        let base = faux_modele(self.vu.clone()).await;
        let connexion = json!({ "preset": "custom", "name": "Essai", "baseUrl": base, "model": "essai", "key": "", "contextSize": 32_768 });
        let (statut, gardee) = self.poster("/api/remote/save", connexion).await;
        assert_eq!(statut, 200, "{gardee}");
        let id = gardee["saved"]["id"].clone();
        let (statut, choisie) = self.poster("/api/remote/select", json!({ "id": id })).await;
        assert_eq!(statut, 200, "{choisie}");
    }

    /// Le même dossier, par un Axolithe relancé ; aucun modèle n'y répond encore.
    async fn relancer(self) -> Self {
        arreter(self.lance).await;
        let lance = lancer_sur(self.donnees.path(), self.public.path()).await;
        Banc { lance, ..self }
    }

    async fn demander(&self, ligne: &str, corps: Option<Value>) -> (u16, Value) {
        let corps = corps.map(|corps| corps.to_string()).unwrap_or_default();
        let mut flux = TcpStream::connect(self.lance.adresse).await.unwrap();
        let texte = format!(
            "{ligne} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{}\r\nContent-Length: {}\r\nContent-Type: application/json\r\nX-Axolithe-Tab: onglet-1\r\nAuthorization: Bearer {}\r\n\r\n{corps}",
            self.lance.adresse.port(),
            corps.len(),
            self.lance.etat.jeton
        );
        flux.write_all(texte.as_bytes()).await.unwrap();
        let mut octets = Vec::new();
        tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
            .await
            .unwrap()
            .unwrap();
        let fin = octets.windows(4).position(|f| f == b"\r\n\r\n").unwrap();
        let statut = String::from_utf8_lossy(&octets[9..12]).parse().unwrap();
        (
            statut,
            serde_json::from_slice(&octets[fin + 4..]).unwrap_or(Value::Null),
        )
    }

    async fn poster(&self, chemin: &str, corps: Value) -> (u16, Value) {
        self.demander(&format!("POST {chemin}"), Some(corps)).await
    }

    async fn lire(&self, chemin: &str) -> Value {
        self.demander(&format!("GET {chemin}"), None).await.1
    }

    /// Les messages de `conversation`, comme la page les lit.
    async fn messages(&self, conversation: &str) -> Vec<Value> {
        let lue = self.lire(&format!("/api/history/{conversation}")).await;
        lue["messages"].as_array().cloned().unwrap_or_else(|| panic!("{lue}"))
    }

    /// Une réponse de `conversation`, jusqu'à sa fin ; l'identifiant de son tour.
    async fn parler(&self, conversation: &str, dit: &str) -> String {
        let demande = json!({ "conversationId": conversation, "project": "inbox", "message": { "role": "user", "content": dit } });
        let (statut, tour) = self.poster("/api/tours", demande).await;
        assert!(statut < 300, "{tour}");
        let id = tour["id"].as_str().unwrap().to_string();
        attendre_que("la réponse", async || {
            let vue = self.lire(&format!("/api/tours/{id}")).await;
            if vue["etat"] == "fini" { Ok(()) } else { Err(vue) }
        })
        .await;
        id
    }

    async fn questions(&self, combien: usize) -> Vec<Value> {
        attendre_que(&format!("{combien} questions de la mémoire"), async || {
            let posees = self.vu.lock().unwrap().questions.clone();
            if posees.len() >= combien {
                Ok(posees)
            } else {
                Err(posees.len())
            }
        })
        .await
    }

    /// Les souvenirs, une fois qu'il y en a `combien`.
    async fn souvenirs(&self, combien: usize) -> Vec<Value> {
        attendre_que(&format!("{combien} souvenirs"), async || {
            let memoire = self.lire("/api/memoire").await;
            let liste = memoire["souvenirs"].as_array().cloned().unwrap_or_default();
            if liste.len() == combien {
                Ok(liste)
            } else {
                Err(memoire)
            }
        })
        .await
    }

    /// Plus rien à lire, et aucune question en cours.
    async fn tout_est_lu(&self) {
        attendre_que("tout est lu", async || {
            let prochain = |connexion: &mut _| axolithe_store::souvenirs::a_retenir::prochain(connexion, "");
            let reste = self.lance.etat.base.faire(prochain).await.unwrap();
            let demandes = self.lance.etat.file.en_cours();
            let demande = demandes.iter().any(|(genre, _)| *genre == Genre::Memoire);
            if reste.is_none() && !demande {
                Ok(())
            } else {
                Err(format!("{reste:?}"))
            }
        })
        .await;
    }

    /// Ce que le fil a dit de la mémoire depuis le lancement.
    async fn fil(&self) -> Vec<Value> {
        let mut suite = self.lance.etat.fil.suivre(Some(0));
        let mut dits = Vec::new();
        while let Ok(recu) = tokio::time::timeout(Duration::from_millis(100), suite.prochain()).await {
            match recu {
                Recu::Evenement(evenement) if evenement.genre == Evenement::Memoire => {
                    dits.push(evenement.donnees.clone());
                }
                Recu::Evenement(_) => {}
                Recu::Trou => panic!("le fil n'a pas tout gardé"),
            }
        }
        dits
    }

    async fn fermer(self) {
        arreter(self.lance).await;
    }
}

fn derniere_etape(message: &Value) -> &Value {
    message["etapes"].as_array().and_then(|etapes| etapes.last()).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn ce_qui_est_dit_se_retient_se_voit_et_se_rappelle_ailleurs() {
    let banc = Banc::new().await;
    let tour = banc.parler(UNE, ZOE).await;
    let souvenir = banc.souvenirs(1).await.remove(0);
    assert_eq!(souvenir["texte"], "S'appelle Zoé.");
    assert_eq!(
        (&souvenir["ou"], &souvenir["projet"]),
        (&json!("partout"), &Value::Null)
    );
    assert_eq!(
        (&souvenir["conversation"], &souvenir["dit"]),
        (&json!(UNE), &json!(ZOE))
    );
    // Chez un service en ligne, la forme est dite, pas imposée.
    let question = banc.questions(1).await.remove(0);
    assert!(question.get("response_format").is_none(), "{question}");

    // La réflexion le montre, dans la conversation comme dans la réponse ; rien n'en est écrit dans les messages.
    let retient =
        json!({"genre": "retient", "ms": 0, "resume": "S'appelle Zoé.", "fait": "retenu", "souvenir": souvenir});
    assert_eq!(derniere_etape(&banc.messages(UNE).await[1]), &retient);
    assert_eq!(
        derniere_etape(&banc.lire(&format!("/api/tours/{tour}")).await),
        &retient
    );
    let gardes = |connexion: &mut _| axolithe_store::conversations::messages_de(connexion, UNE);
    let gardes = banc.lance.etat.base.faire(gardes).await.unwrap();
    assert!(!json!(gardes).to_string().contains("retient"));
    let dits = banc.fil().await;
    assert!(
        dits.contains(&json!({"conversation": UNE, "rang": 0, "etapes": [retient]})),
        "{dits:?}"
    );
    assert!(dits.contains(&json!({"liste": true})));

    // La même conversation le contient déjà ; une autre le reçoit avec son premier message, et le montre.
    banc.parler(UNE, "Merci.").await;
    let tour = banc.parler(DEUX, "Bonjour.").await;
    banc.tout_est_lu().await;
    let recues = banc.vu.lock().unwrap().conversations.clone();
    assert!(!recues[1].to_string().contains("S'appelle Zoé."));
    let premier = recues[2]["messages"][1]["content"].as_str().unwrap();
    assert!(premier.starts_with("Bonjour.\n\n[Added by Axolithe."), "{premier}");
    assert!(premier.contains("About the user:\n- S'appelle Zoé.\n"), "{premier}");
    let rappelle = json!({"genre": "rappelle", "ms": 0, "resume": "1 souvenir",
        "souvenirs": [{"id": souvenir["id"], "texte": "S'appelle Zoé.", "ou": "partout"}]});
    let vue = banc.lire(&format!("/api/tours/{tour}")).await;
    assert_eq!(vue["etapes"][0], rappelle);
    assert_eq!(banc.messages(DEUX).await[1]["etapes"][0], rappelle);
    banc.fermer().await;
}

/// Ce qui ne tient plus laisse sa place, et la réponse d'avant dit qu'il a été remplacé.
#[tokio::test(flavor = "multi_thread")]
async fn ce_qui_change_prend_la_place_de_l_ancien() {
    let banc = Banc::new().await;
    banc.parler(UNE, ZOE).await;
    let ancien = banc.souvenirs(1).await.remove(0);
    banc.parler(UNE, NINA).await;
    banc.tout_est_lu().await;
    let souvenir = banc.souvenirs(1).await.remove(0);
    assert_eq!(
        (&souvenir["texte"], &souvenir["dit"]),
        (&json!("S'appelle Nina."), &json!(NINA))
    );
    let messages = banc.messages(UNE).await;
    let etape = derniere_etape(&messages[3]);
    assert_eq!(
        (&etape["fait"], &etape["avant"]),
        (&json!("change"), &json!("S'appelle Zoé."))
    );
    let avant = derniere_etape(&messages[1]);
    assert_eq!(
        (&avant["souvenir"]["id"], &avant["souvenir"]["remplace"]),
        (&ancien["id"], &json!(true))
    );
    banc.fermer().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn les_gestes_changent_le_souvenir_et_le_disent() {
    let banc = Banc::new().await;
    let vide = json!({"allumee": true, "possible": true, "souvenirs": []});
    assert_eq!(banc.lire("/api/memoire").await, vide);
    banc.parler(UNE, ZOE).await;
    let id = banc.souvenirs(1).await[0]["id"].clone();
    let geste = async |geste: &str, corps: Value| banc.poster(&format!("/api/memoire/{geste}"), corps).await;
    let derniere = async || {
        let dits = banc.fil().await;
        dits.into_iter().rfind(|dit| dit["conversation"] == UNE).unwrap()
    };

    let (statut, rendu) = geste("corriger", json!({"id": id, "texte": "S'appelle Zoé Martin."})).await;
    assert_eq!(
        (statut, &rendu["souvenir"]["texte"]),
        (200, &json!("S'appelle Zoé Martin."))
    );
    let (statut, rendu) = geste("deplacer", json!({"id": id, "ou": "conversation"})).await;
    assert_eq!((statut, &rendu["souvenir"]["projet"]), (200, &json!("inbox")));
    let (statut, rendu) = geste("oublier", json!({"id": id})).await;
    assert_eq!((statut, &rendu["souvenir"]["oublie"]), (200, &json!(true)));
    banc.souvenirs(0).await;
    assert_eq!(derniere().await["etapes"][0]["souvenir"]["oublie"], true);
    let (statut, rendu) = geste("remettre", json!({"id": id})).await;
    assert_eq!((statut, &rendu["souvenir"]["oublie"]), (200, &json!(false)));
    banc.souvenirs(1).await;

    for (nom, corps, attendu) in [
        ("corriger", json!({"id": id, "texte": "  "}), 400),
        ("corriger", json!({"id": id, "texte": "x".repeat(241)}), 400),
        ("deplacer", json!({"id": id, "ou": "ailleurs"}), 400),
        ("deplacer", json!({"id": id, "ou": "projet"}), 400),
        ("oublier", json!({"id": "absent"}), 404),
        ("tout-oublier", json!({}), 400),
    ] {
        assert_eq!(geste(nom, corps.clone()).await.0, attendu, "{nom} {corps}");
    }

    let (statut, rendu) = geste("tout-oublier", json!({"confirm": true})).await;
    assert_eq!((statut, rendu), (200, json!({"nombre": 1})));
    assert_eq!(banc.lire("/api/memoire").await, vide);
    assert_eq!(derniere().await, json!({"conversation": UNE, "rang": 0, "etapes": []}));
    banc.fermer().await;
}

/// Éteinte, elle ne demande plus rien ; ce qui attendait d'être lu ne le sera pas, même la question en cours.
#[tokio::test(flavor = "multi_thread")]
async fn eteinte_elle_ne_demande_plus_rien() {
    let banc = Banc::new().await;
    banc.parler(UNE, PORTE).await;
    banc.questions(1).await;
    let (statut, _) = banc.poster("/api/preferences", json!({"memory": false})).await;
    assert_eq!(statut, 200);
    banc.vu.lock().unwrap().ouverte = true;
    banc.tout_est_lu().await;
    banc.parler(UNE, ZOE).await;
    banc.tout_est_lu().await;
    let memoire = banc.lire("/api/memoire").await;
    assert_eq!(memoire, json!({"allumee": false, "possible": true, "souvenirs": []}));
    assert_eq!(banc.questions(1).await.len(), 1);
    // Sans l'historique, elle n'est pas possible.
    banc.poster("/api/preferences", json!({"memory": true, "saveHistory": false}))
        .await;
    let memoire = banc.lire("/api/memoire").await;
    assert_eq!(
        (&memoire["allumee"], &memoire["possible"]),
        (&json!(true), &json!(false))
    );
    banc.fermer().await;
}

/// Une question tient la seule place : ce que l'utilisateur écrit la lui reprend aussitôt, et elle se repose ensuite.
#[tokio::test(flavor = "multi_thread")]
async fn la_question_laisse_passer_un_message_et_se_repose() {
    let banc = Banc::new().await;
    let distants = &banc.lance.etat.distants;
    let modele = distants.modele_de_la_cadence().unwrap();
    while distants.cadence.cases(&modele) > 1 {
        distants.cadence.trop(&modele);
    }
    banc.parler(UNE, PORTE).await;
    banc.questions(1).await;
    // Personne ne la voit : elle ne retient pas une relance, qui dit seulement que la page n'a pas changé.
    let (_, relance) = banc.poster("/api/relaunch", json!({})).await;
    assert_eq!(relance["code"], "rien-a-recharger", "{relance}");
    // La porte est fermée : cette réponse ne finirait pas si elle attendait la question.
    banc.parler(UNE, "Et toi ?").await;
    banc.questions(2).await;
    banc.souvenirs(0).await;
    banc.vu.lock().unwrap().ouverte = true;
    banc.souvenirs(1).await;
    banc.tout_est_lu().await;
    let messages = banc.messages(UNE).await;
    assert_eq!(messages.len(), 4);
    assert_eq!(derniere_etape(&messages[1])["genre"], "retient");
    banc.fermer().await;
}

/// Axolithe fermé entre la réponse et la question : elle se pose à l'ouverture suivante, dès qu'un modèle peut répondre.
#[tokio::test(flavor = "multi_thread")]
async fn ferme_avant_la_question_axolithe_la_pose_a_l_ouverture_suivante() {
    let banc = Banc::new().await;
    banc.parler(UNE, PORTE).await;
    banc.questions(1).await;
    // Le modèle change de main : la question rend la place aussitôt.
    let (statut, choisi) = banc.poster("/api/remote/select", json!({ "id": null })).await;
    assert_eq!(statut, 200, "{choisi}");
    let banc = banc.relancer().await;
    banc.vu.lock().unwrap().ouverte = true;
    let posees = banc.vu.lock().unwrap().questions.len();
    banc.choisir_le_modele().await;
    banc.souvenirs(1).await;
    assert_eq!(banc.vu.lock().unwrap().questions.len(), posees + 1);
    banc.fermer().await;
}

/// Une réponse qui ne se lit pas, deux fois : ce message ne se relit plus, et le suivant se lit.
#[tokio::test(flavor = "multi_thread")]
async fn une_question_ratee_deux_fois_ne_se_repose_plus() {
    let banc = Banc::new().await;
    banc.parler(UNE, "Un mot illisible.").await;
    banc.questions(1).await;
    banc.parler(UNE, ZOE).await;
    banc.questions(2).await;
    banc.lance.etat.a_retenir.sonner();
    banc.souvenirs(1).await;
    banc.tout_est_lu().await;
    let posees = banc.questions(3).await;
    let illisibles = posees
        .iter()
        .filter(|question| message_lu(question).contains("illisible"));
    assert_eq!((illisibles.count(), posees.len()), (2, 3));
    banc.fermer().await;
}

/// La jauge compte ce que le modèle relit, la mémoire comprise.
#[tokio::test(flavor = "multi_thread")]
async fn la_jauge_compte_ce_qui_a_ete_rappele() {
    let banc = Banc::new().await;
    banc.parler(UNE, ZOE).await;
    banc.souvenirs(1).await;
    banc.parler(DEUX, "Bonjour.").await;
    banc.tout_est_lu().await;
    let compte = async || {
        let messages = json!([{"role": "user", "content": "Bonjour."}, {"role": "assistant", "content": "Voilà."}]);
        let demande = json!({"conversationId": DEUX, "project": "inbox", "messages": messages});
        let (statut, dit) = banc.poster("/api/context", demande).await;
        assert_eq!(statut, 200, "{dit}");
        dit["used"].as_u64().unwrap_or_else(|| panic!("{dit}"))
    };
    let avec = compte().await;
    banc.poster("/api/memoire/tout-oublier", json!({"confirm": true})).await;
    let sans = compte().await;
    assert!(avec > sans + 40, "{avec} avec, {sans} sans");
    banc.fermer().await;
}
