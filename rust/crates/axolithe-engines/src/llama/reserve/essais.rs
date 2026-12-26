//! La réserve devant un faux moteur, qui tient des places et range comme llama.cpp.

use axolithe_models::placement::{GIO, MIO, Memoire};
use axum::extract::{Path, State};
use axum::routing::{get, post};
use serde_json::{Value, json};

use super::*;

/// Les jetons de chaque place, si elle répond, et ce qui lui a été demandé.
#[derive(Default)]
struct Moteur {
    places: Mutex<Vec<(u64, bool)>>,
    recu: Mutex<Vec<String>>,
}

impl Moteur {
    fn poser(&self, place: usize, jetons: u64, travaille: bool) {
        self.places.lock().unwrap()[place] = (jetons, travaille);
    }

    fn recu(&self) -> Vec<String> {
        std::mem::take(&mut self.recu.lock().unwrap())
    }
}

async fn ouvrir(places: &[u64]) -> (Arc<Moteur>, Porte) {
    let moteur = Arc::new(Moteur::default());
    *moteur.places.lock().unwrap() = places.iter().map(|jetons| (*jetons, false)).collect();
    let voir = |State(moteur): State<Arc<Moteur>>| async move {
        let places = moteur.places.lock().unwrap().clone();
        let places = places
            .iter()
            .map(|(jetons, travaille)| json!({ "is_processing": travaille, "n_prompt_tokens": jetons }));
        axum::Json(places.collect::<Vec<Value>>())
    };
    let ranger = |State(moteur): State<Arc<Moteur>>, axum::Json(demande): axum::Json<Value>| async move {
        let place = demande["id_slot"].as_u64().unwrap();
        assert_eq!(
            (&demande["n_predict"], demande["prompt"].as_array().unwrap().len()),
            (&json!(0), 1)
        );
        moteur.poser(place as usize, 1, false);
        moteur.recu.lock().unwrap().push(format!("ranger {place}"));
        axum::Json(json!({}))
    };
    let effacer = |State(moteur): State<Arc<Moteur>>, Path(place): Path<usize>| async move {
        moteur.poser(place, 0, false);
        moteur.recu.lock().unwrap().push(format!("effacer {place}"));
        axum::Json(json!({}))
    };
    let routes = axum::Router::new()
        .route("/slots", get(voir))
        .route("/completion", post(ranger))
        .route("/slots/{place}", post(effacer))
        .with_state(moteur.clone());
    let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = ecoute.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(ecoute, routes).await });
    let porte = Porte {
        client: axolithe_net::client_local().unwrap(),
        port,
        cle: String::new(),
    };
    (moteur, porte)
}

/// En 16 bits.
const GLIMMER: Poids = Poids {
    par_jeton: 13_312.0,
    fixe: 100.0 * MIO,
};

/// Un ordinateur de 32 Gio, dont `libre` Gio de mémoire vive.
fn reserve(libre: f64) -> Arc<Reserve> {
    reserve_qui_garde(libre, Arc::new(AtomicU64::new(0)))
}

/// `gardes` : les Mio que le moteur garde en mémoire vive.
fn reserve_qui_garde(libre: f64, gardes: Arc<AtomicU64>) -> Arc<Reserve> {
    let ram = Memoire {
        totale: 32.0 * GIO,
        libre: libre * GIO,
    };
    let prise = move |_| Some((1_000 + gardes.load(Ordering::SeqCst)) << 20);
    let reserve = Reserve::new(Arc::new(move || ram), Arc::new(prise));
    reserve.ouvrir(Some(180_224), GLIMMER, Vive::new(ram, GLIMMER.de(131_072)));
    reserve.suivre(1);
    reserve
}

fn agent(place: u16, jetons: u64) -> Voulue {
    Voulue {
        place,
        qui: Some(u64::from(place)),
        rang: Rang::Agent,
        jetons,
    }
}

async fn part(reserve: &Arc<Reserve>, porte: &Porte, voulue: Voulue) -> Option<Depart> {
    let arret = Annulation::new();
    let partie = reserve.partir(porte, voulue, |_| {}, &arret);
    tokio::time::timeout(Duration::from_millis(400), partie)
        .await
        .ok()
        .flatten()
}

#[test]
fn la_memoire_vive_garde_sa_marge() {
    let ram = |totale: f64, libre: f64| Memoire {
        totale: totale * GIO,
        libre: libre * GIO,
    };
    // Une conversation entière de 2 Gio de plus pour le moteur, le temps d'un échange.
    for (ram, remplie, permise) in [
        (ram(32.0, 19.0), 15.0, 17.0),
        // La moitié au plus.
        (ram(32.0, 31.0), 16.0, 18.0),
        (ram(128.0, 100.0), 64.0, 66.0),
        (ram(128.0, 40.0), 24.0, 26.0),
        (ram(16.0, 6.0), 2.0, 4.0),
        // Rien de libre.
        (ram(16.0, 3.0), 1.0, 1.0),
    ] {
        let vive = Vive::new(ram, 2.0 * GIO);
        assert_eq!((vive.remplie / GIO, vive.permise / GIO), (remplie, permise));
        assert_eq!(f64::from(vive.en_mio()), permise * 1024.0);
    }
}

/// Trois agents de 80 000 jetons dans une réserve de deux : le troisième part dès qu'un des deux se repose, rangé.
#[tokio::test]
async fn un_agent_de_trop_attend_puis_un_autre_est_range() {
    let (moteur, porte) = ouvrir(&[0; 4]).await;
    let reserve = reserve(19.0);
    let un = part(&reserve, &porte, agent(1, 80_000)).await.unwrap();
    let deux = part(&reserve, &porte, agent(2, 80_000)).await.unwrap();
    moteur.poser(1, 80_000, true);
    moteur.poser(2, 80_000, true);
    assert!(
        part(&reserve, &porte, agent(3, 80_000)).await.is_none(),
        "personne ne se repose"
    );
    assert!(moteur.recu().is_empty());
    let attend = tokio::spawn({
        let (reserve, porte) = (reserve.clone(), porte.clone());
        async move {
            reserve
                .partir(&porte, agent(3, 80_000), |_| {}, &Annulation::new())
                .await
        }
    });
    tokio::time::sleep(Duration::from_millis(100)).await;
    moteur.poser(1, 80_000, false);
    drop(un);
    let trois = tokio::time::timeout(axolithe_essais::AU_PLUS, attend)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(!trois.revient);
    assert_eq!(moteur.recu(), ["ranger 1"]);
    drop((deux, trois));
    moteur.poser(2, 80_000, false);
    moteur.poser(3, 80_000, false);
    assert!(part(&reserve, &porte, agent(1, 85_000)).await.unwrap().revient);
    assert_eq!(moteur.recu(), ["ranger 2"]);
}

/// L'utilisateur arrive après un agent qui attend : il part avant lui.
#[tokio::test]
async fn l_utilisateur_part_avant_un_agent_qui_attend() {
    let (moteur, porte) = ouvrir(&[0; 4]).await;
    let reserve = reserve(19.0);
    let _un = part(&reserve, &porte, agent(1, 120_000)).await.unwrap();
    moteur.poser(1, 120_000, true);
    let arret = Annulation::new();
    let attend = tokio::spawn({
        let (reserve, porte, arret) = (reserve.clone(), porte.clone(), arret.clone());
        async move { reserve.partir(&porte, agent(2, 80_000), |_| {}, &arret).await.is_some() }
    });
    tokio::time::sleep(Duration::from_millis(100)).await;
    let lui = Voulue {
        rang: Rang::Utilisateur,
        ..agent(0, 20_000)
    };
    assert!(part(&reserve, &porte, lui).await.is_some());
    // L'agent arrêté ne retient plus personne.
    arret.annuler();
    assert!(!attend.await.unwrap());
    assert!(part(&reserve, &porte, agent(3, 20_000)).await.is_some());
}

/// Plus assez de mémoire vive pour ranger : l'agent attend, et personne n'est relu.
#[tokio::test]
async fn sans_memoire_vive_personne_n_est_chasse() {
    let (moteur, porte) = ouvrir(&[0; 4]).await;
    let reserve = reserve(4.5);
    for place in [1, 2] {
        drop(part(&reserve, &porte, agent(place, 80_000)).await.unwrap());
        moteur.poser(usize::from(place), 80_000, false);
    }
    assert!(part(&reserve, &porte, agent(3, 80_000)).await.is_none());
    assert!(moteur.recu().is_empty());
}

/// Et si tous attendent, aucun ne fera de place : la première efface l'autre tout de suite, au lieu de rester là.
#[tokio::test]
async fn quand_tous_attendent_une_part_aussitot() {
    let (moteur, porte) = ouvrir(&[0; 4]).await;
    let reserve = reserve(4.5);
    for place in [1, 2] {
        drop(part(&reserve, &porte, agent(place, 80_000)).await.unwrap());
        moteur.poser(usize::from(place), 80_000, false);
    }
    let elles = [1, 2].map(|place| {
        let (reserve, porte) = (reserve.clone(), porte.clone());
        async move { part(&reserve, &porte, agent(place, 120_000)).await }
    });
    let [une, deux] = futures_util::future::join_all(elles).await.try_into().ok().unwrap();
    assert!(une.is_some() && deux.is_none());
    assert_eq!(moteur.recu(), ["effacer 2"]);
}

/// La mémoire vive presque pleine : un agent qui commence laisse passer celui qui revient, même arrivé après lui, et rien de
/// rangé n'est jeté. De la place revient : il part.
#[tokio::test]
async fn qui_a_commence_passe_avant_qui_commence() {
    let (moteur, porte) = ouvrir(&[0; 4]).await;
    let gardes = Arc::new(AtomicU64::new(0));
    let reserve = reserve_qui_garde(19.0, gardes.clone());
    for place in [1, 2, 3] {
        drop(part(&reserve, &porte, agent(place, 80_000)).await.unwrap());
        moteur.poser(usize::from(place), 80_000, false);
    }
    assert_eq!(moteur.recu(), ["ranger 1"]);
    // 15 Gio au plus : plus une conversation n'y tient, sauf le temps d'un échange.
    gardes.store(14_800, Ordering::SeqCst);
    let nouveau = Voulue {
        qui: Some(9),
        ..agent(0, 80_000)
    };
    let attend = tokio::spawn({
        let (reserve, porte) = (reserve.clone(), porte.clone());
        async move { reserve.partir(&porte, nouveau, |_| {}, &Annulation::new()).await }
    });
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(moteur.recu().is_empty(), "il attend");
    let revenu = part(&reserve, &porte, agent(1, 85_000)).await.unwrap();
    assert!(revenu.revient);
    assert_eq!(moteur.recu(), ["ranger 2"]);
    moteur.poser(1, 85_000, false);
    drop(revenu);
    gardes.store(8_000, Ordering::SeqCst);
    let parti = tokio::time::timeout(axolithe_essais::AU_PLUS, attend)
        .await
        .unwrap()
        .unwrap();
    assert!(!parti.unwrap().revient);
}

/// Un sous-agent qui commence attend d'être accueilli tant que la mémoire vive ne tiendrait pas toutes les conversations ; un
/// autre rend son travail : il entre. Qui a commencé n'attend pas.
#[tokio::test]
async fn un_sous_agent_de_trop_n_est_pas_accueilli() {
    let (moteur, porte) = ouvrir(&[0; 4]).await;
    let gardes = Arc::new(AtomicU64::new(0));
    let reserve = reserve_qui_garde(19.0, gardes.clone());
    let accueillir = async |qui: u64| {
        let arret = Annulation::new();
        let accueil = reserve.accueillir(&porte, qui, &arret);
        tokio::time::timeout(Duration::from_millis(300), accueil).await.is_ok()
    };
    assert!(accueillir(9).await, "rien n'est encore lu");
    for place in [1, 2, 3] {
        drop(part(&reserve, &porte, agent(place, 80_000)).await.unwrap());
        moteur.poser(usize::from(place), 80_000, false);
    }
    assert!(accueillir(9).await);
    gardes.store(10_000, Ordering::SeqCst);
    assert!(!accueillir(9).await);
    assert!(accueillir(1).await && accueillir(2).await);
    moteur.recu();
    reserve.congedier(3);
    assert!(!accueillir(9).await, "ce que le moteur garde n'a pas encore bougé");
    assert_eq!(moteur.recu(), ["effacer 3"], "sa place est vidée aussitôt");
    gardes.store(4_000, Ordering::SeqCst);
    assert!(accueillir(9).await);
}

/// Une réponse partie avant que le modèle ne soit rouvert ne libère rien dans les nouveaux comptes.
#[tokio::test]
async fn une_reponse_d_avant_ne_touche_pas_aux_nouveaux_comptes() {
    let (_moteur, porte) = ouvrir(&[0; 4]).await;
    let reserve = reserve(19.0);
    let avant = part(&reserve, &porte, agent(1, 100_000)).await.unwrap();
    reserve.ouvrir(Some(180_224), Poids::default(), Vive::default());
    let _elle = part(&reserve, &porte, agent(1, 100_000)).await.unwrap();
    drop(avant);
    assert!(
        part(&reserve, &porte, agent(2, 100_000)).await.is_none(),
        "l'autre répond encore"
    );
    reserve.ouvrir(None, Poids::default(), Vive::default());
    assert!(!reserve.compte());
}
