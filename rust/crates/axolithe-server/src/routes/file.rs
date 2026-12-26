//! La file des créations (`axolithe_store::file_creations`), au serveur : commune au Chat et au Studio, elle continue la
//! page fermée et Axolithe relancé. Ici ses routes et ce que la page en lit ; `file/pompe.rs` fait partir les créations
//! l'une après l'autre, `file/billets.rs` y donne sa place à une création du Chat.

pub mod billets;
mod chat;
pub mod pompe;

use axolithe_core::evenements::Genre;
use axolithe_core::{Code, Probleme};
use axolithe_store::file_creations::{self, EtatDeLigne, Ligne};
use axolithe_store::traces::Lieu;
use axolithe_store::{bobines, instants, js, projets};
use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json as reponse};
use crate::routes::{a_reprendre, traces};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/file", route_get(lire).post(ajouter))
        .route("/api/file/film", route_post(film))
        .route("/api/file/pause", route_post(pause))
        .route("/api/file/retirer", route_post(retirer))
        .route("/api/file/relancer", route_post(relancer))
        .route("/api/file/vider", route_post(vider))
}

/// La file telle que la page la lit : celles du Studio et des bobines, et celles du Chat à leur place.
pub async fn vue(etat: &Etat) -> Result<Value, Probleme> {
    let (lignes, pause) = etat
        .base
        .faire(|connexion| Ok((file_creations::toutes(connexion)?, file_creations::en_pause(connexion)?)))
        .await?;
    let travail = etat
        .createur
        .active()
        .then(|| etat.createur.etat_dit(false))
        .flatten()
        .and_then(|vue| vue.get("id").cloned());
    // Un plan qui attend se montre tel que sa bobine le dit maintenant.
    let mut films: Vec<(String, Value)> = Vec::new();
    let mut elements: Vec<(String, Value)> = Vec::new();
    for ligne in &lignes {
        let mut prompt = json!(ligne.prompt);
        if let Some((bobine, plan)) = &ligne.plan
            && ligne.etat != EtatDeLigne::EnCours
        {
            if !films.iter().any(|(id, _)| id == bobine) {
                let lue = bobines::lire(&etat.base, bobine).await.unwrap_or(Value::Null);
                films.push((bobine.clone(), lue));
            }
            if let Some(dit) = films
                .iter()
                .find(|(id, _)| id == bobine)
                .and_then(|(_, film)| film.get("plans")?.as_array()?.iter().find(|p| p["id"] == plan.as_str()))
                .and_then(|p| p.pointer("/todo/prompt"))
            {
                prompt = dit.clone();
            }
        }
        let mut element = json!({
            "id": ligne.id,
            "etat": ligne.etat.nom(),
            "conversationId": ligne.conversation,
            "projet": ligne.projet,
            "media": ligne.media,
            "workflowName": ligne.modele,
            "prompt": prompt,
            "origine": if chat::de(ligne).is_some() { "chat" } else { ligne.lieu.nom() },
            "creeLe": ligne.cree_le,
        });
        if ligne.etat == EtatDeLigne::EnCours
            && let Some(travail) = &travail
        {
            element["jobId"] = travail.clone();
        }
        if let Some((bobine, plan)) = &ligne.plan {
            element["bobine"] = json!({ "id": bobine, "plan": plan });
        }
        if let Some(appel) = pompe::appel_de(ligne) {
            element["callId"] = json!(appel);
        }
        if let Some(erreur) = &ligne.erreur {
            element["erreur"] = json!(erreur);
        }
        elements.push((ligne.cree_le.clone(), element));
    }
    for (rang, billet) in etat.a_creer.billets().into_iter().enumerate() {
        let element = billet.element(travail.as_ref());
        // Celle qui se crée est devant ; une autre, après celles demandées avant elle.
        let place = if billet.passe {
            rang
        } else {
            elements
                .iter()
                .position(|(cree_le, e)| e["etat"] == "attend" && *cree_le > billet.cree_le)
                .unwrap_or(elements.len())
        };
        elements.insert(place.min(elements.len()), (billet.cree_le, element));
    }
    let elements: Vec<Value> = elements.into_iter().map(|(_, element)| element).collect();
    Ok(json!({ "pause": pause, "max": file_creations::PLACES, "elements": elements }))
}

/// Une bobine a changé : la file se redit quand elle a de ses plans, ou de ceux d'une autre.
pub async fn redire(etat: &Etat) {
    let des_plans = etat
        .base
        .faire(|connexion| Ok(file_creations::toutes(connexion)?.iter().any(|l| l.plan.is_some())))
        .await
        .unwrap_or(false);
    if des_plans {
        dire(etat).await;
    }
}

/// Dit la file aux pages, et réveille ce qui la fait avancer.
pub async fn dire(etat: &Etat) {
    etat.a_creer.reveiller();
    match vue(etat).await {
        Ok(vue) => {
            etat.fil.publier(Genre::Creations, vue);
        }
        Err(probleme) => tracing::warn!("file des créations non dite : {probleme}"),
    }
}

async fn rendre(etat: &Etat) -> Resultat {
    etat.a_creer.reveiller();
    let vue = vue(etat).await?;
    etat.fil.publier(Genre::Creations, vue.clone());
    Ok(reponse(StatusCode::OK, &vue))
}

async fn lire(State(etat): State<Etat>) -> Resultat {
    Ok(reponse(StatusCode::OK, &vue(&etat).await?))
}

fn texte(objet: &Map<String, Value>, cle: &str) -> String {
    objet.get(cle).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// La conversation et le projet d'une demande ; la conversation est nommée dans son projet, comme pour une création
/// lancée tout de suite.
fn ou(etat: &Etat, demande: &Map<String, Value>, projet: &str) -> Result<(String, String), Probleme> {
    let conversation = texte(demande, "conversationId");
    if !js::est_uuid(&conversation) {
        return Err(Probleme::new(Code::ActionInvalide));
    }
    let projet = Some(texte(demande, projet))
        .filter(|projet| js::projet_valide(projet))
        .unwrap_or_else(|| projets::INBOX.into());
    etat.session.nommer_projet(&conversation, &projet);
    Ok((conversation, projet))
}

/// `POST /api/file` : une création du Studio au bout de la file. Elle est d'abord proposée, sans partir : ce qui
/// l'empêche se dit tout de suite, et son modèle est nommé. Un fichier lui manque : la proposition est rendue, pour son
/// téléchargement, et rien n'est ajouté.
///
/// Avec `requestId` et `approvalToken` au lieu de `name` et `arguments` : une proposition déjà montrée, telle quelle.
async fn ajouter(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let recue = corps::objet(&entetes, corps, corps::LIMITE).await?;
    etat.a_creer.un_geste_fait();
    let (conversation, projet) = ou(&etat, &recue, "project")?;
    let lieu = match recue.get("trace") {
        None => Lieu::Studio,
        Some(lieu) => lieu
            .as_str()
            .and_then(Lieu::lire)
            .ok_or_else(|| Probleme::new(Code::ActionInvalide))?,
    };
    if recue.contains_key("requestId") {
        let id = texte(&recue, "requestId");
        // Une création payante part d'un clic, à son prix : jamais de la file.
        if etat.distant.proposition(&id).is_some() {
            return Err(Probleme::new(Code::FileSansCloud).into());
        }
        // Une création du Chat revenue après un refus ou un arrêt : son résultat y prendra la place de l'ancien.
        let jeton = texte(&recue, "approvalToken");
        let appel = etat.createur.montree(&id).and_then(|(sa_conversation, vue)| {
            let appel = vue.pointer("/call/id")?.as_str()?.to_string();
            (sa_conversation == conversation).then(|| (appel, vue["call"].clone()))
        });
        let call = appel.as_ref().map(|(_, call)| call.clone()).unwrap_or(Value::Null);
        if let Some((appel, _)) = appel
            && matches!(
                a_reprendre::gardee(&etat, &conversation, &appel).await?,
                Some((_, false))
            )
        {
            let ligne = chat::reprendre(&etat, (&id, &jeton), (conversation, projet)).await?;
            dire(&etat).await;
            return dite(&etat, &ligne.id).await;
        }
        let montree = etat.createur.laisser_a_la_file(&id, &jeton, &conversation)?;
        let mut demande = montree.demande;
        // Un plan préparé à la main : sa prise ira à sa place dans la bobine.
        if let Some(bobine) = recue.get("bobine") {
            demande["bobine"] = bobine.clone();
        }
        let ligne = Ligne {
            media: montree.media,
            modele: montree.modele,
            prompt: axolithe_agent::creation::prompt_dit(&montree.prompt),
            demande,
            ..ligne_neuve(conversation, projet, lieu)
        };
        let rangee = ranger(&etat, ligne, &call).await;
        if rangee.is_err() {
            etat.createur.reprendre_a_la_file(&id);
        }
        return rangee;
    }
    if !recue.get("arguments").is_some_and(Value::is_object) {
        return Err(Probleme::new(Code::ActionInvalide).into());
    }
    let mut demande = Map::new();
    for cle in ["name", "arguments", "styles", "size", "edits", "bobine"] {
        if let Some(valeur) = recue.get(cle) {
            demande.insert(cle.into(), valeur.clone());
        }
    }
    // Son appel est à elle dès maintenant : sa place dans la conversation, et celle de sa prise.
    let appel = pompe::appel_neuf();
    demande.insert("callId".into(), json!(appel));
    let demande = Value::Object(demande);
    let proposee = pompe::proposer(&etat, &conversation, &demande, Some(&appel)).await?;
    pompe::oublier_la_proposition(&etat, &proposee);
    if proposee.get("missing").is_some_and(|m| !m.is_null()) {
        return Ok(reponse(
            StatusCode::OK,
            &json!({ "element": null, "proposition": proposee }),
        ));
    }
    let ligne = Ligne {
        media: media_de(&proposee),
        modele: dit(&proposee, "workflowName"),
        prompt: prompt_de(&proposee, &demande),
        demande,
        ..ligne_neuve(conversation, projet, lieu)
    };
    ranger(&etat, ligne, &proposee["call"]).await
}

fn ligne_neuve(conversation: String, projet: String, lieu: Lieu) -> Ligne {
    Ligne {
        id: uuid::Uuid::new_v4().to_string(),
        conversation,
        projet,
        lieu,
        etat: EtatDeLigne::Attend,
        media: String::new(),
        modele: String::new(),
        prompt: String::new(),
        demande: Value::Null,
        plan: None,
        appel: None,
        essais: 0,
        erreur: None,
        cree_le: instants::maintenant(),
    }
}

/// Met cette création au bout de la file, et à sa place dans sa conversation (`appel` : le sien) ; la réponse la dit. Son
/// échec, resté dans la file, part : elle le remplace.
async fn ranger(etat: &Etat, ligne: Ligne, appel: &Value) -> Resultat {
    let id = ligne.id.clone();
    let gardee = ligne.clone();
    etat.base
        .faire(move |connexion| {
            let sien = pompe::appel_de(&gardee);
            for ancienne in file_creations::toutes(connexion)? {
                if ancienne.etat == EtatDeLigne::Echec && sien.is_some() && pompe::appel_de(&ancienne) == sien {
                    file_creations::retirer(connexion, &ancienne.id)?;
                }
            }
            file_creations::ajouter(connexion, vec![gardee])
        })
        .await?;
    traces::annoncer(etat, &ligne, appel).await;
    dire(etat).await;
    dite(etat, &id).await
}

/// La réponse d'une création mise dans la file : son élément.
async fn dite(etat: &Etat, id: &str) -> Resultat {
    let element = vue(etat).await?["elements"]
        .as_array()
        .and_then(|elements| elements.iter().find(|e| e["id"] == id).cloned());
    Ok(reponse(StatusCode::ACCEPTED, &json!({ "element": element })))
}

/// `POST /api/file/film` : tous les plans à créer d'une bobine, dans l'ordre du film, en une seule demande.
async fn film(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let recue = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let (conversation, projet) = ou(&etat, &recue, "projet")?;
    etat.a_creer.un_geste_fait();
    ajouter_le_film(&etat, &conversation, &projet, &texte(&recue, "id")).await?;
    rendre(&etat).await
}

/// Les plans à créer d'une bobine mis au bout de la file ; le nombre ajouté (ceux qui y étaient déjà n'y vont pas deux
/// fois). Leurs prises iront dans cette conversation de ce projet, où que l'on soit ensuite.
pub async fn ajouter_le_film(etat: &Etat, conversation: &str, projet: &str, bobine: &str) -> Result<usize, Probleme> {
    let film = bobines::lire(&etat.base, bobine).await?;
    let plans = axolithe_agent::film::plans::a_faire(&film);
    if plans.is_empty() {
        return Err(Probleme::new(Code::FilmRienACreer));
    }
    // Ce qui empêche le premier plan de partir se dit tout de suite ; les autres dépendent de ceux d'avant.
    let premier = dit(&plans[0], "id");
    let demande = pompe::demande_du_plan(etat, conversation, projet, &film, &premier).await?;
    let modele = pompe::modele_du_plan(etat, conversation, &demande).await?;
    let cree_le = instants::maintenant();
    let lignes = plans
        .iter()
        .map(|plan| Ligne {
            id: uuid::Uuid::new_v4().to_string(),
            conversation: conversation.into(),
            projet: projet.into(),
            lieu: Lieu::Bobine,
            etat: EtatDeLigne::Attend,
            media: "video".into(),
            modele: modele.clone(),
            prompt: plan
                .pointer("/todo/prompt")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .into(),
            demande: Value::Null,
            plan: Some((bobine.into(), dit(plan, "id"))),
            appel: None,
            essais: 0,
            erreur: None,
            cree_le: cree_le.clone(),
        })
        .collect();
    let ajoutees = etat
        .base
        .faire(move |connexion| file_creations::ajouter(connexion, lignes))
        .await?;
    Ok(ajoutees.len())
}

async fn pause(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let recue = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let pause = recue
        .get("pause")
        .and_then(Value::as_bool)
        .ok_or_else(|| Probleme::new(Code::ActionInvalide))?;
    etat.a_creer.un_geste_fait();
    etat.base
        .faire(move |connexion| file_creations::mettre_en_pause(connexion, pause))
        .await?;
    rendre(&etat).await
}

async fn retirer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let id = texte(&corps::objet(&entetes, corps, corps::LIMITE).await?, "id");
    let retiree = etat
        .base
        .faire(move |connexion| {
            let ligne = file_creations::toutes(connexion)?.into_iter().find(|l| l.id == id);
            Ok(ligne.filter(|_| matches!(file_creations::retirer(connexion, &id), Ok(true))))
        })
        .await?
        .ok_or_else(|| Probleme::new(Code::FileIntrouvable))?;
    oublier(&etat, &retiree).await;
    rendre(&etat).await
}

/// Une création quitte la file sans se faire : sa proposition est oubliée, et le Chat le sait.
async fn oublier(etat: &Etat, ligne: &Ligne) {
    if let Some(proposee) = ligne.demande.get("proposition") {
        pompe::oublier_la_proposition(etat, proposee);
    }
    chat::retiree(etat, ligne).await;
    // Un échec est déjà dit.
    if ligne.etat != EtatDeLigne::Echec {
        traces::retirer(etat, ligne).await;
    }
}

/// Ce que le Chat a confié avec cette ligne ; rien pour une création lancée à la main.
pub(super) fn du_chat(ligne: &Ligne) -> Option<axolithe_boucle::creations::Confiee> {
    chat::de(ligne)
}

/// Un échec relancé attend de nouveau son tour : sa conversation ne dit plus cet échec, mais qu'il attend.
async fn relancer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let id = texte(&corps::objet(&entetes, corps, corps::LIMITE).await?, "id");
    etat.a_creer.un_geste_fait();
    let relancee = etat
        .base
        .faire(move |connexion| {
            let relancee = file_creations::relancer(connexion, &id)?;
            Ok(file_creations::toutes(connexion)?
                .into_iter()
                .find(|l| relancee && l.id == id))
        })
        .await?;
    let Some(ligne) = relancee else {
        return Err(Probleme::new(Code::FileIntrouvable).into());
    };
    match chat::de(&ligne) {
        Some(confiee) => chat::attend(&etat, &ligne, &confiee).await,
        None => traces::relancee(&etat, &ligne).await,
    }
    rendre(&etat).await
}

async fn vider(State(etat): State<Etat>) -> Resultat {
    let parties = etat
        .base
        .faire(|connexion| {
            let mut parties = file_creations::toutes(connexion)?;
            file_creations::vider(connexion)?;
            parties.retain(|l| l.etat != EtatDeLigne::EnCours);
            Ok(parties)
        })
        .await?;
    for ligne in &parties {
        oublier(&etat, ligne).await;
    }
    rendre(&etat).await
}

fn dit(objet: &Value, cle: &str) -> String {
    objet.get(cle).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// Ce qu'une proposition fait : `image` quand elle ne le dit pas.
fn media_de(proposee: &Value) -> String {
    match dit(proposee, "mediaType") {
        media if media.is_empty() => "image".into(),
        media => media,
    }
}

/// Le prompt tel qu'il se dit (un prompt de boîtes : sa légende).
fn prompt_de(proposee: &Value, demande: &Value) -> String {
    let prompt = [proposee.pointer("/plan/prompt"), demande.pointer("/arguments/prompt")]
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .find(|prompt| !prompt.is_empty())
        .unwrap_or_default();
    axolithe_agent::creation::prompt_dit(prompt)
}
