//! Le catalogue des workflows, le registre des fichiers des modèles et les versions des modèles (axolithe-models :
//! `workflows`, `registre`, `versions`), et ce que la génération en dit (lib/generation-service.mjs : `snapshot`,
//! `models`, `useVersion`, `resetWorkflow`, `versionWorkflow`, `save`, `syncCapabilities`) : `/api/generation*` et
//! les réglages gardés par le Studio (axolithe-create).
//!
//! Le catalogue lit et écrit des fichiers : chaque demande se fait hors du fil des demandes (`spawn_blocking`).

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError, RwLock};

use axolithe_core::chemins::Dossiers;
use axolithe_core::file::Genre;
use axolithe_core::{Code, Probleme};
use axolithe_create::{prereglages, reglages as reglages_generation};
use axolithe_engines::python::etat::EtatMoteur;
use axolithe_models::dossiers::{DossiersModeles, Racines};
use axolithe_models::familles::{self, Familles};
use axolithe_models::registre::{Lieux, Livres, Registre, d_un_regard, fichiers_livres};
use axolithe_models::versions::{Choix, VersionsDesModeles, avec_reglages, avec_version};
use axolithe_models::workflows::Workflow;
use axolithe_models::workflows::catalogue::{Capacites, Catalogue, Enregistrement, Etat as EtatWorkflows, Versions};
use axolithe_models::workflows::travail::DemandeFichier;
use axolithe_store::Base;
use axolithe_store::reglages::{self, Cle};
use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/generation", route_get(etat_de_la_generation))
        .route("/api/generation/assets", route_post(enregistrer_fichier))
        .route("/api/generation/tokenizer", route_post(tokenizer))
        .route("/api/generation/workflows", route_post(enregistrer_workflow))
        .route("/api/generation/models/version", route_post(changer_de_version))
        .route("/api/generation/reset", route_post(retablir))
        .route("/api/generation/unhide", route_post(montrer_caches))
        .route("/api/generation/test", route_post(essayer))
        .route("/api/studio/preset", route_post(prereglage))
}

/// Où le registre cherche (`roots`, `folder`) : les dossiers des réglages de la génération, ceux de la bibliothèque.
struct LieuxDesReglages {
    dossiers: Arc<RwLock<DossiersModeles>>,
    familles: Arc<Familles>,
    /// Les dernières racines, et pour quels réglages : lister les modèles les redemande une centaine de fois.
    racines: Mutex<Option<(DossiersModeles, Vec<PathBuf>)>>,
}

impl LieuxDesReglages {
    fn lus(&self) -> DossiersModeles {
        self.dossiers.read().unwrap_or_else(PoisonError::into_inner).clone()
    }
}

impl Lieux for LieuxDesReglages {
    fn racines(&self) -> Vec<PathBuf> {
        let lus = self.lus();
        let mut gardees = self.racines.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((pour, racines)) = &*gardees
            && *pour == lus
        {
            return racines.clone();
        }
        let racines = lus.racines_de_recherche(&self.familles);
        *gardees = Some((lus, racines.clone()));
        racines
    }

    fn dossiers(&self, famille: &str, sorte: &str) -> Vec<PathBuf> {
        self.lus().dossiers_de(&self.familles, famille, sorte)
    }
}

/// Le catalogue de ce serveur, assemblé au lancement.
pub struct CatalogueServeur {
    pub familles: Arc<Familles>,
    /// Les dossiers des modèles, relus des réglages de la génération à chaque demande (partagés avec la bibliothèque).
    pub dossiers: Arc<RwLock<DossiersModeles>>,
    pub registre: Arc<Registre>,
    pub versions: Arc<VersionsDesModeles>,
    /// `runner/` du programme (familles, workflows livrés, sources des téléchargements), à côté de sa page.
    pub moteur: PathBuf,
    catalogue: Catalogue,
    /// Ce qui s'est mal passé au lancement, dit par `/api/generation` (`warning`).
    avertissement: Mutex<String>,
}

fn ecrivain(base: &Base, cle: Cle) -> axolithe_models::registre::Ecrivain {
    let base = base.clone();
    Box::new(move |valeur: &Value| reglages::ecrire_dans(&base.tenir(), cle, Some(valeur)))
}

impl CatalogueServeur {
    /// Lit les familles, le registre et les versions gardés ; les copies de workflows livrés laissées par d'anciennes
    /// versions sont reprises une fois (`adoptShipped`).
    pub async fn construire(dossiers: &Dossiers, base: &Base) -> Self {
        let moteur = dossiers
            .page
            .parent()
            .map_or_else(|| PathBuf::from("runner"), |dossier| dossier.join("runner"));
        let familles = Arc::new(familles::lire(&moteur.join("families")).unwrap_or_else(|erreur| {
            tracing::error!("familles illisibles : {erreur}");
            Familles::default()
        }));
        let lire = |cle| async move { reglages::lire(base, cle).await.ok().flatten() };
        let generation = lire(Cle::Generation).await;
        let modeles = Arc::new(RwLock::new(DossiersModeles {
            propre: dossiers.modeles.clone(),
            // Sur le disque des données, un dossier refait n'envoie rien ailleurs.
            propre_choisi: dossiers.modeles.components().next() != dossiers.donnees.components().next(),
            racines: Racines::depuis_reglages(generation.as_ref()),
        }));
        let (livres, sources) = (moteur.join("workflows"), moteur.join("downloads.json"));
        let registre = Arc::new(Registre::new(
            familles.clone(),
            Box::new(LieuxDesReglages {
                dossiers: modeles.clone(),
                familles: familles.clone(),
                racines: Mutex::new(None),
            }),
            Box::new(move || fichiers_livres(&livres, &sources)),
            lire(Cle::FichiersGeneration).await.as_ref(),
            ecrivain(base, Cle::FichiersGeneration),
        ));
        for avertissement in registre.avertissements() {
            tracing::warn!("Fichiers des modèles : {avertissement}");
        }
        let versions = Arc::new(VersionsDesModeles::new(
            familles.clone(),
            registre.clone(),
            lire(Cle::VersionsModeles).await.as_ref(),
            ecrivain(base, Cle::VersionsModeles),
        ));
        let catalogue = Catalogue::new(&dossiers.workflows, Some(&moteur.join("workflows")));
        let mut avertissement = String::new();
        if generation
            .as_ref()
            .is_some_and(|g| reglages_generation::verifier(g).is_err())
        {
            avertissement = Probleme::new(Code::ConfigurationGenerationIllisible).texte();
        }
        let garde = lire(Cle::EtatWorkflows).await;
        let historique = moteur.join("workflow-history.json");
        match catalogue.adopter_livres(&familles, garde.as_ref(), Some(&historique)) {
            Ok(adoption) => {
                if let Some(etat) = adoption.etat
                    && let Err(erreur) = reglages::ecrire(base, Cle::EtatWorkflows, &etat.en_valeur()).await
                {
                    tracing::warn!("état des workflows : {erreur}");
                }
            }
            Err(erreur) => {
                avertissement = Probleme::new(Code::WorkflowsLivresNonVerifies)
                    .avec("raison", erreur.texte())
                    .texte();
            }
        }
        CatalogueServeur {
            familles,
            dossiers: modeles,
            registre,
            versions,
            moteur,
            catalogue,
            avertissement: Mutex::new(avertissement),
        }
    }

    fn avertissement(&self) -> String {
        self.avertissement
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// Le registre, vu par les téléchargements.
    pub fn registre_des_fichiers(&self) -> Arc<dyn axolithe_models::telechargements::RegistreFichiers> {
        self.registre.clone()
    }

    fn versions(&self) -> Option<&dyn Versions> {
        Some(self.versions.as_ref())
    }

    /// Le workflow `id` vérifié, ses versions appliquées (`catalog.read`).
    pub fn lire_workflow(&self, id: &str, garde: Option<&Value>) -> Result<Workflow, Probleme> {
        let etat = EtatWorkflows::lire(garde, false)?;
        self.catalogue.lire(id, &self.familles, &etat, self.versions())
    }

    /// Le travail que le moteur recevra pour ce workflow et ces arguments (`catalog.prepare`).
    pub fn preparer(
        &self,
        lu: Workflow,
        arguments: &Value,
        options: &axolithe_models::workflows::travail::Options,
    ) -> Result<Value, Probleme> {
        Catalogue::preparer(lu, arguments, self.registre.as_ref(), options, &self.familles).map(|(_, travail)| travail)
    }

    pub(super) fn livre(&self, id: &str) -> Option<Workflow> {
        self.catalogue.livre(id, &self.familles).ok().flatten()
    }
}

/// Les dossiers des réglages de la génération, tels qu'ils sont maintenant.
/// Les réglages de la génération tels qu'ils valent maintenant (`generation.config`) : `enabled`, `maxIterations`…
pub async fn reglages_de_la_generation(etat: &Etat) -> Result<Map<String, Value>, Probleme> {
    Ok(config(rafraichir(etat).await?.as_ref()))
}

pub(super) async fn rafraichir(etat: &Etat) -> Result<Option<Value>, Probleme> {
    let generation = reglages::lire(&etat.base, Cle::Generation).await?;
    etat.catalogue
        .dossiers
        .write()
        .unwrap_or_else(PoisonError::into_inner)
        .racines = Racines::depuis_reglages(generation.as_ref());
    Ok(generation)
}

/// Les réglages de la génération (`config`) : ceux gardés et vérifiés, sinon ceux par défaut.
pub(crate) fn config(generation: Option<&Value>) -> Map<String, Value> {
    generation
        .and_then(|g| reglages_generation::verifier(g).ok())
        .or_else(|| {
            let neufs = serde_json::to_value(reglages_generation::ReglagesGeneration::default()).ok()?;
            reglages_generation::verifier(&neufs).ok()
        })
        .unwrap_or_default()
}

/// Ce que le moteur dit de chaque famille, et pourquoi pas tant qu'il n'est pas prêt (`syncCapabilities`).
fn capacites(etat: &Etat, active: bool) -> Capacites {
    let moteur = etat.moteur_python.etat();
    let pas_prepare = etat.moteur_python.pas_encore_prepare();
    let mut capacites = moteur.capabilities.clone();
    let pret = moteur.state == EtatMoteur::Ready;
    if !pret && !moteur.recovering {
        let raison = if moteur.error.is_empty() {
            Probleme::new(Code::MoteurPythonIndisponible).texte()
        } else {
            moteur.error.clone()
        };
        for capacite in capacites.values_mut().filter_map(Value::as_object_mut) {
            capacite.insert("ready".into(), json!(false));
            capacite.insert("reason".into(), json!(raison));
        }
    }
    let attente = if !active {
        Probleme::new(Code::GenerationLocaleCoupee).texte()
    } else if moteur.state == EtatMoteur::Installing {
        Probleme::new(Code::MoteurGenerationInstalle).texte()
    } else if moteur.state == EtatMoteur::Starting {
        Probleme::new(Code::MoteurGenerationDemarre).texte()
    } else if !moteur.error.is_empty() {
        moteur.error.clone()
    } else if pas_prepare {
        Probleme::new(Code::MoteurGenerationPasInstalle).texte()
    } else {
        Probleme::new(Code::MoteurGenerationArrete).texte()
    };
    let absent = active
        && moteur.error.is_empty()
        && pas_prepare
        && !matches!(moteur.state, EtatMoteur::Installing | EtatMoteur::Starting);
    for (nom, manifeste) in &etat.catalogue.familles.manifestes {
        if !capacites.contains_key(nom) && !pret {
            let mut capacite = Map::new();
            capacite.insert("ready".into(), json!(false));
            capacite.insert(
                "mediaType".into(),
                manifeste.get("mediaType").cloned().unwrap_or(Value::Null),
            );
            capacite.insert("reason".into(), json!(attente));
            if absent {
                capacite.insert("engine".into(), json!(true));
            }
            capacites.insert(nom.clone(), Value::Object(capacite));
        }
    }
    if etat.moteur_python.impossible().is_some() {
        for capacite in capacites.values_mut().filter_map(Value::as_object_mut) {
            capacite.insert("hardware".into(), json!(true));
        }
    }
    capacites
}

/// Les dossiers qu'un téléchargement d'avant a mis un niveau trop bas, remis (`#repairFolders`), dit au journal.
fn reparer_les_dossiers(etat: &Etat, livres: Option<&Livres>) {
    let Some(livres) = livres else {
        return;
    };
    let (remis, rates) = etat.modeles.telechargements.reparer_les_dossiers(livres);
    for chemin in remis {
        tracing::info!(
            "Dossier réparé, ses fichiers remontés d’un niveau : {}",
            chemin.display()
        );
    }
    for (chemin, erreur) in rates {
        tracing::warn!("Dossier non réparé : {} · {erreur}", chemin.display());
    }
}

fn livres_de(etat: &Etat) -> Option<Livres> {
    let moteur = &etat.catalogue.moteur;
    fichiers_livres(&moteur.join("workflows"), &moteur.join("downloads.json"))
}

/// Les modèles dont une prise de la Bobine peut être faite (`videoModels`), un par famille.
pub async fn modeles_video(etat: &Etat) -> Vec<Value> {
    let workflows = liste_actuelle(etat).await.unwrap_or_default();
    axolithe_agent::catalogue::Catalogue {
        workflows: &workflows,
        familles: &etat.catalogue.familles,
    }
    .modeles_video(false)
}

/// Au lancement : les dossiers d'avant réparés.
pub fn au_lancement(etat: &Etat) {
    let suivi = etat.clone();
    tokio::task::spawn_blocking(move || reparer_les_dossiers(&suivi, livres_de(&suivi).as_ref()));
}

/// Un modèle dont les fichiers viennent d'arriver est à servir : son moteur démarre pour lui (`#downloaded`).
pub fn apres_un_telechargement(moteur: &axolithe_engines::python::MoteurPython) {
    let moteur = moteur.clone();
    let actuel = moteur.etat();
    let active = moteur.reglages_actuels().active;
    let pret_ou_en_route = actuel.state == EtatMoteur::Ready || actuel.recovering;
    if active && !pret_ou_en_route && !moteur.pas_encore_prepare() && !moteur.demanderait_windows() {
        tokio::spawn(async move {
            if let Err(erreur) = moteur.demarrer().await {
                tracing::warn!("moteur Python après un téléchargement : {erreur}");
            }
        });
    }
}

/// Tout l'état de la génération (`snapshot`), ce que la page Paramètres › Modèles lit.
pub async fn instantane(etat: &Etat) -> Result<Value, Probleme> {
    let generation = rafraichir(etat).await?;
    let config = config(generation.as_ref());
    let active = config.get("enabled") != Some(&Value::Bool(false));
    let capacites = capacites(etat, active);
    let garde = reglages::lire(&etat.base, Cle::EtatWorkflows).await?;
    let a_un_jeton = {
        let etat = etat.clone();
        tokio::task::spawn_blocking(move || etat.modeles.telechargements.a_un_jeton())
            .await
            .map_err(Probleme::interne)??
    };
    let suivi = etat.clone();
    let (workflows, modeles, caches, fichiers, offres, versions) = d_un_seul_regard(move || {
        reparer_les_dossiers(&suivi, livres_de(&suivi).as_ref());
        let catalogue = &suivi.catalogue;
        let etat_workflows = EtatWorkflows::lire(garde.as_ref(), false)?;
        let (workflows, ecartes) = catalogue.catalogue.liste(
            &catalogue.familles,
            &etat_workflows,
            catalogue.versions(),
            catalogue.registre.as_ref(),
            &capacites,
        )?;
        for ecarte in ecartes {
            tracing::warn!("Réglages des modèles : {ecarte}");
        }
        let modeles = catalogue.versions.lignes(&workflows, &|id| catalogue.livre(id));
        let caches = catalogue.catalogue.nombre_caches(&etat_workflows)?;
        let fichiers: Vec<Value> = catalogue.registre.liste()?.iter().map(|f| f.en_valeur()).collect();
        let lus: Vec<(Workflow, bool, bool)> = workflows
            .iter()
            .filter_map(|w| {
                let lu: Workflow = serde_json::from_value(w.clone()).ok()?;
                let livre = w.get("builtin") == Some(&Value::Bool(true));
                Some((lu, livre, w.get("ready") == Some(&Value::Bool(true))))
            })
            .collect();
        let refs: Vec<(&Workflow, bool, bool)> = lus.iter().map(|(w, l, p)| (w, *l, *p)).collect();
        let offres = suivi.modeles.telechargements.offres(&refs)?;
        let versions = offres_des_versions(&suivi, &workflows, &modeles);
        Ok((workflows, modeles, caches, fichiers, offres, versions))
    })
    .await?;
    let familles: Vec<Value> = etat
        .catalogue
        .familles
        .manifestes
        .values()
        .map(|manifeste| {
            let mut sans = manifeste.as_object().cloned().unwrap_or_default();
            sans.shift_remove("template");
            Value::Object(sans)
        })
        .collect();
    let dossiers = etat
        .catalogue
        .dossiers
        .read()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    let mut instantane = Map::new();
    instantane.insert("config".into(), Value::Object(config));
    instantane.insert(
        "folders".into(),
        Value::Object(dossiers.dossiers_montres(&etat.catalogue.familles)),
    );
    instantane.insert(
        "defaultFolders".into(),
        Value::Object(dossiers.dossiers_par_defaut(&etat.catalogue.familles)),
    );
    instantane.insert("families".into(), Value::Array(familles));
    instantane.insert(
        "runner".into(),
        serde_json::to_value(etat.moteur_python.etat()).map_err(Probleme::interne)?,
    );
    instantane.insert("workflows".into(), Value::Array(workflows));
    instantane.insert("models".into(), Value::Array(modeles));
    instantane.insert("hiddenWorkflows".into(), json!(caches));
    instantane.insert("assets".into(), Value::Array(fichiers));
    instantane.insert(
        "downloads".into(),
        json!({
            "offers": offres,
            "versions": versions,
            "job": etat.modeles.telechargements.etat(),
            "hasToken": a_un_jeton,
        }),
    );
    instantane.insert("warning".into(), json!(etat.catalogue.avertissement()));
    Ok(Value::Object(instantane))
}

/// Ce qui manque à chaque version d'un modèle téléchargée seule, par ce qui la télécharge (`#versionOffers`) ; jamais
/// ce qui empêche la page de s'ouvrir : ces versions ne sont alors pas proposées.
fn offres_des_versions(etat: &Etat, workflows: &[Value], modeles: &[Value]) -> Value {
    let faites = versions_seules(etat, workflows, modeles, None);
    if faites.is_empty() {
        return json!({});
    }
    let refs: Vec<(&Workflow, bool, bool)> = faites.iter().map(|w| (w, true, false)).collect();
    etat.modeles
        .telechargements
        .offres(&refs)
        .map_or_else(|_| json!({}), Value::Object)
}

/// Les versions d'un modèle seules (`#versionOf`), toutes, ou celle que `id` télécharge.
fn versions_seules(etat: &Etat, workflows: &[Value], modeles: &[Value], id: Option<&str>) -> Vec<Workflow> {
    let catalogue = &etat.catalogue;
    let mut faites = Vec::new();
    for entree in modeles.iter().flat_map(|ligne| liste(ligne.get("workflows"))) {
        let sien = entree.get("id").and_then(Value::as_str).unwrap_or_default();
        for version in liste(entree.get("absent")) {
            let telecharge = version.get("download").and_then(Value::as_str).unwrap_or_default();
            if telecharge == sien || id.is_some_and(|id| id != telecharge) {
                continue;
            }
            let livre = workflows
                .iter()
                .find(|w| w.get("id").and_then(Value::as_str) == Some(sien))
                .and_then(|_| catalogue.livre(sien));
            if let Some(faite) = livre.and_then(|livre| catalogue.versions.version_seule(&livre, version)) {
                faites.push(faite);
            }
        }
    }
    faites
}

fn liste(valeur: Option<&Value>) -> &[Value] {
    valeur.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// Une version d'un modèle seule, par ce qui la télécharge (`versionWorkflow`) : rien pour un identifiant qui n'en
/// est pas une (`…_v<16 chiffres>`).
pub async fn version_a_telecharger(etat: &Etat, id: &str) -> Result<Option<Workflow>, Probleme> {
    let forme = id.rsplit_once("_v").is_some_and(|(_, fin)| {
        fin.len() == 16 && fin.bytes().all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o))
    });
    if !forme {
        return Ok(None);
    }
    let workflows = liste_actuelle(etat).await?;
    let suivi = etat.clone();
    let id = id.to_string();
    hors_du_fil(move || {
        let modeles = suivi
            .catalogue
            .versions
            .lignes(&workflows, &|sien| suivi.catalogue.livre(sien));
        Ok(versions_seules(&suivi, &workflows, &modeles, Some(&id))
            .into_iter()
            .next())
    })
    .await
}

/// Les workflows tels que le catalogue les liste maintenant (`catalog.list()`).
pub async fn liste_actuelle(etat: &Etat) -> Result<Vec<Value>, Probleme> {
    let generation = rafraichir(etat).await?;
    let active = config(generation.as_ref()).get("enabled") != Some(&Value::Bool(false));
    let capacites = capacites(etat, active);
    let garde = reglages::lire(&etat.base, Cle::EtatWorkflows).await?;
    let suivi = etat.clone();
    d_un_seul_regard(move || {
        let catalogue = &suivi.catalogue;
        let etat_workflows = EtatWorkflows::lire(garde.as_ref(), false)?;
        Ok(catalogue
            .catalogue
            .liste(
                &catalogue.familles,
                &etat_workflows,
                catalogue.versions(),
                catalogue.registre.as_ref(),
                &capacites,
            )?
            .0)
    })
    .await
}

/// Ce que l'ancien serveur refusait pendant un autre travail (`/api/generation/*`) : une création, une réponse du
/// chat, une fenêtre de choix ; un film exporté ; l'arrêt.
fn libre(etat: &Etat) -> Result<(), Probleme> {
    if etat.arret.est_annulee() {
        return Err(Probleme::new(Code::ApplicationFermeture));
    }
    let en_cours = etat.file.en_cours();
    let tourne = |genres: &[Genre]| en_cours.iter().any(|(genre, _)| genres.contains(genre));
    if tourne(&[
        Genre::Creation,
        Genre::ReponseChat,
        Genre::DemandeChat,
        Genre::ChoixFichier,
    ]) {
        return Err(Probleme::new(Code::OperationEnCours));
    }
    if tourne(&[Genre::ExportBobine]) {
        return Err(Probleme::new(Code::BobineExporte));
    }
    Ok(())
}

/// `hors_du_fil`, pour lister : une centaine de fichiers se cherchent dans les mêmes dossiers, lus une fois.
async fn d_un_seul_regard<T: Send + 'static>(
    travail: impl FnOnce() -> Result<T, Probleme> + Send + 'static,
) -> Result<T, Probleme> {
    hors_du_fil(move || d_un_regard(travail)).await
}

pub(super) async fn hors_du_fil<T: Send + 'static>(
    travail: impl FnOnce() -> Result<T, Probleme> + Send + 'static,
) -> Result<T, Probleme> {
    tokio::task::spawn_blocking(travail).await.map_err(Probleme::interne)?
}

/// `GET /api/generation` : tout l'état de la génération.
async fn etat_de_la_generation(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &instantane(&etat).await?))
}

/// Enregistre un workflow et écrit l'état qui a changé (`catalog.save`).
async fn garder_workflow(etat: &Etat, entree: Value) -> Result<Workflow, Probleme> {
    let garde = reglages::lire(&etat.base, Cle::EtatWorkflows).await?;
    let maintenant = axolithe_store::instants::maintenant_ms();
    let suivi = etat.clone();
    let (workflow, etat_neuf) = hors_du_fil(move || {
        let catalogue = &suivi.catalogue;
        let nom_du_fichier = |id: &str| {
            catalogue
                .registre
                .lire(id)
                .ok()
                .and_then(|fichier| fichier.path.file_name().map(|nom| nom.to_string_lossy().into_owned()))
        };
        let avec = Enregistrement {
            fichiers: catalogue.registre.as_ref(),
            nom_du_fichier: &nom_du_fichier,
            versions: catalogue.versions(),
            maintenant,
        };
        catalogue
            .catalogue
            .enregistrer(&entree, &catalogue.familles, garde.as_ref(), &avec)
    })
    .await?;
    if let Some(etat_neuf) = etat_neuf {
        reglages::ecrire(&etat.base, Cle::EtatWorkflows, &etat_neuf.en_valeur()).await?;
    }
    Ok(workflow)
}

/// `POST /api/generation/assets` : enregistre un fichier choisi par l'utilisateur (`{ pipeline, ...asset }`).
async fn enregistrer_fichier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    libre(&etat)?;
    let mut demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let alias = demande.shift_remove("pipeline");
    let famille = demande
        .get("family")
        .filter(|f| axolithe_core::json::vrai(Some(f)))
        .cloned()
        .or(alias)
        .unwrap_or(Value::Null);
    demande.insert("family".into(), famille);
    rafraichir(&etat).await?;
    let registre = etat.catalogue.registre.clone();
    let fichier = hors_du_fil(move || {
        registre
            .enregistrer_valeur(&Value::Object(demande))
            .map_err(|echec| echec.en_probleme())
    })
    .await?;
    Ok(json(StatusCode::OK, &fichier.en_valeur()))
}

/// `POST /api/generation/tokenizer` : le dossier de tokenizer qui va avec un encodeur enregistré, enregistré pour
/// cette famille, ou `{ asset: null }`.
async fn tokenizer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    libre(&etat)?;
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    rafraichir(&etat).await?;
    let suivi = etat.clone();
    let reponse = hors_du_fil(move || {
        let (familles, registre) = (&suivi.catalogue.familles, &suivi.catalogue.registre);
        let famille = demande
            .get("family")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let encodeur = demande
            .get("encoder")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let composant = familles.get(&famille).and_then(|f| {
            f.components
                .iter()
                .find(|(_, spec)| spec.format.as_deref() == Some("tokenizer"))
                .map(|(role, spec)| {
                    let de = spec
                        .autres
                        .get("vocabularyOf")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    (role.clone(), de.to_string())
                })
        });
        let Some((role, sorte_encodeur)) = composant else {
            return Err(Probleme::new(Code::TokenizerSepareInutile));
        };
        let encodeur = registre
            .resoudre(
                &encodeur,
                DemandeFichier {
                    sorte: &sorte_encodeur,
                    famille: &famille,
                    fichier: None,
                    encodeur: None,
                },
            )
            .map_err(|echec| echec.en_probleme())?;
        let connus: Vec<PathBuf> = registre
            .liste()?
            .into_iter()
            .filter(|fichier| fichier.kind == role)
            .map(|fichier| fichier.path)
            .collect();
        let Some((chemin, _, _)) = registre.tokenizer_pour(&encodeur.path, &connus, &|_| true) else {
            return Ok(json!({ "asset": null }));
        };
        let garde = registre
            .enregistrer_valeur(&json!({ "path": chemin.to_string_lossy(), "kind": role, "family": famille }))
            .map_err(|echec| echec.en_probleme())?;
        Ok(json!({ "asset": garde.en_valeur() }))
    })
    .await?;
    Ok(json(StatusCode::OK, &reponse))
}

/// `POST /api/generation/workflows` : enregistre un workflow (vérifié, ses fichiers vérifiés et nommés).
async fn enregistrer_workflow(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    libre(&etat)?;
    let entree = corps::json(&entetes, corps, corps::LIMITE).await?;
    rafraichir(&etat).await?;
    Ok(json(StatusCode::OK, &garder_workflow(&etat, entree).await?))
}

/// Ce que le catalogue ajoute en listant un workflow, retiré pour l'enregistrer de nouveau.
fn sans_ce_que_dit_la_liste(liste: &Value) -> Value {
    let mut objet = liste.as_object().cloned().unwrap_or_default();
    for cle in ["ready", "unavailableReason", "unavailableKind", "automatic"] {
        objet.shift_remove(cle);
    }
    Value::Object(objet)
}

/// `POST /api/generation/models/version` : la version d'un modèle que l'utilisateur prend dans la page « Modèles »
/// (`useVersion`). Un workflow qu'il a modifié est le sien : la version y est écrite, avec les réglages qu'il avait
/// donnés à celle-là ; ceux de la version quittée sont gardés.
async fn changer_de_version(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    libre(&etat)?;
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let (Some(id), Some(chemin)) = (
        demande.get("workflowId").and_then(Value::as_str).map(str::to_string),
        demande
            .get("path")
            .and_then(Value::as_str)
            .filter(|c| !c.is_empty())
            .map(PathBuf::from),
    ) else {
        return Err(Probleme::new(Code::VersionInvalide).into());
    };
    let suivi = etat.clone();
    let id_livre = id.clone();
    let livre = hors_du_fil(move || suivi.catalogue.catalogue.livre(&id_livre, &suivi.catalogue.familles))
        .await?
        .ok_or_else(|| Probleme::new(Code::ModeleNonFourni))?;
    let liste = liste_actuelle(&etat).await?;
    let listee = liste
        .iter()
        .find(|w| w.get("id").and_then(Value::as_str) == Some(id.as_str()))
        .cloned();
    let modifie = listee
        .as_ref()
        .is_some_and(|w| w.get("customized") == Some(&Value::Bool(true)));
    let versions = etat.catalogue.versions.clone();
    let familles = etat.catalogue.familles.clone();
    let propose_livre = livre.objet().get("enabled") != Some(&Value::Bool(false));
    if modifie {
        let sien = sans_ce_que_dit_la_liste(listee.as_ref().unwrap_or(&Value::Null));
        let (livre_ici, chemin_ici, id_ici) = (livre.clone(), chemin.clone(), id.clone());
        let suivant = hors_du_fil(move || {
            let faite: Choix = versions.faite(&livre_ici, &chemin_ici)?;
            let quittee = sien
                .get("components")
                .and_then(|c| c.get(&faite.role))
                .and_then(|c| c.get("file"))
                .and_then(Value::as_str)
                .map(str::to_string);
            let autre = quittee
                .as_ref()
                .filter(|q| q.to_lowercase() != faite.file.to_lowercase());
            if let Some(quittee) = autre {
                versions.garder(&id_ici, quittee, &sien)?;
                versions.proposer(&id_ici, quittee, sien.get("enabled") != Some(&Value::Bool(false)))?;
            }
            let gardes = autre.and_then(|_| versions.garde_de(&id_ici, &faite.file));
            let dit = match autre {
                Some(_) => versions.proposees(&id_ici).get(&faite.file.to_lowercase()).cloned(),
                None => sien.get("enabled").cloned(),
            };
            let fait = avec_version(&sien, &faite, &familles)?;
            let suivant = avec_reglages(&fait, gardes.as_ref(), &familles);
            let propose = dit.filter(|d| !d.is_null()).unwrap_or(json!(propose_livre));
            Ok(suivant.avec_champ("enabled", propose).en_valeur())
        })
        .await?;
        garder_workflow(&etat, suivant).await?;
    } else {
        let (livre_ici, chemin_ici) = (livre.clone(), chemin.clone());
        let versions_ici = versions.clone();
        hors_du_fil(move || versions_ici.utiliser(&livre_ici, &chemin_ici).map(|_| ())).await?;
        // La version prise a été dite proposée (ou non) la dernière fois qu'elle servait : son workflow le dit
        // désormais, comme l'interrupteur de son modèle l'écrirait.
        let fichier = chemin
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let dit = versions.proposees(&id).get(&fichier).and_then(Value::as_bool);
        if let (Some(dit), Some(listee)) = (dit, &listee)
            && dit != (listee.get("enabled") != Some(&Value::Bool(false)))
        {
            let maintenant = liste_actuelle(&etat).await?;
            if let Some(sien) = maintenant
                .iter()
                .find(|w| w.get("id").and_then(Value::as_str) == Some(id.as_str()))
            {
                let mut sien = sans_ce_que_dit_la_liste(sien);
                if let Some(objet) = sien.as_object_mut() {
                    objet.insert("enabled".into(), json!(dit));
                }
                garder_workflow(&etat, sien).await?;
            }
        }
    }
    Ok(json(StatusCode::OK, &instantane(&etat).await?))
}

/// `POST /api/generation/reset` : un workflow livré repris tel que livré ; les réglages gardés pour ses versions partent
/// avec la copie de l'utilisateur (`resetWorkflow`).
async fn retablir(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    libre(&etat)?;
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    let id = demande
        .get("id")
        .map(|id| id.as_str().map_or_else(|| id.to_string(), str::to_string))
        .unwrap_or_else(|| "undefined".into());
    let garde = reglages::lire(&etat.base, Cle::EtatWorkflows).await?;
    let maintenant = axolithe_store::instants::maintenant_ms();
    let suivi = etat.clone();
    let id_ici = id.clone();
    let etat_neuf = hors_du_fil(move || {
        let catalogue = &suivi.catalogue;
        catalogue.catalogue.retablir(
            &id_ici,
            &catalogue.familles,
            garde.as_ref(),
            catalogue.versions(),
            maintenant,
        )
    })
    .await?;
    reglages::ecrire(&etat.base, Cle::EtatWorkflows, &etat_neuf.en_valeur()).await?;
    let versions = etat.catalogue.versions.clone();
    hors_du_fil(move || versions.oublier(&id)).await?;
    Ok(json(StatusCode::OK, &instantane(&etat).await?))
}

/// `POST /api/generation/unhide` : montre de nouveau les workflows livrés que l'utilisateur avait supprimés.
async fn montrer_caches(State(etat): State<Etat>) -> Resultat {
    libre(&etat)?;
    let garde = reglages::lire(&etat.base, Cle::EtatWorkflows).await?;
    let etat_neuf = Catalogue::montrer_caches(garde.as_ref())?;
    reglages::ecrire(&etat.base, Cle::EtatWorkflows, &etat_neuf.en_valeur()).await?;
    Ok(json(StatusCode::OK, &instantane(&etat).await?))
}

/// Des réglages envoyés par la page, avec ce qu'elle n'envoie pas tel qu'il est gardé (un dossier changé dans une autre
/// fenêtre). Toujours gardé, le niveau de la Création : il se choisit dans les Autorisations (`POST /api/auto-launch`),
/// aucun autre enregistrement ne le change.
pub(crate) async fn avec_ce_qui_est_garde(etat: &Etat, envoyes: &Value) -> Result<Value, Probleme> {
    let Some(envoyes) = envoyes.as_object() else {
        return Ok(envoyes.clone());
    };
    let gardes = reglages::lire(&etat.base, Cle::Generation).await?;
    let gardes = gardes.as_ref().and_then(Value::as_object).cloned().unwrap_or_default();
    let mut tout = serde_json::Map::from_iter([("pythonPath".to_string(), json!(""))]);
    tout.extend(gardes.clone());
    tout.extend(envoyes.clone());
    match gardes.get(reglages_generation::NIVEAUX) {
        Some(niveaux) => tout.insert(reglages_generation::NIVEAUX.into(), niveaux.clone()),
        None => tout.shift_remove(reglages_generation::NIVEAUX),
    };
    Ok(Value::Object(tout))
}

/// Garde les réglages de la génération (`save`) : vérifiés, écrits, et le moteur arrêté ou démarré s'ils le demandent.
pub(crate) async fn garder_les_reglages(etat: &Etat, valeur: &Value) -> Result<(), Probleme> {
    let suivant = reglages_generation::verifier(valeur)?;
    let avant = etat.moteur_python.reglages_actuels();
    reglages::ecrire(&etat.base, Cle::Generation, &Value::Object(suivant.clone())).await?;
    let python = suivant
        .get("pythonPath")
        .and_then(Value::as_str)
        .filter(|c| !c.is_empty())
        .map(PathBuf::from);
    let active = suivant.get("enabled") != Some(&Value::Bool(false));
    let reglages_moteur = axolithe_engines::python::ReglagesMoteur {
        active,
        python: python.clone(),
        prechauffage: true,
    };
    let change = python != avant.python;
    let allume = !avant.active && active;
    etat.moteur_python.regler(reglages_moteur).await;
    // La dictée et la voix lisent leurs fichiers dans le dossier des modèles tel qu'il est maintenant.
    crate::routes::moteurs::relire_le_dossier_des_modeles(etat).await;
    rafraichir(etat).await?;
    etat.dossier_modeles.revoir();
    // Démarré quand la génération vient d'être allumée ou son Python a changé, ou de nouveau une fois son
    // environnement là : enregistrer d'autres réglages ne télécharge jamais rien.
    let environnement = etat.moteur_python.environnement().existe().unwrap_or(false);
    let pas_pret = etat.moteur_python.etat().state != EtatMoteur::Ready;
    // Enregistrer d'autres réglages ne fait rien demander à Windows.
    let de_nouveau = pas_pret && (python.is_some() || environnement) && !etat.moteur_python.demanderait_windows();
    if active && (change || allume || de_nouveau) {
        demarrer(etat);
    }
    Ok(())
}

fn demarrer(etat: &Etat) {
    let moteur = etat.moteur_python.clone();
    tokio::spawn(async move {
        if let Err(erreur) = moteur.demarrer().await {
            tracing::debug!("moteur Python : {erreur}");
        }
    });
}

/// `POST /api/generation/test` : « Vérifier l'environnement » ; les réglages donnés gardés d'abord.
async fn essayer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    libre(&etat)?;
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    if demande.get("pythonPath").is_some() {
        garder_les_reglages(&etat, &avec_ce_qui_est_garde(&etat, &demande).await?).await?;
    }
    demarrer(&etat);
    Ok(json(StatusCode::OK, &instantane(&etat).await?))
}

/// `POST /api/studio/preset` : « Enregistrer » du Studio, les réglages d'un modèle gardés à part de son workflow.
async fn prereglage(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let workflow = demande.get("workflow").cloned().unwrap_or(Value::Null);
    let garde = reglages::lire(&etat.base, Cle::PrereglagesStudio).await?;
    let (preset, suivante) = prereglages::garder(
        garde.as_ref(),
        workflow.as_str().unwrap_or_default(),
        demande.get("preset").unwrap_or(&Value::Null),
        &axolithe_store::instants::maintenant(),
    )?;
    reglages::ecrire(&etat.base, Cle::PrereglagesStudio, &suivante).await?;
    let mut reponse = Map::new();
    reponse.insert("workflow".into(), workflow);
    reponse.insert("preset".into(), preset);
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}
