//! Les maquettes montrées dans une conversation (l'outil `preview`, `moodix_outils::apercu`) :
//! - `GET /apercu/{conversation}/{numero}?key=` : une version, ouverte dans un cadre de la page. Elle porte sa propre politique
//!   (`POLITIQUE`) : enfermée, sans réseau, sans accès à la page ni au serveur. Celle du reste de Moodix ne change pas.
//! - `GET /apercu/vide` : une page vide, sous la même politique ; la page l'ouvre pour savoir si une maquette boucle.
//! - `GET /apercu/{conversation}/{numero}/{largeur}x{hauteur}.png?key=` : son image, prise par la page.
//! - `GET /api/apercus/{conversation}` : ses versions, avec leurs adresses.
//! - `POST /api/apercus/{conversation}/{numero}/revenir` : le fichier d'origine remis comme cette version.
//! - `GET /api/apercus/{conversation}/{numero}/code`, `POST /api/apercus/{conversation}/{numero}/dossier` : son code à lire, et le
//!   dossier de son fichier ouvert (`gestes`).
//! - `POST /api/apercus/dessins/{id}/prendre`, puis `POST /api/apercus/dessins/{id}` : une page ouvre la maquette que le modèle
//!   demande à vérifier (événement `apercu` du fil), et rend ce qu'elle a vu (`dessins`).

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, RawQuery, Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Value, json};

use moodix_core::{Code, Probleme};
use moodix_store::apercus::{self, Ecran};

use crate::corps;
use crate::etat::Etat;
use crate::fichier_servi::{self, cle_donnee};
use crate::reponse::{Resultat, json};
use crate::securite::{cle_media, cle_media_valide};

mod copie;
pub mod dessins;
mod gestes;

/// Ce qu'une maquette peut faire : tourner, et rien d'autre. Ni réseau, ni fenêtre, ni formulaire, ni page parente ; elle ne
/// s'ouvre que dans un cadre de Moodix.
pub const POLITIQUE: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; \
style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; \
form-action 'none'; base-uri 'none'; webrtc 'block'; frame-ancestors 'self'";

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/apercu/vide", route_get(vide))
        .route("/apercu/{conversation}/{numero}", route_get(ouvrir))
        .route("/apercu/{conversation}/{numero}/{image}", route_get(image))
        .route("/api/apercus/{conversation}", route_get(lister))
        .route("/api/apercus/{conversation}/{numero}/revenir", route_post(revenir))
        .route("/api/apercus/{conversation}/{numero}/code", route_get(gestes::code))
        .route(
            "/api/apercus/{conversation}/{numero}/dossier",
            route_post(gestes::dossier),
        )
        .route("/api/apercus/dessins/{id}/prendre", route_post(prendre))
        .route("/api/apercus/dessins/{id}", route_post(rendre))
}

/// Un travail sur les fichiers des versions, hors des tâches du serveur.
async fn sur_le_disque<T: Send + 'static>(
    etat: &Etat,
    travail: impl FnOnce(&std::path::Path) -> Result<T, Probleme> + Send + 'static,
) -> Result<T, Probleme> {
    let historique = etat.dossiers.historique.clone();
    tokio::task::spawn_blocking(move || travail(&historique))
        .await
        .map_err(Probleme::interne)?
}

/// Ce que signe la clé d'une version : sa conversation et son numéro, jamais confondus avec un média.
fn signee(conversation: &str) -> String {
    format!("apercu/{conversation}")
}

/// L'adresse d'une version, avec sa clé.
fn adresse(etat: &Etat, conversation: &str, numero: u32) -> String {
    let cle = cle_media(&etat.secret_medias, &signee(conversation), &numero.to_string());
    format!("/apercu/{conversation}/{numero}?key={cle}")
}

fn numero_lu(numero: &str) -> Result<u32, Probleme> {
    numero
        .parse()
        .map_err(|_| Probleme::new(Code::ApercuVersionIntrouvable))
}

fn cle_verifiee(etat: &Etat, conversation: &str, numero: &str, requete: Option<&str>) -> Result<(), Probleme> {
    cle_media_valide(&etat.secret_medias, cle_donnee(requete), &signee(conversation), numero)
}

/// Une page HTML enfermée par `POLITIQUE`.
fn enfermee(html: String) -> Response {
    let mut reponse = Response::new(Body::from(html));
    let siens = reponse.headers_mut();
    for (nom, valeur) in [
        (header::CONTENT_TYPE, "text/html; charset=utf-8"),
        (header::CONTENT_SECURITY_POLICY, POLITIQUE),
        (HeaderName::from_static("x-dns-prefetch-control"), "off"),
    ] {
        siens.insert(nom, HeaderValue::from_static(valeur));
    }
    reponse
}

async fn vide() -> Response {
    enfermee("<!doctype html><title></title>".into())
}

async fn ouvrir(
    State(etat): State<Etat>,
    Path((conversation, numero)): Path<(String, String)>,
    RawQuery(requete): RawQuery,
    entetes: HeaderMap,
) -> Resultat {
    cle_verifiee(&etat, &conversation, &numero, requete.as_deref())?;
    // Ouverte seule, elle pourrait changer d'adresse et sortir : c'est la page de Moodix qui l'en empêche, dans son cadre.
    if entetes
        .get(HeaderName::from_static("sec-fetch-dest"))
        .is_some_and(|ou| ou != "iframe")
    {
        return Err(Probleme::new(Code::RequeteExterneRefusee).into());
    }
    let numero = numero_lu(&numero)?;
    let contenu = sur_le_disque(&etat, move |historique| {
        apercus::contenu(historique, &conversation, numero)
    })
    .await?;
    Ok(enfermee(copie::a_ouvrir(&String::from_utf8_lossy(&contenu))))
}

async fn image(
    State(etat): State<Etat>,
    Path((conversation, numero, nom)): Path<(String, String, String)>,
    RawQuery(requete): RawQuery,
    entetes: HeaderMap,
) -> Resultat {
    cle_verifiee(&etat, &conversation, &numero, requete.as_deref())?;
    let numero = numero_lu(&numero)?;
    let ecran = nom
        .strip_suffix(".png")
        .and_then(Ecran::lu)
        .ok_or_else(|| Probleme::new(Code::ApercuVersionIntrouvable))?;
    let chemin = sur_le_disque(&etat, move |historique| {
        apercus::image(historique, &conversation, numero, ecran)
    })
    .await?;
    let mut reponse = fichier_servi::servir(&chemin, "image/png", &entetes).await?;
    // Elle ne change jamais : gardée par la page.
    reponse.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    Ok(reponse)
}

/// Les versions d'une conversation, telles que la page les lit.
async fn versions(etat: &Etat, conversation: &str) -> Result<Vec<Value>, Probleme> {
    let id = conversation.to_string();
    let (versions, images, actuelles) = sur_le_disque(etat, move |historique| {
        let versions = apercus::liste(historique, &id)?;
        let images = apercus::images(historique, &id)?;
        let actuelles = apercus::actuelles(&versions);
        Ok((versions, images, actuelles))
    })
    .await?;
    Ok(versions
        .iter()
        .map(|version| {
            let ouverte = adresse(etat, conversation, version.numero);
            let images: serde_json::Map<String, Value> = images
                .iter()
                .filter(|(numero, _)| *numero == version.numero)
                .map(|(_, ecran)| {
                    let vers = format!("{}/{ecran}.png?", version.numero);
                    (
                        ecran.to_string(),
                        json!(ouverte.replacen(&format!("{}?", version.numero), &vers, 1)),
                    )
                })
                .collect();
            let mut json = version.json();
            json["actuelle"] = json!(actuelles.contains(&version.numero));
            json["adresse"] = json!(ouverte);
            json["images"] = Value::Object(images);
            json
        })
        .collect())
}

async fn lister(State(etat): State<Etat>, Path(conversation): Path<String>) -> Resultat {
    let versions = versions(&etat, &conversation).await?;
    Ok(json(StatusCode::OK, &json!({ "versions": versions })))
}

/// Au clic de l'utilisateur seulement : le modèle n'a pas cette route, il écrit ses fichiers avec ses outils.
async fn revenir(State(etat): State<Etat>, Path((conversation, numero)): Path<(String, String)>) -> Resultat {
    let (id, numero) = (conversation.clone(), numero_lu(&numero)?);
    let gardee = sur_le_disque(&etat, move |historique| {
        // Pas pendant qu'un outil de Moodix écrit.
        let _seul = moodix_outils::empreintes::seul_a_ecrire();
        apercus::revenir(historique, &id, numero)
    })
    .await?
    .1;
    let versions = versions(&etat, &conversation).await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "gardee": gardee.map(|version| version.numero), "versions": versions }),
    ))
}

async fn prendre(State(etat): State<Etat>, Path(id): Path<String>) -> Resultat {
    Ok(json(StatusCode::OK, &json!({ "prise": etat.dessins.prendre(&id) })))
}

async fn rendre(State(etat): State<Etat>, Path(id): Path<String>, demande: Request) -> Resultat {
    let (parties, corps_) = demande.into_parts();
    let vu = corps::objet(&parties.headers, corps_, corps::LIMITE).await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "recue": etat.dessins.rendre(&id, Value::Object(vu)) }),
    ))
}
