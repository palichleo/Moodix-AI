//! Les routes des moteurs, essayées par le vrai serveur avec un faux llama-server (celui d'axolithe-engines : ce
//! programme d'essais se copie sous le nom `llama-server` et le joue). Repris de tests/smoke.mjs,
//! tests/memory-free.mjs, tests/dictation.mjs, tests/dictation-atelier.mjs, tests/voice.mjs, tests/llama-busy.mjs
//! et tests/llama-builds.mjs (la mise en service), pour ce que le juge ne peut pas préparer : les builds et les
//! fichiers des modèles de la dictée et de la voix, un catalogue à leurs tailles, une création qui tient la carte.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "un programme d'essais (sans le harnais de Rust, cfg(test) n'y est pas posé)"
)]

#[path = "../../axolithe-engines/tests/faux/mod.rs"]
mod faux;

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant};

use axolithe_core::chemins::Dossiers;
use axolithe_core::file::{Acces, Demande, Genre, Lieu as Place, Politique};
use axolithe_engines::etat::EtatModele;
use axolithe_essais::{AU_PLUS, Essai, attendre_que, attendre_vu, jouer_les_essais};
use axolithe_server::{ChoixCoffre, Lance, Options, ReglesControle, lancer};
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

/// Un essai : une fonction qui rend son futur.
type Futur = fn() -> LocalBoxFuture<'static, ()>;

fn main() -> ExitCode {
    if faux::est_le_faux() {
        faux::principal();
        return ExitCode::SUCCESS;
    }
    let essais: Vec<(&'static str, Futur)> = vec![
        ("le_modele_de_chat_ses_refus_et_la_memoire", || {
            le_modele_de_chat_ses_refus_et_la_memoire().boxed_local()
        }),
        ("le_contexte_accepte_rouvre_le_modele", || {
            le_contexte_accepte_rouvre_le_modele().boxed_local()
        }),
        ("la_temperature_choisie_arrive_au_moteur", || {
            la_temperature_choisie_arrive_au_moteur().boxed_local()
        }),
        ("le_niveau_de_reflexion_arrive_a_un_gabarit_qui_lit_sa_force", || {
            le_niveau_de_reflexion_arrive_a_un_gabarit_qui_lit_sa_force().boxed_local()
        }),
        ("nano_recoit_le_tirage_de_sa_fiche", || {
            nano_recoit_le_tirage_de_sa_fiche().boxed_local()
        }),
        ("un_gabarit_qui_lit_enable_thinking_recoit_la_meme_requete", || {
            un_gabarit_qui_lit_enable_thinking_recoit_la_meme_requete().boxed_local()
        }),
        ("le_moteur_tombe_en_devinant_la_reponse_se_refait", || {
            le_moteur_tombe_en_devinant_la_reponse_se_refait().boxed_local()
        }),
        ("une_creation_tient_la_carte", || {
            une_creation_tient_la_carte().boxed_local()
        }),
        ("une_lecture_n_ouvre_pas_le_modele_et_attend_la_creation", || {
            une_lecture_n_ouvre_pas_le_modele_et_attend_la_creation().boxed_local()
        }),
        ("une_conversation_et_une_lecture_a_cote_d_une_reponse", || {
            une_conversation_et_une_lecture_a_cote_d_une_reponse().boxed_local()
        }),
        ("le_debut_se_lit_au_repos_et_sert_aux_suivantes", || {
            le_debut_se_lit_au_repos_et_sert_aux_suivantes().boxed_local()
        }),
        ("chaque_conversation_retrouve_sa_place", || {
            chaque_conversation_retrouve_sa_place().boxed_local()
        }),
        ("la_question_de_la_memoire_garde_sa_place", || {
            la_question_de_la_memoire_garde_sa_place().boxed_local()
        }),
        ("le_moteur_tombe_pendant_une_lecture_a_plusieurs", || {
            le_moteur_tombe_pendant_une_lecture_a_plusieurs().boxed_local()
        }),
        ("la_dictee_ecrite_par_son_moteur", || {
            la_dictee_ecrite_par_son_moteur().boxed_local()
        }),
        ("la_dictee_montre_les_mots_pendant_qu_on_parle", || {
            la_dictee_montre_les_mots_pendant_qu_on_parle().boxed_local()
        }),
        ("l_apercu_de_la_dictee_passe_apres_le_reste", || {
            l_apercu_de_la_dictee_passe_apres_le_reste().boxed_local()
        }),
        ("la_dictee_prend_le_llama_cpp_du_chat", || {
            la_dictee_prend_le_llama_cpp_du_chat().boxed_local()
        }),
        ("la_dictee_refusee_par_la_carte", || {
            la_dictee_refusee_par_la_carte().boxed_local()
        }),
        ("la_dictee_prend_la_place_libre", || {
            la_dictee_prend_la_place_libre().boxed_local()
        }),
        ("la_dictee_sur_une_carte_que_llama_cpp_dit", || {
            la_dictee_sur_une_carte_que_llama_cpp_dit().boxed_local()
        }),
        ("la_voix_dite_et_gardee", || la_voix_dite_et_gardee().boxed_local()),
        ("la_dictee_et_la_voix_gardent_leur_place_a_cote_du_chat", || {
            la_dictee_et_la_voix_gardent_leur_place_a_cote_du_chat().boxed_local()
        }),
        ("la_mise_en_service_d_un_build", || {
            la_mise_en_service_d_un_build().boxed_local()
        }),
        ("deux_cartes_chaque_moteur_la_sienne", || {
            deux_cartes_chaque_moteur_la_sienne().boxed_local()
        }),
        ("l_arret_du_serveur_rend_tout", || {
            l_arret_du_serveur_rend_tout().boxed_local()
        }),
        ("deux_cartes_une_carte_pleine_ne_suffit_pas", || {
            deux_cartes_une_carte_pleine_ne_suffit_pas().boxed_local()
        }),
        ("deux_cartes_une_image_se_fait_a_cote_du_chat", || {
            deux_cartes_une_image_se_fait_a_cote_du_chat().boxed_local()
        }),
        ("deux_cartes_le_chat_entier_sur_l_autre_reste", || {
            deux_cartes_le_chat_entier_sur_l_autre_reste().boxed_local()
        }),
        ("un_modele_distant_choisi_le_modele_local_ne_demarre_pas", || {
            un_modele_distant_choisi_le_modele_local_ne_demarre_pas().boxed_local()
        }),
        ("un_autre_llm_choisi_l_ancien_quitte_la_carte", || {
            un_autre_llm_choisi_l_ancien_quitte_la_carte().boxed_local()
        }),
    ];
    jouer_les_essais(
        essais
            .into_iter()
            // Chaque essai sur son fil et son exécuteur, comme `#[tokio::test]` : ce que le serveur laisse tourner est
            // coupé avec eux, et son dossier effacé ensuite.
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

const PROGRAMME: &str = if cfg!(windows) {
    "llama-server.exe"
} else {
    "llama-server"
};

/// Un dossier d'essai : les données, les modèles, la page (et `runner/downloads.json` à côté d'elle).
struct Lieu {
    racine: PathBuf,
    donnees: PathBuf,
    modeles: PathBuf,
    page: PathBuf,
    /// La racine, effacée avec le lieu.
    _garde: axolithe_essais::Dossier,
}

impl Lieu {
    fn new(nom: &str) -> Lieu {
        let base = Path::new(env!("CARGO_TARGET_TMPDIR")).join("moteurs");
        std::fs::create_dir_all(&base).unwrap();
        let garde = tempfile::Builder::new().prefix(nom).tempdir_in(&base).unwrap();
        let racine = garde.path().to_path_buf();
        let (donnees, modeles, page) = (racine.join("donnees"), racine.join("modeles"), racine.join("public"));
        for dossier in [&donnees, &modeles, &page, &racine.join("runner")] {
            std::fs::create_dir_all(dossier).unwrap();
        }
        std::fs::write(page.join("index.html"), "<!doctype html><title>Axolithe</title>").unwrap();
        // Le catalogue : les fichiers de la dictée et de la voix, à la taille des faux.
        let source = |chemin: &str| json!({ "repo": "essai/essai", "revision": "0", "path": chemin, "size": 4, "sha256": "", "license": { "name": "Apache-2.0", "url": "https://spdx.org/licenses/Apache-2.0.html" } });
        let catalogue = json!({
            "Qwen3-ASR-1.7B-Q8_0.gguf": source("Qwen3-ASR-1.7B-Q8_0.gguf"),
            "mmproj-Qwen3-ASR-1.7B-BF16.gguf": source("mmproj-Qwen3-ASR-1.7B-BF16.gguf"),
            "ZONOS3-Mini-Q8_0.gguf": source("ZONOS3-Mini-Q8_0.gguf"),
            "mmproj-ZONOS3-Mini-F32.gguf": source("mmproj-ZONOS3-Mini-F32.gguf"),
        });
        std::fs::write(racine.join("runner").join("downloads.json"), catalogue.to_string()).unwrap();
        Lieu {
            racine,
            donnees,
            modeles,
            page,
            _garde: garde.into(),
        }
    }

    /// Le faux llama-server dans `dossier`, réglé par `reglage` ; son chemin.
    fn faux(&self, dossier: &Path, reglage: Value) -> PathBuf {
        std::fs::create_dir_all(dossier).unwrap();
        let moteur = dossier.join(PROGRAMME);
        let ici = std::env::current_exe().unwrap();
        if std::fs::hard_link(&ici, &moteur).is_err() {
            std::fs::copy(&ici, &moteur).unwrap();
        }
        Self::regler_le_faux(dossier, reglage);
        moteur
    }

    /// Ce qu'un faux déjà posé fera au lancement suivant (son programme tourne peut-être).
    fn regler_le_faux(dossier: &Path, mut reglage: Value) {
        reglage["journal"] = json!(dossier.join("lancements.jsonl"));
        std::fs::write(dossier.join("llama-server.json"), reglage.to_string()).unwrap();
    }

    fn lancements(dossier: &Path) -> Vec<Value> {
        std::fs::read_to_string(dossier.join("lancements.jsonl"))
            .unwrap_or_default()
            .lines()
            .map(|ligne| serde_json::from_str(ligne).unwrap())
            .collect()
    }

    /// Les deux fichiers d'un modèle de la dictée ou de la voix, au dossier des modèles.
    fn fichiers(&self, sous_dossier: &str, noms: [&str; 2]) {
        let dossier = self.modeles.join(sous_dossier);
        std::fs::create_dir_all(&dossier).unwrap();
        for nom in noms {
            std::fs::write(dossier.join(nom), b"GGUF").unwrap();
        }
    }

    async fn lancer(&self) -> Lance {
        self.lancer_avec(ChoixCoffre::Memoire, ReglesControle::default()).await
    }

    async fn lancer_avec(&self, coffre: ChoixCoffre, controle: ReglesControle) -> Lance {
        let dossiers = Dossiers::depuis(self.donnees.clone(), Some(self.modeles.clone()), self.page.clone());
        let lance = lancer(Options {
            port: 0,
            dossiers,
            coffre,
            controle,
        })
        .await
        .unwrap();
        un_disque(&lance, 0.5);
        lance
    }

    /// Le modèle de chat réglé sur un faux.
    async fn chat(&self, lance: &Lance, reglage: Value) -> PathBuf {
        let dossier = self.racine.join("chat");
        let moteur = self.faux(&dossier, reglage);
        let modele = self.modeles.join("modele.gguf");
        std::fs::write(&modele, b"GGUF\x03\0\0\0").unwrap();
        let config = json!({ "enginePath": moteur, "modelPath": modele, "projectorPath": "", "contextSize": 32768, "gpuLayers": 0 });
        let reponse = demander(lance, "POST", "/api/config", &config.to_string()).await;
        assert_eq!(reponse.statut, 200, "{}", reponse.texte());
        dossier
    }
}

struct Reponse {
    statut: u16,
    entetes: Vec<(String, String)>,
    corps: Vec<u8>,
}

impl Reponse {
    fn texte(&self) -> String {
        String::from_utf8_lossy(&self.corps).into_owned()
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.corps).unwrap_or_else(|_| panic!("JSON attendu : {}", self.texte()))
    }

    fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes
            .iter()
            .find(|(cle, _)| cle.eq_ignore_ascii_case(nom))
            .map(|(_, valeur)| valeur.as_str())
    }
}

/// Une demande HTTP/1.1 écrite à la main, sa réponse lue jusqu'à la fermeture.
async fn envoyer(lance: &Lance, methode: &str, chemin: &str, genre: &str, corps: &[u8]) -> Reponse {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let tete = format!(
        "{methode} {chemin} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\nAuthorization: Bearer {}\r\nContent-Type: {genre}\r\nContent-Length: {}\r\n\r\n",
        lance.adresse.port(),
        lance.etat.jeton,
        corps.len()
    );
    // D'un seul envoi : le serveur a pu répondre et fermer avant que le corps, parti à part, n'arrive.
    flux.write_all(&[tete.as_bytes(), corps].concat()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let fin = octets.windows(4).position(|fenetre| fenetre == b"\r\n\r\n").unwrap();
    let tete = String::from_utf8_lossy(&octets[..fin]).into_owned();
    let mut lignes = tete.lines();
    let statut = lignes.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let entetes: Vec<(String, String)> = lignes
        .filter_map(|ligne| ligne.split_once(':'))
        .map(|(nom, valeur)| (nom.trim().to_string(), valeur.trim().to_string()))
        .collect();
    let mut corps = octets[fin + 4..].to_vec();
    if entetes
        .iter()
        .any(|(nom, valeur)| nom.eq_ignore_ascii_case("transfer-encoding") && valeur == "chunked")
    {
        corps = dechunker(&corps);
    }
    Reponse { statut, entetes, corps }
}

fn dechunker(octets: &[u8]) -> Vec<u8> {
    let mut sortie = Vec::new();
    let mut position = 0;
    while let Some(fin) = octets[position..].windows(2).position(|f| f == b"\r\n") {
        let taille =
            usize::from_str_radix(String::from_utf8_lossy(&octets[position..position + fin]).trim(), 16).unwrap();
        position += fin + 2;
        if taille == 0 {
            break;
        }
        sortie.extend_from_slice(&octets[position..position + taille]);
        position += taille + 2;
    }
    sortie
}

async fn demander(lance: &Lance, methode: &str, chemin: &str, corps: &str) -> Reponse {
    envoyer(lance, methode, chemin, "application/json", corps.as_bytes()).await
}

async fn etat(lance: &Lance) -> Value {
    demander(lance, "GET", "/api/status", "").await.json()
}

async fn attendre(lance: &Lance, voulu: &str) -> Value {
    attendre_que(&format!("le moteur à « {voulu} »"), async || {
        let lu = etat(lance).await;
        if lu["state"] == voulu { Ok(lu) } else { Err(lu) }
    })
    .await
}

/// Une réponse du modèle de chat en cours, telle que la file la tient.
async fn une_reponse(lance: &Lance) -> axolithe_core::file::Place {
    let demande = Demande::new(Genre::ReponseChat, &[(Place::ModeleChat, Acces::Seul)], true);
    lance.etat.file.prendre(demande, Politique::SiLibre).await.unwrap()
}

async fn arreter(lance: Lance) {
    lance.etat.arret.annuler();
    tokio::time::timeout(AU_PLUS, lance.fini).await.unwrap().unwrap();
}

fn vivants(dossier: &Path) -> Vec<u32> {
    Lieu::lancements(dossier)
        .iter()
        .map(|lancement| u32::try_from(lancement["pid"].as_u64().unwrap()).unwrap())
        .filter(|pid| faux::tourne(dossier, *pid))
        .collect()
}

/// La suite des lignes du journal qui commencent par `debut`, une fois qu'il y en a `au_moins` : la réponse d'un moteur
/// arrive avant que sa sortie soit lue.
async fn dites(journal: impl Fn() -> Vec<String>, debut: &str, au_moins: usize) -> Vec<String> {
    attendre_vu("ce que le moteur écrit, lu", || {
        let lues = journal();
        let dites: Vec<String> = lues
            .iter()
            .filter_map(|ligne| ligne.strip_prefix(debut).map(str::to_string))
            .collect();
        if dites.len() >= au_moins {
            Ok(dites)
        } else {
            Err(format!("{lues:?}"))
        }
    })
    .await
}

/// Un WAV PCM 16 bits mono.
fn wav(debit: u32, secondes: f64) -> Vec<u8> {
    axolithe_engines::son::wav_de_silence(debit, secondes)
}

async fn le_modele_de_chat_ses_refus_et_la_memoire() {
    let lieu = Lieu::new("chat");
    let lance = lieu.lancer().await;
    let dossier = lieu.chat(&lance, json!({ "chargement": 400 })).await;
    let demarre = demander(&lance, "POST", "/api/start", "{}").await;
    assert_eq!(demarre.statut, 202, "{}", demarre.texte());
    // L'état du modèle seul, comme `chat.status()`.
    assert_eq!(demarre.json()["state"], "loading");
    assert!(demarre.json().get("runner").is_none());
    let deux = demander(&lance, "POST", "/api/start", "{}").await;
    assert_eq!(deux.statut, 409);
    assert_eq!(
        deux.json()["error"],
        "Le moteur est déjà démarré. Arrêtez-le avant de changer de modèle."
    );
    let pret = attendre(&lance, "ready").await;
    assert_eq!(pret["busy"], false);
    assert_eq!(pret["logs"].as_array().unwrap().last().unwrap(), "Moteur prêt.");
    // Ses réglages ne changent pas pendant qu'il tourne.
    let reglage = demander(
        &lance,
        "POST",
        "/api/config",
        &json!({ "enginePath": "", "modelPath": "", "projectorPath": "", "contextSize": 32768, "gpuLayers": 0 })
            .to_string(),
    )
    .await;
    assert_eq!(reglage.statut, 409);
    assert_eq!(
        reglage.json()["error"],
        "Arrêtez le moteur avant de modifier sa configuration."
    );
    // Sa température, si : elle part avec chaque réponse. Le modèle reste ouvert.
    let garde = axolithe_server_config(&lance).await;
    let id = axolithe_models::bibliotheque::identifiant(&garde.model_path, &garde.projector_path);
    let regler = async |plus: Value| {
        let mut valeurs =
            json!({ "contextSize": garde.context_size, "maxOutputTokens": null, "gpuLayers": garde.gpu_layers });
        valeurs
            .as_object_mut()
            .unwrap()
            .extend(plus.as_object().unwrap().clone());
        demander(
            &lance,
            "POST",
            "/api/settings",
            &json!({ "llms": { id.clone(): valeurs } }).to_string(),
        )
        .await
    };
    let chaude = regler(json!({ "temperature": 0.35 })).await;
    assert_eq!(chaude.statut, 200, "{}", chaude.texte());
    assert_eq!(chaude.json()["config"]["temperature"], 0.35);
    let refus = regler(json!({ "temperature": 0.35, "contextSize": 65536 })).await;
    assert_eq!(
        (refus.statut, refus.json()["error"].clone()),
        (409, json!("Arrêtez le modèle avant de modifier ses réglages."))
    );
    let rendue = regler(json!({ "temperature": "auto" })).await;
    assert_eq!(rendue.statut, 200, "{}", rendue.texte());
    assert!(rendue.json()["config"].get("temperature").is_none());
    assert_eq!(
        (etat(&lance).await["state"].clone(), vivants(&dossier).len()),
        (json!("ready"), 1)
    );
    // Une réponse en cours : la mémoire n'est pas rendue, rien n'est touché.
    let reponse = une_reponse(&lance).await;
    let tenue = demander(&lance, "POST", "/api/memory/free", "{}").await;
    assert_eq!(
        (tenue.statut, tenue.json()["error"].clone()),
        (409, json!("Attendez la fin de la réponse en cours."))
    );
    let studio = demander(&lance, "POST", "/api/studio/release", "{}").await.json();
    assert_eq!(studio["released"], false);
    assert_eq!(etat(&lance).await["state"], "ready");
    drop(reponse);
    // Libérée : le modèle arrêté, la dictée et la voix rendues ; une seconde fois, rien de plus du chat.
    let liberee = demander(&lance, "POST", "/api/memory/free", "{}").await;
    assert_eq!(liberee.statut, 200, "{}", liberee.texte());
    let liberee = liberee.json();
    assert_eq!(liberee["state"], "stopped");
    assert_eq!(
        liberee["freed"],
        json!({ "chat": true, "card": false, "models": false, "dictation": true, "voice": true })
    );
    assert!(
        vivants(&dossier).is_empty(),
        "la carte est rendue quand l'arrêt est dit fini"
    );
    let encore = demander(&lance, "POST", "/api/memory/free", "{}").await.json();
    assert_eq!(encore["freed"]["chat"], false);
    // Le Studio rend la carte, même pendant le chargement.
    demander(&lance, "POST", "/api/start", "{}").await;
    let rendu = demander(&lance, "POST", "/api/studio/release", "{}").await.json();
    assert_eq!(rendu["released"], true);
    assert_eq!(rendu["status"]["state"], "stopped");
    assert!(vivants(&dossier).is_empty());
    // « Arrêter » : la même chose, sans dire ce qui est parti.
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    let arrete = demander(&lance, "POST", "/api/stop", "{}").await.json();
    assert_eq!(arrete["state"], "stopped");
    assert!(arrete.get("freed").is_none());
    assert!(vivants(&dossier).is_empty());
    arreter(lance).await;
}

/// Un autre LLM local choisi pendant que le modèle tourne : l'ancien quitte la carte, et c'est le choisi qui part au
/// démarrage suivant. Le même, choisi de nouveau, ne l'arrête pas.
async fn un_autre_llm_choisi_l_ancien_quitte_la_carte() {
    let lieu = Lieu::new("autre-llm");
    let lance = lieu.lancer().await;
    let dossier = lieu.chat(&lance, json!({})).await;
    let premier = lieu.modeles.join("modele.gguf");
    let autre = lieu.modeles.join("autre-Q8_0.gguf");
    std::fs::write(&autre, b"GGUF\x03\0\0\0").unwrap();
    let ajouter =
        |chemin: &Path, nom: &str| json!({ "name": nom, "modelPath": chemin, "projectorPath": "" }).to_string();
    let id_de = |reponse: Reponse| reponse.json()["profile"]["id"].as_str().unwrap().to_string();
    let premier_id = id_de(demander(&lance, "POST", "/api/models/add", &ajouter(&premier, "Premier")).await);
    let autre_id = id_de(demander(&lance, "POST", "/api/models/add", &ajouter(&autre, "Autre")).await);
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    // Le même LLM : rien ne change, il reste prêt.
    let meme = demander(
        &lance,
        "POST",
        "/api/models/select",
        &json!({ "id": premier_id }).to_string(),
    )
    .await;
    assert_eq!(meme.statut, 200, "{}", meme.texte());
    assert_eq!(etat(&lance).await["state"], "ready");
    // Le même, dont le chemin est gardé avec l'autre barre : il reste prêt aussi.
    if cfg!(windows) {
        let texte = premier.to_str().unwrap();
        let autre_barre = if texte.contains('/') {
            texte.replace('/', "\\")
        } else {
            texte.replace('\\', "/")
        };
        let penche = id_de(
            demander(
                &lance,
                "POST",
                "/api/models/add",
                &json!({ "name": "Premier", "modelPath": autre_barre, "projectorPath": "" }).to_string(),
            )
            .await,
        );
        let choisi = demander(
            &lance,
            "POST",
            "/api/models/select",
            &json!({ "id": penche }).to_string(),
        )
        .await;
        assert_eq!(choisi.statut, 200, "{}", choisi.texte());
        assert_eq!(etat(&lance).await["state"], "ready");
    }
    // Un autre : l'ancien quitte la carte.
    let choisi = demander(
        &lance,
        "POST",
        "/api/models/select",
        &json!({ "id": autre_id }).to_string(),
    )
    .await;
    assert_eq!(choisi.statut, 200, "{}", choisi.texte());
    assert_eq!(choisi.json()["status"]["state"], "stopped");
    assert!(vivants(&dossier).is_empty(), "l'ancien n'occupe plus la carte");
    // Au démarrage suivant, c'est lui qui part.
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    let lancements = Lieu::lancements(&dossier);
    assert_eq!(lancements.len(), 2);
    let args = lancements[1]["args"].as_array().unwrap();
    let modele = args
        .iter()
        .position(|arg| arg == "-m")
        .map(|rang| Path::new(args[rang + 1].as_str().unwrap()));
    assert_eq!(modele, Some(autre.as_path()));
    // Retiré de la liste, celui qui tourne s'arrête, comme la question de la page le dit ; un autre, non.
    let retirer = async |id: &str| {
        let corps = json!({ "id": id }).to_string();
        demander(&lance, "POST", "/api/models/remove", &corps).await.json()["status"]["state"].clone()
    };
    assert_eq!(retirer(&premier_id).await, "ready");
    assert_eq!(retirer(&autre_id).await, "stopped");
    assert!(vivants(&dossier).is_empty(), "il n'occupe plus la carte");
    arreter(lance).await;
}

/// Le contexte plus petit que l'utilisateur accepte pendant que son modèle s'ouvre : gardé dans ses réglages, le modèle
/// rouvert avec lui, et le message qui l'attendait l'attend encore. Refusé sous une réponse ou une création.
async fn le_contexte_accepte_rouvre_le_modele() {
    let lieu = Lieu::new("contexte-accepte");
    let lance = lieu.lancer().await;
    let dossier = lieu.chat(&lance, json!({ "chargement": 1500 })).await;
    let accepter = async |contexte: Value| {
        let corps = json!({ "contextSize": contexte }).to_string();
        demander(&lance, "POST", "/api/llm/context", &corps).await
    };
    // Arrêté : seulement gardé.
    let garde = accepter(json!(131_072)).await;
    assert_eq!(garde.statut, 200, "{}", garde.texte());
    assert_eq!(garde.json()["config"]["contextSize"], 131_072);
    assert_eq!(garde.json()["status"]["state"], "stopped");
    assert_eq!(accepter(json!(12)).await.statut, 400);
    assert_eq!(accepter(Value::Null).await.statut, 400);
    // En train de s'ouvrir, un message l'attend.
    const CONVERSATION: &str = "aaaaaaaa-0000-4000-8000-000000000021";
    let message = json!({ "conversationId": CONVERSATION, "message": { "role": "user", "content": "Bonjour." } });
    let parti = demander(&lance, "POST", "/api/tours", &message.to_string()).await;
    assert_eq!(parti.statut, 202, "{}", parti.texte());
    attendre(&lance, "loading").await;
    // Accepté aussitôt, avant même que son programme soit lancé ; puis un autre, pendant qu'il charge.
    assert_eq!(accepter(json!(262_144)).await.statut, 200);
    let contextes = || -> Vec<String> {
        let lancements = Lieu::lancements(&dossier);
        let args = lancements.iter().map(|lancement| lancement["args"].as_array().unwrap());
        args.map(|args| {
            let rang = args.iter().position(|arg| arg == "--ctx-size").unwrap();
            args[rang + 1].as_str().unwrap().to_string()
        })
        .collect()
    };
    attendre_que("le modèle rouvert avec le premier contexte accepté", async || {
        let lances = contextes();
        if lances.last().is_some_and(|dernier| dernier == "262144") {
            Ok(())
        } else {
            Err(format!("{lances:?}"))
        }
    })
    .await;
    let accepte = accepter(json!(65_536)).await;
    assert_eq!(accepte.statut, 200, "{}", accepte.texte());
    assert_eq!(accepte.json()["config"]["contextSize"], 65_536);
    assert_eq!(accepte.json()["status"]["state"], "loading");
    let repondu = attendre_que("la réponse du message qui attendait", async || {
        let route = format!("/api/history/{CONVERSATION}");
        let gardee = demander(&lance, "GET", &route, "").await;
        let tour = demander(&lance, "GET", &format!("/api/tours?conversation={CONVERSATION}"), "")
            .await
            .json();
        let messages = gardee.json()["messages"].as_array().cloned().unwrap_or_default();
        let dernier = messages
            .last()
            .filter(|message| message["role"] == "assistant")
            .cloned();
        dernier.ok_or_else(|| format!("{messages:?} {tour}"))
    })
    .await;
    assert!(repondu["error"].is_null(), "{repondu}");
    attendre(&lance, "ready").await;
    let lances = contextes();
    assert_eq!(lances[lances.len() - 2..], ["262144", "65536"]);
    let relus = demander(&lance, "GET", "/api/bootstrap", "").await.json();
    assert_eq!(relus["config"]["contextSize"], 65_536);
    // Le même : rien ne bouge.
    assert_eq!(accepter(json!(65_536)).await.json()["status"]["state"], "ready");
    // Sous une réponse, ou une création : refusé, rien n'a changé.
    let reponse = une_reponse(&lance).await;
    assert_eq!(accepter(json!(32_768)).await.statut, 409);
    drop(reponse);
    let creation = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Place::Carte(0), Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    assert_eq!(accepter(json!(32_768)).await.statut, 409);
    drop(creation);
    assert_eq!(contextes(), lances);
    arreter(lance).await;
}

/// La température réglée pendant que le modèle est ouvert part avec le message suivant, et il n'est pas rouvert pour elle.
async fn la_temperature_choisie_arrive_au_moteur() {
    let lieu = Lieu::new("temperature");
    let lance = lieu.lancer().await;
    let dossier = lieu.chat(&lance, json!({})).await;
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    let garde = axolithe_server_config(&lance).await;
    let id = axolithe_models::bibliotheque::identifiant(&garde.model_path, &garde.projector_path);
    let voulues = [json!("auto"), json!(0.35), json!(0), json!(2), json!("auto")];
    for (rang, temperature) in voulues.iter().enumerate() {
        let valeurs = json!({ "contextSize": garde.context_size, "maxOutputTokens": null, "gpuLayers": garde.gpu_layers, "temperature": temperature });
        let corps = json!({ "llms": { id.clone(): valeurs } }).to_string();
        // (Pas sous une réponse : le titre de la conversation d'avant peut s'écrire encore.)
        attendre_que("la température gardée", async || {
            let reponse = demander(&lance, "POST", "/api/settings", &corps).await;
            if reponse.statut == 200 {
                Ok(())
            } else {
                Err(reponse.texte())
            }
        })
        .await;
        let conversation = format!("aaaaaaaa-0000-4000-8000-0000000000{}", 40 + rang);
        let message = json!({ "conversationId": conversation, "message": { "role": "user", "content": "Bonjour." } });
        let parti = demander(&lance, "POST", "/api/tours", &message.to_string()).await;
        assert_eq!(parti.statut, 202, "{}", parti.texte());
        attendre_que("la réponse", async || {
            let gardee = demander(&lance, "GET", &format!("/api/history/{conversation}"), "")
                .await
                .json();
            let messages = gardee["messages"].as_array().cloned().unwrap_or_default();
            if messages.last().is_some_and(|dernier| dernier["role"] == "assistant") {
                Ok(())
            } else {
                Err(format!("{messages:?}"))
            }
        })
        .await;
    }
    // Les titres gardent la leur (0,2) ; chaque réponse, celle du moment : 0,7 tant que rien n'est choisi.
    let recues = attendre_que("chaque réponse et sa température", async || {
        let journal = lance.etat.moteurs.chat.journal();
        let recues: Vec<String> = journal
            .iter()
            .filter_map(|ligne| ligne.strip_prefix("Température : ").map(str::to_string))
            .filter(|recue| recue != "0.2")
            .collect();
        if recues.len() == voulues.len() {
            Ok(recues)
        } else {
            Err(format!("{journal:?}"))
        }
    })
    .await;
    assert_eq!(recues, ["0.7", "0.35", "0", "2", "0.7"]);
    // Tout cela sans rouvrir le modèle.
    assert_eq!(Lieu::lancements(&dossier).len(), 1);
    arreter(lance).await;
}

/// Un GGUF qui dit le tirage de ses auteurs, celui de Muse Glimmer 1.5.
fn modele_et_son_tirage() -> Vec<u8> {
    let mut octets = b"GGUF\x03\0\0\0".to_vec();
    octets.extend(0u64.to_le_bytes());
    octets.extend(3u64.to_le_bytes());
    for (nom, genre, valeur) in [
        ("top_k", 5u32, 64i32.to_le_bytes()),
        ("top_p", 6, 0.95f32.to_le_bytes()),
        ("temp", 6, 1f32.to_le_bytes()),
    ] {
        let cle = format!("general.sampling.{nom}");
        octets.extend((cle.len() as u64).to_le_bytes());
        octets.extend(cle.as_bytes());
        octets.extend(genre.to_le_bytes());
        octets.extend(valeur);
    }
    octets
}

/// Un message par niveau de réflexion, chacun dans sa conversation ; ce que le modèle a reçu pour y répondre (sans les
/// titres, qui ont leur température).
async fn un_message_par_niveau(lance: &Lance, dossier: &Path) -> Vec<Value> {
    let niveaux = [json!(false), json!("low"), json!("medium"), json!(true)];
    for (rang, niveau) in niveaux.iter().enumerate() {
        let conversation = format!("aaaaaaaa-0000-4000-8000-0000000000{}", 60 + rang);
        let message = json!({ "conversationId": conversation, "thinking": niveau, "message": { "role": "user", "content": "Bonjour." } });
        let parti = demander(lance, "POST", "/api/tours", &message.to_string()).await;
        assert_eq!(parti.statut, 202, "{}", parti.texte());
        attendre_que("la réponse", async || {
            let gardee = demander(lance, "GET", &format!("/api/history/{conversation}"), "")
                .await
                .json();
            let messages = gardee["messages"].as_array().cloned().unwrap_or_default();
            if messages.last().is_some_and(|dernier| dernier["role"] == "assistant") {
                Ok(())
            } else {
                Err(format!("{messages:?}"))
            }
        })
        .await;
    }
    std::fs::read_to_string(dossier.join("demandes.jsonl"))
        .unwrap()
        .lines()
        .map(|ligne| serde_json::from_str::<Value>(ligne).unwrap())
        .filter(|demande| demande["temperature"] != 0.2)
        .collect()
}

/// Muse Glimmer 1.5 : son gabarit ne lit que `reasoning_effort`, refuse tout autre mot que les siens, et part au plus fort
/// quand rien n'est dit. Le niveau choisi y arrive, avec le tirage de ses auteurs, et la page dit la température qui part.
async fn le_niveau_de_reflexion_arrive_a_un_gabarit_qui_lit_sa_force() {
    let lieu = Lieu::new("force");
    let lance = lieu.lancer().await;
    let gabarit = json!({ "mots": ["low", "medium", "high", "xhigh"], "defaut": "xhigh" });
    let dossier = lieu.chat(&lance, json!({ "gabarit": gabarit })).await;
    std::fs::write(lieu.modeles.join("modele.gguf"), modele_et_son_tirage()).unwrap();
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    let recues = un_message_par_niveau(&lance, &dossier).await;
    let dites: Vec<Value> = recues
        .iter()
        .map(|recue| {
            json!([
                recue["chat_template_kwargs"]["reasoning_effort"],
                recue["reasoning_budget_tokens"],
                recue["temperature"],
                recue["top_p"],
                recue["top_k"]
            ])
        })
        .collect();
    assert_eq!(
        json!(dites),
        json!([
            ["low", 0, 1, 0.95, 64],
            ["low", 256, 1, 0.95, 64],
            ["medium", 1024, 1, 0.95, 64],
            ["high", recues[3]["reasoning_budget_tokens"], 1, 0.95, 64]
        ])
    );
    assert!(recues.iter().all(|recue| recue.get("thinking").is_none()));
    let vue = demander(&lance, "GET", "/api/models", "").await.json();
    let actif = vue["active"].as_str().unwrap();
    assert_eq!(vue["facts"][actif]["temperature"], 1.0, "{vue}");
    arreter(lance).await;
}

/// Nano (NemoChonk) : son fichier ne dit rien de son tirage, sa fiche si. Fermé ou ouvert, la page dit la température qui
/// part.
async fn nano_recoit_le_tirage_de_sa_fiche() {
    let lieu = Lieu::new("nano");
    let lance = lieu.lancer().await;
    let gabarit = json!({ "mots": ["low", "high", "max"], "defaut": "high" });
    let dossier = lieu.chat(&lance, json!({ "gabarit": gabarit })).await;
    let mots = |mots: &str| [&(mots.len() as u64).to_le_bytes()[..], mots.as_bytes()].concat();
    let fichier = [
        &b"GGUF"[..],
        &3u32.to_le_bytes(),
        &0u64.to_le_bytes(),
        &1u64.to_le_bytes(),
        &mots("general.architecture"),
        &8u32.to_le_bytes(),
        &mots("nemochonk"),
    ]
    .concat();
    std::fs::write(lieu.modeles.join("modele.gguf"), fichier).unwrap();
    let dite = async || {
        let vue = demander(&lance, "GET", "/api/models", "").await.json();
        vue["facts"][vue["active"].as_str().unwrap()]["temperature"].clone()
    };
    assert_eq!(dite().await, 1.0);
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    assert_eq!(dite().await, 1.0);
    let tirages = |recues: &[Value]| -> Vec<Value> {
        let tirage = |recue: &Value| json!(["temperature", "top_p", "top_k", "min_p"].map(|cle| recue[cle].clone()));
        recues.iter().map(tirage).collect()
    };
    let recues = un_message_par_niveau(&lance, &dossier).await;
    assert_eq!(tirages(&recues), vec![json!([1, 1, 0, 0.005]); 4]);
    arreter(lance).await;
}

/// Tous les autres : la requête ne dit rien de plus, et son tirage reste celui du chat, même quand leur fichier en a un.
async fn un_gabarit_qui_lit_enable_thinking_recoit_la_meme_requete() {
    let lieu = Lieu::new("pense");
    let lance = lieu.lancer().await;
    let dossier = lieu.chat(&lance, json!({ "gabarit": { "pense": true } })).await;
    std::fs::write(lieu.modeles.join("modele.gguf"), modele_et_son_tirage()).unwrap();
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    // Deux textes demandés à l'ouverture, pas un de plus.
    let gabarits = std::fs::read_to_string(dossier.join("gabarits.jsonl")).unwrap();
    assert_eq!(gabarits.lines().count(), 2, "{gabarits}");
    let recues = un_message_par_niveau(&lance, &dossier).await;
    assert_eq!(recues.len(), 4);
    for (recue, pense) in recues.iter().zip([false, true, true, true]) {
        assert_eq!(recue["chat_template_kwargs"], json!({ "enable_thinking": pense }));
        assert_eq!(
            json!([recue["temperature"], recue["top_p"], recue["top_k"]]),
            json!([0.7, 0.95, 20])
        );
        assert!(recue.get("thinking").is_none());
    }
    assert!(recues[0].get("reasoning_budget_tokens").is_none());
    arreter(lance).await;
}

/// Le moteur s'arrête en pleine réponse avec le fichier DFLASH du modèle : il est rouvert sans lui, et la même réponse se
/// refait seule. L'utilisateur n'a qu'une réponse entière ; un moteur qui tombe sans lui reste dit.
async fn le_moteur_tombe_en_devinant_la_reponse_se_refait() {
    let lieu = Lieu::new("tombe");
    let lance = lieu.lancer().await;
    let dossier = lieu.racine.join("chat");
    let moteur = lieu.faux(&dossier, json!({ "aide": faux::AIDE_DFLASH }));
    let (octets, dflash) = faux::modele_et_son_dflash(2);
    let modele = lieu.modeles.join("modele.gguf");
    std::fs::write(&modele, octets).unwrap();
    std::fs::write(lieu.modeles.join("dflash-modele.gguf"), dflash).unwrap();
    let config = json!({ "enginePath": moteur, "modelPath": modele, "projectorPath": "", "contextSize": 32768, "gpuLayers": 999, "mtp": "always" });
    let regle = demander(&lance, "POST", "/api/config", &config.to_string()).await;
    assert_eq!(regle.statut, 200, "{}", regle.texte());
    for (rang, (mots, complete)) in [("devine", true), ("plante", false)].into_iter().enumerate() {
        let conversation = format!("aaaaaaaa-0000-4000-8000-00000000007{rang}");
        let message = json!({ "conversationId": conversation, "thinking": false, "message": { "role": "user", "content": mots } });
        let parti = demander(&lance, "POST", "/api/tours", &message.to_string()).await;
        assert_eq!(parti.statut, 202, "{}", parti.texte());
        let id = parti.json()["id"].as_str().unwrap().to_string();
        let tour = attendre_que("le tour fini", async || {
            let vue = demander(&lance, "GET", &format!("/api/tours/{id}"), "").await.json();
            if vue["fin"].is_object() { Ok(vue) } else { Err(vue) }
        })
        .await;
        let gardee = demander(&lance, "GET", &format!("/api/history/{conversation}"), "")
            .await
            .json();
        assert_eq!(tour["fin"]["complet"], complete, "{tour}");
        if complete {
            assert_eq!(gardee["messages"].as_array().unwrap().len(), 2, "{gardee}");
            assert_eq!(gardee["messages"][1]["content"], "Je commence. Bonjour.", "{gardee}");
        }
    }
    let devines: Vec<bool> = Lieu::lancements(&dossier)
        .iter()
        .map(|lancement| lancement["args"].to_string().contains("--spec-type"))
        .collect();
    assert_eq!(devines[..2], [true, false], "{devines:?}");
    assert!(devines[2..].iter().all(|devine| !devine), "{devines:?}");
    arreter(lance).await;
}

async fn une_creation_tient_la_carte() {
    let lieu = Lieu::new("creation");
    let lance = lieu.lancer().await;
    let dossier = lieu.chat(&lance, json!({})).await;
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    let creation = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Place::Carte(0), Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    // Ce que les courbes disent de la carte.
    assert_eq!(lance.etat.moteurs.qui(&lance.etat.file), "creation");
    let etait = lance.etat.moteurs.ceder_la_carte(&lance.etat.file, true).await;
    assert!(etait);
    assert_eq!(etat(&lance).await["state"], "stopped");
    assert!(vivants(&dossier).is_empty());
    let refus = |reponse: Reponse| (reponse.statut, reponse.json()["error"].clone());
    assert_eq!(
        refus(demander(&lance, "POST", "/api/start", "{}").await),
        (409, json!("La génération utilise le GPU. Attendez sa fin."))
    );
    assert_eq!(
        refus(demander(&lance, "POST", "/api/stop", "{}").await),
        (409, json!("Annule la génération avec le bouton d’interruption."))
    );
    assert_eq!(
        refus(demander(&lance, "POST", "/api/memory/free", "{}").await),
        (409, json!("Attendez la fin de la création en cours."))
    );
    drop(creation);
    let config = axolithe_server_config(&lance).await;
    lance.etat.moteurs.reprendre_la_carte(etait, &config).await.unwrap();
    attendre(&lance, "ready").await;
    assert_eq!(lance.etat.moteurs.qui(&lance.etat.file), "");
    // Sans le modèle là avant, rien ne revient.
    lance.etat.moteurs.chat.arreter().await;
    lance.etat.moteurs.reprendre_la_carte(false, &config).await.unwrap();
    assert_eq!(lance.etat.moteurs.chat.etat_seul(), EtatModele::Stopped);
    arreter(lance).await;
}

/// La même question à chaque fichier, avec le modèle de cet ordinateur : fermé, elle l'attend sans l'ouvrir ; une création qui
/// tient la carte, elle attend aussi ; « Reprendre », lui, l'ouvre, et le premier fichier lui est demandé.
async fn une_lecture_n_ouvre_pas_le_modele_et_attend_la_creation() {
    const UNE: &str = "aaaaaaaa-0000-4000-8000-000000000001";
    let lieu = Lieu::new("lecture");
    let lance = lieu.lancer().await;
    let dossier = lieu.chat(&lance, json!({})).await;
    let fichiers = lieu.racine.join("notes");
    std::fs::create_dir_all(&fichiers).unwrap();
    std::fs::write(fichiers.join("a.txt"), "Total 12").unwrap();
    let appel = json!({ "files": ["*.txt"], "question": "Le total ?", "columns": [] });
    let demande = json!({ "conversationId": UNE, "dossier": fichiers, "appel": appel });
    let lue = demander(&lance, "POST", "/api/essai/lecture", &demande.to_string()).await;
    assert_eq!(lue.statut, 200, "{}", lue.texte());
    let attend = async |voulu: &str| {
        attendre_que(&format!("la lecture qui attend « {voulu} »"), async || {
            let vues = demander(&lance, "GET", &format!("/api/lectures?conversation={UNE}"), "")
                .await
                .json();
            if vues["lectures"][0]["attend"] == voulu {
                Ok(())
            } else {
                Err(vues)
            }
        })
        .await;
    };
    attend("modele").await;
    let creation = Demande::new(Genre::Creation, &[(Place::Carte(0), Acces::Seul)], true);
    let creation = lance.etat.file.prendre(creation, Politique::SiLibre).await.unwrap();
    attend("creation").await;
    drop(creation);
    attend("modele").await;
    assert_eq!(etat(&lance).await["state"], "stopped");
    assert!(!dossier.join("lancements.jsonl").exists(), "elle ne l'a pas ouvert");
    // Il met un temps à s'ouvrir : d'ici là, aucun fichier n'est en train d'être lu, et la page le sait.
    Lieu::regler_le_faux(&dossier, json!({ "chargement": 700 }));
    for geste in ["pause", "reprendre"] {
        let fait = demander(&lance, "POST", &format!("/api/lectures/{UNE}/1/{geste}"), "{}").await;
        assert_eq!(fait.statut, 200, "{}", fait.texte());
        if geste == "reprendre" {
            assert_eq!(fait.json()["lecture"]["attend"], "modele");
        }
    }
    loop {
        let vues = demander(&lance, "GET", &format!("/api/lectures?conversation={UNE}"), "")
            .await
            .json();
        let pret = etat(&lance).await["state"] == "ready";
        if pret {
            break;
        }
        assert_eq!(vues["lectures"][0]["attend"], "modele");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    // Le faux dit la température de chaque demande : celle d'une lecture est nulle, quel que soit le réglage.
    dites(|| lance.etat.moteurs.chat.etat().logs, "Température : 0", 1).await;
    arreter(lance).await;
}

/// Un disque d'un To dont cette part est libre, quoi que tienne celui de l'ordinateur qui essaie.
fn un_disque(lance: &Lance, libre: f64) {
    let totale = 1_000_000_000_000;
    let libre = (totale as f64 * libre) as u64;
    let place = axolithe_core::disque::Place { libre, totale };
    lance.etat.moteurs.cartes.poser_un_disque(place);
}

/// Un modèle qui prend 5 556 Mio, et 500 de plus par place, que son moteur sait en tenir `plusieurs` ou non ; le dossier de ce
/// moteur, réglé aussi par `plus`.
async fn chat_a_places(lieu: &Lieu, lance: &Lance, plusieurs: bool, plus: Value) -> PathBuf {
    let dossier = lieu.racine.join("chat");
    let sait = "\n--kv-unified-per-slot N    context limit per parallel slot\n\
                --kv-unified-preempt, --no-kv-unified-preempt    pause the newest request";
    let mut reglage = json!({
        "aide": format!(
            "-fit,  --fit [on|off]    whether to adjust\n--slot-save-path PATH    path to save slot kv cache{}",
            if plusieurs { sait } else { "" }
        ),
        "mesure": { "q8_0": ["CUDA0 3000 2000 300"] },
        "mesurePlaces": { "q8_0": ["CUDA0 3000 3500 300"] },
    });
    for (cle, valeur) in plus.as_object().unwrap() {
        reglage[cle] = valeur.clone();
    }
    let moteur = lieu.faux(&dossier, reglage);
    let compteur = dossier.join(PROGRAMME.replace("llama-server", "llama-fit-params"));
    std::fs::hard_link(&moteur, compteur).unwrap();
    let modele = lieu.modeles.join("modele.gguf");
    std::fs::write(&modele, faux::modele_et_son_dflash(2).0).unwrap();
    let config = json!({ "enginePath": moteur, "modelPath": modele, "projectorPath": "", "contextSize": 32768, "gpuLayers": 999 });
    let regle = demander(lance, "POST", "/api/config", &config.to_string()).await;
    assert_eq!(regle.statut, 200, "{}", regle.texte());
    dossier
}

/// Ce modèle ouvert, avec tant de Mio libres sur sa carte de 12 Go : ses places.
async fn ouvrir_avec(lance: &Lance, libre: f64) -> u16 {
    une_carte_libre(lance, libre);
    let memoire = axolithe_engines::llama::carte::EtatCarte {
        totale: 12_282.0 * MIO,
        libre: libre * MIO,
        prise: (12_282.0 - libre) * MIO,
    };
    lance.etat.moteurs.cartes.poser_les_moteurs(None, Some(memoire));
    demander(lance, "POST", "/api/start", "{}").await;
    attendre(lance, "ready").await;
    lance.etat.moteurs.chat.places()
}

/// La même question posée à tous les `.txt` de `fichiers`, comme le modèle de `conversation` le ferait.
async fn lire_les_notes(lance: &Lance, conversation: &str, fichiers: &Path) {
    let appel = json!({ "files": ["*.txt"], "question": "Le total ?", "columns": [] });
    let demande = json!({ "conversationId": conversation, "dossier": fichiers, "appel": appel });
    let lue = demander(lance, "POST", "/api/essai/lecture", &demande.to_string()).await;
    assert_eq!(lue.statut, 200, "{}", lue.texte());
}

async fn vue_de_la_lecture(lance: &Lance, conversation: &str) -> Value {
    let vues = demander(lance, "GET", &format!("/api/lectures?conversation={conversation}"), "").await;
    vues.json()["lectures"][0].clone()
}

/// Sans la mémoire : ses questions prennent une place aussi, et l'essai compte celles des conversations.
async fn sans_la_memoire(lance: &Lance) {
    let coupee = demander(lance, "POST", "/api/preferences", "{\"memory\":false}").await;
    assert_eq!(coupee.statut, 200, "{}", coupee.texte());
}

/// La question posée après chaque réponse revient toujours à la même place : elle n'en prend qu'une aux conversations, jamais
/// celle où l'utilisateur vient de parler. Au modèle de cet ordinateur, la forme de sa réponse est imposée.
async fn la_question_de_la_memoire_garde_sa_place() {
    let lieu = Lieu::new("question");
    let lance = lieu.lancer().await;
    let plus = json!({ "gabarit": { "pense": true }, "jetons": 5000 });
    let dossier = chat_a_places(&lieu, &lance, true, plus).await;
    assert_eq!(ouvrir_avec(&lance, 8000.0).await, 4);
    let demandes = || -> (Vec<Value>, Vec<Value>) {
        let journal = std::fs::read_to_string(dossier.join("demandes.jsonl")).unwrap_or_default();
        let lignes = journal
            .lines()
            .map(|ligne| serde_json::from_str::<Value>(ligne).unwrap());
        lignes.partition(|demande| {
            demande["messages"][0]["content"]
                .to_string()
                .contains("You keep the memory")
        })
    };
    for qui in 1..=3 {
        let conversation = format!("aaaaaaaa-0000-4000-8000-00000000000{qui}");
        let message = json!({ "conversationId": conversation, "message": { "role": "user", "content": "Bonjour." } });
        let parti = demander(&lance, "POST", "/api/tours", &message.to_string()).await;
        assert_eq!(parti.statut, 202, "{}", parti.texte());
        attendre_que("la question posée, et sa place rendue", async || {
            let posees = demandes().0.len();
            let en_cours = lance.etat.file.en_cours();
            if posees >= qui && en_cours.is_empty() {
                Ok(())
            } else {
                Err(format!("{posees} {en_cours:?}"))
            }
        })
        .await;
    }
    let (questions, reponses) = demandes();
    let places = |demandes: &[Value]| demandes.iter().map(|un| un["id_slot"].clone()).collect::<Vec<_>>();
    assert_eq!(places(&questions[..3]), [1, 1, 1]);
    assert_eq!(places(&reponses), [0, 2, 3]);
    assert_eq!(questions[0]["response_format"]["json_schema"]["name"], "keep");
    arreter(lance).await;
}

/// Des conversations qui se suivent, chacune à la place où le modèle l'a déjà lue : la première la retrouve après trois neuves,
/// et une de plus prend celle qui a servi il y a le plus longtemps. Une création garde celle où l'utilisateur a parlé en
/// dernier. Rouvert, le modèle l'a toujours, et une autre qui revient ne la lui prend pas.
async fn chaque_conversation_retrouve_sa_place() {
    let lieu = Lieu::new("retrouve");
    let lance = lieu.lancer().await;
    let plus = json!({ "gabarit": { "pense": true }, "jetons": 5000 });
    let dossier = chat_a_places(&lieu, &lance, true, plus).await;
    sans_la_memoire(&lance).await;
    assert_eq!(ouvrir_avec(&lance, 8000.0).await, 4);
    let lignes = |nom: &str| -> Vec<Value> {
        let journal = std::fs::read_to_string(dossier.join(nom)).unwrap_or_default();
        journal
            .lines()
            .map(|ligne| serde_json::from_str(ligne).unwrap())
            .collect()
    };
    // Un message, sa réponse, et la place où elle a été écrite.
    let parler = async |qui: usize| {
        let conversation = format!("aaaaaaaa-0000-4000-8000-00000000000{qui}");
        let message = json!({ "conversationId": conversation, "thinking": false, "message": { "role": "user", "content": "Bonjour." } });
        let parti = demander(&lance, "POST", "/api/tours", &message.to_string()).await;
        assert_eq!(parti.statut, 202, "{}", parti.texte());
        let id = parti.json()["id"].as_str().unwrap().to_string();
        attendre_que("la réponse", async || {
            let vue = demander(&lance, "GET", &format!("/api/tours/{id}"), "").await.json();
            if vue["etat"] == "fini" { Ok(()) } else { Err(vue) }
        })
        .await;
        lignes("demandes.jsonl").last().unwrap()["id_slot"].clone()
    };
    for (qui, place) in [(1, 0), (2, 1), (3, 2), (4, 3), (1, 0), (5, 1), (3, 2)] {
        assert_eq!(parler(qui).await, place, "la conversation {qui}");
    }
    assert!(lance.etat.moteurs.ceder_la_carte(&lance.etat.file, true).await);
    let config = axolithe_server_config(&lance).await;
    lance.etat.moteurs.reprendre_la_carte(true, &config).await.unwrap();
    attendre(&lance, "ready").await;
    // Une question de fond (un titre) laissée à une place en part quand quelqu'un y vient : elle n'est pas de la reprise.
    let gardee = lignes("slots.jsonl")
        .iter()
        .filter(|note| note["action"] != "erase")
        .map(|note| json!([note["action"], note["place"], note["fait"]]))
        .collect::<Vec<_>>();
    assert_eq!(gardee, [json!(["save", 2, true]), json!(["restore", 2, true])]);
    for (qui, place) in [(4, 0), (3, 2), (1, 1)] {
        assert_eq!(parler(qui).await, place, "la conversation {qui}, au retour");
    }
    arreter(lance).await;
}

/// Une première conversation finie, le modèle lit seul ce que toutes ont en commun, à une place vide qui le reste ; les
/// suivantes le reçoivent chacune à la sienne.
async fn le_debut_se_lit_au_repos_et_sert_aux_suivantes() {
    let lieu = Lieu::new("debut");
    let lance = lieu.lancer().await;
    // Une ancienne conversation : `recall` est là dès la première. Sans elle, il arrive à la deuxième, et le début change une fois.
    let ancienne = json!({ "id": "aaaaaaaa-0000-4000-8000-000000000009", "projectId": "inbox", "messages": [{ "role": "user", "content": "Avant." }] });
    let gardee = demander(&lance, "POST", "/api/history/save", &ancienne.to_string()).await;
    assert_eq!(gardee.statut, 200, "{}", gardee.texte());
    let plus = json!({ "gabarit": { "pense": true }, "decoupe": true, "jetons": 5000 });
    let dossier = chat_a_places(&lieu, &lance, true, plus).await;
    sans_la_memoire(&lance).await;
    assert_eq!(ouvrir_avec(&lance, 8000.0).await, 4);
    let notes = || -> Vec<Value> {
        let journal = std::fs::read_to_string(dossier.join("slots.jsonl")).unwrap_or_default();
        let notes = journal
            .lines()
            .map(|ligne| serde_json::from_str::<Value>(ligne).unwrap());
        notes.map(|note| json!([note["action"], note["place"]])).collect()
    };
    let gardes = lance.etat.dossiers.donnees.join("conversation-gardee");
    let garde = || {
        let fichiers = std::fs::read_dir(&gardes).into_iter().flatten().flatten();
        let mut noms = fichiers.map(|fichier| fichier.file_name().to_string_lossy().into_owned());
        noms.any(|nom| nom.starts_with("debut-") && nom.ends_with(".bin"))
    };
    let parler = async |qui: usize| {
        let conversation = format!("aaaaaaaa-0000-4000-8000-00000000000{qui}");
        let message = json!({ "conversationId": conversation, "thinking": false, "message": { "role": "user", "content": "Bonjour." } });
        let parti = demander(&lance, "POST", "/api/tours", &message.to_string()).await;
        let id = parti.json()["id"].as_str().unwrap().to_string();
        attendre_que("la réponse, et le début gardé", async || {
            let vue = demander(&lance, "GET", &format!("/api/tours/{id}"), "").await.json();
            if vue["etat"] == "fini" && garde() {
                Ok(())
            } else {
                Err(vue)
            }
        })
        .await;
    };
    let gestes = [("save", 1), ("erase", 1), ("restore", 1), ("restore", 2)].map(|geste| json!(geste));
    for (qui, combien) in [(1, 2), (2, 3), (3, 4)] {
        parler(qui).await;
        assert_eq!(notes(), gestes[..combien], "la conversation {qui}");
    }
    arreter(lance).await;
}

/// Le moteur tombe pendant que trois fichiers sont lus ensemble : personne ne sait lequel en est la cause, aucun n'est dit
/// refusé. Il se rouvre de lui-même avec une place, et la lecture finit. S'il retombe sur l'un d'eux, lu seul, c'est celui-là
/// et lui seul ; elle attend alors qu'on rouvre le modèle, comme toujours.
async fn le_moteur_tombe_pendant_une_lecture_a_plusieurs() {
    const UNE: &str = "aaaaaaaa-0000-4000-8000-000000000001";
    for (mot, etats, ouvertures) in [
        ("tombe", "ooooo", &["4", "1"][..]),
        ("plante", "oxooo", &["4", "1", "1"]),
    ] {
        let lieu = Lieu::new("chute");
        let lance = lieu.lancer().await;
        let dossier = chat_a_places(&lieu, &lance, true, json!({})).await;
        assert_eq!(ouvrir_avec(&lance, 8000.0).await, 4);
        let fichiers = lieu.racine.join("notes");
        std::fs::create_dir_all(&fichiers).unwrap();
        for rang in 0..5 {
            let texte = if rang == 1 {
                mot.to_string()
            } else {
                format!("Total {rang}")
            };
            std::fs::write(fichiers.join(format!("{rang}.txt")), texte).unwrap();
        }
        lire_les_notes(&lance, UNE, &fichiers).await;
        let attendre_la_lecture = async |quoi: &str, est: &dyn Fn(&Value) -> bool| {
            attendre_que(quoi, async || {
                let vue = vue_de_la_lecture(&lance, UNE).await;
                if est(&vue) { Ok(()) } else { Err(vue) }
            })
            .await;
        };
        if etats.contains('x') {
            attendre_la_lecture("le fichier en cause", &|vue| {
                vue["etats"].as_str().unwrap().contains('x') && vue["attend"] == "modele"
            })
            .await;
            for geste in ["pause", "reprendre"] {
                demander(&lance, "POST", &format!("/api/lectures/{UNE}/1/{geste}"), "{}").await;
            }
        }
        attendre_la_lecture("la fin", &|vue| vue["etat"] == "finie").await;
        assert_eq!(vue_de_la_lecture(&lance, UNE).await["etats"], etats);
        let lances = Lieu::lancements(&dossier);
        let places = lances.iter().map(|lance| {
            let args: Vec<&str> = lance["args"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(Value::as_str)
                .collect();
            args[args.iter().position(|arg| *arg == "--parallel").unwrap() + 1].to_string()
        });
        assert_eq!(places.collect::<Vec<_>>(), ouvertures);
        arreter(lance).await;
    }
}

/// Une réponse qui n'en finit pas, puis un message ailleurs et une lecture. Le modèle a plusieurs places : les deux avancent à
/// côté d'elle, et chaque demande dit la sienne, la 0 jamais donnée à la lecture. Il n'en a qu'une : elles attendent, le message
/// passe le premier, et rien n'est dit au moteur.
async fn une_conversation_et_une_lecture_a_cote_d_une_reponse() {
    const LENTE: &str = "aaaaaaaa-0000-4000-8000-000000000001";
    const AILLEURS: &str = "aaaaaaaa-0000-4000-8000-000000000002";
    for places in [1, 4] {
        let lieu = Lieu::new("places");
        let lance = lieu.lancer().await;
        let gabarit = json!({ "gabarit": { "pense": true } });
        let dossier = chat_a_places(&lieu, &lance, places > 1, gabarit).await;
        assert_eq!(ouvrir_avec(&lance, 8000.0).await, places);
        let dire = async |conversation: &str, mots: &str| {
            let message = json!({ "conversationId": conversation, "thinking": false, "message": { "role": "user", "content": mots } });
            let parti = demander(&lance, "POST", "/api/tours", &message.to_string()).await;
            assert_eq!(parti.statut, 202, "{}", parti.texte());
            parti.json()["id"].as_str().unwrap().to_string()
        };
        // Ce que le moteur a reçu : les derniers mots de chaque demande, et la place qu'elle dit.
        let recues = || {
            let lues = std::fs::read_to_string(dossier.join("demandes.jsonl")).unwrap_or_default();
            let lues = lues.lines().map(|ligne| serde_json::from_str::<Value>(ligne).unwrap());
            lues.map(|recue| {
                let mots = recue["messages"].as_array().unwrap().last().unwrap()["content"].clone();
                (
                    mots.as_str().unwrap_or_default().to_string(),
                    recue.get("id_slot").cloned(),
                )
            })
            .collect::<Vec<_>>()
        };
        let attendre_recues = async |combien: usize| {
            attendre_que("les demandes chez le moteur", async || {
                let recues = recues();
                if recues.len() >= combien {
                    Ok(recues)
                } else {
                    Err(format!("{recues:?}"))
                }
            })
            .await
        };
        let lente = dire(LENTE, "lent").await;
        attendre_recues(1).await;

        let fichiers = lieu.racine.join("notes");
        std::fs::create_dir_all(&fichiers).unwrap();
        std::fs::write(fichiers.join("a.txt"), "lent").unwrap();
        lire_les_notes(&lance, LENTE, &fichiers).await;
        if places == 1 {
            tokio::time::sleep(Duration::from_millis(600)).await;
            assert_eq!(vue_de_la_lecture(&lance, LENTE).await["attend"], "reponse");
        } else {
            let recues = attendre_recues(2).await;
            assert_eq!(recues[1], ("lent".into(), Some(json!(1))));
        }
        let avant = recues().len();
        dire(AILLEURS, "Bonjour.").await;
        if places == 1 {
            tokio::time::sleep(Duration::from_millis(600)).await;
            assert_eq!(recues().len(), 1, "la réponse commencée n'est pas coupée");
            demander(&lance, "POST", &format!("/api/tours/{lente}/arreter"), "{}").await;
        }
        let toutes = attendre_recues(avant + 1).await;
        assert_eq!(toutes[avant].0, "Bonjour.");
        let dites: Vec<Option<Value>> = toutes.iter().map(|(_, place)| place.clone()).collect();
        if places == 1 {
            attendre_recues(3).await;
            assert!(recues().iter().all(|(_, place)| place.is_none()));
        } else {
            assert_eq!((&dites[0], &dites[avant]), (&Some(json!(0)), &Some(json!(2))));
        }
        arreter(lance).await;
    }
}

async fn axolithe_server_config(lance: &Lance) -> axolithe_engines::reglages::ConfigLlm {
    let config = demander(lance, "GET", "/api/bootstrap", "").await.json()["config"].clone();
    axolithe_engines::reglages::relire(Some(&config))
}

/// La dictée installée : son build au processeur, ses deux fichiers.
fn dictee_installee(lieu: &Lieu, reglage: Value) -> PathBuf {
    let dossier = lieu.donnees.join("engines").join("dictation").join("b13010-cpu");
    lieu.faux(&dossier, reglage);
    lieu.fichiers(
        "dictation",
        ["Qwen3-ASR-1.7B-Q8_0.gguf", "mmproj-Qwen3-ASR-1.7B-BF16.gguf"],
    );
    dossier
}

async fn la_dictee_ecrite_par_son_moteur() {
    let lieu = Lieu::new("dictee");
    let dossier = dictee_installee(&lieu, json!({ "texte": "嗯。 Un chat roux  sur un toit. " }));
    let lance = lieu.lancer().await;
    let vue = demander(&lance, "GET", "/api/dictation", "").await.json();
    assert_eq!(vue["installed"], true, "{vue}");
    assert_eq!(vue["model"]["left"], 0);
    assert_eq!(vue["engine"]["build"], "b13010");
    assert_eq!(vue["engine"]["state"], "stopped");
    let reglee = demander(
        &lance,
        "POST",
        "/api/dictation/settings",
        &json!({ "words": "Axolithe, Bobine" }).to_string(),
    )
    .await;
    assert_eq!(reglee.json()["settings"]["words"], "Axolithe, Bobine");
    let ecrite = envoyer(
        &lance,
        "POST",
        "/api/dictation/transcribe",
        "audio/wav",
        &wav(16000, 1.0),
    )
    .await;
    assert_eq!(ecrite.statut, 200, "{}", ecrite.texte());
    let ecrite = ecrite.json();
    assert_eq!(ecrite["text"], "Un chat roux sur un toit.");
    assert_eq!(ecrite["seconds"], 1.0);
    assert!(ecrite["spent"].as_f64().unwrap() >= 0.0);
    // Ce que son moteur a reçu : ses fils, son contexte, rien sur la carte, sans cache des prompts.
    let lance_dictee = &Lieu::lancements(&dossier)[0];
    let args: Vec<String> = serde_json::from_value(lance_dictee["args"].clone()).unwrap();
    let suite = args.join(" ");
    assert!(suite.contains("--ctx-size 4096 --n-gpu-layers 0"), "{suite}");
    assert!(
        suite.contains("--threads ") && suite.contains("--threads-batch "),
        "{suite}"
    );
    assert!(
        suite.contains("--mmproj ") && suite.contains("--no-mmproj-offload"),
        "{suite}"
    );
    assert_eq!(lance_dictee["env"]["LLAMA_ARG_CACHE_RAM"], "0");
    let recu = dites(|| lance.etat.moteurs.dictee.moteur().journal(), "Reçu : ", 1).await;
    let recu: Value = serde_json::from_str(&recu[0]).unwrap();
    assert_eq!(
        recu,
        json!({ "model": "dictation", "response_format": "json", "language": "fr", "prompt": "Axolithe, Bobine", "bytes": 32044, "type": "audio/wav" })
    );
    // Une seconde dictée : le même moteur, déjà prêt.
    envoyer(
        &lance,
        "POST",
        "/api/dictation/transcribe",
        "audio/wav",
        &wav(16000, 0.5),
    )
    .await;
    assert_eq!(Lieu::lancements(&dossier).len(), 1);
    assert_eq!(
        demander(&lance, "GET", "/api/dictation", "").await.json()["engine"]["place"],
        "cpu"
    );
    // « Retirer » : le moteur arrêté, les fichiers et le build partis.
    let retiree = demander(&lance, "POST", "/api/dictation/remove", "{}").await.json();
    assert_eq!(retiree["installed"], false);
    assert!(vivants(&dossier).is_empty());
    assert!(!lieu.modeles.join("dictation").join("Qwen3-ASR-1.7B-Q8_0.gguf").exists());
    let refusee = envoyer(
        &lance,
        "POST",
        "/api/dictation/transcribe",
        "audio/wav",
        &wav(16000, 1.0),
    )
    .await;
    assert_eq!(refusee.statut, 409);
    assert_eq!(
        refusee.json()["error"],
        "Dictée indisponible : son modèle n’est pas installé. Installez-le dans Paramètres › Axolithe › La dictée."
    );
    arreter(lance).await;
}

/// La dictée installée, et un llama.cpp du chat fait pour une carte, réglé par `reglage` : elle y va s'il y a la place. Rend
/// son dossier.
fn dictee_et_build_de_carte(lieu: &Lieu, reglage: Value) -> PathBuf {
    dictee_installee(lieu, json!({}));
    let carte = lieu.donnees.join("engines").join("llama.cpp").join("b13010-cuda-13.4");
    lieu.faux(&carte, reglage);
    carte
}

/// Ce que chaque carte a de libre, en Mio : les seules que l'ordinateur ait.
fn cartes_libres(lance: &Lance, cartes: &[(&str, &str, f64, f64)]) {
    let affectation = &lance.etat.moteurs.cartes;
    let lues = cartes.iter().map(|(id, nom, totale, _)| carte(id, nom, *totale));
    affectation.poser_un_releve(lues.collect());
    for (id, _, totale, libre) in cartes {
        let memoire = axolithe_engines::llama::carte::EtatCarte {
            totale: totale * MIO,
            libre: libre * MIO,
            prise: (totale - libre) * MIO,
        };
        affectation.poser_une_memoire(id, memoire);
    }
}

/// Une RTX 4070 SUPER seule, avec ces Mio de libres.
fn une_carte_libre(lance: &Lance, libre: f64) {
    cartes_libres(lance, &[(RTX4070, "NVIDIA GeForce RTX 4070 SUPER", 12282.0, libre)]);
}

/// Le micro cliqué, puis une phrase : où elle s'écrit (`cpu`, `gpu`), et la carte que la page nomme.
async fn dicter(lance: &Lance) -> (Value, Value) {
    lance.etat.moteurs.dictee.chauffer().await.unwrap();
    let son = wav(16000, 1.0);
    let ecrite = envoyer(lance, "POST", "/api/dictation/transcribe", "audio/wav", &son).await;
    assert_eq!(ecrite.statut, 200, "{}", ecrite.texte());
    let vue = demander(lance, "GET", "/api/dictation", "").await.json();
    assert_eq!(vue["engine"]["error"], "");
    (vue["engine"]["place"].clone(), vue["engine"]["card"].clone())
}

fn sur(carte: &str) -> (Value, Value) {
    (json!("gpu"), json!(carte))
}

fn au_processeur() -> (Value, Value) {
    (json!("cpu"), Value::Null)
}

/// Une fenêtre de l'aperçu : de la voix, puis du silence.
fn fenetre(voix: f64, silence: f64, suite: &Value) -> String {
    use base64::Engine;
    let voix = (0..(voix * 16000.0) as usize).map(|rang| if rang % 40 < 20 { 6000i16 } else { -6000 });
    let son = voix.chain(std::iter::repeat_n(0i16, (silence * 16000.0) as usize));
    let octets: Vec<u8> = son.flat_map(i16::to_le_bytes).collect();
    json!({ "sound": base64::engine::general_purpose::STANDARD.encode(octets), "next": suite }).to_string()
}

async fn la_dictee_montre_les_mots_pendant_qu_on_parle() {
    let lieu = Lieu::new("dictee-apercu");
    let passages = [
        "Un phare isolé sur.",
        "Un phare isolé, sur son rocher.",
        "Un phare isolé, sur son rocher.",
    ];
    let dossier = dictee_et_build_de_carte(&lieu, json!({ "apercu": passages }));
    let lance = lieu.lancer().await;
    une_carte_libre(&lance, 11000.0);
    let apercu = async |corps: String| demander(&lance, "POST", "/api/dictation/live", &corps).await;
    // Le moteur pas encore là : rien n'est attendu, et l'aperçu ne le démarre pas.
    let tot = apercu(fenetre(1.0, 0.0, &Value::Null)).await.json();
    assert_eq!(
        (&tot["text"], &tot["taken"], tot["wait"].as_u64()),
        (&json!(""), &json!(0), Some(1000))
    );
    assert!(Lieu::lancements(&dossier).is_empty());
    let son_dit = wav(16000, 1.0);
    let dire = || envoyer(&lance, "POST", "/api/dictation/transcribe", "audio/wav", &son_dit);
    assert_eq!(dire().await.statut, 200);
    // Le dernier mot, peut-être coupé, attend ; ce que deux passages ont dit est redonné au troisième.
    let un = apercu(fenetre(1.0, 0.0, &Value::Null)).await.json();
    assert_eq!(
        (&un["kept"], &un["text"]),
        (&json!(""), &json!("Un phare isolé")),
        "{un}"
    );
    let deux = apercu(fenetre(2.0, 0.0, &un["next"])).await.json();
    assert_eq!(
        (&deux["text"], &deux["taken"]),
        (&json!("Un phare isolé, sur son"), &json!(0))
    );
    // Une pause : la phrase est gardée telle quelle, la page n'en renvoie plus le son.
    let trois = apercu(fenetre(2.0, 0.6, &deux["next"])).await.json();
    assert_eq!(
        (&trois["kept"], &trois["text"]),
        (&json!("Un phare isolé, sur son rocher."), &json!(""))
    );
    let pris = trois["taken"].as_u64().unwrap();
    assert!((36000..38000).contains(&pris), "{pris}");
    // Du silence seul : rien n'est demandé au moteur.
    let silence = apercu(fenetre(0.0, 2.0, &trois["next"])).await.json();
    assert_eq!((&silence["text"], &silence["taken"]), (&json!(""), &json!(24000)));
    let relus = dites(|| lance.etat.moteurs.dictee.moteur().journal(), "Relu : ", 3).await;
    assert_eq!(
        relus,
        [
            r#"{"surs":"","secondes":10}"#,
            r#"{"surs":"","secondes":20}"#,
            r#"{"surs":"Un phare isolé,","secondes":23}"#
        ]
    );
    // Le texte gardé reste celui du passage sur tout le son.
    assert_eq!(dire().await.json()["text"], "Un chat roux sur un toit.");
    // Un son qui n'en est pas un est refusé.
    assert_eq!(apercu(json!({ "sound": "?" }).to_string()).await.statut, 415);
    // Au processeur, il ferait attendre le texte final : il ne se montre pas, et rien n'est relu.
    lance.etat.moteurs.dictee.decharger().await;
    une_carte_libre(&lance, 2000.0);
    assert_eq!(dire().await.statut, 200);
    assert_eq!(
        apercu(fenetre(1.0, 0.0, &Value::Null)).await.json(),
        json!({ "stop": true })
    );
    arreter(lance).await;
}

async fn l_apercu_de_la_dictee_passe_apres_le_reste() {
    let lieu = Lieu::new("dictee-priorite");
    let dossier = dictee_et_build_de_carte(&lieu, json!({ "apercu": ["Un phare."], "apercuDelai": 20_000 }));
    let lance = lieu.lancer().await;
    une_carte_libre(&lance, 11000.0);
    let son_dit = wav(16000, 1.0);
    let dire = || envoyer(&lance, "POST", "/api/dictation/transcribe", "audio/wav", &son_dit);
    assert_eq!(dire().await.statut, 200);
    // Un passage qui durerait vingt secondes : le texte final ne l'attend pas, et l'arrête.
    let debut = Instant::now();
    let corps = fenetre(1.0, 0.0, &Value::Null);
    let (apercu, finale) = tokio::join!(demander(&lance, "POST", "/api/dictation/live", &corps), async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        dire().await
    });
    assert!(debut.elapsed() < Duration::from_secs(10), "{:?}", debut.elapsed());
    assert_eq!(finale.json()["text"], "Un chat roux sur un toit.");
    assert_eq!(
        (&apercu.json()["text"], &apercu.json()["taken"]),
        (&json!(""), &json!(0))
    );
    arreter(lance).await;
    // Un moteur qui ne sait pas relire : l'aperçu s'arrête sans erreur, la dictée reste.
    std::fs::write(
        dossier.join("llama-server.json"),
        json!({ "journal": dossier.join("lancements.jsonl") }).to_string(),
    )
    .unwrap();
    let lance = lieu.lancer().await;
    assert_eq!(
        envoyer(&lance, "POST", "/api/dictation/transcribe", "audio/wav", &son_dit)
            .await
            .statut,
        200
    );
    for _ in 0..2 {
        let arrete = demander(&lance, "POST", "/api/dictation/live", &corps).await;
        assert_eq!((arrete.statut, arrete.json()), (200, json!({ "stop": true })));
    }
    assert_eq!(
        envoyer(&lance, "POST", "/api/dictation/transcribe", "audio/wav", &son_dit)
            .await
            .statut,
        200
    );
    arreter(lance).await;
}

async fn la_dictee_prend_le_llama_cpp_du_chat() {
    let lieu = Lieu::new("dictee-un-seul");
    let a_part = dictee_installee(&lieu, json!({}));
    let du_chat = lieu.donnees.join("engines").join("llama.cpp");
    let (recent, avant) = (du_chat.join("b13465-cuda-13.5"), du_chat.join("b13368-cuda-13.5"));
    lieu.faux(
        &recent,
        json!({ "sortie": { "code": 1, "dit": "error loading model" } }),
    );
    lieu.faux(&avant, json!({}));
    let lance = lieu.lancer().await;
    // (La sienne, pas celle de cet ordinateur : sa place qui change pendant l'essai la fait redemander.)
    une_carte_libre(&lance, 11000.0);
    let etat = async || demander(&lance, "GET", "/api/dictation", "").await.json()["engine"].clone();
    let son = wav(16000, 1.0);
    let dire = || envoyer(&lance, "POST", "/api/dictation/transcribe", "audio/wav", &son);
    assert_eq!(
        (&etat().await["build"], &etat().await["own"]),
        (&json!("b13465"), &json!(true))
    );
    // Le plus récent n'y arrive pas : le précédent la sert, au processeur, aucune carte visible.
    assert_eq!(dire().await.statut, 200);
    assert_eq!(Lieu::lancements(&recent).len(), 2, "sur la carte, puis au processeur");
    let lancements = Lieu::lancements(&avant);
    assert_eq!(lancements.len(), 1);
    assert_eq!(lancements[0]["env"]["CUDA_VISIBLE_DEVICES"], "-1");
    // Sa copie n'a pas servi, et ne sert plus : elle s'en va. Le llama.cpp du chat et son modèle restent.
    assert!(!a_part.exists() && !a_part.parent().unwrap().exists());
    assert_eq!(
        (&etat().await["build"], &etat().await["own"]),
        (&json!("b13368"), &json!(false))
    );
    // Relancée, elle ne repasse pas par celui qui a échoué.
    lance.etat.moteurs.dictee.decharger().await;
    assert_eq!(dire().await.statut, 200);
    assert_eq!(
        (Lieu::lancements(&recent).len(), Lieu::lancements(&avant).len()),
        (2, 2)
    );
    let retiree = demander(&lance, "POST", "/api/dictation/remove", "{}").await.json();
    assert_eq!(retiree["installed"], false);
    assert!(recent.join(PROGRAMME).exists() && avant.join(PROGRAMME).exists());
    arreter(lance).await;
}

async fn la_dictee_refusee_par_la_carte() {
    let lieu = Lieu::new("dictee-carte");
    let build = dictee_et_build_de_carte(&lieu, json!({ "refuseCarte": true }));
    let lance = lieu.lancer().await;
    une_carte_libre(&lance, 11000.0);
    assert_eq!(dicter(&lance).await, au_processeur());
    // Le même build, sans la carte : la copie à part n'est pas demandée.
    assert_eq!(Lieu::lancements(&build).len(), 2);
    assert!(!lieu.donnees.join("engines").join("dictation").exists());
    // La même place : la carte n'est pas redemandée à chaque phrase.
    assert_eq!(dicter(&lance).await, au_processeur());
    assert_eq!(Lieu::lancements(&build).len(), 2);
    // Une création qui commence : la dictée au processeur reste ; sur la carte, elle aurait été arrêtée.
    assert!(!lance.etat.moteurs.dictee.ceder().await);
    // Un autre programme lui a rendu de la place : la carte est redemandée tout de suite, et la prend.
    Lieu::regler_le_faux(&build, json!({}));
    une_carte_libre(&lance, 11900.0);
    assert_eq!(dicter(&lance).await, sur("RTX 4070 SUPER"));
    arreter(lance).await;
    assert!(vivants(&build).is_empty());
}

/// La carte la plus libre au moment de dicter, sinon le processeur. Elle laisse la carte à une création et au modèle de
/// chat qui s'ouvre, et y revient dès qu'ils l'ont rendue, même chargée au processeur.
async fn la_dictee_prend_la_place_libre() {
    const NOMS: (&str, &str) = ("NVIDIA GeForce RTX 3090", "NVIDIA GeForce RTX 4070 SUPER");
    let lieu = Lieu::new("dictee-place");
    let build = dictee_et_build_de_carte(&lieu, json!({ "texte": "Un phare." }));
    let lance = lieu.lancer().await;
    let dictee = &lance.etat.moteurs.dictee;
    let libres = |grande: f64, petite: f64| {
        cartes_libres(
            &lance,
            &[(RTX3090, NOMS.0, 24576.0, grande), (RTX4070, NOMS.1, 12282.0, petite)],
        );
    };
    let vues = || Lieu::lancements(&build).last().unwrap()["env"]["CUDA_VISIBLE_DEVICES"].clone();
    let (sur_la_3090, sur_la_4070) = (sur("RTX 3090"), sur("RTX 4070 SUPER"));
    // Le chat remplit la grande : la petite.
    libres(1000.0, 11000.0);
    assert_eq!((dicter(&lance).await, vues()), (sur_la_4070, json!(RTX4070)));
    // Il s'ouvre ailleurs : elle part avant que la place soit comptée.
    dictee.s_effacer().await;
    assert_eq!(dictee.place(), None);
    // Les cartes pleines : le processeur. Le chat fermé, la grande a de nouveau la place : la dictée suivante y va, bien que
    // prête au processeur.
    libres(1000.0, 1000.0);
    assert_eq!((dicter(&lance).await, vues()), (au_processeur(), json!("-1")));
    libres(23000.0, 1000.0);
    // Entre les deux clics, elle ne change pas de place : elle s'écrit là où elle est prête.
    let son = wav(16000, 1.0);
    envoyer(&lance, "POST", "/api/dictation/transcribe", "audio/wav", &son).await;
    assert_eq!(dictee.place(), Some("cpu"));
    assert_eq!((dicter(&lance).await, vues()), (sur_la_3090.clone(), json!(RTX3090)));
    // Une création prend sa carte : elle la lui rend, et s'écrit au processeur quand l'autre est pleine.
    let creation = |rang: u32| {
        lance.etat.file.prendre(
            Demande::new(Genre::Creation, &[(Place::Carte(rang), Acces::Seul)], true),
            Politique::SiLibre,
        )
    };
    let une = creation(0).await.unwrap();
    assert!(dictee.ceder().await);
    assert_eq!(dicter(&lance).await, au_processeur());
    // Finie : la dictée suivante revient sur la carte.
    drop(une);
    assert_eq!(dicter(&lance).await, sur_la_3090);
    // « Où » n'est plus un réglage : l'ancien champ est accepté, et ignoré.
    let ancien = json!({ "place": "cpu", "language": "en" }).to_string();
    let reglee = demander(&lance, "POST", "/api/dictation/settings", &ancien).await;
    assert_eq!(reglee.statut, 200);
    assert_eq!(reglee.json()["settings"]["language"], "en");
    assert_eq!(reglee.json()["settings"].get("place"), None);
    assert_eq!(dicter(&lance).await, sur_la_3090);
    arreter(lance).await;
}

/// Sans nvidia-smi (AMD, Intel, Mac), llama.cpp dit la place des cartes qu'il voit.
async fn la_dictee_sur_une_carte_que_llama_cpp_dit() {
    let lieu = Lieu::new("dictee-appareils");
    let vues = |premiere: &str, seconde: &str| {
        json!({ "appareils": [
            format!("Vulkan0: AMD Radeon RX 6600 (8176 MiB, {premiere} MiB free)"),
            format!("Vulkan1: AMD Radeon RX 7900 XTX (24560 MiB, {seconde} MiB free)"),
        ] })
    };
    let build = dictee_et_build_de_carte(&lieu, vues("7900", "23000"));
    let lance = lieu.lancer().await;
    cartes_libres(&lance, &[]);
    assert_eq!(dicter(&lance).await, sur("AMD Radeon RX 7900 XTX"));
    // La plus libre des deux, et elle seule.
    let env = Lieu::lancements(&build).last().unwrap()["env"].clone();
    assert_eq!(env["LLAMA_ARG_DEVICE"], "Vulkan1");
    // Pleines, puis illisibles : le processeur.
    for appareils in [vues("900", "1200"), json!({ "appareils": [] })] {
        lance.etat.moteurs.dictee.decharger().await;
        Lieu::regler_le_faux(&build, appareils);
        assert_eq!(dicter(&lance).await, au_processeur());
    }
    arreter(lance).await;
}

async fn la_voix_dite_et_gardee() {
    let lieu = Lieu::new("voix");
    let carte = lieu.donnees.join("engines").join("llama.cpp").join("b13010-cuda-13.4");
    lieu.faux(&carte, json!({}));
    lieu.fichiers("voice", ["ZONOS3-Mini-Q8_0.gguf", "mmproj-ZONOS3-Mini-F32.gguf"]);
    let lance = lieu.lancer().await;
    // Deux cartes que nvidia-smi ne connaît pas : ce qui y est libre ne se lit pas, et la carte est essayée.
    lance.etat.moteurs.cartes.poser_un_releve(vec![
        self::carte(
            "GPU-00000000-0000-4000-8000-000000000001",
            "NVIDIA GeForce RTX 4070 SUPER",
            12282.0,
        ),
        self::carte(
            "GPU-00000000-0000-4000-8000-000000000002",
            "NVIDIA GeForce RTX 3090",
            24576.0,
        ),
    ]);
    let vue = demander(&lance, "GET", "/api/voice", "").await.json();
    assert_eq!(
        (vue["installed"].clone(), vue["reason"].clone()),
        (json!(true), json!(""))
    );
    assert_eq!(vue["voices"].as_array().unwrap().len(), 27);
    assert_eq!(vue["samples"], json!([]));
    // Un enregistrement donné comme voix, avec l'accord de l'utilisateur.
    let gardee = envoyer(
        &lance,
        "POST",
        "/api/voice/samples?name=Ma%20voix&consent=1",
        "audio/wav",
        &wav(16000, 6.0),
    )
    .await;
    assert_eq!(gardee.statut, 201, "{}", gardee.texte());
    let echantillon = gardee.json();
    let id = echantillon["id"].as_str().unwrap().to_string();
    let ecoute = demander(&lance, "GET", &format!("/api/voice/samples/{id}"), "").await;
    assert_eq!(ecoute.entete("content-type"), Some("audio/wav"));
    assert_eq!(ecoute.corps.len(), 44 + 192_000);
    // Une réplique écoutée : le WAV seul, et sa durée.
    let ecoutee = demander(
        &lance,
        "POST",
        "/api/voice/speak",
        &json!({ "text": "Bonjour", "keep": false, "voice": { "builtin": "Imogen_en-British_F_1" }, "seed": 7 })
            .to_string(),
    )
    .await;
    assert_eq!(ecoutee.statut, 200, "{}", ecoutee.texte());
    assert_eq!(ecoutee.entete("x-voice-seconds"), Some("0.7"));
    let recu = dites(|| lance.etat.moteurs.voix.moteur().journal(), "Reçu : ", 1).await;
    let recu: Value = serde_json::from_str(&recu[0]).unwrap();
    assert_eq!(
        recu,
        json!({ "model": "tts", "input": "Bonjour", "lang": "en", "seed": 7, "response_format": "wav", "voice": "Imogen_en-British_F_1" })
    );
    // Sur la carte, avec le build du chat.
    assert!(
        Lieu::lancements(&carte)[0]["args"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a == "999")
    );
    // Gardée : une prise de son de la conversation, dite par un enregistrement.
    let conversation = "a1111111-1111-4111-8111-111111111111";
    let dite = demander(
        &lance,
        "POST",
        "/api/voice/speak",
        &json!({ "text": "  Une   réplique ", "conversationId": conversation, "voice": { "sample": id }, "character": " Léa " }).to_string(),
    )
    .await;
    assert_eq!(dite.statut, 200, "{}", dite.texte());
    let fiche = dite.json()["record"].clone();
    assert_eq!(fiche["mediaType"], "audio");
    assert_eq!(fiche["workflowId"], "voice-zonos3-mini");
    assert_eq!(fiche["workflowName"], "Voix · ZONOS3 Mini");
    assert_eq!(fiche["prompt"], "Une réplique");
    let parametres = &fiche["parameters"];
    assert_eq!(
        parametres["synthetic_voice"],
        "Voix de synthèse faite par ZONOS3 Mini (Zyphra) avec Axolithe."
    );
    assert_eq!(
        parametres["voice"],
        json!({ "recording": "Ma voix", "consent": "C’est ma voix, ou j’ai l’accord de la personne" })
    );
    assert_eq!(
        (parametres["character"].clone(), parametres["language"].clone()),
        (json!("Léa"), json!("fr"))
    );
    assert!(parametres.get("seed_given").is_none());
    assert_eq!(parametres["seconds"], 1.2);
    let source = &fiche["outputs"][0]["source"];
    assert_eq!(source["subfolder"], "son");
    let fichier = lieu
        .donnees
        .join("output")
        .join("son")
        .join(source["filename"].as_str().unwrap());
    assert!(fichier.exists(), "{}", fichier.display());
    // Sa fiche écrite dans le WAV : une voix de synthèse, et par quoi, où que le fichier aille.
    let dans_le_fichier = axolithe_media::fiche::lire(&fichier).expect("la fiche du WAV");
    assert!(
        dans_le_fichier
            .to_string()
            .contains("Voix de synthèse faite par ZONOS3 Mini (Zyphra) avec Axolithe.")
    );
    // Un son importé du Studio.
    let importe = envoyer(
        &lance,
        "POST",
        &format!("/api/voice/import?conversationId={conversation}&name=prise.wav"),
        "audio/wav",
        &wav(44100, 2.0),
    )
    .await;
    assert_eq!(importe.statut, 201, "{}", importe.texte());
    let importe = importe.json()["record"].clone();
    assert_eq!(
        (importe["prompt"].clone(), importe["workflowId"].clone()),
        (json!("prise"), json!("import-son"))
    );
    assert_eq!(importe["parameters"], json!({ "imported": true, "seconds": 2.0 }));
    // Une création commence : la voix lui laisse la carte, et refuse de parler pendant ce temps.
    let creation = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Place::Carte(0), Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    assert!(lance.etat.moteurs.voix.ceder().await);
    assert!(vivants(&carte).is_empty());
    let refusee = demander(
        &lance,
        "POST",
        "/api/voice/speak",
        &json!({ "text": "Bonjour", "keep": false }).to_string(),
    )
    .await;
    assert_eq!(
        (refusee.statut, refusee.json()["error"].clone()),
        (
            409,
            json!("Une création occupe la carte graphique : la voix attend sa fin.")
        )
    );
    drop(creation);
    arreter(lance).await;
}

/// Le modèle de chat s'ouvre avec les places que sa carte tient, sans prendre celle de la dictée ni de la voix installées. Il
/// leur en manquait déjà à une seule : elles n'en refusent aucune.
async fn la_dictee_et_la_voix_gardent_leur_place_a_cote_du_chat() {
    let lieu = Lieu::new("invitees");
    let lance = lieu.lancer().await;
    chat_a_places(&lieu, &lance, true, json!({})).await;
    let places = async |libre: f64| {
        let places = ouvrir_avec(&lance, libre).await;
        lance.etat.moteurs.chat.arreter().await;
        places
    };
    // Rien d'installé : tout ce qui reste.
    assert_eq!((places(8000.0).await, places(9500.0).await), (4, 7));
    // La dictée : ses fichiers, un gibioctet, et la marge d'une carte de 12 Go.
    dictee_et_build_de_carte(&lieu, json!({}));
    assert_eq!((places(9000.0).await, places(7750.0).await), (3, 4));
    // La voix aussi : 3,2 Gio, une fois la dictée posée. Puis il n'y a déjà la place que de la dictée.
    lieu.fichiers("voice", ["ZONOS3-Mini-Q8_0.gguf", "mmproj-ZONOS3-Mini-F32.gguf"]);
    assert_eq!((places(10_500.0).await, places(9000.0).await), (2, 3));
    // La voix seule.
    std::fs::remove_dir_all(lieu.modeles.join("dictation")).unwrap();
    assert_eq!((places(9500.0).await, places(8000.0).await), (2, 4));
    arreter(lance).await;
}

async fn la_mise_en_service_d_un_build() {
    let lieu = Lieu::new("build");
    let lance = lieu.lancer().await;
    let ancien = lieu.chat(&lance, json!({})).await;
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    let builds = lieu.donnees.join("engines").join("llama.cpp");
    let installe = |dossier: &Path, tag: &str| axolithe_models::llama::Installe {
        chemin: dossier.join(PROGRAMME),
        tag: tag.into(),
        id: "cuda-13.4".into(),
        label: "CUDA 13.4".into(),
        appareils: Vec::new(),
    };
    // Un build qui ne lit pas le modèle : le moteur d'avant revient, et le modèle avec lui.
    let mauvais = builds.join("b13010-cuda-13.4");
    lieu.faux(
        &mauvais,
        json!({ "sortie": { "code": 1, "dit": "llama_model_load: error loading model: unknown model architecture: 'zorglub'" } }),
    );
    axolithe_server::mettre_en_service(&lance.etat, &installe(&mauvais, "b13010"))
        .await
        .unwrap();
    let travail = demander(&lance, "GET", "/api/llama", "").await.json();
    assert_eq!(travail["state"], "error", "{travail}");
    let erreur = travail["error"].as_str().unwrap();
    assert!(
        erreur.starts_with("llama.cpp b13010 (CUDA 13.4) ne démarre pas avec le modèle : Ce moteur llama.cpp ne sait pas lire ce modèle (architecture « zorglub »)."),
        "{erreur}"
    );
    assert!(erreur.ends_with("Le moteur d’avant est remis."), "{erreur}");
    assert_eq!(
        axolithe_server_config(&lance).await.engine_path,
        ancien.join(PROGRAMME).to_string_lossy()
    );
    attendre(&lance, "ready").await;
    // Un build qui le lit : gardé.
    let bon = builds.join("b13020-cuda-13.4");
    lieu.faux(&bon, json!({}));
    axolithe_server::mettre_en_service(&lance.etat, &installe(&bon, "b13020"))
        .await
        .unwrap();
    let travail = demander(&lance, "GET", "/api/llama", "").await.json();
    assert_eq!(
        (travail["state"].clone(), travail["used"].clone()),
        (json!("done"), json!(true)),
        "{travail}"
    );
    assert_eq!(
        axolithe_server_config(&lance).await.engine_path,
        bon.join(PROGRAMME).to_string_lossy()
    );
    attendre(&lance, "ready").await;
    assert_eq!(Lieu::lancements(&bon).len(), 1);
    assert!(vivants(&ancien).is_empty() && vivants(&mauvais).is_empty());
    arreter(lance).await;
    assert!(vivants(&bon).is_empty());
}

async fn l_arret_du_serveur_rend_tout() {
    let lieu = Lieu::new("arret");
    let dictee = dictee_installee(&lieu, json!({}));
    let lance = lieu.lancer().await;
    let chat = lieu.chat(&lance, json!({})).await;
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    envoyer(
        &lance,
        "POST",
        "/api/dictation/transcribe",
        "audio/wav",
        &wav(16000, 1.0),
    )
    .await;
    assert_eq!(vivants(&chat).len(), 1);
    assert_eq!(vivants(&dictee).len(), 1);
    // Une réponse en cours : l'arrêt ne l'attend pas (il lui laisserait trente secondes).
    let reponse = une_reponse(&lance).await;
    // Comme un tour, elle rend sa place dès que l'arrêt le lui dit.
    let coupee = reponse.annulation().clone();
    tokio::spawn(async move {
        coupee.annulee().await;
        drop(reponse);
    });
    let debut = Instant::now();
    arreter(lance).await;
    assert!(debut.elapsed() < Duration::from_secs(25), "{:?}", debut.elapsed());
    assert!(vivants(&chat).is_empty() && vivants(&dictee).is_empty());
}

const MIO: f64 = 1024.0 * 1024.0;

/// Une carte comme nvidia-smi la dit (celles de tests/gpu-devices.mjs).
fn carte(id: &str, nom: &str, memoire: f64) -> axolithe_machine::cartes::CarteLue {
    axolithe_machine::cartes::CarteLue {
        id: id.into(),
        name: nom.into(),
        memory: memoire * MIO,
        compute_cap: Some(8.6),
    }
}

const RTX4070: &str = "GPU-4070bbbb-0000-0000-0000-000000000000";
const RTX3090: &str = "GPU-3090aaaa-0000-0000-0000-000000000000";

/// Les arguments d'un lancement, sans le port ni la clé (tirés à chaque fois).
fn sans_port(lancement: &Value) -> Vec<String> {
    let args: Vec<String> = lancement["args"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a.as_str().unwrap().to_string())
        .collect();
    args.iter()
        .enumerate()
        .map(|(rang, arg)| {
            let avant = rang.checked_sub(1).map(|r| args[r].as_str());
            if matches!(avant, Some("--port" | "--api-key")) {
                "<>".to_string()
            } else {
                arg.clone()
            }
        })
        .collect()
}

/// Le modèle de chat réglé sur un faux, toutes ses couches sur la carte ; son dossier.
async fn chat_sur_la_carte(lance: &Lance, lieu: &Lieu) -> PathBuf {
    let dossier = lieu.racine.join("chat");
    let moteur = lieu.faux(&dossier, json!({}));
    let modele = lieu.modeles.join("modele.gguf");
    std::fs::write(&modele, b"GGUF\x03\0\0\0").unwrap();
    let config = json!({ "enginePath": moteur, "modelPath": modele, "projectorPath": "", "contextSize": 32768, "gpuLayers": 999 });
    assert_eq!(
        demander(lance, "POST", "/api/config", &config.to_string()).await.statut,
        200
    );
    dossier
}

/// Le modèle de chat démarré puis arrêté : son lancement noté.
async fn lancer_le_chat(lance: &Lance, dossier: &Path) -> Value {
    demander(lance, "POST", "/api/start", "{}").await;
    attendre(lance, "ready").await;
    lance.etat.moteurs.chat.arreter().await;
    Lieu::lancements(dossier).last().unwrap().clone()
}

/// Paramètres › Application › Cartes graphiques (tests/gpu-devices.mjs) : une carte ou aucune, chaque moteur est
/// lancé comme avant, à l'octet ; deux, chacun reçoit la sienne, la création tient celle de la génération dans la file
/// et les courbes la mesurent. Rien n'a tourné sur deux vraies cartes : le relevé est faux.
async fn deux_cartes_chaque_moteur_la_sienne() {
    let lieu = Lieu::new("cartes");
    let lance = lieu.lancer().await;
    let cartes = &lance.etat.moteurs.cartes;
    let dossier = chat_sur_la_carte(&lance, &lieu).await;
    // Aucune carte, puis une : les mêmes arguments, aucune variable.
    cartes.poser_un_releve(Vec::new());
    let sans = lancer_le_chat(&lance, &dossier).await;
    cartes.poser_un_releve(vec![carte(RTX4070, "NVIDIA GeForce RTX 4070 SUPER", 12282.0)]);
    let une = lancer_le_chat(&lance, &dossier).await;
    assert_eq!(sans_port(&une), sans_port(&sans));
    for lancement in [&sans, &une] {
        assert_eq!(lancement["env"]["CUDA_VISIBLE_DEVICES"], Value::Null, "{lancement}");
    }
    assert_eq!(cartes.generation().await, (Vec::new(), None));
    assert_eq!(cartes.carte_des_creations(), 0);
    assert_eq!(cartes.carte_mesuree(), None);
    // Deux cartes, la 4070 d'abord dans l'ordre de nvidia-smi. En Automatique, aucun modèle de création n'étant prêt
    // ici, la table des usages dit la génération ailleurs : le LLM prend la plus grande, où il tient, et la
    // génération faite ici quand même la prend aussi.
    cartes.poser_un_releve(vec![
        carte(RTX4070, "NVIDIA GeForce RTX 4070 SUPER", 12282.0),
        carte(RTX3090, "NVIDIA GeForce RTX 3090", 24576.0),
    ]);
    let automatique = lancer_le_chat(&lance, &dossier).await;
    assert_eq!(automatique["env"]["CUDA_VISIBLE_DEVICES"], RTX3090, "{automatique}");
    assert_eq!(cartes.generation().await.1.as_deref(), Some(RTX3090));
    // La génération sur la 3090 (la seconde), le LLM sur la 4070, choisis à la main.
    let choix = json!({ "gpus": { "generation": RTX3090, "llm": RTX4070 } });
    assert_eq!(
        demander(&lance, "POST", "/api/preferences", &choix.to_string())
            .await
            .statut,
        200
    );
    let deux = lancer_le_chat(&lance, &dossier).await;
    assert_eq!(deux["env"]["CUDA_VISIBLE_DEVICES"], RTX4070, "{deux}");
    assert_eq!(
        sans_port(&deux),
        sans_port(&sans),
        "les mêmes arguments, la carte par sa variable"
    );
    assert_eq!(
        lance.etat.moteurs.chat.pose().unwrap().cartes,
        Some(vec![RTX4070.to_string()])
    );
    let (variables, sienne) = cartes.generation().await;
    assert_eq!(
        variables,
        vec![("CUDA_VISIBLE_DEVICES".to_string(), RTX3090.to_string())]
    );
    assert_eq!(sienne.as_deref(), Some(RTX3090));
    assert_eq!(cartes.carte_des_creations(), 1, "la file connaît la 3090 par son rang");
    assert_eq!(cartes.carte_mesuree().as_deref(), Some(RTX3090));
    assert_eq!(
        cartes.voix().await.unwrap().env,
        vec![("CUDA_VISIBLE_DEVICES".to_string(), RTX3090.to_string())]
    );
    // Le moteur des créations ne tourne pas : il ne tient aucune carte, rien n'est donc dit à part.
    assert_eq!(cartes.carte_de_la_generation(), None);
    // Choisi à la main : le LLM sur le processeur (aucune couche sur une carte).
    let choix = json!({ "gpus": { "generation": RTX3090, "llm": "cpu" } });
    let reponse = demander(&lance, "POST", "/api/preferences", &choix.to_string()).await;
    assert_eq!(reponse.statut, 200, "{}", reponse.texte());
    let processeur = lancer_le_chat(&lance, &dossier).await;
    let args = sans_port(&processeur);
    let couches = args.iter().position(|a| a == "--n-gpu-layers").unwrap();
    assert_eq!(args[couches + 1], "0");
    assert_eq!(processeur["env"]["CUDA_VISIBLE_DEVICES"], Value::Null);
    arreter(lance).await;
}

/// Deux cartes : la génération sur la 3090, le modèle de chat sans profil sur la 4070, où llama.cpp dit avoir mis
/// toutes ses couches (ses fichiers tenant dans la mémoire libre de sa carte). Le Studio qui s'ouvre le laisse, et il
/// démarre pendant une création ; mis en partie seulement sur sa carte, le Studio le fait partir comme avant. Le
/// moteur des créations et la mémoire de la carte sont posés : ni Python ni nvidia-smi dans les essais.
async fn deux_cartes_le_chat_entier_sur_l_autre_reste() {
    let lieu = Lieu::new("chat-a-part");
    let lance = lieu.lancer().await;
    let cartes = &lance.etat.moteurs.cartes;
    cartes.poser_un_releve(vec![
        carte(RTX3090, "NVIDIA GeForce RTX 3090", 24576.0),
        carte(RTX4070, "NVIDIA GeForce RTX 4070 SUPER", 12282.0),
    ]);
    cartes.poser_les_moteurs(
        Some(RTX3090.into()),
        Some(axolithe_engines::llama::carte::EtatCarte {
            totale: 12282.0 * MIO,
            libre: 11000.0 * MIO,
            prise: 1282.0 * MIO,
        }),
    );
    let choix = json!({ "gpus": { "generation": RTX3090, "llm": RTX4070 } });
    assert_eq!(
        demander(&lance, "POST", "/api/preferences", &choix.to_string())
            .await
            .statut,
        200
    );
    let dossier = lieu.racine.join("chat");
    let moteur = lieu.faux(&dossier, json!({ "couches": 33 }));
    let modele = lieu.modeles.join("modele.gguf");
    std::fs::write(&modele, b"GGUF\x03\0\0\0").unwrap();
    let regler = |couches: u32| {
        json!({ "enginePath": moteur, "modelPath": modele, "projectorPath": "", "contextSize": 32768, "gpuLayers": couches })
            .to_string()
    };
    assert_eq!(demander(&lance, "POST", "/api/config", &regler(999)).await.statut, 200);
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    attendre_que("le modèle entier sur sa carte", async || {
        let pose = lance.etat.moteurs.chat.pose().unwrap();
        if pose.entier { Ok(()) } else { Err(format!("{pose:?}")) }
    })
    .await;
    assert_eq!(Lieu::lancements(&dossier)[0]["env"]["CUDA_VISIBLE_DEVICES"], RTX4070);
    // Le Studio s'ouvre : le chat reste sur la 4070.
    let studio = demander(&lance, "POST", "/api/studio/release", "{}").await.json();
    assert_eq!(
        (studio["released"].clone(), studio["status"]["state"].clone()),
        (json!(false), json!("ready"))
    );
    // Les courbes mesurent la 3090 : le chat sur la 4070 n'y est pas.
    assert_eq!(lance.etat.moteurs.qui(&lance.etat.file), "");
    // Une création sur la 3090 : le chat arrêté (à la main) redémarre pendant elle, sur sa carte.
    lance.etat.moteurs.chat.arreter().await;
    let creation = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Place::Carte(0), Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    let demarre = demander(&lance, "POST", "/api/start", "{}").await;
    assert_eq!(demarre.statut, 202, "{}", demarre.texte());
    attendre(&lance, "ready").await;
    drop(creation);
    // 20 couches sur 33 : il n'est pas entier sur sa carte, le Studio le fait partir comme avant.
    lance.etat.moteurs.chat.arreter().await;
    assert_eq!(demander(&lance, "POST", "/api/config", &regler(20)).await.statut, 200);
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!lance.etat.moteurs.chat.pose().unwrap().entier);
    let rendu = demander(&lance, "POST", "/api/studio/release", "{}").await.json();
    assert_eq!(
        (rendu["released"].clone(), rendu["status"]["state"].clone()),
        (json!(true), json!("stopped"))
    );
    arreter(lance).await;
    assert!(vivants(&dossier).is_empty());
}

/// En Automatique, la grande carte suffit au modèle ; un autre programme la remplit : il s'ouvre sur l'autre. La carte
/// rendue, il y revient à l'ouverture suivante, pas avant.
async fn deux_cartes_une_carte_pleine_ne_suffit_pas() {
    let lieu = Lieu::new("carte-pleine");
    let lance = lieu.lancer().await;
    let cartes = &lance.etat.moteurs.cartes;
    let dossier = chat_sur_la_carte(&lance, &lieu).await;
    // Deux Mio de modèle, dont l'en-tête ne se lit pas : ses cartes se choisissent à la taille.
    let mut octets = b"GGUF\x03\0\0\0".to_vec();
    octets.resize(2 << 20, 0xff);
    std::fs::write(lieu.modeles.join("modele.gguf"), octets).unwrap();
    cartes.poser_un_releve(vec![
        carte(RTX4070, "NVIDIA GeForce RTX 4070 SUPER", 12282.0),
        carte(RTX3090, "NVIDIA GeForce RTX 3090", 24576.0),
    ]);
    let memoire = |totale: f64, libre: f64| axolithe_engines::llama::carte::EtatCarte {
        totale: totale * MIO,
        libre: libre * MIO,
        prise: (totale - libre) * MIO,
    };
    cartes.poser_une_memoire(RTX4070, memoire(12282.0, 11900.0));
    cartes.poser_une_memoire(RTX3090, memoire(24576.0, 1.0));
    let pleine = lancer_le_chat(&lance, &dossier).await;
    assert_eq!(pleine["env"]["CUDA_VISIBLE_DEVICES"], RTX4070, "{pleine}");
    // Aucun moteur d'Axolithe n'est sur la 3090 : ce qui la remplit est à un autre.
    let tenue = cartes.tenue(Some(RTX3090)).unwrap();
    assert_eq!((tenue.nom.as_str(), tenue.a_axolithe), ("RTX 3090", 0.0));
    assert_eq!(cartes.tenue(None), None, "deux cartes : laquelle ?");
    cartes.poser_une_memoire(RTX3090, memoire(24576.0, 23000.0));
    let encore = cartes
        .peripheriques(axolithe_machine::cartes::Ligne::Llm)
        .await
        .unwrap();
    assert_eq!(encore.cards, [RTX4070], "rien ne change entre deux ouvertures");
    let rendue = lancer_le_chat(&lance, &dossier).await;
    assert_eq!(rendue["env"]["CUDA_VISIBLE_DEVICES"], RTX3090, "{rendue}");
    arreter(lance).await;
}

/// Deux cartes, tout en Automatique, le modèle de chat ouvert sur la grande : une image prend la petite, une vidéo la
/// grande ; le chat fermé, tout va sur la grande. La carte choisie ne vaut que pendant la création.
async fn deux_cartes_une_image_se_fait_a_cote_du_chat() {
    use axolithe_create::Media;
    use axolithe_create::monde::{Besoin, CarteChoisie};
    let lieu = Lieu::new("a-cote-du-chat");
    let lance = lieu.lancer().await;
    let cartes = &lance.etat.moteurs.cartes;
    let dossier = chat_sur_la_carte(&lance, &lieu).await;
    // Le moteur dit que toutes ses couches sont sur la carte.
    let reglage = json!({ "couches": 33, "journal": dossier.join("lancements.jsonl") });
    std::fs::write(dossier.join("llama-server.json"), reglage.to_string()).unwrap();
    let besoin = |media| Besoin {
        media,
        octets: 12 << 30,
    };
    // Une carte : rien à choisir.
    cartes.poser_un_releve(vec![carte(RTX4070, "NVIDIA GeForce RTX 4070 SUPER", 12282.0)]);
    assert_eq!(cartes.choisir(besoin(Media::Image)).await, CarteChoisie::default());
    assert!(!cartes.plusieurs());
    cartes.poser_un_releve(vec![
        carte(RTX4070, "NVIDIA GeForce RTX 4070 SUPER", 12282.0),
        carte(RTX3090, "NVIDIA GeForce RTX 3090", 24576.0),
    ]);
    cartes.poser_les_moteurs(
        None,
        Some(axolithe_engines::llama::carte::EtatCarte {
            totale: 12282.0 * MIO,
            libre: 12000.0 * MIO,
            prise: 282.0 * MIO,
        }),
    );
    // Le chat fermé : la grande, comme avant ; le moteur y attend.
    let grande = CarteChoisie {
        rang: 1,
        id: Some(RTX3090.into()),
        chat_reste: false,
    };
    assert_eq!(cartes.choisir(besoin(Media::Image)).await, grande);
    assert_eq!(cartes.generation().await.1.as_deref(), Some(RTX3090));
    demander(&lance, "POST", "/api/start", "{}").await;
    attendre(&lance, "ready").await;
    assert_eq!(
        Lieu::lancements(&dossier).last().unwrap()["env"]["CUDA_VISIBLE_DEVICES"],
        RTX3090
    );
    attendre_que("le modèle entier sur sa carte", async || {
        let pose = lance.etat.moteurs.chat.pose().unwrap();
        if pose.entier { Ok(()) } else { Err(format!("{pose:?}")) }
    })
    .await;
    // Ouvert sur la grande : une image prend la petite, où le moteur attend déjà ; il sait que la grande existe.
    let petite = CarteChoisie {
        rang: 0,
        id: Some(RTX4070.into()),
        chat_reste: true,
    };
    assert_eq!(cartes.choisir(besoin(Media::Image)).await, petite);
    assert_eq!(cartes.choisir(besoin(Media::Audio)).await, petite);
    assert_eq!(cartes.choisir(besoin(Media::Video)).await, grande);
    let (variables, sienne) = cartes.generation().await;
    assert_eq!(sienne.as_deref(), Some(RTX4070));
    assert_eq!(
        variables,
        vec![
            ("CUDA_VISIBLE_DEVICES".to_string(), RTX4070.to_string()),
            ("AXOLITHE_LARGEST_CARD".to_string(), RTX3090.to_string()),
        ]
    );
    // Le Studio s'ouvre : le chat reste.
    let studio = demander(&lance, "POST", "/api/studio/release", "{}").await.json();
    assert_eq!(studio["released"], json!(false), "{studio}");
    // Une vidéo a pris la grande : le moteur y va tant qu'elle dure, et les courbes la suivent ; pas après.
    cartes.prendre(petite.clone());
    assert_eq!(cartes.plus_grande(), None, "aucune création en cours");
    let creation = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Place::MoteurCreation, Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    assert_eq!(cartes.plus_grande(), Some(grande.clone()));
    assert_eq!(cartes.carte_mesuree().as_deref(), Some(RTX4070));
    cartes.prendre(grande);
    assert_eq!(cartes.plus_grande(), None);
    assert_eq!(cartes.generation().await.1.as_deref(), Some(RTX3090));
    // Le chat va revenir : le moteur lui laisse sa carte.
    assert!(cartes.laisser_la_place().await);
    assert_eq!(cartes.generation().await.1.as_deref(), Some(RTX4070));
    drop(creation);
    assert_eq!(cartes.carte_mesuree().as_deref(), Some(RTX3090));
    // Choisie à la main : toujours elle.
    let choix = json!({ "gpus": { "generation": RTX3090 } });
    demander(&lance, "POST", "/api/preferences", &choix.to_string()).await;
    assert_eq!(cartes.choisir(besoin(Media::Image)).await.id.as_deref(), Some(RTX3090));
    arreter(lance).await;
}

/// Un modèle distant choisi pour le chat : lancé pour une fenêtre, Axolithe ne démarre pas le modèle local (il prendrait
/// sa carte pour rien) ; le modèle local choisi, il le démarre comme avant.
async fn un_modele_distant_choisi_le_modele_local_ne_demarre_pas() {
    let lieu = Lieu::new("distant-choisi");
    // Un coffre dans le dossier d'essai : la clé de la connexion reste d'un lancement à l'autre.
    let lance = lieu.lancer_avec(ChoixCoffre::Fichier, ReglesControle::default()).await;
    let dossier = lieu.chat(&lance, json!({})).await;
    let gardee = demander(
        &lance,
        "POST",
        "/api/remote/save",
        &json!({ "preset": "custom", "name": "Service d’essai", "baseUrl": "http://127.0.0.1:9/v1", "model": "m", "key": "sk-essai-0123456789" })
            .to_string(),
    )
    .await;
    assert_eq!(gardee.statut, 200, "{}", gardee.texte());
    let id = gardee.json()["saved"]["id"].as_str().unwrap().to_string();
    let choisie = demander(&lance, "POST", "/api/remote/select", &json!({ "id": id }).to_string()).await;
    assert_eq!(choisie.statut, 200, "{}", choisie.texte());
    arreter(lance).await;
    let pour_une_fenetre = || ReglesControle {
        pour_une_fenetre: true,
        premiere_attente: Duration::from_secs(120),
        ..ReglesControle::default()
    };
    let lance = lieu.lancer_avec(ChoixCoffre::Fichier, pour_une_fenetre()).await;
    assert_eq!(etat(&lance).await["remote"]["id"], json!(id));
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert!(Lieu::lancements(&dossier).is_empty(), "le modèle local n'est pas lancé");
    assert_eq!(lance.etat.moteurs.chat.etat_seul(), EtatModele::Stopped);
    // Le modèle local choisi : il démarre avec l'application, comme avant.
    demander(&lance, "POST", "/api/remote/select", &json!({ "id": null }).to_string()).await;
    arreter(lance).await;
    let lance = lieu.lancer_avec(ChoixCoffre::Fichier, pour_une_fenetre()).await;
    attendre(&lance, "ready").await;
    assert_eq!(Lieu::lancements(&dossier).len(), 1);
    arreter(lance).await;
    assert!(vivants(&dossier).is_empty());
}
