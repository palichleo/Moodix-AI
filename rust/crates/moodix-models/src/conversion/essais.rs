//! La conversion avec un moteur d'essai : l'original intact, rien à moitié, rien de remplacé, la place d'abord.

use std::sync::atomic::{AtomicUsize, Ordering};

use moodix_core::disque::Place;

use super::*;

/// Un safetensors valide de `octets` octets de poids.
fn entier(octets: usize) -> Vec<u8> {
    let entete = format!(r#"{{"a.weight":{{"dtype":"I8","shape":[{octets}],"data_offsets":[0,{octets}]}}}}"#);
    let mut tout = (entete.len() as u64).to_le_bytes().to_vec();
    tout.extend(entete.as_bytes());
    tout.extend(vec![7u8; octets]);
    tout
}

struct Monde {
    dossier: tempfile::TempDir,
    dits: Arc<Mutex<Vec<Etat>>>,
}

impl Monde {
    fn new() -> Self {
        Monde {
            dossier: tempfile::tempdir().unwrap(),
            dits: Arc::default(),
        }
    }

    fn chemin(&self, nom: &str) -> PathBuf {
        self.dossier.path().join(nom)
    }

    fn piece(&self, nom: &str, octets: u64) -> Piece {
        let de = self.chemin(nom);
        fs::write(&de, format!("original {nom}")).unwrap();
        Piece {
            vers: cible(&de),
            de,
            octets,
        }
    }

    fn conversions(&self, libre: u64, convertir: Arc<Convertisseur>) -> Conversions {
        let dits = self.dits.clone();
        let place = move |_: &Path| {
            Ok(Place {
                libre,
                totale: u64::MAX,
            })
        };
        Conversions::new(
            convertir,
            Arc::new(place),
            self.chemin("conversion.json"),
            move |etat| {
                dits.lock().unwrap().push(etat.clone());
            },
        )
    }

    /// Les fichiers du dossier, par leur nom.
    fn fichiers(&self) -> Vec<String> {
        let mut noms: Vec<String> = fs::read_dir(self.dossier.path())
            .unwrap()
            .map(|entree| entree.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        noms.sort();
        noms
    }
}

const GRAND: u64 = 1 << 50;

/// Comme le moteur : `<sortie>.part`, puis son nom.
fn ecrit(octets: usize) -> Arc<Convertisseur> {
    Arc::new(move |_, sortie, _| {
        Box::pin(async move {
            let part = avec_suffixe(&sortie, ".part");
            fs::write(&part, entier(octets)).unwrap();
            fs::rename(part, sortie).unwrap();
            Ok(())
        })
    })
}

/// Commence à écrire, puis attend qu'on l'arrête, comme le moteur tué au milieu.
fn sans_fin() -> Arc<Convertisseur> {
    Arc::new(|_, sortie, annulation| {
        Box::pin(async move {
            fs::write(avec_suffixe(&sortie, ".part"), [1; 40]).unwrap();
            annulation.annulee().await;
            Err(Probleme::new(Code::OperationAnnulee))
        })
    })
}

#[tokio::test]
async fn un_modele_en_deux_fichiers_est_ecrit_a_cote_ses_originaux_intacts() {
    let m = Monde::new();
    let conversions = m.conversions(GRAND, ecrit(100));
    let pieces = vec![m.piece("haut-Q4_K.gguf", 100), m.piece("bas-Q4_K.gguf", 100)];
    let commencee = conversions.commencer("w", pieces, 0).unwrap();
    assert_eq!((commencee.state, commencee.total), (EtatTache::Running, 200));
    conversions.attendre().await;
    let finie = conversions.etat();
    assert_eq!(
        (finie.state, finie.written, finie.error.as_str()),
        (EtatTache::Done, 200, "")
    );
    assert_eq!(
        m.fichiers(),
        [
            "bas-Q4_K-int8.safetensors",
            "bas-Q4_K.gguf",
            "haut-Q4_K-int8.safetensors",
            "haut-Q4_K.gguf"
        ]
    );
    assert_eq!(
        fs::read(m.chemin("haut-Q4_K.gguf")).unwrap(),
        b"original haut-Q4_K.gguf"
    );
    assert_eq!(m.dits.lock().unwrap().last(), Some(&finie), "la fin est dite");
}

#[tokio::test]
async fn la_place_un_fichier_deja_la_et_une_seconde_conversion_se_disent_avant_d_ecrire() {
    let m = Monde::new();
    let piece = m.piece("a.gguf", 1000);
    let code = |c: &Conversions, reserve| c.commencer("w", vec![piece.clone()], reserve).unwrap_err().code;
    assert_eq!(code(&m.conversions(MARGE + 999, ecrit(1000)), 0), Code::ConversionPlace);
    // Un téléchargement en cours a encore à écrire sur ce disque.
    assert_eq!(
        code(&m.conversions(MARGE + 1000, ecrit(1000)), 1),
        Code::ConversionPlace
    );
    assert_eq!(m.fichiers(), ["a.gguf"]);

    let conversions = m.conversions(MARGE + 1000, sans_fin());
    assert_eq!(
        conversions.commencer("w", Vec::new(), 0).unwrap_err().code,
        Code::ConversionInutile
    );
    conversions.commencer("w", vec![piece.clone()], 0).unwrap();
    assert_eq!(code(&conversions, 0), Code::ConversionEnCours);
    conversions.arreter();
    conversions.attendre().await;

    fs::write(&piece.vers, b"celui de l'utilisateur").unwrap();
    assert_eq!(code(&conversions, 0), Code::ConversionDejaFaite);
    assert_eq!(fs::read(&piece.vers).unwrap(), b"celui de l'utilisateur");
}

#[tokio::test]
async fn arretee_elle_dit_ou_elle_en_etait_et_ne_laisse_rien() {
    let m = Monde::new();
    let conversions = m.conversions(GRAND, sans_fin());
    conversions.commencer("w", vec![m.piece("a.gguf", 100)], 0).unwrap();
    for _ in 0..200 {
        if conversions.etat().written == 40 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(conversions.etat().written, 40, "l'avancement est ce qui est écrit");
    conversions.arreter();
    conversions.attendre().await;
    assert_eq!(conversions.etat().state, EtatTache::Cancelled);
    assert_eq!(m.fichiers(), ["a.gguf"]);
}

#[tokio::test]
async fn ratee_au_second_fichier_le_premier_n_est_pas_pose_et_la_raison_est_dite() {
    for (dit, attendu) in [
        ("Ce fichier ne se convertit pas.", "Ce fichier ne se convertit pas."),
        (
            "Traceback (most recent call last): …",
            "b.gguf n’a pas pu être converti.",
        ),
    ] {
        let m = Monde::new();
        let fois = AtomicUsize::new(0);
        let bon = ecrit(100);
        let conversions = m.conversions(
            GRAND,
            Arc::new(move |source, sortie, annulation| {
                if fois.fetch_add(1, Ordering::SeqCst) == 0 {
                    return bon(source, sortie, annulation);
                }
                Box::pin(async move { Err(Probleme::new(Code::PythonDit).avec("message", dit)) })
            }),
        );
        let pieces = vec![m.piece("a.gguf", 100), m.piece("b.gguf", 100)];
        conversions.commencer("w", pieces, 0).unwrap();
        conversions.attendre().await;
        let etat = conversions.etat();
        assert_eq!((etat.state, etat.error.as_str()), (EtatTache::Error, attendu));
        assert_eq!(m.fichiers(), ["a.gguf", "b.gguf"]);
    }
}

#[tokio::test]
async fn un_fichier_trop_court_n_est_jamais_pose() {
    let m = Monde::new();
    let conversions = m.conversions(GRAND, ecrit(10));
    conversions.commencer("w", vec![m.piece("a.gguf", 5000)], 0).unwrap();
    conversions.attendre().await;
    assert_eq!(conversions.etat().state, EtatTache::Error);
    assert_eq!(m.fichiers(), ["a.gguf"]);
}

#[test]
fn moodix_coupe_au_milieu_le_lancement_suivant_efface_ce_qu_elle_avait_commence() {
    let m = Monde::new();
    let piece = m.piece("a.gguf", 100);
    for chemin in en_cours(&piece.vers) {
        fs::write(chemin, b"commence").unwrap();
    }
    fs::write(m.chemin("autre.safetensors"), b"a lui").unwrap();
    fs::write(
        m.chemin("conversion.json"),
        serde_json::to_vec(&vec![&piece.vers]).unwrap(),
    )
    .unwrap();
    m.conversions(GRAND, ecrit(1)).nettoyer();
    assert_eq!(m.fichiers(), ["a.gguf", "autre.safetensors"]);
}
