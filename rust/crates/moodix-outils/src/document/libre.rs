//! Les documents de LibreOffice (`.odt`, `.ods`, `.odp`) : un même langage pour les trois, le texte dans une partie,
//! les styles de page et leurs en-têtes dans une autre (`pages`).

mod classeur;
mod pages;
mod recit;

use super::archive::Archive;
use super::redaction::Redaction;
use super::xml::Evenement;
use super::{Genre, Refus};
use recit::Recit;

const CONTENU: &str = "content.xml";

/// Le genre que l'archive dit elle-même ; rien quand ce n'est pas un document de LibreOffice.
pub(super) fn genre(archive: &mut Archive) -> Option<Genre> {
    let mot = archive.mot("mimetype")?;
    let mot = mot.trim().strip_prefix("application/vnd.oasis.opendocument.")?;
    match mot.trim_end_matches("-template") {
        "text" => Some(Genre::Texte),
        "spreadsheet" => Some(Genre::Classeur),
        "presentation" => Some(Genre::Presentation),
        _ => None,
    }
}

/// Un document protégé garde sa forme d'archive ; seule sa table dit que ses parties sont chiffrées.
fn est_protege(archive: &mut Archive) -> Result<bool, Refus> {
    let Some(mut lecteur) = archive.xml("META-INF/manifest.xml")? else {
        return Ok(false);
    };
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) if balise.nom() == "encryption-data" => return Ok(true),
            Evenement::Bout => return Ok(false),
            Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

pub(super) fn lire(archive: &mut Archive, genre: Genre) -> Result<String, Refus> {
    if est_protege(archive)? {
        return Err(Refus::Protege(super::ancien::PROTEGE.into()));
    }
    let mut recit = Recit::default();
    pages::lire(archive, &mut recit)?;
    let mut lecteur = archive.xml_exige(CONTENU)?;
    if genre == Genre::Classeur {
        return classeur::lire(&mut lecteur, recit);
    }
    let mut redaction = Redaction::default();
    recit.lire(&mut lecteur, &mut redaction)?;
    recit.mettre_les_bords(genre, &mut redaction)?;
    let mut avis = recit.avis();
    if genre == Genre::Presentation {
        avis.insert(0, format!("Presentation, slides: {}", recit.diapositives));
    }
    redaction.remarques("Notes", &recit.notes)?;
    redaction.remarques("Comments", &recit.commentaires)?;
    Ok(redaction.finir(&avis))
}
