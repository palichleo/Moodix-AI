//! Le choix du moteur avec de faux moteurs : ce que chacun dit de lui-même est écrit ici, rien n'est lancé.

use std::ffi::OsString;
use std::sync::{Arc, Mutex};

use super::*;
use crate::llama::Completer;
use crate::llama::verifier::nom_du_programme;

type Voit = dyn Fn(&Path, &Variables) -> Option<Vec<String>> + Send + Sync;

/// De faux moteurs : `lit` dit quels builds ouvrent le modèle, `voit` ce qu'un moteur voit avec ses variables.
struct Faux {
    lit: Vec<(&'static str, Ouverture)>,
    voit: Box<Voit>,
    demandes: Mutex<Vec<String>>,
}

impl Sondes for Faux {
    fn ouvre<'a>(
        &'a self,
        moteur: &'a Path,
        _modele: &'a Path,
        _architecture: Option<&'a str>,
        _variables: &'a Variables,
    ) -> BoxFuture<'a, Ouverture> {
        let texte = moteur.display().to_string();
        self.demandes.lock().unwrap().push(format!("ouvre {texte}"));
        let reponse = self
            .lit
            .iter()
            .find(|(build, _)| texte.contains(build))
            .map_or(Ouverture::Inconnue, |(_, ouverture)| ouverture.clone());
        Box::pin(async move { reponse })
    }

    fn appareils<'a>(&'a self, moteur: &'a Path, variables: &'a Variables) -> BoxFuture<'a, Option<Vec<String>>> {
        self.demandes
            .lock()
            .unwrap()
            .push(format!("appareils {}", moteur.display()));
        let vus = (self.voit)(moteur, variables);
        Box::pin(async move { vus })
    }

    // Le choix d'un moteur ne demande ni son aide ni son placement.
    fn aide<'a>(&'a self, _: &'a Path, _: &'a Variables) -> BoxFuture<'a, Option<Arc<Aide>>> {
        Box::pin(async { None })
    }

    fn couches_sur_la_carte<'a>(
        &'a self,
        _: &'a Path,
        _: &'a str,
        _: u32,
        _: &'a str,
        _: &'a Variables,
    ) -> BoxFuture<'a, Option<i64>> {
        Box::pin(async { None })
    }
}

/// Le PATH d'un moteur : son dossier.
fn variables(moteur: &Path) -> Variables {
    vec![(
        "PATH".into(),
        OsString::from(moteur.parent().unwrap().display().to_string()),
    )]
}

/// Les builds installés par Moodix : `racine/<nom>/llama-server`, avec `cudart` quand `bibliotheques`.
fn racine(builds: &[(&str, bool)]) -> tempfile::TempDir {
    let racine = tempfile::tempdir().unwrap();
    for (nom, bibliotheques) in builds {
        let dossier = racine.path().join(nom);
        std::fs::create_dir_all(&dossier).unwrap();
        std::fs::write(dossier.join(nom_du_programme()), b"").unwrap();
        if *bibliotheques {
            std::fs::write(dossier.join("cudart64_13.dll"), b"").unwrap();
        }
    }
    racine
}

fn serveur(racine: &Path, build: &str) -> PathBuf {
    racine.join(build).join(nom_du_programme())
}

const CARTES: [&str; 2] = [
    "CUDA0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB, 11069 MiB free)",
    "CUDA1: NVIDIA GeForce RTX 3090 (24575 MiB, 23332 MiB free)",
];

/// Voit les cartes quand son dossier a les bibliothèques CUDA ; sinon aucune.
fn voit_avec_cudart() -> Box<Voit> {
    Box::new(|moteur, _| {
        Some(if moteur.parent().unwrap().join("cudart64_13.dll").is_file() {
            CARTES.iter().map(|c| (*c).to_string()).collect()
        } else {
            Vec::new()
        })
    })
}

/// Un faux complément : pose cudart à côté du build, ou échoue ; garde ce qu'on lui a demandé.
fn complement(reussit: bool, demandes: Arc<Mutex<Vec<(PathBuf, String)>>>) -> Completer {
    Arc::new(move |serveur: PathBuf, en_usage: String| {
        demandes.lock().unwrap().push((serveur.clone(), en_usage));
        Box::pin(async move {
            if !reussit {
                return Err(Probleme::new(Code::LlamaGithubRepond).avec("statut", 503));
            }
            std::fs::write(serveur.parent().unwrap().join("cudart64_13.dll"), b"").unwrap();
            Ok(())
        })
    })
}

fn nemochonk_inconnu() -> Ouverture {
    Ouverture::Non("architecture « nemochonk »".into())
}

fn rien(_: &str) {}

fn demande<'a>(moteur: &'a Path, racine: &'a Path, carte: bool) -> Demande<'a> {
    Demande {
        moteur,
        modele: Path::new("C:\\m\\NemoChonk.gguf"),
        architecture: Some("nemochonk"),
        racine,
        carte,
        corrigeable: false,
        variables: &variables,
        completer: None,
        annoncer: &rien,
    }
}

/// Un fichier refusé par tous les moteurs est nommé pour ce qu'il est ; entier, il part avec des valeurs remplacées
/// quand cela peut suffire, sinon une version récente est conseillée.
#[tokio::test]
async fn un_modele_que_personne_ne_lit() {
    let racine = racine(&[("b100-cpu", false), ("b200-cpu", false)]);
    let regle = serveur(racine.path(), "b200-cpu");
    let echoue = Ouverture::Echoue("il dit : « missing tensor »".into());
    let mut entier = b"GGUF\x03\0\0\0".to_vec();
    entier.resize(24, 0);
    for (octets, corrigeable, ouverture, attendu) in [
        (entier.as_slice(), true, echoue.clone(), Ok(true)),
        (entier.as_slice(), false, echoue.clone(), Err(Code::MoteurRefus)),
        (b"GGUF\x03\0\0\0".as_slice(), true, echoue.clone(), Err(Code::GgufAbime)),
        (b"GGUF\x01\0\0\0".as_slice(), true, echoue, Err(Code::GgufAncien)),
        (entier.as_slice(), true, Ouverture::Abime, Err(Code::GgufAbime)),
        (entier.as_slice(), true, nemochonk_inconnu(), Err(Code::MoteurRefus)),
    ] {
        let modele = racine.path().join("modele.gguf");
        std::fs::write(&modele, octets).unwrap();
        let faux = Faux {
            lit: vec![("b100", ouverture.clone()), ("b200", ouverture.clone())],
            voit: Box::new(|_, _| None),
            demandes: Mutex::default(),
        };
        let demande = Demande {
            modele: &modele,
            corrigeable,
            ..demande(&regle, racine.path(), false)
        };
        let choisi = choisir(&faux, &demande).await;
        assert_eq!(
            choisi.map(|choisi| choisi.corriger).map_err(|refus| refus.code),
            attendu,
            "{ouverture:?} {corrigeable}"
        );
    }
}

/// Ce que Léo avait : b13368 réglé (il ne lit pas NemoChonk), b13465 installé à côté sans ses bibliothèques CUDA.
/// Moodix lance b13465, après avoir complété son dossier (en le disant pendant l'attente) ; le réglage n'est pas
/// touché.
#[tokio::test]
async fn un_build_de_moodix_qui_ne_lit_pas_le_modele_laisse_la_place_a_un_autre() {
    let racine = racine(&[("b13368-cuda-13.5", true), ("b13465-cuda-13.5", false)]);
    let faux = Faux {
        lit: vec![("b13368", nemochonk_inconnu()), ("b13465", Ouverture::Oui)],
        voit: voit_avec_cudart(),
        demandes: Mutex::default(),
    };
    let regle = serveur(racine.path(), "b13368-cuda-13.5");
    let demandes = Arc::new(Mutex::new(Vec::new()));
    let completer = complement(true, demandes.clone());
    let annonces = Mutex::new(Vec::new());
    let annoncer = |texte: &str| annonces.lock().unwrap().push(texte.to_string());
    let choisi = choisir(
        &faux,
        &Demande {
            completer: Some(&completer),
            annoncer: &annoncer,
            ..demande(&regle, racine.path(), true)
        },
    )
    .await
    .unwrap();
    let autre = serveur(racine.path(), "b13465-cuda-13.5");
    assert_eq!(choisi.moteur, autre);
    assert_eq!(
        *demandes.lock().unwrap(),
        [(autre.clone(), regle.display().to_string())],
        "complété une fois, le moteur réglé donné tel quel"
    );
    assert_eq!(
        *annonces.lock().unwrap(),
        ["llama.cpp b13465 n’a pas ses bibliothèques CUDA 13.5 : Moodix les télécharge depuis sa page officielle…"]
    );
    let avis = "llama.cpp b13368 ne sait pas ouvrir ce modèle (architecture « nemochonk ») : le modèle est lancé avec \
                llama.cpp b13465, déjà installé.";
    assert_eq!(choisi.avis.as_deref(), Some(avis));
    assert_eq!(
        choisi.dits,
        [
            avis.to_string(),
            "llama.cpp b13465 n’avait pas ses bibliothèques CUDA 13.5 : Moodix les a téléchargées depuis sa page \
             officielle."
                .to_string()
        ]
    );
}

/// Le llama-server de l'utilisateur (« Localiser le mien ») ne lit pas le modèle : son choix reste, le lancement est
/// refusé en nommant le build de Moodix qui le peut.
#[tokio::test]
async fn le_llama_server_de_l_utilisateur_n_est_jamais_remplace() {
    let racine = racine(&[("b13465-cuda-13.5", true)]);
    let ailleurs = tempfile::tempdir().unwrap();
    let sien = ailleurs.path().join("llama-b13368").join(nom_du_programme());
    let faux = Faux {
        lit: vec![("llama-b13368", nemochonk_inconnu()), ("b13465", Ouverture::Oui)],
        voit: Box::new(|_, _| Some(vec![CARTES[1].to_string()])),
        demandes: Mutex::default(),
    };
    let refus = choisir(&faux, &demande(&sien, racine.path(), true)).await.unwrap_err();
    assert_eq!(
        refus.texte(),
        format!(
            "Le llama-server que vous avez choisi ne sait pas ouvrir ce modèle (architecture « nemochonk »). llama.cpp \
             b13465, installé par Moodix, le peut : {}",
            serveur(racine.path(), "b13465-cuda-13.5").display()
        )
    );
}

/// Aucun moteur installé ne lit le modèle : la phrase d'avant, qui dit d'installer une version récente.
#[tokio::test]
async fn aucun_moteur_ne_lit_le_modele() {
    let racine = racine(&[("b12977-cuda-13.5", true), ("b13368-cuda-13.5", true)]);
    let faux = Faux {
        lit: vec![("b12977", nemochonk_inconnu()), ("b13368", nemochonk_inconnu())],
        voit: voit_avec_cudart(),
        demandes: Mutex::default(),
    };
    let regle = serveur(racine.path(), "b13368-cuda-13.5");
    let refus = choisir(&faux, &demande(&regle, racine.path(), true)).await.unwrap_err();
    assert_eq!(
        refus.texte(),
        "Ce moteur llama.cpp ne sait pas lire ce modèle (architecture « nemochonk »). Installez la version récente : \
         Paramètres › Application › Ce qui fait tourner Moodix, « Mettre à jour » sur la ligne llama.cpp."
    );
}

/// Un build CUDA qui ne voit aucune carte et que personne ne complète (pas de complément, ou son téléchargement
/// échoue), sans autre build qui lise le modèle : refusé avec sa raison, jamais lancé sur le processeur en silence.
#[tokio::test]
async fn un_moteur_sans_carte_n_est_pas_lance_sur_le_processeur() {
    let racine = racine(&[("b12977-cuda-12.4", true), ("b13465-cuda-13.5", false)]);
    let faux = Faux {
        lit: vec![("b12977", nemochonk_inconnu()), ("b13465", Ouverture::Oui)],
        voit: voit_avec_cudart(),
        demandes: Mutex::default(),
    };
    let regle = serveur(racine.path(), "b13465-cuda-13.5");
    let refus = choisir(&faux, &demande(&regle, racine.path(), true)).await.unwrap_err();
    assert_eq!(
        refus.texte(),
        "llama.cpp b13465 ne voit aucune carte graphique : ses bibliothèques CUDA 13.5 manquent dans son dossier. Le \
         modèle n’est pas lancé sur le processeur sans votre accord : mettez llama.cpp à jour dans Paramètres › \
         Application › Ce qui fait tourner Moodix, ou choisissez « Processeur » pour le modèle de chat."
    );
    let echoue = complement(false, Arc::default());
    let refus = choisir(
        &faux,
        &Demande {
            completer: Some(&echoue),
            ..demande(&regle, racine.path(), true)
        },
    )
    .await
    .unwrap_err();
    assert!(
        refus.texte().starts_with(
            "llama.cpp b13465 ne voit aucune carte graphique : ses bibliothèques CUDA 13.5 manquent dans son dossier \
             (GitHub répond 503"
        ),
        "{}",
        refus.texte()
    );
    // Sur le processeur choisi : la carte n'est pas demandée.
    let choisi = choisir(&faux, &demande(&regle, racine.path(), false)).await.unwrap();
    assert_eq!((choisi.moteur, choisi.avis), (regle.clone(), None));
}

/// Un moteur qui ouvre le modèle et voit la carte est gardé sans demander aux autres ; un moteur qui ne peut rien dire
/// (pas de llama-tokenize, pas de liste des cartes) est lancé comme avant.
#[tokio::test]
async fn le_moteur_regle_qui_convient_est_garde_tel_quel() {
    let racine = racine(&[("b13368-cuda-13.5", true), ("b13465-cuda-13.5", true)]);
    let faux = Faux {
        lit: vec![("b13465", Ouverture::Oui)],
        voit: Box::new(|_, _| Some(CARTES.iter().map(|c| (*c).to_string()).collect())),
        demandes: Mutex::default(),
    };
    let regle = serveur(racine.path(), "b13465-cuda-13.5");
    let choisi = choisir(&faux, &demande(&regle, racine.path(), true)).await.unwrap();
    assert_eq!((&choisi.moteur, &choisi.avis, choisi.dits.len()), (&regle, &None, 0));
    assert_eq!(faux.demandes.lock().unwrap().len(), 2, "le moteur réglé seul");
    let muet = Faux {
        lit: Vec::new(),
        voit: Box::new(|_, _| None),
        demandes: Mutex::default(),
    };
    let ancien = serveur(racine.path(), "b13368-cuda-13.5");
    let choisi = choisir(&muet, &demande(&ancien, racine.path(), true)).await.unwrap();
    assert_eq!((choisi.moteur, choisi.avis), (ancien, None));
}
