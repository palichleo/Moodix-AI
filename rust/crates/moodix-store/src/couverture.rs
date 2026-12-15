//! La couverture d'une conversation (`History.preview`, `coverOf`) : la vignette de sa dernière prise quand il y en
//! a une, sinon l'image elle-même (jamais une vidéo ni un son ; l'image d'un objet en 3D), sinon sa dernière image jointe.

use std::path::Path;

use moodix_core::{Code, Probleme};
use rusqlite::Connection;
use serde_json::{Value, json};

use crate::conversations;
use crate::medias::{Source, media_genere};
use crate::prises::{self, Session};
use crate::vignettes;

/// Les octets de la couverture et leur type ; rien quand la conversation n'a rien à montrer.
pub fn couverture(
    connexion: &Connection,
    session: &Session,
    historique: &Path,
    sorties: &Path,
    donnees: &Path,
    id: &str,
) -> Result<Option<(Vec<u8>, &'static str)>, Probleme> {
    let id = conversations::verifier_id(Some(&json!(id)))?;
    if conversations::resume_de(connexion, &id)?.is_none() {
        return Err(Probleme::new(Code::ApercuIntrouvable));
    }
    let messages = conversations::messages_de(connexion, &id)?;
    let connues = vignettes::connues(connexion)?;
    for source in conversations::sources_apercu(&messages) {
        if source["kind"] == "attachment" {
            if let Some(trouvee) =
                conversations::couverture_jointe(historique, &id, source["name"].as_str().unwrap_or_default())?
            {
                return Ok(Some(trouvee));
            }
            continue;
        }
        let creation = source["runId"].as_str().unwrap_or_default();
        let cle = vignettes::nom(&id, creation, 0);
        if connues.get(&cle).is_some_and(|connue| connue.version.is_some())
            && let Ok(octets) = std::fs::read(vignettes::chemin(donnees, &cle))
        {
            return Ok(Some((octets, "image/jpeg")));
        }
        let fiche = match prises::obtenir(connexion, session, &id, creation, false) {
            Ok(fiche) => fiche,
            Err(probleme) if probleme.statut == 404 => continue,
            Err(probleme) => return Err(probleme),
        };
        let media = fiche.get("mediaType").and_then(Value::as_str);
        if fiche.get("provider").and_then(Value::as_str) != Some("native") || matches!(media, Some("video" | "audio")) {
            continue;
        }
        let Some(premiere) = fiche["outputs"]
            .get(0)
            .and_then(|sortie| sortie.get("source"))
            .and_then(Source::depuis)
        else {
            continue;
        };
        let montree = if media == Some("object") {
            premiere.image_d_objet()
        } else {
            Some(premiere)
        };
        let Some(montree) = montree else {
            continue;
        };
        match media_genere(sorties, &montree) {
            Ok((chemin, mime, _)) => return Ok(Some((std::fs::read(chemin).map_err(Probleme::interne)?, mime))),
            Err(probleme) if probleme.statut == 404 => continue,
            Err(probleme) => return Err(probleme),
        }
    }
    Ok(None)
}
