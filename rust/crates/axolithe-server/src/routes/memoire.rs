//! La mémoire vue de la page (`axolithe_store::souvenirs`) : `GET /api/memoire` (l'interrupteur, et ce qu'Axolithe retient), les
//! gestes `POST /api/memoire/corriger` (`{id, texte}`), `/deplacer` (`{id, ou, projet?}`), `/oublier` et `/remettre` (`{id}`),
//! qui rendent le souvenir, et `/tout-oublier` (`{confirm: true}`). L'interrupteur est la préférence `memory`.
//!
//! Le fil (`memoire`) dit ce qu'une réponse a retenu, quand cela change, et que la liste est à relire.

mod veilleur;

pub use veilleur::{Reveil, au_lancement};

use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use axolithe_core::evenements::Genre;
use axolithe_core::{Code, Probleme};
use axolithe_store::preferences;
use axolithe_store::reglages::{self, Cle};
use axolithe_store::souvenirs::gestes::{self, Geste};
use axolithe_store::souvenirs::{self, Ou, Souvenir, etapes};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/memoire", route_get(lire))
        .route("/api/memoire/corriger", route_post(corriger))
        .route("/api/memoire/deplacer", route_post(deplacer))
        .route("/api/memoire/oublier", route_post(oublier))
        .route("/api/memoire/remettre", route_post(remettre))
        .route("/api/memoire/tout-oublier", route_post(tout_oublier))
}

async fn objet(requete: Request) -> Result<Map<String, Value>, Probleme> {
    let (parties, corps_) = requete.into_parts();
    corps::objet(&parties.headers, corps_, corps::LIMITE).await
}

fn texte_de(corps: &Map<String, Value>, cle: &str) -> String {
    corps.get(cle).and_then(Value::as_str).unwrap_or_default().to_string()
}

async fn lire(State(etat): State<Etat>) -> Resultat {
    let preferences = preferences::relire(reglages::lire(&etat.base, Cle::Preferences).await?.as_ref());
    let liste = etat.base.faire(|connexion| souvenirs::liste(connexion)).await?;
    Ok(json(
        StatusCode::OK,
        &json!({
            "allumee": preferences.get("memory") != Some(&Value::Bool(false)),
            "possible": preferences::garde_l_historique(&preferences),
            "souvenirs": liste.iter().map(Souvenir::json).collect::<Vec<_>>(),
        }),
    ))
}

async fn corriger(State(etat): State<Etat>, requete: Request) -> Resultat {
    let corps = objet(requete).await?;
    let texte = texte_de(&corps, "texte");
    faire(&etat, &corps, Geste::Corriger { texte }).await
}

async fn deplacer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let corps = objet(requete).await?;
    let ou = Ou::lire(&texte_de(&corps, "ou")).ok_or_else(|| Probleme::new(Code::SouvenirPlaceInvalide))?;
    let projet = corps.get("projet").and_then(Value::as_str).map(str::to_string);
    faire(&etat, &corps, Geste::Deplacer { ou, projet }).await
}

async fn oublier(State(etat): State<Etat>, requete: Request) -> Resultat {
    faire(&etat, &objet(requete).await?, Geste::Oublier).await
}

async fn remettre(State(etat): State<Etat>, requete: Request) -> Resultat {
    faire(&etat, &objet(requete).await?, Geste::Remettre).await
}

async fn tout_oublier(State(etat): State<Etat>, requete: Request) -> Resultat {
    if objet(requete).await?.get("confirm") != Some(&Value::Bool(true)) {
        return Err(Probleme::new(Code::ConfirmerToutOublier).into());
    }
    let (nombre, reponses) = etat
        .base
        .faire(|connexion| {
            let reponses = etapes::toutes(connexion)?;
            Ok((gestes::tout_oublier(connexion)?, etapes::dites(connexion, reponses)?))
        })
        .await?;
    dire(&etat, reponses);
    Ok(json(StatusCode::OK, &json!({ "nombre": nombre })))
}

/// Fait `geste` sur le souvenir que `corps` nomme, le dit aux pages, et le rend.
async fn faire(etat: &Etat, corps: &Map<String, Value>, geste: Geste) -> Resultat {
    let id = texte_de(corps, "id");
    let faire = move |connexion: &mut _| gestes::faire(connexion, &id, &geste);
    let (souvenir, reponses) = etat.base.faire(faire).await?;
    dire(etat, reponses);
    Ok(json(StatusCode::OK, &json!({ "souvenir": souvenir.json() })))
}

/// Dit aux pages ces réponses, et que la liste a changé.
fn dire(etat: &Etat, reponses: Vec<Value>) {
    for reponse in reponses {
        etat.fil.publier(Genre::Memoire, reponse);
    }
    dire_la_liste(etat);
}

/// Ce qui se lit dans la page « Mémoire » a changé.
pub(crate) fn dire_la_liste(etat: &Etat) {
    etat.fil.publier(Genre::Memoire, json!({ "liste": true }));
}
