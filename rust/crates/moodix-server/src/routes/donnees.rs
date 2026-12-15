//! Les fiches (étape 2, `moodix-store`) : conversations, projets, prises, références, bobines, distribution,
//! corbeille, et leurs fichiers servis.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit. Chaque route
//! dont le chemin a un paramètre renvoie les autres méthodes à `ailleurs` : une route d'un autre domaine sur le même
//! chemin (`POST /api/gallery/thumbnail`, `POST /api/history/title`) répond encore 501 tant qu'elle n'est pas portée.

use std::collections::{HashMap, HashSet};

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::Response;
use axum::routing::{MethodRouter, get as route_get, post as route_post};
use http_body_util::BodyExt;
use moodix_core::file::Genre;
use moodix_core::{Code, Probleme};
use moodix_store::conversations::{self, Raison};
use moodix_store::corbeille::{self, Pourquoi};
use moodix_store::medias::{Presence, Source, media_genere};
use moodix_store::prises::{self, STUDIO_ID};
use moodix_store::reglages::{self, Cle};
use moodix_store::vignettes::{self, Connue};
use moodix_store::{Sql, preferences, projets};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::inventaire::{Domaine::Donnees, RouteConnue, ailleurs, get, post};
use crate::medias_servis;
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

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/media/resources/{reference}/{partie}", Donnees, 2),
    get("/api/resources", Donnees, 2),
    post("/api/resources/upload", Donnees, 2),
    post("/api/resources/update", Donnees, 2),
    post("/api/resources/delete", Donnees, 2),
    post("/api/distribution/import", Donnees, 2),
    get("/api/distribution/{projet}", Donnees, 2),
    post("/api/distribution/save", Donnees, 2),
    post("/api/distribution/remove", Donnees, 2),
    get("/api/montages/{projet}", Donnees, 2),
    get("/api/montages/{projet}/{bobine}", Donnees, 2),
    post("/api/montages/save", Donnees, 2),
    post("/api/montages/remove", Donnees, 2),
    post("/api/montages/rename", Donnees, 2),
    post("/api/montages/restore", Donnees, 2),
];

// ——— Ce que les routes partagent ———

/// L'onglet qui demande (`X-Moodix-Tab`), pour le journal.
fn onglet(entetes: &HeaderMap) -> String {
    let texte = entetes
        .get("x-moodix-tab")
        .and_then(|valeur| valeur.to_str().ok())
        .unwrap_or_default();
    moodix_store::texte::debut(texte, 64).to_string()
}

/// Si un travail d'un de ces genres tourne ou attend.
fn occupe(etat: &Etat, genres: &[Genre]) -> bool {
    etat.file.en_cours().iter().any(|(genre, _)| genres.contains(genre))
}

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

async fn historique_garde(etat: &Etat) -> Result<bool, Probleme> {
    Ok(preferences::garde_l_historique(&preferences_actuelles(etat).await?))
}

async fn exiger_historique(etat: &Etat) -> Result<(), Probleme> {
    if historique_garde(etat).await? {
        Ok(())
    } else {
        Err(Probleme::new(Code::HistoriqueDesactive))
    }
}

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
    let session = etat.session.clone();
    let (historique, sorties, donnees) = lieux(etat);
    let fait = etat
        .base
        .faire(move |connexion| {
            let maintenant = moodix_store::texte::maintenant_ms();
            let elaguees = conversations::elaguer_jamais_enregistrees(connexion, &historique, &[], maintenant)?;
            let dossiers = corbeille::Dossiers {
                historique: &historique,
                sorties: &sorties,
                donnees: &donnees,
            };
            let purgees = corbeille::purger(connexion, &session, &dossiers, maintenant, false)?;
            Ok((elaguees, purgees))
        })
        .await;
    match fait {
        Ok((elaguees, purgees)) if elaguees + purgees > 0 => {
            tracing::info!(
                "au lancement : {elaguees} dossier(s) de pièces jointes, {purgees} fiche(s) de la corbeille effacés"
            );
        }
        Ok(_) => {}
        Err(erreur) => tracing::warn!("corbeilles au lancement : {erreur}"),
    }
}

// ——— Les adresses des médias et ce que la page lit d'une prise ———

fn adresse(etat: &Etat, genre: &str, id: &str, partie: &str) -> String {
    format!("/media/{genre}/{id}?key={}", cle_media(&etat.secret_medias, id, partie))
}

/// Un nombre en base 36, comme `toString(36)`.
fn base36(mut nombre: i64) -> String {
    if nombre <= 0 {
        return "0".into();
    }
    let chiffres = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut texte = Vec::new();
    while nombre > 0 {
        texte.push(chiffres[(nombre % 36) as usize]);
        nombre /= 36;
    }
    texte.reverse();
    String::from_utf8(texte).unwrap_or_default()
}

/// Ce que la page lit d'une création (`galleryView`) : l'adresse de chaque original, sa vignette, l'image d'un
/// objet en 3D, le film et l'onde d'une vidéo ou d'un son, les couleurs de sa vignette.
fn vue_galerie(etat: &Etat, creation: &Map<String, Value>, connues: &HashMap<String, Connue>) -> Value {
    let mut vue = creation.clone();
    let conversation = creation
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let id = creation.get("id").and_then(Value::as_str).unwrap_or_default();
    let native = creation.get("provider").and_then(Value::as_str) == Some("native");
    let media = creation.get("mediaType").and_then(Value::as_str);
    if let Some(Value::Array(sorties)) = vue.get_mut("outputs") {
        for (rang, sortie) in sorties.iter_mut().enumerate() {
            let Some(objet) = sortie.as_object_mut() else {
                continue;
            };
            if !native || objet.contains_key("removed") || objet.contains_key("gone") {
                continue;
            }
            let lieu = format!("{conversation}/{id}/{rang}");
            let connue = connues.get(&vignettes::cle(conversation, id, rang));
            objet.insert(
                "originalUrl".into(),
                json!(adresse(etat, "generated", &lieu, "generated")),
            );
            if let Some(connue) = connue {
                let url = format!(
                    "{}&v={}",
                    adresse(etat, "thumbs", &lieu, "thumb"),
                    base36(connue.version)
                );
                objet.insert("thumbUrl".into(), json!(url));
            }
            if media == Some("object") {
                let image = adresse(etat, "pictures", &lieu, "picture");
                objet.insert("pictureUrl".into(), json!(image));
                if connue.is_none() {
                    objet.insert("thumbUrl".into(), json!(image));
                }
            }
            if matches!(media, Some("video" | "audio")) {
                objet.insert("filmUrl".into(), json!(adresse(etat, "films", &lieu, "film")));
            }
            if media == Some("audio") {
                objet.insert("waveUrl".into(), json!(adresse(etat, "waves", &lieu, "wave")));
            }
            if let Some(couleurs) = connue.and_then(|connue| connue.couleurs.clone()) {
                objet.insert("colors".into(), couleurs);
            }
        }
    }
    Value::Object(vue)
}

/// Une création avec ses sorties dont le fichier a été effacé à la main dites `gone` (`marked`).
fn marquee(creation: &Map<String, Value>, presence: &Presence) -> Map<String, Value> {
    let mut marquee = creation.clone();
    let mut toutes = true;
    let mut aucune = true;
    if let Some(Value::Array(sorties)) = marquee.get_mut("outputs") {
        for (rang, sortie) in sorties.iter_mut().enumerate() {
            aucune = false;
            if presence.partie(&Value::Object(creation.clone()), rang) {
                if let Some(objet) = sortie.as_object_mut() {
                    objet.insert("gone".into(), json!(true));
                }
            } else {
                toutes = false;
            }
        }
    }
    if !aucune && toutes {
        marquee.insert("gone".into(), json!(true));
    }
    marquee
}

/// Les créations sans celles dont plus aucun fichier n'est là (`shown`).
fn montrees(creations: Vec<Map<String, Value>>, presence: &Presence) -> Vec<Map<String, Value>> {
    creations
        .iter()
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
fn vue_historique(etat: &Etat, mut fiche: Value) -> Value {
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

async fn connues(etat: &Etat) -> Result<HashMap<String, Connue>, Probleme> {
    etat.base.faire(|connexion| vignettes::connues(connexion)).await
}

async fn presence(etat: &Etat) -> Presence {
    let sorties = etat.dossiers.sorties.clone();
    tokio::task::spawn_blocking(move || Presence::lire(&sorties))
        .await
        .unwrap_or_else(|_| Presence::lire(std::path::Path::new("")))
}

fn questions(question: &HashMap<String, String>, nom: &str) -> Option<String> {
    question.get(nom).cloned()
}

// ——— Les conversations ———

async fn historique(State(etat): State<Etat>) -> Resultat {
    exiger_historique(&etat).await?;
    let liste = etat.base.faire(|connexion| conversations::liste(connexion)).await?;
    let vues: Vec<Value> = liste.into_iter().map(|fiche| vue_historique(&etat, fiche)).collect();
    // Une conversation illisible est réparée par la reprise, une fois : il n'y a plus rien à dire ici.
    ok(&json!({ "conversations": vues, "skipped": 0, "recovered": [] }))
}

async fn conversation(State(etat): State<Etat>, Path(id): Path<String>) -> Resultat {
    exiger_historique(&etat).await?;
    let historique = etat.dossiers.historique.clone();
    let fiche = etat
        .base
        .faire(move |connexion| conversations::lire(connexion, &historique, &id))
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
    ok(&json!({ "conversations": conversations, "takes": prises, "days": conversations::JOURS_CORBEILLE }))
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
        garder_revision: false,
        onglet: onglet(&entetes),
        exiger_projet: true,
    };
    let historique = etat.dossiers.historique.clone();
    let resume = etat
        .base
        .faire(move |connexion| conversations::enregistrer(connexion, &historique, &corps, &options))
        .await?;
    ok(&json!({ "conversation": vue_historique(&etat, resume) }))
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
    ok(&json!({ "conversation": vue_historique(&etat, resume) }))
}

async fn supprimer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    if corps.get("confirm") != Some(&Value::Bool(true)) {
        return Err(refus(Code::ConfirmerSuppressionConversation));
    }
    if occupe(
        &etat,
        &[
            Genre::Creation,
            Genre::ExportBobine,
            Genre::ReponseChat,
            Genre::DemandeChat,
            Genre::ChargementModeleChat,
        ],
    ) {
        return Err(refus(Code::AttendreAvantSuppressionConversation));
    }
    let raison = corps
        .get("reason")
        .and_then(Value::as_str)
        .and_then(Raison::lire)
        .filter(|raison| raison.automatique())
        .unwrap_or(Raison::Utilisateur);
    let id = conversations::verifier_id(corps.get("id"))?;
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
    ok(&json!({ "deleted": id, "trashed": mise }))
}

async fn rendre(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    let onglet = onglet(&entetes);
    let id = corps.get("id").cloned().unwrap_or(Value::Null);
    let demande = id.clone();
    let resume = etat
        .base
        .faire(move |connexion| conversations::rendre(connexion, Some(&demande), &onglet))
        .await?;
    let vue = if resume.is_null() {
        Value::Null
    } else {
        vue_historique(&etat, resume)
    };
    ok(&json!({ "restored": id, "conversation": vue }))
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
    ok(&json!({ "erased": efface }))
}

async fn tout_supprimer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    if corps.get("confirm") != Some(&Value::Bool(true)) {
        return Err(refus(Code::ConfirmerSuppressionHistorique));
    }
    if occupe(
        &etat,
        &[
            Genre::Creation,
            Genre::ExportBobine,
            Genre::ReponseChat,
            Genre::DemandeChat,
            Genre::ChargementModeleChat,
        ],
    ) {
        return Err(refus(Code::AttendreAvantSuppressionHistorique));
    }
    let onglet = onglet(&entetes);
    let mises = etat
        .base
        .faire(move |connexion| conversations::tout_a_la_corbeille(connexion, &onglet))
        .await?;
    etat.session.vider();
    // Le conditionnement des prompts récents est fait d'eux : il part aussi.
    let cache = etat.dossiers.donnees.join("generation-cache").join("conditioning");
    if let Err(erreur) = tokio::fs::remove_dir_all(&cache).await
        && erreur.kind() != std::io::ErrorKind::NotFound
    {
        tracing::warn!("cache des prompts non vidé : {erreur}");
    }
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

async fn servir_piece(etat: &Etat, methode: &Method, entetes: &HeaderMap, id: &str, fichier: &str) -> Resultat {
    let historique = etat.dossiers.historique.clone();
    let (id, fichier) = (id.to_string(), fichier.to_string());
    let (chemin, mime) = tokio::task::spawn_blocking(move || conversations::piece_jointe(&historique, &id, &fichier))
        .await
        .map_err(Probleme::interne)??;
    Ok(medias_servis::servir(methode, entetes, &chemin, mime, false).await?)
}

async fn piece_jointe(
    State(etat): State<Etat>,
    methode: Method,
    entetes: HeaderMap,
    Path((id, fichier)): Path<(String, String)>,
) -> Resultat {
    servir_piece(&etat, &methode, &entetes, &id, &fichier).await
}

fn cle_donnee(question: &HashMap<String, String>) -> String {
    questions(question, "key").unwrap_or_default()
}

async fn piece_jointe_signee(
    State(etat): State<Etat>,
    methode: Method,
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
    servir_piece(&etat, &methode, &entetes, &id, &fichier).await
}

/// Ce que montre la couverture d'une conversation : sa vignette quand il y en a une, sinon l'image elle-même.
async fn couverture(
    State(etat): State<Etat>,
    methode: Method,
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
            moodix_store::couverture::couverture(connexion, &session, &historique, &sorties, &donnees, &id)
        })
        .await?;
    match trouvee {
        Some((octets, mime)) => Ok(medias_servis::octets(&methode, octets, mime)),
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

async fn projet_enregistrer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    let projet = etat
        .base
        .faire(move |connexion| projets::enregistrer(connexion, &corps))
        .await?;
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
    if occupe(&etat, &[Genre::Creation, Genre::ReponseChat, Genre::DemandeChat]) {
        return Err(refus(Code::OperationEnCours));
    }
    let onglet = onglet(&entetes);
    let session = etat.session.clone();
    let cible = id.clone();
    let deplacees = etat
        .base
        .faire(move |connexion| corbeille::supprimer_projet(connexion, &session, &cible, &onglet))
        .await?;
    let vues: Vec<Value> = deplacees
        .into_iter()
        .map(|resume| vue_historique(&etat, resume))
        .collect();
    ok(&json!({ "deleted": id, "moved": vues }))
}

async fn projet_deplacer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (entetes, corps) = lire_corps(requete).await?;
    exiger_historique(&etat).await?;
    if occupe(&etat, &[Genre::Creation, Genre::ReponseChat, Genre::DemandeChat]) {
        return Err(refus(Code::OperationEnCours));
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
    ok(&json!({ "conversation": vue_historique(&etat, resume) }))
}

async fn preferences_changer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let (_, corps) = lire_corps(requete).await?;
    let actuelles = preferences_actuelles(&etat).await?;
    let suivantes = preferences::changer(&actuelles, &corps)?;
    if corps.contains_key("saveHistory") && creation_en_cours(&etat) {
        return Err(refus(Code::AttendreFinGeneration));
    }
    reglages::ecrire(&etat.base, Cle::Preferences, &suivantes).await?;
    ok(&json!({ "preferences": suivantes }))
}

// ——— Les prises ———

async fn galerie(
    State(etat): State<Etat>,
    Path(conversation): Path<String>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    let images = questions(&question, "images").as_deref() != Some("0");
    let session = etat.session.clone();
    let liste = etat
        .base
        .faire(move |connexion| prises::liste(connexion, &session, &conversation, images, false))
        .await?;
    let presence = presence(&etat).await;
    let connues = connues(&etat).await?;
    let vues: Vec<Value> = liste
        .iter()
        .map(|creation| vue_galerie(&etat, &marquee(creation, &presence), &connues))
        .collect();
    ok(&json!({ "runs": vues, "skipped": 0 }))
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
    ok(&vue_galerie(&etat, &marquee(&fiche, &presence), &connues))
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

async fn servir_original(etat: &Etat, methode: &Method, entetes: &HeaderMap, source: Source) -> Resultat {
    let sorties = etat.dossiers.sorties.clone();
    let (chemin, mime, _) = tokio::task::spawn_blocking(move || media_genere(&sorties, &source))
        .await
        .map_err(Probleme::interne)??;
    Ok(medias_servis::servir(methode, entetes, &chemin, mime, true).await?)
}

async fn original_api(
    State(etat): State<Etat>,
    methode: Method,
    entetes: HeaderMap,
    Path((conversation, id, rang)): Path<(String, String, String)>,
) -> Resultat {
    let source = source_d_une_sortie(&etat, conversation, id, &rang).await?;
    servir_original(&etat, &methode, &entetes, source).await
}

async fn original(
    State(etat): State<Etat>,
    methode: Method,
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
    servir_original(&etat, &methode, &entetes, source).await
}

async fn image_d_objet(
    State(etat): State<Etat>,
    methode: Method,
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
    Ok(medias_servis::servir(&methode, &entetes, &chemin, mime, false).await?)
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
    ok(&vue_galerie(&etat, &fiche, &connues))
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
    let presence = presence(&etat).await;
    let connues = connues(&etat).await?;
    // L'usage de chaque prise dans les bobines du projet (`montages`) vient avec la partie des bobines.
    let vues: Vec<Value> = montrees(creations, &presence)
        .iter()
        .map(|creation| vue_galerie(&etat, creation, &connues))
        .collect();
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
    for (id, projet) in &places {
        for creation in listes.listes.get(id).into_iter().flatten() {
            let mut placee = creation.clone();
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
    let presence = presence(&etat).await;
    let connues = connues(&etat).await?;
    // Les bobines mises aux Archives (« Enregistrer ») viennent avec la partie des bobines, comme l'usage de chaque
    // prise dans les bobines (`montages`).
    let vues: Vec<Value> = montrees(creations, &presence)
        .iter()
        .map(|creation| vue_galerie(&etat, creation, &connues))
        .collect();
    ok(&json!({ "runs": vues, "bobines": [] }))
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
            let fiche = Value::Object(creation.clone());
            let gardees = creation["outputs"].as_array().map_or(0, |sorties| {
                (0..sorties.len())
                    .filter(|rang| !presence.partie(&fiche, *rang))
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
                let vue = vue_galerie(&etat, &marquee(creation, &presence), &connues);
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
    ok(&json!({ "restored": lot, "record": vue_galerie(&etat, &fiche, &connues) }))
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
    ok(&json!({ "erased": efface }))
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
            vignettes::oublier(&transaction, &donnees, &proprietaire, Some(&cible), rang)?;
            transaction.commit().sql()?;
            Ok(mise.is_some())
        })
        .await?;
    ok(&json!({ "removed": id, "binned": mise }))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_version_d_une_vignette_s_ecrit_en_base_36() {
        assert_eq!(base36(0), "0");
        assert_eq!(base36(35), "z");
        assert_eq!(base36(1_765_000_000_000), "mitvfg1s");
    }

    #[test]
    fn la_liste_des_routes_ne_tient_plus_celles_portees() {
        for route in NON_PORTEES {
            assert!(
                route.chemin.contains("resources")
                    || route.chemin.contains("montages")
                    || route.chemin.contains("distribution"),
                "{} est portée ici",
                route.chemin
            );
        }
    }
}
