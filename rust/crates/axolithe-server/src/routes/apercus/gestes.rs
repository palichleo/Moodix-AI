//! Ce que l'utilisateur fait d'une version, dans la vue des prises : lire son code, ouvrir le dossier de son fichier.

use axolithe_core::{Code, Probleme};
use axolithe_machine::systeme;
use axolithe_store::apercus;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde_json::json;

use super::{numero_lu, sur_le_disque};
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

/// `GET /api/apercus/{conversation}/{numero}/code` : le fichier de cette version, tel qu'Axolithe l'a écrit. Du texte à lire,
/// jamais une page à ouvrir.
pub(super) async fn code(State(etat): State<Etat>, Path((conversation, numero)): Path<(String, String)>) -> Resultat {
    let numero = numero_lu(&numero)?;
    let contenu = sur_le_disque(&etat, move |historique| {
        apercus::contenu(historique, &conversation, numero)
    })
    .await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "code": String::from_utf8_lossy(&contenu) }),
    ))
}

/// `POST /api/apercus/{conversation}/{numero}/dossier` : le dossier où est son fichier, ouvert dans l'explorateur. La page ne
/// donne pas de chemin : c'est celui que la version a gardé.
pub(super) async fn dossier(
    State(etat): State<Etat>,
    Path((conversation, numero)): Path<(String, String)>,
) -> Resultat {
    let numero = numero_lu(&numero)?;
    let ouvert = sur_le_disque(&etat, move |historique| {
        let version = apercus::une(historique, &conversation, numero)?;
        let dossier = std::path::Path::new(&version.chemin)
            .parent()
            .ok_or_else(|| Probleme::new(Code::DossierAbsent))?
            .to_path_buf();
        systeme::ouvrir_dossier(&dossier.to_string_lossy(), std::slice::from_ref(&dossier))
    })
    .await?;
    Ok(json(StatusCode::OK, &json!({ "opened": ouvert.to_string_lossy() })))
}
