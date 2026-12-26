//! Les maquettes montrées dans une conversation (l'outil `preview`, `axolithe_outils::apercu`) :
//! - `GET /apercu/{conversation}/{numero}?key=` : une version, ouverte dans un cadre de la page ; `&page=contact.html` : une autre
//!   page de la même maquette, gardée avec elle. Elle porte sa propre politique
//!   (`POLITIQUE`) : enfermée, sans réseau, sans accès à la page ni au serveur. Celle du reste d'Axolithe ne change pas.
//! - `GET /apercu/vide` : une page vide, sous la même politique ; la page l'ouvre pour savoir si une maquette boucle.
//! - `GET /apercu/{conversation}/{numero}/{largeur}x{hauteur}.png?key=` : son image, prise par la page.
//! - `GET /api/apercus/{conversation}` : ses versions, avec leurs adresses ; elles ont changé : événement `maquettes` du fil.
//! - `POST /api/apercus/{conversation}/{numero}/image` `{largeur, hauteur, image}` : celle que la page n'avait pas pu prendre à temps.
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

use axolithe_core::evenements::Genre;
use axolithe_core::{Code, Probleme};
use axolithe_outils::apercu::integrer::{est_une_page, voisin_nomme};
use axolithe_store::apercus::{self, Ecran};

use crate::corps;
use crate::etat::Etat;
use crate::fichier_servi::{self, cle_donnee};
use crate::reponse::{Resultat, json};
use crate::securite::{cle_media, cle_media_valide};

mod copie;
pub mod dessins;
mod gestes;

/// Ce qu'une maquette peut faire : tourner, et rien d'autre. Ni réseau, ni fenêtre, ni formulaire, ni page parente ; elle ne
/// s'ouvre que dans un cadre d'Axolithe.
pub const POLITIQUE: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; \
style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; \
form-action 'none'; base-uri 'none'; webrtc 'block'; frame-ancestors 'self'";
/// Aucune connexion, vers rien. La politique de contenu n'arrête ni une page préparée d'avance (`<link rel=prerender>` demandait
/// son adresse entière), ni un appel vidéo ouvert dans un cadre de la maquette (mesuré le 25/12, Edge 159) : le modèle écrit ses
/// maquettes, elles s'ouvrent seules, et une adresse peut porter ce qu'il a lu. Un navigateur qui ne le connaît pas l'ignore.
const SANS_CONNEXION: &str = "()";

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/apercu/vide", route_get(vide))
        .route("/apercu/{conversation}/{numero}", route_get(ouvrir))
        .route("/apercu/{conversation}/{numero}/{image}", route_get(image))
        .route("/api/apercus/{conversation}", route_get(lister))
        .route("/api/apercus/{conversation}/{numero}/revenir", route_post(revenir))
        .route("/api/apercus/{conversation}/{numero}/image", route_post(garder_l_image))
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

/// Les versions d'une conversation ont changé, ou ce que leurs fichiers contiennent : les pages qui les montrent les relisent.
fn dire(etat: &Etat, conversation: &str) {
    etat.fil
        .publier(Genre::Maquettes, json!({ "conversationId": conversation }));
}

/// L'autre page que l'adresse demande (`&page=`), s'il y en a une.
fn page_donnee(requete: Option<&str>) -> Option<String> {
    let une = requete?.split('&').find_map(|une| une.strip_prefix("page="))?;
    // (Illisible, ou hors du dossier : le nom d'aucune.)
    Some(voisin_nomme("", une).unwrap_or_default())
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
        (HeaderName::from_static("connection-allowlist"), SANS_CONNEXION),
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
    // Ouverte seule, elle pourrait changer d'adresse et sortir : c'est la page d'Axolithe qui l'en empêche, dans son cadre.
    if entetes
        .get(HeaderName::from_static("sec-fetch-dest"))
        .is_some_and(|ou| ou != "iframe")
    {
        return Err(Probleme::new(Code::RequeteExterneRefusee).into());
    }
    let numero = numero_lu(&numero)?;
    let page = page_donnee(requete.as_deref());
    let prete = sur_le_disque(&etat, move |historique| {
        let version = apercus::une(historique, &conversation, numero)?;
        let mut voisin = |nom: &str| apercus::voisin(historique, &conversation, &version, nom);
        let (nom, contenu) = match page {
            // Une page gardée avec cette version, jamais un autre de ses fichiers.
            Some(page) if page != version.nom => {
                let contenu = est_une_page(&page).then(|| voisin(&page)).flatten();
                (
                    page,
                    contenu.ok_or_else(|| Probleme::new(Code::ApercuVersionIntrouvable))?,
                )
            }
            _ => (
                version.nom.clone(),
                apercus::contenu(historique, &conversation, numero)?,
            ),
        };
        Ok(copie::a_ouvrir(&String::from_utf8_lossy(&contenu), &nom, &mut voisin))
    })
    .await?;
    Ok(enfermee(prete))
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

/// La maquette que l'utilisateur a ouverte devant lui, telle que le modèle la lira (`axolithe_agent::formulation`) ; rien quand la
/// conversation n'a pas cette version.
pub(super) async fn a_l_ecran(etat: &Etat, conversation: &str, numero: &Value) -> Option<Value> {
    let numero = u32::try_from(numero.as_u64()?).ok()?;
    let id = conversation.to_string();
    sur_le_disque(etat, move |historique| {
        let versions = apercus::liste(historique, &id)?;
        let Some(elle) = versions.iter().find(|version| version.numero == numero) else {
            return Ok(None);
        };
        let actuelles = apercus::actuelles(&versions);
        let fichier = versions
            .iter()
            .find(|autre| autre.est_de(&elle.chemin) && actuelles.contains(&autre.numero));
        Ok(Some(json!({ "maquette": {
            "nom": apercus::nom_dit(&versions, elle),
            "version": elle.version,
            "fichier": fichier.map(|version| version.version),
        }})))
    })
    .await
    .ok()?
}

async fn lister(State(etat): State<Etat>, Path(conversation): Path<String>) -> Resultat {
    let versions = versions(&etat, &conversation).await?;
    Ok(json(StatusCode::OK, &json!({ "versions": versions })))
}

/// Au clic de l'utilisateur seulement : le modèle n'a pas cette route, il écrit ses fichiers avec ses outils.
async fn revenir(State(etat): State<Etat>, Path((conversation, numero)): Path<(String, String)>) -> Resultat {
    let (id, numero) = (conversation.clone(), numero_lu(&numero)?);
    let empreintes = etat.empreintes.de(&conversation);
    let (gardee, revenue) = sur_le_disque(&etat, move |historique| {
        // Pas pendant qu'un outil d'Axolithe écrit.
        let _seul = axolithe_outils::empreintes::seul_a_ecrire();
        let versions = apercus::liste(historique, &id)?;
        let deja = apercus::actuelles(&versions).contains(&numero);
        let (voulue, gardee) = apercus::revenir(historique, &id, numero)?;
        // Ce qu'Axolithe avait montré, le modèle l'a écrit : une retouche ne lui demande pas de tout relire.
        let connue = !deja && voulue.origine != apercus::Origine::Remplacee;
        if connue {
            let chemin = std::path::Path::new(&voulue.chemin);
            empreintes.redevenu(chemin, &apercus::contenu(historique, &id, numero)?);
            for nom in voulue.voisins.keys() {
                if let Some(contenu) = apercus::voisin(historique, &id, &voulue, nom) {
                    empreintes.redevenu(&chemin.with_file_name(nom), &contenu);
                }
            }
        }
        let revenue = connue.then(|| (apercus::nom_dit(&versions, &voulue), voulue.version));
        Ok((gardee, revenue))
    })
    .await?;
    if let Some((nom, version)) = revenue {
        let historique = super::donnees::historique_garde(&etat).await?;
        etat.boucle()
            .maquette_revenue(&conversation, &nom, version, historique)
            .await;
    }
    dire(&etat, &conversation);
    let versions = versions(&etat, &conversation).await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "gardee": gardee.map(|version| version.numero), "versions": versions }),
    ))
}

/// Une version vue sans être vérifiée (la fenêtre était réduite, ou l'agent ne l'a pas montrée) : la page en prend l'image.
async fn garder_l_image(
    State(etat): State<Etat>,
    Path((conversation, numero)): Path<(String, String)>,
    demande: Request,
) -> Resultat {
    let numero = numero_lu(&numero)?;
    let (parties, corps_) = demande.into_parts();
    let vu = Value::Object(corps::objet(&parties.headers, corps_, corps::LIMITE).await?);
    let cote = |nom: &str| {
        vu[nom]
            .as_u64()
            .and_then(|px| u32::try_from(px).ok())
            .filter(|px| (1..=3840).contains(px))
    };
    let (Some(largeur), Some(hauteur)) = (cote("largeur"), cote("hauteur")) else {
        return Err(Probleme::new(Code::ImageJointeInvalide).into());
    };
    let (id, image) = (
        conversation.clone(),
        vu["image"].as_str().unwrap_or_default().to_owned(),
    );
    sur_le_disque(&etat, move |historique| {
        apercus::garder_l_image(historique, &id, numero, Ecran { largeur, hauteur }, &image)
    })
    .await?;
    dire(&etat, &conversation);
    Ok(json(StatusCode::OK, &json!({})))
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
