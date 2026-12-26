//! La couverture d'une conversation (`History.preview`, `coverOf`) : la vignette de sa dernière prise quand il y en
//! a une, sinon l'image elle-même (jamais une vidéo ni un son ; l'image d'un objet en 3D), sinon sa dernière image jointe.

use std::path::Path;

use axolithe_core::{Code, Probleme};
use rusqlite::Connection;
use serde_json::{Value, json};

use crate::conversations;
use crate::medias::{Source, media_genere};
use crate::prises::{self, Session};
use crate::vignettes;

/// Ce que montre la couverture : ses octets, leur type, la création qu'elle montre (rien pour une image jointe)
/// et si c'est sa vignette.
#[derive(Debug)]
pub struct Couverture {
    pub octets: Vec<u8>,
    pub mime: &'static str,
    pub creation: Option<String>,
    pub vignette: bool,
}

/// La couverture d'une conversation ; rien quand elle n'a rien à montrer.
pub fn couverture(
    connexion: &Connection,
    session: &Session,
    historique: &Path,
    sorties: &Path,
    donnees: &Path,
    id: &str,
) -> Result<Option<Couverture>, Probleme> {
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
                let (octets, mime) = trouvee;
                return Ok(Some(Couverture {
                    octets,
                    mime,
                    creation: None,
                    vignette: false,
                }));
            }
            continue;
        }
        let creation = source["runId"].as_str().unwrap_or_default();
        let cle = vignettes::nom(&id, creation, 0);
        if connues.get(&cle).is_some_and(|connue| connue.version.is_some())
            && let Ok(octets) = std::fs::read(vignettes::chemin(donnees, &cle))
        {
            return Ok(Some(Couverture {
                octets,
                mime: "image/jpeg",
                creation: Some(creation.to_string()),
                vignette: true,
            }));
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
            Ok((chemin, mime, _)) => {
                return Ok(Some(Couverture {
                    octets: std::fs::read(chemin).map_err(Probleme::interne)?,
                    mime,
                    creation: Some(creation.to_string()),
                    vignette: false,
                }));
            }
            Err(probleme) if probleme.statut == 404 => continue,
            Err(probleme) => return Err(probleme),
        }
    }
    Ok(None)
}
