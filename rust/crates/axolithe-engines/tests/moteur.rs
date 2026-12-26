//! Le moteur llama.cpp d'Axolithe, essayé avec un faux llama-server : ce programme d'essais se copie sous le nom
//! `llama-server` et joue alors le faux moteur, réglé par `llama-server.json` posé à côté de lui (voir `faux`).
//! Chaque essai a son dossier, sous le dossier temporaire de Cargo (sur le disque de la compilation).

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "un programme d'essais (sans le harnais de Rust, cfg(test) n'y est pas posé)"
)]

mod faux;
mod places;

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock, Weak};
use std::time::{Duration, Instant};

use axolithe_engines::etat::EtatModele;
use axolithe_engines::llama::carte::EtatCarte;
use axolithe_engines::llama::constats::Constats;
use axolithe_engines::llama::occupee::Tenue;
use axolithe_engines::llama::part::Parts;
use axolithe_engines::llama::retenues::Retenues;
use axolithe_engines::llama::{Lancement, Moteur, Options, Pour, Raison};
use axolithe_engines::reglages::ConfigLlm;
use axolithe_essais::{AU_PLUS, Essai, attendre_vu, jouer_les_essais};
use axolithe_machine::affectation::Peripheriques;
use axolithe_models::placement::{GIO, MIO, Memoire};
use axolithe_models::reglages::Mtp;
use axolithe_models::visual_cpp::{Poste, VisualCpp};
use futures_util::FutureExt;
use futures_util::future::{BoxFuture, join_all};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Un essai : une fonction qui rend son futur.
type Futur = fn() -> BoxFuture<'static, ()>;

fn main() -> ExitCode {
    if faux::est_le_faux() {
        faux::principal();
        return ExitCode::SUCCESS;
    }
    let essais: Vec<(&'static str, Futur)> = vec![
        ("lancement_arguments_et_arret", || {
            lancement_arguments_et_arret().boxed()
        }),
        ("deux_demarrages_a_la_fois", || deux_demarrages_a_la_fois().boxed()),
        ("arret_pendant_le_chargement", || arret_pendant_le_chargement().boxed()),
        ("arret_pendant_la_version", || arret_pendant_la_version().boxed()),
        ("deux_arrets_puis_un_demarrage", || {
            deux_arrets_puis_un_demarrage().boxed()
        }),
        ("pas_llama_server", || pas_llama_server().boxed()),
        ("visual_c_manquant_est_pose_puis_le_modele_s_ouvre", || {
            visual_c_manquant_est_pose_puis_le_modele_s_ouvre().boxed()
        }),
        ("plantage_en_pleine_reponse", || plantage_en_pleine_reponse().boxed()),
        ("arret_sans_attendre_la_reponse", || {
            arret_sans_attendre_la_reponse().boxed()
        }),
        ("port_deja_pris", || port_deja_pris().boxed()),
        ("modele_illisible", || modele_illisible().boxed()),
        ("un_modele_part_tel_quel_puis_corrige", || {
            un_modele_part_tel_quel_puis_corrige().boxed()
        }),
        ("le_refus_dit_ce_qu_est_le_fichier", || {
            le_refus_dit_ce_qu_est_le_fichier().boxed()
        }),
        ("ce_que_le_modele_a_montre_est_garde", || {
            ce_que_le_modele_a_montre_est_garde().boxed()
        }),
        ("une_carte_pleine_est_dite_et_garde_plus_de_place", || {
            une_carte_pleine_est_dite_et_garde_plus_de_place().boxed()
        }),
        ("les_mots_devines_essayes_d_eux_memes", || {
            les_mots_devines_essayes_d_eux_memes().boxed()
        }),
        ("les_mots_devines_quand_ils_sont_choisis", || {
            les_mots_devines_quand_ils_sont_choisis().boxed()
        }),
        ("le_fichier_dflash_sert_de_lui_meme", || {
            le_fichier_dflash_sert_de_lui_meme().boxed()
        }),
        ("le_fichier_dflash_qui_fait_tomber_le_moteur", || {
            le_fichier_dflash_qui_fait_tomber_le_moteur().boxed()
        }),
        ("le_fichier_dflash_quand_il_est_choisi", || {
            le_fichier_dflash_quand_il_est_choisi().boxed()
        }),
        ("le_fichier_dflash_sur_deux_cartes", || {
            le_fichier_dflash_sur_deux_cartes().boxed()
        }),
        ("hors_contexte", || hors_contexte().boxed()),
        ("memoire_insuffisante_puis_assez", || {
            memoire_insuffisante_puis_assez().boxed()
        }),
        ("memoire_insuffisante_toujours", || {
            memoire_insuffisante_toujours().boxed()
        }),
        ("une_erreur_de_la_carte_est_reessayee_une_fois", || {
            une_erreur_de_la_carte_est_reessayee_une_fois().boxed()
        }),
        ("un_arret_dit_sa_raison_dans_le_journal", || {
            un_arret_dit_sa_raison_dans_le_journal().boxed()
        }),
        ("une_carte_occupee_par_un_autre_est_dite", || {
            une_carte_occupee_par_un_autre_est_dite().boxed()
        }),
        ("la_place_partie_pendant_l_ouverture", || {
            la_place_partie_pendant_l_ouverture().boxed()
        }),
        ("l_ouverture_finit_au_moindre_doute", || {
            l_ouverture_finit_au_moindre_doute().boxed()
        }),
        ("la_conversation_attend_la_fin_d_une_creation", || {
            la_conversation_attend_la_fin_d_une_creation().boxed()
        }),
        ("le_debut_commun_n_est_lu_qu_une_fois", || {
            le_debut_commun_n_est_lu_qu_une_fois().boxed()
        }),
        ("la_conversation_est_relue_sans_un_mot", || {
            la_conversation_est_relue_sans_un_mot().boxed()
        }),
        ("sur_un_disque_presque_plein_rien_ne_se_garde", || {
            sur_un_disque_presque_plein_rien_ne_se_garde().boxed()
        }),
        ("un_contexte_plus_petit_est_propose_jamais_pris", || {
            un_contexte_plus_petit_est_propose_jamais_pris().boxed()
        }),
        ("dictee_ses_fils_et_son_cache", || {
            dictee_ses_fils_et_son_cache().boxed()
        }),
        ("compte_du_contexte", || compte_du_contexte().boxed()),
        ("sans_profil_entier_sur_sa_carte_quand_llama_le_dit", || {
            sans_profil_entier_sur_sa_carte_quand_llama_le_dit().boxed()
        }),
        ("sans_profil_la_memoire_de_la_carte_manque", || {
            sans_profil_la_memoire_de_la_carte_manque().boxed()
        }),
        ("le_chat_choisit_un_build_qui_lit_le_modele", || {
            le_chat_choisit_un_build_qui_lit_le_modele().boxed()
        }),
        ("un_build_sans_carte_n_est_pas_lance", || {
            un_build_sans_carte_n_est_pas_lance().boxed()
        }),
        ("experts_dans_une_memoire_vive_reservee", || {
            experts_dans_une_memoire_vive_reservee().boxed()
        }),
        ("le_chargement_allege_de_tout_modele_qui_va_sur_une_carte", || {
            le_chargement_allege_de_tout_modele_qui_va_sur_une_carte().boxed()
        }),
        ("la_facon_de_lire_se_mesure_a_l_usage", || {
            la_facon_de_lire_se_mesure_a_l_usage().boxed()
        }),
        ("une_lecture_directe_qui_echoue_est_refaite_par_le_cache", || {
            une_lecture_directe_qui_echoue_est_refaite_par_le_cache().boxed()
        }),
        ("la_place_partie_pendant_une_lecture_directe", || {
            la_place_partie_pendant_une_lecture_directe().boxed()
        }),
        ("deux_cartes_la_plus_libre_d_abord", || {
            deux_cartes_la_plus_libre_d_abord().boxed()
        }),
        ("une_carte_pleine_ne_recoit_rien", || {
            une_carte_pleine_ne_recoit_rien().boxed()
        }),
        ("un_reglage_neuf_prend_deja_la_bonne_carte", || {
            un_reglage_neuf_prend_deja_la_bonne_carte().boxed()
        }),
        ("une_carte_ou_deux_se_mesure_a_l_usage", || {
            une_carte_ou_deux_se_mesure_a_l_usage().boxed()
        }),
        ("une_reponse_commencee_sous_une_creation_ne_compte_pas", || {
            une_reponse_commencee_sous_une_creation_ne_compte_pas().boxed()
        }),
        ("dense_une_carte_pleine_ne_recoit_rien", || {
            dense_une_carte_pleine_ne_recoit_rien().boxed()
        }),
        ("dense_trop_gros_laisse_a_llama_avec_la_marge", || {
            dense_trop_gros_laisse_a_llama_avec_la_marge().boxed()
        }),
        ("dense_sur_deux_cartes_une_marge_par_carte", || {
            dense_sur_deux_cartes_une_marge_par_carte().boxed()
        }),
        ("dense_ce_qui_reste_lance_comme_demande", || {
            dense_ce_qui_reste_lance_comme_demande().boxed()
        }),
        ("dense_apres_un_manque_de_memoire_plus_de_marge", || {
            dense_apres_un_manque_de_memoire_plus_de_marge().boxed()
        }),
        ("dense_sans_fit_la_moitie_puis_le_processeur", || {
            dense_sans_fit_la_moitie_puis_le_processeur().boxed()
        }),
        ("une_boucle_de_couches_jusqu_au_processeur", || {
            une_boucle_de_couches_jusqu_au_processeur().boxed()
        }),
        ("dense_entier_d_apres_le_compte_de_son_moteur", || {
            dense_entier_d_apres_le_compte_de_son_moteur().boxed()
        }),
        ("tout_modele_a_son_contexte_en_8_bits", || {
            tout_modele_a_son_contexte_en_8_bits().boxed()
        }),
        ("un_moteur_qui_refuse_les_8_bits_ouvre_quand_meme", || {
            un_moteur_qui_refuse_les_8_bits_ouvre_quand_meme().boxed()
        }),
        ("arret_entre_deux_relances", || arret_entre_deux_relances().boxed()),
        ("des_couches_choisies_a_la_main_ne_sont_pas_relancees", || {
            des_couches_choisies_a_la_main_ne_sont_pas_relancees().boxed()
        }),
    ];
    jouer_les_essais(
        essais
            .into_iter()
            .chain(places::essais())
            // Chaque essai sur son fil et son exécuteur, comme `#[tokio::test]`.
            .map(|(nom, essai)| {
                Essai::new(nom, move || {
                    let runtime = tokio::runtime::Builder::new_multi_thread()
                        .thread_name(nom)
                        .enable_all()
                        .build()
                        .unwrap();
                    runtime.block_on(essai());
                    Ok(())
                })
            })
            .collect(),
    )
}

/// Un dossier d'essai, avec le faux llama-server copié dedans et réglé par `reglage`.
struct Lieu {
    dossier: PathBuf,
    moteur: PathBuf,
    modele: PathBuf,
    /// « Automatique » essaie-t-il le MTP ? Non, tel qu'Axolithe est livré.
    mtp_essaye: bool,
    /// La part libre du disque.
    disque: f64,
    /// Le dossier, effacé avec le lieu (ceux des builds le sont avec leur racine).
    _garde: Option<tempfile::TempDir>,
}

impl Lieu {
    fn new(nom: &str, reglage: Value) -> Lieu {
        let racine = Path::new(env!("CARGO_TARGET_TMPDIR")).join("moteur");
        std::fs::create_dir_all(&racine).unwrap();
        let garde = tempfile::Builder::new().prefix(nom).tempdir_in(&racine).unwrap();
        let dossier = garde.path().to_path_buf();
        let moteur = dossier.join(if cfg!(windows) {
            "llama-server.exe"
        } else {
            "llama-server"
        });
        let ici = std::env::current_exe().unwrap();
        if std::fs::hard_link(&ici, &moteur).is_err() {
            std::fs::copy(&ici, &moteur).unwrap();
        }
        let mut reglage = reglage;
        reglage["journal"] = json!(dossier.join("lancements.jsonl"));
        std::fs::write(dossier.join("llama-server.json"), reglage.to_string()).unwrap();
        let modele = dossier.join("modele.gguf");
        std::fs::write(&modele, b"GGUF\x03\0\0\0").unwrap();
        Lieu {
            dossier,
            moteur,
            modele,
            mtp_essaye: false,
            disque: 0.5,
            _garde: Some(garde),
        }
    }

    fn lancement(&self) -> Lancement {
        Lancement {
            moteur: self.moteur.to_string_lossy().into_owned(),
            modele: self.modele.to_string_lossy().into_owned(),
            projecteur: String::new(),
            contexte: 8192,
            couches_gpu: 0,
            threads: None,
            threads_batch: None,
            cache_des_prompts: true,
            chat: true,
            seize: false,
            options: axolithe_models::reglages::Options::default(),
        }
    }

    /// Ce que chaque lancement du faux a reçu : `{ args, env, pid }`, sans ceux dont un essai voisin avait pris le port.
    fn lancements(&self) -> Vec<Value> {
        let lire = |nom: &str| -> Vec<Value> {
            let ecrit = std::fs::read_to_string(self.dossier.join(nom)).unwrap_or_default();
            ecrit
                .lines()
                .map(|ligne| serde_json::from_str(ligne).unwrap())
                .collect()
        };
        let mut lances = lire("lancements.jsonl");
        let pris = lire(faux::PORTS_PRIS);
        lances.retain(|lance| !pris.contains(&lance["pid"]));
        lances
    }

    fn moteur(&self) -> Arc<Moteur> {
        self.moteur_avec(None)
    }

    fn moteur_avec(&self, carte: Option<EtatCarte>) -> Arc<Moteur> {
        self.moteur_sur(carte, None, Arc::default())
    }

    /// `peripheriques` : ce que le bloc des cartes lui donne ; `lues` compte les lectures de sa carte.
    fn moteur_sur(
        &self,
        carte: Option<EtatCarte>,
        peripheriques: Option<Peripheriques>,
        lues: Arc<AtomicUsize>,
    ) -> Arc<Moteur> {
        Moteur::new(Options {
            cartes: peripheriques.map(|peripheriques| {
                Arc::new(move || {
                    let peripheriques = peripheriques.clone();
                    Box::pin(async move { Some(peripheriques) }) as BoxFuture<'static, _>
                }) as axolithe_engines::llama::Cartes
            }),
            lire_carte: Arc::new(move |_| {
                lues.fetch_add(1, Ordering::SeqCst);
                Box::pin(async move { carte })
            }),
            lire_memoire: Arc::new(|| Memoire {
                totale: 32.0 * GIO,
                libre: 24.0 * GIO,
            }),
            lire_disque: disque(self.disque),
            // Ce que le faux lit ne se voit pas : aucune ouverture n'est arrêtée avant sa fin.
            lire_lus: Arc::new(|_| None),
            lire_prise: Arc::new(|_| None),
            avertir: None,
            lire_tenue: None,
            builds: None,
            sondes: Arc::new(axolithe_engines::llama::choix::Systeme),
            completer: None,
            constats: Arc::new(Constats::new(Some(self.dossier.join("moteur-constats.json")))),
            parts: Arc::new(Parts::new(None)),
            creation: None,
            journaux: Some(self.dossier.join("journaux")),
            reprise: Some(self.dossier.join("gardee")),
            places_vides: None,
            mtp_essaye: self.mtp_essaye,
            visual_cpp: VisualCpp::du_systeme(),
        })
    }
}

/// Chaque carte est lue deux fois avant le lancement (rend-elle encore de la place ?), et une fois quand le modèle est prêt
/// (déborde-t-elle ?).
async fn lues_avant_et_apres(lues: &AtomicUsize, cartes: usize) {
    attendre_vu("chaque carte lue avant et après", || {
        let lues = lues.load(Ordering::SeqCst);
        if lues >= 3 * cartes { Ok(()) } else { Err(lues) }
    })
    .await;
    assert_eq!(lues.load(Ordering::SeqCst), 3 * cartes);
}

async fn attendre_etat(moteur: &Moteur, voulu: impl Fn(EtatModele) -> bool) -> EtatModele {
    attendre_vu("l'état voulu du modèle", || {
        let etat = moteur.etat_seul();
        if voulu(etat) {
            Ok(etat)
        } else {
            Err(format!("{etat:?} {:?}", moteur.journal()))
        }
    })
    .await
}

/// Ce que le moteur dit sous le modèle, une fois que c'est ce qui est attendu.
async fn attendre_l_avis(moteur: &Moteur, voulu: impl Fn(&str) -> bool) -> String {
    attendre_vu("l'avis du moteur", || {
        let avis = moteur.etat().notice;
        if voulu(&avis) {
            Ok(avis)
        } else {
            Err(format!("« {avis} »"))
        }
    })
    .await
}

async fn pret(moteur: &Moteur) {
    let etat = attendre_etat(moteur, |etat| etat != EtatModele::Loading).await;
    assert_eq!(etat, EtatModele::Ready, "{:?} {:?}", moteur.erreur(), moteur.journal());
}

/// Le dernier processus lancé ne tourne plus.
fn plus_rien(lieu: &Lieu) {
    for lancement in lieu.lancements() {
        let pid = u32::try_from(lancement["pid"].as_u64().unwrap()).unwrap();
        assert!(!faux::tourne(&lieu.dossier, pid), "le faux {pid} tourne encore");
    }
}

async fn lancement_arguments_et_arret() {
    let lieu = Lieu::new("lancement", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    assert_eq!(moteur.etat_seul(), EtatModele::Loading);
    pret(&moteur).await;
    attendre_vu("ce que le faux dit, lu", || {
        if dites(&moteur, "Faux llama-server prêt") > 0 {
            Ok(())
        } else {
            Err(format!("{:?}", moteur.journal()))
        }
    })
    .await;
    let etat = moteur.etat();
    assert!(etat.logs.contains(&"Chargement des fichiers locaux…".to_string()));
    let mut d_axolithe = etat.logs.iter().filter(|ligne| !ligne.starts_with("Faux llama-server"));
    assert_eq!(d_axolithe.next_back().map(String::as_str), Some("Moteur prêt."));
    let lances = lieu.lancements();
    assert_eq!(lances.len(), 1);
    let args: Vec<String> = serde_json::from_value(lances[0]["args"].clone()).unwrap();
    let port = &args[5];
    let cle = &args[7];
    assert_eq!(cle.len(), 48);
    assert_eq!(
        args.join(" "),
        format!(
            "-m {} --host 127.0.0.1 --port {port} --api-key {cle} {HUIT_BITS} --ctx-size 8192 --n-gpu-layers 0 \
             --parallel 1 --jinja --reasoning-format deepseek --offline --no-mmproj-offload",
            lieu.modele.display()
        )
    );
    // L'ajustement de llama.cpp coupé par sa variable ; le cache des prompts laissé à llama.cpp.
    assert_eq!(lances[0]["env"]["LLAMA_ARG_FIT"], "off");
    assert_eq!(lances[0]["env"]["LLAMA_ARG_CACHE_RAM"], Value::Null);
    let adresse = moteur.adresse().unwrap();
    assert_eq!(adresse.base, format!("http://127.0.0.1:{port}"));
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < AU_PLUS);
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    assert!(!moteur.tourne());
    plus_rien(&lieu);
    // Un nouveau démarrage repart de rien.
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn deux_demarrages_a_la_fois() {
    let lieu = Lieu::new("deux", json!({ "chargement": 1500 }));
    let moteur = lieu.moteur();
    let (premier, second) = tokio::join!(moteur.demarrer(lieu.lancement()), moteur.demarrer(lieu.lancement()));
    let refus = [premier, second]
        .into_iter()
        .filter_map(Result::err)
        .collect::<Vec<_>>();
    assert_eq!(refus.len(), 1);
    assert_eq!(refus[0].statut, 409);
    assert_eq!(
        refus[0].texte(),
        "Le moteur est déjà démarré. Arrêtez-le avant de changer de modèle."
    );
    pret(&moteur).await;
    assert_eq!(lieu.lancements().len(), 1);
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn arret_pendant_le_chargement() {
    let lieu = Lieu::new("chargement", json!({ "chargement": 600_000 }));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    // Le programme tourne et charge encore.
    attendre_vu("le programme lancé", || {
        let lancements = lieu.lancements().len();
        if lancements == 1 { Ok(()) } else { Err(lancements) }
    })
    .await;
    assert_eq!(moteur.etat_seul(), EtatModele::Loading);
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < AU_PLUS, "{:?}", debut.elapsed());
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    assert_eq!(moteur.erreur(), "");
    plus_rien(&lieu);
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped, "rien ne revient après l'arrêt");
}

/// Deux demandes d'arrêt ensemble (un changement de modèle, puis une création) : la seconde, prévenue après que le
/// modèle suivant a commencé, ne le dit pas arrêté.
async fn deux_arrets_puis_un_demarrage() {
    let lieu = Lieu::new("deux-arrets", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    let changer = async {
        moteur.arreter().await;
        moteur.demarrer(lieu.lancement()).await.unwrap();
    };
    // (`biased` : dans cet ordre.)
    tokio::join!(biased; changer, async {
        moteur.arreter().await;
        assert_eq!(moteur.etat_seul(), EtatModele::Loading, "le modèle suivant s'ouvre");
    });
    pret(&moteur).await;
    assert_eq!(lieu.lancements().len(), 2);
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn arret_pendant_la_version() {
    let lieu = Lieu::new("version", json!({ "versionDelai": 600_000 }));
    let moteur = lieu.moteur();
    let demarrage = {
        let moteur = moteur.clone();
        let lancement = lieu.lancement();
        tokio::spawn(async move { moteur.demarrer(lancement).await })
    };
    let demandee = lieu.dossier.join("versions.jsonl");
    attendre_vu("sa version demandée", || {
        if demandee.exists() {
            Ok(())
        } else {
            Err(demandee.display())
        }
    })
    .await;
    // Elle est attendue quinze secondes au plus : l'arrêt ne les attend pas.
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < Duration::from_secs(12), "{:?}", debut.elapsed());
    let refus = demarrage.await.unwrap().unwrap_err();
    assert_eq!(refus.texte(), "Démarrage interrompu.");
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    // Le modèle n'est jamais lancé derrière l'arrêt.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(lieu.lancements().is_empty());
}

async fn pas_llama_server() {
    let lieu = Lieu::new("pas-llama", json!({ "version": "error: unknown command '--version'" }));
    let moteur = lieu.moteur();
    let refus = moteur.demarrer(lieu.lancement()).await.unwrap_err();
    let programme = if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    };
    assert_eq!(
        refus.texte(),
        format!(
            "Ce fichier n’est pas llama-server : {programme} répond « error: unknown command '--version' ». Choisissez \
             {programme} dans le dossier de llama.cpp (pas llama, llama-cli ni Ollama)."
        )
    );
    assert_eq!(moteur.etat_seul(), EtatModele::Error);
    assert_eq!(moteur.erreur(), refus.texte());
    assert!(!moteur.tourne());
    assert!(lieu.lancements().is_empty());
}

/// Un faux Windows sans Visual C++ : l'utilisateur accepte sa demande, ou la refuse.
struct FauxWindows {
    pose: Arc<AtomicBool>,
    accepte: bool,
}

impl Poste for FauxWindows {
    fn manque(&self) -> bool {
        !self.pose.load(Ordering::SeqCst)
    }

    fn signataire(&self, _fichier: &Path) -> BoxFuture<'static, Option<String>> {
        async { Some("Microsoft Corporation".to_string()) }.boxed()
    }

    fn poser(&self, _fichier: &Path) -> BoxFuture<'static, Option<i32>> {
        let (pose, accepte) = (self.pose.clone(), self.accepte);
        async move {
            pose.store(accepte, Ordering::SeqCst);
            Some(if accepte { 0 } else { 1602 })
        }
        .boxed()
    }
}

/// Le faux serveur de Microsoft : un faux fichier pour toute demande.
async fn faux_microsoft() -> String {
    let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}/vc_redist.x64.exe", ecoute.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let mut tampon = [0u8; 4096];
            let _ = flux.read(&mut tampon).await;
            let _ = flux
                .write_all(b"HTTP/1.1 200 X\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfaux")
                .await;
        }
    });
    adresse
}

/// Visual C++ retiré d'un Axolithe installé : au premier modèle ouvert, il est demandé à Windows, puis le modèle s'ouvre.
/// Refusé, rien n'est lancé et c'est dit.
async fn visual_c_manquant_est_pose_puis_le_modele_s_ouvre() {
    for accepte in [false, true] {
        let lieu = Lieu::new(
            if accepte {
                "visual-cpp-pose"
            } else {
                "visual-cpp-refuse"
            },
            json!({}),
        );
        let pose = Arc::new(AtomicBool::new(false));
        let windows = FauxWindows {
            pose: pose.clone(),
            accepte,
        };
        let visual_cpp = VisualCpp::new(faux_microsoft().await, lieu.dossier.join("attente"), Arc::new(windows));
        let moteur = Moteur::new(Options {
            visual_cpp,
            ..systeme()
        });
        let ouvert = moteur.demarrer(lieu.lancement()).await;
        assert_eq!(pose.load(Ordering::SeqCst), accepte);
        if accepte {
            ouvert.unwrap();
            pret(&moteur).await;
            moteur.arreter().await;
        } else {
            let refus = ouvert.unwrap_err().texte();
            assert_eq!(
                refus,
                "Visual C++ n’a pas pu être installé. Acceptez la demande de Windows, puis réessayez."
            );
            assert_eq!(moteur.erreur(), refus);
            assert!(lieu.lancements().is_empty());
        }
    }
}

/// Une réponse en flux demandée au faux : ce qui est reçu avant la fin, et comment elle finit.
async fn demander(moteur: &Arc<Moteur>, contenu: &str) -> (String, bool) {
    let adresse = moteur.adresse().unwrap();
    let client = moteur.client().unwrap().clone();
    let corps = json!({ "messages": [{ "role": "user", "content": contenu }], "stream": true });
    let reponse = client
        .post(format!("{}/v1/chat/completions", adresse.base))
        .bearer_auth(&adresse.cle)
        .body(corps.to_string())
        .send()
        .await
        .unwrap();
    let mut flux = reponse.bytes_stream();
    let mut recu = String::new();
    use futures_util::StreamExt;
    loop {
        match flux.next().await {
            Some(Ok(octets)) => recu.push_str(&String::from_utf8_lossy(&octets)),
            Some(Err(_)) => return (recu, false),
            None => return (recu, true),
        }
    }
}

async fn plantage_en_pleine_reponse() {
    let lieu = Lieu::new("plantage", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    let (recu, entiere) = demander(&moteur, "plante").await;
    assert!(!entiere, "la réponse n'est pas allée à sa fin");
    assert!(recu.contains("Je commence"));
    attendre_etat(&moteur, |etat| etat == EtatModele::Error).await;
    assert_eq!(
        moteur.erreur(),
        "Le moteur s’est arrêté (code 3). Consultez les journaux."
    );
    assert!(!moteur.etat().vision);
    assert!(!moteur.tourne());
    plus_rien(&lieu);
    // « Arrêter » après un plantage : arrêté, sans erreur.
    moteur.arreter().await;
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    assert_eq!(moteur.erreur(), "");
}

async fn arret_sans_attendre_la_reponse() {
    let lieu = Lieu::new("reponse", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    let reponse = {
        let moteur = moteur.clone();
        tokio::spawn(async move { demander(&moteur, "lent").await })
    };
    attendre_vu("le modèle qui répond", || {
        if dites(&moteur, "Température : ") > 0 {
            Ok(())
        } else {
            Err("il attend")
        }
    })
    .await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < AU_PLUS, "{:?}", debut.elapsed());
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    plus_rien(&lieu);
    let (_, entiere) = tokio::time::timeout(AU_PLUS, reponse).await.unwrap().unwrap();
    assert!(!entiere);
}

async fn port_deja_pris() {
    let lieu = Lieu::new("port", json!({ "portPris": 1 }));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    assert_eq!(lieu.lancements().len(), 2);
    assert!(
        moteur
            .journal()
            .contains(&"Port déjà pris : nouvel essai sur un autre port.".to_string())
    );
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn modele_illisible() {
    let lieu = Lieu::new(
        "illisible",
        json!({ "sortie": { "code": 1, "dit": "llama_model_load: error loading model: error loading model architecture: unknown model architecture: 'zorglub'" } }),
    );
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    let etat = attendre_etat(&moteur, |etat| etat != EtatModele::Loading).await;
    assert_eq!(etat, EtatModele::Error);
    assert_eq!(
        moteur.erreur(),
        "Ce moteur llama.cpp ne sait pas lire ce modèle (architecture « zorglub »). Installez la version récente : \
         Paramètres › Application › Versions, ligne llama.cpp."
    );
    plus_rien(&lieu);
}

/// L'en-tête d'un modèle : ses mots, ses nombres, et ses tenseurs (32 octets chacun, écrits après).
fn entete(textes: &[(&str, &str)], nombres: &[(&str, u32)], tenseurs: &[&str]) -> Vec<u8> {
    fn mots(valeur: &str) -> Vec<u8> {
        let mut octets = (valeur.len() as u64).to_le_bytes().to_vec();
        octets.extend_from_slice(valeur.as_bytes());
        octets
    }
    let mut octets = b"GGUF".to_vec();
    octets.extend(3u32.to_le_bytes());
    octets.extend((tenseurs.len() as u64).to_le_bytes());
    octets.extend(((textes.len() + nombres.len()) as u64).to_le_bytes());
    for (cle, valeur) in textes {
        octets.extend(mots(cle));
        octets.extend(8u32.to_le_bytes());
        octets.extend(mots(valeur));
    }
    for (cle, valeur) in nombres {
        octets.extend(mots(cle));
        octets.extend(4u32.to_le_bytes());
        octets.extend(valeur.to_le_bytes());
    }
    for (rang, nom) in tenseurs.iter().enumerate() {
        octets.extend(mots(nom));
        octets.extend(1u32.to_le_bytes());
        octets.extend(8u64.to_le_bytes());
        octets.extend(0u32.to_le_bytes());
        octets.extend((rang as u64 * 32).to_le_bytes());
    }
    octets.resize(octets.len() + 32 * (tenseurs.len() + 1), 0);
    octets
}

/// Un modèle qui annonce une couche MTP sans ses poids : lancé tel quel. Un moteur qui le refuse est relancé une fois
/// avec cette couche retirée ; aucun fichier n'est écrit.
async fn un_modele_part_tel_quel_puis_corrige() {
    let modele = entete(
        &[
            ("general.architecture", "qwen35"),
            ("tokenizer.ggml.model", "gpt2"),
            ("tokenizer.chat_template", "{{ messages }}"),
        ],
        &[("qwen35.block_count", 4), ("qwen35.nextn_predict_layers", 1)],
        &["token_embd.weight", "blk.2.attn_norm.weight"],
    );
    for (refuse, lancements) in [(false, 1), (true, 2)] {
        let lieu = Lieu::new("mtp-absent", json!({ "refuseTelQuel": refuse }));
        std::fs::write(&lieu.modele, &modele).unwrap();
        let moteur = lieu.moteur();
        moteur.demarrer(lieu.lancement()).await.unwrap();
        pret(&moteur).await;
        let lances = lieu.lancements();
        assert_eq!(lances.len(), lancements);
        for (rang, lance) in lances.iter().enumerate() {
            let args: Vec<&str> = lance["args"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(Value::as_str)
                .collect();
            assert!(
                args.contains(&lieu.modele.to_str().unwrap()),
                "le fichier de l'utilisateur"
            );
            let corrige = args.contains(&"qwen35.block_count=int:3,qwen35.nextn_predict_layers=int:0");
            assert_eq!(corrige, rang == 1);
        }
        assert_eq!(std::fs::read(&lieu.modele).unwrap(), modele);
        moteur.arreter().await;
        plus_rien(&lieu);
    }
}

/// Une pièce d'un autre modèle n'est pas lancée ; ce que llama.cpp dit d'un fichier qu'il refuse est montré.
async fn le_refus_dit_ce_qu_est_le_fichier() {
    let lieu = Lieu::new("piece", json!({}));
    std::fs::write(
        &lieu.modele,
        entete(&[("general.architecture", "qwen4exp-mtp")], &[], &["eh_proj.weight"]),
    )
    .unwrap();
    let refus = lieu.moteur().demarrer(lieu.lancement()).await.unwrap_err();
    assert_eq!(
        refus.texte(),
        "« modele.gguf » est une pièce faite pour un autre modèle : il ne s’ouvre pas seul."
    );
    assert!(lieu.lancements().is_empty());
    for (dit, attendu) in [
        (
            "tensor 'blk.3.ffn_up.weight' data is not within the file bounds, model is corrupted or incomplete",
            "Le fichier de ce modèle est incomplet ou abîmé : aucun moteur ne peut l’ouvrir. Téléchargez-le de nouveau.",
        ),
        (
            "wrong number of tensors; expected 400, got 399",
            "Ce moteur llama.cpp ne sait pas lire ce modèle (il dit : « wrong number of tensors; expected 400, got 399 \
             »). Installez la version récente : Paramètres › Application › Versions, ligne llama.cpp.",
        ),
    ] {
        let dit = format!("llama_model_load: error loading model: {dit}");
        let lieu = Lieu::new("refus", json!({ "sortie": { "code": 1, "dit": dit } }));
        let moteur = lieu.moteur();
        moteur.demarrer(lieu.lancement()).await.unwrap();
        attendre_etat(&moteur, |etat| etat != EtatModele::Loading).await;
        assert_eq!(moteur.erreur(), attendu);
        plus_rien(&lieu);
    }
}

/// Le constat du dernier lancement de ce lieu (le seul : une clé par réglage).
fn constats(lieu: &Lieu) -> Vec<Value> {
    let lu = std::fs::read(lieu.dossier.join("moteur-constats.json")).unwrap_or_else(|_| b"{}".to_vec());
    let lu: serde_json::Map<String, Value> = serde_json::from_slice(&lu).unwrap();
    lu.into_iter().map(|(_, constat)| constat).collect()
}

/// Ses vitesses et ses mots devinés, que llama-server écrit après chaque réponse ; et son journal, sur le disque.
async fn ce_que_le_modele_a_montre_est_garde() {
    let lignes = [
        "slot print_timing: id  0 | task 0 | prompt eval time =     754.82 ms /  1678 tokens (    0.45 ms per token,  \
         2223.03 tokens per second)",
        "slot print_timing: id  0 | task 0 |        eval time =    3361.10 ms /   400 tokens (    8.42 ms per token,   \
         118.71 tokens per second)",
        "slot print_timing: id  0 | task 0 | draft acceptance = 0.99000 (  198 accepted /   200 generated), mean len =  \
         1.99",
    ];
    let lieu = Lieu::new("constats", json!({ "lignes": lignes }));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    attendre_vu("les mots devinés gardés", || {
        let constats = constats(&lieu);
        if constats.first().is_some_and(|constat| constat["proposes"] != 0) {
            Ok(())
        } else {
            Err(format!("{constats:?}"))
        }
    })
    .await;
    moteur.arreter().await;
    let constats = constats(&lieu);
    assert_eq!(constats.len(), 1);
    assert_eq!(
        constats[0]["reponses"],
        json!([[1678.0, 1678.0 / 2223.03, 400.0, 400.0 / 118.71]])
    );
    assert_eq!(constats[0]["lancements"], 1);
    assert_eq!(
        (&constats[0]["acceptes"], &constats[0]["proposes"]),
        (&json!(198), &json!(200))
    );
    let journal = std::fs::read_to_string(lieu.dossier.join("journaux").join("moteur.log")).unwrap();
    assert!(journal.contains("Chargement des fichiers locaux…") && journal.contains("118.71 tokens per second"));
    plus_rien(&lieu);
}

/// Le modèle est prêt, et sa carte n'a plus de place : dit, et la fois suivante il lui en laisse plus. Des couches
/// choisies à la main ne changent pas : l'utilisateur est prévenu.
async fn une_carte_pleine_est_dite_et_garde_plus_de_place() {
    let lieu = Lieu::new("pleine", json!({ "couches": 33 })).avec_fit_params();
    let pleine = || {
        Some(EtatCarte {
            totale: 12282.0 * MIO,
            libre: 60.0 * MIO,
            prise: 12222.0 * MIO,
        })
    };
    let avis_de = |moteur: Arc<Moteur>| async move {
        let avis = attendre_l_avis(&moteur, |avis| avis.contains("pleine")).await;
        moteur.arreter().await;
        avis
    };
    for marge in ["614", "1228"] {
        let moteur = lieu.moteur_avec(pleine());
        moteur.demarrer(lieu.lancement_dense()).await.unwrap();
        pret(&moteur).await;
        assert_eq!(
            avis_de(moteur).await,
            "La carte graphique est pleine : ce modèle répondra plus lentement. Axolithe y laissera plus de place au \
             prochain démarrage."
        );
        assert_eq!(lieu.lancements().pop().unwrap()["env"]["LLAMA_ARG_FIT_TARGET"], marge);
    }
    // De la place à revendre : une marge lui est rendue.
    let moteur = lieu.moteur_avec(carte_de(12282.0));
    moteur.demarrer(lieu.lancement_dense()).await.unwrap();
    pret(&moteur).await;
    attendre_vu("une marge rendue", || {
        let constats = constats(&lieu);
        if constats.first().is_some_and(|constat| constat["crans"] == 1) {
            Ok(())
        } else {
            Err(format!("{constats:?}"))
        }
    })
    .await;
    assert_eq!(moteur.etat().notice, "");
    moteur.arreter().await;
    let mut a_la_main = lieu.lancement_dense();
    a_la_main.couches_gpu = 20;
    for _ in 0..2 {
        let moteur = lieu.moteur_avec(pleine());
        moteur.demarrer(a_la_main.clone()).await.unwrap();
        pret(&moteur).await;
        assert_eq!(
            avis_de(moteur).await,
            "La carte graphique est pleine : ce modèle répondra plus lentement. Baissez son contexte ou ses couches GPU."
        );
        assert!(arguments_de(&lieu.lancements().pop().unwrap()).contains("--n-gpu-layers 20"));
    }
    plus_rien(&lieu);
}

/// Un modèle de chat de quatre couches, dont la dernière porte ce tenseur : celui de sa tête MTP, ou un autre.
fn modele_mtp(tete: &str) -> Vec<u8> {
    entete(
        &[
            ("general.architecture", "qwen35"),
            ("tokenizer.ggml.model", "gpt2"),
            ("tokenizer.chat_template", "{{ messages }}"),
        ],
        &[
            ("qwen35.block_count", 4),
            ("qwen35.nextn_predict_layers", 1),
            ("qwen35.embedding_length", 2048),
            ("qwen35.attention.head_count", 8),
        ],
        &["token_embd.weight", tete],
    )
}

/// L'aide d'un moteur qui sait deviner de ces façons.
fn aide_mtp(genres: &str) -> String {
    format!(
        "----- common params -----\n\n\
         -fit,  --fit [on|off]                   whether to adjust unset arguments to fit\n\
         --spec-type {genres}\n\
         \x20                                       comma-separated list of types of speculative decoding"
    )
}

const TETE_MTP: &str = "blk.3.nextn.eh_proj.weight";

/// « Deviner les mots suivants (MTP) : Toujours » : lancé avec, sa place comptée ; sans quand le modèle n'a pas de tête
/// (un en-tête qui ment), que le moteur ne sait pas faire ou refuse, ou que la carte n'a pas la place. C'est dit.
async fn les_mots_devines_quand_ils_sont_choisis() {
    for (nom, reglage, tete, choix, attendu, avis) in [
        (
            "mtp",
            json!({ "aide": aide_mtp("none,draft-simple,draft-mtp,ngram-mod") }),
            TETE_MTP,
            Mtp::Always,
            "--spec-type ngram-mod,draft-mtp --spec-draft-n-max 2",
            "",
        ),
        (
            "mtp-seule",
            json!({ "aide": aide_mtp("none,draft-mtp") }),
            TETE_MTP,
            Mtp::Always,
            "--spec-type draft-mtp --spec-draft-n-max 2",
            "",
        ),
        (
            "mtp-auto",
            json!({ "aide": aide_mtp("none,draft-mtp") }),
            TETE_MTP,
            Mtp::Auto,
            "",
            "",
        ),
        (
            "mtp-ment",
            json!({ "aide": aide_mtp("none,draft-mtp") }),
            "blk.2.attn_norm.weight",
            Mtp::Always,
            "",
            "Ce modèle ne sait pas deviner les mots suivants : il est lancé sans.",
        ),
        (
            "mtp-inconnu",
            json!({}),
            TETE_MTP,
            Mtp::Always,
            "",
            "Ce llama.cpp ne sait pas deviner les mots suivants : le modèle est lancé sans.",
        ),
        (
            "mtp-refuse",
            json!({ "aide": aide_mtp("none,draft-mtp"), "refuseMtp": true }),
            TETE_MTP,
            Mtp::Always,
            "",
            "Deviner les mots suivants arrête ce moteur : le modèle est lancé sans.",
        ),
    ] {
        let lieu = Lieu::new(nom, reglage);
        std::fs::write(&lieu.modele, modele_mtp(tete)).unwrap();
        let mut lancement = lieu.lancement();
        (lancement.couches_gpu, lancement.options.mtp) = (999, choix);
        let (lance, dit) = lancer_et_lire(&lieu, &lieu.moteur_avec(carte_de(24576.0)), lancement).await;
        let args = arguments_de(&lance);
        assert_eq!(args.contains("--spec-type"), !attendu.is_empty(), "{nom}");
        assert!(args.contains(attendu), "{nom} : {args}");
        assert_eq!(dit, avis, "{nom}");
        plus_rien(&lieu);
    }
}

/// « Deviner les mots suivants (MTP) : Automatique » : essayé un lancement sur deux, gardé quand les réponses le
/// prouvent, retiré quand il fait perdre du temps, que le moteur le refuse ou s'arrête. Rien n'en est dit.
async fn les_mots_devines_essayes_d_eux_memes() {
    let reponses = |vitesse: f64| {
        let mut dites = (0..20)
            .flat_map(|_| {
                [
                    "prompt eval time =     500.00 ms /  1000 tokens (    0.50 ms per token,  2000.00 tokens per second)"
                        .to_string(),
                    format!("eval time =    4000.00 ms /   400 tokens (   10.00 ms per token,  {vitesse:.2} tokens per second)"),
                ]
            })
            .collect::<Vec<_>>();
        dites.push(LU.to_string());
        dites
    };
    let aide = aide_mtp("none,draft-mtp");
    // Le modèle demande 11 Go : il est entier sur une carte de 24.
    let regle = |avec: f64| {
        json!({
            "aide": aide,
            "mesure": { "q8_0": ["CUDA0 7000 1860 300"] },
            "lignes": reponses(100.0),
            "lignesMtp": reponses(avec),
        })
    };
    let mut refus = regle(120.0);
    refus["refuseMtp"] = json!(true);
    // Tel qu'Axolithe est livré : jamais essayé, même quand il ferait gagner.
    let mut trop_gros = regle(120.0);
    trop_gros["mesure"] = json!({ "q8_0": ["CUDA0 27000 1860 300"] });
    // Six cas, chacun dans son lieu : ensemble, leurs quarante lancements ne font plus la queue.
    let cas = [
        ("mtp-livre", regle(120.0), [false; 6]),
        ("mtp-gagne", regle(120.0), [false, true, false, true, true, true]),
        ("mtp-egal", regle(102.0), [false, true, false, true, false, false]),
        ("mtp-perd", regle(60.0), [false, true, false, false, false, false]),
        // Une part au processeur : l'essai se sentirait.
        ("mtp-processeur", trop_gros, [false; 6]),
        // Refusé au deuxième lancement : relancé sans aussitôt, et plus jamais essayé.
        ("mtp-jamais", refus, [false, true, false, false, false, false]),
    ];
    join_all(cas.map(async |(nom, reglage, attendus)| {
        let mut lieu = Lieu::new(nom, reglage).avec_fit_params();
        lieu.mtp_essaye = nom != "mtp-livre";
        std::fs::write(&lieu.modele, modele_mtp(TETE_MTP)).unwrap();
        while lieu.lancements().len() < attendus.len() {
            let mut lancement = lieu.lancement();
            lancement.couches_gpu = 999;
            let moteur = lieu.moteur_avec(carte_de(24576.0));
            moteur.demarrer(lancement).await.unwrap();
            pret(&moteur).await;
            vitesses_lues(&moteur).await;
            assert_eq!(moteur.etat().notice, "", "{nom}");
            moteur.arreter().await;
        }
        let devines: Vec<bool> = lieu
            .lancements()
            .iter()
            .map(|lance| arguments_de(lance).contains("--spec-type"))
            .collect();
        assert_eq!(devines, attendus, "{nom}");
        plus_rien(&lieu);
    }))
    .await;
    // Il s'arrête en pleine réponse pendant un essai : le suivant est lancé sans, et ceux d'après aussi.
    let mut lieu = Lieu::new("mtp-tombe", regle(120.0)).avec_fit_params();
    lieu.mtp_essaye = true;
    std::fs::write(&lieu.modele, modele_mtp(TETE_MTP)).unwrap();
    for devine in [false, true, false, false] {
        let moteur = lieu.moteur_avec(carte_de(24576.0));
        let mut lancement = lieu.lancement();
        lancement.couches_gpu = 999;
        moteur.demarrer(lancement).await.unwrap();
        pret(&moteur).await;
        vitesses_lues(&moteur).await;
        let lance = lieu.lancements().pop().unwrap();
        assert_eq!(arguments_de(&lance).contains("--spec-type"), devine);
        if devine {
            demander(&moteur, "plante").await;
            attendre_etat(&moteur, |etat| etat == EtatModele::Error).await;
        }
        moteur.arreter().await;
    }
    plus_rien(&lieu);
}

/// Un modèle et le fichier DFLASH posé à côté de lui, dont la conversation prend 64 Mio par couche à 8 192 jetons ; son
/// moteur écrit dix réponses, à 100 jetons par seconde sans lui et à `avec` avec lui, qui devine alors juste une fois sur
/// quatre ; presque jamais quand il y perd.
fn lieu_dflash(nom: &str, avec: f64, couches: u32, plus: &Value) -> Lieu {
    let reponses = |vitesse: f64| {
        let ecrite = format!(
            "eval time =    4000.00 ms /   400 tokens (   10.00 ms per token,  {vitesse:.2} tokens per second)"
        );
        let justes = if vitesse < 100.0 { 14 } else { 175 };
        let devines = format!("draft acceptance = 0.25000 (  {justes} accepted /   700 generated), mean len =  1.68");
        let mut dites = vec![[ecrite, devines]; 10].concat();
        dites.push(LU.to_string());
        dites
    };
    let mut reglage = json!({
        "aide": faux::AIDE_DFLASH,
        "mesure": { "q8_0": ["CUDA0 7000 1860 300"] },
        "lignes": reponses(100.0),
        "lignesMtp": reponses(avec),
    });
    for (cle, valeur) in plus.as_object().unwrap() {
        reglage[cle] = valeur.clone();
    }
    let lieu = Lieu::new(nom, reglage).avec_fit_params();
    let (modele, dflash) = faux::modele_et_son_dflash(couches);
    std::fs::write(&lieu.modele, modele).unwrap();
    std::fs::write(lieu.dossier.join("dflash-modele.gguf"), dflash).unwrap();
    lieu
}

impl Lieu {
    /// Le modèle, toutes ses couches sur la carte.
    fn lancement_entier(&self) -> Lancement {
        Lancement {
            couches_gpu: 999,
            ..self.lancement()
        }
    }

    /// Pour chaque lancement : devine-t-il les mots suivants ?
    fn devines(&self) -> Vec<bool> {
        let lances = self.lancements();
        lances
            .iter()
            .map(|lance| arguments_de(lance).contains("--spec-type"))
            .collect()
    }
}

/// Le fichier DFLASH d'un modèle se trouve à côté de lui et sert dès le premier lancement, puis à chacun. Il devine presque
/// toujours à côté : retiré. Un moteur qui ne connaît pas une de ses options, une carte où il ne tient pas : le modèle est lancé
/// comme sans lui. Rien n'en est dit.
async fn le_fichier_dflash_sert_de_lui_meme() {
    let sans_option = |option: &str| json!({ "aide": faux::AIDE_DFLASH.replace(option, "autre") });
    let rien = json!({});
    let cas = [
        ("dflash-net", 180.0, 2, rien.clone(), 24576.0, [true; 4]),
        ("dflash-peu", 110.0, 2, rien.clone(), 24576.0, [true; 4]),
        (
            "dflash-perd",
            60.0,
            2,
            rien.clone(),
            24576.0,
            [true, false, false, false],
        ),
        // Le modèle y tient entier, mais pas avec 2 Gio de plus.
        ("dflash-serre", 180.0, 32, rien, 12282.0, [false; 4]),
        (
            "dflash-genre",
            180.0,
            2,
            sans_option("draft-dflash2"),
            24576.0,
            [false; 4],
        ),
        (
            "dflash-tirage",
            180.0,
            2,
            sans_option("probabilistic"),
            24576.0,
            [false; 4],
        ),
        // La mémoire manque avec lui : relancé sans aussitôt, essayé une seconde fois, puis plus.
        (
            "dflash-manque",
            180.0,
            2,
            json!({ "refuseMtp": "memoire" }),
            24576.0,
            [true, false, true, false],
        ),
    ];
    join_all(cas.map(async |(nom, avec, couches, plus, carte, attendus)| {
        let lieu = lieu_dflash(nom, avec, couches, &plus);
        while lieu.lancements().len() < attendus.len() {
            let moteur = lieu.moteur_avec(carte_de(carte));
            moteur.demarrer(lieu.lancement_entier()).await.unwrap();
            pret(&moteur).await;
            vitesses_lues(&moteur).await;
            assert_eq!(moteur.etat().notice, "", "{nom}");
            moteur.arreter().await;
        }
        assert_eq!(lieu.devines()[..4], attendus, "{nom}");
        if attendus[0] {
            let args = arguments_de(&lieu.lancements()[0]);
            let fichier = lieu.dossier.join("dflash-modele.gguf");
            let attendu = format!(
                "--spec-type draft-dflash2 --spec-draft-model {} --spec-draft-n-max 7 --spec-draft-sampling probabilistic",
                fichier.display()
            );
            assert!(args.contains(&attendu), "{nom} : {args}");
        }
        plus_rien(&lieu);
    }))
    .await;
}

/// Il fait tomber le moteur, en s'ouvrant ou en pleine réponse : ce moteur ne l'essaie plus, même à un autre contexte ; un
/// autre moteur, si. Un moteur arrêté en pleine réponse sans lui n'est pas à refaire.
async fn le_fichier_dflash_qui_fait_tomber_le_moteur() {
    for (nom, mots, plus) in [
        ("dflash-refuse", None, json!({ "refuseMtp": true })),
        ("dflash-tombe", Some("devine"), json!({})),
        ("dflash-deborde", Some("deborde"), json!({})),
    ] {
        let lieu = lieu_dflash(nom, 180.0, 2, &plus);
        let mut contextes = [8192, 16384, 16384].into_iter();
        let mut lancer = async || {
            let moteur = lieu.moteur_avec(carte_de(24576.0));
            let contexte = contextes.next().unwrap();
            let lancement = Lancement {
                contexte,
                ..lieu.lancement_entier()
            };
            moteur.demarrer(lancement).await.unwrap();
            pret(&moteur).await;
            vitesses_lues(&moteur).await;
            moteur
        };
        let moteur = lancer().await;
        if let Some(mots) = mots {
            demander(&moteur, mots).await;
            assert!(moteur.tombe_en_devinant().await);
            assert_eq!(moteur.etat_seul(), EtatModele::Error);
        }
        moteur.arreter().await;
        for _ in 0..2 {
            let moteur = lancer().await;
            demander(&moteur, "plante").await;
            assert!(!moteur.tombe_en_devinant().await);
            moteur.arreter().await;
        }
        let devines = lieu.devines();
        assert!(devines[0], "{nom}");
        assert!(devines[1..].iter().all(|devine| !devine), "{nom} : {devines:?}");
        // La version suivante de llama.cpp, dans son dossier : elle le reçoit aussitôt.
        let suivante = lieu.dossier.join("suivante");
        std::fs::create_dir(&suivante).unwrap();
        for fichier in std::fs::read_dir(&lieu.dossier)
            .unwrap()
            .map(|entree| entree.unwrap().path())
        {
            let nom = fichier.file_name().unwrap().to_string_lossy().into_owned();
            if nom.starts_with("llama-") {
                std::fs::copy(&fichier, suivante.join(nom)).unwrap();
            }
        }
        let moteur = lieu.moteur_avec(carte_de(24576.0));
        let lancement = Lancement {
            moteur: suivante
                .join(lieu.moteur.file_name().unwrap())
                .to_string_lossy()
                .into_owned(),
            ..lieu.lancement_entier()
        };
        let avant = lieu.devines().len();
        moteur.demarrer(lancement).await.unwrap();
        pret(&moteur).await;
        vitesses_lues(&moteur).await;
        moteur.arreter().await;
        assert!(lieu.devines()[avant], "{nom}");
        plus_rien(&lieu);
    }
}

/// « Toujours » : pris dès le premier lancement, sans tête MTP dans le modèle ; ce qui empêche de le suivre est dit.
async fn le_fichier_dflash_quand_il_est_choisi() {
    let inconnu = json!({ "aide": aide_mtp("none,draft-mtp") });
    for (nom, couches, plus, carte, devines, avis) in [
        ("dflash-choisi", 2, json!({}), 24576.0, &[true, true][..], ""),
        (
            "dflash-inconnu",
            2,
            inconnu,
            24576.0,
            &[false, false],
            "Ce llama.cpp ne sait pas deviner les mots suivants : le modèle est lancé sans.",
        ),
        (
            "dflash-sans-place",
            32,
            json!({}),
            12282.0,
            &[false, false],
            "La carte graphique n’a pas la place de deviner les mots suivants : le modèle est lancé sans.",
        ),
        // Refusé une fois : relancé sans, puis plus jamais demandé à ce moteur, et c'est dit à chaque fois.
        (
            "dflash-choisi-refuse",
            2,
            json!({ "refuseMtp": true }),
            24576.0,
            &[true, false, false],
            "Deviner les mots suivants arrête ce moteur : le modèle est lancé sans.",
        ),
    ] {
        let lieu = lieu_dflash(nom, 180.0, couches, &plus);
        let mut lancement = lieu.lancement_entier();
        lancement.options.mtp = Mtp::Always;
        for _ in 0..2 {
            let (_, dit) = lancer_et_lire(&lieu, &lieu.moteur_avec(carte_de(carte)), lancement.clone()).await;
            assert_eq!(dit, avis, "{nom}");
        }
        assert_eq!(lieu.devines(), devines, "{nom}");
        // « Jamais » : jamais.
        lancement.options.mtp = Mtp::Never;
        let (lance, dit) = lancer_et_lire(&lieu, &lieu.moteur_avec(carte_de(carte)), lancement).await;
        assert!(!arguments_de(&lance).contains("--spec-type") && dit.is_empty(), "{nom}");
        plus_rien(&lieu);
    }
}

/// Sur deux cartes, sa place compte aussi : pris quand elles tiennent le modèle et lui, laissé quand elles ne tiennent que
/// le modèle.
async fn le_fichier_dflash_sur_deux_cartes() {
    let mesure = json!({ "mesure": {
        "q8_0": ["CUDA0 7000 400 300", "CUDA1 7000 400 300"],
    } });
    for (couches, pris) in [(2, true), (80, false)] {
        let lieu = lieu_dflash("dflash-deux", 180.0, couches, &mesure);
        for _ in 0..2 {
            let deux = Peripheriques {
                cpu: false,
                cards: vec![RTX4070.into(), RTX3090.into()],
                env: Vec::new(),
                card: None,
                several: true,
            };
            let moteur = lieu.moteur_sur(carte_de(12282.0), Some(deux), Arc::default());
            moteur.demarrer(lieu.lancement_entier()).await.unwrap();
            pret(&moteur).await;
            vitesses_lues(&moteur).await;
            assert!(moteur.pose().unwrap().entier, "{couches}");
            moteur.arreter().await;
        }
        assert_eq!(lieu.devines(), [pris; 2], "{couches}");
        plus_rien(&lieu);
    }
}

/// Un modèle qui dit accepter 64 K : demandé à 128 K, il est refusé avant tout lancement et son plafond est dit ;
/// à 64 K, il démarre.
async fn hors_contexte() {
    let lieu = Lieu::new("hors-contexte", json!({}));
    let octets = entete(
        &[("general.architecture", "llama")],
        &[("llama.context_length", 65_536)],
        &[],
    );
    std::fs::write(&lieu.modele, octets).unwrap();
    let moteur = lieu.moteur();
    let refus = moteur
        .demarrer(Lancement {
            contexte: 131_072,
            ..lieu.lancement()
        })
        .await
        .unwrap_err();
    assert_eq!(
        refus.texte(),
        "Hors contexte : ce modèle accepte au plus 65\u{202F}536 tokens."
    );
    assert_eq!(moteur.etat_seul(), EtatModele::Error);
    assert_eq!(moteur.erreur(), refus.texte());
    assert!(lieu.lancements().is_empty());
    moteur
        .demarrer(Lancement {
            contexte: 65_536,
            ..lieu.lancement()
        })
        .await
        .unwrap();
    pret(&moteur).await;
    moteur.arreter().await;
    plus_rien(&lieu);
}

/// Un Qwen4 de l'en-tête du vrai (36 Go, sans poids) : son placement est compté par Axolithe.
fn qwen4(dossier: &Path) -> PathBuf {
    fn mots(valeur: &str) -> Vec<u8> {
        let mut octets = (valeur.len() as u64).to_le_bytes().to_vec();
        octets.extend_from_slice(valeur.as_bytes());
        octets
    }
    let textes = [("general.architecture", "qwen4exp"), ("general.name", "Qwen4-35B-A3B")];
    let nombres = [
        ("qwen4exp.block_count", 41u32),
        ("qwen4exp.nextn_predict_layers", 1),
        ("qwen4exp.embedding_length", 2048),
        ("qwen4exp.attention.head_count_kv", 2),
        ("qwen4exp.attention.key_length", 256),
        ("qwen4exp.attention.value_length", 256),
        ("qwen4exp.ssm.inner_size", 4096),
        ("qwen4exp.ssm.state_size", 128),
        ("qwen4exp.expert_count", 256),
    ];
    let mio = 1024 * 1024;
    let mut tenseurs: Vec<(String, u64)> = vec![
        ("token_embd.weight".into(), 286_064_640),
        ("per_layer_token_embd.weight".into(), 14_080_315_392),
        ("output.weight".into(), 400 * mio),
    ];
    for couche in 0..41u32 {
        let attention = couche % 4 == 3 || couche == 40;
        tenseurs.push((
            format!("blk.{couche}.ffn_gate_inp.weight"),
            30_513_561 - if attention { 589_824 } else { 0 },
        ));
        if attention {
            tenseurs.push((format!("blk.{couche}.attn_k.weight"), 589_824));
        }
        let large = b"11111001001001001001001001001001001111111"[couche as usize] == b'1';
        tenseurs.push((
            format!("blk.{couche}.ffn_down_exps.weight"),
            if large { 220_200_960 } else { 150_994_944 },
        ));
        tenseurs.push((format!("blk.{couche}.ffn_gate_exps.weight"), 150_994_944));
        tenseurs.push((format!("blk.{couche}.ffn_up_exps.weight"), 150_994_944));
    }
    let mut octets = b"GGUF".to_vec();
    octets.extend(3u32.to_le_bytes());
    octets.extend((tenseurs.len() as u64 + 1).to_le_bytes());
    octets.extend(((textes.len() + nombres.len()) as u64).to_le_bytes());
    for (cle, valeur) in textes {
        octets.extend(mots(cle));
        octets.extend(8u32.to_le_bytes());
        octets.extend(mots(valeur));
    }
    for (cle, valeur) in nombres {
        octets.extend(mots(cle));
        octets.extend(4u32.to_le_bytes());
        octets.extend(valeur.to_le_bytes());
    }
    let mut position = 0u64;
    for (nom, taille) in tenseurs.iter().chain(std::iter::once(&("end.marker".to_string(), 0))) {
        octets.extend(mots(nom));
        octets.extend(1u32.to_le_bytes());
        octets.extend(1u64.to_le_bytes());
        octets.extend(0u32.to_le_bytes());
        octets.extend(position.to_le_bytes());
        position += taille;
    }
    octets.extend(vec![0; 64]);
    let chemin = dossier.join("Qwen4-35B-A3B-Q4_K_M.gguf");
    std::fs::write(&chemin, octets).unwrap();
    chemin
}

fn carte_de_12_go() -> Option<EtatCarte> {
    Some(EtatCarte {
        totale: 12282.0 * 1024.0 * 1024.0,
        libre: 11000.0 * 1024.0 * 1024.0,
        prise: 1282.0 * 1024.0 * 1024.0,
    })
}

async fn memoire_insuffisante_puis_assez() {
    let lieu = Lieu::new("memoire", json!({ "memoire": 2, "version": "version: 13010 (faux)" }));
    let modele = qwen4(&lieu.dossier);
    let moteur = lieu.moteur_avec(carte_de_12_go());
    let mut lancement = lieu.lancement();
    lancement.modele = modele.to_string_lossy().into_owned();
    lancement.couches_gpu = 999;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    let lances = lieu.lancements();
    assert_eq!(lances.len(), 3, "deux nouveaux essais");
    let sur_le_processeur = |lance: &Value| {
        lance["args"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|arg| arg.as_str().is_some_and(|arg| arg.contains("=CPU")))
            .count()
    };
    assert!(sur_le_processeur(&lances[2]) >= sur_le_processeur(&lances[0]));
    assert_ne!(
        lances[0]["args"], lances[2]["args"],
        "chaque essai met plus sur le processeur"
    );
    let journal = moteur.journal();
    assert_eq!(
        journal
            .iter()
            .filter(|ligne| ligne.starts_with("Mémoire insuffisante : nouvel essai"))
            .count(),
        2
    );
    moteur.arreter().await;
    plus_rien(&lieu);
}

async fn memoire_insuffisante_toujours() {
    let lieu = Lieu::new(
        "memoire-toujours",
        json!({ "memoire": 99, "version": "version: 13010 (faux)" }),
    );
    let modele = qwen4(&lieu.dossier);
    let moteur = lieu.moteur_avec(carte_de_12_go());
    let mut lancement = lieu.lancement();
    lancement.modele = modele.to_string_lossy().into_owned();
    lancement.couches_gpu = 999;
    moteur.demarrer(lancement).await.unwrap();
    let etat = attendre_etat(&moteur, |etat| etat != EtatModele::Loading).await;
    assert_eq!(etat, EtatModele::Error);
    assert_eq!(lieu.lancements().len(), 3);
    assert_eq!(moteur.erreur(), MANQUE);
    plus_rien(&lieu);
}

/// La carte elle-même a une erreur pendant l'ouverture (le code 3221226505, vu le 23/12) : un seul nouvel essai, un cran plus
/// bas. Encore : ce que le moteur en dit, et rien ne tourne en boucle.
async fn une_erreur_de_la_carte_est_reessayee_une_fois() {
    for (nom, fois) in [("erreur-carte", 1), ("erreur-carte-toujours", 99)] {
        let lieu = Lieu::new(nom, json!({ "erreurCarte": fois, "version": "version: 13010 (faux)" }));
        let moteur = lieu.moteur_avec(carte_de_12_go());
        let mut lancement = lieu.lancement();
        lancement.modele = qwen4(&lieu.dossier).to_string_lossy().into_owned();
        lancement.couches_gpu = 999;
        moteur.demarrer(lancement).await.unwrap();
        let etat = attendre_etat(&moteur, |etat| etat != EtatModele::Loading).await;
        let lances = lieu.lancements();
        assert_eq!(lances.len(), 2, "{nom}");
        assert_ne!(
            lances[0]["args"], lances[1]["args"],
            "le nouvel essai laisse plus de place"
        );
        let journal = moteur.journal();
        let dits = journal
            .iter()
            .filter(|ligne| ligne.starts_with("Erreur de la carte graphique"));
        assert_eq!(dits.count(), 1, "{journal:?}");
        if fois == 1 {
            assert_eq!(etat, EtatModele::Ready, "{journal:?}");
        } else {
            assert_eq!(etat, EtatModele::Error);
            let erreur = moteur.erreur();
            assert!(
                erreur.starts_with("La carte graphique a eu une erreur en ouvrant ce modèle.")
                    && erreur.contains("« CUDA error: unknown error »"),
                "{erreur}"
            );
            assert!(!cfg!(windows) || erreur.contains("(code 3221226505)"), "{erreur}");
        }
        moteur.arreter().await;
        plus_rien(&lieu);
    }
}

/// Une ouverture arrêtée ne se lit plus comme une ouverture bloquée.
async fn un_arret_dit_sa_raison_dans_le_journal() {
    let lieu = Lieu::new("raison", json!({ "chargement": 600_000 }));
    let moteur = lieu.moteur();
    let lignes = || {
        let journal = std::fs::read_to_string(lieu.dossier.join("journaux").join("moteur.log")).unwrap();
        let arrets = journal
            .lines()
            .filter(|ligne| ligne.contains("arrêté"))
            .map(|ligne| ligne[20..].to_string());
        arrets.collect::<Vec<_>>()
    };
    let debut = Instant::now();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    moteur.arreter_pour(Raison::ModeleEnLigne).await;
    // Les secondes entières passées à s’ouvrir : au plus celles que l’essai a lui-même vues passer.
    let au_plus = debut.elapsed().as_secs();
    let dites = lignes();
    let premiere = (0..=au_plus)
        .map(|s| format!("Ouverture arrêtée après {s} s : un modèle en ligne a été choisi."))
        .find(|ligne| dites.first() == Some(ligne))
        .unwrap_or_else(|| panic!("au plus {au_plus} s : {dites:?}"));
    assert_eq!(dites, [premiere.as_str()]);
    // Déjà arrêté : rien de plus à dire.
    moteur.arreter_pour(Raison::Fermeture).await;
    assert_eq!(lignes(), [premiere.as_str()]);
    plus_rien(&lieu);
    let reglage = json!({ "journal": lieu.dossier.join("lancements.jsonl") });
    std::fs::write(lieu.dossier.join("llama-server.json"), reglage.to_string()).unwrap();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    moteur.arreter_pour(Raison::Fermeture).await;
    assert_eq!(lignes(), [premiere.as_str(), "Modèle arrêté : Axolithe se ferme."]);
    plus_rien(&lieu);
}

/// Un autre programme remplit la 3090 : l'utilisateur l'apprend, et le lit encore une fois le modèle ouvert. Rien quand c'est
/// Axolithe lui-même qui la tient, ni quand il ne le demande pas.
async fn une_carte_occupee_par_un_autre_est_dite() {
    for (a_axolithe, dite) in [(0.0, true), (20.0 * GIO, false), (f64::INFINITY, false)] {
        let lieu = Lieu::new("carte-occupee", json!({ "version": "version: 13010 (faux)" }));
        let mut options = la_grande_carte_est_remplie();
        options.lire_tenue = Some(Arc::new(move |carte| {
            let nom = if carte == Some(RTX3090) {
                "RTX 3090"
            } else {
                "RTX 4070 SUPER"
            };
            Some(Tenue {
                nom: nom.into(),
                a_axolithe: if carte == Some(RTX3090) { a_axolithe } else { 0.0 },
            })
        }));
        let moteur = Moteur::new(options);
        let mut lancement = lieu.lancement();
        lancement.modele = qwen4(&lieu.dossier).to_string_lossy().into_owned();
        lancement.couches_gpu = 999;
        lancement.contexte = 65536;
        moteur.demarrer(lancement).await.unwrap();
        pret(&moteur).await;
        let etat = moteur.etat();
        let attendue = "Un autre programme occupe la RTX 3090 (24 Go sur 24) : ce modèle sera plus lent. Fermez-le, puis \
                        rouvrez le modèle.";
        assert_eq!(etat.carte_occupee.as_deref(), dite.then_some(attendue));
        assert_eq!(etat.notice.contains(attendue), dite, "{}", etat.notice);
        moteur.arreter().await;
        assert_eq!(moteur.etat().carte_occupee, None);
        plus_rien(&lieu);
    }
}

/// Le dernier argument `nom` de ce lancement.
fn valeur_de(lance: &Value, nom: &str) -> Option<String> {
    let args = lance["args"].as_array().unwrap();
    let rang = args.iter().rposition(|arg| arg == nom)?;
    Some(args[rang + 1].as_str().unwrap().to_string())
}

/// Qwen4 et ses 524 288 jetons sur une carte de 12 Go, dont `libre(moteur)` Mio sont libres : `moteur` est le
/// numéro du dernier programme vu en train de lire (il a lu `lus`), 0 avant. Un contexte où la conversation et les calculs prennent 8 Go après les poids.
fn moteur_qui_lit(
    lieu: &Lieu,
    lus: Option<u64>,
    libre: impl Fn(u32) -> f64 + Send + Sync + 'static,
) -> (Arc<Moteur>, Lancement) {
    let modele = qwen4(&lieu.dossier);
    let lecteur = Arc::new(AtomicU32::new(0));
    let vu = lecteur.clone();
    let moteur = Moteur::new(Options {
        lire_carte: Arc::new(move |_| {
            let libre = libre(lecteur.load(Ordering::SeqCst)) * MIO;
            Box::pin(async move {
                Some(EtatCarte {
                    totale: 12282.0 * MIO,
                    libre,
                    prise: 12282.0 * MIO - libre,
                })
            })
        }),
        lire_memoire: Arc::new(|| Memoire {
            totale: 64.0 * GIO,
            libre: 48.0 * GIO,
        }),
        lire_lus: Arc::new(move |pid| {
            vu.store(pid, Ordering::SeqCst);
            lus
        }),
        ..systeme()
    });
    let mut lancement = lieu.lancement();
    lancement.modele = modele.to_string_lossy().into_owned();
    lancement.couches_gpu = 999;
    lancement.contexte = 524_288;
    (moteur, lancement)
}

const PLACE_PARTIE: &str = "Un autre programme a pris la place pendant l’ouverture";

fn dites(moteur: &Moteur, debut: &str) -> usize {
    let journal = moteur.journal();
    journal.iter().filter(|ligne| ligne.starts_with(debut)).count()
}

/// Attend que les vitesses écrites par le faux, closes par `LU`, soient comptées. « Prêt » ne le dit pas : sa sortie est
/// lue au fil de l'eau, et ce qui ne l'est pas encore à l'arrêt ne compte pas.
async fn vitesses_lues(moteur: &Moteur) {
    attendre_vu("les vitesses lues", || {
        if dites(moteur, LU) > 0 {
            Ok(())
        } else {
            Err(format!("{:?}", moteur.journal()))
        }
    })
    .await;
}

/// Un autre programme prend la carte pendant que le modèle est lu : l'ouverture est arrêtée sans attendre son échec, et
/// l'essai suivant part de la place qui reste, au même contexte. Rien n'est compté comme un manque de mémoire.
async fn la_place_partie_pendant_l_ouverture() {
    let reglage = json!({ "chargement": 5000, "version": "version: 13010 (faux)", "aide": RESERVE });
    let lieu = Lieu::new("place-partie", reglage);
    let (moteur, lancement) = moteur_qui_lit(
        &lieu,
        Some(4 << 30),
        |lecteur| {
            if lecteur == 0 { 11_000.0 } else { 5500.0 }
        },
    );
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    let lances = lieu.lancements();
    assert_eq!(lances.len(), 2, "{:?}", moteur.journal());
    let en_vive = |lance: &Value| arguments_de(lance).contains("--no-kv-offload");
    assert!(!en_vive(&lances[0]) && en_vive(&lances[1]), "{lances:?}");
    for lance in &lances {
        assert_eq!(valeur_de(lance, "--ctx-size").as_deref(), Some("524288"));
    }
    assert_eq!(dites(&moteur, PLACE_PARTIE), 1);
    assert_eq!(dites(&moteur, "Mémoire insuffisante"), 0);
    moteur.arreter().await;
    plus_rien(&lieu);
}

/// Sans savoir ce que le moteur a lu, il finit ; de même quand il lit le fichier à travers la mémoire vive, où ce qu'il a
/// lu ne se compte pas ; et la place qui part à chaque fois n'arrête que deux ouvertures.
async fn l_ouverture_finit_au_moindre_doute() {
    let sans_allegement = "-fit,  --fit [on|off]    whether to adjust";
    for (lus, aide, lancements) in [
        (None, RESERVE, 1),
        (Some(4 << 30), sans_allegement, 1),
        (Some(4 << 30), RESERVE, 3),
    ] {
        let reglage = json!({ "chargement": 4000, "version": "version: 13010 (faux)", "aide": aide });
        let lieu = Lieu::new("place-doute", reglage);
        // La place revient dès que le moteur est arrêté : chaque essai repart de la même.
        let (moteur, lancement) = moteur_qui_lit(&lieu, lus, |lecteur| {
            let lit = lecteur != 0 && axolithe_machine::processus::vivant(lecteur);
            if lit { 1000.0 } else { 11_000.0 }
        });
        moteur.demarrer(lancement).await.unwrap();
        pret(&moteur).await;
        assert_eq!(lieu.lancements().len(), lancements, "{:?}", moteur.journal());
        assert_eq!(dites(&moteur, PLACE_PARTIE), lancements - 1);
        moteur.arreter().await;
        plus_rien(&lieu);
    }
}

/// La conversation ne tient pas sur la carte : la page dit qu'il sera plus lent, et avec quel contexte il ne le serait pas.
/// Le modèle s'ouvre au contexte réglé.
async fn un_contexte_plus_petit_est_propose_jamais_pris() {
    let lieu = Lieu::new("propose", json!({ "version": "version: 13010 (faux)" }));
    let (moteur, mut lancement) = moteur_qui_lit(&lieu, None, |_| 5500.0);
    moteur.demarrer(lancement.clone()).await.unwrap();
    pret(&moteur).await;
    let etat = moteur.etat();
    assert_eq!(etat.contexte_propose, Some(131_072), "{}", etat.notice);
    assert!(
        etat.notice
            .ends_with("Avec un contexte de 131\u{202F}072 tokens, il irait plus vite."),
        "{}",
        etat.notice
    );
    assert_eq!(
        valeur_de(&lieu.lancements()[0], "--ctx-size").as_deref(),
        Some("524288")
    );
    moteur.arreter().await;
    assert_eq!(moteur.etat().contexte_propose, None, "arrêté : plus rien à proposer");
    // Accepté : rien à dire de plus.
    lancement.contexte = 131_072;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    let etat = moteur.etat();
    assert_eq!((etat.contexte_propose, etat.notice.as_str()), (None, ""));
    moteur.arreter().await;
    plus_rien(&lieu);
}

/// Ce que llama-server écrit après les vitesses d'une réponse.
const LU: &str = "slot release: id  0 | task 0 | stop processing";

/// Un modèle qui a lu `jetons` jetons, à 200 par seconde, et dont le moteur sait garder la conversation : prêt.
async fn modele_qui_a_lu(nom: &str, jetons: u64, plus: Value) -> (Lieu, Arc<Moteur>, Lancement) {
    modele_sur_ce_disque(0.5, nom, jetons, plus).await
}

/// … sur un disque dont cette part est libre.
async fn modele_sur_ce_disque(libre: f64, nom: &str, jetons: u64, plus: Value) -> (Lieu, Arc<Moteur>, Lancement) {
    let mut reglage = json!({
        "jetons": jetons,
        "aide": "--slot-save-path PATH   path to save slot kv cache (default: disabled)",
        "version": "version: 13465 (faux)",
        "lignes": ["slot print_timing: id  0 | task 0 | prompt eval time =   10000.00 ms /  2000 tokens (    5.00 ms per \
                    token,   200.00 tokens per second)",
                   "slot print_timing: id  0 | task 0 |        eval time =      50.00 ms /     5 tokens (   10.00 ms per \
                    token,   100.00 tokens per second)",
                   LU],
    });
    for (cle, valeur) in plus.as_object().unwrap() {
        reglage[cle] = valeur.clone();
    }
    let mut lieu = Lieu::new(nom, reglage);
    lieu.disque = libre;
    let modele = qwen4(&lieu.dossier);
    let moteur = lieu.moteur_avec(carte_de_12_go());
    let mut lancement = lieu.lancement();
    lancement.modele = modele.to_string_lossy().into_owned();
    lancement.couches_gpu = 999;
    lancement.contexte = 65_536;
    moteur.demarrer(lancement.clone()).await.unwrap();
    pret(&moteur).await;
    attendre_vu("la vitesse de lecture lue", || {
        let vue = dites(&moteur, LU) == 1;
        if vue {
            Ok(())
        } else {
            Err(format!("{:?}", moteur.journal()))
        }
    })
    .await;
    (lieu, moteur, lancement)
}

/// Ce que le faux a gardé et repris, et si le fichier est encore là.
fn gardees(lieu: &Lieu) -> (Vec<(String, bool)>, bool) {
    let journal = std::fs::read_to_string(lieu.dossier.join("slots.jsonl")).unwrap_or_default();
    let notes = journal.lines().map(|ligne| {
        let note: Value = serde_json::from_str(ligne).unwrap();
        (note["action"].as_str().unwrap().to_string(), note["fait"] == true)
    });
    (
        notes.collect(),
        lieu.dossier.join("gardee").join("conversation.bin").is_file(),
    )
}

const REPRISE: &str = "Conversation reprise où elle en était";

/// Une création prend la carte : la conversation attend sur le disque, et le modèle la reprend en revenant. Elle n'y est
/// plus ensuite.
async fn la_conversation_attend_la_fin_d_une_creation() {
    let (lieu, moteur, lancement) = modele_qui_a_lu("reprise", 5_000, json!({})).await;
    for tour in 1..=2 {
        moteur.ceder(Some(0)).await;
        assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
        assert!(gardees(&lieu).1, "gardée : {:?}", gardees(&lieu));
        // Une seconde création avant qu'il soit revenu : elle attend toujours.
        moteur.ceder(Some(0)).await;
        assert!(gardees(&lieu).1);
        moteur.demarrer(lancement.clone()).await.unwrap();
        pret(&moteur).await;
        let (notes, la) = gardees(&lieu);
        assert_eq!((notes.len(), la), (2 * tour, false), "{notes:?}");
        assert_eq!(notes.last().unwrap(), &("restore".to_string(), true));
        assert_eq!(dites(&moteur, REPRISE), 1);
    }
    // L'utilisateur l'arrête : rien n'est gardé.
    moteur.arreter().await;
    assert_eq!(gardees(&lieu).0.len(), 4);
    plus_rien(&lieu);
}

/// Ce que toutes les conversations lisent d'abord : à la prochaine ouverture, le modèle le lit d'avance et le garde ; aux
/// suivantes, même à un autre contexte, il l'a déjà quand il se dit prêt. La conversation d'une création passe avant.
async fn le_debut_commun_n_est_lu_qu_une_fois() {
    let gabarit = json!({ "gabarit": { "pense": true }, "decoupe": true });
    let (lieu, moteur, mut lancement) = modele_qui_a_lu("debut", 5_000, gabarit).await;
    let corps = json!({
        "messages": [{ "role": "system", "content": "Axolithe".repeat(100) }, { "role": "user", "content": "Bonjour" }],
        "tools": [{ "name": "outil", "description": "a".repeat(6000) }],
    });
    let pour = Pour {
        conversation: true,
        historique: false,
    };
    let arret = axolithe_core::Annulation::new();
    let actions = || -> Vec<String> { gardees(&lieu).0.into_iter().map(|(action, _)| action).collect() };
    moteur
        .preparer_la_place(axolithe_core::file::Case::default(), &corps, pour, &arret)
        .await;
    assert!(actions().is_empty(), "rien n'est encore gardé");
    moteur.arreter().await;
    moteur.demarrer(lancement.clone()).await.unwrap();
    pret(&moteur).await;
    moteur.debut_voulu().await;
    moteur.lire_le_debut(0).await;
    assert_eq!(actions(), ["save", "erase"]);
    let gardes = || {
        let fichiers = std::fs::read_dir(lieu.dossier.join("gardee")).unwrap();
        let noms = fichiers.map(|fichier| fichier.unwrap().file_name().into_string().unwrap());
        noms.filter(|nom| nom.ends_with(".bin")).collect::<Vec<_>>()
    };
    attendre_vu("le début a son nom", || {
        let gardes = gardes();
        if gardes.len() == 1 {
            Ok(())
        } else {
            Err(format!("{gardes:?}"))
        }
    })
    .await;
    lancement.contexte = 131_072;
    for tour in 1..=2 {
        moteur.arreter().await;
        moteur.demarrer(lancement.clone()).await.unwrap();
        pret(&moteur).await;
        assert_eq!(actions().len(), 2 + tour, "{:?}", actions());
        assert_eq!(actions().last().unwrap(), "restore");
    }
    moteur
        .preparer_la_place(axolithe_core::file::Case::default(), &corps, pour, &arret)
        .await;
    assert_eq!(actions().len(), 4, "il l'a déjà");
    moteur.ceder(Some(0)).await;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    assert_eq!(actions()[4..], ["save", "restore"], "la conversation seule");
    assert_eq!(dites(&moteur, REPRISE), 1);
    assert_eq!(gardes().len(), 1);
    moteur.arreter().await;
    plus_rien(&lieu);
}

/// Trop courte pour y gagner, sans historique, un autre réglage, une reprise refusée, une conversation effacée : relue,
/// et rien n'en reste sur le disque.
async fn la_conversation_est_relue_sans_un_mot() {
    let (lieu, moteur, _) = modele_qui_a_lu("reprise-courte", 100, json!({})).await;
    moteur.ceder(Some(0)).await;
    assert_eq!(gardees(&lieu), (vec![], false));
    let (lieu, moteur, _) = modele_qui_a_lu("reprise-sans", 5_000, json!({})).await;
    moteur.ceder(None).await;
    assert_eq!(gardees(&lieu), (vec![], false));
    let save = ("save".to_string(), true);
    let (lieu, moteur, mut lancement) = modele_qui_a_lu("reprise-autre", 5_000, json!({})).await;
    moteur.ceder(Some(0)).await;
    lancement.contexte = 131_072;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    assert_eq!(gardees(&lieu), (vec![save.clone()], false));
    assert_eq!(dites(&moteur, REPRISE), 0);
    moteur.arreter().await;
    let refuse = json!({ "refuseReprise": true });
    let (lieu, moteur, lancement) = modele_qui_a_lu("reprise-refusee", 5_000, refuse).await;
    moteur.ceder(Some(0)).await;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    assert_eq!(gardees(&lieu), (vec![save, ("restore".to_string(), false)], false));
    assert_eq!((dites(&moteur, REPRISE), moteur.erreur()), (0, String::new()));
    moteur.ceder(Some(0)).await;
    assert!(gardees(&lieu).1);
    moteur.oublier_la_conversation();
    assert!(!lieu.dossier.join("gardee").exists());
}

/// Un disque presque plein ne reçoit rien : ni la conversation d'une création, ni le début commun. Tout est relu.
async fn sur_un_disque_presque_plein_rien_ne_se_garde() {
    let gabarit = json!({ "gabarit": { "pense": true }, "decoupe": true });
    for (libre, attendu) in [(0.01, false), (0.5, true)] {
        let (lieu, moteur, lancement) = modele_sur_ce_disque(libre, "disque", 5_000, gabarit.clone()).await;
        moteur.ceder(Some(0)).await;
        let (notes, la) = gardees(&lieu);
        assert_eq!(
            (notes.len(), la),
            (usize::from(attendu), attendu),
            "{libre} : {notes:?}"
        );
        moteur.demarrer(lancement).await.unwrap();
        pret(&moteur).await;
        assert_eq!(dites(&moteur, REPRISE), usize::from(attendu), "{libre}");
        moteur.arreter().await;
        plus_rien(&lieu);
    }
}

async fn dictee_ses_fils_et_son_cache() {
    let lieu = Lieu::new("dictee", json!({}));
    let moteur = lieu.moteur();
    let mut lancement = lieu.lancement();
    lancement.contexte = 4096;
    lancement.threads = Some(8);
    lancement.threads_batch = Some(14);
    lancement.cache_des_prompts = false;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    let lance = &lieu.lancements()[0];
    let args: Vec<String> = serde_json::from_value(lance["args"].clone()).unwrap();
    assert_eq!(
        args[18..].join(" "),
        "--jinja --reasoning-format deepseek --offline --threads 8 --threads-batch 14 --no-mmproj-offload"
    );
    assert_eq!(lance["env"]["LLAMA_ARG_CACHE_RAM"], "0");
    moteur.arreter().await;
}

async fn compte_du_contexte() {
    let lieu = Lieu::new("contexte", json!({}));
    let moteur = lieu.moteur();
    moteur.demarrer(lieu.lancement()).await.unwrap();
    pret(&moteur).await;
    let adresse = moteur.adresse().unwrap();
    let client = moteur.client().unwrap().clone();
    let compte = axolithe_engines::contexte::compter(
        &client,
        &adresse,
        &json!({ "messages": [{ "role": "user", "content": "Bonjour" }] }),
    )
    .await
    .unwrap();
    assert_eq!(
        serde_json::to_value(compte).unwrap(),
        json!({ "used": 321, "precision": "exact" })
    );
    moteur.arreter().await;
}

const RTX4070: &str = "GPU-4070bbbb-0000-0000-0000-000000000000";

/// Ce que le bloc des cartes donne au modèle de chat sur un ordinateur de deux cartes : la 4070 seule.
fn sur_la_4070() -> Option<Peripheriques> {
    Some(Peripheriques {
        cpu: false,
        cards: vec![RTX4070.into()],
        env: vec![("CUDA_VISIBLE_DEVICES".into(), RTX4070.into())],
        card: Some(RTX4070.into()),
        several: false,
    })
}

/// Le temps laissé à la pose pour se dire entière quand elle ne doit pas l'être.
const PAS_ENTIER: Duration = Duration::from_secs(2);

/// Ce que la pose dit, une fois la ligne de llama.cpp lue (elle arrive en chargeant, lue au fil de l'eau).
async fn entier_apres(moteur: &Moteur, patience: Duration) -> bool {
    let fin = Instant::now() + patience;
    loop {
        let entier = moteur.pose().unwrap().entier;
        if entier || Instant::now() > fin {
            return entier;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// Un modèle sans profil (qwen35), seul sur une carte d'un ordinateur de plusieurs : entier quand ses fichiers tiennent
/// dans la mémoire libre de sa carte et que llama.cpp dit y avoir mis toutes ses couches ; sinon non. Sur un
/// ordinateur d'une carte, rien n'est dit entier.
async fn sans_profil_entier_sur_sa_carte_quand_llama_le_dit() {
    let lieu = Lieu::new("entier", json!({ "couches": 33 }));
    let lues = Arc::new(AtomicUsize::new(0));
    let mut lancement = lieu.lancement();
    lancement.couches_gpu = 999;
    // Toutes ses couches sur la carte : entier.
    let moteur = lieu.moteur_sur(carte_de_12_go(), sur_la_4070(), lues.clone());
    moteur.demarrer(lancement.clone()).await.unwrap();
    pret(&moteur).await;
    assert!(entier_apres(&moteur, AU_PLUS).await, "{:?}", moteur.journal());
    assert_eq!(moteur.pose().unwrap().cartes, Some(vec![RTX4070.to_string()]));
    lues_avant_et_apres(&lues, 1).await;
    // Arrêté, la pose reste : une création la lit encore pour un redémarrage pendant elle.
    moteur.arreter().await;
    assert!(moteur.pose().unwrap().entier);
    // 20 couches sur 33 : pas entier.
    let mut vingt = lancement.clone();
    vingt.couches_gpu = 20;
    moteur.demarrer(vingt).await.unwrap();
    pret(&moteur).await;
    assert!(!entier_apres(&moteur, PAS_ENTIER).await);
    moteur.arreter().await;
    // Ses fichiers plus gros que ce qui est libre sur sa carte : pas entier, même si llama.cpp dit tout y avoir mis.
    let pleine = lieu.moteur_sur(
        Some(EtatCarte {
            totale: 12282.0 * 1024.0 * 1024.0,
            libre: 4.0,
            prise: 12282.0 * 1024.0 * 1024.0,
        }),
        sur_la_4070(),
        Arc::default(),
    );
    pleine.demarrer(lancement.clone()).await.unwrap();
    pret(&pleine).await;
    assert!(!entier_apres(&pleine, PAS_ENTIER).await);
    pleine.arreter().await;
    // Un ordinateur d'une carte : rien n'est donné, la carte est lue pour la marge seule, rien n'est dit entier.
    let une = Arc::new(AtomicUsize::new(0));
    let seule = lieu.moteur_sur(carte_de_12_go(), None, une.clone());
    seule.demarrer(lancement).await.unwrap();
    pret(&seule).await;
    assert!(!entier_apres(&seule, PAS_ENTIER).await);
    lues_avant_et_apres(&une, 1).await;
    seule.arreter().await;
    plus_rien(&lieu);
}

/// Un modèle sans profil que la carte ne tient pas (un autre programme la prend, ou il est trop gros) : relancé deux
/// fois pour le chat, et dit en mots ; la dictée et la voix ne le sont pas, « une autre carte » seulement sur un
/// ordinateur qui en a plusieurs ; au processeur, comme avant.
async fn sans_profil_la_memoire_de_la_carte_manque() {
    let lieu = Lieu::new("memoire-carte", json!({ "memoire": 99 }));
    let mut lancement = lieu.lancement();
    lancement.couches_gpu = 999;
    let attendre_l_erreur = |moteur: Arc<Moteur>| async move {
        let etat = attendre_etat(&moteur, |etat| etat != EtatModele::Loading).await;
        assert_eq!(etat, EtatModele::Error);
        moteur.erreur()
    };
    let chat = lieu.moteur_sur(carte_de_12_go(), sur_la_4070(), Arc::default());
    chat.demarrer(lancement.clone()).await.unwrap();
    assert_eq!(attendre_l_erreur(chat).await, MANQUE);
    assert_eq!(lieu.lancements().len(), 3);
    // La dictée et la voix : un seul essai, leur repli sur le processeur est ailleurs.
    lancement.chat = false;
    let deux = lieu.moteur_sur(carte_de_12_go(), sur_la_4070(), Arc::default());
    deux.demarrer(lancement.clone()).await.unwrap();
    assert_eq!(
        attendre_l_erreur(deux).await,
        "La mémoire de la carte graphique manque pour charger ce modèle. Fermez les programmes qui l’utilisent, \
         choisissez une autre carte dans Paramètres › Application, ou réduisez le contexte."
    );
    assert_eq!(lieu.lancements().len(), 4, "la dictée n'est pas relancée");
    let une = lieu.moteur();
    une.demarrer(lancement.clone()).await.unwrap();
    assert_eq!(
        attendre_l_erreur(une).await,
        "La mémoire de la carte graphique manque pour charger ce modèle. Fermez les programmes qui l’utilisent, ou \
         réduisez le contexte."
    );
    let mut processeur = lancement;
    processeur.chat = true;
    processeur.couches_gpu = 0;
    let cpu = lieu.moteur();
    cpu.demarrer(processeur).await.unwrap();
    assert_eq!(
        attendre_l_erreur(cpu).await,
        "Le moteur s’est arrêté (code 1). Consultez les journaux."
    );
    plus_rien(&lieu);
}

/// Les builds qu'Axolithe installe (`engines/llama.cpp/b<numéro>-<genre>`), chacun avec le faux llama-server et son
/// faux llama-tokenize, réglés par `reglage`.
fn builds(nom: &str, liste: &[(&str, Value)]) -> (tempfile::TempDir, Vec<Lieu>) {
    let racine = Path::new(env!("CARGO_TARGET_TMPDIR")).join("moteur");
    std::fs::create_dir_all(&racine).unwrap();
    let racine = tempfile::Builder::new().prefix(nom).tempdir_in(&racine).unwrap();
    let ici = std::env::current_exe().unwrap();
    let exe = |nom: &str| {
        if cfg!(windows) {
            format!("{nom}.exe")
        } else {
            nom.to_string()
        }
    };
    let lieux = liste
        .iter()
        .map(|(build, reglage)| {
            let dossier = racine.path().join(build);
            std::fs::create_dir_all(&dossier).unwrap();
            for programme in ["llama-server", "llama-tokenize"] {
                let chemin = dossier.join(exe(programme));
                if std::fs::hard_link(&ici, &chemin).is_err() {
                    std::fs::copy(&ici, &chemin).unwrap();
                }
            }
            let mut reglage = reglage.clone();
            reglage["journal"] = json!(dossier.join("lancements.jsonl"));
            std::fs::write(dossier.join("llama-server.json"), reglage.to_string()).unwrap();
            let modele = racine.path().join("modele.gguf");
            std::fs::write(&modele, b"GGUF\x03\0\0\0").unwrap();
            Lieu {
                moteur: dossier.join(exe("llama-server")),
                dossier,
                modele,
                mtp_essaye: false,
                disque: 0.5,
                _garde: None,
            }
        })
        .collect();
    (racine, lieux)
}

/// Le moteur du chat, avec les builds de `racine` et une carte (un ordinateur d'une carte : rien n'est posé).
fn moteur_du_chat(racine: &Path) -> Arc<Moteur> {
    let une = Peripheriques {
        cpu: false,
        cards: vec![RTX4070.into()],
        env: Vec::new(),
        card: None,
        several: false,
    };
    Moteur::new(Options {
        cartes: Some(Arc::new(move || {
            let une = une.clone();
            Box::pin(async move { Some(une) }) as BoxFuture<'static, _>
        })),
        lire_carte: Arc::new(|_| Box::pin(async { carte_de_12_go() })),
        builds: Some(racine.to_path_buf()),
        ..systeme()
    })
}

/// Le build réglé ne lit pas le modèle, un autre build installé le lit : le modèle est lancé avec l'autre, c'est dit
/// pendant le chargement, et le réglage n'est pas touché.
async fn le_chat_choisit_un_build_qui_lit_le_modele() {
    let (racine, lieux) = builds(
        "choix",
        &[
            ("b100-cuda-13.5", json!({ "lit": false })),
            ("b200-cuda-13.5", json!({})),
        ],
    );
    let moteur = moteur_du_chat(racine.path());
    let mut lancement = lieux[0].lancement();
    lancement.couches_gpu = 999;
    moteur.demarrer(lancement.clone()).await.unwrap();
    pret(&moteur).await;
    let avis = "llama.cpp b100 ne sait pas ouvrir ce modèle (architecture « faux_moe ») : le modèle est lancé avec \
                llama.cpp b200, déjà installé.";
    assert_eq!(moteur.etat().notice, avis);
    assert!(moteur.journal().iter().any(|ligne| ligne == avis));
    assert!(lieux[0].lancements().is_empty(), "le build réglé n'est pas lancé");
    assert_eq!(lieux[1].lancements().len(), 1);
    moteur.arreter().await;
    assert_eq!(lancement.moteur, lieux[0].moteur.to_string_lossy());
    plus_rien(&lieux[1]);
}

/// Un build CUDA qui ne voit aucune carte : le modèle prévu pour la carte n'est pas lancé sur le processeur, et la
/// raison est dite ; choisi sur le processeur, il est lancé.
async fn un_build_sans_carte_n_est_pas_lance() {
    let (racine, lieux) = builds("sans-carte", &[("b200-cuda-13.5", json!({ "appareils": [] }))]);
    let moteur = moteur_du_chat(racine.path());
    let mut lancement = lieux[0].lancement();
    lancement.couches_gpu = 999;
    let refus = moteur.demarrer(lancement.clone()).await.unwrap_err();
    assert_eq!(
        refus.texte(),
        "llama.cpp b200 ne voit aucune carte graphique : ses bibliothèques CUDA 13.5 manquent dans son dossier. Le \
         modèle n’est pas lancé sur le processeur sans votre accord : mettez llama.cpp à jour dans Paramètres › \
         Application › Versions, ou choisissez « Processeur » pour le modèle de chat."
    );
    assert_eq!(moteur.etat_seul(), EtatModele::Error);
    assert!(lieux[0].lancements().is_empty());
    lancement.couches_gpu = 0;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    moteur.arreter().await;
    plus_rien(&lieux[0]);
}

/// L'aide d'un moteur qui sait copier les experts de la mémoire vive dans une mémoire réservée, et en garder les plus
/// demandés sur la carte.
const RESERVE: &str = "\
--moe-cache-mib N                       GPU cache size in MiB for the MoE experts kept in the CPU
-lm,   --load-mode MODE                 model loading mode (default: auto)
                                        - auto: mmap, unless a device does not support it
                                        - none: no special loading mode
";

/// Les experts de la mémoire vive y sont réservés pour la carte quand le moteur dit savoir le faire. Un build sans CUDA
/// s'allège aussi, sans rien réserver ; un moteur qui n'a pas cette façon de charger ou qui ne dit pas son aide : comme
/// avant.
async fn experts_dans_une_memoire_vive_reservee() {
    for (build, aide, attendu) in [
        ("b200-cuda-13.5", json!(RESERVE), true),
        ("b200-vulkan", json!(RESERVE), true),
        (
            "b100-cuda-13.5",
            json!("-fit,  --fit [on|off]    whether to adjust"),
            false,
        ),
        ("b50-cuda-13.5", json!(false), false),
    ] {
        let (racine, lieux) = builds("reserve", &[(build, json!({ "aide": aide }))]);
        let moteur = moteur_du_chat(racine.path());
        let mut lancement = lieux[0].lancement();
        lancement.modele = qwen4(racine.path()).to_string_lossy().into_owned();
        lancement.couches_gpu = 999;
        lancement.contexte = 65536;
        moteur.demarrer(lancement).await.unwrap();
        pret(&moteur).await;
        let args = lieux[0].lancements()[0]["args"].clone();
        let args: Vec<&str> = args.as_array().unwrap().iter().map(|a| a.as_str().unwrap()).collect();
        assert!(args.iter().any(|arg| arg.ends_with("cpu-moe")), "{build} : {args:?}");
        let reserve = args.windows(2).any(|deux| deux == ["--load-mode", "none"]);
        assert_eq!(reserve, attendu, "{build} : {args:?}");
        let dit = moteur
            .journal()
            .iter()
            .any(|ligne| ligne.contains("mémoire vive réservée"));
        assert_eq!(dit, build == "b200-cuda-13.5", "{build}");
        let cache = args.contains(&"--moe-cache-mib");
        assert_eq!(cache, !build.starts_with("b100"), "{build} : {args:?}");
        moteur.arreter().await;
        plus_rien(&lieux[0]);
    }
}

/// Un modèle ordinaire s'ouvre sans copie en mémoire vive dès qu'une part va sur une carte : laissé à llama.cpp, ou avec
/// des couches choisies à la main ; pas après deux manques de mémoire. Le processeur seul, la dictée, un moteur qui ne sait
/// pas le faire : comme avant.
async fn le_chargement_allege_de_tout_modele_qui_va_sur_une_carte() {
    let aide = format!("-fit,  --fit [on|off]    whether to adjust\n{RESERVE}");
    let allege = |lance: &Value| arguments_de(lance).contains(" --load-mode none");
    let lieu = Lieu::new("allege", json!({ "couches": 33, "aide": aide }));
    let moteur = lieu.moteur_avec(carte_de(24576.0));
    for (couches, chat, attendu) in [
        (999, true, true),
        (20, true, true),
        (0, true, false),
        (999, false, false),
    ] {
        let lancement = Lancement {
            couches_gpu: couches,
            chat,
            ..lieu.lancement_dense()
        };
        let (lance, _) = lancer_et_lire(&lieu, &moteur, lancement).await;
        assert_eq!(allege(&lance), attendu, "{couches} {chat} : {lance}");
    }
    plus_rien(&lieu);
    let lieu = Lieu::new("allege-manque", json!({ "memoire": 2, "aide": aide }));
    let moteur = lieu.moteur_avec(carte_de(12282.0));
    let (lances, _) = jusqu_au_bout(&lieu, &moteur, lieu.lancement_dense()).await;
    assert_eq!(lances.iter().map(allege).collect::<Vec<_>>(), [true, true, false]);
    moteur.arreter().await;
    plus_rien(&lieu);
    let lieu = Lieu::new("allege-ancien", json!({ "couches": 33 }));
    let (lance, _) = lancer_et_lire(&lieu, &lieu.moteur_avec(carte_de(24576.0)), lieu.lancement_dense()).await;
    assert!(!allege(&lance));
    plus_rien(&lieu);
}

/// Un moteur qui sait aussi lire son fichier directement du disque, et dit ses poids lus après tant de secondes : par le cache du
/// système, puis directement.
fn qui_lit_en(cache: f64, directe: f64) -> Value {
    json!({
        "version": "version: 13010 (faux)",
        "aide": format!("{RESERVE}{:40}- dio: use DirectIO if available\n", ""),
        "poids": { "none": cache, "dio": directe },
    })
}

/// Attend la ligne qui suit celle des poids lus : celle-ci est alors comptée.
async fn poids_lus(moteur: &Moteur) {
    attendre_vu("les poids lus", || {
        let journal = moteur.journal();
        let dits = journal.iter().any(|ligne| ligne.ends_with(faux::CHARGE));
        if dits { Ok(()) } else { Err(format!("{journal:?}")) }
    })
    .await;
}

/// Un disque d'un To dont cette part est libre, quoi que tienne celui de l'ordinateur qui essaie.
fn disque(libre: f64) -> axolithe_engines::llama::LireDisque {
    let totale = 1_000_000_000_000;
    let libre = (totale as f64 * libre) as u64;
    Arc::new(move |_| Ok(axolithe_core::disque::Place { libre, totale }))
}

/// Le système, sauf sa mémoire vive, 32 Go dont 24 libres, et son disque, à moitié libre : quoi que fasse l'ordinateur qui
/// essaie.
fn systeme() -> Options {
    Options {
        lire_memoire: Arc::new(|| Memoire {
            totale: 32.0 * GIO,
            libre: 24.0 * GIO,
        }),
        lire_disque: disque(0.5),
        ..Options::systeme()
    }
}

impl Lieu {
    fn regler(&self, mut reglage: Value) {
        reglage["journal"] = json!(self.dossier.join("lancements.jsonl"));
        std::fs::write(self.dossier.join("llama-server.json"), reglage.to_string()).unwrap();
    }

    /// Ouvre le modèle avec ce moteur, dans un nouvel Axolithe, puis l'arrête : ce qui en était dit sous lui.
    async fn ouvrir_une_fois(&self, reglage: Value, creation: bool) -> String {
        let dit = reglage["poids"].is_object();
        self.regler(reglage);
        let moteur = Moteur::new(Options {
            lire_carte: Arc::new(|_| Box::pin(async { carte_de(24576.0) })),
            constats: Arc::new(Constats::new(Some(self.dossier.join("moteur-constats.json")))),
            creation: Some(Arc::new(move || creation)),
            ..systeme()
        });
        moteur.demarrer(self.lancement_dense()).await.unwrap();
        pret(&moteur).await;
        if dit {
            poids_lus(&moteur).await;
        }
        let avis = moteur.etat().notice;
        moteur.arreter().await;
        avis
    }

    /// Comment chaque lancement a lu son fichier : `C` par le cache du système, `D` directement.
    fn facons(&self) -> String {
        let facon = |lance: &Value| match valeur_de(lance, "--load-mode").as_deref() {
            Some("none") => 'C',
            Some("dio") => 'D',
            autre => panic!("{autre:?}"),
        };
        self.lancements().iter().map(facon).collect()
    }
}

/// Lire le fichier d'un modèle par le cache du système, ou directement du disque : l'autre façon est essayée une fois les deux
/// premières ouvertures connues, et la plus rapide reste, d'un Axolithe à l'autre. Sur un disque lent, c'est le cache.
async fn la_facon_de_lire_se_mesure_a_l_usage() {
    let sans_ligne = json!({ "aide": qui_lit_en(0.0, 0.0)["aide"] });
    let sans_directe = json!({ "aide": RESERVE, "poids": { "none": 8.1 } });
    let mut manque = qui_lit_en(8.1, 5.3);
    manque["memoire"] = json!(1);
    let cas: [(&str, Vec<Value>, &str); 7] = [
        ("lire-rapide", vec![qui_lit_en(8.1, 5.3); 5], "CCDDD"),
        // Rouvert, il est encore dans le cache ; puis une création l'en a chassé à chaque fois.
        (
            "lire-lent",
            [vec![qui_lit_en(150.0, 148.0)], vec![qui_lit_en(5.0, 148.0); 4]].concat(),
            "CCDCC",
        ),
        ("lire-jamais-garde", vec![qui_lit_en(150.0, 148.0); 5], "CCDCC"),
        // Le disque devient lent : une ouverture le montre, et tout se mesure de nouveau.
        (
            "lire-devient-lent",
            [vec![qui_lit_en(8.1, 5.3); 4], vec![qui_lit_en(8.1, 90.0); 5]].concat(),
            "CCDDDCCDC",
        ),
        // Relancé avec moins de place, il ne se compare pas ; un moteur qui ne dit pas ses poids lus non plus.
        ("lire-manque", vec![manque; 4], "CCCCD"),
        ("lire-muet", vec![sans_ligne; 4], "CCCC"),
        ("lire-ancien", vec![sans_directe; 4], "CCCC"),
    ];
    join_all(cas.map(async |(nom, ouvertures, attendues)| {
        let lieu = Lieu::new(nom, json!({}));
        for (rang, reglage) in ouvertures.into_iter().enumerate() {
            let avis = lieu.ouvrir_une_fois(reglage, false).await;
            // Une part du modèle est au processeur, après un manque de mémoire : c'est dit, comme avant.
            assert_eq!(
                avis.is_empty(),
                nom != "lire-manque" || rang > 0,
                "{nom} {rang} : {avis}"
            );
        }
        assert_eq!(lieu.facons(), attendues, "{nom}");
        plus_rien(&lieu);
    }))
    .await;
    // À côté d'une création, son temps ne dit rien.
    let lieu = Lieu::new("lire-creation", json!({}));
    for creation in [true, true, true, false, false, false] {
        lieu.ouvrir_une_fois(qui_lit_en(8.1, 5.3), creation).await;
    }
    assert_eq!(lieu.facons(), "CCCCCD");
    plus_rien(&lieu);
}

/// La lecture directe échoue : le modèle s'ouvre quand même, du même coup, par le cache et au même endroit, sans un mot. Elle
/// n'est plus essayée ; si c'est la mémoire qui a manqué, elle le sera plus tard.
async fn une_lecture_directe_qui_echoue_est_refaite_par_le_cache() {
    for (nom, dit, attendues) in [
        ("directe-refusee", "read error: Invalid argument", "CCDCCCC"),
        ("directe-sans-memoire", "cudaMalloc failed: out of memory", "CCDCCCDC"),
    ] {
        let lieu = Lieu::new(nom, json!({}));
        let mut reglage = qui_lit_en(8.1, 5.3);
        reglage["refuseDirecte"] = json!(dit);
        for _ in 0..6 {
            assert_eq!(lieu.ouvrir_une_fois(reglage.clone(), false).await, "", "{nom}");
        }
        assert_eq!(lieu.facons(), attendues, "{nom}");
        let lances = lieu.lancements();
        assert_eq!(lances[2]["env"], lances[3]["env"], "au même endroit");
        plus_rien(&lieu);
    }
}

/// Lu directement du disque, le fichier se compte aussi : la place qui part pendant l'ouverture se voit.
async fn la_place_partie_pendant_une_lecture_directe() {
    let lieu = Lieu::new("place-directe", json!({}));
    let partie = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let prise = partie.clone();
    let libre = move |_| if prise.load(Ordering::SeqCst) { 5500.0 } else { 11_000.0 };
    let (moteur, lancement) = moteur_qui_lit(&lieu, Some(4 << 30), libre);
    for _ in 0..2 {
        lieu.regler(qui_lit_en(8.1, 5.3));
        moteur.demarrer(lancement.clone()).await.unwrap();
        pret(&moteur).await;
        poids_lus(&moteur).await;
        moteur.arreter().await;
    }
    let mut lent = qui_lit_en(8.1, 5.3);
    lent["chargement"] = json!(5000);
    lieu.regler(lent);
    moteur.demarrer(lancement).await.unwrap();
    partie.store(true, Ordering::SeqCst);
    pret(&moteur).await;
    assert_eq!((lieu.facons().as_str(), dites(&moteur, PLACE_PARTIE)), ("CCDC", 1));
    moteur.arreter().await;
    plus_rien(&lieu);
}

const RTX3090: &str = "GPU-3090aaaa-0000-0000-0000-000000000000";

/// Un mélange d'experts sur deux cartes inégales : chacune lue, la plus libre vue la première par llama.cpp
/// (`CUDA_VISIBLE_DEVICES` dans cet ordre, quel que soit l'ordre du bloc des cartes), et les couches réparties par
/// Axolithe (`--tensor-split`), sans l'ajustement de llama.cpp.
async fn deux_cartes_la_plus_libre_d_abord() {
    let lieu = Lieu::new("deux-cartes", json!({ "version": "version: 13010 (faux)" }));
    let modele = qwen4(&lieu.dossier);
    let deux = Peripheriques {
        cpu: false,
        cards: vec![RTX4070.into(), RTX3090.into()],
        env: Vec::new(),
        card: None,
        several: true,
    };
    let lues = Arc::new(AtomicUsize::new(0));
    let compte = lues.clone();
    let moteur = Moteur::new(Options {
        cartes: Some(Arc::new(move || {
            let deux = deux.clone();
            Box::pin(async move { Some(deux) }) as BoxFuture<'static, _>
        })),
        lire_carte: Arc::new(move |carte: Option<String>| {
            compte.fetch_add(1, Ordering::SeqCst);
            let grande = carte.as_deref() == Some(RTX3090);
            Box::pin(async move {
                Some(if grande {
                    EtatCarte {
                        totale: 24576.0 * 1024.0 * 1024.0,
                        libre: 22800.0 * 1024.0 * 1024.0,
                        prise: 1776.0 * 1024.0 * 1024.0,
                    }
                } else {
                    carte_de_12_go().unwrap()
                })
            })
        }),
        ..systeme()
    });
    let mut lancement = lieu.lancement();
    lancement.modele = modele.to_string_lossy().into_owned();
    lancement.couches_gpu = 999;
    lancement.contexte = 65536;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    let lance = &lieu.lancements()[0];
    assert_eq!(lance["env"]["CUDA_VISIBLE_DEVICES"], format!("{RTX3090},{RTX4070}"));
    assert_eq!(lance["env"]["LLAMA_ARG_FIT"], "off");
    let args: Vec<&str> = lance["args"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a.as_str().unwrap())
        .collect();
    let split = args[args.iter().position(|a| *a == "--tensor-split").unwrap() + 1];
    let comptes: Vec<usize> = split.split(',').map(|n| n.parse().unwrap()).collect();
    assert_eq!(comptes.iter().sum::<usize>(), 42, "{args:?}");
    assert!(
        comptes[0] > comptes[1],
        "la plus grande carte prend le plus de couches : {split}"
    );
    lues_avant_et_apres(&lues, 2).await;
    assert!(
        moteur
            .journal()
            .iter()
            .any(|ligne| ligne.starts_with("Qwen4 : réparti sur 2 cartes")),
        "{:?}",
        moteur.journal()
    );
    moteur.arreter().await;
    plus_rien(&lieu);
}

/// La 4070 libre, et la 3090 qu'un autre programme remplit.
fn la_grande_carte_est_pleine() -> Arc<Moteur> {
    Moteur::new(la_grande_carte_est_remplie())
}

fn la_grande_carte_est_remplie() -> Options {
    let deux = Peripheriques {
        cpu: false,
        cards: vec![RTX3090.into(), RTX4070.into()],
        env: Vec::new(),
        card: None,
        several: true,
    };
    Options {
        cartes: Some(Arc::new(move || {
            let deux = deux.clone();
            Box::pin(async move { Some(deux) }) as BoxFuture<'static, _>
        })),
        lire_carte: Arc::new(|carte: Option<String>| {
            let pleine = carte.as_deref() == Some(RTX3090);
            Box::pin(async move {
                Some(if pleine {
                    EtatCarte {
                        totale: 24576.0 * 1024.0 * 1024.0,
                        libre: 300.0 * 1024.0 * 1024.0,
                        prise: 24276.0 * 1024.0 * 1024.0,
                    }
                } else {
                    carte_de_12_go().unwrap()
                })
            })
        }),
        ..systeme()
    }
}

/// Une carte qu'un autre programme remplit : le modèle s'ouvre sur l'autre, et celle-là ne reçoit rien, pas même un
/// contexte CUDA. Elle n'est plus aux yeux de personne une carte du modèle, et n'est pas dite pleine à cause de lui.
async fn une_carte_pleine_ne_recoit_rien() {
    let lieu = Lieu::new("carte-pleine", json!({ "version": "version: 13010 (faux)" }));
    let moteur = la_grande_carte_est_pleine();
    let mut lancement = lieu.lancement();
    lancement.modele = qwen4(&lieu.dossier).to_string_lossy().into_owned();
    lancement.couches_gpu = 999;
    lancement.contexte = 65536;
    moteur.demarrer(lancement).await.unwrap();
    pret(&moteur).await;
    // La carte est relue une fois le modèle prêt.
    tokio::time::sleep(Duration::from_millis(300)).await;
    let lances = lieu.lancements();
    assert_eq!(lances.len(), 1);
    assert_eq!(lances[0]["env"]["CUDA_VISIBLE_DEVICES"], RTX4070);
    let args = arguments_de(&lances[0]);
    assert!(
        args.contains("--n-gpu-layers 999") && args.contains("--n-cpu-moe") && !args.contains("--tensor-split"),
        "{args}"
    );
    let pose = moteur.pose().unwrap();
    assert_eq!((pose.cartes, pose.couches_gpu), (Some(vec![RTX4070.to_string()]), 999));
    let journal = moteur.journal();
    assert!(
        journal
            .iter()
            .any(|ligne| ligne.starts_with("Qwen4 : ") && ligne.ends_with(", sans la carte la moins libre.")),
        "{journal:?}"
    );
    let pleine = axolithe_core::Probleme::new(axolithe_core::Code::MoteurCartePleine).texte();
    assert!(!moteur.etat().notice.contains(&pleine), "{}", moteur.etat().notice);
    moteur.arreter().await;
    plus_rien(&lieu);
}

/// Un modèle dont un cinquième des experts reste hors de la 3090 seule, ses cartes en Automatique : combien il en reçoit à
/// chaque ouverture. Chacune est un nouvel Axolithe. `prise` : ce qu'un autre programme tient de la 3090, en Mio ; `creation` :
/// en tourne-t-il une, d'après le journal du moteur ?
async fn les_cartes_recues(lieu: &Lieu, ouvertures: usize, prise: f64, creation: fn(&[String]) -> bool) -> Vec<usize> {
    let config = ConfigLlm {
        engine_path: lieu.moteur.to_string_lossy().into_owned(),
        model_path: qwen4(&lieu.dossier).to_string_lossy().into_owned(),
        context_size: 262_144,
        ..ConfigLlm::default()
    };
    les_cartes_de(lieu, &config, ouvertures, prise, creation).await
}

/// Les mêmes, pour un modèle réglé ainsi.
async fn les_cartes_de(
    lieu: &Lieu,
    config: &ConfigLlm,
    ouvertures: usize,
    prise: f64,
    creation: fn(&[String]) -> bool,
) -> Vec<usize> {
    let deja = lieu.lancements().len();
    let memoire = |totale: f64, libre: f64| Memoire {
        totale: totale * MIO,
        libre: libre * MIO,
    };
    let cartes = [
        (RTX3090.to_string(), memoire(24_576.0, 23_500.0 - prise)),
        (RTX4070.to_string(), memoire(12_282.0, 11_900.0)),
    ];
    for _ in 0..ouvertures {
        let lui: Arc<OnceLock<Weak<Moteur>>> = Arc::default();
        let (demande, reglee, presentes) = (lui.clone(), config.clone(), cartes.clone());
        let mut options = la_grande_carte_est_remplie();
        let libre = 23_500.0 - prise;
        options.lire_carte = Arc::new(move |carte: Option<String>| {
            let (totale, libre) = if carte.as_deref() == Some(RTX3090) {
                (24_576.0, libre)
            } else {
                (12_282.0, 11_900.0)
            };
            let etat = EtatCarte {
                totale: totale * MIO,
                libre: libre * MIO,
                prise: (totale - libre) * MIO,
            };
            Box::pin(async move { Some(etat) })
        });
        // Ce que le serveur fait en Automatique : le plus petit groupe qui suffit, sinon toutes.
        options.cartes = Some(Arc::new(move || {
            let moteur = demande.get().and_then(Weak::upgrade).unwrap();
            let groupes = moteur.cartes_qui_suffisent(&reglee, &presentes).unwrap();
            let cards = groupes.into_iter().min_by_key(Vec::len);
            let cards = cards.unwrap_or_else(|| vec![RTX3090.into(), RTX4070.into()]);
            let seule = (cards.len() == 1).then(|| cards[0].clone());
            let donnees = Peripheriques {
                cpu: false,
                env: vec![("CUDA_VISIBLE_DEVICES".into(), cards.join(","))],
                several: seule.is_none(),
                card: seule,
                cards,
            };
            Box::pin(async move { Some(donnees) }) as BoxFuture<'static, _>
        }));
        options.parts = Arc::new(Parts::new(Some(lieu.dossier.join("moteur-cartes.json"))));
        options.sondes = Arc::new(Retenues::new(
            Arc::new(axolithe_engines::llama::choix::Systeme),
            Some(lieu.dossier.join("moteur-reponses.json")),
        ));
        let observe = lui.clone();
        options.creation = Some(Arc::new(move || {
            let moteur = observe.get().and_then(Weak::upgrade);
            creation(&moteur.map(|moteur| moteur.journal()).unwrap_or_default())
        }));
        options.journaux = Some(lieu.dossier.join("journaux"));
        let moteur = Moteur::new(options);
        assert!(lui.set(Arc::downgrade(&moteur)).is_ok());
        moteur.demarrer(Lancement::depuis(config)).await.unwrap();
        attendre_etat(&moteur, |etat| etat != EtatModele::Loading).await;
        vitesses_lues(&moteur).await;
        // Ce que ses réponses ont appris ne change rien avant la prochaine ouverture, même si un autre réglage bouge.
        let bouge = ConfigLlm {
            max_output_tokens: axolithe_models::sortie::Sortie::Choisie(8192),
            ..config.clone()
        };
        assert_eq!(
            moteur.cartes_qui_suffisent(&bouge, &cartes),
            moteur.cartes_qui_suffisent(config, &cartes)
        );
        moteur.arreter().await;
    }
    let lances = lieu.lancements();
    let vues = lances[deja..].iter().map(|lance| {
        lance["env"]["CUDA_VISIBLE_DEVICES"]
            .as_str()
            .unwrap()
            .split(',')
            .count()
    });
    vues.collect()
}

/// À un réglage neuf, Axolithe estime la place d'un modèle d'après son fichier, parfois de loin ; son moteur la compte pendant
/// l'ouverture. Ses cartes se choisissent d'après ce compte dès cette fois, pas à la suivante : une seule quand elle suffit,
/// deux quand il les faut. Son fichier DFLASH sert aussitôt.
async fn un_reglage_neuf_prend_deja_la_bonne_carte() {
    // La longueur de ses clés, qui fait l'estimation (de 27 à 51 Go de conversation, ou presque rien) ; ses poids d'après son moteur, en
    // Mio ; les cartes reçues.
    for (nom, cle, poids, cartes) in [("neuf-trop", 49_152, 14_000, 1), ("neuf-peu", 1, 26_000, 2)] {
        let compte = |contexte: u32| json!([format!("CUDA0 {poids} {contexte} 300")]);
        let mesure = json!({ "mesure": { "q8_0": compte(400) } });
        let lieu = lieu_dflash(nom, 180.0, 2, &mesure);
        let modele = entete(
            &[
                ("general.architecture", "muse"),
                ("tokenizer.ggml.model", "gpt2"),
                ("tokenizer.chat_template", "{{ messages }}"),
            ],
            &[
                ("muse.block_count", 4),
                ("muse.embedding_length", 2048),
                ("muse.attention.head_count_kv", 8),
                ("muse.attention.key_length", cle),
            ],
            &[
                "token_embd.weight",
                "blk.0.attn_k.weight",
                "blk.1.attn_k.weight",
                "blk.2.attn_k.weight",
                "blk.3.attn_k.weight",
            ],
        );
        std::fs::write(&lieu.modele, modele).unwrap();
        let config = ConfigLlm {
            engine_path: lieu.moteur.to_string_lossy().into_owned(),
            model_path: lieu.modele.to_string_lossy().into_owned(),
            context_size: 8192,
            ..ConfigLlm::default()
        };
        let recues = les_cartes_de(&lieu, &config, 2, 0.0, JAMAIS).await;
        assert_eq!((recues, lieu.devines()), (vec![cartes; 2], vec![true; 2]), "{nom}");
        plus_rien(&lieu);
    }
}

/// Une carte seule ou les deux : l'autre façon est essayée une fois, pendant l'usage ordinaire, et la plus rapide reste.
async fn une_carte_ou_deux_se_mesure_a_l_usage() {
    let reponses = |vitesse: f64| {
        let reponse = [
            "prompt eval time =     500.00 ms /  1000 tokens (    0.50 ms per token,  2000.00 tokens per second)"
                .to_string(),
            format!(
                "eval time =    4000.00 ms /   400 tokens (   10.00 ms per token,  {vitesse:.2} tokens per second)"
            ),
        ];
        let mut dites = vec![reponse; 8].concat();
        dites.push(LU.to_string());
        dites
    };
    let reglage = |plusieurs: Value| json!({ "version": "version: 13010 (faux)", "aide": RESERVE, "lignes": reponses(100.0), "plusieurs": plusieurs });
    let a = |vitesse: f64| reglage(json!({ "lignes": reponses(vitesse) }));
    let journal = |lieu: &Lieu| std::fs::read_to_string(lieu.dossier.join("journaux").join("moteur.log")).unwrap();
    let cas = [
        (
            "part-pareil",
            a(104.0),
            [1, 1, 2, 2, 1, 1],
            "sur une seule carte : mesuré ici",
        ),
        (
            "part-plus-vite",
            a(150.0),
            [1, 1, 2, 2, 2, 2],
            "sur plusieurs cartes : mesuré ici",
        ),
        (
            "part-lent",
            a(50.0),
            [1, 1, 2, 1, 1, 1],
            "sur une seule carte : l’autre façon",
        ),
        (
            "part-rate",
            reglage(json!({ "sortie": { "code": 1, "dit": "rien ne va" } })),
            [1, 1, 2, 1, 1, 1],
            "sur une seule carte : l’essai",
        ),
    ];
    join_all(cas.map(async |(nom, reglage, attendues, dit)| {
        let lieu = Lieu::new(nom, reglage);
        let recues = les_cartes_recues(&lieu, 6, 0.0, JAMAIS).await;
        let journal = journal(&lieu);
        assert_eq!(recues, attendues, "{nom} : {journal}");
        assert_eq!(journal.matches("Essai, pendant l’usage ordinaire").count(), 1, "{nom}");
        assert_eq!(journal.matches("Ce modèle reste ").count(), 1, "{nom}");
        assert!(journal.contains(&format!("Ce modèle reste {dit}")), "{nom} : {journal}");
        plus_rien(&lieu);
    }))
    .await;
    // Ce qui est vu à côté d'une création, ou d'un autre programme sur la carte, ne compte pas : rien ne s'essaie.
    let lieu = Lieu::new("part-rien", a(150.0));
    assert_eq!(les_cartes_recues(&lieu, 3, 0.0, TOUJOURS).await, [1, 1, 1]);
    assert_eq!(les_cartes_recues(&lieu, 3, 4_000.0, JAMAIS).await, [1, 1, 1]);
    assert_eq!(les_cartes_recues(&lieu, 3, 0.0, JAMAIS).await, [1, 1, 2]);
    // Rien ne s'essaie non plus quand il s'ouvre à côté d'une création : elle compte sur l'autre carte.
    assert_eq!(les_cartes_recues(&lieu, 1, 0.0, TOUJOURS).await, [1]);
    assert_eq!(les_cartes_recues(&lieu, 1, 0.0, JAMAIS).await, [2]);
    plus_rien(&lieu);
}

const JAMAIS: fn(&[String]) -> bool = |_| false;
const TOUJOURS: fn(&[String]) -> bool = |_| true;

/// Une création finie pendant que la réponse s'écrivait l'a ralentie au début : cette réponse ne dit rien des cartes, les
/// suivantes si.
async fn une_reponse_commencee_sous_une_creation_ne_compte_pas() {
    let une = [
        "slot launch_slot_: id  0 | task 0 | processing task, is_child = 0",
        "slot print_timing: id  0 | task 0 | prompt eval time =     500.00 ms /  1000 tokens (    0.50 ms per token,  \
         2000.00 tokens per second)",
        "slot print_timing: id  0 | task 0 |        eval time =    4000.00 ms /   400 tokens (   10.00 ms per token,   \
         100.00 tokens per second)",
    ];
    let mut lignes = [une; 3].concat();
    lignes.push(LU);
    let reglage = json!({ "version": "version: 13010 (faux)", "aide": RESERVE, "lignes": lignes });
    let lieu = Lieu::new("part-debut", reglage);
    // Elle finit entre le début de la première réponse et ses vitesses.
    let au_debut = |journal: &[String]| {
        let dite = |mots: &str| journal.iter().any(|ligne| ligne.contains(mots));
        dite("launch_slot_") && !dite("eval time")
    };
    assert_eq!(les_cartes_recues(&lieu, 1, 0.0, au_debut).await, [1]);
    let notees: Value =
        serde_json::from_slice(&std::fs::read(lieu.dossier.join("moteur-cartes.json")).unwrap()).unwrap();
    let (_, part) = notees.as_object().unwrap().iter().next().unwrap();
    assert_eq!(part["une"]["reponses"].as_array().unwrap().len(), 2, "{notees}");
    plus_rien(&lieu);
}

/// Le même, pour un modèle dense que llama.cpp ajuste : la marge de sa seule carte.
async fn dense_une_carte_pleine_ne_recoit_rien() {
    let lieu = Lieu::new("dense-carte-pleine", json!({ "couches": 33 })).avec_fit_params();
    let moteur = la_grande_carte_est_pleine();
    let (lance, avis) = lancer_et_lire(&lieu, &moteur, lieu.lancement_dense()).await;
    assert_eq!(lance["env"]["CUDA_VISIBLE_DEVICES"], RTX4070);
    assert_eq!(lance["env"]["LLAMA_ARG_FIT_TARGET"], "614");
    assert_eq!(avis, "");
    plus_rien(&lieu);
}

/// Un modèle dense de 32 couches, d'après son en-tête seul (llama.cpp en compte 33, avec la sortie).
fn dense(dossier: &Path) -> PathBuf {
    fn mots(valeur: &str) -> Vec<u8> {
        let mut octets = (valeur.len() as u64).to_le_bytes().to_vec();
        octets.extend_from_slice(valeur.as_bytes());
        octets
    }
    let mut octets = b"GGUF".to_vec();
    octets.extend(3u32.to_le_bytes());
    octets.extend(0u64.to_le_bytes());
    octets.extend(2u64.to_le_bytes());
    octets.extend(mots("general.architecture"));
    octets.extend(8u32.to_le_bytes());
    octets.extend(mots("llama"));
    octets.extend(mots("llama.block_count"));
    octets.extend(4u32.to_le_bytes());
    octets.extend(32u32.to_le_bytes());
    let chemin = dossier.join("dense.gguf");
    std::fs::write(&chemin, octets).unwrap();
    chemin
}

/// Une carte de `mio` Mio, dont 1 000 sont pris.
fn carte_de(mio: f64) -> Option<EtatCarte> {
    Some(EtatCarte {
        totale: mio * 1024.0 * 1024.0,
        libre: (mio - 1000.0) * 1024.0 * 1024.0,
        prise: 1000.0 * 1024.0 * 1024.0,
    })
}

const MANQUE: &str = "La mémoire manque pour charger ce modèle, même avec une partie sur le processeur. Fermez \
                      d’autres programmes ou réduisez le contexte.";

const PROCESSEUR_SEUL: &str = "Ce modèle est trop gros pour la carte graphique : il tourne sur le processeur seul, il \
                               sera plus lent.";

const EN_PARTIE: &str = "Ce modèle est trop gros pour la carte graphique, il sera plus lent. Couches sur le \
                         processeur : environ 13 sur 33. Un contexte plus petit lui laisserait plus de place.";

impl Lieu {
    /// Le faux `llama-fit-params` rangé à côté du moteur.
    fn avec_fit_params(self) -> Lieu {
        let nom = if cfg!(windows) {
            "llama-fit-params.exe"
        } else {
            "llama-fit-params"
        };
        std::fs::hard_link(&self.moteur, self.dossier.join(nom)).unwrap();
        self
    }

    /// Le modèle de chat : dense, toutes ses couches sur la carte.
    fn lancement_dense(&self) -> Lancement {
        Lancement {
            modele: dense(&self.dossier).to_string_lossy().into_owned(),
            couches_gpu: 999,
            ..self.lancement()
        }
    }

    /// Ce que chaque appel du faux `llama-fit-params` a reçu : `{ args, env }`.
    fn ajustements(&self) -> Vec<Value> {
        std::fs::read_to_string(self.dossier.join("ajustements.jsonl"))
            .unwrap_or_default()
            .lines()
            .map(|ligne| serde_json::from_str(ligne).unwrap())
            .collect()
    }
}

fn arguments_de(lance: &Value) -> String {
    let args: Vec<String> = serde_json::from_value(lance["args"].clone()).unwrap();
    args.join(" ")
}

/// Démarré puis arrêté : ce que le faux a reçu, et ce qui est dit sous le modèle.
async fn lancer_et_lire(lieu: &Lieu, moteur: &Arc<Moteur>, lancement: Lancement) -> (Value, String) {
    moteur.demarrer(lancement).await.unwrap();
    pret(moteur).await;
    let avis = moteur.etat().notice;
    moteur.arreter().await;
    (lieu.lancements().pop().unwrap(), avis)
}

/// Sur une carte de 8, 12 ou 24 Go : les couches ne sont pas données, llama.cpp ajuste avec la marge d'Axolithe
/// (512 Mio ou 5 % de la carte), et ce qu'il met sur le processeur est dit. Avec la vision, son calcul compte le
/// projecteur ; le moteur, lui, reçoit la marge seule.
async fn dense_trop_gros_laisse_a_llama_avec_la_marge() {
    let lieu = Lieu::new("dense", json!({ "couches": 33, "ajustees": 20 })).avec_fit_params();
    for (mio, marge) in [(8192.0, "512"), (12282.0, "614"), (24576.0, "1229")] {
        let moteur = lieu.moteur_avec(carte_de(mio));
        let (lance, avis) = lancer_et_lire(&lieu, &moteur, lieu.lancement_dense()).await;
        assert!(!arguments_de(&lance).contains("--n-gpu-layers"), "{mio}");
        assert!(arguments_de(&lance).contains("--ctx-size 8192"));
        assert_eq!(lance["env"]["LLAMA_ARG_FIT"], "on");
        assert_eq!(lance["env"]["LLAMA_ARG_FIT_TARGET"], marge);
        assert_eq!(avis, EN_PARTIE);
        assert!(moteur.journal().iter().any(|ligne| ligne == EN_PARTIE));
        let calcul = lieu.ajustements().pop().unwrap();
        assert_eq!(calcul["env"]["LLAMA_ARG_FIT_TARGET"], marge);
        assert!(arguments_de(&calcul).ends_with(&format!("-c 8192 --offline {HUIT_BITS}")));
    }
    let projecteur = lieu.dossier.join("projecteur.gguf");
    std::fs::write(&projecteur, b"GGUF\x03\0\0\0").unwrap();
    let mut vision = lieu.lancement_dense();
    vision.projecteur = projecteur.to_string_lossy().into_owned();
    let (lance, avis) = lancer_et_lire(&lieu, &lieu.moteur_avec(carte_de(12282.0)), vision).await;
    assert_eq!(lance["env"]["LLAMA_ARG_FIT_TARGET"], "614");
    assert!(!arguments_de(&lance).contains("--no-mmproj-offload"));
    assert_eq!(avis, EN_PARTIE);
    assert_eq!(lieu.ajustements().pop().unwrap()["env"]["LLAMA_ARG_FIT_TARGET"], "870");

    // Tout sur la carte : rien n'est dit.
    let large = Lieu::new("dense-entier", json!({ "couches": 33 })).avec_fit_params();
    let (_, avis) = lancer_et_lire(&large, &large.moteur_avec(carte_de(24576.0)), large.lancement_dense()).await;
    assert_eq!(avis, "");

    // Sans `llama-fit-params` à côté : la ligne que llama.cpp écrit en chargeant le dit, quand il l'écrit.
    let ancien = Lieu::new("dense-ligne", json!({ "couches": 33, "ajustees": 20 }));
    let moteur = ancien.moteur_avec(carte_de(8192.0));
    moteur.demarrer(ancien.lancement_dense()).await.unwrap();
    pret(&moteur).await;
    assert_eq!(attendre_l_avis(&moteur, |avis| !avis.is_empty()).await, EN_PARTIE);
    moteur.arreter().await;

    // Une carte que personne n'a mesurée, ou aucune : llama.cpp ajuste avec sa propre marge.
    let aucune = Peripheriques {
        cpu: false,
        cards: Vec::new(),
        env: Vec::new(),
        card: None,
        several: false,
    };
    for peripheriques in [None, Some(aucune)] {
        let moteur = lieu.moteur_sur(None, peripheriques, Arc::default());
        let (lance, _) = lancer_et_lire(&lieu, &moteur, lieu.lancement_dense()).await;
        assert_eq!(lance["env"]["LLAMA_ARG_FIT"], "on");
        assert_eq!(lance["env"]["LLAMA_ARG_FIT_TARGET"], Value::Null);
    }
    plus_rien(&lieu);
}

/// Deux cartes : la plus libre vue la première, une marge par carte dans cet ordre ; le projecteur compté sur la
/// première.
async fn dense_sur_deux_cartes_une_marge_par_carte() {
    let lieu = Lieu::new("dense-deux", json!({ "couches": 33, "ajustees": 20 })).avec_fit_params();
    let deux = Peripheriques {
        cpu: false,
        cards: vec![RTX4070.into(), RTX3090.into()],
        env: Vec::new(),
        card: None,
        several: true,
    };
    let mut options = systeme();
    options.cartes = Some(Arc::new(move || {
        let deux = deux.clone();
        Box::pin(async move { Some(deux) }) as BoxFuture<'static, _>
    }));
    options.lire_carte = Arc::new(|carte: Option<String>| {
        let grande = carte.as_deref() == Some(RTX3090);
        Box::pin(async move { carte_de(if grande { 24576.0 } else { 12282.0 }) })
    });
    let moteur = Moteur::new(options);
    let projecteur = lieu.dossier.join("projecteur.gguf");
    std::fs::write(&projecteur, b"GGUF\x03\0\0\0").unwrap();
    let mut lancement = lieu.lancement_dense();
    lancement.projecteur = projecteur.to_string_lossy().into_owned();
    let (lance, avis) = lancer_et_lire(&lieu, &moteur, lancement).await;
    assert_eq!(lance["env"]["CUDA_VISIBLE_DEVICES"], format!("{RTX3090},{RTX4070}"));
    assert_eq!(lance["env"]["LLAMA_ARG_FIT_TARGET"], "1229,614");
    let calcul = lieu.ajustements().pop().unwrap();
    assert_eq!(calcul["env"]["LLAMA_ARG_FIT_TARGET"], "1485,614");
    assert_eq!(
        calcul["env"]["CUDA_VISIBLE_DEVICES"],
        lance["env"]["CUDA_VISIBLE_DEVICES"]
    );
    assert_eq!(avis, EN_PARTIE);
    plus_rien(&lieu);
}

/// Lancés tels que demandés, sans ajustement ni marge : des couches choisies à la main, le processeur choisi, la
/// dictée et la voix, un moteur sans `--fit`, un moteur qui ne dit pas son aide.
async fn dense_ce_qui_reste_lance_comme_demande() {
    let comme_demande = |lance: &Value, couches: &str| {
        assert!(
            arguments_de(lance).contains(&format!("--n-gpu-layers {couches} ")),
            "{}",
            arguments_de(lance)
        );
        assert_eq!(lance["env"]["LLAMA_ARG_FIT"], "off");
        assert_eq!(lance["env"]["LLAMA_ARG_FIT_TARGET"], Value::Null);
    };
    let lieu = Lieu::new("dense-tel", json!({ "couches": 33 })).avec_fit_params();
    let lues = Arc::new(AtomicUsize::new(0));
    let moteur = lieu.moteur_sur(carte_de(8192.0), None, lues.clone());
    for couches in [20, 0] {
        let mut a_la_main = lieu.lancement_dense();
        a_la_main.couches_gpu = couches;
        let (lance, avis) = lancer_et_lire(&lieu, &moteur, a_la_main).await;
        comme_demande(&lance, &couches.to_string());
        assert_eq!(avis, "");
    }
    // « Processeur » choisi dans le bloc des cartes.
    let processeur = Peripheriques {
        cpu: true,
        cards: vec![RTX4070.into()],
        env: Vec::new(),
        card: None,
        several: false,
    };
    let sur_le_processeur = lieu.moteur_sur(carte_de(8192.0), Some(processeur), lues.clone());
    let (lance, avis) = lancer_et_lire(&lieu, &sur_le_processeur, lieu.lancement_dense()).await;
    comme_demande(&lance, "0");
    assert_eq!(avis, "");
    // La dictée et la voix.
    let mut autre = lieu.lancement_dense();
    autre.chat = false;
    autre.cache_des_prompts = false;
    let (lance, avis) = lancer_et_lire(&lieu, &moteur, autre).await;
    comme_demande(&lance, "999");
    assert_eq!(lance["env"]["LLAMA_ARG_CACHE_RAM"], "0");
    assert!(arguments_de(&lance).ends_with("--offline"), "{}", arguments_de(&lance));
    assert_eq!(avis, "");
    // Seules les couches choisies à la main ont une carte à regarder, une fois le modèle prêt.
    assert!(lues.load(Ordering::SeqCst) <= 1);
    assert!(lieu.ajustements().is_empty());

    for (nom, aide) in [
        (
            "dense-sans-fit",
            json!("-ngl,  --gpu-layers, --n-gpu-layers N   layers"),
        ),
        ("dense-muet", json!(false)),
    ] {
        let lieu = Lieu::new(nom, json!({ "couches": 33, "aide": aide })).avec_fit_params();
        let (lance, avis) = lancer_et_lire(&lieu, &lieu.moteur_avec(carte_de(8192.0)), lieu.lancement_dense()).await;
        comme_demande(&lance, "999");
        assert_eq!(avis, "");
        assert!(lieu.ajustements().is_empty());
        plus_rien(&lieu);
    }
    plus_rien(&lieu);
}

/// Démarré, jusqu'à prêt ou en erreur : chaque lancement de ce démarrage, et ce qui est dit sous le modèle.
async fn jusqu_au_bout(lieu: &Lieu, moteur: &Arc<Moteur>, lancement: Lancement) -> (Vec<Value>, String) {
    let avant = lieu.lancements().len();
    moteur.demarrer(lancement).await.unwrap();
    attendre_etat(moteur, |etat| etat != EtatModele::Loading).await;
    let avis = moteur.etat().notice;
    (lieu.lancements().split_off(avant), avis)
}

/// Avec `--fit` : la marge d'Axolithe, puis double, puis triple avec le projecteur sur le processeur ; une carte non
/// mesurée garde celle de llama.cpp, puis le double et le triple.
async fn dense_apres_un_manque_de_memoire_plus_de_marge() {
    let cibles = |lances: &[Value]| -> Vec<Value> {
        lances
            .iter()
            .map(|lance| lance["env"]["LLAMA_ARG_FIT_TARGET"].clone())
            .collect()
    };
    for (manques, lances_attendus, pret) in [(1, 2, true), (2, 3, true), (3, 3, false)] {
        let lieu = Lieu::new("dense-manque", json!({ "memoire": manques }));
        let projecteur = lieu.dossier.join("projecteur.gguf");
        std::fs::write(&projecteur, b"GGUF\x03\0\0\0").unwrap();
        let mut lancement = lieu.lancement_dense();
        lancement.projecteur = projecteur.to_string_lossy().into_owned();
        let moteur = lieu.moteur_avec(carte_de(12282.0));
        let (lances, _) = jusqu_au_bout(&lieu, &moteur, lancement).await;
        assert_eq!(lances.len(), lances_attendus, "{manques}");
        assert_eq!(cibles(&lances), ["614", "1228", "1842"][..lances_attendus]);
        for (essai, lance) in lances.iter().enumerate() {
            assert!(!arguments_de(lance).contains("--n-gpu-layers"));
            assert!(arguments_de(lance).contains("--ctx-size 8192"));
            assert_eq!(arguments_de(lance).contains("--no-mmproj-offload"), essai == 2);
        }
        if pret {
            assert_eq!(moteur.etat_seul(), EtatModele::Ready, "{:?}", moteur.journal());
        } else {
            assert_eq!(moteur.etat_seul(), EtatModele::Error);
            assert_eq!(moteur.erreur(), MANQUE);
        }
        moteur.arreter().await;
        plus_rien(&lieu);
    }
    let lieu = Lieu::new("dense-non-mesuree", json!({ "memoire": 99 }));
    let (lances, _) = jusqu_au_bout(&lieu, &lieu.moteur(), lieu.lancement_dense()).await;
    assert_eq!(cibles(&lances), [Value::Null, json!("2048"), json!("3072")]);
    plus_rien(&lieu);
}

/// Sans `--fit` : toutes les couches, la moitié, puis le processeur seul, et c'est dit ; un modèle qui ne dit pas ses
/// couches passe tout de suite au processeur.
async fn dense_sans_fit_la_moitie_puis_le_processeur() {
    let aide = "-ngl,  --gpu-layers, --n-gpu-layers N   layers";
    let couches = |lances: &[Value]| -> Vec<String> {
        lances
            .iter()
            .map(|lance| {
                let args = arguments_de(lance);
                let apres = args.split("--n-gpu-layers ").nth(1).unwrap();
                apres.split(' ').next().unwrap().to_string()
            })
            .collect()
    };
    for (manques, attendues, avis_attendu) in [
        (
            1,
            &["999", "16"][..],
            "Ce modèle est trop gros pour la carte graphique, il sera plus lent. Couches sur le processeur : environ \
             17 sur 33. Un contexte plus petit lui laisserait plus de place.",
        ),
        (2, &["999", "16", "0"][..], PROCESSEUR_SEUL),
    ] {
        let lieu = Lieu::new("sans-fit", json!({ "memoire": manques, "aide": aide }));
        let moteur = lieu.moteur_avec(carte_de(8192.0));
        let (lances, avis) = jusqu_au_bout(&lieu, &moteur, lieu.lancement_dense()).await;
        assert_eq!(couches(&lances), attendues);
        assert_eq!(moteur.etat_seul(), EtatModele::Ready);
        assert_eq!(avis, avis_attendu);
        for lance in &lances {
            assert_eq!(lance["env"]["LLAMA_ARG_FIT"], "off");
        }
        moteur.arreter().await;
        plus_rien(&lieu);
    }
    let lieu = Lieu::new("sans-fit-toujours", json!({ "memoire": 99, "aide": aide }));
    let moteur = lieu.moteur_avec(carte_de(8192.0));
    let (lances, _) = jusqu_au_bout(&lieu, &moteur, lieu.lancement_dense()).await;
    assert_eq!(couches(&lances), ["999", "16", "0"]);
    assert_eq!(moteur.erreur(), MANQUE);
    // L'en-tête ne dit pas les couches : rien à couper en deux.
    let mut sans_entete = lieu.lancement();
    sans_entete.couches_gpu = 999;
    let (lances, _) = jusqu_au_bout(&lieu, &moteur, sans_entete).await;
    assert_eq!(couches(&lances), ["999", "0"]);
    assert_eq!(moteur.erreur(), MANQUE);
    plus_rien(&lieu);
}

/// Un modèle qui repasse dans une boucle de couches, sur des cartes que personne n'a mesurées : laissé à llama.cpp, puis
/// sans ses experts sur elles, puis sur le processeur seul.
async fn une_boucle_de_couches_jusqu_au_processeur() {
    let lieu = Lieu::new("boucle", json!({ "memoire": 99 }));
    let octets = entete(
        &[
            ("general.architecture", "faux_boucle"),
            ("tokenizer.ggml.model", "gpt2"),
            ("tokenizer.chat_template", "{{ messages }}"),
        ],
        &[
            ("faux_boucle.block_count", 3),
            ("faux_boucle.loop.start", 1),
            ("faux_boucle.loop.end", 2),
            ("faux_boucle.loop.count", 3),
        ],
        &[
            "token_embd.weight",
            "blk.0.ffn_up_exps.weight",
            "blk.1.ffn_up_exps.weight",
            "blk.2.ffn_up_exps.weight",
        ],
    );
    std::fs::write(&lieu.modele, octets).unwrap();
    let mut lancement = lieu.lancement();
    lancement.couches_gpu = 999;
    let deux = Peripheriques {
        cpu: false,
        cards: vec![RTX4070.into(), RTX3090.into()],
        env: Vec::new(),
        card: None,
        several: true,
    };
    let plusieurs = lieu.moteur_sur(None, Some(deux), Arc::default());
    let (lances, _) = jusqu_au_bout(&lieu, &plusieurs, lancement).await;
    assert_eq!(lances.len(), 3);
    assert!(!arguments_de(&lances[0]).contains("--n-gpu-layers"));
    assert!(arguments_de(&lances[1]).contains("--cpu-moe --no-op-offload"));
    assert!(arguments_de(&lances[2]).contains("--n-gpu-layers 0 "));
    plus_rien(&lieu);
}

/// La mémoire d'un modèle, comptée par son moteur : une seule fois, en 8 bits ; il est dit entier sans la ligne « offloaded »,
/// et rien n'est recompté au lancement suivant.
async fn dense_entier_d_apres_le_compte_de_son_moteur() {
    let mesure = json!({ "q8_0": ["CUDA0 7000 1860 300", "Host 900 0 40"] });
    let lieu = Lieu::new("dense-compte", json!({ "mesure": mesure })).avec_fit_params();
    let mesures = || {
        std::fs::read_to_string(lieu.dossier.join("mesures.jsonl"))
            .unwrap_or_default()
            .lines()
            .count()
    };
    let sur = |mio: f64| {
        let carte = carte_de(mio);
        Moteur::new(Options {
            cartes: Some(Arc::new(|| Box::pin(async { sur_la_4070() }) as BoxFuture<'static, _>)),
            lire_carte: Arc::new(move |_| Box::pin(async move { carte })),
            sondes: Arc::new(Retenues::new(
                Arc::new(axolithe_engines::llama::choix::Systeme),
                Some(lieu.dossier.join("moteur-reponses.json")),
            )),
            ..systeme()
        })
    };
    let lancement = lieu.lancement_dense();
    for (mio, entier) in [(12282.0, true), (16384.0, true), (8192.0, false)] {
        let moteur = sur(mio);
        let (lance, _) = lancer_et_lire(&lieu, &moteur, lancement.clone()).await;
        assert!(arguments_de(&lance).contains(HUIT_BITS), "{mio}");
        assert_eq!(moteur.pose().unwrap().entier, entier, "{mio}");
        assert_eq!(lance["env"]["LLAMA_ARG_FIT"], "on");
        assert_eq!(mesures(), 1, "{mio}");
    }
    // Un autre contexte se recompte.
    let mut large = lancement;
    large.contexte *= 2;
    lancer_et_lire(&lieu, &sur(12282.0), large).await;
    assert_eq!(mesures(), 2);
    plus_rien(&lieu);
}

const HUIT_BITS: &str = "--cache-type-k q8_0 --cache-type-v q8_0";

/// Tout modèle s'ouvre avec un contexte en 8 bits : compté par son moteur ou non, laissé à llama.cpp, à des couches choisies à
/// la main, au processeur, ou pas du chat. Sauf celui qui garde ses 16 bits (la voix).
async fn tout_modele_a_son_contexte_en_8_bits() {
    let lieu = Lieu::new("huit-bits", json!({ "couches": 33, "ajustees": 20 })).avec_fit_params();
    let muet = Lieu::new("huit-bits-muet", json!({ "aide": false }));
    let les_couches = |lieu: &Lieu, couches: i64| {
        let mut lancement = lieu.lancement_dense();
        lancement.couches_gpu = couches;
        lancement
    };
    let mut pas_du_chat = lieu.lancement_dense();
    pas_du_chat.chat = false;
    for (lieu, lancement) in [
        (&lieu, les_couches(&lieu, 999)),
        (&lieu, les_couches(&lieu, 20)),
        (&lieu, les_couches(&lieu, 0)),
        (&lieu, pas_du_chat),
        (&muet, les_couches(&muet, 999)),
    ] {
        let (lance, _) = lancer_et_lire(lieu, &lieu.moteur_avec(carte_de(8192.0)), lancement).await;
        assert!(arguments_de(&lance).contains(HUIT_BITS), "{}", arguments_de(&lance));
    }
    // Ce que llama.cpp mettra sur le processeur est compté avec le même contexte.
    assert!(arguments_de(&lieu.ajustements()[0]).contains(HUIT_BITS));
    let mut en_seize = les_couches(&muet, 999);
    en_seize.seize = true;
    let (lance, _) = lancer_et_lire(&muet, &muet.moteur_avec(carte_de(8192.0)), en_seize).await;
    assert!(!arguments_de(&lance).contains("--cache-type"));
    plus_rien(&lieu);
    plus_rien(&muet);
}

/// Un moteur qui refuse les 8 bits pour ce modèle : il s'ouvre quand même, sans l'option, compté sans elle ; c'est retenu pour
/// eux deux, et redemandé quand le modèle ou le moteur change. Un autre arrêt n'y change rien.
async fn un_moteur_qui_refuse_les_8_bits_ouvre_quand_meme() {
    let mesure = json!({ "f16": ["CUDA0 7000 3500 300"] });
    let lieu = Lieu::new("refuse-huit", json!({ "refuseHuit": true, "mesure": mesure })).avec_fit_params();
    let lancement = lieu.lancement_dense();
    let ouvrir = async |attendues: &[bool]| {
        let deja = lieu.lancements().len();
        let mut options = systeme();
        options.cartes = Some(Arc::new(|| Box::pin(async { sur_la_4070() }) as BoxFuture<'static, _>));
        options.lire_carte = Arc::new(|_| Box::pin(async { carte_de(16_384.0) }));
        options.sondes = Arc::new(Retenues::new(
            Arc::new(axolithe_engines::llama::choix::Systeme),
            Some(lieu.dossier.join("moteur-reponses.json")),
        ));
        let moteur = Moteur::new(options);
        moteur.demarrer(lancement.clone()).await.unwrap();
        pret(&moteur).await;
        assert!(moteur.pose().unwrap().entier, "compté en 16 bits");
        moteur.arreter().await;
        let en_huit: Vec<bool> = lieu.lancements()[deja..]
            .iter()
            .map(|lance| arguments_de(lance).contains("--cache-type"))
            .collect();
        assert_eq!(en_huit, attendues);
    };
    ouvrir(&[true, false]).await;
    ouvrir(&[false]).await;
    // Le modèle remplacé par un autre, au même endroit.
    let mut remplace = std::fs::read(&lancement.modele).unwrap();
    remplace.push(0);
    std::fs::write(&lancement.modele, remplace).unwrap();
    ouvrir(&[true, false]).await;
    plus_rien(&lieu);

    let casse = Lieu::new(
        "arret-huit",
        json!({ "sortie": { "code": 1, "dit": "Segmentation fault" } }),
    );
    let moteur = casse.moteur_avec(carte_de(16_384.0));
    let (lances, _) = jusqu_au_bout(&casse, &moteur, casse.lancement_dense()).await;
    assert_eq!(moteur.etat_seul(), EtatModele::Error);
    assert!(lances.iter().all(|lance| arguments_de(lance).contains(HUIT_BITS)));
    plus_rien(&casse);
}

/// Un arrêt demandé pendant que la relance se prépare : rien d'autre n'est lancé.
async fn arret_entre_deux_relances() {
    let lieu = Lieu::new("arret-relance", json!({ "memoire": 99, "ajustementDelai": 600_000 })).avec_fit_params();
    let moteur = lieu.moteur_avec(carte_de(8192.0));
    moteur.demarrer(lieu.lancement_dense()).await.unwrap();
    attendre_vu("la relance qui se prépare", || {
        let ajustements = lieu.ajustements().len();
        if ajustements >= 2 { Ok(()) } else { Err(ajustements) }
    })
    .await;
    assert_eq!(lieu.ajustements().len(), 2);
    // Son calcul est attendu trente secondes au plus : l'arrêt ne les attend pas.
    let debut = Instant::now();
    moteur.arreter().await;
    assert!(debut.elapsed() < Duration::from_secs(25), "{:?}", debut.elapsed());
    assert_eq!(moteur.etat_seul(), EtatModele::Stopped);
    assert_eq!(moteur.erreur(), "");
    assert_eq!(lieu.lancements().len(), 1);
    plus_rien(&lieu);
}

async fn des_couches_choisies_a_la_main_ne_sont_pas_relancees() {
    let lieu = Lieu::new("a-la-main", json!({ "memoire": 99 }));
    let mut lancement = lieu.lancement_dense();
    lancement.couches_gpu = 20;
    let moteur = lieu.moteur_avec(carte_de(8192.0));
    let (lances, _) = jusqu_au_bout(&lieu, &moteur, lancement).await;
    assert_eq!(lances.len(), 1);
    assert_eq!(
        moteur.erreur(),
        "La mémoire de la carte graphique manque avec les 20 couches que vous avez choisi d’y mettre. Choisissez-en \
         moins sur la page de ce modèle (Calcul), ou réduisez le contexte."
    );
    plus_rien(&lieu);
}
