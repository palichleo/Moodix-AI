//! Les créations cloud (`moodix_create::distant`) : les comptes, leur interrupteur et leur accord, le plafond, « Vos
//! données », la clé de Runware (au coffre), le catalogue d'un compte et ses prix, le registre des dépenses, les
//! créations perdues de vue (« J'ai vu », « Retrouver »), ce que le service dit de ses dépenses.
//!
//! La proposition et « Générer » d'une création cloud passent par les routes des créations (`/api/tools/action`,
//! `/api/tools/execute`), qui appellent `Distant::proposer` et `Distant::generer`.

use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use moodix_core::Probleme;
use moodix_create::distant::modele::Compte;
use moodix_create::distant::{Distant, compte_de};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::inventaire::{Domaine::Creation, RouteConnue, post};
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/cloud", route_get(resume))
        .route("/api/cloud/spending", route_get(registre))
        .route("/api/cloud/catalog", route_get(catalogue))
        .route("/api/cloud/spending/seen", route_post(registre_vu))
        .route("/api/cloud/lost/seen", route_post(perdue_vue))
        .route("/api/cloud/lost/find", route_post(retrouver))
        .route("/api/cloud/creations", route_post(activer))
        .route("/api/cloud/cap", route_post(plafonner))
        .route("/api/cloud/data", route_post(donnees))
        .route("/api/cloud/key", route_post(cle))
        .route("/api/cloud/via", route_post(passer_par))
        .route("/api/cloud/spent", route_post(depenses))
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    // Un modèle cloud ajouté à la liste de Paramètres › Modèles : la table des modèles et leurs choix
    // (lib/model-choices.mjs, lib/model-director.mjs), portés avec le catalogue.
    post("/api/cloud/models", Creation, 5),
];

async fn objet(requete: Request) -> Result<Map<String, Value>, Probleme> {
    let (parties, corps) = requete.into_parts();
    corps::objet(&parties.headers, corps, corps::LIMITE).await
}

fn distant(etat: &Etat) -> &std::sync::Arc<Distant> {
    &etat.distant
}

async fn resume(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &distant(&etat).resume().await?))
}

async fn registre(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &distant(&etat).registre().await?))
}

async fn catalogue(State(etat): State<Etat>, Query(parametres): Query<Map<String, Value>>) -> Resultat {
    let compte = parametres
        .get("account")
        .and_then(Value::as_str)
        .and_then(Compte::depuis);
    Ok(json(StatusCode::OK, &distant(&etat).catalogue_du_compte(compte).await?))
}

async fn registre_vu(State(etat): State<Etat>, requete: Request) -> Resultat {
    objet(requete).await?;
    distant(&etat).registre_vu().await?;
    Ok(json(StatusCode::OK, &distant(&etat).resume().await?))
}

/// L'identifiant d'une ligne du registre (`String(body?.id ?? '')`).
fn id_de(entree: &Map<String, Value>) -> String {
    match entree.get("id") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(id)) => id.clone(),
        Some(autre) => moodix_create::distant::service::chaine(Some(autre)),
    }
}

async fn perdue_vue(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    distant(&etat).perdue_vue(&id_de(&entree)).await?;
    Ok(json(StatusCode::OK, &distant(&etat).resume().await?))
}

async fn retrouver(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let trouvee = distant(&etat).retrouver(&id_de(&entree)).await?;
    let mut reponse = Map::from_iter([("found".to_owned(), trouvee)]);
    if let Value::Object(resume) = distant(&etat).resume().await? {
        reponse.extend(resume);
    }
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}

async fn activer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let compte = compte_de(entree.get("account"))?;
    let allume = entree.get("on") == Some(&Value::Bool(true));
    let accord = entree.get("accord").filter(|accord| !accord.is_null());
    let comptes = distant(&etat).activer(compte, allume, accord).await?;
    Ok(json(StatusCode::OK, &json!({ "accounts": comptes })))
}

async fn plafonner(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let compte = compte_de(entree.get("account"))?;
    let comptes = distant(&etat).plafonner(compte, entree.get("cap")).await?;
    Ok(json(StatusCode::OK, &json!({ "accounts": comptes })))
}

async fn donnees(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let compte = compte_de(entree.get("account"))?;
    let comptes = distant(&etat).donnees(compte, &entree).await?;
    Ok(json(StatusCode::OK, &json!({ "accounts": comptes })))
}

async fn cle(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let compte = compte_de(entree.get("account"))?;
    let valeur = entree
        .get("key")
        .filter(|valeur| !valeur.is_null())
        .cloned()
        .unwrap_or_else(|| json!(""));
    let comptes = distant(&etat).garder_la_cle(compte, &valeur).await?;
    Ok(json(StatusCode::OK, &json!({ "accounts": comptes })))
}

async fn passer_par(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let compte = compte_de(entree.get("account"))?;
    // (`data.via[body.model]` : une clé absente s'écrivait « undefined ».)
    let modele = match entree.get("model") {
        None => "undefined".to_owned(),
        Some(Value::String(modele)) => modele.clone(),
        Some(autre) => moodix_create::distant::service::chaine(Some(autre)),
    };
    distant(&etat).passer_par(&modele, compte).await?;
    Ok(json(StatusCode::OK, &json!({ "ok": true })))
}

async fn depenses(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let compte = compte_de(entree.get("account"))?;
    Ok(json(StatusCode::OK, &distant(&etat).depenses_du_service(compte).await?))
}
