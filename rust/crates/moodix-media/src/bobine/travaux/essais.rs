//! Repris de tests/reel-export.mjs : les fichiers d'une bobine faits d'eux-mêmes, avec un faux monde (les prises, et
//! une écriture qui note ce qu'on lui demande et écrit un petit fichier qui le dit).

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

use moodix_essais::{AU_PLUS, attendre_que};

use super::*;
use crate::bobine::Source;

const C: &str = "11111111-1111-4111-8111-111111111111";
const DOSSIER: &str = "Le renard en hiver";

fn id(n: u64) -> String {
    format!("{n:08}-0000-4000-8000-000000000000")
}
fn bobine_id() -> String {
    id(900)
}
fn prise(n: u64) -> Value {
    json!({ "conversationId": C, "runId": id(n), "output": 0 })
}
fn video(plan: u64, n: u64) -> Value {
    json!({ "id": id(plan), "source": prise(n), "kind": "video", "from": 0, "to": 4, "frame": "fit" })
}
fn image(plan: u64, n: u64) -> Value {
    json!({ "id": id(plan), "source": prise(n), "kind": "image", "from": 0, "to": 2, "frame": "fit" })
}
fn musique(son: u64, n: u64) -> Value {
    json!({ "id": id(son), "source": prise(n), "track": "music", "at": 0, "from": 0, "to": 2 })
}
fn bobine(plans: Vec<Value>, sons: Vec<Value>) -> Value {
    json!({ "id": bobine_id(), "name": DOSSIER, "width": 1344, "height": 768, "fps": 24, "plans": plans, "sounds": sons })
}

/// Ce que l'écriture a reçu.
#[derive(Debug, Clone, PartialEq)]
enum Recu {
    Film {
        prises: Vec<u64>,
        filigrane: Option<&'static str>,
        fins: Vec<f64>,
    },
    Son {
        prise: u64,
        de: f64,
        longueur: f64,
        volume: f64,
    },
}

#[derive(Default)]
struct Interieur {
    sorties: PathBuf,
    bobines: Mutex<HashMap<String, Value>>,
    disparues: Mutex<HashSet<String>>,
    marquees: Mutex<HashSet<String>>,
    recus: Mutex<Vec<Recu>>,
    filigrane: Mutex<Option<Filigrane>>,
    occupe: AtomicBool,
    retenir: AtomicBool,
}

#[derive(Clone)]
struct Faux(Arc<Interieur>);

fn numero(chemin: &Path) -> u64 {
    chemin.file_stem().unwrap().to_string_lossy()[..8].parse().unwrap()
}

impl Faux {
    fn recus(&self) -> Vec<Recu> {
        self.0.recus.lock().unwrap().clone()
    }
    fn oublier(&self) {
        self.0.recus.lock().unwrap().clear();
    }
    fn prises_des_films(&self) -> Vec<Vec<u64>> {
        self.recus()
            .into_iter()
            .filter_map(|recu| match recu {
                Recu::Film { prises, .. } => Some(prises),
                Recu::Son { .. } => None,
            })
            .collect()
    }
}

impl Descriptions for Faux {
    async fn decrire(&self, source: &Source, etiquette: &str) -> Result<(Option<u64>, bool), Probleme> {
        let Source::Prise { creation, .. } = source else {
            unreachable!()
        };
        if self.0.disparues.lock().unwrap().contains(creation) {
            return Err(Probleme::new(Code::BobinePriseDisparue).avec("etiquette", etiquette));
        }
        Ok((
            Some(creation[..8].parse().unwrap()),
            self.0.marquees.lock().unwrap().contains(creation),
        ))
    }
}

impl Fichiers for Faux {
    async fn fichier(&self, source: &Source, etiquette: &str) -> Result<(PathBuf, bool), Probleme> {
        match source {
            Source::Importe { fichier } => Ok((self.0.sorties.join("sons").join(fichier), false)),
            Source::Prise { creation, .. } => {
                if self.0.disparues.lock().unwrap().contains(creation) {
                    return Err(Probleme::new(Code::BobinePriseDisparue).avec("etiquette", etiquette));
                }
                let marquee = self.0.marquees.lock().unwrap().contains(creation);
                Ok((self.0.sorties.join("video").join(format!("{creation}.mp4")), marquee))
            }
        }
    }
}

impl Ecriture for Faux {
    async fn pret(&self) -> Result<(), Probleme> {
        Ok(())
    }
    async fn film(
        &self,
        demande: &crate::assemblage::Demande,
        sortie: &Path,
        annulation: &Annulation,
    ) -> Result<(), Probleme> {
        self.0.recus.lock().unwrap().push(Recu::Film {
            prises: demande.plans.iter().map(|plan| numero(&plan.chemin)).collect(),
            filigrane: demande.filigrane.map(Filigrane::nom),
            fins: demande.plans.iter().map(|plan| plan.jusqua).collect(),
        });
        if self.0.retenir.load(Ordering::SeqCst) {
            annulation.annulee().await;
            return Err(Probleme::new(Code::TravailArrete));
        }
        assert!(!sortie.exists(), "rien n'est écrit par-dessus");
        let dit = json!({ "takes": demande.plans.iter().map(|plan| numero(&plan.chemin)).collect::<Vec<_>>(),
            "watermark": demande.filigrane.map(Filigrane::nom) });
        fs::write(sortie, dit.to_string()).unwrap();
        Ok(())
    }
    async fn son(
        &self,
        chemin: &Path,
        de: f64,
        longueur: f64,
        volume: f64,
        sortie: &Path,
        _: &Annulation,
    ) -> Result<(), Probleme> {
        self.0.recus.lock().unwrap().push(Recu::Son {
            prise: numero(chemin),
            de,
            longueur,
            volume,
        });
        fs::write(sortie, b"son").unwrap();
        Ok(())
    }
}

impl Monde for Faux {
    type Descriptions = Faux;
    type Fichiers = Faux;
    type Ecriture = Faux;
    async fn bobine(&self, projet: &str, id: &str) -> Result<Option<Bobine>, Probleme> {
        Ok(self
            .0
            .bobines
            .lock()
            .unwrap()
            .get(&format!("{projet}/{id}"))
            .and_then(Bobine::depuis))
    }
    fn descriptions(&self, _: &str) -> Faux {
        self.clone()
    }
    fn fichiers(&self, _: &str) -> Faux {
        self.clone()
    }
    fn ecriture(&self) -> &Faux {
        self
    }
    fn filigrane(&self) -> Option<Filigrane> {
        *self.0.filigrane.lock().unwrap()
    }
    fn occupe(&self) -> bool {
        self.0.occupe.load(Ordering::SeqCst)
    }
}

struct Banc {
    _garde: tempfile::TempDir,
    sorties: PathBuf,
    faux: Faux,
    bobines: Arc<Bobines<Faux>>,
}

const DELAIS: Delais = Delais {
    attente: Duration::from_millis(40),
    regard: Duration::from_millis(20),
    lancement: Duration::from_millis(30),
};

fn banc_dans(garde: tempfile::TempDir) -> Banc {
    banc_aux_delais(garde, DELAIS)
}

fn banc_aux_delais(garde: tempfile::TempDir, delais: Delais) -> Banc {
    let sorties = garde.path().join("sorties");
    fs::create_dir_all(&sorties).unwrap();
    let faux = Faux(Arc::new(Interieur {
        sorties: sorties.clone(),
        ..Interieur::default()
    }));
    let bobines = Bobines::new(
        faux.clone(),
        sorties.clone(),
        Some(garde.path().join("reel-exports.json")),
        File::new(None),
        delais,
    );
    Banc {
        _garde: garde,
        sorties,
        faux,
        bobines,
    }
}

fn banc() -> Banc {
    banc_dans(tempfile::tempdir().unwrap())
}

impl Banc {
    async fn attendre_repos(&self) {
        attendre_que("les bobines au repos", async || {
            let etat = self.bobines.verrou();
            if !etat.tourne && etat.file.is_empty() && etat.bobines.values().all(|suivie| !suivie.attend_son_delai) {
                Ok(())
            } else {
                Err(format!("{etat:?}"))
            }
        })
        .await;
    }

    /// Les films demandés, une fois que ce sont `prises`.
    async fn attendre_les_films(&self, prises: &[Vec<u64>]) {
        attendre_que("les films demandés", async || {
            let demandes = self.faux.prises_des_films();
            if demandes == prises {
                Ok(())
            } else {
                Err(format!("{demandes:?}"))
            }
        })
        .await;
    }

    /// Un changement gardé : demandé, puis fait une fois les changements arrêtés.
    async fn changer(&self, bobine: Value) {
        self.faux
            .0
            .bobines
            .lock()
            .unwrap()
            .insert(format!("inbox/{}", bobine_id()), bobine);
        self.bobines.demander("inbox", &bobine_id());
        self.attendre_repos().await;
    }

    fn fichiers(&self) -> Vec<String> {
        let mut noms: Vec<String> = fs::read_dir(self.sorties.join("bobines").join(DOSSIER))
            .map(|entrees| {
                entrees
                    .flatten()
                    .map(|entree| entree.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        noms.sort();
        noms
    }

    fn contenu(&self, fichier: &str) -> Value {
        serde_json::from_slice(&fs::read(self.sorties.join("bobines").join(DOSSIER).join(fichier)).unwrap()).unwrap()
    }

    fn manifeste(&self) -> Manifeste {
        lire_manifeste(&self.contenu(MANIFESTE)).unwrap()
    }
}

fn film_mp4() -> String {
    format!("{DOSSIER}.mp4")
}

#[tokio::test]
async fn les_fichiers_suivent_ses_prises_chacune_seule_puis_la_bobine_entiere() {
    let banc = banc();
    banc.changer(bobine(vec![video(1, 12)], vec![])).await;
    assert_eq!(banc.fichiers(), [MANIFESTE, "Prise 12.mp4"]);
    assert_eq!(banc.faux.prises_des_films(), [vec![12]]);
    assert_eq!(
        banc.bobines.etat(&bobine_id()),
        json!({ "state": "idle", "takes": [{ "plan": id(1), "file": format!("bobines/{DOSSIER}/Prise 12.mp4") }], "assembly": null, "error": "" })
    );
    banc.faux.oublier();
    banc.changer(bobine(vec![video(1, 12), video(2, 13)], vec![])).await;
    assert_eq!(
        banc.fichiers(),
        [
            MANIFESTE.to_owned(),
            film_mp4(),
            "Prise 12.mp4".into(),
            "Prise 13.mp4".into()
        ]
    );
    assert_eq!(banc.faux.prises_des_films(), [vec![13], vec![12, 13]]);
    assert_eq!(banc.contenu(&film_mp4())["takes"], json!([12, 13]));
    banc.faux.oublier();
    banc.changer(bobine(vec![video(1, 12), video(2, 13), video(3, 15)], vec![]))
        .await;
    assert_eq!(banc.faux.prises_des_films(), [vec![15], vec![12, 13, 15]]);
    let etat = banc.bobines.etat(&bobine_id());
    assert_eq!(
        etat["assembly"],
        json!({ "file": format!("bobines/{DOSSIER}/{DOSSIER}.mp4"), "takes": [id(1), id(2), id(3)] })
    );
    assert!(!banc.sorties.join("bobines").join(EN_COURS).exists());
    let manifeste = banc.manifeste();
    assert_eq!(
        (
            manifeste.id.as_str(),
            manifeste.project.as_str(),
            manifeste.name.as_str()
        ),
        (bobine_id().as_str(), "inbox", DOSSIER)
    );
    // La même bobine gardée de nouveau : rien n'est fait.
    banc.faux.oublier();
    banc.changer(bobine(vec![video(1, 12), video(2, 13), video(3, 15)], vec![]))
        .await;
    assert!(banc.faux.recus().is_empty());
}

#[tokio::test]
async fn une_image_est_dans_l_assemblage_une_prise_a_creer_garde_celui_d_avant() {
    let banc = banc();
    banc.changer(bobine(vec![video(1, 12), image(2, 20)], vec![])).await;
    assert_eq!(
        banc.fichiers(),
        [MANIFESTE.to_owned(), film_mp4(), "Prise 12.mp4".into()]
    );
    assert_eq!(banc.faux.prises_des_films(), [vec![12], vec![12, 20]]);
    banc.faux.oublier();
    let a_faire = json!({ "id": id(3), "kind": "video", "todo": { "prompt": "Il se lève." }, "from": 0, "to": 3 });
    banc.changer(bobine(vec![video(1, 12), image(2, 20), a_faire], vec![]))
        .await;
    assert!(banc.faux.recus().is_empty());
    assert_eq!(banc.contenu(&film_mp4())["takes"], json!([12, 20]));
    banc.changer(bobine(vec![video(1, 12), image(2, 20), video(3, 14)], vec![]))
        .await;
    assert_eq!(banc.faux.prises_des_films(), [vec![14], vec![12, 20, 14]]);
}

#[tokio::test]
async fn un_son_qui_est_une_prise_a_son_fichier_un_son_apporte_est_dans_l_assemblage() {
    let banc = banc();
    let son =
        json!({ "id": id(50), "source": prise(16), "track": "music", "at": 1, "from": 0.5, "to": 3, "volume": 0.4 });
    let apporte = json!({ "id": id(51), "source": { "file": format!("{}.wav", id(60)) }, "track": "effects", "at": 0, "from": 0, "to": 2, "volume": 1 });
    banc.changer(bobine(vec![video(1, 12)], vec![son.clone(), apporte.clone()]))
        .await;
    assert_eq!(
        banc.fichiers(),
        [
            MANIFESTE.to_owned(),
            film_mp4(),
            "Prise 12.mp4".into(),
            "Prise 16.wav".into()
        ]
    );
    assert!(banc.faux.recus().contains(&Recu::Son {
        prise: 16,
        de: 0.5,
        longueur: 2.5,
        volume: 0.4
    }));
    // Un son déplacé : l'assemblage seul.
    banc.faux.oublier();
    let mut deplace = son.clone();
    deplace["at"] = json!(2);
    banc.changer(bobine(vec![video(1, 12)], vec![deplace, apporte])).await;
    assert_eq!(banc.faux.recus().len(), 1);
    assert!(matches!(banc.faux.recus()[0], Recu::Film { .. }));
    // Une bobine de sons seuls : leurs fichiers, pas d'assemblage.
    let autre = self::banc();
    autre.changer(bobine(vec![], vec![son, musique(52, 17)])).await;
    assert_eq!(autre.fichiers(), [MANIFESTE, "Prise 16.wav", "Prise 17.wav"]);
}

#[tokio::test]
async fn une_prise_retiree_garde_son_fichier_annuler_la_reprend_changee_elle_est_refaite() {
    let banc = banc();
    let trois = vec![video(1, 12), video(2, 13), video(3, 15)];
    banc.changer(bobine(trois.clone(), vec![])).await;
    banc.faux.oublier();
    banc.changer(bobine(vec![trois[0].clone(), trois[2].clone()], vec![]))
        .await;
    assert_eq!(banc.faux.prises_des_films(), [vec![12, 15]]);
    assert_eq!(banc.fichiers().len(), 5);
    let garde = banc.manifeste();
    assert_eq!(
        (
            garde
                .takes
                .iter()
                .map(|entree| entree.file.as_str())
                .collect::<Vec<_>>(),
            garde.kept.iter().map(|entree| entree.file.as_str()).collect::<Vec<_>>()
        ),
        (vec!["Prise 12.mp4", "Prise 15.mp4"], vec!["Prise 13.mp4"])
    );
    // « Annuler » : son fichier revient tel quel, seul l'assemblage est refait.
    banc.faux.oublier();
    banc.changer(bobine(trois.clone(), vec![])).await;
    assert_eq!(banc.faux.prises_des_films(), [vec![12, 13, 15]]);
    assert!(banc.manifeste().kept.is_empty());
    // Raccourcie : refaite à sa place, sous son nom.
    banc.faux.oublier();
    let mut courte = trois[0].clone();
    courte["to"] = json!(3);
    banc.changer(bobine(vec![courte.clone(), trois[1].clone(), trois[2].clone()], vec![]))
        .await;
    assert_eq!(banc.faux.prises_des_films(), [vec![12], vec![12, 13, 15]]);
    assert_eq!(banc.fichiers().len(), 5);
    // Deux parts d'une même prise : un fichier chacune.
    let mut seconde = video(4, 12);
    seconde["from"] = json!(5);
    seconde["to"] = json!(7);
    banc.changer(bobine(vec![courte.clone(), seconde], vec![])).await;
    let douze: Vec<String> = banc
        .fichiers()
        .into_iter()
        .filter(|nom| nom.starts_with("Prise 12"))
        .collect();
    assert_eq!(douze, ["Prise 12 (2).mp4", "Prise 12.mp4"]);
    // Sous deux choses : plus d'assemblage.
    banc.faux.oublier();
    banc.changer(bobine(vec![courte], vec![])).await;
    assert!(banc.faux.recus().is_empty());
    assert!(!banc.fichiers().contains(&film_mp4()));
    assert_eq!(banc.manifeste().assembly, None);
}

#[tokio::test]
async fn le_filigrane_sur_chaque_fichier_jamais_sur_une_prise_qui_en_porte_un() {
    let banc = banc();
    *banc.faux.0.filigrane.lock().unwrap() = Some(Filigrane::Eclipse);
    banc.faux.0.marquees.lock().unwrap().insert(id(13));
    banc.changer(bobine(vec![video(1, 12), video(2, 13)], vec![])).await;
    let recus = banc.faux.recus();
    assert!(recus.contains(&Recu::Film {
        prises: vec![12],
        filigrane: Some("eclipse"),
        fins: vec![4.0]
    }));
    assert!(recus.contains(&Recu::Film {
        prises: vec![13],
        filigrane: None,
        fins: vec![4.0]
    }));
    assert!(recus.contains(&Recu::Film {
        prises: vec![12, 13],
        filigrane: Some("eclipse"),
        fins: vec![4.0, 4.0]
    }));
    // Le filigrane changé : tout est refait, sauf la prise qui en porte un.
    banc.faux.oublier();
    *banc.faux.0.filigrane.lock().unwrap() = None;
    banc.changer(bobine(vec![video(1, 12), video(2, 13)], vec![])).await;
    assert_eq!(banc.faux.prises_des_films(), [vec![12], vec![12, 13]]);
}

#[tokio::test]
async fn une_prise_introuvable_est_dite_les_autres_fichiers_sont_faits() {
    let banc = banc();
    banc.faux.0.disparues.lock().unwrap().insert(id(13));
    banc.changer(bobine(vec![video(1, 12), video(2, 13)], vec![])).await;
    let etat = banc.bobines.etat(&bobine_id());
    assert_eq!(etat["state"], json!("failed"));
    assert!(
        etat["error"]
            .as_str()
            .unwrap()
            .ends_with(": cette prise n’existe plus.")
    );
    assert!(banc.fichiers().contains(&"Prise 12.mp4".to_owned()));
}

#[tokio::test]
async fn des_changements_proches_sont_faits_une_fois_sur_le_dernier() {
    // Assez long pour que les trois changements se suivent toujours de plus près.
    let attente = Duration::from_secs(3);
    let banc = banc_aux_delais(tempfile::tempdir().unwrap(), Delais { attente, ..DELAIS });
    for plans in [vec![video(1, 12)], vec![video(1, 12), video(2, 13)], vec![video(1, 14)]] {
        banc.faux
            .0
            .bobines
            .lock()
            .unwrap()
            .insert(format!("inbox/{}", bobine_id()), bobine(plans, vec![]));
        banc.bobines.demander("inbox", &bobine_id());
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    banc.attendre_repos().await;
    assert_eq!(banc.faux.prises_des_films(), [vec![14]]);
}

#[tokio::test]
async fn une_creation_d_abord_et_celle_qui_commence_arrete_les_fichiers() {
    let banc = banc();
    banc.faux.0.occupe.store(true, Ordering::SeqCst);
    banc.faux
        .0
        .bobines
        .lock()
        .unwrap()
        .insert(format!("inbox/{}", bobine_id()), bobine(vec![video(1, 12)], vec![]));
    banc.bobines.demander("inbox", &bobine_id());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(banc.faux.recus().is_empty(), "rien pendant une création");
    banc.faux.0.occupe.store(false, Ordering::SeqCst);
    banc.attendre_repos().await;
    assert_eq!(banc.fichiers(), [MANIFESTE, "Prise 12.mp4"]);
    // Retenu en écrivant ; une création commence : il s'arrête, puis reprend après elle.
    banc.faux.oublier();
    banc.faux.0.retenir.store(true, Ordering::SeqCst);
    banc.faux.0.bobines.lock().unwrap().insert(
        format!("inbox/{}", bobine_id()),
        bobine(vec![video(1, 12), video(2, 13)], vec![]),
    );
    banc.bobines.demander("inbox", &bobine_id());
    banc.attendre_les_films(&[vec![13]]).await;
    banc.faux.0.occupe.store(true, Ordering::SeqCst);
    attendre_que("les fichiers arrêtés", async || {
        let etat = banc.bobines.etat(&bobine_id());
        if etat["state"] == "waiting" { Ok(()) } else { Err(etat) }
    })
    .await;
    banc.faux.0.retenir.store(false, Ordering::SeqCst);
    banc.faux.0.occupe.store(false, Ordering::SeqCst);
    banc.attendre_repos().await;
    assert_eq!(banc.faux.prises_des_films(), [vec![13], vec![13], vec![12, 13]]);
    assert_eq!(banc.bobines.etat(&bobine_id())["state"], json!("idle"));
}

#[tokio::test]
async fn l_application_qui_se_ferme_arrete_le_fichier_en_cours_et_le_prochain_lancement_le_refait() {
    let garde = tempfile::tempdir().unwrap();
    let chemin = garde.path().to_path_buf();
    let banc = banc_dans(garde);
    banc.faux.0.retenir.store(true, Ordering::SeqCst);
    banc.faux
        .0
        .bobines
        .lock()
        .unwrap()
        .insert(format!("inbox/{}", bobine_id()), bobine(vec![video(1, 12)], vec![]));
    banc.bobines.demander("inbox", &bobine_id());
    banc.attendre_les_films(&[vec![12]]).await;
    tokio::time::timeout(AU_PLUS, banc.bobines.fermer()).await.unwrap();
    assert!(
        !banc.sorties.join("bobines").join(EN_COURS).exists(),
        "ses fichiers provisoires partent"
    );
    let attente: Value = serde_json::from_slice(&fs::read(chemin.join("reel-exports.json")).unwrap()).unwrap();
    assert_eq!(attente["pending"][bobine_id()], json!("inbox"));
    // Le lancement suivant : ce qu'un arrêt a laissé part, la bobine en attente est faite.
    fs::create_dir_all(banc.sorties.join("bobines").join(EN_COURS)).unwrap();
    fs::write(banc.sorties.join("bobines").join(EN_COURS).join("101.mp4"), b"x").unwrap();
    let suivant = Bobines::new(
        banc.faux.clone(),
        banc.sorties.clone(),
        Some(chemin.join("reel-exports.json")),
        File::new(None),
        DELAIS,
    );
    banc.faux.0.retenir.store(false, Ordering::SeqCst);
    suivant.demarrer();
    assert!(!banc.sorties.join("bobines").join(EN_COURS).exists());
    attendre_que("la bobine en attente faite", async || {
        let attente = fs::read(chemin.join("reel-exports.json")).unwrap_or_default();
        let attente: Value = serde_json::from_slice(&attente).unwrap_or_default();
        if attente["pending"] == json!({}) {
            Ok(())
        } else {
            Err(attente)
        }
    })
    .await;
    assert!(banc.sorties.join("bobines").join(DOSSIER).join("Prise 12.mp4").exists());
}

#[tokio::test]
async fn le_dossier_d_une_bobine_le_suivant_libre_et_renomme_avec_elle() {
    let banc = banc();
    // Un dossier de l'utilisateur au même nom : jamais le sien.
    fs::create_dir_all(banc.sorties.join("bobines").join(DOSSIER)).unwrap();
    banc.changer(bobine(vec![video(1, 12)], vec![])).await;
    assert!(
        banc.sorties
            .join("bobines")
            .join(format!("{DOSSIER} 2"))
            .join("Prise 12.mp4")
            .exists()
    );
    assert!(
        fs::read_dir(banc.sorties.join("bobines").join(DOSSIER))
            .unwrap()
            .next()
            .is_none()
    );
    // Renommée : son dossier aussi.
    let mut renommee = bobine(vec![video(1, 12)], vec![]);
    renommee["name"] = json!("L’hiver");
    banc.changer(renommee).await;
    assert!(
        banc.sorties
            .join("bobines")
            .join("L’hiver")
            .join("Prise 12.mp4")
            .exists()
    );
    assert!(!banc.sorties.join("bobines").join(format!("{DOSSIER} 2")).exists());
}

/// Moodix coupé net pendant un export : le lancement suivant efface ce qui s'écrivait, et rien d'autre.
#[tokio::test]
async fn un_arret_brutal_ne_laisse_rien_au_lancement_suivant() {
    let banc = banc();
    let video = banc.sorties.join("video");
    let en_cours = banc.sorties.join("bobines").join(EN_COURS);
    fs::create_dir_all(&video).unwrap();
    fs::create_dir_all(en_cours.join("à moitié")).unwrap();
    let coupe = ".film.mp4.0123456789abcdef0123456789abcdef.tmp.mp4";
    for fichier in [
        en_cours.join("100.mp4"),
        en_cours.join("à moitié").join("01.mp4"),
        video.join(coupe),
        video.join("film.mp4"),
        video.join("le mien.tmp.mp4"),
    ] {
        fs::write(fichier, b"x").unwrap();
    }
    banc.bobines.demarrer();
    assert!(!en_cours.exists());
    let mut restes: Vec<_> = fs::read_dir(&video)
        .unwrap()
        .map(|entree| entree.unwrap().file_name().into_string().unwrap())
        .collect();
    restes.sort();
    assert_eq!(restes, ["film.mp4", "le mien.tmp.mp4"]);
}

#[tokio::test]
async fn un_fichier_par_prise_dans_un_dossier_neuf() {
    let banc = banc();
    let valeur = bobine(
        vec![
            video(1, 12),
            json!({ "id": id(2), "kind": "video", "todo": {}, "from": 0, "to": 3 }),
            video(3, 15),
        ],
        vec![musique(50, 16)],
    );
    let lue = Bobine::depuis(&valeur).unwrap();
    let annulation = Annulation::new();
    let (dossier, fichiers) =
        crate::bobine::export::exporter_prises(&lue, &banc.sorties, &banc.faux, &banc.faux, None, &annulation)
            .await
            .unwrap();
    assert_eq!(
        (dossier.as_str(), fichiers.clone()),
        (
            format!("bobines/{DOSSIER}").as_str(),
            vec!["01.mp4".to_owned(), "02.mp4".to_owned()]
        )
    );
    assert_eq!(banc.faux.prises_des_films(), [vec![12], vec![15]]);
    let racine = banc.sorties.join("bobines");
    assert!(racine.join(DOSSIER).join("02.mp4").is_file());
    assert!(!racine.join(EN_COURS).exists(), "rien de laissé à côté");
    // Un dossier déjà là n'est jamais écrit : le suivant.
    let (dossier, _) =
        crate::bobine::export::exporter_prises(&lue, &banc.sorties, &banc.faux, &banc.faux, None, &annulation)
            .await
            .unwrap();
    assert_eq!(dossier, format!("bobines/{DOSSIER} 2"));
    // Une prise disparue : refusé avant d'écrire quoi que ce soit.
    banc.faux.0.disparues.lock().unwrap().insert(id(15));
    banc.faux.oublier();
    let refus = crate::bobine::export::exporter_prises(&lue, &banc.sorties, &banc.faux, &banc.faux, None, &annulation)
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::BobinePriseDisparue);
    assert!(banc.faux.recus().is_empty());
    assert!(!banc.sorties.join("bobines").join(format!("{DOSSIER} 3")).exists());
}
