//! llama.cpp et le LLM conseillé (étape 3, `moodix-models`) : les builds officiels installés par Moodix, la
//! version la plus récente, et « Conseillé pour cet ordinateur ».

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use moodix_core::coffre::Coffre;
use moodix_core::file::{Acces, Demande, Genre, Lieu, Politique, Refus};
use moodix_core::{Code, Probleme};
use moodix_engines::etat::EtatModele;
use moodix_engines::llama::{Lancement, Raison};
use moodix_engines::reglages::ConfigLlm;
use moodix_models::conseil::{self, Machine};
use moodix_models::llama::{Builds, Installe};
use moodix_models::telechargements::{Etat as EtatTelechargement, EtatTache, Telechargements};
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/llama", route_get(etat_llama))
        .route("/api/llama/news", route_get(nouvelles))
        .route("/api/llama/check", route_post(verifier))
        .route("/api/llama/install", route_post(installer))
        .route("/api/llm/advice", route_get(conseil))
        .route("/api/llm/advice/download", route_post(conseil_telecharger))
        .route("/api/llm/advice/cancel", route_post(conseil_arreter))
}

/// Les builds de llama.cpp de ce serveur, et le téléchargement du LLM conseillé.
pub struct Llama {
    pub builds: Arc<Builds>,
    /// Une installation demandée et pas encore finie : une à la fois.
    en_cours: AtomicBool,
    /// Le dernier téléchargement du LLM conseillé. Tenu pendant qu'un départ se prépare : deux demandes ensemble
    /// n'en commencent qu'un.
    conseil: tokio::sync::Mutex<Option<Arc<Telechargements>>>,
    /// Les LLM que Moodix peut conseiller. Celle de Moodix ; un essai pose la sienne, pour ne jamais télécharger.
    pub table: std::sync::Mutex<Vec<Value>>,
    /// Le jeton Hugging Face, comme pour tout modèle.
    coffre: Arc<dyn Coffre>,
}

impl Llama {
    /// Une installation de llama.cpp est en cours : une relance, un arrêt « si libre » l'attendent.
    pub fn installation_en_cours(&self) -> bool {
        self.en_cours.load(Ordering::SeqCst)
    }

    /// `builds` : ceux du chat (`engines/llama.cpp`), les mêmes que le lancement du modèle complète.
    pub fn new(builds: Arc<Builds>, coffre: Arc<dyn Coffre>) -> Self {
        Llama {
            builds,
            en_cours: AtomicBool::new(false),
            conseil: tokio::sync::Mutex::new(None),
            table: std::sync::Mutex::new(conseil::table()),
            coffre,
        }
    }

    /// L'arrêt de l'application : le téléchargement du LLM conseillé s'arrête, ce qui est arrivé reste.
    pub async fn fermer(&self) {
        let telechargements = self.conseil.lock().await.clone();
        if let Some(telechargements) = telechargements {
            telechargements.arreter();
            telechargements.attendre().await;
        }
    }
}

async fn moteur(etat: &Etat) -> Result<String, Probleme> {
    Ok(reglages::lire(&etat.base, Cle::Config)
        .await?
        .and_then(|config| config.get("enginePath").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default())
}

/// Où en est l'installation, et si le moteur du chat est un des builds de Moodix.
async fn etat_llama(State(etat): State<Etat>) -> Resultat {
    let chemin = moteur(&etat).await?;
    let mut reponse = match etat.llama.builds.etat() {
        Value::Object(objet) => objet,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    reponse.insert("ours".into(), json!(etat.llama.builds.possede(&chemin)));
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}

/// Une version plus récente que celle en usage est-elle sortie ? (GitHub demandé au plus une fois par heure ; un
/// refus de GitHub est dit dans `error`, jamais comme un échec de la page.)
async fn nouvelles(State(etat): State<Etat>) -> Resultat {
    let chemin = moteur(&etat).await?;
    let notre = etat.llama.builds.possede(&chemin);
    let (offre, erreur) = match etat.llama.builds.verifier(false).await {
        Ok(offre) => (offre, String::new()),
        Err(probleme) => (Value::Null, probleme.texte()),
    };
    let installe = if notre {
        chemin
            .split(['\\', '/'])
            .find_map(|dossier| {
                let (build, genre) = dossier.split_once('-')?;
                let chiffres = build.strip_prefix(['b', 'B'])?;
                (!chiffres.is_empty() && chiffres.bytes().all(|o| o.is_ascii_digit()) && !genre.is_empty())
                    .then(|| build.to_string())
            })
            .unwrap_or_default()
    } else {
        String::new()
    };
    let premier = &offre["candidates"][0];
    Ok(json(
        StatusCode::OK,
        &json!({
            "engine": !chemin.is_empty(),
            "ours": notre,
            "installed": installe,
            "latest": offre["tag"].as_str().unwrap_or_default(),
            "label": premier["label"].as_str().unwrap_or_default(),
            "size": premier["size"].as_u64().unwrap_or(0),
            "error": erreur,
        }),
    ))
}

/// La version la plus récente et les builds qu'elle offre à cet ordinateur (GitHub demandé au plus une fois par
/// heure, sauf `again`).
async fn verifier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let encore = corps.get("again") == Some(&Value::Bool(true));
    Ok(json(StatusCode::OK, &etat.llama.builds.verifier(encore).await?))
}

/// Téléchargé, vérifié, décompressé et essayé en arrière-plan ; l'état dit où il en est.
async fn installer(State(etat): State<Etat>) -> Resultat {
    let active = matches!(
        etat.llama.builds.etat()["state"].as_str(),
        Some("checking" | "downloading" | "unpacking" | "trying" | "switching")
    );
    if active || etat.llama.en_cours.swap(true, Ordering::SeqCst) {
        return Err(Probleme::new(Code::LlamaInstallationEnCours).into());
    }
    let liberer = || etat.llama.en_cours.store(false, Ordering::SeqCst);
    let place = match etat
        .file
        .prendre(Demande::new(Genre::InstallationLlama, &[], false), Politique::SiLibre)
        .await
    {
        Ok(place) => place,
        Err(refus) => {
            liberer();
            return Err(match refus {
                Refus::Occupe { .. } | Refus::Annule => Probleme::new(Code::LlamaInstallationEnCours),
                Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
            }
            .into());
        }
    };
    let en_usage = match moteur(&etat).await {
        Ok(chemin) => chemin,
        Err(probleme) => {
            liberer();
            return Err(probleme.into());
        }
    };
    let lui = etat.clone();
    tokio::spawn(async move {
        let _fin = Liberer(lui.clone());
        // La place tenue jusqu'à la fin : l'arrêt et la relance attendent l'installation.
        let _place = place;
        lui.llama.builds.garder(lui.moteurs.chat.moteurs_utiles());
        // Le build en usage reste sur le disque quoi qu'il arrive : c'est celui où revenir.
        if let Ok(installe) = lui.llama.builds.installer(&en_usage).await
            && let Err(probleme) = mettre_en_service(&lui, &installe).await
        {
            lui.llama.builds.poser(&[
                ("state", json!("error")),
                ("step", json!("")),
                ("error", json!(probleme.texte())),
            ]);
        }
    });
    // Le temps que l'état passe à « checking » avant de le dire.
    tokio::time::sleep(Duration::from_millis(10)).await;
    Ok(json(StatusCode::ACCEPTED, &etat.llama.builds.etat()))
}

/// Rend la main à une prochaine installation quand celle-ci finit, même arrêtée en route.
struct Liberer(Etat);

impl Drop for Liberer {
    fn drop(&mut self) {
        self.0.llama.en_cours.store(false, Ordering::SeqCst);
    }
}

/// Le modèle de chat est-il libre pour changer de moteur ? Ni réponse, ni création, ni autre changement, ni
/// chargement ou arrêt en cours.
fn modele_libre(etat: &Etat) -> bool {
    let tenu = etat.file.en_cours().iter().any(|(genre, _)| {
        matches!(
            genre,
            Genre::Creation | Genre::ReponseChat | Genre::DemandeChat | Genre::ChargementModeleChat
        )
    });
    !tenu
        && !etat.moteurs.chat.occupe()
        && !matches!(
            etat.moteurs.chat.etat_seul(),
            EtatModele::Loading | EtatModele::Stopping
        )
}

/// Écrit le moteur du chat dans ses réglages (seulement lui : un réglage gardé entre-temps reste).
async fn ecrire_le_moteur(etat: &Etat, chemin: &str) -> Result<ConfigLlm, Probleme> {
    let mut config = crate::routes::moteurs::config(etat).await?;
    config.engine_path = chemin.to_string();
    reglages::ecrire(&etat.base, Cle::Config, &config.en_json()).await?;
    Ok(config)
}

/// Le build gardé devient le moteur du chat (`useLlama`) : une fois le modèle libre, il est arrêté, le réglage
/// changé, et le modèle redémarré sur le nouveau build. S'il n'y démarre pas, le build d'avant revient.
pub async fn mettre_en_service(etat: &Etat, installe: &Installe) -> Result<(), Probleme> {
    let builds = &etat.llama.builds;
    builds.poser(&[
        ("state", json!("switching")),
        ("step", json!("Mise en service dès que le modèle est libre…")),
    ]);
    let limite = Instant::now() + Duration::from_secs(15 * 60);
    loop {
        // L'application qui se ferme : rien n'est mis en service, et surtout rien n'est écrit.
        if etat.arret.est_annulee() {
            return Err(Probleme::new(Code::LlamaApplicationFermee));
        }
        if modele_libre(etat) {
            break;
        }
        if Instant::now() > limite {
            return Err(Probleme::new(Code::LlamaResteOccupe));
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    let _place = etat
        .file
        .prendre(
            Demande::new(Genre::ChargementModeleChat, &[(Lieu::ModeleChat, Acces::Seul)], false),
            Politique::Attendre,
        )
        .await
        .map_err(|_| Probleme::new(Code::LlamaApplicationFermee))?;
    let chat = &etat.moteurs.chat;
    let ancien = crate::routes::moteurs::config(etat).await?.engine_path;
    let relancer = chat.etat_seul() == EtatModele::Ready;
    if relancer {
        chat.arreter_pour(Raison::AutreMoteur).await;
    }
    let config = ecrire_le_moteur(etat, &installe.chemin.to_string_lossy()).await?;
    if relancer {
        builds.poser(&[(
            "step",
            json!(format!("Chargement du modèle sur llama.cpp {}…", installe.tag)),
        )]);
        // `demarrer` rend la main le programme lancé : le modèle lui-même est attendu, chargé ou en échec (un build
        // qui ne le lit pas, un argument qu'il ne connaît pas), avant d'être gardé.
        let echec = match chat.demarrer(Lancement::depuis(&config)).await {
            Err(probleme) => probleme.texte(),
            Ok(()) => {
                let fin = Instant::now() + Duration::from_secs(330);
                while chat.etat_seul() == EtatModele::Loading && !etat.arret.est_annulee() && Instant::now() < fin {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
                // L'application qui se ferme pendant le chargement : arrêté exprès, rien n'est dit contre le build.
                if etat.arret.est_annulee() && chat.etat_seul() == EtatModele::Loading {
                    builds.poser(&[
                        ("state", json!("error")),
                        ("step", json!("")),
                        (
                            "error",
                            json!(
                                Probleme::new(Code::LlamaFermeePendantChargement)
                                    .avec("tag", &installe.tag)
                                    .texte()
                            ),
                        ),
                    ]);
                    return Ok(());
                }
                // Arrêté exprès entre-temps (le Studio a pris la carte) : rien n'est dit contre le build.
                if matches!(chat.etat_seul(), EtatModele::Error | EtatModele::Loading) {
                    let erreur = match chat.erreur() {
                        erreur if erreur.is_empty() => Probleme::new(Code::LlamaModelePasCharge).texte(),
                        erreur => erreur,
                    };
                    let dit = chat.journal().into_iter().rev().find(|ligne| {
                        let ligne = ligne.to_ascii_lowercase();
                        ["error", "failed", "unknown", "invalid"]
                            .iter()
                            .any(|mot| ligne.contains(mot))
                    });
                    match dit {
                        Some(dit) => {
                            let court: String = dit.chars().take(300).collect();
                            format!("{erreur} ({court})")
                        }
                        None => erreur,
                    }
                } else {
                    String::new()
                }
            }
        };
        if !echec.is_empty() {
            chat.arreter_pour(Raison::AutreMoteur).await;
            let remise = ecrire_le_moteur(etat, &ancien).await?;
            if !etat.arret.est_annulee() {
                let _ = chat.demarrer(Lancement::depuis(&remise)).await;
            }
            builds.poser(&[
                ("state", json!("error")),
                ("step", json!("")),
                (
                    "error",
                    json!(
                        Probleme::new(Code::LlamaNeDemarrePasAvecModele)
                            .avec("tag", &installe.tag)
                            .avec("label", &installe.label)
                            .avec("echec", echec)
                            .texte()
                    ),
                ),
            ]);
            return Ok(());
        }
    }
    builds.poser(&[("state", json!("done")), ("step", json!("")), ("used", json!(true))]);
    Ok(())
}

/// Ce que le choix du LLM conseillé lit : la table, cette machine, le dossier des modèles, et la version du llama.cpp
/// du chat quand le modèle conseillé en exige une.
struct Conseil {
    table: Vec<Value>,
    machine: Machine,
    modeles: std::path::PathBuf,
    version: Option<u64>,
}

impl Conseil {
    fn vue(&self) -> Value {
        conseil::vue(&self.table, self.machine, &self.modeles, || self.version)
    }
}

/// Où en est le téléchargement du LLM conseillé (au repos s'il n'y en a jamais eu).
async fn travail_du_conseil(etat: &Etat) -> Value {
    let telechargements = etat.llama.conseil.lock().await.clone();
    serde_json::to_value(telechargements.map_or_else(EtatTelechargement::repos, |t| t.etat())).unwrap_or(Value::Null)
}

/// « Conseillé pour cet ordinateur » : rien (le bloc n'est pas montré), ou le modèle et sa version ici.
async fn conseil(State(etat): State<Etat>) -> Resultat {
    let lu = lire_le_conseil(&etat).await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "advice": lu.vue(), "job": travail_du_conseil(&etat).await }),
    ))
}

/// « Télécharger » : dans `LLMs/<dossier>` du dossier des modèles, où « Vos LLM » le trouve ; refusé tant que
/// llama.cpp est trop ancien pour lui (« Mettre à jour llama.cpp » d'abord).
async fn conseil_telecharger(State(etat): State<Etat>) -> Resultat {
    let lu = lire_le_conseil(&etat).await?;
    let Some((modele, version)) = conseil::choix(&lu.table, lu.machine) else {
        return Err(Probleme::new(Code::ConseilAucun).into());
    };
    let vue = lu.vue();
    if vue["needsLlama"] == Value::Bool(true) {
        return Err(Probleme::new(Code::ConseilLlamaTropAncien)
            .avec("nom", vue["name"].as_str().unwrap_or_default())
            .avec("build", vue["minBuild"].as_u64().unwrap_or_default())
            .into());
    }
    let mut garde = etat.llama.conseil.lock().await;
    if let Some(en_cours) = garde.as_ref()
        && en_cours.etat().state == EtatTache::Running
    {
        return Err(Probleme::new(Code::TelechargementEnCours).into());
    }
    let (telechargements, workflow) = conseil::telechargement(modele, version, &lu.modeles, etat.llama.coffre.clone())?;
    // Le LLM conseillé va dans le dossier des modèles : refusé s'il manque.
    let dossiers = etat.modeles.dossiers.clone();
    let telechargements = Arc::new(
        telechargements.avec_dossiers_choisis(Arc::new(move |cible: &std::path::Path| {
            let dossiers = dossiers.read().unwrap_or_else(std::sync::PoisonError::into_inner);
            dossiers.absent_pour(cible)
        })),
    );
    *garde = Some(telechargements.clone());
    let commence = telechargements.commencer(&workflow, true, false).await?;
    drop(garde);
    Ok(json(
        StatusCode::ACCEPTED,
        &serde_json::to_value(commence).map_err(Probleme::interne)?,
    ))
}

/// « Arrêter » : ce qui est arrivé reste pour la fois suivante.
async fn conseil_arreter(State(etat): State<Etat>) -> Resultat {
    if let Some(telechargements) = etat.llama.conseil.lock().await.as_ref() {
        telechargements.arreter();
    }
    let lu = lire_le_conseil(&etat).await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "advice": lu.vue(), "job": travail_du_conseil(&etat).await }),
    ))
}

async fn lire_le_conseil(etat: &Etat) -> Result<Conseil, Probleme> {
    let modeles = crate::routes::machine::dossier_des_modeles(etat).await?;
    let carte = etat
        .machine
        .direct
        .cartes()
        .await
        .iter()
        .map(|carte| carte.memory)
        .fold(None, |plus: Option<f64>, memoire| {
            Some(plus.map_or(memoire, |p| p.max(memoire)))
        });
    let machine = Machine {
        carte,
        ram: moodix_machine::direct::memoire_vive().0 as f64,
    };
    let table = etat
        .llama
        .table
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    let chemin = moteur(etat).await?;
    // La version du moteur, demandée seulement si le modèle conseillé en exige une.
    let exigee = conseil::choix(&table, machine)
        .is_some_and(|(modele, _)| modele.get("minBuild").and_then(Value::as_u64).is_some());
    let version = if chemin.is_empty() || !exigee {
        None
    } else {
        moodix_machine::commande::executer(&chemin, &["--version"], &[], Duration::from_secs(15))
            .await
            .and_then(|reponse| moodix_models::profils::version_moteur(&reponse.sortie))
    };
    Ok(Conseil {
        table,
        machine,
        modeles,
        version,
    })
}
