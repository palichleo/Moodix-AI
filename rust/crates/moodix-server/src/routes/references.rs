//! Les références d'un projet (« #ref2 », `moodix_store::references`) : la liste, l'envoi d'un fichier, sa
//! préparation, sa suppression, et ses fichiers servis (`/media/resources/<id>/<partie>?key=`).
//!
//! La lecture d'une référence par le modèle (`/api/resources/read`) vient avec l'agent (étape 6).

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, RawQuery, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::Response;
use axum::routing::{get as route_get, post as route_post};
use futures_util::StreamExt;
use moodix_core::file::{Demande, Genre, Refus};
use moodix_core::{Code, Probleme};
use moodix_store::js;
use moodix_store::references::{self, Annonce, Partie};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::fichier_servi;
use crate::reponse::{Resultat, json};
use crate::securite::{cle_media, cle_media_valide};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/resources", route_get(lister))
        .route("/api/resources/upload", route_post(envoyer))
        .route("/api/resources/update", route_post(modifier))
        .route("/api/resources/delete", route_post(supprimer))
        .route("/media/resources/{reference}/{partie}", route_get(media))
}

/// L'adresse signée d'un fichier d'une référence (`resourceUrl`).
pub fn adresse(etat: &Etat, id: &str, partie: Partie) -> String {
    format!(
        "/media/resources/{id}/{}?key={}",
        partie.nom(),
        cle_media(&etat.secret_medias, id, partie.nom())
    )
}

/// Ce que la page lit d'une référence (`resourceView`) : sa fiche et les adresses de ses fichiers.
pub fn vue(etat: &Etat, fiche: Value) -> Value {
    let Value::Object(mut vue) = fiche else {
        return fiche;
    };
    let id = vue.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    let prete = vue.get("ready").and_then(Value::as_bool) == Some(true);
    vue.insert("originalUrl".into(), json!(adresse(etat, &id, Partie::Original)));
    vue.insert(
        "previewUrl".into(),
        if prete {
            json!(adresse(etat, &id, Partie::Apercu))
        } else {
            Value::Null
        },
    );
    Value::Object(vue)
}

async fn lister(State(etat): State<Etat>) -> Resultat {
    let fiches = references::lister(&etat.base, None).await?;
    let vues: Vec<Value> = fiches.into_iter().map(|fiche| vue(&etat, fiche)).collect();
    Ok(json(StatusCode::OK, &json!({ "resources": vues })))
}

fn entete<'a>(entetes: &'a HeaderMap, nom: &str) -> Option<&'a str> {
    entetes.get(nom).and_then(|valeur| valeur.to_str().ok())
}

/// Un fichier envoyé depuis le Studio ou la boîte d'un chat : une référence de son projet, ou celle du même fichier
/// déjà gardée là (`existing`, 200).
async fn envoyer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = Demande::new(Genre::ImportReference, &[], false);
    let _place = etat
        .file
        .prendre(demande, moodix_core::file::Politique::SiLibre)
        .await
        .map_err(|refus| match refus {
            Refus::Occupe { .. } | Refus::Annule | Refus::Fermee => Probleme::new(Code::ApplicationOccupee),
        })?;
    let nom = js::decoder_uri(entete(&entetes, "x-resource-name").unwrap_or_default())
        .ok_or_else(|| Probleme::new(Code::NomFichierInvalide))?;
    let mime = entete(&entetes, header::CONTENT_TYPE.as_str())
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default()
        .to_string();
    let longueur = entete(&entetes, header::CONTENT_LENGTH.as_str()).and_then(|texte| texte.trim().parse().ok());
    // Le projet de la conversation (le Studio, un chat) : ses références y sont partagées.
    let projet = entete(&entetes, "x-resource-project")
        .filter(|projet| !projet.is_empty())
        .unwrap_or("inbox");
    let annonce = Annonce {
        nom,
        mime,
        longueur,
        projet: projet.to_string(),
        origine: None,
    };
    let mut envoi = references::commencer(&etat.dossiers.donnees, annonce).await?;
    let recu = tokio::time::timeout(corps::DELAI, async {
        let mut flux = corps.into_data_stream();
        while let Some(morceau) = flux.next().await {
            envoi.ajouter(&morceau.map_err(Probleme::interne)?).await?;
        }
        Ok::<_, Probleme>(())
    })
    .await;
    match recu {
        Ok(resultat) => resultat?,
        Err(_) => return Err(Probleme::interne("envoi de référence trop lent").into()),
    }
    let fiche = envoi.finir(&etat.base).await?;
    let statut = if fiche.get("existing").is_some() {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };
    Ok(json(statut, &vue(&etat, fiche)))
}

fn texte<'a>(corps: &'a Map<String, Value>, cle: &str) -> &'a str {
    corps.get(cle).and_then(Value::as_str).unwrap_or_default()
}

/// Une création ou une réponse tourne : une référence que le modèle peut lire ne change pas en dessous de lui.
fn reponse_en_cours(etat: &Etat) -> bool {
    etat.file
        .en_cours()
        .iter()
        .any(|(genre, _)| matches!(genre, Genre::Creation | Genre::ReponseChat))
}

async fn modifier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let id = references::identifiant(texte(&corps, "id"))?;
    let patch = corps.get("patch").cloned().unwrap_or(Value::Null);
    if reponse_en_cours(&etat) {
        let fiche = references::fiche(&etat.base, id).await?;
        let prete = fiche.get("ready").and_then(Value::as_bool) == Some(true);
        if prete || !js::vrai(patch.get("prepared")) {
            return Err(Probleme::new(Code::AttendreModifierRessource).into());
        }
    }
    let fiche = references::modifier(&etat.base, &etat.dossiers.donnees, id, &patch).await?;
    Ok(json(StatusCode::OK, &vue(&etat, fiche)))
}

async fn supprimer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let id = references::identifiant(texte(&corps, "id"))?;
    if reponse_en_cours(&etat) {
        let fiche = references::fiche(&etat.base, id).await?;
        if fiche.get("ready").and_then(Value::as_bool) == Some(true) {
            return Err(Probleme::new(Code::AttendreSupprimerRessource).into());
        }
    }
    references::retirer(&etat.base, &etat.dossiers.donnees, id).await?;
    Ok(json(StatusCode::OK, &json!({ "deleted": true })))
}

/// Un identifiant d'adresse comme l'ancien serveur le prenait (`[0-9a-f-]{36}`) : sinon, la page est introuvable.
fn segment_d_identifiant(texte: &str) -> bool {
    texte.len() == 36
        && texte
            .bytes()
            .all(|octet| octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet) || octet == b'-')
}

async fn media(
    State(etat): State<Etat>,
    Path((id, partie)): Path<(String, String)>,
    RawQuery(requete): RawQuery,
    entetes: HeaderMap,
) -> Resultat {
    let partie = Partie::depuis(&partie).filter(|_| segment_d_identifiant(&id));
    let Some(partie) = partie else {
        return Err(Probleme::new(Code::PageIntrouvable).into());
    };
    cle_media_valide(
        &etat.secret_medias,
        fichier_servi::cle_donnee(requete.as_deref()),
        &id,
        partie.nom(),
    )?;
    let fichier = references::media(&etat.base, &etat.dossiers.donnees, &id, partie).await?;
    let reponse: Response = fichier_servi::servir(&fichier.chemin, &fichier.mime, &entetes).await?;
    Ok(reponse)
}
