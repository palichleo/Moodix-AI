//! Les moteurs (étape 4, `moodix-engines`) : le chat local (démarrer, arrêter, ses réglages), la mémoire rendue, la
//! dictée et la voix ; et ce qu'une création demande d'eux quand elle prend la carte.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use std::path::{Path, PathBuf};
use std::sync::{Arc, PoisonError, RwLock};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::{Path as Chemin, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::{get as route_get, post as route_post};
use http_body_util::BodyExt;
use moodix_core::chemins::Dossiers;
use moodix_core::file::{Acces, Demande, File, Genre, Lieu, Politique, Refus};
use moodix_core::{Code, Probleme};
use moodix_engines::dictee::{self, Dictee};
use moodix_engines::etat::EtatModele;
use moodix_engines::llama::{Lancement, Moteur, Options};
use moodix_engines::reglages::{self as reglages_llm, ConfigLlm};
use moodix_engines::telechargement::Catalogue;
use moodix_engines::voix::{self, Voix};
use moodix_models::llama::{Builds, VERSIONS};
use moodix_store::reglages::{self, Cle};
use moodix_store::{prises, projets};
use serde_json::{Map, Value, json};
use tokio::sync::Notify;

use crate::corps;
use crate::etat::Etat;
use crate::inventaire::{Domaine::Moteurs as DomaineMoteurs, RouteConnue, post};
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/config", route_post(configurer))
        .route("/api/start", route_post(demarrer))
        .route("/api/stop", route_post(arreter))
        .route("/api/memory/free", route_post(liberer))
        .route("/api/studio/release", route_post(studio_rend))
        .route("/api/dictation", route_get(dictee_etat))
        .route("/api/dictation/transcribe", route_post(dictee_ecrire))
        .route("/api/dictation/download", route_post(dictee_telecharger))
        .route("/api/dictation/cancel", route_post(dictee_annuler))
        .route("/api/dictation/remove", route_post(dictee_retirer))
        .route("/api/dictation/settings", route_post(dictee_reglages))
        .route("/api/dictation/warm", route_post(dictee_chauffer))
        .route("/api/voice", route_get(voix_etat))
        .route("/api/voice/samples/{echantillon}", route_get(voix_ecouter))
        .route("/api/voice/samples", route_post(voix_enregistrement))
        .route("/api/voice/import", route_post(voix_importer))
        .route("/api/voice/speak", route_post(voix_dire))
        .route("/api/voice/download", route_post(voix_telecharger))
        .route("/api/voice/cancel", route_post(voix_annuler))
        .route("/api/voice/settings", route_post(voix_reglages))
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    // Elle écrit aussi les réglages de la génération (étape 5) et ceux de chaque LLM (`models.json`, la bibliothèque
    // des modèles) : portée avec eux. Les réglages du modèle de chat seul passent par `/api/config`.
    post("/api/settings", DomaineMoteurs, 4),
];

/// Les moteurs du serveur : le modèle de chat, la dictée, la voix.
pub struct Moteurs {
    pub chat: Arc<Moteur>,
    pub dictee: Arc<Dictee>,
    pub voix: Arc<Voix>,
    /// Réveillé à chaque changement d'un moteur : l'état est redit sur le fil.
    pub change: Arc<Notify>,
    /// Le dossier des modèles tel qu'il est maintenant (celui des réglages de la génération).
    pub modeles: Arc<RwLock<PathBuf>>,
}

/// Une création tient-elle la carte ?
fn creation_en_cours(file: &File) -> bool {
    file.en_cours().iter().any(|(genre, _)| *genre == Genre::Creation)
}

impl Moteurs {
    pub fn new(dossiers: &Dossiers, file: Arc<File>) -> Moteurs {
        let change = Arc::new(Notify::new());
        let avertir = {
            let change = change.clone();
            Arc::new(move || change.notify_one()) as Arc<dyn Fn() + Send + Sync>
        };
        let cache = dossiers.donnees.join("model-cache");
        let moteur = |avertir: Option<Arc<dyn Fn() + Send + Sync>>| {
            Moteur::new(Options {
                avertir,
                ..Options::systeme(cache.clone())
            })
        };
        let modeles = Arc::new(RwLock::new(dossiers.modeles.clone()));
        let lire_modeles = {
            let modeles = modeles.clone();
            Arc::new(move || modeles.read().unwrap_or_else(PoisonError::into_inner).clone())
                as Arc<dyn Fn() -> PathBuf + Send + Sync>
        };
        // Le catalogue des téléchargements est livré avec Moodix, à côté de sa page (`runner/downloads.json`).
        let catalogue = Arc::new(Catalogue::new(
            dossiers
                .page
                .parent()
                .map_or_else(|| PathBuf::from("runner"), |racine| racine.join("runner"))
                .join("downloads.json"),
        ));
        let builds_du_chat = dossiers.donnees.join("engines").join("llama.cpp");
        let builds_de_la_dictee = dossiers.donnees.join("engines").join("dictation");
        let occupee = {
            let file = file.clone();
            Arc::new(move || creation_en_cours(&file)) as Arc<dyn Fn() -> bool + Send + Sync>
        };
        let dictee = Dictee::new(dictee::Options {
            donnees: dossiers.donnees.clone(),
            modeles: lire_modeles.clone(),
            // L'ancien dossier des modèles de l'application : la reprise ne déplace rien, son modèle y reste lu.
            modeles_d_avant: None,
            catalogue: catalogue.clone(),
            builds_du_chat: builds_du_chat.clone(),
            builds: Builds::new(
                builds_de_la_dictee.clone(),
                VERSIONS.into(),
                moodix_engines::builds::processeur_seul(),
            ),
            // Les noms des modèles et des LoRA viennent avec la bibliothèque des modèles ; d'ici là, ses mots seuls.
            noms: Arc::new(|| Box::pin(async { Vec::new() })),
            carte_occupee: occupee.clone(),
            // Le bloc des cartes graphiques ne décide pas encore de sa place : son propre « Où ».
            ou: Arc::new(|| None),
            moteur: moteur(Some(avertir.clone())),
            repos: dictee::REPOS,
        });
        let voix = Voix::new(voix::Options {
            donnees: dossiers.donnees.clone(),
            modeles: lire_modeles,
            catalogue,
            builds_du_chat,
            builds_de_la_dictee,
            carte_occupee: occupee,
            lire_carte: moodix_engines::llama::carte::carte_systeme(),
            moteur: moteur(Some(avertir.clone())),
            repos: voix::REPOS,
        });
        Moteurs {
            chat: moteur(Some(avertir)),
            dictee,
            voix,
            change,
            modeles,
        }
    }

    /// Une création prend la carte : le modèle de chat la rend (sauf sur d'autres cartes, tout entier, ce que le bloc
    /// des cartes dira), la dictée sur la carte aussi, la voix aussi. Rend vrai si le modèle de chat était là.
    pub async fn ceder_la_carte(&self) -> bool {
        let etait = matches!(self.chat.etat_seul(), EtatModele::Ready | EtatModele::Loading);
        self.chat.arreter().await;
        let _ = tokio::join!(self.dictee.ceder(), self.voix.ceder());
        etait
    }

    /// La création finie : le modèle de chat revient s'il était là et que rien d'autre ne l'a remplacé.
    pub async fn reprendre_la_carte(&self, etait: bool, config: &ConfigLlm) -> Result<(), Probleme> {
        if !etait || self.chat.etat_seul() != EtatModele::Stopped || config.model_path.is_empty() {
            return Ok(());
        }
        self.chat.demarrer(Lancement::depuis(config)).await
    }

    /// Qui tient la carte, pour les courbes de la machine : `creation`, `ai`, `dictation` ou rien.
    pub fn qui(&self, file: &File) -> &'static str {
        if creation_en_cours(file) {
            return "creation";
        }
        let couches = self.chat.pose().is_some_and(|pose| pose.couches_gpu != 0);
        if matches!(self.chat.etat_seul(), EtatModele::Loading | EtatModele::Ready) && couches {
            return "ai";
        }
        if self.dictee.place() == Some("gpu") {
            return "dictation";
        }
        ""
    }

    /// L'application se ferme : chaque moteur s'arrête, et la carte est rendue.
    pub async fn fermer(&self) {
        tokio::join!(self.chat.arreter(), self.dictee.fermer(), self.voix.fermer());
    }
}

/// Les réglages du modèle de chat, relus (ceux par défaut s'ils ne se lisent pas).
pub async fn config(etat: &Etat) -> Result<ConfigLlm, Probleme> {
    Ok(reglages_llm::relire(
        reglages::lire(&etat.base, Cle::Config).await?.as_ref(),
    ))
}

fn occupe(etat: &Etat, genres: &[Genre]) -> bool {
    etat.file.en_cours().iter().any(|(genre, _)| genres.contains(genre))
}

/// Une réponse du modèle de chat est-elle en cours (la sienne, ou une demande à part) ?
fn reponse_en_cours(etat: &Etat) -> bool {
    etat.moteurs.chat.occupe() || occupe(etat, &[Genre::ReponseChat, Genre::DemandeChat])
}

fn statut(etat: &Etat) -> Value {
    crate::routes::systeme::statut(etat)
}

async fn configurer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let chat = &etat.moteurs.chat;
    if occupe(
        &etat,
        &[Genre::ChoixFichier, Genre::Creation, Genre::ChargementModeleChat],
    ) || chat.tourne()
        || matches!(chat.etat_seul(), EtatModele::Loading | EtatModele::Stopping)
    {
        return Err(Probleme::new(Code::MoteurArreterAvantConfig).into());
    }
    let suivante = reglages_llm::normaliser(&Value::Object(corps))?;
    let _place = etat
        .file
        .prendre(
            Demande::new(Genre::ChargementModeleChat, &[(Lieu::ModeleChat, Acces::Seul)], false),
            Politique::SiLibre,
        )
        .await
        .map_err(|refus| refus_du_modele(refus, Code::MoteurArreterAvantConfig))?;
    reglages::ecrire(&etat.base, Cle::Config, &suivante.en_json()).await?;
    Ok(json(StatusCode::OK, &json!({ "config": suivante.en_json() })))
}

fn refus_du_modele(refus: Refus, occupe: Code) -> Probleme {
    match refus {
        Refus::Occupe { .. } | Refus::Annule => Probleme::new(occupe),
        Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
    }
}

async fn demarrer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    // Le modèle de chat démarré pendant une création : seulement sur d'autres cartes que la sienne, ce que le bloc
    // des cartes graphiques dira ; d'ici là, refusé comme avant.
    if occupe(&etat, &[Genre::Creation]) {
        return Err(Probleme::new(Code::MoteurGenerationGpu).into());
    }
    if occupe(&etat, &[Genre::ChoixFichier, Genre::ChargementModeleChat]) {
        return Err(Probleme::new(Code::MoteurChoixEnCours).into());
    }
    // Un modèle distant choisi ne prend rien de cette machine : il est prêt, llama.cpp n'est pas lancé
    // (`ChatModel.start` d'un modèle distant).
    if let Some(distant) = etat.distants.modele.statut(reponse_en_cours(&etat)) {
        return Ok(json(StatusCode::ACCEPTED, &distant));
    }
    // Le moteur des créations rend d'abord ce qu'il garde sur la carte entre deux créations : branché avec lui.
    let config = config(&etat).await?;
    etat.moteurs.chat.demarrer(Lancement::depuis(&config)).await?;
    // L'état du modèle de chat seul (`chat.status()`), sans la création ni le moteur des créations.
    Ok(json(StatusCode::ACCEPTED, &etat.moteurs.chat.etat()))
}

/// Pourquoi la mémoire ne peut pas être rendue maintenant (rien : elle peut l'être) ; jamais sous un travail.
fn memoire_tenue(etat: &Etat) -> Option<Code> {
    if occupe(etat, &[Genre::Creation]) {
        Some(Code::MemoireCreation)
    } else if reponse_en_cours(etat) {
        Some(Code::MemoireReponse)
    } else if occupe(etat, &[Genre::ExportBobine]) {
        Some(Code::MemoireBobine)
    } else if occupe(etat, &[Genre::ChargementModeleChat])
        || matches!(
            etat.moteurs.chat.etat_seul(),
            EtatModele::Loading | EtatModele::Stopping
        )
    {
        Some(Code::MemoireModeleChange)
    } else {
        None
    }
}

/// Ce que Moodix tient en mémoire et sur la carte, rendu (« Arrêter », « Libérer la mémoire ») : le modèle de chat
/// arrêté, les modèles que le moteur des créations garde entre deux créations, les moteurs de la dictée et de la
/// voix. Le moteur des créations lui-même reste démarré. Dit ce qui est parti. Ce qu'une création a laissé sur la
/// carte (`card`) : avec la création (étape 5), toujours faux d'ici là.
async fn rendre_la_memoire(etat: &Etat, arreter_le_chat: bool) -> Value {
    let mut chat = false;
    if arreter_le_chat {
        chat = matches!(etat.moteurs.chat.etat_seul(), EtatModele::Loading | EtatModele::Ready);
        etat.moteurs.chat.arreter().await;
    }
    let modeles = match etat.moteur_python.decharger().await {
        Ok(rendu) => {
            let plus = |cle: &str| {
                rendu
                    .get(cle)
                    .and_then(Value::as_f64)
                    .is_some_and(|valeur| valeur > 0.0)
            };
            plus("freedRamGiB") || plus("allocatedGiB")
        }
        Err(probleme) => {
            tracing::warn!("déchargement des modèles : {probleme}");
            false
        }
    };
    tokio::join!(etat.moteurs.dictee.decharger(), etat.moteurs.voix.decharger());
    json!({ "chat": chat, "card": false, "models": modeles, "dictation": true, "voice": true })
}

async fn arreter(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    if occupe(&etat, &[Genre::ChargementModeleChat]) {
        return Err(Probleme::new(Code::MoteurChangementModele).into());
    }
    if occupe(&etat, &[Genre::Creation]) {
        return Err(Probleme::new(Code::MoteurAnnulerGeneration).into());
    }
    rendre_la_memoire(&etat, true).await;
    Ok(json(StatusCode::OK, &statut(&etat)))
}

async fn liberer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    if let Some(code) = memoire_tenue(&etat) {
        return Err(Probleme::new(code).into());
    }
    let liberee = rendre_la_memoire(&etat, true).await;
    let mut reponse = match statut(&etat) {
        Value::Object(objet) => objet,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    reponse.insert("freed".into(), liberee);
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}

/// Un mode du Studio s'ouvre : le modèle de chat quitte la carte avant la première création, chargé ou en train de
/// charger. Jamais sous une réponse, une création ou un changement de modèle.
async fn studio_rend(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    let rendu = matches!(
        etat.moteurs.chat.etat_seul(),
        EtatModele::Ready | EtatModele::Loading | EtatModele::Stopping
    ) && !reponse_en_cours(&etat)
        && !occupe(&etat, &[Genre::Creation, Genre::ChargementModeleChat]);
    if rendu {
        etat.moteurs.chat.arreter().await;
    }
    Ok(json(
        StatusCode::OK,
        &json!({ "released": rendu, "status": statut(&etat) }),
    ))
}

// La dictée.

async fn dictee_etat(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.etat()))
}

/// Le corps brut d'une demande, au plus `max` octets (dit avant, puis compté en le lisant).
async fn octets(entetes: &HeaderMap, corps: Body, max: usize, trop: Probleme) -> Result<Vec<u8>, Probleme> {
    let annoncee: usize = entetes
        .get(header::CONTENT_LENGTH)
        .and_then(|valeur| valeur.to_str().ok())
        .and_then(|valeur| valeur.parse().ok())
        .unwrap_or(0);
    if annoncee > max {
        return Err(trop);
    }
    let mut lus = Vec::new();
    let mut corps = corps;
    while let Some(morceau) = corps.frame().await {
        let morceau = morceau.map_err(Probleme::interne)?;
        if let Some(donnees) = morceau.data_ref() {
            if lus.len() + donnees.len() > max {
                return Err(trop);
            }
            lus.extend_from_slice(donnees);
        }
    }
    Ok(lus)
}

fn application_occupee(etat: &Etat) -> bool {
    occupe(etat, &[Genre::Arret, Genre::MiseAJour, Genre::Relance]) || etat.arret.est_annulee()
}

/// Ce qui a été dit au micro, en WAV (PCM 16 bits, mono, 16 kHz, deux minutes au plus) : son texte. Le son n'est
/// gardé nulle part ; la page qui ferme la demande l'abandonne.
async fn dictee_ecrire(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    if application_occupee(&etat) {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let wav = octets(
        &entetes,
        corps,
        dictee::OCTETS_MAX,
        Probleme::new(Code::DicteeTropLongue),
    )
    .await?;
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.transcrire(wav).await?))
}

async fn dictee_telecharger(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    Ok(json(StatusCode::ACCEPTED, &etat.moteurs.dictee.telecharger()?))
}

async fn dictee_annuler(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    etat.moteurs.dictee.annuler();
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.etat()))
}

async fn dictee_retirer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.retirer().await?))
}

async fn dictee_reglages(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = Value::Object(corps::objet(&entetes, corps, corps::LIMITE).await?);
    let suivants = etat.moteurs.dictee.suivants(&corps);
    reglages::ecrire(&etat.base, Cle::Dictee, &suivants.en_json()).await?;
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.appliquer(suivants).await))
}

async fn dictee_chauffer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    etat.moteurs.dictee.chauffer();
    Ok(json(StatusCode::ACCEPTED, &json!({})))
}

// La voix.

async fn voix_etat(State(etat): State<Etat>) -> Resultat {
    let mut vue = match etat.moteurs.voix.etat() {
        Value::Object(objet) => objet,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    vue.insert("samples".into(), json!(etat.moteurs.voix.enregistrements()));
    Ok(json(StatusCode::OK, &Value::Object(vue)))
}

fn son_reponse(octets: Vec<u8>, type_mime: &'static str, secondes: Option<f64>) -> Response {
    let mut reponse = Response::new(Body::from(octets));
    reponse
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(type_mime));
    if let Some(secondes) = secondes
        && let Ok(valeur) = HeaderValue::from_str(&nombre_js(secondes))
    {
        reponse.headers_mut().insert("x-voice-seconds", valeur);
    }
    reponse
}

/// Un nombre comme `String(n)` l'écrit.
fn nombre_js(nombre: f64) -> String {
    if nombre.fract() == 0.0 && nombre.abs() < 1e15 {
        format!("{}", nombre as i64)
    } else {
        format!("{nombre}")
    }
}

async fn voix_ecouter(State(etat): State<Etat>, Chemin(echantillon): Chemin<String>) -> Resultat {
    // Comme avant : seul un identifiant de 36 signes est une route de la voix.
    if echantillon.len() != 36 || !echantillon.bytes().all(|o| o.is_ascii_hexdigit() || o == b'-') {
        return Err(Probleme::new(Code::RouteIntrouvable).into());
    }
    let (octets, type_mime) = etat.moteurs.voix.son_enregistre(&echantillon)?;
    Ok(son_reponse(octets, type_mime, None))
}

async fn voix_enregistrement(
    State(etat): State<Etat>,
    Query(question): Query<std::collections::HashMap<String, String>>,
    entetes: HeaderMap,
    corps: Body,
) -> Resultat {
    if application_occupee(&etat) {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let lus = octets(
        &entetes,
        corps,
        voix::OCTETS_ENREGISTREMENT,
        Probleme::new(Code::VoixEnregistrementLourd),
    )
    .await?;
    let nom = question.get("name").map_or("", String::as_str);
    let accord = question.get("consent").map(String::as_str) == Some("1");
    Ok(json(
        StatusCode::CREATED,
        &etat.moteurs.voix.ajouter(&lus, nom, accord)?,
    ))
}

/// Le projet qu'une demande nomme ; « Conversations » quand elle n'en nomme aucun ou un invalide.
fn projet_nomme(valeur: Option<&str>) -> String {
    let donne = valeur.filter(|valeur| !valeur.is_empty()).unwrap_or(projets::INBOX);
    projets::verifier_id(Some(&json!(donne))).unwrap_or_else(|_| projets::INBOX.to_string())
}

/// Garde un son comme une prise de la conversation (les Archives de son projet).
async fn garder(etat: &Etat, fiche: Value) -> Result<Map<String, Value>, Probleme> {
    let ecrite = moodix_store::preferences::garde_l_historique(&moodix_store::preferences::relire(
        reglages::lire(&etat.base, Cle::Preferences).await?.as_ref(),
    ));
    let session = etat.session.clone();
    let essai = fiche.clone();
    let mise = etat
        .base
        .faire(move |connexion| prises::mettre(connexion, &session, &essai, ecrite))
        .await;
    match mise {
        Ok(creation) => Ok(creation),
        // Le disque refuse l'historique : la prise reste pour la session.
        Err(probleme) if !ecrite => Err(probleme),
        Err(_) => {
            let session = etat.session.clone();
            etat.base
                .faire(move |connexion| prises::mettre(connexion, &session, &fiche, false))
                .await
        }
    }
}

/// Écrit un son neuf dans le dossier des sons, sous un nom de création.
fn ecrire_son(sorties: &Path, modele: &str, octets: &[u8]) -> Result<String, Probleme> {
    let dossier = sorties.join("son");
    std::fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    let nom = format!("{}.wav", moodix_store::medias::nom_de_creation(modele));
    use std::io::Write;
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dossier.join(&nom))
        .and_then(|mut fichier| fichier.write_all(octets))
        .map_err(Probleme::interne)?;
    Ok(nom)
}

/// Un WAV de l'ordinateur posé dans la case « Réplique » du Studio : une prise de son de sa conversation. Rien n'y
/// dit une voix de synthèse : c'est le fichier de l'utilisateur, nommé « Son importé ».
async fn voix_importer(
    State(etat): State<Etat>,
    Query(question): Query<std::collections::HashMap<String, String>>,
    entetes: HeaderMap,
    corps: Body,
) -> Resultat {
    if application_occupee(&etat) {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let conversation = question.get("conversationId").cloned().unwrap_or_default();
    if !voix::identifiant_valide(&conversation) {
        return Err(Probleme::new(Code::VoixSonConversationInvalide).into());
    }
    let lus = octets(&entetes, corps, voix::OCTETS_IMPORT, Probleme::new(Code::VoixSonLourd)).await?;
    if question.contains_key("project") {
        etat.session.nommer_projet(
            &conversation,
            &projet_nomme(question.get("project").map(String::as_str)),
        );
    }
    let (genre, secondes) = moodix_engines::son::son(&lus)?;
    if genre != moodix_engines::son::Genre::Wav {
        return Err(Probleme::new(Code::VoixRepliqueWav).into());
    }
    if secondes <= 0.0 {
        return Err(Probleme::new(Code::VoixSonVide).into());
    }
    let sorties = etat.dossiers.sorties.clone();
    let nom = tokio::task::spawn_blocking(move || ecrire_son(&sorties, "son importé", &lus))
        .await
        .map_err(Probleme::interne)??;
    let donne: String = question
        .get("name")
        .map(|nom| {
            let sans = if nom.to_ascii_lowercase().ends_with(".wav") {
                &nom[..nom.len() - 4]
            } else {
                nom.as_str()
            };
            reduit(sans, 120)
        })
        .unwrap_or_default();
    let fiche = json!({
        "mediaType": "audio",
        "provider": "native",
        "id": uuid::Uuid::new_v4().to_string(),
        "conversationId": conversation,
        "workflowId": "import-son",
        "workflowName": "Son importé",
        "prompt": if donne.is_empty() { "Son importé".to_string() } else { donne },
        "parameters": { "imported": true, "seconds": (secondes * 100.0).round() / 100.0 },
        "createdAt": moodix_store::instants::maintenant(),
        "outputs": [{ "source": { "filename": nom, "subfolder": "son", "type": "output" } }],
    });
    Ok(json(
        StatusCode::CREATED,
        &json!({ "record": garder(&etat, fiche).await? }),
    ))
}

/// Les espaces réduits à un seul, au plus `longueur` unités UTF-16.
fn reduit(texte: &str, longueur: usize) -> String {
    let net = texte.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut compte = 0;
    net.chars()
        .take_while(|caractere| {
            compte += caractere.len_utf16();
            compte <= longueur
        })
        .collect()
}

/// Une réplique dite : gardée comme une prise (par défaut), ou le WAV seul (`keep: false`, « Écouter »).
async fn voix_dire(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let garde = demande.get("keep") != Some(&Value::Bool(false));
    let conversation = demande
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if garde {
        if !voix::identifiant_valide(&conversation) {
            return Err(Probleme::new(Code::VoixConversationInvalide).into());
        }
        if let Some(projet) = demande.get("project") {
            etat.session
                .nommer_projet(&conversation, &projet_nomme(projet.as_str()));
        }
    }
    let mut choisie = demande.get("voice").and_then(voix::choisie);
    let mut personnage = demande
        .get("character")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    // Dite par un personnage de la Distribution : la voix de sa fiche, et son nom.
    if let Some(membre) = demande.get("member") {
        let trouve = match (demande.get("project").and_then(Value::as_str), membre.as_str()) {
            (Some(projet), Some(id)) => {
                let lus = moodix_store::distribution::lire(&etat.base, &projet_nomme(Some(projet))).await?;
                lus["members"]
                    .as_array()
                    .and_then(|membres| membres.iter().find(|membre| membre["id"] == id).cloned())
            }
            (Some(_) | None, _) => None,
        };
        let Some(trouve) = trouve else {
            return Err(Probleme::new(Code::VoixPersonnageParti).into());
        };
        let nom = trouve["name"].as_str().unwrap_or_default().to_string();
        choisie = trouve.get("voice").and_then(voix::choisie).or(choisie);
        if choisie.is_none() {
            return Err(Probleme::new(Code::VoixPersonnageSansVoix).avec("nom", nom).into());
        }
        personnage = nom;
    }
    // Une voix du modèle parle sa langue, sauf si la page en demande une ; un enregistrement, le français.
    let langue = match demande.get("language") {
        Some(Value::String(langue)) => langue.clone(),
        Some(_) | None => voix::langue_de(choisie.as_ref()),
    };
    let texte = demande.get("text").and_then(Value::as_str).unwrap_or_default();
    let dite = etat
        .moteurs
        .voix
        .dire(texte, &langue, demande.get("seed"), choisie.as_ref())
        .await?;
    if !garde {
        return Ok(son_reponse(dite.octets, "audio/wav", Some(dite.secondes)));
    }
    let modele = etat.moteurs.voix.modele();
    let sorties = etat.dossiers.sorties.clone();
    let octets = dite.octets.clone();
    let nom = tokio::task::spawn_blocking(move || ecrire_son(&sorties, modele.nom, &octets))
        .await
        .map_err(Probleme::interne)??;
    let mut parametres = Map::new();
    // Ce que le fichier dit de lui où qu'il aille : une voix de synthèse, et par quoi.
    parametres.insert(
        "synthetic_voice".into(),
        json!(format!(
            "Voix de synthèse faite par {} ({}) avec Moodix.",
            modele.nom, modele.auteur
        )),
    );
    parametres.insert("voice_model".into(), json!(modele.id));
    parametres.insert("voice".into(), dite.fiche.clone());
    let personnage = coupe(&personnage, 80);
    if !personnage.is_empty() {
        parametres.insert("character".into(), json!(personnage));
    }
    parametres.insert("language".into(), json!(dite.langue));
    parametres.insert("seed".into(), json!(dite.graine));
    if !dite.tiree {
        parametres.insert("seed_given".into(), json!(true));
    }
    parametres.insert("seconds".into(), json!(dite.secondes));
    parametres.insert("generation_time".into(), dite.temps.clone());
    let dit = texte.split_whitespace().collect::<Vec<_>>().join(" ");
    let fiche = json!({
        "mediaType": "audio",
        "provider": "native",
        "id": uuid::Uuid::new_v4().to_string(),
        "conversationId": conversation,
        "workflowId": format!("voice-{}", modele.id),
        "workflowName": format!("Voix · {}", modele.nom),
        "prompt": dit,
        "parameters": parametres,
        "createdAt": moodix_store::instants::maintenant(),
        "outputs": [{ "source": { "filename": nom, "subfolder": "son", "type": "output" } }],
    });
    Ok(json(StatusCode::OK, &json!({ "record": garder(&etat, fiche).await? })))
}

/// Le texte coupé sans toucher ses espaces (`trim().slice(0, n)`).
fn coupe(texte: &str, longueur: usize) -> String {
    let mut compte = 0;
    texte
        .trim()
        .chars()
        .take_while(|caractere| {
            compte += caractere.len_utf16();
            compte <= longueur
        })
        .collect()
}

async fn voix_telecharger(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    Ok(json(StatusCode::ACCEPTED, &etat.moteurs.voix.telecharger()))
}

async fn voix_annuler(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    etat.moteurs.voix.annuler();
    Ok(json(StatusCode::OK, &etat.moteurs.voix.etat()))
}

async fn voix_reglages(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = Value::Object(corps::objet(&entetes, corps, corps::LIMITE).await?);
    let suivants = etat.moteurs.voix.suivants(&corps);
    reglages::ecrire(&etat.base, Cle::Voix, &suivants.en_json()).await?;
    Ok(json(StatusCode::OK, &etat.moteurs.voix.appliquer(suivants).await))
}

/// Le dossier des modèles relu (celui des réglages de la génération), pour la dictée et la voix.
pub async fn relire_le_dossier_des_modeles(etat: &Etat) {
    match crate::routes::machine::dossier_des_modeles(etat).await {
        Ok(dossier) => *etat.moteurs.modeles.write().unwrap_or_else(PoisonError::into_inner) = dossier,
        Err(probleme) => tracing::warn!("dossier des modèles : {probleme}"),
    }
}

/// Au lancement : les réglages de la dictée et de la voix relus, le dossier des modèles lu, et l'état redit sur
/// le fil à chaque changement d'un moteur.
pub async fn au_lancement(etat: &Etat) {
    match reglages::lire(&etat.base, Cle::Dictee).await {
        Ok(lus) => etat.moteurs.dictee.charger(lus.as_ref()),
        Err(probleme) => tracing::warn!("réglages de la dictée : {probleme}"),
    }
    match reglages::lire(&etat.base, Cle::Voix).await {
        Ok(lus) => etat.moteurs.voix.charger(lus.as_ref()),
        Err(probleme) => tracing::warn!("réglages de la voix : {probleme}"),
    }
    relire_le_dossier_des_modeles(etat).await;
    let lui = etat.clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                () = lui.moteurs.change.notified() => {}
                () = lui.arret.annulee() => return,
            }
            crate::routes::systeme::dire_statut(&lui);
            // Au plus dix fois par seconde : un chargement dit sa progression chaque seconde, un journal bavard plus.
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    });
}
