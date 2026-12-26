//! L'installation et les mises à jour (étape 9, `axolithe-setup`) : les mises à jour et la session gardée pour elles. Les formes lues par la page sont celles de l'ancien serveur.
//!
//! Un Axolithe installé par l'installeur (`versions/<v>/axolithe` sous une racine qui a `installation.json`) se met à
//! jour : le manifeste signé du canal est lu au lancement ; sur « Mettre à jour », la nouvelle version est préparée à
//! côté pendant que l'utilisateur continue ; une fois prête, et plus rien en cours, la page donne sa session et le
//! lanceur de la racine bascule, relance et revient en arrière si elle ne démarre pas. Un programme de travail (le
//! dépôt) ne se met pas à jour : `/api/updates` dit `available: false`.
//!
//! Dès que le téléchargement est fini, le redémarrage est annoncé (`annoncee`) : la file des créations ne lance plus
//! rien (`file/pompe.rs`), et repart au retour ou sur « Annuler ».

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use axolithe_core::ancien_nom::variable_texte;
use axolithe_core::file::Genre;
use axolithe_core::{Annulation, Code, Drapeaux, Probleme};
use axolithe_setup::canal::{Offre, Telechargeable};
use axolithe_setup::disposition::Disposition;
use axolithe_setup::mise_a_jour::{self, Pas, Plan};
use axolithe_setup::version::Version;
use axolithe_store::session_maj;
use axum::Router;
use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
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
        .route("/api/updates/cancel", route_post(annuler))
        .route("/api/updates/restart", route_post(redemarrer))
        .route("/api/updates/session", route_get(session))
        .route("/api/updates/session", route_post(session_garder))
        .route("/api/updates/session/clear", route_post(session_effacer))
}

/// Le corps de `POST /api/updates/restart` et `/session` : la session de la page (40 Mo).
const LIMITE_SESSION: usize = 40 * 1024 * 1024;

/// Ce que le serveur sait des mises à jour.
pub struct Installation {
    /// L'installation de ce programme ; rien pour un programme de travail.
    pub disposition: Option<Disposition>,
    canal: String,
    adresses: (String, String),
    /// La dernière version proposée, son paquet et son jour de publication.
    offre: Mutex<Option<Proposee>>,
    /// Ce que la dernière recherche a dit : la page ne dit jamais « À jour » d'une recherche qui a échoué.
    recherche: Mutex<Recherche>,
    suivi: Mutex<Suivi>,
    /// Axolithe redémarre pour la nouvelle version : la page ne reprend pas de session.
    applique: AtomicBool,
    /// Quand la page a demandé pour la dernière fois où en est la mise à jour.
    page_vue: Mutex<Instant>,
}

/// Sans nouvelles de la page pendant ce temps (figée, fermée), l'annonce ne retient plus la file des créations : c'est
/// elle qui demande à redémarrer. Une fenêtre cachée depuis longtemps ne demande plus qu'une fois par minute.
const SANS_PAGE: Duration = Duration::from_secs(120);

#[derive(Debug, Clone)]
struct Proposee {
    version: Version,
    paquet: Telechargeable,
    publie: String,
}

/// Où en est la mise à jour demandée dans ce lancement.
#[derive(Debug, Clone)]
enum Suivi {
    Rien,
    /// Téléchargée puis extraite, à côté de la version en place.
    Preparation {
        version: String,
        pas: Pas,
        fait: u64,
        total: u64,
        annulation: Annulation,
    },
    /// Elle attend que plus rien ne soit en cours, et la session de la page.
    Prete {
        version: String,
    },
    Relance {
        version: String,
    },
    Echec {
        version: String,
        erreur: String,
    },
}

impl Suivi {
    fn vue(&self) -> Value {
        match self {
            Suivi::Rien => json!({ "state": "idle", "error": "" }),
            Suivi::Preparation {
                version,
                pas,
                fait,
                total,
                ..
            } => json!({
                "state": "preparing",
                "version": version,
                "step": match pas {
                    Pas::Telechargement => "download",
                    Pas::Installation => "install",
                },
                "received": fait,
                "total": total,
                "error": "",
            }),
            Suivi::Prete { version } => json!({ "state": "ready", "version": version, "error": "" }),
            Suivi::Relance { version } => json!({ "state": "restarting", "version": version, "error": "" }),
            Suivi::Echec { version, erreur } => json!({ "state": "error", "version": version, "error": erreur }),
        }
    }

    /// Le téléchargement est fini : Axolithe va redémarrer.
    fn annonce(&self) -> bool {
        match self {
            Suivi::Preparation { pas, .. } => *pas == Pas::Installation,
            Suivi::Prete { .. } | Suivi::Relance { .. } => true,
            Suivi::Rien | Suivi::Echec { .. } => false,
        }
    }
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
        let adresses = match variable_texte("AXOLITHE_CANAL_ADRESSE") {
            Some(adresse) if !adresse.is_empty() => (adresse.clone(), format!("{adresse}.sig")),
            Some(_) | None => axolithe_setup::canal::adresses(&canal),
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
            suivi: Mutex::new(Suivi::Rien),
            applique: AtomicBool::new(false),
            page_vue: Mutex::new(Instant::now()),
        }
    }

    /// Le redémarrage est annoncé : la file des créations ne lance plus rien. La page partie, elle repart ; revenue,
    /// la page l'annonce de nouveau.
    pub fn annoncee(&self) -> bool {
        let suivi = garde(&self.suivi);
        suivi.annonce() && (matches!(&*suivi, Suivi::Relance { .. }) || garde(&self.page_vue).elapsed() < SANS_PAGE)
    }

    fn page_la(&self) {
        *garde(&self.page_vue) = Instant::now();
    }

    /// Comme si la page ne demandait plus rien depuis assez longtemps (l'essai de la file).
    #[cfg(test)]
    pub fn oublier_la_page(&self) {
        *garde(&self.page_vue) = Instant::now().checked_sub(SANS_PAGE).unwrap();
    }

    /// Comme si le téléchargement venait de finir, ou d'être annulé (l'essai de la file, `file/pompe.rs`).
    #[cfg(test)]
    pub fn annoncer(&self, oui: bool) {
        self.page_la();
        *garde(&self.suivi) = if oui {
            Suivi::Prete {
                version: "9.9.9".into(),
            }
        } else {
            Suivi::Rien
        };
    }

    /// `{ available, version, date, size }` (`date` : `2026-12-22`, vide : pas dite ; `size` en octets) ; sans version proposée, `checked: false` tant que la recherche du lancement n'a pas
    /// répondu, et `error` (sa phrase) quand la dernière a échoué : la page dit alors « Vérification impossible ».
    fn vue(&self) -> Value {
        if let Some(proposee) = garde(&self.offre).as_ref() {
            return json!({
                "available": true,
                "version": proposee.version.to_string(),
                "date": proposee.publie,
                "size": proposee.paquet.taille,
            });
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
            Ok(Offre::Nouvelle {
                version,
                paquet,
                publie,
            }) => {
                *garde(&self.offre) = Some(Proposee {
                    version,
                    paquet,
                    publie,
                });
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
    // Une mise à jour coupée par le courant, et Axolithe rouvert : elle est finie, ou elle n'a pas abouti. (Lancé par elle, le
    // lanceur le dira.)
    if etat.mises_a_jour.disposition.is_some() && jeton_de_relance().is_empty() {
        mise_a_jour::dire_la_fin(&etat.dossiers.donnees, axolithe_core::VERSION);
    }
    let pour = etat.clone();
    tokio::spawn(async move { pour.mises_a_jour.chercher(&pour.dossiers.donnees).await });
    if let Some(disposition) = etat.mises_a_jour.disposition.clone() {
        tokio::task::spawn_blocking(move || {
            if let Err(probleme) = axolithe_setup::passage::passer(&disposition) {
                tracing::warn!("l'installation finira de changer de nom au prochain lancement : {probleme}");
            }
        });
    }
}

/// Ce qui est proposé ; `?refresh=1` (le bouton) demande de nouveau.
async fn mises_a_jour(
    State(etat): State<Etat>,
    Query(question): Query<std::collections::HashMap<String, String>>,
) -> Resultat {
    if question.get("refresh").map(String::as_str) == Some("1") && !etat.mises_a_jour.applique.load(Ordering::SeqCst) {
        etat.mises_a_jour.chercher(&etat.dossiers.donnees).await;
    }
    Ok(json(StatusCode::OK, &etat.mises_a_jour.vue()))
}

/// Où en est la mise à jour : celle de ce lancement, sinon celle d'avant (`update-status.json`). Prête,
/// `waiting` et `for` disent ce qui doit finir d'abord ; plus rien : `ready`.
async fn installation_etat(State(etat): State<Etat>) -> Resultat {
    etat.mises_a_jour.page_la();
    let suivi = garde(&etat.mises_a_jour.suivi).clone();
    let mut courant = suivi.vue();
    if matches!(suivi, Suivi::Prete { .. })
        && let Some(quoi) = ce_qui_finit(&etat).await
    {
        courant["state"] = json!("waiting");
        courant["for"] = json!(quoi);
    }
    if matches!(suivi, Suivi::Rien) {
        let fichier = etat.dossiers.donnees.join(mise_a_jour::STATUT);
        if let Some(statut) = axolithe_setup::disposition::lire_json::<Value>(&fichier) {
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

/// Les adresses des images d'une session reprise, de ses conversations mises de côté et de ses autres brouillons.
fn vue_entiere(etat: &Etat, session: Value) -> Value {
    let mut vue = vue_de_session(etat, session);
    for liste in ["asides", "brouillons"] {
        for autre in vue[liste].as_array_mut().into_iter().flatten() {
            *autre = vue_de_session(etat, autre.take());
        }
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
        &lue.map_or(Value::Null, |s| vue_entiere(&etat, s)),
    ))
}

async fn session_effacer(State(etat): State<Etat>) -> Resultat {
    session_maj::effacer(&etat.dossiers.donnees);
    Ok(json(StatusCode::OK, &json!({ "cleared": true })))
}

/// La page garde sa session une dernière fois : ce qui a été écrit pendant qu'Axolithe redémarrait.
async fn session_garder(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, LIMITE_SESSION).await?;
    let session = session_maj::normaliser(demande.get("session").unwrap_or(&Value::Null))?;
    garder_la_session(&etat, session, demande.get("restarted") == Some(&Value::Bool(true))).await?;
    Ok(json(StatusCode::OK, &json!({ "kept": true })))
}

/// Ce qui est en cours et que le redémarrage couperait, dans le mot que la page traduit ; rien : il peut partir.
async fn ce_qui_finit(etat: &Etat) -> Option<&'static str> {
    let genres: Vec<Genre> = etat.file.en_cours().into_iter().map(|(genre, _)| genre).collect();
    if etat.createur.active()
        || genres.contains(&Genre::Creation)
        || etat.a_creer.billets().iter().any(|billet| billet.passe)
    {
        return Some("creation");
    }
    let tours = etat.boucle().en_cours().await;
    let tours = tours["tours"].as_array().map(Vec::as_slice).unwrap_or_default();
    if !tours.is_empty() {
        // Tous à l'attendre : c'est lui qui les fait finir.
        let a_vous = tours.iter().all(|tour| tour["etat"] == "attente");
        return Some(if a_vous { "vous" } else { "reponse" });
    }
    if genres.contains(&Genre::Telechargement) || etat.llama.installation_en_cours() {
        return Some("telechargement");
    }
    crate::routes::systeme::occupe(etat).await.then_some("travail")
}

fn occupee() -> Probleme {
    Probleme::new(Code::MiseAJourOccupe).drapeaux(Drapeaux {
        occupe: true,
        ..Drapeaux::default()
    })
}

/// « Mettre à jour » : la nouvelle version se prépare à côté, même pendant une création. Déjà demandée : où elle en est.
async fn installer(State(etat): State<Etat>) -> Resultat {
    let Some(disposition) = etat.mises_a_jour.disposition.clone() else {
        return Err(Probleme::new(Code::MiseAJourNonInstalle).into());
    };
    let Some(proposee) = garde(&etat.mises_a_jour.offre).clone() else {
        return Err(Probleme::new(Code::MiseAJourAucune).into());
    };
    let annulation = Annulation::new();
    etat.mises_a_jour.page_la();
    {
        let mut suivi = garde(&etat.mises_a_jour.suivi);
        if !matches!(&*suivi, Suivi::Rien | Suivi::Echec { .. }) {
            return Ok(json(StatusCode::ACCEPTED, &suivi.vue()));
        }
        *suivi = Suivi::Preparation {
            version: proposee.version.to_string(),
            pas: Pas::Telechargement,
            fait: 0,
            total: proposee.paquet.taille,
            annulation: annulation.clone(),
        };
    }
    let vue = garde(&etat.mises_a_jour.suivi).vue();
    tokio::spawn(preparer(etat.clone(), disposition, proposee, annulation));
    Ok(json(StatusCode::ACCEPTED, &vue))
}

async fn preparer(etat: Etat, disposition: Disposition, proposee: Proposee, annulation: Annulation) {
    let (arret, coupee) = (etat.arret.clone(), annulation.clone());
    let suivre = tokio::spawn(async move {
        arret.annulee().await;
        coupee.annuler();
    });
    let avancee = |quoi: Pas, combien: u64, sur: u64| {
        // Annulée, puis redemandée : celle d'avant ne dit plus rien.
        if annulation.est_annulee() {
            return;
        }
        if let Suivi::Preparation { pas, fait, total, .. } = &mut *garde(&etat.mises_a_jour.suivi) {
            (*pas, *fait, *total) = (quoi, combien, sur);
        }
    };
    let prete = mise_a_jour::preparer(&disposition, &proposee.version, &proposee.paquet, &annulation, avancee).await;
    suivre.abort();
    let version = proposee.version.to_string();
    {
        let mut suivi = garde(&etat.mises_a_jour.suivi);
        if annulation.est_annulee() {
            return;
        }
        *suivi = match prete {
            Ok(()) => Suivi::Prete { version },
            Err(probleme) => {
                tracing::warn!("mise à jour non préparée : {probleme}");
                Suivi::Echec {
                    version,
                    erreur: probleme.texte(),
                }
            }
        };
    }
    etat.a_creer.reveiller();
}

/// « Annuler », tant qu'Axolithe ne redémarre pas : la file des créations repart. Vaut aussi pour un échec lu
/// (« Plus tard »).
async fn annuler(State(etat): State<Etat>) -> Resultat {
    let annulee = {
        let mut suivi = garde(&etat.mises_a_jour.suivi);
        let annulee = matches!(&*suivi, Suivi::Preparation { .. } | Suivi::Prete { .. });
        if let Suivi::Preparation { annulation, .. } = &*suivi {
            annulation.annuler();
        }
        if !matches!(&*suivi, Suivi::Relance { .. }) {
            *suivi = Suivi::Rien;
        }
        annulee
    };
    etat.a_creer.reveiller();
    Ok(json(StatusCode::OK, &json!({ "cancelled": annulee })))
}

/// Tout est prêt et la page l'a annoncé : sa session est gardée, puis Axolithe redémarre. Refusé (`busy`) tant que quelque
/// chose est en cours.
async fn redemarrer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, LIMITE_SESSION).await?;
    let Some(disposition) = etat.mises_a_jour.disposition.clone() else {
        return Err(Probleme::new(Code::MiseAJourNonInstalle).into());
    };
    let session = session_maj::normaliser(demande.get("session").unwrap_or(&Value::Null))?;
    if ce_qui_finit(&etat).await.is_some() {
        return Err(occupee().into());
    }
    let version = {
        let mut suivi = garde(&etat.mises_a_jour.suivi);
        let Suivi::Prete { version } = &*suivi else {
            return Err(Probleme::new(Code::MiseAJourAucune).into());
        };
        let version = version.clone();
        *suivi = Suivi::Relance {
            version: version.clone(),
        };
        version
    };
    etat.mises_a_jour.applique.store(true, Ordering::SeqCst);
    if let Err(probleme) = relancer(&etat, &disposition, &version, session).await {
        etat.mises_a_jour.applique.store(false, Ordering::SeqCst);
        *garde(&etat.mises_a_jour.suivi) = Suivi::Echec {
            version,
            erreur: probleme.texte(),
        };
        session_maj::effacer(&etat.dossiers.donnees);
        etat.a_creer.reveiller();
        return Err(probleme.into());
    }
    Ok(json(
        StatusCode::ACCEPTED,
        &json!({ "state": "restarting", "version": version }),
    ))
}

async fn relancer(etat: &Etat, disposition: &Disposition, version: &str, session: Value) -> Result<(), Probleme> {
    garder_la_session(etat, session, false).await?;
    let precedente = disposition
        .actuelle()
        .map(|a| a.version)
        .ok_or_else(|| axolithe_setup::disposition::non_installe(&disposition.racine))?;
    let configuration = disposition.installation().and_then(|i| i.configuration);
    mise_a_jour::ecrire_statut(&etat.dossiers.donnees, "installing", version, "", None);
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
    let cotes = session["asides"].as_array().map(Vec::as_slice).unwrap_or_default();
    for conversation in [&session, &session["aside"]].into_iter().chain(cotes) {
        if let Some(id) = conversation["conversationId"].as_str() {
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

/// Le temps laissé à une version pour répondre : une minute (moins pour les essais : `AXOLITHE_MAJ_DELAI`).
fn delai() -> u64 {
    variable_texte("AXOLITHE_MAJ_DELAI")
        .and_then(|d| d.parse().ok())
        .filter(|d| (5..=600).contains(d))
        .unwrap_or(60)
}

/// Le jeton qu'une version relancée par une mise à jour dit dans `/api/bootstrap` (`updateNonce`).
pub fn jeton_de_relance() -> String {
    variable_texte("AXOLITHE_MAJ_JETON").unwrap_or_default()
}

/// Axolithe redémarre pour une mise à jour (`updating` de `/api/bootstrap`).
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
            suivi: Mutex::new(Suivi::Rien),
            applique: AtomicBool::new(false),
            page_vue: Mutex::new(Instant::now()),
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
        *garde(&connue.offre) = Some(Proposee {
            version: Version::lire("0.7.9").unwrap(),
            paquet: Telechargeable {
                systeme: "windows".into(),
                processeur: "x86_64".into(),
                adresse: "https://exemple/p.zip".into(),
                taille: 84_000_000,
                sha256: String::new(),
            },
            publie: "2026-12-21".into(),
        });
        assert_eq!(
            connue.vue(),
            json!({ "available": true, "version": "0.7.9", "date": "2026-12-21", "size": 84_000_000 })
        );
    }

    #[test]
    fn le_redemarrage_est_annonce_des_que_le_telechargement_est_fini() {
        let installation = installee(Recherche::Faite);
        let preparation = |pas| Suivi::Preparation {
            version: "0.7.9".into(),
            pas,
            fait: 52,
            total: 84,
            annulation: Annulation::new(),
        };
        for (suivi, annoncee) in [
            (Suivi::Rien, false),
            (preparation(Pas::Telechargement), false),
            (preparation(Pas::Installation), true),
            (
                Suivi::Prete {
                    version: "0.7.9".into(),
                },
                true,
            ),
            (
                Suivi::Echec {
                    version: "0.7.9".into(),
                    erreur: "coupée".into(),
                },
                false,
            ),
        ] {
            *garde(&installation.suivi) = suivi;
            assert_eq!(installation.annoncee(), annoncee);
        }
        assert_eq!(
            preparation(Pas::Telechargement).vue(),
            json!({ "state": "preparing", "version": "0.7.9", "step": "download", "received": 52, "total": 84, "error": "" })
        );
    }
}
