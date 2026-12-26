//! Les modèles (étape 3, `axolithe-models`) : « Vos LLM », les téléchargements des modèles et leurs licences ; la page
//! Modèles ; la table des usages : `capacites.rs`. llama.cpp et le LLM conseillé : `llama.rs`.
//!
//! Ce que ces routes ne font pas encore : relancer le modèle de chat après un choix ou un retrait (les moteurs,
//! étape 4 : aucun ne tourne encore).

use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use axolithe_core::coffre::Coffre;
use axolithe_core::file::{Acces, Demande, Genre, Lieu, Politique};
use axolithe_core::{Code, Probleme};
use axolithe_engines::llama::Raison;
use axolithe_models::bibliotheque::{self, Bibliotheque, Donnees, Llm};
use axolithe_models::dossiers::{DossiersModeles, Racines};
use axolithe_models::familles::Familles;
use axolithe_models::sources::{self, licences_par_workflow};
use axolithe_models::telechargements::{AbsentPour, DossierDe, Telechargements};
use axolithe_models::workflows::{self, Origine, Workflow};
use axolithe_store::reglages::{self, Cle};
use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::distants::tenir_le_chat;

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
    /// Les familles, les dossiers et le registre du catalogue ; les sources du moteur à côté de la page
    /// (`<programme>/runner`). Un modèle dont les fichiers arrivent fait démarrer le moteur Python pour lui.
    pub fn new(
        catalogue: &crate::routes::catalogue::CatalogueServeur,
        coffre: Arc<dyn Coffre>,
        moteur_python: &axolithe_engines::python::MoteurPython,
    ) -> Self {
        let sources = sources::lire_catalogue(&catalogue.moteur.join("downloads.json"));
        let (lus, familles_lues) = (catalogue.dossiers.clone(), catalogue.familles.clone());
        let dossier_de: Arc<DossierDe> = Arc::new(move |famille: &str, role: &str| {
            let dossiers = lus.read().unwrap_or_else(std::sync::PoisonError::into_inner);
            dossiers.dossier_de(&familles_lues, famille, role)
        });
        let choisis = catalogue.dossiers.clone();
        let absent: Arc<AbsentPour> = Arc::new(move |cible: &Path| {
            let dossiers = choisis.read().unwrap_or_else(std::sync::PoisonError::into_inner);
            dossiers.absent_pour(cible)
        });
        let moteur = moteur_python.clone();
        let fin: Arc<dyn Fn() + Send + Sync> =
            Arc::new(move || crate::routes::catalogue::apres_un_telechargement(&moteur));
        Modeles {
            telechargements: Telechargements::new(sources, catalogue.registre_des_fichiers(), dossier_de, coffre)
                .avec_fin(fin)
                .avec_dossiers_choisis(absent)
                .avec_moteur(Arc::new(MoteurAPreparer(moteur_python.clone()))),
            familles: catalogue.familles.clone(),
            moteur: catalogue.moteur.clone(),
            dossiers: catalogue.dossiers.clone(),
        }
    }
}

async fn config(etat: &Etat) -> Result<Value, Probleme> {
    Ok(crate::routes::moteurs::config(etat).await?.en_json())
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

/// La bibliothèque de ce serveur : le dossier des modèles d'Axolithe, et `LLMs` de celui des réglages.
async fn la_bibliotheque(etat: &Etat) -> Result<Bibliotheque, Probleme> {
    let choisi = dossiers(etat).await?;
    Ok(Bibliotheque {
        dossier: etat.dossiers.modeles.clone(),
        autres: vec![choisi.join("LLMs")],
    })
}

async fn lire_donnees(etat: &Etat, bibliotheque: &Bibliotheque) -> Result<Donnees, Probleme> {
    let mut donnees = bibliotheque.lire(reglages::lire(&etat.base, Cle::Modeles).await?.as_ref())?;
    let config = super::moteurs::config(etat).await?;
    donnees.en_usage = (config.model_path, config.projector_path);
    Ok(donnees)
}

async fn ecrire_donnees(etat: &Etat, donnees: &Donnees) -> Result<(), Probleme> {
    reglages::ecrire(&etat.base, Cle::Modeles, &Bibliotheque::ecrire(donnees)).await
}

/// Au lancement : l'ancien défaut de la sortie maximale (4 096) devient automatique pour les LLM jamais réglés.
pub(crate) async fn sortie_d_origine(etat: &Etat) -> Result<(), Probleme> {
    let Some(mut config) = reglages::lire(&etat.base, Cle::Config).await? else {
        return Ok(());
    };
    let mut donnees = lire_donnees(etat, &la_bibliotheque(etat).await?).await?;
    let (bibliotheque, reglage) = axolithe_models::bibliotheque::origine::sortie_automatique(&mut donnees, &mut config);
    if bibliotheque {
        ecrire_donnees(etat, &donnees).await?;
    }
    if reglage {
        reglages::ecrire(&etat.base, Cle::Config, &config).await?;
    }
    Ok(())
}

/// Les valeurs à eux des LLM donnés (`models.remember` de `/api/settings`), `config` étant config.json d'avant.
pub(crate) async fn retenir_les_llm(etat: &Etat, entrees: &Value, config: &Value) -> Result<(), Probleme> {
    let bibliotheque = la_bibliotheque(etat).await?;
    let mut donnees = lire_donnees(etat, &bibliotheque).await?;
    let (change, _) = Bibliotheque::retenir(&mut donnees, entrees, config)?;
    if change {
        ecrire_donnees(etat, &donnees).await?;
    }
    Ok(())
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

/// Le nom montré du LLM que config.json fait tourner (`bibliotheque::nom_en_usage`).
pub fn nom_du_llm(liste: &[Llm], config: &Value) -> String {
    let lu = |cle: &str| config.get(cle).and_then(Value::as_str).unwrap_or_default();
    bibliotheque::nom_en_usage(liste, lu("modelPath"), lu("projectorPath"))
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

/// « Vos LLM » (Paramètres › Axolithe) : les LLM enregistrés et trouvés, ce que chacun a de lui (sa mémoire et son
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
    let mut faits = tokio::task::spawn_blocking(move || {
        chemins
            .into_iter()
            .map(|(id, chemin)| (id, json!(axolithe_models::faits::faits(Path::new(&chemin)))))
            .collect::<Map<String, Value>>()
    })
    .await
    .map_err(Probleme::interne)?;
    // Ouvert, un modèle qui prend le tirage de son fichier dit celle qui part vraiment.
    if let Some(temperature) = etat.moteurs.chat.temperature_du_fichier(&modele)
        && let Some(Value::Object(siens)) = faits.get_mut(&actif)
    {
        siens.insert("temperature".into(), json!(temperature));
    }
    let reglages: Map<String, Value> = ids
        .iter()
        .map(|id| (id.clone(), Bibliotheque::memoire(&donnees, id, &config)))
        .collect();
    // Les cartes qui suffisent au LLM en usage : la page montre d'après elles ce qu'« Automatique » prend.
    let cartes = etat
        .moteurs
        .cartes
        .suffisants(super::moteurs::config(&etat).await?)
        .await;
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
            "cards": cartes,
            "folders": {
                "home": maison.to_string_lossy(),
                "there": maison.is_dir(),
                "searched": bibliotheque.dossiers().iter().map(|dossier| dossier.to_string_lossy().into_owned()).collect::<Vec<_>>(),
            },
        }),
    ))
}

/// Les changements de la liste : jamais pendant une réponse, une création ou un modèle qui charge.
async fn tenir_le_modele(etat: &Etat) -> Result<axolithe_core::file::Place, Probleme> {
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

/// Deux façons d'écrire le même chemin (`F:/a.gguf` et `F:\a.gguf`, et sous Windows les majuscules) : un seul fichier.
fn meme_chemin(un: &str, autre: &str) -> bool {
    let entier = |chemin: &str| {
        let absolu =
            std::path::absolute(chemin).map_or_else(|_| chemin.to_string(), |a| a.to_string_lossy().into_owned());
        if cfg!(windows) { absolu.to_lowercase() } else { absolu }
    };
    un == autre || (!un.is_empty() && !autre.is_empty() && entier(un) == entier(autre))
}

fn meme_paire(modele: &str, projecteur: &str, config: &Value) -> bool {
    let lu = |cle: &str| config.get(cle).and_then(Value::as_str).unwrap_or_default();
    meme_chemin(modele, lu("modelPath")) && meme_chemin(projecteur, lu("projectorPath"))
}

/// Retire un LLM. Celui que config.json fait tourner : ses chemins sont vidés d'abord (rétablis si le retrait
/// échoue).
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
    let actif = candidat
        .as_ref()
        .is_some_and(|llm| meme_paire(&llm.model_path, &llm.projector_path, &avant));
    let mut config = avant.clone();
    if actif {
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
    // Celui qui tourne quitte la carte avec sa ligne : la question de la page l'a dit.
    if actif {
        etat.moteurs.chat.arreter().await;
    }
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

/// Le LLM local choisi : config.json prend ses chemins et sa mémoire (celle d'avant pour un LLM jamais réglé). Un autre
/// LLM qui tournait quitte la carte, comme quand un modèle distant est choisi : le choisi part au prochain message
/// (jusqu'ici, l'ancien restait chargé et répondait encore). `chat` : il reprend aussi le chat au modèle distant qui répond,
/// les deux ou rien.
async fn choisir(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let reprend = entree.get("chat") == Some(&Value::Bool(true));
    let _tenu = if reprend {
        (Some(tenir_le_chat(&etat, Code::OperationEnCours).await?), None)
    } else {
        (None, Some(tenir_le_modele(&etat).await?))
    };
    let bibliotheque = la_bibliotheque(&etat).await?;
    let donnees = lire_donnees(&etat, &bibliotheque).await?;
    let choisi = Bibliotheque::obtenir(&donnees, entree.get("id").unwrap_or(&Value::Null))?;
    let config = config(&etat).await?;
    let suivante = Bibliotheque::config_choisie(&donnees, &choisi, &config);
    let change = serde_json::to_string(&suivante).ok() != serde_json::to_string(&config).ok();
    if change {
        reglages::ecrire(&etat.base, Cle::Config, &suivante).await?;
    }
    if reprend && let Err(probleme) = etat.distants.modele.utiliser(None).await {
        if change {
            reglages::ecrire(&etat.base, Cle::Config, &config).await?;
        }
        return Err(probleme.into());
    }
    if !change {
        return Ok(json(
            StatusCode::OK,
            &json!({ "config": config, "modelName": choisi.name, "status": crate::routes::systeme::statut(&etat) }),
        ));
    }
    let lu = |cle: &str| suivante.get(cle).and_then(Value::as_str).unwrap_or_default();
    if !meme_paire(lu("modelPath"), lu("projectorPath"), &config) {
        etat.moteurs.chat.arreter_pour(Raison::AutreModele).await;
    }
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

/// Les workflows tels qu'ils sont écrits : ceux de l'utilisateur, puis ceux qu'Axolithe livre.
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
    // Le workflow tel que le catalogue le liste, ou une version d'un modèle seule, de sa ligne dans « Modèles ».
    let listes = crate::routes::catalogue::liste_actuelle(&etat).await?;
    let liste = listes
        .into_iter()
        .find(|workflow| workflow.get("id").and_then(Value::as_str) == Some(id.as_str()));
    let (workflow, livre) = match liste {
        Some(liste) => {
            let livre = liste.get("builtin") == Some(&Value::Bool(true));
            let lu: Workflow = serde_json::from_value(liste).map_err(Probleme::interne)?;
            (lu, livre)
        }
        None => (
            crate::routes::catalogue::version_a_telecharger(&etat, &id)
                .await?
                .ok_or_else(|| Probleme::new(Code::TelechargementModeleIntrouvable))?,
            true,
        ),
    };
    let accepte = entree.get("accepted") == Some(&Value::Bool(true));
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

/// Le moteur des créations d'une installation neuve, vu des téléchargements : préparé par le « Télécharger » du
/// premier modèle (le choix de l'utilisateur du 27/11, « d'un seul clic »), à la suite de ses fichiers.
struct MoteurAPreparer(axolithe_engines::python::MoteurPython);

impl axolithe_models::telechargements::PreparationDuMoteur for MoteurAPreparer {
    fn octets(&self) -> u64 {
        axolithe_engines::python::environnement::octets_a_telecharger(
            axolithe_engines::python::environnement::Systeme::courant().os,
        )
    }

    fn place(&self) -> (std::path::PathBuf, u64) {
        let os = axolithe_engines::python::environnement::Systeme::courant().os;
        (
            self.0.environnement().dossier().to_path_buf(),
            axolithe_engines::python::environnement::place_prise(os),
        )
    }

    fn a_preparer(&self) -> bool {
        self.octets() > 0 && self.0.pas_encore_prepare()
    }

    fn preparer(
        &self,
        annulation: axolithe_core::Annulation,
    ) -> axolithe_models::telechargements::Futur<Result<(), Probleme>> {
        let moteur = self.0.clone();
        Box::pin(async move {
            let reglages = moteur.reglages_actuels();
            let travail = async {
                if reglages.active {
                    moteur.demarrer().await.map(|_| ())
                } else {
                    moteur.environnement().assurer(reglages.prechauffage).await.map(|_| ())
                }
            };
            tokio::select! {
                fait = travail => fait,
                () = annulation.annulee() => {
                    moteur.environnement().annuler().await;
                    Err(Probleme::new(Code::OperationAnnulee))
                }
            }
        })
    }

    fn ce_qu_il_fait(&self) -> String {
        if self.0.environnement().statut().state == axolithe_engines::python::environnement::EtatPreparation::Installing
        {
            "Préparation du moteur".into()
        } else {
            "Démarrage du moteur".into()
        }
    }
}
