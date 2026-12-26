//! La maquette grise d'une vidéo de LTX 2.5 (lib/maquette.mjs et ses routes de server.mjs) : ce que le cube n'a
//! pas, la scène d'une image de début et ses profondeurs, le guide dessiné par la page pour une proposition. La
//! pièce elle-même est `axolithe_agent::passages::maquette` ; le serveur lui donne le moteur Python, les dossiers des
//! fichiers et les fichiers d'origine des prises (`MoteurDeMaquette`).

use std::path::{Path, PathBuf};
use std::sync::PoisonError;

use axolithe_agent::passages::maquette::{self, GUIDE_OCTETS_MAX, Maquette};
use axolithe_core::{Annulation, Code, Probleme};
use axum::Router;
use axum::body::Body;
use axum::extract::{Path as Chemin, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::IntoResponse;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/studio/maquette", route_get(manques))
        .route("/api/studio/scene/{scene}", route_get(profondeurs))
        .route("/api/studio/scene", route_post(scene))
        .route("/api/studio/guide", route_post(guide))
}

/// La plus longue caméra lue avec un guide, en octets.
const CAMERA_MAX: usize = 4096;

/// Ce que la maquette demande au serveur.
pub struct MoteurDeMaquette(Etat);

impl maquette::Moteur for MoteurDeMaquette {
    fn dossiers_lora(&self) -> Vec<PathBuf> {
        let catalogue = &self.0.catalogue;
        let dossiers = catalogue.dossiers.read().unwrap_or_else(PoisonError::into_inner);
        dossiers.dossiers_de(&catalogue.familles, "", "lora")
    }

    fn dossiers_3d(&self) -> Vec<PathBuf> {
        let dossiers = self.0.catalogue.dossiers.read().unwrap_or_else(PoisonError::into_inner);
        dossiers.dossiers_sous("3d")
    }

    async fn faire_scene(
        &self,
        image: &Path,
        largeur: i64,
        hauteur: i64,
        profondeur: &Path,
    ) -> Result<Value, Probleme> {
        self.0
            .moteur_python
            .faire_scene(json!({ "image": image, "width": largeur, "height": hauteur, "depth": profondeur }))
            .await
    }

    async fn encoder_guide(&self, images: &Path, sortie: &Path, arret: Option<&Annulation>) -> Result<(), Probleme> {
        self.0
            .moteur_python
            .encoder_guide(images, sortie, arret.cloned().unwrap_or_default())
            .await
    }

    async fn original(&self, reference: &Value, conversation: Option<&str>) -> Result<(Vec<u8>, String), Probleme> {
        let reference = reference.as_object().cloned().unwrap_or_default();
        let fichier = self
            .0
            .createur
            .fichier_de(&reference, conversation.unwrap_or_default())
            .await?;
        let octets = tokio::fs::read(&fichier.chemin).await.map_err(Probleme::interne)?;
        Ok((octets, fichier.mime))
    }
}

/// La maquette de ce serveur, avec les familles livrées.
pub fn de(etat: &Etat) -> Maquette<MoteurDeMaquette> {
    let manifestes: Map<String, Value> = etat
        .catalogue
        .familles
        .manifestes
        .iter()
        .map(|(nom, manifeste)| (nom.clone(), manifeste.clone()))
        .collect();
    Maquette::new(MoteurDeMaquette(etat.clone()), &etat.dossiers.donnees, &manifestes)
}

/// Ce que le cube n'a pas (`status`) : `{ lora, depth }`, chacun '' quand il est là, sinon pourquoi.
pub async fn manques_de(etat: &Etat) -> Result<Map<String, Value>, Probleme> {
    let manque = de(etat).etat().await?;
    let mut vue = Map::new();
    vue.insert("lora".into(), json!(manque.lora.unwrap_or_default()));
    vue.insert("depth".into(), json!(manque.profondeur.unwrap_or_default()));
    Ok(vue)
}

/// GET /api/studio/maquette.
async fn manques(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &Value::Object(manques_de(&etat).await?)))
}

/// GET /api/studio/scene/{scene} : les profondeurs d'une scène (L × H float32), pour que la page la dessine.
async fn profondeurs(State(etat): State<Etat>, Chemin(cle): Chemin<String>) -> Resultat {
    let chemin = de(&etat).profondeurs(&cle)?;
    let octets = tokio::fs::read(&chemin)
        .await
        .map_err(|_| Probleme::new(Code::MaquetteIntrouvable))?;
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "application/octet-stream"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        octets,
    )
        .into_response())
}

/// POST /api/studio/scene : la scène d'une image de début à la taille de la prise.
async fn scene(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    if etat.arret.est_annulee() {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    let faite = de(&etat).scene(&demande).await?;
    Ok(json(
        StatusCode::OK,
        &json!({
            "key": faite.cle,
            "width": faite.largeur,
            "height": faite.hauteur,
            "info": faite.infos,
            "cached": faite.en_cache,
        }),
    ))
}

/// POST /api/studio/guide : les images du guide dessinées par la page pour une proposition (`X-Request-Id`),
/// vérifiées, écrites en vidéo, données à cette proposition, qui vérifie leur taille et leur longueur.
async fn guide(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    if etat.arret.est_annulee() {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let annoncee: Option<u64> = entetes
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok());
    if annoncee.is_some_and(|octets| octets > GUIDE_OCTETS_MAX) {
        return Err(Probleme::new(Code::MaquetteTropLourde).into());
    }
    let demande = entetes
        .get("x-request-id")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    // Le mouvement que ce guide joue, gardé dans la fiche de la prise.
    let camera = entetes
        .get("x-camera")
        .filter(|v| v.len() <= CAMERA_MAX)
        .and_then(|v| serde_json::from_slice::<Value>(v.as_bytes()).ok())
        .filter(Value::is_object);
    etat.createur.guide_voulu(&demande)?;
    let octets = axum::body::to_bytes(corps, GUIDE_OCTETS_MAX as usize)
        .await
        .map_err(|_| Probleme::new(Code::MaquetteTropLourde))?;
    // La page partie (la demande abandonnée), l'écriture s'arrête : elle tourne à part et reçoit l'arrêt.
    let arret = Annulation::new();
    let _garde = ArretEnPartant(arret.clone());
    let travail = {
        let etat = etat.clone();
        tokio::spawn(async move { de(&etat).guide(&octets, Some(&arret)).await })
    };
    let ecrit = travail.await.map_err(Probleme::interne)??;
    let donne = etat.createur.donner_le_guide(
        &demande,
        &ecrit.chemin,
        ecrit.largeur,
        ecrit.hauteur,
        u32::try_from(ecrit.images).unwrap_or(u32::MAX),
        camera,
    )?;
    Ok(json(StatusCode::OK, &donne))
}

/// Arrête le travail quand la demande qui l'attendait est abandonnée.
struct ArretEnPartant(Annulation);

impl Drop for ArretEnPartant {
    fn drop(&mut self) {
        self.0.annuler();
    }
}
