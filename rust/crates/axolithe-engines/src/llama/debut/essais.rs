use std::collections::BTreeSet;

use axolithe_core::disque::Place;
use axum::extract::{Path as Chemin, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use futures_util::FutureExt;

use super::*;

/// Un moteur dont chaque caractère est un jeton, et dont une place tient ce qu'on y a lu.
struct Faux {
    dossier: PathBuf,
    /// Son gabarit écrit les consignes avant les outils.
    consignes_devant: bool,
    refuse: bool,
    places: Mutex<BTreeMap<u16, Vec<i64>>>,
    /// Où il répond à quelqu'un.
    repond: Mutex<Option<u16>>,
    /// Ce qui lui a été demandé.
    faits: Mutex<Vec<String>>,
    /// Ce qu'il a lu en dernier.
    lu: Mutex<Vec<i64>>,
}

async fn ecrire(State(faux): State<Arc<Faux>>, corps: String) -> String {
    let demande: Value = serde_json::from_str(&corps).unwrap();
    let messages: Vec<&Value> = demande["messages"].as_array().unwrap().iter().collect();
    let (consignes, reste) = match messages.split_first() {
        Some((premier, reste)) if premier["role"] == "system" => (premier["content"].to_string(), reste),
        _ => (String::new(), &messages[..]),
    };
    let outils = demande["tools"].to_string();
    let debut = if faux.consignes_devant {
        consignes + &outils
    } else {
        outils + &consignes
    };
    json!({ "prompt": format!("{debut}|{}", json!(reste)) }).to_string()
}

async fn decouper(corps: String) -> String {
    let demande: Value = serde_json::from_str(&corps).unwrap();
    let texte = demande["content"].as_str().unwrap();
    json!({ "tokens": texte.chars().map(|c| i64::from(u32::from(c))).collect::<Vec<_>>() }).to_string()
}

async fn lire(State(faux): State<Arc<Faux>>, corps: String) -> String {
    let demande: Value = serde_json::from_str(&corps).unwrap();
    let place = u16::try_from(demande["id_slot"].as_u64().unwrap()).unwrap();
    let jetons: Vec<i64> = serde_json::from_value(demande["prompt"].clone()).unwrap();
    verrou(&faux.faits).push(format!("lit {place}"));
    verrou(&faux.lu).clone_from(&jetons);
    verrou(&faux.places).insert(place, jetons);
    "{}".into()
}

async fn places(State(faux): State<Arc<Faux>>) -> String {
    let repond = *verrou(&faux.repond);
    let place = |place| json!({ "is_processing": Some(place) == repond });
    json!((0..8).map(place).collect::<Vec<_>>()).to_string()
}

async fn agir(
    State(faux): State<Arc<Faux>>,
    Chemin(place): Chemin<u16>,
    Query(question): Query<BTreeMap<String, String>>,
    corps: String,
) -> StatusCode {
    let demande: Value = serde_json::from_str(&corps).unwrap();
    let fichier = faux.dossier.join(demande["filename"].as_str().unwrap());
    let action = &question["action"];
    verrou(&faux.faits).push(format!("{action} {place}"));
    if action == "erase" {
        verrou(&faux.places).remove(&place);
    } else if action == "save" {
        std::fs::write(fichier, json!(verrou(&faux.places)[&place]).to_string()).unwrap();
    } else if faux.refuse {
        return StatusCode::BAD_REQUEST;
    } else {
        let jetons = serde_json::from_slice(&std::fs::read(fichier).unwrap()).unwrap();
        verrou(&faux.places).insert(place, jetons);
    }
    StatusCode::OK
}

struct Banc {
    faux: Arc<Faux>,
    porte: Porte,
    debuts: Arc<Debuts>,
}

const MODELE: &str = "0123456789abcdef";
const ASSEZ: fn(&Path) -> std::io::Result<Place> = |_| {
    Ok(Place {
        libre: 500_000,
        totale: 1_000_000,
    })
};

/// Jetons lus par seconde : 4 096 demandent deux secondes.
const LENT: Option<f64> = Some(2048.0);

impl Banc {
    async fn new(dossier: &Path, consignes_devant: bool, refuse: bool) -> Banc {
        Banc::sur_ce_disque(ASSEZ, dossier, consignes_devant, refuse).await
    }

    async fn sur_ce_disque(
        place: fn(&Path) -> std::io::Result<Place>,
        dossier: &Path,
        consignes_devant: bool,
        refuse: bool,
    ) -> Banc {
        let faux = Arc::new(Faux {
            dossier: dossier.to_path_buf(),
            consignes_devant,
            refuse,
            places: Mutex::default(),
            repond: Mutex::default(),
            faits: Mutex::default(),
            lu: Mutex::default(),
        });
        let routes = axum::Router::new()
            .route("/apply-template", post(ecrire))
            .route("/tokenize", post(decouper))
            .route("/completion", post(lire))
            .route("/slots", get(places))
            .route("/slots/{place}", post(agir))
            .with_state(faux.clone());
        let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = ecoute.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(ecoute, routes).await });
        let debuts = Debuts::new(dossier.to_path_buf(), Arc::new(place));
        let banc = Banc {
            faux,
            porte: Porte {
                client: axolithe_net::client_local().unwrap(),
                port,
                cle: String::new(),
            },
            debuts: Arc::new(debuts),
        };
        banc.ouvrir(MODELE).await;
        banc
    }

    /// Le modèle s'ouvre, et chacun de ses fichiers est vérifié ou parti.
    async fn ouvrir(&self, modele: &str) {
        self.debuts.ouvrir(Some(modele.into()));
        for _ in 0..500 {
            let siens = self.debuts.fichiers().iter().filter(|nom| nom.contains(modele)).count();
            if verrou(&self.debuts.etat).gardes.len() == siens {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("pas vérifiés : {:?}", self.debuts.fichiers());
    }

    /// Une demande part à cette place ; ce que le moteur a eu à faire avant elle.
    async fn demander(&self, place: u16, corps: &Value, historique: bool) -> Vec<String> {
        let arret = Annulation::new();
        let pour = Pour {
            conversation: true,
            historique,
        };
        self.debuts
            .preparer(&self.porte, place, corps, pour, LENT, &arret)
            .await;
        self.faits()
    }

    /// Au repos, à cette place vide.
    async fn au_repos(&self, place: u16) -> Vec<String> {
        let avant = self.debuts.fichiers();
        self.debuts.lire(&self.porte, place, LENT, 1.0).await;
        let faits = self.faits();
        for _ in 0..500 {
            // Sur le disque, puis noté : c'est noté qu'il sera rendu.
            let neuf = self.debuts.fichiers().into_iter().find(|un| !avant.contains(un));
            let note = neuf.is_some_and(|neuf| verrou(&self.debuts.etat).gardes.values().any(|garde| *garde == neuf));
            if note || !faits.iter().any(|fait| fait.starts_with("save")) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        faits
    }

    fn faits(&self) -> Vec<String> {
        std::mem::take(&mut verrou(&self.faux.faits))
    }
}

/// `outil` : ce qui distingue ses outils ; 6 000 caractères d'outils et 600 de consignes, à peu près.
fn corps(outil: &str, consignes: &str, message: &str) -> Value {
    let consignes = format!("{consignes}{}", " Répondez.".repeat(60));
    json!({
        "messages": [{ "role": "system", "content": consignes }, { "role": "user", "content": message }],
        "tools": [{ "name": outil, "description": "a".repeat(6000) }],
        "stream": true,
    })
}

const RIEN: [&str; 0] = [];
const LU: [&str; 3] = ["lit 1", "save 1", "erase 1"];

#[tokio::test]
async fn lu_une_fois_puis_rendu_a_chaque_place_vide_et_a_la_prochaine_ouverture() {
    let dossier = tempfile::tempdir().unwrap();
    let banc = Banc::new(dossier.path(), false, false).await;
    // Rien n'est encore gardé : la première conversation lit tout elle-même, et le début se lit ensuite à côté.
    assert_eq!(banc.demander(0, &corps("x", "Le 24.", "Bonjour"), true).await, RIEN);
    assert_eq!(banc.au_repos(1).await, LU);
    let lu = verrou(&banc.faux.lu).clone();
    // Coupé où le moteur coupe ses calculs, loin de la fin, et suivi de jetons qui ne sont à personne.
    let outils = corps("x", "", "")["tools"].to_string();
    let vrais: Vec<i64> = outils.chars().map(|c| i64::from(u32::from(c))).collect();
    let garde = lu.len() - SUITE;
    assert_eq!(garde, vrais.len() / PAS * PAS);
    assert_eq!(lu[..garde], vrais[..garde]);
    assert_ne!(lu[garde], vrais[garde]);
    // Une autre conversation, d'autres consignes : le même début. La place où il a été lu est vide comme une autre.
    assert_eq!(
        banc.demander(2, &corps("x", "Le 25.", "Salut"), true).await,
        ["restore 2"]
    );
    assert_eq!(verrou(&banc.faux.places)[&2], lu);
    assert_eq!(
        banc.demander(1, &corps("x", "Le 25.", "Salut"), true).await,
        ["restore 1"]
    );
    // À une place qui a servi, llama.cpp se débrouille ; un début qui y change se lit au repos.
    assert_eq!(banc.demander(2, &corps("x", "Le 25.", "Et ?"), true).await, RIEN);
    assert_eq!(banc.au_repos(3).await, RIEN, "rien ne manque");
    assert_eq!(banc.demander(2, &corps("y", "Le 25.", "Et ?"), true).await, RIEN);
    assert_eq!(banc.au_repos(3).await, ["lit 3", "save 3", "erase 3"]);
    // Une place qui répond donne elle-même son début, avec un moteur qui sait le partager ; finie, elle ne le donne plus.
    *verrou(&banc.faux.repond) = Some(1);
    assert_eq!(
        banc.demander(4, &corps("x", "Le 25.", "Salut"), true).await,
        ["restore 4"]
    );
    banc.debuts.entendre(
        "I srv load_model: prompt sharing between slots is enabled (copy at the end of the shared tokens only)",
    );
    assert_eq!(banc.demander(5, &corps("x", "Le 25.", "Salut"), true).await, RIEN);
    *verrou(&banc.faux.repond) = None;
    assert_eq!(
        banc.demander(6, &corps("x", "Le 25.", "Salut"), true).await,
        ["restore 6"]
    );

    // Rouvert : rendu avant même qu'une conversation le demande ; sauf à la place d'une conversation rendue.
    let rouvert = Banc::new(dossier.path(), false, false).await;
    let arret = Annulation::new();
    rouvert.debuts.au_depart(&rouvert.porte, None, LENT, &arret).await;
    assert_eq!(rouvert.faits(), ["restore 0"]);
    assert_eq!(rouvert.demander(0, &corps("x", "Le 26.", "Bonjour"), true).await, RIEN);
    rouvert.ouvrir(MODELE).await;
    rouvert.debuts.au_depart(&rouvert.porte, Some(0), LENT, &arret).await;
    assert_eq!(rouvert.demander(0, &corps("x", "Le 26.", "Bonjour"), true).await, RIEN);
    // Un autre modèle n'en a pas : il le lira avant qu'on le lui demande.
    rouvert.ouvrir("fedcba9876543210").await;
    rouvert.debuts.au_depart(&rouvert.porte, None, LENT, &arret).await;
    assert_eq!(rouvert.au_repos(0).await, ["lit 0", "save 0", "erase 0"]);
    assert_eq!(rouvert.debuts.fichiers().len(), 3);
}

/// Quelqu'un arrive au milieu : lâché, il se lit plus tard, sans relire ce qui est déjà à cette place.
#[tokio::test]
async fn lache_en_route_il_manque_encore() {
    let dossier = tempfile::tempdir().unwrap();
    let banc = Banc::new(dossier.path(), false, false).await;
    banc.demander(0, &corps("x", "Le 24.", "Bonjour"), true).await;
    assert_eq!(banc.debuts.lire(&banc.porte, 1, LENT, 1.0).now_or_never(), None);
    assert!(verrou(&banc.debuts.etat).manque.is_some());
    assert_eq!(banc.au_repos(1).await.last().unwrap(), "erase 1");
    // Lu, mais pas encore gardé.
    banc.demander(2, &corps("y", "Le 24.", "Bonjour"), true).await;
    let nom = verrou(&banc.debuts.etat).manque.clone().unwrap().nom;
    verrou(&banc.debuts.etat).places.insert(3, Contenu::Debut(nom));
    verrou(&banc.faux.places).insert(3, vec![1]);
    assert_eq!(banc.au_repos(3).await, ["save 3", "erase 3"]);
}

#[tokio::test]
async fn les_consignes_de_l_utilisateur_ne_restent_que_s_il_garde_ses_conversations() {
    let dossier = tempfile::tempdir().unwrap();
    let banc = Banc::new(dossier.path(), true, false).await;
    let demande = corps("x", "Je m'appelle Camille.", "Bonjour");
    banc.demander(0, &demande, false).await;
    assert_eq!(banc.au_repos(1).await, RIEN);
    banc.demander(2, &demande, true).await;
    assert_eq!(banc.au_repos(1).await, LU);
    assert_eq!(banc.demander(3, &demande, true).await, ["restore 3"]);
    assert!(!dossier.path().join(DEMANDE).exists(), "rien d'elles ailleurs");
    let fichiers = banc.debuts.fichiers();
    assert!(
        fichiers.len() == 1 && fichiers[0].starts_with(CONSIGNES),
        "{fichiers:?}"
    );
    banc.debuts.oublier_les_consignes();
    assert_eq!(std::fs::read_dir(dossier.path()).unwrap().count(), 0);
    assert_eq!(banc.demander(4, &demande, true).await, RIEN);
}

#[tokio::test]
async fn abime_refuse_ou_sans_place_tout_est_relu_sans_un_mot() {
    let dossier = tempfile::tempdir().unwrap();
    let demande = corps("x", "Le 24.", "Bonjour");
    // Le disque est presque plein : rien n'y est écrit.
    let plein = |_: &Path| {
        Ok(Place {
            libre: 55_000,
            totale: 1_000_000,
        })
    };
    let banc = Banc::sur_ce_disque(plein, dossier.path(), false, false).await;
    banc.demander(0, &demande, true).await;
    assert_eq!(banc.au_repos(1).await, ["lit 1"]);
    let banc = Banc::new(dossier.path(), false, false).await;
    banc.demander(0, &demande, true).await;
    banc.au_repos(1).await;
    let fichier = dossier.path().join(&banc.debuts.fichiers()[0]);
    // Le moteur n'en veut pas : il part.
    let refuse = Banc::new(dossier.path(), false, true).await;
    assert_eq!(refuse.demander(0, &demande, true).await, ["restore 0"]);
    assert!(!fichier.exists());
    refuse.au_repos(1).await;
    // Un octet a changé : llama.cpp l'accepterait.
    let mut octets = std::fs::read(&fichier).unwrap();
    octets[100] ^= 1;
    std::fs::write(&fichier, octets).unwrap();
    let banc = Banc::new(dossier.path(), false, false).await;
    assert_eq!(banc.demander(0, &demande, true).await, RIEN);
    assert!(!fichier.exists());
}

#[tokio::test]
async fn trois_au_plus_et_le_plus_ancien_part() {
    let dossier = tempfile::tempdir().unwrap();
    let banc = Banc::new(dossier.path(), false, false).await;
    let mut vus = BTreeSet::new();
    for (rang, outil) in ["a", "b", "c", "d"].into_iter().enumerate() {
        let rang = u16::try_from(rang).unwrap();
        assert_eq!(banc.demander(2 * rang, &corps(outil, "", "Bonjour"), true).await, RIEN);
        banc.debuts.lire(&banc.porte, 2 * rang + 1, LENT, 1.0).await;
        for _ in 0..500 {
            vus.extend(banc.debuts.fichiers());
            if vus.len() > usize::from(rang) && banc.debuts.fichiers().len() <= GARDES {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        banc.faits();
    }
    assert_eq!((vus.len(), banc.debuts.fichiers().len()), (4, GARDES));
    assert_eq!(banc.demander(20, &corps("a", "", "Bonjour"), true).await, RIEN, "parti");
    assert_eq!(
        banc.demander(21, &corps("d", "", "Bonjour"), true).await,
        ["restore 21"]
    );
    // Trop court pour que sa lecture se sente.
    let court = json!({ "messages": [{ "role": "user", "content": "Bonjour" }] });
    assert_eq!(banc.demander(22, &court, true).await, RIEN);
}
