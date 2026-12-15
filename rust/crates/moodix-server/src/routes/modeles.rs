//! Les modèles (étape 3, `moodix-models`) : « Vos LLM », les téléchargements des modèles et leurs licences.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.
//!
//! Ce que ces routes ne font pas encore : relancer le modèle de chat après un choix ou un retrait (les moteurs,
//! étape 4 : aucun ne tourne encore) et rendre le chat au modèle local après un choix (`chat.use(null)`, étape 6).
//! Le registre des fichiers est provisoire (`RegistreParNom`) jusqu'au catalogue (étape 5a).

use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use moodix_core::coffre::Coffre;
use moodix_core::file::{Acces, Demande, Genre, Lieu, Politique};
use moodix_core::{Code, Probleme};
use moodix_engines::reglages::ConfigLlm;
use moodix_models::bibliotheque::{self, Bibliotheque, Donnees, Llm};
use moodix_models::dossiers::{DossiersModeles, Racines};
use moodix_models::familles::{self, Familles};
use moodix_models::sources::{self, licences_par_workflow};
use moodix_models::telechargements::{DossierDe, RegistreFichiers, Telechargements};
use moodix_models::workflows::{self, Origine, Workflow};
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::inventaire::{Domaine::Modeles as Domaine, RouteConnue, get, post};
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/models", route_get(vue_des_llm))
        .route("/api/models/add", route_post(ajouter))
        .route("/api/models/locate", route_post(localiser))
        .route("/api/models/select", route_post(choisir))
        .route("/api/models/remove", route_post(retirer))
        .route("/api/downloads", route_get(telechargement))
        .route("/api/downloads/start", route_post(commencer))
        .route("/api/downloads/cancel", route_post(arreter))
        .route("/api/downloads/token", route_post(jeton))
        .route("/api/model-licenses", route_get(licences))
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/api/generation", Domaine, 3),
    post("/api/generation/assets", Domaine, 3),
    post("/api/generation/tokenizer", Domaine, 3),
    post("/api/generation/workflows", Domaine, 3),
    post("/api/generation/models/version", Domaine, 3),
    post("/api/generation/reset", Domaine, 3),
    post("/api/generation/unhide", Domaine, 3),
    get("/api/llm/advice", Domaine, 3),
    post("/api/llm/advice/download", Domaine, 3),
    post("/api/llm/advice/cancel", Domaine, 3),
    get("/api/llama", Domaine, 3),
    get("/api/llama/news", Domaine, 3),
    post("/api/llama/check", Domaine, 3),
    post("/api/llama/install", Domaine, 3),
    get("/api/capabilities", Domaine, 3),
    post("/api/capabilities/default", Domaine, 3),
    post("/api/capabilities/words", Domaine, 3),
];

/// Ce que le domaine des modèles tient pour toute la vie du serveur.
pub struct Modeles {
    pub familles: Arc<Familles>,
    /// Le dossier du moteur Python (`runner/`) : ses familles, ses workflows livrés, ses sources.
    pub moteur: PathBuf,
    /// Les dossiers des modèles, relus des réglages de la génération à chaque demande qui s'en sert.
    pub dossiers: Arc<RwLock<DossiersModeles>>,
    pub telechargements: Telechargements,
}

impl Modeles {
    /// Lit les familles et les sources du moteur à côté de la page (`<programme>/runner`).
    pub fn new(page: &Path, propre: PathBuf, coffre: Arc<dyn Coffre>) -> Self {
        let moteur = page
            .parent()
            .map_or_else(|| PathBuf::from("runner"), |dossier| dossier.join("runner"));
        let familles = Arc::new(familles::lire(&moteur.join("families")).unwrap_or_else(|erreur| {
            tracing::error!("familles illisibles : {erreur}");
            Familles::default()
        }));
        let catalogue = sources::lire_catalogue(&moteur.join("downloads.json"));
        let dossiers = Arc::new(RwLock::new(DossiersModeles {
            propre,
            racines: Racines::default(),
        }));
        let (lus, familles_lues) = (dossiers.clone(), familles.clone());
        let dossier_de: Arc<DossierDe> = Arc::new(move |famille: &str, role: &str| {
            let dossiers = lus.read().unwrap_or_else(std::sync::PoisonError::into_inner);
            dossiers.dossier_de(&familles_lues, famille, role)
        });
        let registre = Arc::new(RegistreParNom {
            dossiers: dossiers.clone(),
            familles: familles.clone(),
        });
        Modeles {
            telechargements: Telechargements::new(catalogue, registre, dossier_de, coffre),
            familles,
            moteur,
            dossiers,
        }
    }
}

/// Le registre provisoire : un fichier est là s'il est (fichier ou dossier) sous son nom dans un des dossiers de sa
/// sorte, sans casse. Le registre du catalogue (étape 5a, lib/generation-assets.mjs) le remplace.
struct RegistreParNom {
    dossiers: Arc<RwLock<DossiersModeles>>,
    familles: Arc<Familles>,
}

impl RegistreFichiers for RegistreParNom {
    fn absent(&self, famille: &str, role: &str, _asset: &str, fichier: &str) -> bool {
        let dossiers = self.dossiers.read().unwrap_or_else(std::sync::PoisonError::into_inner);
        let cherche = fichier.to_lowercase();
        !dossiers
            .dossiers_de(&self.familles, famille, role)
            .iter()
            .any(|dossier| {
                std::fs::read_dir(dossier).is_ok_and(|entrees| {
                    entrees
                        .filter_map(Result::ok)
                        .any(|entree| entree.file_name().to_string_lossy().to_lowercase() == cherche)
                })
            })
    }

    fn enregistrer(&self, _id: &str, _chemin: &Path, _role: &str, _famille: &str) -> Result<(), Probleme> {
        Ok(())
    }
}

async fn reglage(etat: &Etat, cle: Cle, defaut: impl FnOnce() -> Value) -> Result<Value, Probleme> {
    Ok(reglages::lire(&etat.base, cle).await?.unwrap_or_else(defaut))
}

async fn config(etat: &Etat) -> Result<Value, Probleme> {
    reglage(etat, Cle::Config, || {
        serde_json::to_value(ConfigLlm::default()).unwrap_or_default()
    })
    .await
}

/// Relit les dossiers des modèles des réglages de la génération ; rend le dossier des modèles.
async fn dossiers(etat: &Etat) -> Result<PathBuf, Probleme> {
    let generation = reglages::lire(&etat.base, Cle::Generation).await?;
    let mut dossiers = etat
        .modeles
        .dossiers
        .write()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    dossiers.racines = Racines::depuis_reglages(generation.as_ref());
    Ok(dossiers.dossier_des_modeles())
}

/// La bibliothèque de ce serveur : le dossier des modèles de Moodix, et `LLMs` de celui des réglages.
async fn la_bibliotheque(etat: &Etat) -> Result<Bibliotheque, Probleme> {
    let choisi = dossiers(etat).await?;
    Ok(Bibliotheque {
        dossier: etat.dossiers.modeles.clone(),
        autres: vec![choisi.join("LLMs")],
    })
}

async fn lire_donnees(etat: &Etat, bibliotheque: &Bibliotheque) -> Result<Donnees, Probleme> {
    bibliotheque.lire(reglages::lire(&etat.base, Cle::Modeles).await?.as_ref())
}

async fn ecrire_donnees(etat: &Etat, donnees: &Donnees) -> Result<(), Probleme> {
    reglages::ecrire(&etat.base, Cle::Modeles, &Bibliotheque::ecrire(donnees)).await
}

/// Ce que `/api/bootstrap` montre : les LLM enregistrés, et une phrase quand leur liste ne se lit pas.
pub async fn llm_enregistres(etat: &Etat) -> (Vec<Llm>, String) {
    let lus = match la_bibliotheque(etat).await {
        Ok(bibliotheque) => lire_donnees(etat, &bibliotheque).await,
        Err(erreur) => Err(erreur),
    };
    match lus {
        Ok(donnees) => (donnees.models, String::new()),
        Err(erreur) => {
            tracing::error!("Liste des modèles illisible : {erreur}");
            (
                Vec::new(),
                "La liste de vos modèles enregistrés est illisible (models.json) : elle n’est pas affichée, et son \
                 fichier est laissé tel quel."
                    .into(),
            )
        }
    }
}

/// Le nom montré du LLM que config.json fait tourner : celui de sa ligne, sinon le nom de son dossier.
pub fn nom_du_llm(liste: &[Llm], config: &Value) -> String {
    let lu = |cle: &str| config.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
    let (modele, projecteur) = (lu("modelPath"), lu("projectorPath"));
    liste
        .iter()
        .find(|llm| llm.model_path == modele && llm.projector_path == projecteur)
        .map_or_else(|| bibliotheque::nom_du_dossier(&modele), |llm| llm.name.clone())
}

/// La recherche lit les dossiers des modèles : hors du fil des demandes.
async fn chercher(
    bibliotheque: &Bibliotheque,
    donnees: &Donnees,
    familles: &Arc<Familles>,
) -> Result<bibliotheque::Trouves, Probleme> {
    let (bibliotheque, donnees, familles) = (bibliotheque.clone(), donnees.clone(), familles.clone());
    tokio::task::spawn_blocking(move || bibliotheque.chercher(&donnees, &familles))
        .await
        .map_err(Probleme::interne)
}

/// « Vos LLM » (Paramètres › Moodix AI) : les LLM enregistrés et trouvés, ce que chacun a de lui (sa mémoire et son
/// calcul) et ce que son fichier dit, et où ils sont cherchés (`home` d'abord, montré dans « Ajouter un LLM »).
async fn vue_des_llm(State(etat): State<Etat>) -> Resultat {
    let bibliotheque = la_bibliotheque(&etat).await?;
    let choisi = dossiers(&etat).await?;
    let config = config(&etat).await?;
    let donnees = lire_donnees(&etat, &bibliotheque).await?;
    let trouves = chercher(&bibliotheque, &donnees, &etat.modeles.familles).await?;
    let lu = |cle: &str| config.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
    let (modele, projecteur) = (lu("modelPath"), lu("projectorPath"));
    let mut tous: Vec<Llm> = donnees.models.clone();
    for llm in &trouves.detected {
        if !tous.iter().any(|autre| autre.id == llm.id) {
            tous.push(llm.clone());
        }
    }
    let actif = bibliotheque::identifiant(&modele, &projecteur);
    let mut ids: Vec<String> = Vec::new();
    for id in tous.iter().map(|llm| llm.id.clone()).chain([actif.clone()]) {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let mut chemins: Vec<(String, String)> = tous
        .iter()
        .map(|llm| (llm.id.clone(), llm.model_path.clone()))
        .collect();
    if !modele.is_empty() && !tous.iter().any(|llm| llm.model_path == modele) {
        chemins.push((actif.clone(), modele.clone()));
    }
    let faits = tokio::task::spawn_blocking(move || {
        chemins
            .into_iter()
            .map(|(id, chemin)| (id, json!(moodix_models::faits::faits(Path::new(&chemin)))))
            .collect::<Map<String, Value>>()
    })
    .await
    .map_err(Probleme::interne)?;
    let reglages: Map<String, Value> = ids
        .iter()
        .map(|id| (id.clone(), Bibliotheque::memoire(&donnees, id, &config)))
        .collect();
    let maison = choisi.join("LLMs");
    Ok(json(
        StatusCode::OK,
        &json!({
            "models": donnees.models,
            "detected": trouves.detected,
            "errors": trouves.errors,
            "settings": reglages,
            "active": if modele.is_empty() { String::new() } else { actif },
            "facts": faits,
            "folders": {
                "home": maison.to_string_lossy(),
                "there": maison.is_dir(),
                "searched": bibliotheque.dossiers().iter().map(|dossier| dossier.to_string_lossy().into_owned()).collect::<Vec<_>>(),
            },
        }),
    ))
}

/// Les changements de la liste : jamais pendant une réponse, une création ou un modèle qui charge.
async fn tenir_le_modele(etat: &Etat) -> Result<moodix_core::file::Place, Probleme> {
    let demande = Demande::new(
        Genre::ChargementModeleChat,
        &[(Lieu::ModeleChat, Acces::Seul), (Lieu::MoteurCreation, Acces::Partage)],
        false,
    );
    etat.file
        .prendre(demande, Politique::SiLibre)
        .await
        .map_err(|_| Probleme::new(Code::OperationEnCours))
}

async fn corps_objet(requete: Request) -> Result<Map<String, Value>, Probleme> {
    let (parties, corps) = requete.into_parts();
    corps::objet(&parties.headers, corps, corps::LIMITE).await
}

async fn ajouter(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_modele(&etat).await?;
    let bibliotheque = la_bibliotheque(&etat).await?;
    let mut donnees = lire_donnees(&etat, &bibliotheque).await?;
    let (profil, change) = bibliotheque.ajouter(&mut donnees, &entree)?;
    if change {
        ecrire_donnees(&etat, &donnees).await?;
    }
    Ok(json(
        StatusCode::OK,
        &json!({ "profile": profil, "models": donnees.models }),
    ))
}

/// « Un fichier .gguf » (Ajouter un LLM) : le LLM de la liste tout de suite, ou celui déjà là (`known`).
async fn localiser(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_modele(&etat).await?;
    let bibliotheque = la_bibliotheque(&etat).await?;
    let mut donnees = lire_donnees(&etat, &bibliotheque).await?;
    let chemin = entree.get("path").cloned().unwrap_or(Value::Null);
    let familles = etat.modeles.familles.clone();
    let (bibliotheque_lue, mut lues) = (bibliotheque.clone(), donnees.clone());
    let (profil, connu, change) = tokio::task::spawn_blocking(move || -> Result<_, Probleme> {
        let resultat = bibliotheque_lue.localiser(&mut lues, &chemin, &familles)?;
        Ok((resultat, lues))
    })
    .await
    .map_err(Probleme::interne)?
    .map(|(resultat, lues)| {
        donnees = lues;
        resultat
    })?;
    if change {
        ecrire_donnees(&etat, &donnees).await?;
    }
    Ok(json(
        StatusCode::OK,
        &json!({ "profile": profil, "known": connu, "models": donnees.models }),
    ))
}

fn meme_paire(llm: &Llm, config: &Value) -> bool {
    let lu = |cle: &str| config.get(cle).and_then(Value::as_str).unwrap_or_default();
    llm.model_path == lu("modelPath") && llm.projector_path == lu("projectorPath")
}

/// Retire un LLM. Celui que config.json fait tourner : ses chemins sont vidés d'abord (rétablis si le retrait
/// échoue) ; une installation d'avant le premier lancement n'est alors pas prise pour un premier lancement.
async fn retirer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_modele(&etat).await?;
    let id = entree.get("id").cloned().unwrap_or(Value::Null);
    let bibliotheque = la_bibliotheque(&etat).await?;
    let mut donnees = lire_donnees(&etat, &bibliotheque).await?;
    let familles = etat.modeles.familles.clone();
    let avant = config(&etat).await?;
    let candidat = match donnees.models.iter().find(|llm| Some(llm.id.as_str()) == id.as_str()) {
        Some(llm) => Some(llm.clone()),
        None => chercher(&bibliotheque, &donnees, &familles)
            .await?
            .detected
            .into_iter()
            .find(|llm| Some(llm.id.as_str()) == id.as_str()),
    };
    let actif = candidat.as_ref().is_some_and(|llm| meme_paire(llm, &avant));
    let mut config = avant.clone();
    if actif {
        let preferences = reglage(&etat, Cle::Preferences, || json!({ "saveHistory": true })).await?;
        let moteur = avant.get("enginePath").and_then(Value::as_str).unwrap_or_default();
        if preferences.get("setup").is_none_or(|setup| !vrai_js(setup)) && !moteur.is_empty() {
            let mut suivantes = preferences.as_object().cloned().unwrap_or_default();
            suivantes.insert("setup".into(), json!("done"));
            reglages::ecrire(&etat.base, Cle::Preferences, &Value::Object(suivantes)).await?;
        }
        if let Value::Object(objet) = &mut config {
            objet.insert("modelPath".into(), json!(""));
            objet.insert("projectorPath".into(), json!(""));
        }
        reglages::ecrire(&etat.base, Cle::Config, &config).await?;
    }
    let (bibliotheque_lue, mut lues, familles_lues) = (bibliotheque.clone(), donnees.clone(), familles.clone());
    let retire =
        tokio::task::spawn_blocking(move || bibliotheque_lue.retirer(&mut lues, &id, &familles_lues).map(|_| lues))
            .await
            .map_err(Probleme::interne)?;
    match retire {
        Ok(lues) => donnees = lues,
        Err(erreur) => {
            if actif {
                reglages::ecrire(&etat.base, Cle::Config, &avant).await?;
            }
            return Err(erreur.into());
        }
    }
    ecrire_donnees(&etat, &donnees).await?;
    let trouves = chercher(&bibliotheque, &donnees, &familles).await?;
    Ok(json(
        StatusCode::OK,
        &json!({
            "models": donnees.models,
            "detected": trouves.detected,
            "errors": trouves.errors,
            "config": config,
            "modelName": nom_du_llm(&donnees.models, &config),
            "status": crate::routes::systeme::statut(&etat),
        }),
    ))
}

fn vrai_js(valeur: &Value) -> bool {
    match valeur {
        Value::Null => false,
        Value::Bool(vrai) => *vrai,
        Value::Number(nombre) => nombre.as_f64().is_some_and(|n| n != 0.0),
        Value::String(texte) => !texte.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// Le LLM local choisi : config.json prend ses chemins et sa mémoire (celle d'avant pour un LLM jamais réglé).
async fn choisir(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_modele(&etat).await?;
    let bibliotheque = la_bibliotheque(&etat).await?;
    let donnees = lire_donnees(&etat, &bibliotheque).await?;
    let choisi = Bibliotheque::obtenir(&donnees, entree.get("id").unwrap_or(&Value::Null))?;
    let config = config(&etat).await?;
    let mut suivante = config.as_object().cloned().unwrap_or_default();
    suivante.insert("modelPath".into(), json!(choisi.model_path));
    suivante.insert("projectorPath".into(), json!(choisi.projector_path));
    if let Value::Object(memoire) = Bibliotheque::memoire(&donnees, &choisi.id, &config) {
        suivante.extend(memoire);
    }
    let suivante = Value::Object(suivante);
    if serde_json::to_string(&suivante).ok() == serde_json::to_string(&config).ok() {
        return Ok(json(
            StatusCode::OK,
            &json!({ "config": config, "modelName": choisi.name, "status": crate::routes::systeme::statut(&etat) }),
        ));
    }
    reglages::ecrire(&etat.base, Cle::Config, &suivante).await?;
    Ok(json(
        StatusCode::OK,
        &json!({
            "config": suivante,
            "modelName": choisi.name,
            "status": crate::routes::systeme::statut(&etat),
            "warning": "",
        }),
    ))
}

fn coffre_bloquant<T: Send + 'static>(
    etat: &Etat,
    faire: impl FnOnce(&Telechargements) -> Result<T, Probleme> + Send + 'static,
) -> impl Future<Output = Result<T, Probleme>> {
    let etat = etat.clone();
    async move {
        tokio::task::spawn_blocking(move || faire(&etat.modeles.telechargements))
            .await
            .map_err(Probleme::interne)?
    }
}

/// Le téléchargement en cours, et si un jeton Hugging Face est gardé (jamais le jeton lui-même).
async fn telechargement(State(etat): State<Etat>) -> Resultat {
    let a_un_jeton = coffre_bloquant(&etat, Telechargements::a_un_jeton).await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "job": etat.modeles.telechargements.etat(), "hasToken": a_un_jeton }),
    ))
}

/// Les workflows tels qu'ils sont écrits : ceux de l'utilisateur, puis ceux que Moodix livre.
fn definitions(etat: &Etat) -> Result<Vec<(Origine, Workflow)>, Probleme> {
    let lues = workflows::definitions(
        &etat.modeles.moteur.join("workflows"),
        &etat.dossiers.workflows,
        &etat.modeles.familles,
    )?;
    for ecarte in &lues.ecartes {
        tracing::warn!("{ecarte}");
    }
    Ok(lues.liste)
}

/// Les fichiers d'un modèle livré : téléchargés en arrière-plan, suivis par `GET /api/downloads`. `accepted` : les
/// licences à conditions de ces fichiers ont été montrées, lues et confirmées.
async fn commencer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    if etat.arret.est_annulee() {
        return Err(Probleme::new(Code::ApplicationFermeture).into());
    }
    dossiers(&etat).await?;
    let id = entree.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    let lues = {
        let etat = etat.clone();
        tokio::task::spawn_blocking(move || definitions(&etat))
            .await
            .map_err(Probleme::interne)??
    };
    let (origine, workflow) = lues
        .into_iter()
        .find(|(_, workflow)| workflow.id == id)
        .ok_or_else(|| Probleme::new(Code::TelechargementModeleIntrouvable))?;
    let accepte = entree.get("accepted") == Some(&Value::Bool(true));
    let livre = !matches!(origine, Origine::Utilisateur);
    let etat_tache = etat
        .modeles
        .telechargements
        .commencer(&workflow, livre, accepte)
        .await?;
    Ok(json(StatusCode::OK, &etat_tache))
}

async fn arreter(State(etat): State<Etat>) -> Resultat {
    etat.modeles.telechargements.arreter();
    Ok(json(StatusCode::OK, &etat.modeles.telechargements.etat()))
}

/// Le jeton Hugging Face, gardé dans le coffre du système ; vide, il est retiré.
async fn jeton(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let valeur = entree.get("token").cloned().unwrap_or(Value::Null);
    let garde = coffre_bloquant(&etat, move |telechargements| telechargements.garder_jeton(&valeur)).await?;
    Ok(json(StatusCode::OK, &json!({ "hasToken": garde })))
}

/// La licence de chaque modèle, ses fichiers là ou non : la ligne « Licence » de sa page dans les Paramètres.
async fn licences(State(etat): State<Etat>) -> Resultat {
    let lues = {
        let etat = etat.clone();
        tokio::task::spawn_blocking(move || definitions(&etat))
            .await
            .map_err(Probleme::interne)??
    };
    let workflows: Vec<&Workflow> = lues.iter().map(|(_, workflow)| workflow).collect();
    let licences = licences_par_workflow(&workflows, etat.modeles.telechargements.catalogue());
    Ok(json(StatusCode::OK, &licences))
}
