use std::time::Duration;

use moodix_core::coffre::ChoixCoffre;
use moodix_store::reglages::{self, Cle};
use serde_json::json;

use super::*;
use crate::essais_communs::{choix, faux_paquet};
use crate::source::SourcePaquet;

async fn jusqu_a_la_fin(parcours: &Parcours) -> Vue {
    for _ in 0..200 {
        let vue = parcours.vue();
        if vue.fini {
            return vue;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("l'installation ne finit pas");
}

/// Un fichier qui commence comme un GGUF.
fn gguf(chemin: &std::path::Path) {
    std::fs::create_dir_all(chemin.parent().unwrap()).unwrap();
    std::fs::write(chemin, [b"GGUF".as_slice(), &[3, 0, 0, 0], &[0; 16]].concat()).unwrap();
}

#[tokio::test]
async fn le_modele_choisi_pendant_l_installation_est_pris_et_le_journal_dit_les_fichiers() {
    let ici = tempfile::tempdir().unwrap();
    let choix = choix(&ici.path().join("racine"));
    let paquet = faux_paquet(ici.path(), "0.7.0");
    let fichier = ici.path().join("Modèles").join("essai-Q4_K_M.gguf");
    gguf(&fichier);
    let parcours = Parcours::avec_coffre(
        choix.clone(),
        Provenance::Locale(SourcePaquet::Fichier(paquet)),
        Box::new(|| {}),
        ChoixCoffre::Memoire,
    );
    parcours.lancer();
    parcours.choisir_modele(
        ModeleVoulu::Fichier {
            modele: fichier.clone(),
            projecteur: None,
        },
        None,
    );
    let vue = jusqu_a_la_fin(&parcours).await;
    assert!(vue.programme);
    assert_eq!(vue.pourcent, 100);
    assert!(
        vue.journal
            .iter()
            .any(|l| l.starts_with("Extraction : ") && l.ends_with("index.html"))
    );
    let moodix = parcours.moodix().await.unwrap();
    let config = reglages::lire(&moodix.base, Cle::Config).await.unwrap().unwrap();
    assert_eq!(config["modelPath"], fichier.to_string_lossy().as_ref());
    // Une installation neuve donne une mémoire entière au modèle : vide, la page de ses réglages ne s'ouvrait pas.
    assert_eq!(
        (&config["contextSize"], &config["maxOutputTokens"], &config["gpuLayers"]),
        (&json!(32768), &json!(4096), &json!(999))
    );
    // Choisi une fois tout fini, un autre se prend seul.
    let autre = ici.path().join("Modèles").join("autre.gguf");
    gguf(&autre);
    parcours.choisir_modele(
        ModeleVoulu::Fichier {
            modele: autre.clone(),
            projecteur: None,
        },
        None,
    );
    tokio::time::sleep(Duration::from_millis(100)).await;
    jusqu_a_la_fin(&parcours).await;
    let config = reglages::lire(&moodix.base, Cle::Config).await.unwrap().unwrap();
    assert_eq!(config["modelPath"], autre.to_string_lossy().as_ref());
    drop(moodix);
    let restes = parcours.annuler().await;
    assert!(restes.is_empty(), "{restes:?}");
}

#[tokio::test]
async fn annulee_une_installation_neuve_ne_laisse_rien() {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("racine");
    let choix = choix(&racine);
    let paquet = faux_paquet(ici.path(), "0.7.0");
    let parcours = Parcours::avec_coffre(
        choix.clone(),
        Provenance::Locale(SourcePaquet::Fichier(paquet)),
        Box::new(|| {}),
        ChoixCoffre::Memoire,
    );
    parcours.lancer();
    jusqu_a_la_fin(&parcours).await;
    parcours.moodix().await.unwrap();
    assert!(choix.emplacements.programme.join(disposition::INSTALLATION).is_file());
    let restes = parcours.annuler().await;
    assert!(restes.is_empty(), "{restes:?}");
    assert!(parcours.vue().annulee);
    for dossier in [&choix.emplacements.programme, &choix.emplacements.donnees] {
        assert!(!dossier.exists(), "{} reste", dossier.display());
    }
    assert!(!choix.emplacements.configuration.join("dossiers.json").exists());
}

#[test]
fn la_place_s_additionne_par_disque() {
    let ici = tempfile::tempdir().unwrap();
    let mut choix = choix(&ici.path().join("racine"));
    choix.dictee = true;
    choix.moteurs = true;
    let disques = place(&choix, 100, 5);
    assert_eq!(disques.len(), 1);
    assert_eq!(disques[0].1, 100 + PLACE_LLAMA + PLACE_FFMPEG + 5 + POIDS_DICTEE);
    choix.dictee = false;
    assert_eq!(place(&choix, 100, 5)[0].1, 100 + PLACE_LLAMA + PLACE_FFMPEG + 5);
}
