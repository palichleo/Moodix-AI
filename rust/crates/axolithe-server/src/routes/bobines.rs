//! Les bobines (`axolithe_store::bobines`) et la Distribution d'un projet (`axolithe_store::distribution`) : listées,
//! relues, gardées, renommées, mises de côté, revenues ; les membres ajoutés, changés, retirés.
//!
//! Les sons importés et les films : `medias.rs` ; les fichiers des bobines et leur export : `exports.rs` ; ce qui
//! garde une image comme prise (`/api/distribution/import`) est avec les prises (`routes/donnees.rs`).

pub mod prises;

use axolithe_core::{Code, Probleme};
use axolithe_store::{bobines, distribution, js};
use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use crate::ailleurs::ailleurs;
use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

// Un chemin à paramètre prend aussi ce qu'une autre méthode y demande (`POST /api/montages/{bobine}`) : ce qu'il ne
// sait pas faire va où le reste du serveur l'envoie (`ailleurs`), pas à un 405.
// Et un GET sur un chemin écrit (`GET /api/montages/save`) est lu comme l'ancien serveur le lisait : une bobine
// « save », invalide.
pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/montages", route_get(lister_bobines).fallback(ailleurs))
        .route("/api/montages/{bobine}", route_get(lire_bobine).fallback(ailleurs))
        .route(
            "/api/montages/{bobine}/{*reste}",
            route_get(lire_bobine).fallback(ailleurs),
        )
        .route("/api/montages/prises", route_post(prises::lire).get(lire_bobine))
        .route("/api/montages/save", route_post(enregistrer).get(lire_bobine))
        .route("/api/montages/remove", route_post(retirer).get(lire_bobine))
        .route("/api/montages/rename", route_post(renommer).get(lire_bobine))
        .route("/api/montages/restore", route_post(restaurer).get(lire_bobine))
        .route("/api/montages/erase", route_post(effacer).get(lire_bobine))
        .route(
            "/api/distribution/{projet}",
            route_get(lire_distribution).fallback(ailleurs),
        )
        .route(
            "/api/distribution/save",
            route_post(enregistrer_membre).get(lire_distribution),
        )
        .route(
            "/api/distribution/remove",
            route_post(retirer_membre).get(lire_distribution),
        )
}

/// Les segments d'un chemin après `prefixe`, décodés comme `decodeURIComponent` ; un mauvais : « Adresse
/// invalide. ».
fn segments(uri: &Uri, prefixe: &str) -> Result<Vec<String>, Probleme> {
    uri.path()
        .strip_prefix(prefixe)
        .unwrap_or_default()
        .split('/')
        .map(|segment| js::decoder_uri(segment).ok_or_else(|| Probleme::new(Code::AdresseInvalide)))
        .collect()
}

/// Toutes les bobines, la dernière changée d'abord.
async fn lister_bobines(State(etat): State<Etat>) -> Resultat {
    let liste = bobines::lister(&etat.base).await?;
    Ok(json(StatusCode::OK, &json!({ "montages": liste })))
}

pub(crate) async fn lire_bobine(State(etat): State<Etat>, uri: Uri) -> Resultat {
    let segments = segments(&uri, "/api/montages/")?;
    let [id] = segments.as_slice() else {
        return Err(Probleme::new(Code::BobineIntrouvable).into());
    };
    Ok(json(StatusCode::OK, &bobines::lire(&etat.base, id).await?))
}

fn texte<'a>(corps: &'a Map<String, Value>, cle: &str) -> &'a str {
    corps.get(cle).and_then(Value::as_str).unwrap_or_default()
}

async fn lire_corps(entetes: &HeaderMap, corps: Body) -> Result<Map<String, Value>, Probleme> {
    corps::objet(entetes, corps, corps::LIMITE).await
}

/// Une bobine gardée ; `archive` : « Enregistrer » la met dans les Archives telle qu'elle est.
async fn enregistrer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = lire_corps(&entetes, corps).await?;
    let bobine = corps.get("montage").cloned().unwrap_or(Value::Null);
    let archiver = corps.get("archive") == Some(&Value::Bool(true));
    // `revision` : celle que la page a lue. Le serveur écrit aussi dans une bobine (un plan, une prise faite).
    let depuis = corps.get("revision").and_then(Value::as_str);
    let gardee = bobines::enregistrer_depuis(&etat.base, &bobine, archiver, depuis).await?;
    // Les sons apportés qu'elle nomme, et ceux que son « Annuler » peut ramener (`held`) ; ses fichiers suivent.
    let tenus: Vec<String> = corps
        .get("held")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(256)
        .filter_map(|son| son.as_str().map(str::to_string))
        .collect();
    super::exports::apres_un_changement(&etat, &gardee, &tenus);
    dire(&etat, &gardee);
    Ok(json(StatusCode::OK, &gardee))
}

async fn retirer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = lire_corps(&entetes, corps).await?;
    let id = texte(&corps, "id");
    let retiree = bobines::retirer(&etat.base, id).await?;
    publier(&etat, json!({ "id": id, "retiree": true }));
    Ok(json(StatusCode::OK, &retiree))
}

/// Une bobine renommée depuis son menu pendant qu'une autre est ouverte.
async fn renommer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = lire_corps(&entetes, corps).await?;
    let nom = corps.get("name").cloned().unwrap_or(Value::Null);
    let renommee = bobines::renommer(&etat.base, texte(&corps, "id"), &nom).await?;
    super::exports::apres_un_changement(&etat, &renommee, &[]);
    dire(&etat, &renommee);
    Ok(json(
        StatusCode::OK,
        &json!({ "id": renommee["id"], "name": renommee["name"] }),
    ))
}

/// Une bobine de la corbeille revenue parmi les autres.
async fn restaurer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = lire_corps(&entetes, corps).await?;
    let id = texte(&corps, "id");
    let revenue = bobines::restaurer(&etat.base, id).await?;
    // (Une illisible revient aussi : elle n'a rien à dire aux pages ouvertes.)
    if let Ok(bobine) = bobines::lire(&etat.base, id).await {
        dire(&etat, &bobine);
    }
    Ok(json(StatusCode::OK, &revenue))
}

/// Une bobine de la corbeille effacée pour de bon, sans attendre ses 30 jours, avec les sons apportés pour elle seule. Ses
/// prises ne sont pas touchées.
async fn effacer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = lire_corps(&entetes, corps).await?;
    if corps.get("confirm") != Some(&Value::Bool(true)) {
        return Err(Probleme::new(Code::ConfirmerEffacementBobine).into());
    }
    let id = texte(&corps, "id");
    let sons = bobines::effacer(&etat.base, id).await?;
    super::medias::sans_leur_bobine(&etat, sons).await;
    Ok(json(StatusCode::OK, &json!({ "erased": id })))
}

async fn lire_distribution(State(etat): State<Etat>, uri: Uri) -> Resultat {
    let segments = segments(&uri, "/api/distribution/")?;
    let projet = segments.first().map(String::as_str).unwrap_or_default();
    Ok(json(StatusCode::OK, &distribution::lire(&etat.base, projet).await?))
}

/// Un personnage ou un lieu ajouté ou changé dans la Distribution d'un projet.
async fn enregistrer_membre(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = lire_corps(&entetes, corps).await?;
    let projet = texte(&corps, "project");
    bobines::projet_requis(&etat.base, projet).await?;
    let membre = corps.get("member").cloned().unwrap_or(Value::Null);
    Ok(json(
        StatusCode::OK,
        &distribution::enregistrer(&etat.base, projet, &membre).await?,
    ))
}

async fn retirer_membre(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = lire_corps(&entetes, corps).await?;
    let id = corps.get("id").cloned().unwrap_or(Value::Null);
    Ok(json(
        StatusCode::OK,
        &distribution::retirer(&etat.base, texte(&corps, "project"), &id).await?,
    ))
}

/// Une bobine écrite, par la page ou par le serveur : les pages qui la montrent la relisent (sa révision : `updatedAt`),
/// et la file montre ses plans tels qu'elle les dit maintenant. Son nom avec elle : renommée, sa révision ne change pas.
pub(crate) fn dire(etat: &Etat, bobine: &Value) {
    publier(
        etat,
        json!({ "id": bobine["id"], "revision": bobine["updatedAt"], "name": bobine["name"] }),
    );
}

fn publier(etat: &Etat, dite: Value) {
    etat.fil.publier(axolithe_core::evenements::Genre::Bobine, dite);
    let etat = etat.clone();
    tokio::spawn(async move { super::file::redire(&etat).await });
}
