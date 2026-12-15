//! Le catalogue des workflows et le registre des fichiers des modèles (moodix-models : `workflows`, `registre`) :
//! les routes de `/api/generation/*` qui y touchent, et les réglages gardés par le Studio (moodix-create).
//!
//! `GET /api/generation`, `POST /api/generation/reset` et `/unhide` répondent par tout l'état de la génération
//! (`snapshot`), qui vient avec la création (étape 5b) : ils restent 501. `POST /api/generation/models/version`
//! attend les versions des modèles (lib/model-versions.mjs).
//!
//! Le catalogue lit et écrit des fichiers : chaque demande se fait hors du fil des demandes (`spawn_blocking`).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post as route_post;
use moodix_core::file::Genre;
use moodix_core::{Code, Probleme};
use moodix_create::prereglages;
use moodix_models::arbre::noms_pour;
use moodix_models::familles::{self, Familles};
use moodix_models::registre::{Lieux, Registre, fichiers_livres};
use moodix_models::workflows::catalogue::{Catalogue, Enregistrement};
use moodix_models::workflows::travail::DemandeFichier;
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};
use tokio::sync::OnceCell;

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/generation/assets", route_post(enregistrer_fichier))
        .route("/api/generation/tokenizer", route_post(tokenizer))
        .route("/api/generation/workflows", route_post(enregistrer_workflow))
        .route("/api/studio/preset", route_post(prereglage))
}

/// Les dossiers des réglages de la génération (`generation.json`) que le registre lit. Provisoire : la bibliothèque
/// des modèles a les siens (`moodix_models::dossiers`), qui les remplacent une fois réunis.
#[derive(Debug, Clone, Default)]
struct Racines {
    modeles: String,
    a_part: Vec<(&'static str, String)>,
    tokenizers: String,
}

/// Où le registre cherche (`roots`, `folder` de lib/generation-service.mjs), relu des réglages avant chaque demande.
struct LieuxReglages {
    propre: PathBuf,
    familles: Arc<Familles>,
    racines: Mutex<Racines>,
}

impl LieuxReglages {
    fn lues(&self) -> Racines {
        self.racines.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    fn dossier_des_modeles(racines: &Racines, propre: &Path) -> PathBuf {
        if racines.modeles.is_empty() {
            propre.to_path_buf()
        } else {
            PathBuf::from(&racines.modeles)
        }
    }

    fn nommes(&self, racines: &Racines, nom: &str, a_part: &str) -> Vec<PathBuf> {
        let mut dossiers: Vec<PathBuf> = Vec::new();
        if !a_part.is_empty() {
            dossiers.push(PathBuf::from(a_part));
        }
        for racine in [Self::dossier_des_modeles(racines, &self.propre), self.propre.clone()] {
            for autre in noms_pour(nom) {
                let dossier = racine.join(autre);
                if !dossiers.contains(&dossier) {
                    dossiers.push(dossier);
                }
            }
        }
        dossiers
    }

    fn a_part<'a>(racines: &'a Racines, dossier: &str) -> &'a str {
        racines
            .a_part
            .iter()
            .find(|(nom, _)| *nom == dossier)
            .map_or("", |(_, chemin)| chemin.as_str())
    }
}

impl Lieux for LieuxReglages {
    fn racines(&self) -> Vec<PathBuf> {
        let racines = self.lues();
        let mut toutes = self.dossiers("", "lora");
        for (famille, manifeste) in &self.familles.manifestes {
            for role in manifeste
                .get("components")
                .and_then(Value::as_object)
                .into_iter()
                .flat_map(|c| c.keys())
            {
                for dossier in self.dossiers(famille, role) {
                    if !toutes.contains(&dossier) {
                        toutes.push(dossier);
                    }
                }
            }
        }
        toutes.push(Self::dossier_des_modeles(&racines, &self.propre));
        toutes.push(self.propre.clone());
        // Ce qui est à côté d'un dossier mis à part, dans l'ordre des réglages (`ROOTS`).
        let a_part = |nom: &str| Self::a_part(&racines, nom).to_string();
        let parents = [
            a_part("diffusion_models"),
            a_part("vae"),
            a_part("loras"),
            a_part("text_encoders"),
            racines.tokenizers.clone(),
            a_part("upscale_models"),
            a_part("latent_upscale_models"),
        ];
        let parents = parents
            .iter()
            .filter(|chemin| !chemin.is_empty())
            .filter_map(|chemin| Path::new(chemin).parent().map(Path::to_path_buf));
        toutes.extend(parents);
        toutes
    }

    fn dossiers(&self, famille: &str, sorte: &str) -> Vec<PathBuf> {
        let racines = self.lues();
        if sorte == "lora" {
            let a_part = Self::a_part(&racines, "loras").to_string();
            return self.nommes(&racines, "loras", &a_part);
        }
        let Some(spec) = self.familles.get(famille).and_then(|f| f.components.get(sorte)) else {
            return Vec::new();
        };
        let a_part = if spec.format.as_deref() == Some("tokenizer") && !racines.tokenizers.is_empty() {
            racines.tokenizers.clone()
        } else {
            Self::a_part(&racines, &spec.folder).to_string()
        };
        self.nommes(&racines, &spec.folder, &a_part)
    }
}

/// Ce que le catalogue tient une fois lu : les familles, le registre, et où sont les workflows.
struct Pret {
    familles: Arc<Familles>,
    lieux: Arc<LieuxReglages>,
    registre: Registre,
    catalogue: Catalogue,
}

/// Le catalogue de ce serveur, lu au premier besoin.
pub struct CatalogueServeur {
    /// `runner/` du programme (familles, workflows livrés, sources des téléchargements), à côté de sa page.
    moteur: PathBuf,
    pret: OnceCell<Arc<Pret>>,
}

impl CatalogueServeur {
    pub fn new(page: &Path) -> Self {
        CatalogueServeur {
            moteur: page
                .parent()
                .map_or_else(|| PathBuf::from("runner"), |p| p.join("runner")),
            pret: OnceCell::new(),
        }
    }
}

struct LieuxPartages(Arc<LieuxReglages>);

impl Lieux for LieuxPartages {
    fn racines(&self) -> Vec<PathBuf> {
        self.0.racines()
    }

    fn dossiers(&self, famille: &str, sorte: &str) -> Vec<PathBuf> {
        self.0.dossiers(famille, sorte)
    }
}

async fn pret(etat: &Etat) -> Result<Arc<Pret>, Probleme> {
    let pret = etat
        .catalogue
        .pret
        .get_or_try_init(|| async {
            let moteur = etat.catalogue.moteur.clone();
            let familles = Arc::new(familles::lire(&moteur.join("families"))?);
            let garde = reglages::lire(&etat.base, Cle::FichiersGeneration).await?;
            let lieux = Arc::new(LieuxReglages {
                propre: etat.dossiers.modeles.clone(),
                familles: familles.clone(),
                racines: Mutex::new(Racines::default()),
            });
            let base = etat.base.clone();
            let (livres, sources) = (moteur.join("workflows"), moteur.join("downloads.json"));
            let registre = Registre::new(
                familles.clone(),
                Box::new(LieuxPartages(lieux.clone())),
                Box::new(move || fichiers_livres(&livres, &sources)),
                garde.as_ref(),
                Box::new(move |valeur: &Value| {
                    reglages::ecrire_dans(&base.tenir(), Cle::FichiersGeneration, Some(valeur))
                }),
            );
            for avertissement in registre.avertissements() {
                tracing::warn!("Fichiers des modèles : {avertissement}");
            }
            let catalogue = Catalogue::new(&etat.dossiers.workflows, Some(&moteur.join("workflows")));
            Ok::<_, Probleme>(Arc::new(Pret {
                familles,
                lieux,
                registre,
                catalogue,
            }))
        })
        .await?
        .clone();
    // Les dossiers des réglages, tels qu'ils sont maintenant.
    let generation = reglages::lire(&etat.base, Cle::Generation).await?;
    let texte = |cle: &str| {
        generation
            .as_ref()
            .and_then(|g| g.get(cle))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    *pret.lieux.racines.lock().unwrap_or_else(PoisonError::into_inner) = Racines {
        modeles: texte("modelsDir"),
        a_part: vec![
            ("diffusion_models", texte("modelRoot")),
            ("vae", texte("vaeRoot")),
            ("text_encoders", texte("textEncoderRoot")),
            ("loras", texte("loraRoot")),
            ("upscale_models", texte("upscaleRoot")),
            ("latent_upscale_models", texte("latentUpscaleRoot")),
        ],
        tokenizers: texte("tokenizerRoot"),
    };
    Ok(pret)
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

async fn hors_du_fil<T: Send + 'static>(
    travail: impl FnOnce() -> Result<T, Probleme> + Send + 'static,
) -> Result<T, Probleme> {
    tokio::task::spawn_blocking(travail).await.map_err(Probleme::interne)?
}

/// `POST /api/generation/assets` : enregistre un fichier choisi par l'utilisateur (`{ pipeline, ...asset }`).
async fn enregistrer_fichier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    libre(&etat)?;
    let mut demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let alias = demande.shift_remove("pipeline");
    let famille = demande
        .get("family")
        .filter(|f| moodix_core::json::vrai(Some(f)))
        .cloned()
        .or(alias)
        .unwrap_or(Value::Null);
    demande.insert("family".into(), famille);
    let pret = pret(&etat).await?;
    let fichier = hors_du_fil(move || {
        pret.registre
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
    let pret = pret(&etat).await?;
    let reponse = hors_du_fil(move || {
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
        let composant = pret.familles.get(&famille).and_then(|f| {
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
        let encodeur = pret
            .registre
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
        let connus: Vec<PathBuf> = pret
            .registre
            .liste()?
            .into_iter()
            .filter(|fichier| fichier.kind == role)
            .map(|fichier| fichier.path)
            .collect();
        let Some((chemin, _, _)) = pret.registre.tokenizer_pour(&encodeur.path, &connus, &|_| true) else {
            return Ok(json!({ "asset": null }));
        };
        let garde = pret
            .registre
            .enregistrer_valeur(&json!({ "path": chemin.to_string_lossy(), "kind": role, "family": famille }))
            .map_err(|echec| echec.en_probleme())?;
        Ok(json!({ "asset": garde.en_valeur() }))
    })
    .await?;
    Ok(json(StatusCode::OK, &reponse))
}

/// `POST /api/generation/workflows` : enregistre un workflow (vérifié, ses fichiers vérifiés et nommés) ; rend le
/// workflow gardé.
async fn enregistrer_workflow(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    libre(&etat)?;
    let entree = corps::json(&entetes, corps, corps::LIMITE).await?;
    let pret = pret(&etat).await?;
    let garde = reglages::lire(&etat.base, Cle::EtatWorkflows).await?;
    let maintenant = moodix_store::texte::maintenant_ms() as i64;
    let (workflow, etat_neuf) = hors_du_fil(move || {
        let nom_du_fichier = |id: &str| {
            pret.registre
                .lire(id)
                .ok()
                .and_then(|fichier| fichier.path.file_name().map(|nom| nom.to_string_lossy().into_owned()))
        };
        let avec = Enregistrement {
            fichiers: &pret.registre,
            nom_du_fichier: &nom_du_fichier,
            versions: None,
            maintenant,
        };
        pret.catalogue
            .enregistrer(&entree, &pret.familles, garde.as_ref(), &avec)
    })
    .await?;
    if let Some(etat_neuf) = etat_neuf {
        reglages::ecrire(&etat.base, Cle::EtatWorkflows, &etat_neuf.en_valeur()).await?;
    }
    Ok(json(StatusCode::OK, &workflow))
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
        &moodix_store::texte::maintenant(),
    )?;
    reglages::ecrire(&etat.base, Cle::PrereglagesStudio, &suivante).await?;
    let mut reponse = Map::new();
    reponse.insert("workflow".into(), workflow);
    reponse.insert("preset".into(), preset);
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}
