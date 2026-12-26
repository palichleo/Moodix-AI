use axolithe_core::coffre::ChoixCoffre;
use axolithe_essais::{AU_PLUS, attendre_que};
use axolithe_store::reglages::{self, Cle};
use serde_json::json;

use super::*;
use crate::essais_communs::{choix, faux_paquet};
use crate::source::SourcePaquet;
use std::future::Future;
use std::pin::Pin;

type Rendu<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// Un faux Windows pour Visual C++ : il manque ; son installation est refusée (rien n'est posé).
struct SansVisualCpp;

impl axolithe_models::visual_cpp::Poste for SansVisualCpp {
    fn manque(&self) -> bool {
        true
    }

    fn signataire(&self, _fichier: &std::path::Path) -> Rendu<Option<String>> {
        Box::pin(async { None })
    }

    fn poser(&self, _fichier: &std::path::Path) -> Rendu<Option<i32>> {
        Box::pin(async { None })
    }
}

/// Un Windows neuf, hors ligne : Visual C++ a sa ligne, la première ; raté, il le dit, et « Réessayer » sur un moteur
/// le redemande avant lui. Les moteurs, eux, ne demandent rien.
#[tokio::test]
async fn visual_c_manquant_a_sa_ligne_et_passe_avant_les_moteurs() {
    let ici = tempfile::tempdir().unwrap();
    let mut choix = choix(&ici.path().join("racine"));
    let paquet = faux_paquet(ici.path(), "0.7.0");
    let source = || Provenance::Locale(SourcePaquet::Fichier(paquet.clone()));
    let visual_cpp = VisualCpp::new(
        "http://127.0.0.1:9/aucun".into(),
        ici.path().join("attente"),
        Arc::new(SansVisualCpp),
    );
    let avec = |choix: &Choix| {
        Parcours::avec_visual_cpp(
            choix.clone(),
            source(),
            Box::new(|| {}),
            ChoixCoffre::Memoire,
            visual_cpp.clone(),
        )
    };
    let lignes = |parcours: &Parcours| -> Vec<Travail> { parcours.vue().elements.iter().map(|l| l.element).collect() };
    // Sans moteurs à installer, rien n'en a besoin.
    assert_eq!(lignes(&avec(&choix)), [Travail::Programme]);
    choix.moteurs = true;
    let parcours = avec(&choix);
    assert_eq!(
        lignes(&parcours)[..3],
        [Travail::Programme, Travail::VisualCpp, Travail::Ffmpeg]
    );
    assert!(!parcours.executer(Travail::VisualCpp).await);
    assert_eq!(
        parcours.vue().elements[1].etat,
        Etat::Echec {
            raison: "Visual C++, dont le moteur a besoin, n’a pas pu être téléchargé. Vérifiez votre connexion, puis \
                     réessayez."
                .into()
        }
    );
    parcours.poser(Travail::MoteurChat, Etat::Echec { raison: "x".into() });
    parcours.poser(Travail::Ffmpeg, Etat::Echec { raison: "x".into() });
    assert_eq!(
        parcours.a_refaire(Travail::MoteurChat),
        [Travail::VisualCpp, Travail::MoteurChat]
    );
    assert_eq!(
        parcours.a_refaire(Travail::VisualCpp),
        [Travail::VisualCpp, Travail::MoteurChat]
    );
    assert_eq!(parcours.a_refaire(Travail::Ffmpeg), [Travail::Ffmpeg]);
    // Eux ne posent rien : le refus est dit sans rien télécharger.
    let avant = parcours.vue().journal.len();
    let refus = parcours
        .visual_cpp_des_moteurs()
        .assurer(&Annulation::new(), &|_| panic!("rien n'est demandé"))
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::VisualCppNonTelecharge);
    assert_eq!(parcours.vue().journal.len(), avant);
    // Posé, plus rien de tout cela : le moteur seul se refait.
    parcours.poser(Travail::VisualCpp, Etat::Pret);
    assert_eq!(parcours.a_refaire(Travail::MoteurChat), [Travail::MoteurChat]);
}

async fn jusqu_a_la_fin(parcours: &Parcours) -> Vue {
    attendre_que("l'installation finie", async || {
        let vue = parcours.vue();
        if vue.fini {
            Ok(vue)
        } else {
            Err(format!("{} %, {:?}", vue.pourcent, vue.journal))
        }
    })
    .await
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
    let axolithe = parcours.axolithe().await.unwrap();
    let config = reglages::lire(&axolithe.base, Cle::Config).await.unwrap().unwrap();
    assert_eq!(config["modelPath"], fichier.to_string_lossy().as_ref());
    // Une installation neuve donne une mémoire entière au modèle : vide, la page de ses réglages ne s'ouvrait pas. (La
    // sortie est « Automatique », `null` : la page le lit.)
    assert_eq!(
        (&config["contextSize"], &config["maxOutputTokens"], &config["gpuLayers"]),
        (&json!(32768), &json!(null), &json!(999))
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
    attendre_que("l'autre modèle pris", async || {
        let config = reglages::lire(&axolithe.base, Cle::Config).await.unwrap().unwrap();
        if config["modelPath"] == autre.to_string_lossy().as_ref() {
            Ok(())
        } else {
            Err(config)
        }
    })
    .await;
    jusqu_a_la_fin(&parcours).await;
    drop(axolithe);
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
    parcours.axolithe().await.unwrap();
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

/// Ce que l'installeur annonce pour la dictée est ce que ses fichiers pèsent, à un pour cent près.
#[test]
fn la_dictee_pese_ce_que_pesent_ses_fichiers() {
    let sources = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../runner/downloads.json");
    let sources: serde_json::Value = serde_json::from_slice(&std::fs::read(sources).unwrap()).unwrap();
    let siens = [axolithe_engines::dictee::MODELE, axolithe_engines::dictee::PROJECTEUR];
    let poids: u64 = siens.iter().map(|nom| sources[nom]["size"].as_u64().unwrap()).sum();
    assert!(POIDS_DICTEE.abs_diff(poids) < poids / 100, "{poids}");
}

/// Fermée une fois le programme posé, l'installation garde ce qui reste ; l'installeur rouvert finit cela seulement, et la
/// note part avec la dernière chose faite.
#[tokio::test]
async fn ce_qui_reste_apres_une_fermeture_se_finit_au_lancement_suivant() {
    let ici = tempfile::tempdir().unwrap();
    let mut choix = choix(&ici.path().join("racine"));
    let ancien = ici.path().join("ancien");
    std::fs::create_dir_all(ancien.join("history")).unwrap();
    choix.ancien = Some(ancien);
    let paquet = faux_paquet(ici.path(), "0.7.0");
    let parcours = Parcours::avec_coffre(
        choix.clone(),
        Provenance::Locale(SourcePaquet::Fichier(paquet)),
        Box::new(|| {}),
        ChoixCoffre::Memoire,
    );
    parcours.lancer();
    // Le faux programme ne sait rien reprendre : la reprise rate, le reste est fait.
    let vue = jusqu_a_la_fin(&parcours).await;
    assert!(vue.programme);
    parcours.suspendre(AU_PLUS).await;
    let disposition = Disposition::depuis_dossier(&choix.emplacements.programme);
    assert!(disposition.installation().is_some(), "rien n'a été retiré");
    let suite = suite::lire(&disposition).expect("ce qui reste est noté");
    assert_eq!(suite.restants, [Travail::Reprise]);
    assert_eq!(suite.choix, choix);
    // Rouvert, avec un modèle choisi et pas encore pris : lui seul se fait ici.
    let fichier = ici.path().join("Modèles").join("essai.gguf");
    gguf(&fichier);
    let reste = Suite {
        restants: Vec::new(),
        modele: Some(ModeleVoulu::Fichier {
            modele: fichier.clone(),
            projecteur: None,
        }),
        ..suite
    };
    suite::ecrire(&disposition, &reste).unwrap();
    let reste = suite::lire(&disposition).expect("un modèle à prendre est une suite");
    let reprise = Parcours::reprendre(&disposition, reste, Box::new(|| {}), ChoixCoffre::Memoire).unwrap();
    reprise.lancer();
    jusqu_a_la_fin(&reprise).await;
    let axolithe = reprise.axolithe().await.unwrap();
    let config = reglages::lire(&axolithe.base, Cle::Config).await.unwrap().unwrap();
    assert_eq!(config["modelPath"], fichier.to_string_lossy().as_ref());
    assert!(suite::lire(&disposition).is_none(), "plus rien ne reste");
    drop(axolithe);
    // Arrêter une suite ne retire jamais Axolithe.
    reprise.annuler().await;
    assert!(disposition.installation().is_some());
    crate::entretien::desinstaller(&disposition, true, true).unwrap();
}

/// Désinstallé en gardant ses créations, réinstallé, puis « Annuler » : ce qui était là avant cette installation reste.
#[tokio::test]
async fn annulee_une_reinstallation_garde_les_creations_et_les_modeles_d_avant() {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("racine");
    let premier = choix(&racine);
    let provenance = Provenance::Locale(SourcePaquet::Fichier(faux_paquet(ici.path(), "0.7.0")));
    let suivi = crate::essais_communs::Muet::new();
    let (disposition, _) = installation::installer_le_programme(&premier, &provenance, &suivi)
        .await
        .unwrap();
    let e = &premier.emplacements;
    let (image, modele) = (e.donnees.join("output/image.png"), e.modeles.join("modele.gguf"));
    std::fs::create_dir_all(e.donnees.join("output")).unwrap();
    std::fs::write(&image, b"png").unwrap();
    std::fs::write(&modele, b"gguf").unwrap();
    drop(axolithe_store::Base::ouvrir(&e.donnees.join("axolithe.sqlite")).unwrap());
    crate::entretien::desinstaller(&disposition, false, false).unwrap();
    let parcours = Parcours::avec_coffre(choix(&racine), provenance, Box::new(|| {}), ChoixCoffre::Memoire);
    parcours.lancer();
    assert!(jusqu_a_la_fin(&parcours).await.programme);
    parcours.annuler().await;
    assert!(!e.programme.exists(), "le programme part");
    assert!(e.donnees.join("axolithe.sqlite").is_file(), "les conversations restent");
    assert!(image.is_file(), "les créations restent");
    assert!(modele.is_file(), "les modèles restent");
}
