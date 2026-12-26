//! Le tableau écrit pour l'utilisateur, prouvé par son contenu : aucun programme ne s'ouvre.

use axolithe_core::chemins::Dossiers;
use axolithe_store::lectures::csv;

use super::*;
use crate::{ChoixCoffre, Options, lancer};

#[tokio::test(flavor = "multi_thread")]
async fn le_tableau_a_ouvrir_suit_l_ordinateur_et_celui_du_modele_ne_change_pas() {
    let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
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
    let (separateur, decimale) = axolithe_machine::tableur::signes();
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

/// Neuf fichiers refusés ou lus, que `n` lecteurs finissent dans n'importe quel ordre : ceux qui sont dits illisibles, et si la
/// lecture s'est mise en pause.
fn juges(refuse: impl Fn(u32) -> bool, n: usize, graine: usize) -> (Vec<u32>, bool) {
    let (mut suite, mut dits, mut hasard) = (Suite::default(), Vec::new(), graine);
    let (mut suivants, mut en_cours) = (0..9, Vec::new());
    loop {
        while en_cours.len() < n
            && let Some(rang) = suivants.next()
        {
            suite.0.insert(rang, Rendu::EnCours);
            en_cours.push(rang);
        }
        if en_cours.is_empty() {
            return (dits, false);
        }
        hasard = hasard * 31 + 7;
        let rang = en_cours.remove(hasard % en_cours.len());
        let rendu = if refuse(rang) {
            let un = ALire {
                fichier: Fichier::nouveau(rang, String::new(), None),
                texte: None,
                avant: None,
                lu: Vec::new(),
                pannes: 0,
                panne: None,
            };
            Rendu::Refuse(Some(Box::new(un)))
        } else {
            Rendu::Lu
        };
        suite.0.insert(rang, rendu);
        let (surs, pause) = suite.juger();
        dits.extend(surs.iter().map(|un| un.fichier.rang));
        dits.sort_unstable();
        if pause.is_some() {
            return (dits, true);
        }
    }
}

/// À plusieurs lecteurs comme à un : la pause vient quand trois fichiers qui se suivent sont refusés, jamais pour trois refus
/// séparés par un fichier lu, même fini après eux ; sinon chaque refusé est dit, une fois.
#[test]
fn les_refus_de_suite_se_comptent_dans_l_ordre_des_fichiers() {
    for motif in 0..1u32 << 9 {
        let refuse = |rang: u32| motif >> rang & 1 == 1;
        let trois = (0..7).any(|rang| (rang..rang + 3).all(refuse));
        for (n, graine) in (1..=4).flat_map(|n| (0..5).map(move |graine| (n, graine))) {
            let (dits, pause) = juges(refuse, n, graine);
            assert_eq!(pause, trois, "{motif:09b}, {n} lecteurs");
            if pause {
                assert!(dits.iter().all(|rang| refuse(*rang)));
                assert!(!dits.windows(3).any(|trois| trois[2] == trois[0] + 2), "{dits:?}");
            } else {
                assert_eq!(dits, (0..9).filter(|rang| refuse(*rang)).collect::<Vec<_>>());
            }
        }
    }
}

/// Le temps d'une lecture est celui qui passe pendant qu'un fichier au moins est lu, dans quelque ordre qu'ils finissent.
#[test]
fn le_temps_de_plusieurs_lecteurs_ne_s_additionne_pas() {
    let depart = Instant::now();
    let a = |seconde| depart + Duration::from_secs(seconde);
    let mut temps = Temps::default();
    let ajoutees = [(0, 4), (10, 12), (11, 13), (3, 6), (2, 5), (5, 20), (30, 31)]
        .map(|(debut, fin)| temps.ajouter((a(debut), a(fin))).as_secs());
    assert_eq!(ajoutees, [4, 2, 1, 2, 0, 11, 1]);
}
