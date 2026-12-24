//! Le tableau écrit pour l'utilisateur, prouvé par son contenu : aucun programme ne s'ouvre.

use moodix_core::chemins::Dossiers;
use moodix_store::lectures::csv;

use super::*;
use crate::{ChoixCoffre, Options, lancer};

#[tokio::test(flavor = "multi_thread")]
async fn le_tableau_a_ouvrir_suit_l_ordinateur_et_celui_du_modele_ne_change_pas() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
    let lance = lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap();
    let mut lecture = Lecture {
        conversation: uuid::Uuid::new_v4().to_string(),
        numero: 1,
        question: "Le total ?".into(),
        colonnes: vec!["total".into(), "nom".into()],
        dossier: "/w".into(),
        racine: Some("/w".into()),
        service: None,
        etat: Etape::Pause,
        raison: String::new(),
        ms: 0,
    };
    let mut fichier = Fichier::nouveau(0, "/w/été.txt".into(), None);
    fichier.etat = EtatFichier::Lu;
    fichier.valeurs = vec![json!(1284.5), json!("Zoé; Cie, 12.5")];
    let une = Une {
        etat: lance.etat.clone(),
        cle: (lecture.conversation.clone(), 1),
    };
    let (separateur, decimale) = moodix_machine::tableur::signes();
    let ici = Ecriture {
        separateur,
        decimale,
        a_l_utilisateur: true,
    };
    for question in ["Le total ?", "Le nom ?"] {
        lecture.question = question.into();
        let lue = (lecture.clone(), vec![fichier.clone()]);
        let du_modele = std::fs::read(une.tableau(&lue, false).await.unwrap()).unwrap();
        assert_eq!(du_modele, csv(&lue.0, &lue.1, DU_MODELE).as_bytes());
        assert!(du_modele.starts_with("file,total,nom,not_found,note\nété.txt,1284.5,".as_bytes()));
        let a_ouvrir = une.tableau(&lue, true).await.unwrap();
        let ecrit = std::fs::read(&a_ouvrir).unwrap();
        assert_eq!(
            ecrit.strip_prefix(b"\xEF\xBB\xBF").unwrap(),
            csv(&lue.0, &lue.1, ici).as_bytes()
        );
        // Ouvert dans un tableur, qui empêche qu'on y écrive : « Ouvrir » le retrouve, tant qu'il est le même.
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt as _;
            let _tenu = std::fs::OpenOptions::new()
                .read(true)
                .share_mode(1)
                .open(&a_ouvrir)
                .unwrap();
            assert_eq!(une.tableau(&lue, true).await.unwrap(), a_ouvrir);
        }
    }
    lance.etat.arret.annuler();
    lance.fini.await.unwrap();
}
