//! La machine (étape 3, `moodix-machine`) : l'ordinateur en direct, les versions des composants, les fichiers, dossiers et liens ouverts par le système.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use moodix_core::file::{Acces, Demande, Genre, Lieu, Politique, Refus};
use moodix_core::{Code, Probleme};
use moodix_machine::composants::{self, Entrees};
use moodix_machine::direct::{Direct, Sources};
use moodix_machine::systeme;
use moodix_store::reglages::{self, Cle};
use serde_json::{Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/system", route_get(systeme_infos))
        .route("/api/system/live", route_get(systeme_direct))
        .route("/api/components", route_get(composants))
        .route("/api/links/open", route_post(ouvrir_lien))
        .route("/api/files/open", route_post(ouvrir_dossier))
        .route("/api/files/choose", route_post(choisir_fichier))
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
pub const NON_PORTEES: &[crate::inventaire::RouteConnue] = &[];

/// Ce que la machine garde pour le serveur : l'ordinateur en direct.
pub struct Machine {
    pub direct: Arc<Direct>,
}

impl Machine {
    /// `qui` : qui tient la carte (`creation`, `ai`, `dictation` ou rien), dit par les moteurs. La carte mesurée
    /// est celle que nvidia-smi écrit tant que le bloc des cartes graphiques ne dit pas celle de la génération.
    pub fn new(qui: Box<dyn Fn() -> String + Send + Sync>) -> Self {
        Machine {
            direct: Direct::new(Sources::systeme(qui, Box::new(|| None))),
        }
    }
}

/// Un réglage de la génération (`generation.json`), ou rien.
async fn reglage(etat: &Etat, cle: Cle, nom: &str) -> Result<String, Probleme> {
    Ok(reglages::lire(&etat.base, cle)
        .await?
        .and_then(|valeur| valeur.get(nom).and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default())
}

/// Le dossier des modèles : celui des réglages de la génération, sinon celui du serveur.
pub async fn dossier_des_modeles(etat: &Etat) -> Result<PathBuf, Probleme> {
    let choisi = reglage(etat, Cle::Generation, "modelsDir").await?;
    Ok(if choisi.is_empty() {
        etat.dossiers.modeles.clone()
    } else {
        PathBuf::from(choisi)
    })
}

/// Ce qu'est l'ordinateur (`brief=1` : sans le disque des modèles).
async fn systeme_infos(State(etat): State<Etat>, Query(requete): Query<HashMap<String, String>>) -> Resultat {
    let disque = if requete.get("brief").map(String::as_str) == Some("1") {
        None
    } else {
        Some(dossier_des_modeles(&etat).await?)
    };
    Ok(json(StatusCode::OK, &etat.machine.direct.infos(disque).await))
}

/// Ses mesures depuis `since`.
async fn systeme_direct(State(etat): State<Etat>, Query(requete): Query<HashMap<String, String>>) -> Resultat {
    let depuis = requete
        .get("since")
        .and_then(|texte| texte.trim().parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n > 0.0)
        .map_or(0, |n| n as u64);
    Ok(json(StatusCode::OK, &etat.machine.direct.direct(depuis)))
}

/// Les versions de ce sur quoi Moodix tourne.
async fn composants(State(etat): State<Etat>) -> Resultat {
    let moteur = reglage(&etat, Cle::Config, "enginePath").await?;
    let python = reglage(&etat, Cle::Generation, "pythonPath").await?;
    let dossier_python = etat.moteur_python.environnement().dossier().to_path_buf();
    let entrees = Entrees {
        // L'environnement propre au moteur (`nativeEnvironment`) vient avec lui, étape 4.
        moteur: (!moteur.is_empty()).then(|| (PathBuf::from(moteur), Vec::new())),
        python: (!python.is_empty()).then(|| PathBuf::from(python)),
        // L'environnement privé du moteur (celui d'une ancienne version s'il sert tel quel) et ses variables.
        dossier_python: dossier_python.clone(),
        variables_python: moodix_engines::python::environnement::variables(&dossier_python)
            .into_iter()
            .map(|(nom, valeur)| (nom, valeur.to_string_lossy().into_owned()))
            .collect(),
    };
    let lignes = composants::versions(&entrees, &composants::Reel).await;
    Ok(json(
        StatusCode::OK,
        &json!({ "version": moodix_core::VERSION, "components": lignes }),
    ))
}

/// Un lien de la page qui sort de Moodix (le texte d'une licence, une page de Hugging Face), ouvert dans le
/// navigateur du système : dans la fenêtre de Moodix, un lien `target="_blank"` n'ouvre rien.
async fn ouvrir_lien(entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let adresse = corps.get("url").and_then(Value::as_str).unwrap_or_default();
    let lien = systeme::lien_ouvrable(adresse)?;
    systeme::ouvrir_lien(&lien);
    Ok(json(StatusCode::OK, &json!({ "opened": lien })))
}

/// « Ouvrir » un dossier des modèles (Paramètres › Modèles) : un de ceux que les réglages nomment, jamais un autre.
async fn ouvrir_dossier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let demande = corps
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let modeles = dossier_des_modeles(&etat).await?;
    let generation = reglages::lire(&etat.base, Cle::Generation)
        .await?
        .unwrap_or(Value::Null);
    // Le dossier des modèles, chacun de ses dossiers rangés, ceux mis à part dans les réglages, et celui des LLM.
    let mut permis = vec![modeles.clone(), modeles.join("LLMs")];
    permis.extend(moodix_models::arbre::ARBRE.iter().map(|nom| modeles.join(nom)));
    for cle in [
        "modelRoot",
        "vaeRoot",
        "loraRoot",
        "textEncoderRoot",
        "tokenizerRoot",
        "upscaleRoot",
        "latentUpscaleRoot",
    ] {
        if let Some(chemin) = generation.get(cle).and_then(Value::as_str).filter(|c| !c.is_empty()) {
            permis.push(PathBuf::from(chemin));
        }
    }
    let ouvert = tokio::task::spawn_blocking(move || systeme::ouvrir_dossier(&demande, &permis))
        .await
        .map_err(Probleme::interne)??;
    Ok(json(StatusCode::OK, &json!({ "opened": ouvert.to_string_lossy() })))
}

/// Choisir un fichier ou un dossier par la fenêtre du système : une à la fois, jamais pendant que le modèle tourne.
async fn choisir_fichier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let genre = corps
        .get("kind")
        .and_then(Value::as_str)
        .and_then(systeme::Genre::depuis)
        .ok_or_else(|| Probleme::new(Code::TypeDeFichierInvalide))?;
    let occupe = etat.file.en_cours().iter().any(|(genre, _)| {
        matches!(
            genre,
            Genre::Creation | Genre::ReponseChat | Genre::DemandeChat | Genre::ChargementModeleChat
        )
    });
    if occupe {
        return Err(Probleme::new(Code::ArretezLeModele).into());
    }
    let _place = etat
        .file
        .prendre(
            Demande::new(Genre::ChoixFichier, &[(Lieu::ChoixFichier, Acces::Seul)], false),
            Politique::SiLibre,
        )
        .await
        .map_err(|refus| match refus {
            Refus::Occupe { .. } | Refus::Annule => Probleme::new(Code::ChoixFichierEnCours),
            Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
        })?;
    let donne = match corps.get("initialPath") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(chemin)) => chemin.clone(),
        Some(_) => return Err(Probleme::new(Code::CheminInitialInvalide).into()),
    };
    let initial = if donne.is_empty() {
        depart(&etat, genre).await?
    } else {
        donne
    };
    let choisi = systeme::choisir_fichier(genre, &initial, moodix_machine::detection::systeme()).await?;
    let mut reponse = serde_json::Map::new();
    reponse.insert("path".into(), json!(choisi));
    if let Some(chemin) = choisi.as_ref().filter(|_| genre != systeme::Genre::Dossier)
        && let Ok(infos) = tokio::fs::metadata(chemin).await
        && infos.is_file()
    {
        // Sa taille, dite sous son nom au premier lancement (« GGUF · 16,8 Go »).
        reponse.insert("size".into(), json!(infos.len()));
    }
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}

/// Où la fenêtre s'ouvre : un LLM dans le dossier où « Vos LLM » cherche d'abord, un projecteur dans `vision`, un
/// modèle de génération ou le dossier des modèles dans celui des modèles de diffusion.
async fn depart(etat: &Etat, genre: systeme::Genre) -> Result<String, Probleme> {
    let modeles = dossier_des_modeles(etat).await?;
    let chemin = match genre {
        systeme::Genre::Modele => {
            let ici = modeles.join("LLMs");
            if tokio::fs::metadata(&ici).await.is_ok_and(|m| m.is_dir()) {
                ici
            } else {
                etat.dossiers.modeles.join("LLMs")
            }
        }
        systeme::Genre::Projecteur => etat.dossiers.modeles.join("vision"),
        systeme::Genre::Generation | systeme::Genre::Dossier => {
            let a_part = reglage(etat, Cle::Generation, "modelRoot").await?;
            if a_part.is_empty() {
                modeles.join("diffusion_models")
            } else {
                PathBuf::from(a_part)
            }
        }
        systeme::Genre::Moteur | systeme::Genre::Tokenizer => return Ok(String::new()),
    };
    Ok(chemin.to_string_lossy().into_owned())
}
