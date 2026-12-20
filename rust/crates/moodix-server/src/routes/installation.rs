//! L'installation et les mises à jour (étape 9, `moodix-setup`) : les mises à jour et la session gardée pour elles. Les formes lues par la page sont celles de l'ancien serveur.
//!
//! Un Moodix installé par l'installeur (`versions/<v>/moodix` sous une racine qui a `installation.json`) se met à
//! jour : le manifeste signé du canal est lu au lancement, la nouvelle version est préparée à côté (jamais pendant
//! un travail), puis le lanceur de la racine bascule, relance et revient en arrière si elle ne démarre pas. Un
//! programme de travail (le dépôt) ne se met pas à jour : `/api/updates` dit `available: false`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use moodix_core::{Annulation, Code, Drapeaux, Probleme};
use moodix_setup::canal::{Offre, Telechargeable};
use moodix_setup::disposition::Disposition;
use moodix_setup::mise_a_jour::{self, Plan};
use moodix_setup::version::Version;
use moodix_store::session_maj;
use serde_json::{Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::securite::cle_media;

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/updates", route_get(mises_a_jour))
        .route("/api/updates/install", route_get(installation_etat))
        .route("/api/updates/install", route_post(installer))
        .route("/api/updates/session", route_get(session))
        .route("/api/updates/session/clear", route_post(session_effacer))
}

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
    /// Ce que la dernière recherche a dit : la page ne dit jamais « À jour » d'une recherche qui a échoué.
    recherche: Mutex<Recherche>,
    /// `{ state, error }` tant que ce lancement prépare une mise à jour.
    etat: Mutex<Value>,
    /// Une mise à jour est en cours : la page ne reprend pas de session.
    applique: AtomicBool,
}

/// Où en est la recherche des mises à jour de ce lancement.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Recherche {
    /// Celle du lancement n'a pas encore répondu.
    PasEncore,
    Faite,
    /// La source n'a pas répondu, ou a répondu une erreur : sa phrase.
    Echec(String),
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
        // Un programme de travail n'a rien à chercher : la réponse est déjà sûre.
        let recherche = if disposition.is_some() {
            Recherche::PasEncore
        } else {
            Recherche::Faite
        };
        Installation {
            disposition,
            canal,
            adresses,
            offre: Mutex::new(None),
            recherche: Mutex::new(recherche),
            etat: Mutex::new(json!({ "state": "idle", "error": "" })),
            applique: AtomicBool::new(false),
        }
    }

    /// `{ available, version }` ; sans version proposée, `checked: false` tant que la recherche du lancement n'a pas
    /// répondu, et `error` (sa phrase) quand la dernière a échoué : la page dit alors « Vérification impossible ».
    fn vue(&self) -> Value {
        if let Some((version, _)) = garde(&self.offre).as_ref() {
            return json!({ "available": true, "version": version.to_string() });
        }
        match &*garde(&self.recherche) {
            Recherche::PasEncore => json!({ "available": false, "checked": false }),
            Recherche::Faite => json!({ "available": false }),
            Recherche::Echec(texte) => json!({ "available": false, "error": texte }),
        }
    }

    /// Demande le manifeste ; un échec (hors ligne, refusé) ne cache jamais une version déjà connue.
    async fn chercher(&self, donnees: &std::path::Path) {
        let Some(disposition) = &self.disposition else { return };
        let lu = mise_a_jour::chercher(disposition, donnees, &self.canal, (&self.adresses.0, &self.adresses.1)).await;
        let recherche = match lu {
            Ok(Offre::Nouvelle { version, paquet }) => {
                *garde(&self.offre) = Some((version, paquet));
                Recherche::Faite
            }
            Ok(Offre::Rien) => {
                *garde(&self.offre) = None;
                Recherche::Faite
            }
            Err(probleme) => {
                tracing::info!("mises à jour : {probleme}");
                Recherche::Echec(probleme.texte())
            }
        };
        *garde(&self.recherche) = recherche;
    }
}

impl Default for Installation {
    fn default() -> Self {
        Installation::new()
    }
}

/// Au lancement : les mises à jour cherchées (le moteur du chat, l'installeur l'a écrit dans la base).
pub async fn au_lancement(etat: &Etat) {
    let pour = etat.clone();
    tokio::spawn(async move { pour.mises_a_jour.chercher(&pour.dossiers.donnees).await });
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

#[cfg(test)]
mod essais {
    use super::*;

    /// Une installation (sa racine n'importe pas ici) et sa recherche.
    fn installee(recherche: Recherche) -> Installation {
        Installation {
            disposition: Some(Disposition {
                racine: std::path::PathBuf::from("racine"),
            }),
            canal: "stable".into(),
            adresses: (String::new(), String::new()),
            offre: Mutex::new(None),
            recherche: Mutex::new(recherche),
            etat: Mutex::new(Value::Null),
            applique: AtomicBool::new(false),
        }
    }

    #[test]
    fn une_recherche_qui_a_echoue_ne_se_dit_jamais_a_jour() {
        assert_eq!(
            installee(Recherche::PasEncore).vue(),
            json!({ "available": false, "checked": false })
        );
        assert_eq!(installee(Recherche::Faite).vue(), json!({ "available": false }));
        let texte = "La source de https://exemple/canal.json répond 404.";
        assert_eq!(
            installee(Recherche::Echec(texte.into())).vue(),
            json!({ "available": false, "error": texte })
        );
        // Une version déjà connue reste proposée, même après un échec.
        let connue = installee(Recherche::Echec(texte.into()));
        *garde(&connue.offre) = Some((
            Version::lire("0.7.9").unwrap(),
            Telechargeable {
                systeme: "windows".into(),
                processeur: "x86_64".into(),
                adresse: "https://exemple/p.zip".into(),
                taille: 1,
                sha256: String::new(),
            },
        ));
        assert_eq!(connue.vue(), json!({ "available": true, "version": "0.7.9" }));
    }
}
