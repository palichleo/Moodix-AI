//! L'installation et les mises à jour (étape 9, `moodix-setup`) : le raccourci du Bureau, les mises à jour et la
//! session gardée pour elles. Les formes lues par la page sont celles de l'ancien serveur.
//!
//! Un Moodix installé par l'installeur (`versions/<v>/moodix` sous une racine qui a `installation.json`) se met à
//! jour : le manifeste signé du canal est lu au lancement, la nouvelle version est préparée à côté (jamais pendant
//! un travail), puis le lanceur de la racine bascule, relance et revient en arrière si elle ne démarre pas. Un
//! programme de travail (le dépôt) ne se met pas à jour : `/api/updates` dit `available: false`.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use moodix_core::{Annulation, Code, Drapeaux, Probleme};
use moodix_machine::systeme::Raccourci;
use moodix_setup::canal::{Offre, Telechargeable};
use moodix_setup::disposition::Disposition;
use moodix_setup::mise_a_jour::{self, Plan};
use moodix_setup::version::Version;
use moodix_store::reglages::{self, Cle};
use moodix_store::session_maj;
use serde_json::{Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::securite::cle_media;

pub fn routes() -> Router<Etat> {
    // Une ligne par méthode et par chemin : l'inventaire des routes les compte ainsi.
    Router::new()
        .route("/api/shortcut", route_get(raccourci_etat))
        .route("/api/shortcut", route_post(raccourci_faire))
        .route("/api/updates", route_get(mises_a_jour))
        .route("/api/updates/install", route_get(installation_etat))
        .route("/api/updates/install", route_post(installer))
        .route("/api/updates/session", route_get(session))
        .route("/api/updates/session/clear", route_post(session_effacer))
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
pub const NON_PORTEES: &[crate::inventaire::RouteConnue] = &[];

/// Le corps de `POST /api/updates/install` : la session de la page (40 Mo, comme avant).
const LIMITE_INSTALLATION: usize = 40 * 1024 * 1024;

/// Ce que le serveur sait des mises à jour.
pub struct Installation {
    /// L'installation de ce programme ; rien pour un programme de travail.
    pub disposition: Option<Disposition>,
    canal: String,
    adresses: (String, String),
    /// La dernière version proposée, et son paquet.
    offre: Mutex<Option<(Version, Telechargeable)>>,
    /// `{ state, error }` tant que ce lancement prépare une mise à jour.
    etat: Mutex<Value>,
    /// Une mise à jour est en cours : la page ne reprend pas de session.
    applique: AtomicBool,
}

fn garde<T>(verrou: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Installation {
    pub fn new() -> Self {
        let disposition = std::env::current_exe().ok().and_then(|p| Disposition::du_programme(&p));
        let canal = disposition
            .as_ref()
            .and_then(Disposition::installation)
            .map_or_else(|| "stable".to_string(), |i| i.canal);
        // Une autre adresse du manifeste : les essais (sa signature est vérifiée de la même façon).
        let adresses = match std::env::var("MOODIX_CANAL_ADRESSE") {
            Ok(adresse) if !adresse.is_empty() => (adresse.clone(), format!("{adresse}.sig")),
            Ok(_) | Err(_) => moodix_setup::canal::adresses(&canal),
        };
        Installation {
            disposition,
            canal,
            adresses,
            offre: Mutex::new(None),
            etat: Mutex::new(json!({ "state": "idle", "error": "" })),
            applique: AtomicBool::new(false),
        }
    }

    fn vue(&self) -> Value {
        match garde(&self.offre).as_ref() {
            Some((version, _)) => json!({ "available": true, "version": version.to_string() }),
            None => json!({ "available": false }),
        }
    }

    /// Demande le manifeste ; un échec (hors ligne, refusé) ne cache jamais une version déjà connue.
    async fn chercher(&self, donnees: &std::path::Path) {
        let Some(disposition) = &self.disposition else { return };
        let lu = mise_a_jour::chercher(disposition, donnees, &self.canal, (&self.adresses.0, &self.adresses.1)).await;
        match lu {
            Ok(Offre::Nouvelle { version, paquet }) => *garde(&self.offre) = Some((version, paquet)),
            Ok(Offre::Rien) => *garde(&self.offre) = None,
            Err(probleme) => tracing::info!("mises à jour : {probleme}"),
        }
    }
}

impl Default for Installation {
    fn default() -> Self {
        Installation::new()
    }
}

/// Au lancement : les mises à jour cherchées, et le moteur du chat choisi par l'installeur pris s'il n'y en a pas.
pub async fn au_lancement(etat: &Etat) {
    adopter_le_moteur_de_l_installeur(etat).await;
    let pour = etat.clone();
    tokio::spawn(async move { pour.mises_a_jour.chercher(&pour.dossiers.donnees).await });
}

/// Le build de llama.cpp que l'installeur a installé (`engines/llama.cpp/installeur.json`) devient le moteur du chat
/// si aucun n'est réglé : le réglage est dans la base, que l'installeur ne touche pas.
async fn adopter_le_moteur_de_l_installeur(etat: &Etat) {
    let fichier =
        moodix_setup::moteurs::dossier_llama(&etat.dossiers.donnees).join(moodix_setup::moteurs::LLAMA_CHOISI);
    let Some(choisi) = moodix_setup::disposition::lire_json::<Value>(&fichier) else {
        return;
    };
    let Some(chemin) = choisi["enginePath"]
        .as_str()
        .filter(|c| std::path::Path::new(c).is_file())
    else {
        return;
    };
    let config = match reglages::lire(&etat.base, Cle::Config).await {
        Ok(config) => config.unwrap_or_else(|| json!({})),
        Err(probleme) => {
            tracing::warn!("{probleme}");
            return;
        }
    };
    if config
        .get("enginePath")
        .and_then(Value::as_str)
        .is_some_and(|c| !c.is_empty())
    {
        return;
    }
    let mut suivante = config.as_object().cloned().unwrap_or_default();
    suivante.insert("enginePath".into(), json!(chemin));
    if let Err(probleme) = reglages::ecrire(&etat.base, Cle::Config, &Value::Object(suivante)).await {
        tracing::warn!("{probleme}");
    }
}

/// `{ available, version }` ; `?refresh=1` (le bouton) demande de nouveau.
async fn mises_a_jour(
    State(etat): State<Etat>,
    Query(question): Query<std::collections::HashMap<String, String>>,
) -> Resultat {
    if question.get("refresh").map(String::as_str) == Some("1") && !etat.mises_a_jour.applique.load(Ordering::SeqCst) {
        etat.mises_a_jour.chercher(&etat.dossiers.donnees).await;
    }
    Ok(json(StatusCode::OK, &etat.mises_a_jour.vue()))
}

/// Où en est la mise à jour : celle de ce lancement, sinon celle d'avant (`update-status.json`).
async fn installation_etat(State(etat): State<Etat>) -> Resultat {
    let courant = garde(&etat.mises_a_jour.etat).clone();
    if !etat.mises_a_jour.applique.load(Ordering::SeqCst) && courant["state"] == "idle" {
        let fichier = etat.dossiers.donnees.join(mise_a_jour::STATUT);
        if let Some(statut) = moodix_setup::disposition::lire_json::<Value>(&fichier) {
            return Ok(json(StatusCode::OK, &statut));
        }
    }
    Ok(json(StatusCode::OK, &courant))
}

/// Les adresses des images d'une session reprise (`sessionView`).
fn vue_de_session(etat: &Etat, session: Value) -> Value {
    let Some(conversation) = session["conversationId"].as_str().map(str::to_string) else {
        return session;
    };
    let adresse = |fichier: &str| {
        let lieu = format!("{conversation}/{fichier}");
        format!(
            "/media/attachments/{lieu}?key={}",
            cle_media(&etat.secret_medias, &lieu, "attachment")
        )
    };
    let lier = |messages: &mut Value| {
        for message in messages.as_array_mut().into_iter().flatten() {
            for partie in message["content"].as_array_mut().into_iter().flatten() {
                if partie["type"] == "image_url"
                    && let Some(fichier) = partie["file"].as_str().map(str::to_string)
                {
                    partie["view"] = json!(adresse(&fichier));
                }
            }
        }
    };
    let mut vue = session;
    lier(&mut vue["messages"]);
    if vue["archiveSnapshot"].is_object() {
        lier(&mut vue["archiveSnapshot"]["messages"]);
    }
    for image in vue["images"].as_array_mut().into_iter().flatten() {
        if let Some(fichier) = image["file"].as_str().map(str::to_string) {
            image["view"] = json!(adresse(&fichier));
        }
    }
    if vue["aside"].is_object() {
        let cote = vue["aside"].take();
        vue["aside"] = vue_de_session(etat, cote);
    }
    vue
}

async fn session(State(etat): State<Etat>) -> Resultat {
    if etat.mises_a_jour.applique.load(Ordering::SeqCst) {
        return Ok(json(StatusCode::OK, &Value::Null));
    }
    let donnees = etat.dossiers.donnees.clone();
    let lue = tokio::task::spawn_blocking(move || session_maj::gardee(&donnees))
        .await
        .map_err(Probleme::interne)?;
    Ok(json(
        StatusCode::OK,
        &lue.map_or(Value::Null, |s| vue_de_session(&etat, s)),
    ))
}

async fn session_effacer(State(etat): State<Etat>) -> Resultat {
    session_maj::effacer(&etat.dossiers.donnees);
    Ok(json(StatusCode::OK, &json!({ "cleared": true })))
}

/// « Installer » : jamais pendant un travail (la page redemande d'elle-même, `busy`), jamais en arrière.
async fn installer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, LIMITE_INSTALLATION).await?;
    let Some(disposition) = etat.mises_a_jour.disposition.clone() else {
        return Err(Probleme::new(Code::MiseAJourNonInstalle).into());
    };
    let Some((version, paquet)) = garde(&etat.mises_a_jour.offre).clone() else {
        return Err(Probleme::new(Code::MiseAJourAucune).into());
    };
    if !etat.file.en_cours().is_empty() {
        return Err(Probleme::new(Code::MiseAJourOccupe)
            .drapeaux(Drapeaux {
                occupe: true,
                ..Drapeaux::default()
            })
            .into());
    }
    let session = session_maj::normaliser(demande.get("session").unwrap_or(&Value::Null))?;
    if etat.mises_a_jour.applique.swap(true, Ordering::SeqCst) {
        return Err(Probleme::new(Code::MiseAJourOccupe)
            .drapeaux(Drapeaux {
                occupe: true,
                ..Drapeaux::default()
            })
            .into());
    }
    *garde(&etat.mises_a_jour.etat) = json!({ "state": "preparing", "error": "" });
    let pour = etat.clone();
    tokio::spawn(async move {
        if let Err(probleme) = preparer_et_relancer(&pour, &disposition, &version, &paquet, session).await {
            pour.mises_a_jour.applique.store(false, Ordering::SeqCst);
            *garde(&pour.mises_a_jour.etat) = json!({ "state": "error", "error": probleme.texte() });
            session_maj::effacer(&pour.dossiers.donnees);
        }
    });
    Ok(json(StatusCode::ACCEPTED, &json!({ "state": "preparing" })))
}

async fn preparer_et_relancer(
    etat: &Etat,
    disposition: &Disposition,
    version: &Version,
    paquet: &Telechargeable,
    session: Value,
) -> Result<(), Probleme> {
    garder_la_session(etat, session, false).await?;
    let annulation = Annulation::new();
    let arret = etat.arret.clone();
    let suivre = {
        let annulation = annulation.clone();
        tokio::spawn(async move {
            arret.annulee().await;
            annulation.annuler();
        })
    };
    let prete = mise_a_jour::preparer(disposition, version, paquet, &annulation, |_, _| {}).await;
    suivre.abort();
    prete?;
    if !etat.file.en_cours().is_empty() {
        return Err(Probleme::new(Code::MiseAJourOccupe));
    }
    let precedente = disposition
        .actuelle()
        .map(|a| a.version)
        .ok_or_else(|| moodix_setup::disposition::non_installe(&disposition.racine))?;
    let configuration = disposition.installation().and_then(|i| i.configuration);
    mise_a_jour::ecrire_statut(&etat.dossiers.donnees, "installing", &version.to_string(), "", None);
    mise_a_jour::lancer_l_assistant(
        disposition,
        &Plan {
            racine: disposition.racine.clone(),
            version: version.to_string(),
            precedente,
            port: etat.port,
            donnees: etat.dossiers.donnees.clone(),
            configuration,
            // Un serveur lancé pour une fenêtre (même si elle a planté) reste conduit : la fenêtre reprend le suivant.
            controle: etat.controle.regles().pour_une_fenetre || etat.controle.tenu(),
            delai: delai(),
        },
    )?;
    *garde(&etat.mises_a_jour.etat) = json!({ "state": "restarting", "error": "" });
    // La fenêtre attend le serveur suivant sur le même port (« restarting »), sans rien relancer elle-même. La réponse
    // a le temps de partir ; puis l'arrêt propre, que l'assistant attend avant de basculer.
    etat.controle.annoncer_relance();
    let arret = etat.arret.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(200)).await;
        arret.annuler();
    });
    Ok(())
}

/// La session normalisée de la page, gardée pour celle qui viendra après une mise à jour ou « Redémarrer »
/// (`redemarrage`) : avec les prises de ses conversations, l'archive compactée, 40 Mo au plus.
pub async fn garder_la_session(etat: &Etat, session: Value, redemarrage: bool) -> Result<(), Probleme> {
    let mut session = session;
    let mut galerie = Vec::new();
    for id in [&session["conversationId"], &session["aside"]["conversationId"]] {
        if let Some(id) = id.as_str() {
            galerie.extend(crate::routes::donnees::vues_de_la_conversation(etat, id).await?);
        }
    }
    if let Some(objet) = session.as_object_mut() {
        objet.insert("gallery".into(), Value::Array(galerie));
    }
    let mut session = session_maj::compacter(session);
    if redemarrage && let Some(objet) = session.as_object_mut() {
        objet.insert("restarted".into(), Value::Bool(true));
    }
    let donnees = etat.dossiers.donnees.clone();
    tokio::task::spawn_blocking(move || session_maj::ecrire(&donnees, &session))
        .await
        .map_err(Probleme::interne)?
}

/// Le temps laissé à une version pour répondre : une minute (moins pour les essais : `MOODIX_MAJ_DELAI`).
fn delai() -> u64 {
    std::env::var("MOODIX_MAJ_DELAI")
        .ok()
        .and_then(|d| d.parse().ok())
        .filter(|d| (5..=600).contains(d))
        .unwrap_or(60)
}

/// Le jeton qu'une version relancée par une mise à jour dit dans `/api/bootstrap` (`updateNonce`).
pub fn jeton_de_relance() -> String {
    std::env::var("MOODIX_MAJ_JETON").unwrap_or_default()
}

/// Une mise à jour est en cours (`updating` de `/api/bootstrap`).
pub fn en_cours(etat: &Etat) -> bool {
    etat.mises_a_jour.applique.load(Ordering::SeqCst)
}

/// Le raccourci du Bureau vise le lanceur de l'installation ; un programme de travail n'en a pas.
fn raccourci(etat: &Etat) -> Raccourci {
    Raccourci {
        programme: etat
            .mises_a_jour
            .disposition
            .as_ref()
            .map_or_else(PathBuf::new, Disposition::lanceur),
    }
}

async fn raccourci_etat(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &raccourci(&etat).etat().await))
}

async fn raccourci_faire(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &raccourci(&etat).faire().await?))
}
