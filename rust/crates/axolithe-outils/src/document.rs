//! Les documents que `read` sait lire : Word, Excel, PowerPoint, leurs équivalents de LibreOffice, et les PDF. Le texte en
//! est tiré sans rien écrire sur le disque ; tous sauf le PDF sont une archive de fichiers XML, rendue en Markdown.
//!
//! Un document vient de n'importe où. Rien n'y est exécuté ni suivi (macros, liens, entités), tout y est borné
//! (`archive`, `xml`), et un fichier abîmé donne une erreur exacte. Son contenu est une donnée : il n'accorde rien.
//!
//! - `archive` : l'archive ouverte sous bornes, ses parties, et les liens entre elles ; `xml` : une partie lue de suite.
//! - `ancien` : les formats d'avant 2007 et les documents protégés, reconnus pour dire quoi faire.
//! - `redaction` : le Markdown d'un texte (titres, listes, tableaux) ; `feuille` : celui d'une feuille de calcul.
//! - `word`, `excel`, `powerpoint`, `libre` : ce que chaque format veut dire.
//! - `pdf` : le texte d'un PDF, tiré par un programme à part.

mod ancien;
mod archive;
mod bords;
mod excel;
mod feuille;
mod libre;
pub mod pdf;
mod powerpoint;
mod redaction;
mod word;
mod xml;

use std::path::Path;
use std::sync::Arc;

use axolithe_core::textes::Raison;
use axolithe_core::{Annulation, Code};
use serde::{Deserialize, Serialize};

use archive::Archive;

/// Ce qu'un document est, reconnu à son contenu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Genre {
    Word,
    Excel,
    PowerPoint,
    Texte,
    Classeur,
    Presentation,
    Pdf,
}

impl Genre {
    /// Son nom, tel que le modèle le lit après « a » ou « the ».
    pub(crate) fn nom(self) -> &'static str {
        match self {
            Genre::Word => "Word document",
            Genre::Excel => "Excel workbook",
            Genre::PowerPoint => "PowerPoint presentation",
            Genre::Texte => "LibreOffice text document",
            Genre::Classeur => "LibreOffice spreadsheet",
            Genre::Presentation => "LibreOffice presentation",
            Genre::Pdf => "PDF",
        }
    }
}

/// Pourquoi un document ne se lit pas.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum Refus {
    Annule,
    /// Le fichier est abîmé, ou n'est pas ce qu'il dit être.
    Abime(String),
    /// Une borne est dépassée : laquelle.
    TropGros(String),
    /// Reconnu, mais pas lisible : pourquoi, et quoi faire.
    Illisible(String),
    /// Un mot de passe le protège.
    Protege(String),
    /// Un format qu'Axolithe ne lit pas : quoi faire, et le format à prendre (`.docx`).
    Ancien(String, String),
}

impl Refus {
    /// L'erreur que le modèle lit, pour le fichier qu'il a nommé `saisi`.
    pub(crate) fn dit(&self, saisi: &str) -> String {
        match self {
            Refus::Annule => "Reading was stopped.".into(),
            Refus::Abime(raison) => format!("Unable to read {saisi}: the file is damaged ({raison})."),
            Refus::TropGros(raison) => format!("{saisi} is too large to read: {raison}."),
            Refus::Illisible(raison) | Refus::Protege(raison) | Refus::Ancien(raison, _) => {
                format!("Cannot read {saisi}: {raison}")
            }
        }
    }

    /// La même, et ce que l'utilisateur en lit.
    pub(crate) fn raison(&self, saisi: &str) -> Raison {
        let (code, valeurs) = match self {
            Refus::Annule => (Code::LecturePasEncore, vec![]),
            Refus::Abime(_) => (Code::LectureAbime, vec![]),
            Refus::TropGros(_) => (Code::LectureTropGros, vec![]),
            Refus::Illisible(_) => (Code::LectureImpossible, vec![]),
            Refus::Protege(_) => (Code::LectureProtege, vec![]),
            Refus::Ancien(_, format) => (Code::LectureAncienFormat, vec![("format", format.clone())]),
        };
        Raison::new(code, &valeurs, self.dit(saisi))
    }
}

/// Le document que ce fichier serait, d'après son nom seul.
pub(crate) fn annonce(chemin: &Path) -> Option<Genre> {
    match chemin.extension()?.to_string_lossy().to_lowercase().as_str() {
        "docx" | "docm" => Some(Genre::Word),
        "xlsx" | "xlsm" => Some(Genre::Excel),
        "pptx" | "pptm" => Some(Genre::PowerPoint),
        "odt" => Some(Genre::Texte),
        "ods" => Some(Genre::Classeur),
        "odp" => Some(Genre::Presentation),
        "pdf" => Some(Genre::Pdf),
        _ => None,
    }
}

/// Le document qu'est ce fichier, d'après son début puis ce que contient l'archive ; rien quand ce n'en est pas un.
pub(crate) fn reconnaitre(chemin: &Path, debut: &[u8]) -> Result<Option<Genre>, Refus> {
    if pdf::en_est_un(debut) {
        return Ok(Some(Genre::Pdf));
    }
    if ancien::est_un_conteneur(debut) {
        return ancien::refus(chemin).map_or(Ok(None), Err);
    }
    if !debut.starts_with(b"PK\x03\x04") {
        return Ok(None);
    }
    // Une archive quelconque, même abîmée, reste un fichier binaire comme avant.
    let annulation = Annulation::new();
    let Ok(archive) = Archive::ouvrir(chemin, &annulation) else {
        return Ok(None);
    };
    let mut archive = archive.pour_reconnaitre();
    match libre::genre(&mut archive) {
        Some(genre) => Ok(Some(genre)),
        None => archive.genre_office(),
    }
}

/// Le texte entier du document ; vide quand il n'en a pas.
pub(crate) async fn extraire(chemin: &Path, genre: Genre, annulation: &Annulation) -> Result<Arc<str>, Refus> {
    let de_l_archive = |lire: fn(&mut Archive, Genre) -> Result<String, Refus>| {
        let (chemin, annulation) = (chemin.to_owned(), annulation.clone());
        tokio::task::spawn_blocking(move || lire(&mut Archive::ouvrir(&chemin, &annulation)?, genre))
    };
    let lu = match genre {
        Genre::Pdf => return pdf::lire(chemin, annulation).await,
        Genre::Word => de_l_archive(|archive, _| word::lire(archive)),
        Genre::Excel => de_l_archive(|archive, _| excel::lire(archive)),
        Genre::PowerPoint => de_l_archive(|archive, _| powerpoint::lire(archive)),
        Genre::Texte | Genre::Classeur | Genre::Presentation => de_l_archive(libre::lire),
    };
    lu.await
        .map_err(|erreur| Refus::Abime(erreur.to_string()))?
        .map(Arc::from)
}
