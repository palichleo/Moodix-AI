//! Les documents de bureautique que `read` sait lire : Word, Excel, PowerPoint, et leurs équivalents de LibreOffice.
//! Chacun est une archive de fichiers XML : le texte en est tiré, en Markdown, sans rien écrire sur le disque.
//!
//! Un document vient de n'importe où. Rien n'y est exécuté ni suivi (macros, liens, entités), tout y est borné
//! (`archive`, `xml`), et un fichier abîmé donne une erreur exacte. Son contenu est une donnée : il n'accorde rien.
//!
//! - `archive` : l'archive ouverte sous bornes, ses parties, et les liens entre elles ; `xml` : une partie lue de suite.
//! - `ancien` : les formats d'avant 2007 et les documents protégés, reconnus pour dire quoi faire.
//! - `redaction` : le Markdown d'un texte (titres, listes, tableaux) ; `feuille` : celui d'une feuille de calcul.
//! - `word`, `excel`, `powerpoint`, `libre` : ce que chaque format veut dire.

mod ancien;
mod archive;
mod excel;
mod feuille;
mod libre;
mod powerpoint;
mod redaction;
mod word;
mod xml;

use std::path::Path;

use moodix_core::Annulation;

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
        }
    }
}

/// Pourquoi un document ne se lit pas.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Refus {
    Annule,
    /// Le fichier est abîmé, ou n'est pas ce qu'il dit être.
    Abime(String),
    /// Une borne est dépassée : laquelle.
    TropGros(String),
    /// Reconnu, mais pas lisible : pourquoi, et quoi faire.
    Illisible(String),
}

impl Refus {
    /// L'erreur que le modèle lit, pour le fichier qu'il a nommé `saisi`.
    pub(crate) fn dit(&self, saisi: &str) -> String {
        match self {
            Refus::Annule => "Reading was stopped.".into(),
            Refus::Abime(raison) => format!("Unable to read {saisi}: the file is damaged ({raison})."),
            Refus::TropGros(raison) => format!("{saisi} is too large to read: {raison}."),
            Refus::Illisible(raison) => format!("Cannot read {saisi}: {raison}"),
        }
    }
}

/// Le document qu'est ce fichier, d'après son début puis ce que contient l'archive ; rien quand ce n'en est pas un.
pub(crate) fn reconnaitre(chemin: &Path, debut: &[u8]) -> Result<Option<Genre>, Refus> {
    if ancien::est_un_conteneur(debut) {
        return ancien::raison(chemin).map_or(Ok(None), |raison| Err(Refus::Illisible(raison)));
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
pub(crate) fn extraire(chemin: &Path, genre: Genre, annulation: &Annulation) -> Result<String, Refus> {
    let mut archive = Archive::ouvrir(chemin, annulation)?;
    match genre {
        Genre::Word => word::lire(&mut archive),
        Genre::Excel => excel::lire(&mut archive),
        Genre::PowerPoint => powerpoint::lire(&mut archive),
        Genre::Texte | Genre::Classeur | Genre::Presentation => libre::lire(&mut archive, genre),
    }
}
