//! Les fiches (étape 2, `axolithe-store`) : conversations, projets, prises, références, bobines, distribution,
//! corbeille, et leurs fichiers servis.
//!
//! Chaque route dont le chemin a un paramètre renvoie les autres méthodes à `ailleurs`, comme l'ancien serveur.

use std::collections::{HashMap, HashSet};

use axolithe_core::evenements::Genre as Evenement;
use axolithe_core::file::Genre;
use axolithe_core::{Code, Probleme};
use axolithe_store::conversations::{self, Raison};
use axolithe_store::corbeille::{self, Pourquoi};
use axolithe_store::medias::{Presence, Source, media_genere};
use axolithe_store::prises::{self, STUDIO_ID};
use axolithe_store::reglages::{self, Cle};
use axolithe_store::vignettes;
use axolithe_store::{Sql, bobines, distribution, preferences, projets, references};
use axum::Router;
use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::{MethodRouter, get as route_get, post as route_post};
use http_body_util::BodyExt;
use serde_json::{Map, Value, json};

use crate::ailleurs::ailleurs;
use crate::corps;
use crate::etat::Etat;
use crate::fichier_servi;
use crate::reponse::{Resultat, json};
use crate::securite::{cle_media, cle_media_valide};

/// Une route GET (et HEAD), les autres méthodes laissées à `ailleurs`.
fn lecture<H, T>(gestion: H) -> MethodRouter<Etat>
where
    H: axum::handler::Handler<T, Etat>,
    T: 'static,
{
    route_get(gestion).fallback(ailleurs)
}

/// Une route POST, les autres méthodes laissées à `ailleurs`.
fn ecriture<H, T>(gestion: H) -> MethodRouter<Etat>
where
    H: axum::handler::Handler<T, Etat>,
    T: 'static,
{
    route_post(gestion).fallback(ailleurs)
}

pub fn routes() -> Router<Etat> {
    Router::new()
        // Les conversations.
        .route("/api/history", lecture(historique))
        .route("/api/history/trash", lecture(corbeille_historique))
        .route("/api/history/search", lecture(super::recherche::chercher))
        .route("/api/history/{conversation}", lecture(conversation))
        .route("/api/history/save", ecriture(enregistrer))
        .route("/api/history/rename", ecriture(renommer))
        .route("/api/history/delete", ecriture(supprimer))
        .route("/api/history/restore", ecriture(rendre))
        .route("/api/history/erase", ecriture(effacer))
        .route("/api/history/clear", ecriture(tout_supprimer))
        .route("/api/attachments", ecriture(joindre))
        .route("/api/attachments/{conversation}/{fichier}", lecture(piece_jointe))
        .route(
            "/media/attachments/{conversation}/{fichier}",
            lecture(piece_jointe_signee),
        )
        .route("/media/previews/{conversation}", lecture(couverture))
        // Les projets et les préférences.
        .route("/api/projects", lecture(projets_liste))
        .route("/api/projects/save", ecriture(projet_enregistrer))
        .route("/api/projects/delete", ecriture(projet_supprimer))
        .route("/api/projects/move", ecriture(projet_deplacer))
        .route("/api/preferences", ecriture(preferences_changer))
        // Les prises.
        .route("/api/gallery/{conversation}", lecture(galerie))
        .route("/api/gallery/{conversation}/{creation}", lecture(creation))
        .route("/api/gallery/{conversation}/{creation}/{sortie}", lecture(original_api))
        .route("/api/gallery/persist", ecriture(galerie_ecrire))
        .route("/api/gallery/mark", ecriture(marquer))
        .route("/api/gallery/thumbnail", ecriture(vignette_recue))
        .route("/api/gallery/thumbnail-colors", ecriture(couleurs_recues))
        .route("/api/distribution/import", ecriture(image_importee))
        .route("/api/project-gallery/{projet}", lecture(galerie_projet))
        .route("/api/library", lecture(bibliotheque))
        .route("/api/takes/preview", lecture(apercu_numeros))
        .route("/api/takes/conversations", lecture(prises_par_conversation))
        .route("/api/takes/restore", ecriture(prise_rendre))
        .route("/api/takes/erase", ecriture(prise_effacer))
        .route("/api/studio/delete", ecriture(studio_supprimer))
        .route("/media/generated/{conversation}/{creation}/{sortie}", lecture(original))
        .route(
            "/media/pictures/{conversation}/{creation}/{sortie}",
            lecture(image_d_objet),
        )
}

// ——— Ce que les routes partagent ———

/// L'onglet qui demande (`X-Axolithe-Tab`), pour le journal.
fn onglet(entetes: &HeaderMap) -> String {
    let texte = entetes
        .get("x-axolithe-tab")
        .and_then(|valeur| valeur.to_str().ok())
        .unwrap_or_default();
    axolithe_store::texte::debut(texte, 64).to_string()
}

/// Si un travail d'un de ces genres tourne ou attend.
fn occupe(etat: &Etat, genres: &[Genre]) -> bool {
    etat.file.en_cours().iter().any(|(genre, _)| genres.contains(genre))
}

/// Ce qui retient une suppression, sans les réponses : celle d'un agent en fond s'arrête avec sa conversation.
const SANS_LES_REPONSES: &[Genre] = &[
    Genre::Creation,
    Genre::ExportBobine,
    Genre::DemandeChat,
    Genre::ChargementModeleChat,
];

/// Une création en cours : la carte est prise, ses fichiers et ses prises s'écrivent.
fn creation_en_cours(etat: &Etat) -> bool {
    occupe(etat, &[Genre::Creation, Genre::ExportBobine])
}

fn refus(code: Code) -> crate::reponse::Erreur {
    Probleme::new(code).into()
}

async fn preferences_actuelles(etat: &Etat) -> Result<Value, Probleme> {
    Ok(preferences::relire(
        reglages::lire(&etat.base, Cle::Preferences).await?.as_ref(),
    ))
}

pub(crate) async fn historique_garde(etat: &Etat) -> Result<bool, Probleme> {
    Ok(preferences::garde_l_historique(&preferences_actuelles(etat).await?))
}

async fn exiger_historique(etat: &Etat) -> Result<(), Probleme> {
    if historique_garde(etat).await? {
        Ok(())
    } else {
        Err(Probleme::new(Code::HistoriqueDesactive))
    }
}

#[cfg(test)]
mod essais;

fn ok(valeur: &Value) -> Resultat {
    Ok(json(StatusCode::OK, valeur))
}

/// Les dossiers que les corbeilles touchent.
fn lieux(etat: &Etat) -> (std::path::PathBuf, std::path::PathBuf, std::path::PathBuf) {
    (
        etat.dossiers.historique.clone(),
        etat.dossiers.sorties.clone(),
        etat.dossiers.donnees.clone(),
    )
}

/// Ce que le serveur fait des fiches à son lancement : les pièces jointes de conversations jamais enregistrées
/// (30 jours après), ce qui a attendu 30 jours dans les corbeilles, et ce que Windows tenait au passage d'avant.
pub async fn au_lancement(etat: &Etat) {
    let historique = etat.dossiers.historique.clone();
    let elaguees = etat
        .base
        .faire(move |connexion| {
            let maintenant = axolithe_store::instants::maintenant_ms();
            conversations::elaguer_jamais_enregistrees(connexion, &historique, &[], maintenant)
        })
        .await;
    match elaguees {
        Ok(0) => {}
        Ok(elaguees) => tracing::info!("au lancement : {elaguees} dossier(s) de pièces jointes effacés"),
        Err(erreur) => tracing::warn!("pièces jointes jamais enregistrées : {erreur}"),
    }
    passer_les_corbeilles(etat).await;
}

/// Ce qui a attendu 30 jours dans les corbeilles des conversations, des prises et des bobines, effacé pour de bon, et ce que
/// Windows tenait au passage d'avant ; les anciens résultats de l'agent, au même âge.
async fn passer_les_corbeilles(etat: &Etat) {
    let session = etat.session.clone();
    let (historique, sorties, donnees) = lieux(etat);
    let occupe = creation_en_cours(etat);
    let fait = etat
        .base
        .faire(move |connexion| {
            let maintenant = axolithe_store::instants::maintenant_ms();
            let dossiers = corbeille::Dossiers {
                historique: &historique,
                sorties: &sorties,
                donnees: &donnees,
            };
            corbeille::purger(connexion, &session, &dossiers, maintenant, occupe)
        })
        .await;
    match fait {
        Ok((purgees, suites)) => {
            apres_un_effacement(etat, &suites).await;
            if purgees > 0 {
                tracing::info!("corbeilles : {purgees} fiche(s) effacée(s) après 30 jours");
            }
        }
        Err(erreur) => tracing::warn!("corbeilles : {erreur}"),
    }
    match bobines::vider_corbeille(&etat.base, axolithe_store::instants::maintenant_ms()).await {
        Ok(parties) if !parties.is_empty() => {
            tracing::info!("corbeilles : {} bobine(s) effacée(s) après 30 jours", parties.len());
        }
        Ok(_) => {}
        Err(erreur) => tracing::warn!("corbeille des bobines : {erreur}"),
    }
    let donnees = etat.dossiers.donnees.clone();
    let elaguer = move || conversations::elaguer_anciens_resultats(&donnees, axolithe_store::instants::maintenant_ms());
    match tokio::task::spawn_blocking(elaguer).await {
        Ok(partis) if partis > 0 => tracing::info!("anciens résultats de l'agent : {partis} effacé(s) après 30 jours"),
        Ok(_) => {}
        Err(erreur) => tracing::warn!("anciens résultats de l'agent : {erreur}"),
    }
}

/// Une version à l'essai garde la copie de la base qui la ferait revenir : ce qui s'est effacé d'ici là en part dès qu'elle est
/// confirmée.
async fn finir_apres_l_essai(etat: &Etat) {
    const TOUTES_LES: std::time::Duration = std::time::Duration::from_secs(1);
    let mut essayee = false;
    while axolithe_store::effacement::a_l_essai(&etat.dossiers.donnees) {
        essayee = true;
        tokio::select! {
            () = tokio::time::sleep(TOUTES_LES) => {}
            () = etat.arret.annulee() => return,
        }
    }
    let finir = |connexion: &mut _| Ok(axolithe_store::effacement::finir(connexion));
    if essayee && let Err(erreur) = etat.base.faire(finir).await {
        tracing::warn!("effacements d'avant la confirmation : {erreur}");
    }
}

/// Les corbeilles regardées toutes les six heures tant qu'Axolithe reste ouvert, pas seulement à son lancement ;
/// jamais sous une création, une réponse ou un modèle qui change : dix minutes plus tard alors. Finit à l'arrêt.
pub async fn corbeilles_en_continu(etat: Etat) {
    const TOUTES_LES: std::time::Duration = std::time::Duration::from_secs(6 * 3600);
    const REMIS_DE: std::time::Duration = std::time::Duration::from_secs(10 * 60);
    finir_apres_l_essai(&etat).await;
    let mut attente = TOUTES_LES;
    loop {
        tokio::select! {
            () = tokio::time::sleep(attente) => {}
            () = etat.arret.annulee() => return,
        }
        let pris = &[
            Genre::Creation,
            Genre::ExportBobine,
            Genre::ReponseChat,
            Genre::DemandeChat,
            Genre::ChargementModeleChat,
        ];
        if occupe(&etat, pris) {
            attente = REMIS_DE;
            continue;
        }
        passer_les_corbeilles(&etat).await;
        attente = TOUTES_LES;
    }
}

// ——— Les adresses des médias et ce que la page lit d'une prise ———

pub(crate) fn adresse(etat: &Etat, genre: &str, id: &str, partie: &str) -> String {
    format!("/media/{genre}/{id}?key={}", cle_media(&etat.secret_medias, id, partie))
}

/// Ce que la page lit d'une création (`galleryView`) : l'adresse de chaque original, sa vignette, l'image d'un
/// objet en 3D, le film et l'onde d'une vidéo ou d'un son, les couleurs de sa vignette.
pub(crate) fn vue_galerie(
    etat: &Etat,
    mut vue: Map<String, Value>,
    connues: &HashMap<String, vignettes::Etat>,
) -> Value {
    let texte = |cle: &str| vue.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
    let (conversation, id) = (texte("conversationId"), texte("id"));
    let native = texte("provider") == "native";
    let media = texte("mediaType");
    if let Some(Value::Array(sorties)) = vue.get_mut("outputs") {
        for (rang, sortie) in sorties.iter_mut().enumerate() {
            let Some(objet) = sortie.as_object_mut() else {
                continue;
            };
            if !native || objet.contains_key("removed") || objet.contains_key("gone") {
                continue;
            }
            let lieu = format!("{conversation}/{id}/{rang}");
            let connue = connues.get(&vignettes::nom(&conversation, &id, rang));
            // Une vignette qui a son fichier (une version) ; ses couleurs peuvent venir avant elle.
            let version = connue.and_then(|connue| connue.version);
            objet.insert(
                "originalUrl".into(),
                json!(adresse(etat, "generated", &lieu, "generated")),
            );
            if let Some(version) = version {
                let url = format!(
                    "{}&v={}",
                    adresse(etat, "thumbs", &lieu, "thumb"),
                    vignettes::version_dans_l_adresse(version)
                );
                objet.insert("thumbUrl".into(), json!(url));
            }
            if media == "object" {
                let image = adresse(etat, "pictures", &lieu, "picture");
                objet.insert("pictureUrl".into(), json!(image));
                if version.is_none() {
                    objet.insert("thumbUrl".into(), json!(image));
                }
            }
            if media == "video" || media == "audio" {
                objet.insert("filmUrl".into(), json!(adresse(etat, "films", &lieu, "film")));
            }
            if media == "audio" {
                objet.insert("waveUrl".into(), json!(adresse(etat, "waves", &lieu, "wave")));
            }
            if let Some(couleurs) = connue.and_then(|connue| connue.couleurs.clone()) {
                objet.insert("colors".into(), json!(couleurs));
            }
        }
    }
    Value::Object(vue)
}

/// Une création avec ses sorties dont le fichier a été effacé à la main dites `gone` (`marked`).
fn marquee(mut creation: Map<String, Value>, presence: &Presence) -> Map<String, Value> {
    let nombre = creation.get("outputs").and_then(Value::as_array).map_or(0, Vec::len);
    let parties: Vec<bool> = (0..nombre).map(|rang| presence.partie(&creation, rang)).collect();
    if let Some(Value::Array(sorties)) = creation.get_mut("outputs") {
        for (sortie, partie) in sorties.iter_mut().zip(&parties) {
            if *partie && let Some(objet) = sortie.as_object_mut() {
                objet.insert("gone".into(), json!(true));
            }
        }
    }
    if !parties.is_empty() && parties.iter().all(|partie| *partie) {
        creation.insert("gone".into(), json!(true));
    }
    creation
}

/// Les créations sans celles dont plus aucun fichier n'est là (`shown`).
fn montrees(creations: Vec<Map<String, Value>>, presence: &Presence) -> Vec<Map<String, Value>> {
    creations
        .into_iter()
        .map(|creation| marquee(creation, presence))
        .filter(|creation| {
            creation
                .get("outputs")
                .and_then(Value::as_array)
                .is_some_and(|sorties| sorties.iter().any(|sortie| sortie.get("gone").is_none()))
        })
        .collect()
}

/// Ce que la page lit d'une conversation (`historyView`) : l'adresse de sa couverture, et de chaque image jointe.
pub(crate) fn vue_historique(etat: &Etat, mut fiche: Value) -> Value {
    let id = fiche.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    let Some(objet) = fiche.as_object_mut() else {
        return fiche;
    };
    if objet.get("preview").is_some_and(|apercu| !apercu.is_null()) {
        objet.insert(
            "previewUrl".into(),
            json!(adresse(etat, "previews", &id, "conversation-preview")),
        );
    }
    if let Some(Value::Array(messages)) = objet.get_mut("messages") {
        for message in messages {
            let Some(Value::Array(parties)) = message.get_mut("content") else {
                continue;
            };
            for partie in parties {
                let fichier = partie
                    .get("file")
                    .and_then(Value::as_str)
                    .filter(|_| partie.get("type").and_then(Value::as_str) == Some("image_url"))
                    .map(str::to_string);
                if let (Some(fichier), Some(partie)) = (fichier, partie.as_object_mut()) {
                    let lieu = format!("{id}/{fichier}");
                    partie.insert("view".into(), json!(adresse(etat, "attachments", &lieu, "attachment")));
                }
            }
        }
    }
    fiche
}

pub(crate) async fn connues(etat: &Etat) -> Result<HashMap<String, vignettes::Etat>, Probleme> {
    etat.base.faire(|connexion| vignettes::connues(connexion)).await
}

async fn presence(etat: &Etat) -> Presence {
    let sorties = etat.dossiers.sorties.clone();
    tokio::task::spawn_blocking(move || Presence::lire(&sorties))
        .await
        .unwrap_or_else(|_| Presence::lire(std::path::Path::new("")))
}

/// Un fichier servi tel quel, entier ou par plages (`fichier_servi`). `immuable` : l'original d'une prise, que le
/// navigateur garde pour de bon (une création n'est jamais réécrite sous la même adresse) ; pas dans la minute qui
/// suit son écriture, sa fiche y entre juste après la création.
async fn servir_fichier(entetes: &HeaderMap, chemin: &std::path::Path, mime: &str, immuable: bool) -> Resultat {
    let mut reponse = fichier_servi::servir(chemin, mime, entetes).await?;
    let pose = std::fs::metadata(chemin)
        .and_then(|info| info.modified())
        .ok()
        .and_then(|quand| std::time::SystemTime::now().duration_since(quand).ok())
        .is_some_and(|age| age > std::time::Duration::from_secs(60));
    let servi = matches!(reponse.status(), StatusCode::OK | StatusCode::PARTIAL_CONTENT);
    if immuable && pose && servi {
        reponse.headers_mut().insert(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, max-age=31536000, immutable"),
        );
    }
    Ok(reponse)
}

/// Des octets déjà lus, servis entiers (la couverture d'une conversation).
fn octets_servis(contenu: Vec<u8>, mime: &str) -> Response {
    let longueur = contenu.len();
    let mut reponse = Response::new(Body::from(contenu));
    if let Ok(valeur) = axum::http::HeaderValue::from_str(mime) {
        reponse.headers_mut().insert(axum::http::header::CONTENT_TYPE, valeur);
    }
    reponse.headers_mut().insert(
        axum::http::header::CONTENT_LENGTH,
        axum::http::HeaderValue::from(longueur),
    );
    reponse
}

fn questions(question: &HashMap<String, String>, nom: &str) -> Option<String> {
    question.get(nom).cloned()
}

// ——— Ce que les autres fiches disent des prises ———

/// Les références tirées de prises effacées pour de bon, retirées avec elles (`eraseAround`) ; une erreur va au
/// journal, jamais en travers de l'effacement fait.
async fn retirer_references(etat: &Etat, origines: &[String]) {
    if origines.is_empty() {
        return;
    }
    if let Err(erreur) = references::retirer_par_origines(&etat.base, &etat.dossiers.donnees, origines).await {
        tracing::warn!("références des prises effacées : {erreur}");
    }
}

/// Des conversations sont effacées pour de bon : le moteur ne les garde plus en tête, les références tirées de leurs prises
/// partent, et les fenêtres relisent celles qui les citaient.
async fn apres_un_effacement(etat: &Etat, suites: &corbeille::Suites) {
    if !suites.effacees.is_empty() {
        etat.moteurs.chat.oublier_la_conversation();
        super::memoire::dire_la_liste(etat);
    }
    retirer_references(etat, &suites.origines).await;
    let touchees = suites.touchees.clone();
    let resumes = etat.base.faire(move |connexion| {
        let resumes = touchees.iter().map(|id| conversations::resume_de(connexion, id));
        resumes.collect::<Result<Vec<_>, _>>()
    });
    match resumes.await {
        Ok(resumes) => {
            for resume in resumes.iter().flatten() {
                let dite = json!({
                    "id": resume["id"], "revision": resume["revision"], "title": resume["title"],
                    "echec": resume["echec"], "aRelire": true,
                });
                etat.fil.publier(Evenement::Conversation, dite);
            }
        }
        Err(erreur) => tracing::warn!("conversations qui en citaient une effacée : {erreur}"),
    }
}

/// Les créations avec les noms des bobines qui les emploient, d'où qu'elles soient (`withMontages`) : la question
/// « Supprimer la prise 12 ? » les dit avant qu'une prise parte. `par_sortie` : chaque sortie d'une création qui en a
/// plusieurs. Des bobines qui ne se lisent pas n'en disent aucune.
async fn avec_bobines(etat: &Etat, creations: Vec<Map<String, Value>>, par_sortie: bool) -> Vec<Map<String, Value>> {
    if creations.is_empty() {
        return creations;
    }
    let lus = bobines::utilisations(&etat.base, par_sortie).await.unwrap_or_default();
    let index: HashMap<String, Vec<String>> = lus.into_iter().collect();
    creations
        .into_iter()
        .map(|mut creation| {
            let texte = |cle: &str| {
                creation
                    .get(cle)
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string()
            };
            let cle = format!("{}/{}", texte("conversationId"), texte("id"));
            let nombre = creation.get("outputs").and_then(Value::as_array).map_or(0, Vec::len);
            if par_sortie && nombre > 1 {
                if let Some(Value::Array(sorties)) = creation.get_mut("outputs") {
                    for (rang, sortie) in sorties.iter_mut().enumerate() {
                        if let (Some(noms), Some(objet)) = (index.get(&format!("{cle}/{rang}")), sortie.as_object_mut())
                        {
                            objet.insert("montages".into(), json!(noms));
                        }
                    }
                }
            } else {
                let cherchee = if par_sortie { format!("{cle}/0") } else { cle };
                if let Some(noms) = index.get(&cherchee).filter(|noms| !noms.is_empty()) {
                    creation.insert("montages".into(), json!(noms));
                }
            }
            creation
        })
        .collect()
}

/// Ces prises comme la page les lit, sans celles dont plus aucun fichier n'est là, chacune avec ses bobines.
pub(crate) async fn vues_des_prises(
    etat: &Etat,
    creations: Vec<Map<String, Value>>,
    par_sortie: bool,
) -> Result<Vec<Value>, Probleme> {
    let presence = presence(etat).await;
    let connues = connues(etat).await?;
    Ok(avec_bobines(etat, montrees(creations, &presence), par_sortie)
        .await
        .into_iter()
        .map(|creation| vue_galerie(etat, creation, &connues))
        .collect())
}

/// Les bobines que « Enregistrer » a mises aux Archives, la dernière mise d'abord.
async fn bobines_des_archives(etat: &Etat) -> Vec<Value> {
    let mut archivees = bobines::lister(&etat.base).await.unwrap_or_default();
    archivees.retain(|bobine| bobine.get("archived").is_some());
    let mise = |bobine: &Value| bobine["archived"]["at"].as_str().unwrap_or_default().to_string();
    archivees.sort_by_key(|bobine| std::cmp::Reverse(mise(bobine)));
    archivees
}

// ——— Les conversations ———

async fn historique(State(etat): State<Etat>) -> Resultat {
    exiger_historique(&etat).await?;
    let liste = etat.base.faire(|connexion| conversations::liste(connexion)).await?;
    let vues: Vec<Value> = liste.into_iter().map(|fiche| vue_historique(&etat, fiche)).collect();
    ok(&json!({ "conversations": vues }))
}

async fn conversation(State(etat): State<Etat>, Path(id): Path<String>) -> Resultat {
    // Historique éteint : ce que sa dernière réponse en tient, pour la page qui la suit.
    if !historique_garde(&etat).await?
        && let Some(gardee) = etat.boucle().gardee(&id).await
    {
        return ok(&gardee);
    }
    exiger_historique(&etat).await?;
    let historique = etat.dossiers.historique.clone();
    let fiche = etat
        .base
        .faire(move |connexion| {
            let mut fiche = conversations::lire(connexion, &historique, &id)?;
            if let Some(messages) = fiche["messages"].as_array_mut() {
                axolithe_store::souvenirs::etapes::poser(connexion, &id, messages)?;
            }
            Ok(fiche)
        })
        .await?;
    ok(&vue_historique(&etat, fiche))
}

async fn corbeille_historique(State(etat): State<Etat>) -> Resultat {
    let (conversations, prises) = etat
        .base
        .faire(|connexion| {
            Ok((
                conversations::corbeille(connexion)?,
                corbeille::prises_a_la_corbeille(connexion)?,
            ))
        })
        .await?;
    let montages = bobines::a_la_corbeille(&etat.base).await?;
    ok(&json!({
        "conversations": conversations,
        "takes": prises,
        "montages": montages,
        "days": conversations::JOURS_CORBEILLE,
    }))
}

async fn lire_corps(requete: Request) -> Result<(HeaderMap, Map<String, Value>), Probleme> {
    let (parties, corps) = requete.into_parts();
    let objet = corps::objet(&parties.headers, corps, corps::LIMITE).await?;
    Ok((parties.headers, objet))
}

async fn enregistrer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    exiger_historique(&etat).await?;
    let options = conversations::Options {
        onglet: onglet(&entetes),
        exiger_projet: true,
    };
    let (historique, session) = (etat.dossiers.historique.clone(), etat.session.clone());
    let (revenue, enregistree) = etat
        .base
        .faire(move |connexion| {
            let id = conversations::verifier_id(corps.get("id"))?;
            let revient = conversations::a_la_corbeille(connexion, &id)?;
            let enregistree = corbeille::enregistrer(connexion, &session, &historique, &corps, &options);
            // Sortie de la corbeille même quand la page doit d'abord la relire.
            let revenue = conversations::resume_de(connexion, &id)?.filter(|_| revient);
            Ok((revenue, enregistree))
        })
        .await?;
    if let Some(revenue) = revenue {
        dire_la_conversation(&etat, &revenue);
        super::file::dire(&etat).await;
    }
    let resume = enregistree?;
    let id = resume["id"].as_str().unwrap_or_default();
    super::lectures::suivre_la_conversation(&etat, id).await?;
    etat.boucle().suivre_la_conversation(id).await?;
    ok(&json!({ "conversation": vue_historique(&etat, resume) }))
}

/// Une conversation rendue, renommée ou déplacée, dite aux autres fenêtres : son nom et son projet d'avant y restaient.
pub(crate) fn dire_la_conversation(etat: &Etat, resume: &Value) {
    etat.fil.publier(
        Evenement::Conversation,
        json!({
            "id": resume["id"], "revision": resume["revision"], "title": resume["title"], "echec": resume["echec"],
            "projet": resume["projectId"],
        }),
    );
}

async fn renommer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    exiger_historique(&etat).await?;
    let resume = etat
        .base
        .faire(move |connexion| {
            let id = corps.get("id").cloned().unwrap_or(Value::Null);
            conversations::renommer(connexion, &id, corps.get("title"), false)
        })
        .await?;
    dire_la_conversation(&etat, &resume);
    ok(&json!({ "conversation": vue_historique(&etat, resume) }))
}

async fn supprimer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    if corps.get("confirm") != Some(&Value::Bool(true)) {
        return Err(refus(Code::ConfirmerSuppressionConversation));
    }
    let id = conversations::verifier_id(corps.get("id"))?;
    if occupe(&etat, SANS_LES_REPONSES) || etat.boucle().repond(Some(&id)).await {
        return Err(refus(Code::AttendreAvantSuppressionConversation));
    }
    let raison = corps
        .get("reason")
        .and_then(Value::as_str)
        .and_then(Raison::lire)
        .filter(|raison| raison.automatique())
        .unwrap_or(Raison::Utilisateur);
    // Ses agents en fond s'arrêtent avec elle ; une réponse d'ailleurs, elle, la retient, et n'en arrête aucun pour rien.
    if occupe(&etat, &[Genre::ReponseChat]) && etat.boucle().au_modele_ailleurs(&id).await {
        return Err(refus(Code::AttendreAvantSuppressionConversation));
    }
    if !raison.automatique() {
        etat.boucle()
            .arreter_ceux_en_fond(|principale, _| principale == id)
            .await;
    }
    if occupe(&etat, &[Genre::ReponseChat]) {
        return Err(refus(Code::AttendreAvantSuppressionConversation));
    }
    if !raison.automatique() {
        etat.boucle().arreter_avant_la_corbeille(Some(&id)).await;
    }
    // Ce que le modèle en gardait pour son retour d'une création part avec elle.
    etat.moteurs.chat.oublier_la_conversation();
    let onglet = onglet(&entetes);
    let session = etat.session.clone();
    let historique = etat.dossiers.historique.clone();
    let cible = id.clone();
    let mise = etat
        .base
        .faire(move |connexion| {
            let transaction = connexion.transaction().sql()?;
            if raison.automatique()
                && corbeille::refuser_si_elle_a_du_contenu(
                    &transaction,
                    &session,
                    &historique,
                    &cible,
                    raison,
                    &onglet,
                )?
            {
                transaction.commit().sql()?;
                return Err(Probleme::new(Code::ConversationAvecContenu));
            }
            let mise = conversations::mettre_a_la_corbeille(&transaction, &cible, raison, &onglet)?;
            transaction.commit().sql()?;
            Ok(mise)
        })
        .await?;
    etat.session.oublier_conversation(&id);
    if mise {
        etat.createur.oublier_conversation(&id);
        etat.distant.oublier_les_propositions(Some(&id));
    }
    // Ce qu'elle laissait tourner s'arrête avec elle.
    if mise || !raison.automatique() {
        etat.programmes
            .arreter_ceux_de(Some(&id), axolithe_outils::programmes::Cause::Conversation)
            .await;
        super::lectures::mettre_en_pause(&etat, Some(id.clone())).await;
    }
    // Les autres fenêtres la retirent de leur liste (sans révision : elle n'y est plus).
    if mise {
        etat.fil.publier(Evenement::Conversation, json!({ "id": id }));
        super::memoire::dire_la_liste(&etat);
        super::file::dire(&etat).await;
    }
    ok(&json!({ "deleted": id, "trashed": mise }))
}

async fn rendre(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    let onglet = onglet(&entetes);
    let id = corps.get("id").cloned().unwrap_or(Value::Null);
    let demande = id.clone();
    let session = etat.session.clone();
    let resume = etat
        .base
        .faire(move |connexion| corbeille::rendre_conversation(connexion, &session, Some(&demande), &onglet))
        .await?;
    dire_la_conversation(&etat, &resume);
    // Ses messages encore à lire par la mémoire le seront.
    etat.a_retenir.sonner();
    super::memoire::dire_la_liste(&etat);
    // Ce qu'elle attendait de la file l'attend de nouveau.
    super::file::dire(&etat).await;
    ok(&json!({ "restored": id, "conversation": vue_historique(&etat, resume) }))
}

async fn effacer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    if corps.get("confirm") != Some(&Value::Bool(true)) {
        return Err(refus(Code::ConfirmerEffacementConversation));
    }
    let id = conversations::verifier_id(corps.get("id"))?;
    let onglet = onglet(&entetes);
    let session = etat.session.clone();
    let (historique, sorties, donnees) = lieux(&etat);
    let occupe = creation_en_cours(&etat);
    let efface = etat
        .base
        .faire(move |connexion| {
            let dossiers = corbeille::Dossiers {
                historique: &historique,
                sorties: &sorties,
                donnees: &donnees,
            };
            let pourquoi = Pourquoi {
                raison: "user",
                evenement: "effacée",
                onglet: &onglet,
            };
            corbeille::effacer_conversation(connexion, &session, &dossiers, &id, &pourquoi, occupe)
        })
        .await?;
    if let Some(suites) = &efface {
        apres_un_effacement(&etat, suites).await;
    }
    effacee(efface.is_some())
}

/// La fenêtre garde sur le disque les images qu'elle a montrées (`immutable`) : elle les oublie avec ce qui s'efface pour de bon.
fn effacee(faite: bool) -> Resultat {
    let mut reponse = ok(&json!({ "erased": faite }))?;
    let entetes = reponse.headers_mut();
    entetes.insert("clear-site-data", axum::http::HeaderValue::from_static("\"cache\""));
    Ok(reponse)
}

async fn tout_supprimer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    if corps.get("confirm") != Some(&Value::Bool(true)) {
        return Err(refus(Code::ConfirmerSuppressionHistorique));
    }
    if occupe(&etat, SANS_LES_REPONSES) || etat.boucle().repond(None).await {
        return Err(refus(Code::AttendreAvantSuppressionHistorique));
    }
    etat.boucle().arreter_avant_la_corbeille(None).await;
    if occupe(&etat, &[Genre::ReponseChat]) {
        return Err(refus(Code::AttendreAvantSuppressionHistorique));
    }
    let onglet = onglet(&entetes);
    let mises = etat
        .base
        .faire(move |connexion| conversations::tout_a_la_corbeille(connexion, &onglet))
        .await?;
    etat.session.vider();
    etat.createur.vider();
    etat.distant.oublier_les_propositions(None);
    etat.programmes
        .arreter_ceux_de(None, axolithe_outils::programmes::Cause::Conversation)
        .await;
    super::lectures::mettre_en_pause(&etat, None).await;
    etat.moteurs.chat.oublier_la_conversation();
    // Le conditionnement des prompts récents est fait d'eux : il part aussi.
    let cache = etat.dossiers.donnees.join("generation-cache").join("conditioning");
    if let Err(erreur) = tokio::fs::remove_dir_all(&cache).await
        && erreur.kind() != std::io::ErrorKind::NotFound
    {
        tracing::warn!("cache des prompts non vidé : {erreur}");
    }
    // Les autres fenêtres relisent leur liste, d'un seul mot : une par conversation, elles la reliraient mille fois.
    etat.fil.publier(Evenement::Conversation, json!({ "toutes": true }));
    super::memoire::dire_la_liste(&etat);
    super::file::dire(&etat).await;
    ok(&json!({ "cleared": true, "trashed": mises }))
}

/// Une image jointe telle que l'utilisateur l'a donnée, gardée avant que le message parte.
async fn joindre(State(etat): State<Etat>, requete: Request) -> Resultat {
    if etat.arret.est_annulee() {
        return Err(refus(Code::ApplicationOccupee));
    }
    let (parties, corps) = requete.into_parts();
    let id = parties
        .headers
        .get("x-conversation-id")
        .and_then(|valeur| valeur.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let limite = conversations::ORIGINAL_MAX;
    let mut octets = Vec::new();
    let mut corps = corps;
    while let Some(morceau) = corps.frame().await {
        let morceau = morceau.map_err(Probleme::interne)?;
        if let Some(donnees) = morceau.data_ref() {
            if octets.len() + donnees.len() > limite {
                return Err(refus(Code::ImageJointeTropLourde));
            }
            octets.extend_from_slice(donnees);
        }
    }
    let historique = etat.dossiers.historique.clone();
    let cible = id.clone();
    let gardee = tokio::task::spawn_blocking(move || conversations::ajouter_original(&historique, &cible, &octets))
        .await
        .map_err(Probleme::interne)??;
    let fichier = gardee["file"].as_str().unwrap_or_default().to_string();
    let mut reponse = gardee;
    if let Some(objet) = reponse.as_object_mut() {
        let lieu = format!("{id}/{fichier}");
        objet.insert("view".into(), json!(adresse(&etat, "attachments", &lieu, "attachment")));
    }
    Ok(json(StatusCode::CREATED, &reponse))
}

async fn servir_piece(etat: &Etat, entetes: &HeaderMap, id: &str, fichier: &str) -> Resultat {
    let historique = etat.dossiers.historique.clone();
    let (id, fichier) = (id.to_string(), fichier.to_string());
    let (chemin, mime) = tokio::task::spawn_blocking(move || conversations::piece_jointe(&historique, &id, &fichier))
        .await
        .map_err(Probleme::interne)??;
    servir_fichier(entetes, &chemin, mime, false).await
}

async fn piece_jointe(
    State(etat): State<Etat>,
    entetes: HeaderMap,
    Path((id, fichier)): Path<(String, String)>,
) -> Resultat {
    servir_piece(&etat, &entetes, &id, &fichier).await
}

fn cle_donnee(question: &HashMap<String, String>) -> String {
    questions(question, "key").unwrap_or_default()
}

async fn piece_jointe_signee(
    State(etat): State<Etat>,
    entetes: HeaderMap,
    Path((id, fichier)): Path<(String, String)>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    cle_media_valide(
        &etat.secret_medias,
        &cle_donnee(&question),
        &format!("{id}/{fichier}"),
        "attachment",
    )?;
    servir_piece(&etat, &entetes, &id, &fichier).await
}

/// Ce que montre la couverture d'une conversation : sa vignette quand il y en a une, sinon l'image elle-même.
async fn couverture(
    State(etat): State<Etat>,
    Path(id): Path<String>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    cle_media_valide(&etat.secret_medias, &cle_donnee(&question), &id, "conversation-preview")?;
    exiger_historique(&etat).await?;
    let session = etat.session.clone();
    let (historique, sorties, donnees) = lieux(&etat);
    let trouvee = etat
        .base
        .faire(move |connexion| {
            axolithe_store::couverture::couverture(connexion, &session, &historique, &sorties, &donnees, &id)
        })
        .await?;
    match trouvee {
        Some(trouvee) => Ok(octets_servis(trouvee.octets, trouvee.mime)),
        None => {
            // Rien à montrer (des vidéos sans vignette encore) : une réponse vide, que la page lit « pas de couverture ».
            let mut reponse = Response::new(Body::empty());
            *reponse.status_mut() = StatusCode::NO_CONTENT;
            Ok(reponse)
        }
    }
}

// ——— Les projets et les préférences ———

async fn projets_liste(State(etat): State<Etat>) -> Resultat {
    let liste = etat.base.faire(|connexion| projets::liste(connexion)).await?;
    ok(&json!({ "projects": liste }))
}

/// Les projets, dits aux autres fenêtres : écrire dans un projet supprimé par l'une était refusé à l'autre.
async fn dire_les_projets(etat: &Etat) -> Result<(), Probleme> {
    let liste = etat.base.faire(|connexion| projets::liste(connexion)).await?;
    etat.fil.publier(Evenement::Projets, json!({ "projects": liste }));
    Ok(())
}

async fn projet_enregistrer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    let projet = etat
        .base
        .faire(move |connexion| projets::enregistrer(connexion, &corps))
        .await?;
    dire_les_projets(&etat).await?;
    ok(&json!({ "project": projet }))
}

async fn projet_supprimer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    if corps.get("confirm") != Some(&Value::Bool(true)) {
        return Err(refus(Code::ConfirmerSuppressionProjet));
    }
    let id = projets::verifier_id(corps.get("id"))?;
    if id == projets::INBOX {
        return Err(refus(Code::SansProjetGarde));
    }
    if occupe(&etat, &[Genre::Creation, Genre::DemandeChat]) || etat.boucle().repond(None).await {
        return Err(refus(Code::OperationEnCours));
    }
    etat.base
        .faire({
            let id = id.clone();
            move |connexion| projets::exiger(connexion, &id)
        })
        .await?;
    // Comme pour déplacer une seule de ses conversations : la commande acceptée ensuite irait dans le dossier d'un projet parti.
    if etat.boucle().pas_fini_dans(&id).await {
        return Err(refus(Code::ProjetPasFiniSupprimer));
    }
    // Les agents en fond de ses conversations y travaillaient : ils s'arrêtent avec lui.
    etat.boucle().arreter_ceux_en_fond(|_, projet| projet == id).await;
    if occupe(&etat, &[Genre::ReponseChat]) {
        return Err(refus(Code::OperationEnCours));
    }
    // Les références, ce qui attend dans la file et la Distribution suivent d'abord : une suppression arrêtée après eux
    // laisse le projet, ses conversations et leurs prises, et se refait entière. Les bobines ne sont à aucun projet.
    references::deplacer_projet(&etat.base, &id, projets::INBOX).await?;
    let parti = id.clone();
    etat.base
        .faire(move |connexion| axolithe_store::file_creations::deplacer_projet(connexion, &parti, projets::INBOX))
        .await?;
    distribution::deplacer_projet(&etat.base, &id, projets::INBOX).await?;
    let onglet = onglet(&entetes);
    let session = etat.session.clone();
    let cible = id.clone();
    let deplacees = etat
        .base
        .faire(move |connexion| corbeille::supprimer_projet(connexion, &session, &cible, &onglet))
        .await?;
    super::file::dire(&etat).await;
    dire_les_projets(&etat).await?;
    super::memoire::dire_la_liste(&etat);
    let vues: Vec<Value> = deplacees
        .into_iter()
        .map(|resume| vue_historique(&etat, resume))
        .collect();
    ok(&json!({ "deleted": id, "moved": vues }))
}

async fn projet_deplacer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    exiger_historique(&etat).await?;
    let deplacee = conversations::verifier_id(corps.get("id"))?;
    if occupe(&etat, &[Genre::Creation, Genre::ReponseChat, Genre::DemandeChat])
        || etat.boucle().travaille(Some(&deplacee)).await
    {
        return Err(refus(Code::OperationEnCours));
    }
    // Un tour qui attend garde le dossier du projet où il a commencé : la commande acceptée ensuite y irait.
    if etat.boucle().pas_fini(&deplacee).await {
        return Err(refus(Code::ConversationPasFinieDeplacer));
    }
    let onglet = onglet(&entetes);
    let session = etat.session.clone();
    let resume = etat
        .base
        .faire(move |connexion| {
            let id = corps.get("id").cloned().unwrap_or(Value::Null);
            let projet = corps.get("projectId").cloned().unwrap_or(Value::Null);
            corbeille::deplacer(connexion, &session, &id, &projet, &onglet)
        })
        .await?;
    dire_la_conversation(&etat, &resume);
    ok(&json!({ "conversation": vue_historique(&etat, resume) }))
}

async fn preferences_changer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    // (Ce qui est refusé pour lui-même se dit d'abord.)
    preferences::changer(&preferences_actuelles(&etat).await?, &corps)?;
    if corps.contains_key("saveHistory") && creation_en_cours(&etat) {
        return Err(refus(Code::AttendreFinGeneration));
    }
    let des_cartes = corps.contains_key("gpus");
    let de_la_memoire = corps.contains_key("memory") || corps.contains_key("saveHistory");
    let suivantes = reglages::changer(&etat.base, Cle::Preferences, move |avant| {
        preferences::changer(&preferences::relire(avant), &corps)
    })
    .await?;
    if suivantes.get("saveHistory") == Some(&Value::Bool(false)) {
        etat.moteurs.chat.oublier_la_conversation();
    }
    if !preferences::se_souvient(&suivantes) {
        // Même la question en cours n'écrit plus rien.
        let vider = |connexion: &mut _| axolithe_store::souvenirs::a_retenir::vider(connexion);
        etat.base.faire(vider).await?;
    }
    if de_la_memoire {
        super::memoire::dire_la_liste(&etat);
    }
    // Les cartes graphiques : chaque moteur prend le choix à son démarrage suivant ; celui des créations, sans rien
    // à faire, aussitôt (le bloc n'est jamais tenu).
    if des_cartes {
        let cartes = etat.moteurs.cartes.clone();
        tokio::spawn(async move { cartes.appliquer().await });
    }
    ok(&json!({ "preferences": suivantes }))
}

// ——— Les prises ———

async fn galerie(
    State(etat): State<Etat>,
    Path(conversation): Path<String>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    let images = questions(&question, "images").as_deref() != Some("0");
    let vues = vues_de_conversation(&etat, conversation, images).await?;
    ok(&json!({ "runs": vues, "skipped": 0 }))
}

/// Les prises d'une conversation telles que la page les lit ; la session gardée par une mise à jour les emporte.
pub(crate) async fn vues_de_la_conversation(etat: &Etat, conversation: &str) -> Result<Vec<Value>, Probleme> {
    vues_de_conversation(etat, conversation.to_string(), true).await
}

async fn vues_de_conversation(etat: &Etat, conversation: String, images: bool) -> Result<Vec<Value>, Probleme> {
    let session = etat.session.clone();
    let liste = etat
        .base
        .faire(move |connexion| prises::liste(connexion, &session, &conversation, images, false))
        .await?;
    let presence = presence(etat).await;
    let connues = connues(etat).await?;
    Ok(liste
        .into_iter()
        .map(|creation| vue_galerie(etat, marquee(creation, &presence), &connues))
        .collect())
}

async fn creation(State(etat): State<Etat>, Path((conversation, id)): Path<(String, String)>) -> Resultat {
    let session = etat.session.clone();
    let fiche = etat
        .base
        .faire(
            move |connexion| match prises::obtenir(connexion, &session, &conversation, &id, false) {
                Ok(fiche) => Ok(session.avec_copies(&fiche, true, None)),
                Err(probleme) if probleme.statut == 404 => {
                    // Partie entière : à la corbeille des prises, ou effacée pour de bon ; dit dans sa carte du Chat.
                    match prises::obtenir(connexion, &session, &conversation, &id, true) {
                        Ok(_) => Err(Probleme::new(Code::PriseDansCorbeille)),
                        Err(probleme) => Err(probleme),
                    }
                }
                Err(probleme) => Err(probleme),
            },
        )
        .await?;
    let presence = presence(&etat).await;
    let connues = connues(&etat).await?;
    ok(&vue_galerie(&etat, marquee(fiche, &presence), &connues))
}

/// L'original d'une sortie, d'après sa fiche : son fichier dans le dossier des sorties.
async fn source_d_une_sortie(etat: &Etat, conversation: String, id: String, rang: &str) -> Result<Source, Probleme> {
    let session = etat.session.clone();
    let fiche = etat
        .base
        .faire(move |connexion| prises::obtenir(connexion, &session, &conversation, &id, false))
        .await?;
    let source = rang
        .parse::<usize>()
        .ok()
        .filter(|_| rang.bytes().all(|octet| octet.is_ascii_digit()))
        .and_then(|rang| fiche["outputs"].get(rang))
        .and_then(|sortie| sortie.get("source"))
        .and_then(Source::depuis);
    let Some(source) = source else {
        return Err(Probleme::new(Code::ImageIntrouvable));
    };
    if fiche.get("provider").and_then(Value::as_str) != Some("native") {
        return Err(Probleme::new(Code::OriginalComfyIndisponible));
    }
    Ok(source)
}

async fn servir_original(etat: &Etat, entetes: &HeaderMap, source: Source) -> Resultat {
    let sorties = etat.dossiers.sorties.clone();
    let (chemin, mime, _) = tokio::task::spawn_blocking(move || media_genere(&sorties, &source))
        .await
        .map_err(Probleme::interne)??;
    servir_fichier(entetes, &chemin, mime, true).await
}

async fn original_api(
    State(etat): State<Etat>,
    entetes: HeaderMap,
    Path((conversation, id, rang)): Path<(String, String, String)>,
) -> Resultat {
    let source = source_d_une_sortie(&etat, conversation, id, &rang).await?;
    servir_original(&etat, &entetes, source).await
}

async fn original(
    State(etat): State<Etat>,
    entetes: HeaderMap,
    Path((conversation, id, rang)): Path<(String, String, String)>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    let lieu = format!("{conversation}/{id}/{rang}");
    cle_media_valide(&etat.secret_medias, &cle_donnee(&question), &lieu, "generated")?;
    let source = source_d_une_sortie(&etat, conversation, id, &rang)
        .await
        .map_err(|probleme| {
            if probleme.code == Code::ImageIntrouvable {
                Probleme::new(Code::SortieIntrouvable)
            } else {
                probleme
            }
        })?;
    servir_original(&etat, &entetes, source).await
}

async fn image_d_objet(
    State(etat): State<Etat>,
    entetes: HeaderMap,
    Path((conversation, id, rang)): Path<(String, String, String)>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    let lieu = format!("{conversation}/{id}/{rang}");
    cle_media_valide(&etat.secret_medias, &cle_donnee(&question), &lieu, "picture")?;
    let session = etat.session.clone();
    let fiche = etat
        .base
        .faire(move |connexion| prises::obtenir(connexion, &session, &conversation, &id, false))
        .await?;
    let objet = fiche.get("mediaType").and_then(Value::as_str) == Some("object")
        && fiche.get("provider").and_then(Value::as_str) == Some("native");
    let image = rang
        .parse::<usize>()
        .ok()
        .and_then(|rang| fiche["outputs"].get(rang))
        .and_then(|sortie| sortie.get("source"))
        .and_then(Source::depuis)
        .and_then(|source| source.image_d_objet())
        .filter(|_| objet);
    let Some(image) = image else {
        return Err(refus(Code::SortieIntrouvable));
    };
    let sorties = etat.dossiers.sorties.clone();
    let (chemin, mime, _) = tokio::task::spawn_blocking(move || media_genere(&sorties, &image))
        .await
        .map_err(Probleme::interne)??;
    servir_fichier(&entetes, &chemin, mime, false).await
}

async fn galerie_ecrire(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    exiger_historique(&etat).await?;
    if creation_en_cours(&etat) {
        return Err(refus(Code::OperationEnCours));
    }
    let session = etat.session.clone();
    let ecrites = etat
        .base
        .faire(move |connexion| {
            let conversation = corps.get("conversationId").and_then(Value::as_str).unwrap_or_default();
            let liste = prises::liste(connexion, &session, conversation, true, false)?;
            for creation in &liste {
                prises::mettre(connexion, &session, &Value::Object(creation.clone()), true)?;
            }
            Ok(liste.len())
        })
        .await?;
    ok(&json!({ "saved": ecrites }))
}

async fn marquer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    let session = etat.session.clone();
    let fiche = etat
        .base
        .faire(move |connexion| prises::marquer(connexion, &session, &corps))
        .await?;
    let connues = connues(&etat).await?;
    ok(&vue_galerie(&etat, fiche, &connues))
}

/// Les conversations de l'historique et leur projet, quand il est gardé.
async fn places(etat: &Etat) -> Result<Vec<(String, String)>, Probleme> {
    if !historique_garde(etat).await? {
        return Ok(Vec::new());
    }
    let liste = etat.base.faire(|connexion| conversations::liste(connexion)).await?;
    Ok(liste
        .into_iter()
        .filter_map(|resume| {
            Some((
                resume["id"].as_str()?.to_string(),
                resume["projectId"].as_str()?.to_string(),
            ))
        })
        .collect())
}

async fn galerie_projet(
    State(etat): State<Etat>,
    Path(projet): Path<String>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    let projet = projets::verifier_id(Some(&json!(projet)))?;
    let images = questions(&question, "images").as_deref() != Some("0");
    let mut ids: Vec<String> = questions(&question, "conversation").into_iter().collect();
    for (id, de) in places(&etat).await? {
        if de == projet && !ids.contains(&id) {
            ids.push(id);
        }
    }
    let session = etat.session.clone();
    let cle = projet.clone();
    let (listes, dernier) = etat
        .base
        .faire(move |connexion| {
            let listes = prises::listes(connexion, &session, &ids, images, false)?;
            let mut creations = Vec::new();
            for id in &ids {
                creations.extend(listes.listes.get(id).cloned().unwrap_or_default());
            }
            Ok((creations, prises::dernier_numero(connexion, &cle)?))
        })
        .await?;
    let mut creations = listes;
    prises::trier(&mut creations);
    let vues = vues_des_prises(&etat, creations, false).await?;
    let premiere_partie = |vue: &Value| vue["outputs"].get(0).and_then(|sortie| sortie.get("gone")).is_some();
    let (partielles, entieres): (Vec<Value>, Vec<Value>) = vues.into_iter().partition(premiere_partie);
    let mut reponse = Map::new();
    reponse.insert("runs".into(), Value::Array(entieres));
    if !partielles.is_empty() {
        reponse.insert("partialRuns".into(), Value::Array(partielles));
    }
    reponse.insert("nextTake".into(), json!(dernier + 1));
    ok(&Value::Object(reponse))
}

async fn bibliotheque(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let images = questions(&question, "images").as_deref() != Some("0");
    let garde = historique_garde(&etat).await?;
    let mut places: Vec<(String, String)> = Vec::new();
    if let Some(ouverte) = questions(&question, "conversation") {
        let projet = projets::verifier_id(Some(&json!(
            questions(&question, "project").unwrap_or_else(|| projets::INBOX.into())
        )))?;
        places.push((ouverte, projet));
    }
    for (id, projet) in self::places(&etat).await? {
        if let Some(place) = places.iter_mut().find(|(deja, _)| *deja == id) {
            place.1 = projet;
        } else {
            places.push((id, projet));
        }
    }
    let session = etat.session.clone();
    let mut ids: Vec<String> = places.iter().map(|(id, _)| id.clone()).collect();
    ids.push(STUDIO_ID.into());
    let listes = etat
        .base
        .faire(move |connexion| prises::listes(connexion, &session, &ids, images, garde))
        .await?;
    let connus: HashSet<String> = places.iter().map(|(id, _)| id.clone()).collect();
    let mut jamais: HashSet<String> = HashSet::new();
    for id in &listes.conversations {
        if !connus.contains(id) && id != STUDIO_ID {
            places.push((id.clone(), projets::INBOX.into()));
            jamais.insert(id.clone());
        }
    }
    places.retain(|(id, _)| id != STUDIO_ID);
    places.push((STUDIO_ID.into(), projets::INBOX.into()));
    let mut creations = Vec::new();
    let mut listes = listes.listes;
    for (id, projet) in &places {
        for creation in listes.remove(id).into_iter().flatten() {
            let mut placee = creation;
            placee.insert("projectId".into(), json!(projet));
            if id == STUDIO_ID {
                placee.insert("legacy".into(), json!(true));
            }
            if jamais.contains(id) {
                placee.insert("unsaved".into(), json!(true));
            }
            creations.push(placee);
        }
    }
    prises::trier(&mut creations);
    let vues = vues_des_prises(&etat, creations, true).await?;
    ok(&json!({ "runs": vues, "bobines": bobines_des_archives(&etat).await }))
}

async fn apercu_numeros(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let projet = projets::verifier_id(Some(&json!(
        questions(&question, "project").unwrap_or_else(|| projets::INBOX.into())
    )))?;
    let conversation = questions(&question, "conversation").unwrap_or_default();
    let session = etat.session.clone();
    let (nombre, dernier) = etat
        .base
        .faire(move |connexion| {
            let liste = prises::liste(connexion, &session, &conversation, false, false)?;
            let nombre: usize = liste
                .iter()
                .map(|creation| {
                    creation["outputs"].as_array().map_or(0, |sorties| {
                        sorties.iter().filter(|sortie| sortie.get("removed").is_none()).count()
                    })
                })
                .sum();
            Ok((nombre as i64, prises::dernier_numero(connexion, &projet)?))
        })
        .await?;
    let premier = dernier + 1;
    ok(&json!({ "count": nombre, "first": premier, "last": premier + nombre - 1 }))
}

async fn prises_par_conversation(State(etat): State<Etat>) -> Resultat {
    if !historique_garde(&etat).await? {
        return ok(&json!({ "conversations": [] }));
    }
    let ids: Vec<String> = places(&etat).await?.into_iter().map(|(id, _)| id).collect();
    let session = etat.session.clone();
    let demandees = ids.clone();
    let listes = etat
        .base
        .faire(move |connexion| prises::listes(connexion, &session, &demandees, false, false))
        .await?;
    let presence = presence(&etat).await;
    let connues = connues(&etat).await?;
    let mut conversations = Vec::new();
    for id in &ids {
        let mut nombre = 0;
        let mut derniere = String::new();
        let mut vignettes: Vec<Value> = Vec::new();
        for creation in listes.listes.get(id).into_iter().flatten() {
            let gardees = creation["outputs"].as_array().map_or(0, |sorties| {
                (0..sorties.len())
                    .filter(|rang| !presence.partie(creation, *rang))
                    .count()
            });
            if gardees == 0 {
                continue;
            }
            nombre += gardees;
            if derniere.is_empty() {
                derniere = creation["createdAt"].as_str().unwrap_or_default().to_string();
            }
            if vignettes.len() < 3 {
                let vue = vue_galerie(&etat, marquee(creation.clone(), &presence), &connues);
                for sortie in vue["outputs"].as_array().into_iter().flatten() {
                    let image = sortie.get("thumbUrl").or_else(|| sortie.get("pictureUrl"));
                    if sortie.get("gone").is_none()
                        && let Some(image) = image
                        && vignettes.len() < 3
                    {
                        vignettes.push(image.clone());
                    }
                }
            }
        }
        if nombre > 0 {
            conversations.push(json!({ "id": id, "count": nombre, "last": derniere, "thumbs": vignettes }));
        }
    }
    ok(&json!({ "conversations": conversations }))
}

async fn prise_rendre(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    let session = etat.session.clone();
    let (lot, fiche) = etat
        .base
        .faire(move |connexion| {
            let transaction = connexion.transaction().sql()?;
            let entree = prises::entree(&transaction, corps.get("conversationId"), corps.get("id"))?;
            let conversation = entree["conversationId"].as_str().unwrap_or_default().to_string();
            let lot = entree["id"].as_str().unwrap_or_default().to_string();
            let projet = prises::projet_pour(&transaction, &session, &conversation)?;
            // Sa conversation a changé de projet entre-temps : les numéros qui suivent là-bas, comme un déplacement.
            let rangs = entree["indices"].as_array().map_or(0, Vec::len);
            let numeros = if entree["project"].as_str() == Some(projet.as_str()) {
                None
            } else {
                Some(prises::numeros_suivants(&transaction, &projet, rangs)?)
            };
            let fiche = prises::rendre(&transaction, &conversation, &lot, numeros.as_deref())?;
            transaction.commit().sql()?;
            Ok((lot, fiche))
        })
        .await?;
    let connues = connues(&etat).await?;
    ok(&json!({ "restored": lot, "record": vue_galerie(&etat, fiche, &connues) }))
}

async fn prise_effacer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    if corps.get("confirm") != Some(&Value::Bool(true)) {
        return Err(refus(Code::ConfirmerEffacementPrise));
    }
    let session = etat.session.clone();
    let (historique, sorties, donnees) = lieux(&etat);
    let occupe = creation_en_cours(&etat);
    let efface = etat
        .base
        .faire(move |connexion| {
            let dossiers = corbeille::Dossiers {
                historique: &historique,
                sorties: &sorties,
                donnees: &donnees,
            };
            corbeille::effacer_prise(
                connexion,
                &session,
                &dossiers,
                corps.get("conversationId"),
                corps.get("id"),
                occupe,
            )
        })
        .await?;
    retirer_references(&etat, efface.as_deref().unwrap_or_default()).await;
    effacee(efface.is_some())
}

/// Une création quitte le Studio de sa conversation : à la corbeille des prises, 30 jours, sous son numéro ;
/// hors de la base (l'historique désactivé), oubliée comme avant. Sa vignette part avec elle.
async fn studio_supprimer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    if creation_en_cours(&etat) {
        return Err(refus(Code::OperationEnCoursCourte));
    }
    let proprietaire = match corps.get("conversationId") {
        None => STUDIO_ID.to_string(),
        Some(id) => prises::verifier_id(Some(id))?,
    };
    let id = prises::verifier_id(corps.get("id"))?;
    let rang = match corps.get("outputIndex") {
        None => None,
        Some(rang) => Some(prises::verifier_rang(Some(rang))?),
    };
    let session = etat.session.clone();
    let donnees = etat.dossiers.donnees.clone();
    let cible = id.clone();
    let mise = etat
        .base
        .faire(move |connexion| {
            let transaction = connexion.transaction().sql()?;
            let projet = prises::projet_pour(&transaction, &session, &proprietaire)?;
            let mise = prises::mettre_a_la_corbeille(&transaction, &proprietaire, &cible, rang, &projet)?;
            if mise.is_none() {
                prises::retirer_de_la_session(&session, &proprietaire, &cible, rang);
            }
            let oubli = match rang {
                Some(rang) => vignettes::Oubli::Sortie(
                    proprietaire.clone(),
                    cible.clone(),
                    u32::try_from(rang).unwrap_or(u32::MAX),
                ),
                None => vignettes::Oubli::Creation(proprietaire.clone(), cible.clone()),
            };
            vignettes::oublier_dans(&transaction, &donnees, &oubli)?;
            transaction.commit().sql()?;
            Ok(mise.is_some())
        })
        .await?;
    ok(&json!({ "removed": id, "binned": mise }))
}

// ——— Les routes qui attendaient les prises ———

fn entete_texte<'a>(entetes: &'a HeaderMap, nom: &str) -> &'a str {
    entetes
        .get(nom)
        .and_then(|valeur| valeur.to_str().ok())
        .unwrap_or_default()
}

/// Le corps d'une demande en octets, `max` au plus ; au-delà, `trop` (une vignette, une image importée).
async fn octets_du_corps(corps: Body, max: usize, trop: Code) -> Result<Vec<u8>, Probleme> {
    let mut octets = Vec::new();
    let mut corps = corps;
    while let Some(morceau) = corps.frame().await {
        let morceau = morceau.map_err(Probleme::interne)?;
        if let Some(donnees) = morceau.data_ref() {
            if octets.len() + donnees.len() > max {
                return Err(Probleme::new(trop));
            }
            octets.extend_from_slice(donnees);
        }
    }
    Ok(octets)
}

/// La sortie native d'une création, qui existe (« Sortie introuvable. » sinon).
async fn sortie_native(etat: &Etat, conversation: &str, creation: &str, rang: Option<usize>) -> Result<(), Probleme> {
    let session = etat.session.clone();
    let (conversation, creation) = (conversation.to_string(), creation.to_string());
    let fiche = etat
        .base
        .faire(move |connexion| prises::obtenir(connexion, &session, &conversation, &creation, false))
        .await?;
    let existe = rang
        .and_then(|rang| fiche["outputs"].get(rang))
        .is_some_and(|sortie| sortie.get("source").is_some());
    if fiche.get("provider").and_then(Value::as_str) != Some("native") || !existe {
        return Err(Probleme::new(Code::SortieIntrouvable));
    }
    Ok(())
}

/// Une vignette vient d'être écrite : sa prise effacée entre-temps, elle part aussi (« Sortie introuvable. »). Effacée
/// après, l'effacement la trouve.
async fn garder_si_la(etat: &Etat, conversation: &str, creation: &str, rang: Option<usize>) -> Result<(), Probleme> {
    let encore = sortie_native(etat, conversation, creation, rang).await;
    if encore.is_err() {
        let donnees = etat.dossiers.donnees.clone();
        let rang = rang.and_then(|rang| u32::try_from(rang).ok()).unwrap_or(u32::MAX);
        let oubli = vignettes::Oubli::Sortie(conversation.to_string(), creation.to_string(), rang);
        etat.base
            .faire(move |connexion| vignettes::oublier_dans(connexion, &donnees, &oubli))
            .await?;
    }
    encore
}

/// La vignette qu'une page a faite d'une prise (`X-Run-Id`, `X-Output-Index`), ou de la couverture d'une
/// conversation (`X-Preview: 1` : le serveur sait quelle création elle montre). `X-Replace` : refaite, celle gardée
/// étant noire ; `X-Colors` : ses couleurs, gardées si elles se lisent.
async fn vignette_recue(State(etat): State<Etat>, requete: Request) -> Resultat {
    if etat.arret.est_annulee() {
        return Err(refus(Code::ApplicationOccupee));
    }
    let (parties, corps) = requete.into_parts();
    let entetes = parties.headers;
    let conversation = entete_texte(&entetes, "x-conversation-id").to_string();
    let octets = octets_du_corps(corps, vignettes::OCTETS_MAX, Code::VignetteTropLourde).await?;
    let mut creation = entete_texte(&entetes, "x-run-id").to_string();
    let mut rang = entete_texte(&entetes, "x-output-index").to_string();
    if rang.is_empty() {
        rang = "0".into();
    }
    let apercu = entete_texte(&entetes, "x-preview") == "1";
    if apercu {
        let session = etat.session.clone();
        let (historique, sorties, donnees) = lieux(&etat);
        let cible = conversation.clone();
        let couverture = etat
            .base
            .faire(move |connexion| {
                axolithe_store::couverture::couverture(connexion, &session, &historique, &sorties, &donnees, &cible)
            })
            .await?;
        match couverture.and_then(|couverture| couverture.creation.filter(|_| !couverture.vignette)) {
            Some(montree) => {
                creation = montree;
                rang = "0".into();
            }
            None => return ok(&json!({})),
        }
    }
    sortie_native(&etat, &conversation, &creation, rang.parse().ok()).await?;
    let cle = vignettes::cle(&conversation, &creation, &rang)?;
    let remplacer = entete_texte(&entetes, "x-replace") == "1" && !apercu;
    vignettes::ecrire(&etat.base, &etat.dossiers.donnees, &cle, octets, remplacer).await?;
    if let Some(couleurs) = entetes.get("x-colors").and_then(|valeur| valeur.to_str().ok())
        && vignettes::couleurs_valides(&json!(couleurs)).is_some()
    {
        vignettes::peindre(&etat.base, &cle, &json!(couleurs)).await?;
    }
    garder_si_la(&etat, &conversation, &creation, rang.parse().ok()).await?;
    let version = vignettes::version(&etat.base, &cle).await?;
    let lieu = format!("{conversation}/{creation}/{}", rang.parse::<u64>().unwrap_or(0));
    let adresse = format!(
        "{}&v={}",
        adresse(&etat, "thumbs", &lieu, "thumb"),
        vignettes::version_dans_l_adresse(version)
    );
    Ok(json(StatusCode::CREATED, &json!({ "thumbUrl": adresse })))
}

/// Les couleurs d'une vignette déjà gardée, pour le dégradé montré pendant qu'une prise charge.
async fn couleurs_recues(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    if etat.arret.est_annulee() {
        return Err(refus(Code::ApplicationOccupee));
    }
    let rang = corps
        .get("index")
        .and_then(Value::as_u64)
        .filter(|_| corps.get("index").is_some_and(Value::is_u64))
        .ok_or_else(|| Probleme::new(Code::IndexSortieInvalide))?;
    let couleurs = corps.get("colors").cloned().unwrap_or(Value::Null);
    if vignettes::couleurs_valides(&couleurs).is_none() {
        return Err(refus(Code::CouleursVignetteInvalides));
    }
    let conversation = corps
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let creation = corps
        .get("runId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let rang = usize::try_from(rang).unwrap_or(usize::MAX);
    sortie_native(&etat, &conversation, &creation, Some(rang)).await?;
    let cle = vignettes::cle(&conversation, &creation, &rang.to_string())?;
    vignettes::peindre(&etat.base, &cle, &couleurs).await?;
    garder_si_la(&etat, &conversation, &creation, Some(rang)).await?;
    Ok(json(StatusCode::CREATED, &json!({})))
}

/// Une image de l'ordinateur donnée à la fiche d'un membre de la Distribution : gardée comme une prise de la
/// conversation nommée, dans son projet (`X-Cast-Name`, `X-Cast-Project`, `X-Cast-Conversation`).
async fn image_importee(State(etat): State<Etat>, requete: Request) -> Resultat {
    if etat.arret.est_annulee() {
        return Err(refus(Code::ApplicationOccupee));
    }
    let (parties, corps) = requete.into_parts();
    let entetes = parties.headers;
    let decode =
        |texte: &str| axolithe_store::js::decoder_uri(texte).ok_or_else(|| Probleme::new(Code::NomFichierInvalide));
    let nom = decode(entete_texte(&entetes, "x-cast-name"))?;
    let nom = axolithe_store::texte::debut(nom.trim_matches(axolithe_store::js::espace), 120).to_string();
    let nom = if nom.is_empty() {
        "Image importée".to_string()
    } else {
        nom
    };
    let projet = match entete_texte(&entetes, "x-cast-project") {
        "" => projets::INBOX.to_string(),
        donne => decode(donne)?,
    };
    let projet = projets::verifier_id(Some(&json!(projet)))?;
    let conversation = entete_texte(&entetes, "x-cast-conversation").to_string();
    if !axolithe_store::js::est_uuid(&conversation) {
        return Err(refus(Code::ConversationInvalide));
    }
    if projet != projets::INBOX {
        let cible = projet.clone();
        etat.base
            .faire(move |connexion| projets::exiger(connexion, &cible))
            .await?;
    }
    etat.session.nommer_projet(&conversation, &projet);
    let mime = entete_texte(&entetes, "content-type")
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_string();
    if mime != "image/png" && mime != "image/jpeg" {
        return Err(refus(Code::ImagePngOuJpeg));
    }
    let annoncee: u64 = entete_texte(&entetes, "content-length").parse().unwrap_or(0);
    if annoncee > 64 * 1024 * 1024 {
        return Err(refus(Code::ImageImporteeTropLourde));
    }
    let octets = octets_du_corps(corps, 64 * 1024 * 1024, Code::ImageImporteeTropLourde).await?;
    let sorties = etat.dossiers.sorties.clone();
    let (source, largeur, hauteur) =
        tokio::task::spawn_blocking(move || axolithe_store::medias::garder_image_importee(&sorties, &octets, &mime))
            .await
            .map_err(Probleme::interne)??;
    let fiche = json!({
        "id": uuid::Uuid::new_v4().to_string(),
        "conversationId": conversation,
        "provider": "native",
        "mediaType": "image",
        "workflowId": "image-importee",
        "workflowName": "Image importée",
        "prompt": nom,
        "parameters": { "width": largeur, "height": hauteur },
        "createdAt": axolithe_store::instants::maintenant(),
        "outputs": [{
            "source": { "filename": source.nom, "subfolder": source.dossier, "type": "output" },
            "width": largeur,
            "height": hauteur,
        }],
    });
    let ecrite = historique_garde(&etat).await?;
    let session = etat.session.clone();
    let creation = etat
        .base
        .faire(move |connexion| prises::mettre(connexion, &session, &fiche, ecrite))
        .await?;
    let connues = connues(&etat).await?;
    Ok(json(StatusCode::CREATED, &vue_galerie(&etat, creation, &connues)))
}
