//! L'archive d'un document, ouverte sous bornes : combien d'entrées, d'octets une fois décompressés, d'octets gardés en
//! mémoire, et combien de temps. Ses parties se lisent de suite, sans être gardées ; l'annulation est regardée à chaque
//! morceau lu.

use std::cell::Cell;
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, BufReader, Read, Seek, SeekFrom};
use std::path::Path;
use std::rc::Rc;
use std::time::{Duration, Instant};

use axolithe_core::Annulation;
use zip::ZipArchive;
use zip::read::ZipFile;
use zip::result::ZipError;

use super::xml::{Evenement, Lecteur};
use super::{Genre, Refus};

/// Une présentation de mille diapositives illustrées a moins de dix mille entrées.
const MAX_ENTREES: usize = 20_000;
/// Ce qu'on lit de l'archive pour l'ouvrir : sa table des entrées.
const MAX_TABLE: u64 = 16 * 1024 * 1024;
/// Tout ce qui est décompressé pour une lecture, toutes parties comprises.
pub(super) const MAX_DECOMPRESSE: u64 = 256 * 1024 * 1024;
/// Ce qui est décompressé pour un seul morceau de XML (une balise, un texte), gardé en mémoire d'un bloc.
pub(super) const MAX_MORCEAU: u64 = 16 * 1024 * 1024;
/// Ce qu'une lecture garde en mémoire en plus du texte rendu (liens, styles, textes communs, notes) : un demi-mégaoctet
/// d'archive peut en déclarer des dizaines de millions.
const MAX_GARDE: u64 = 64 * 1024 * 1024;
/// Un vrai document de deux cents mégaoctets se lit en quelques secondes ; un document piégé pourrait durer des heures.
const MAX_DUREE: Duration = Duration::from_secs(60);
/// Ce qui est décompressé pour savoir ce qu'est une archive.
const MAX_RECONNAISSANCE: u64 = 4 * 1024 * 1024;

/// Ce qui reste permis, partagé entre l'archive et la partie en cours de lecture.
pub(super) struct Bornes {
    annulation: Annulation,
    table: Cell<u64>,
    decompresse: Cell<u64>,
    morceau: Cell<u64>,
    garde: Cell<u64>,
    fin: Cell<Instant>,
    refus: Cell<Option<&'static str>>,
}

impl Bornes {
    /// Un nouveau morceau de XML commence.
    pub(super) fn morceau(&self) {
        self.morceau.set(MAX_MORCEAU);
    }

    /// `octets` de plus restent en mémoire jusqu'à la fin de la lecture.
    pub(super) fn garder(&self, octets: usize) -> Result<(), Refus> {
        self.prendre(&self.garde, octets, "it has too many elements")
            .map_err(|erreur| self.refus(erreur))
    }

    fn prendre(&self, quoi: &Cell<u64>, octets: usize, raison: &'static str) -> io::Result<()> {
        match quoi.get().checked_sub(octets as u64) {
            Some(reste) => {
                quoi.set(reste);
                Ok(())
            }
            None => {
                self.refus.set(Some(raison));
                Err(io::Error::other(raison))
            }
        }
    }

    /// Ce qu'une erreur de lecture veut dire : un arrêt, une borne, ou un fichier abîmé.
    pub(super) fn refus(&self, erreur: impl ToString) -> Refus {
        if self.annulation.est_annulee() {
            return Refus::Annule;
        }
        match self.refus.get() {
            Some(raison) => Refus::TropGros(raison.into()),
            None => Refus::Abime(erreur.to_string()),
        }
    }
}

/// Le fichier, dont l'ouverture de l'archive ne lit qu'une part bornée.
struct Source {
    fichier: File,
    bornes: Rc<Bornes>,
}

impl Read for Source {
    fn read(&mut self, tampon: &mut [u8]) -> io::Result<usize> {
        if self.bornes.annulation.est_annulee() {
            return Err(io::Error::other("stopped"));
        }
        let lus = self.fichier.read(tampon)?;
        self.bornes
            .prendre(&self.bornes.table, lus, "its archive has too many entries")?;
        Ok(lus)
    }
}

impl Seek for Source {
    fn seek(&mut self, ou: SeekFrom) -> io::Result<u64> {
        self.fichier.seek(ou)
    }
}

/// Une partie de l'archive, décompressée au fil de la lecture.
pub(super) struct Partie<'a> {
    fichier: ZipFile<'a, BufReader<Source>>,
    bornes: Rc<Bornes>,
}

impl Read for Partie<'_> {
    fn read(&mut self, tampon: &mut [u8]) -> io::Result<usize> {
        if self.bornes.annulation.est_annulee() {
            return Err(io::Error::other("stopped"));
        }
        if Instant::now() > self.bornes.fin.get() {
            let raison = "reading it takes more than a minute";
            self.bornes.refus.set(Some(raison));
            return Err(io::Error::other(raison));
        }
        let lus = self.fichier.read(tampon)?;
        self.bornes.prendre(
            &self.bornes.decompresse,
            lus,
            "its content exceeds 256 MB once decompressed",
        )?;
        self.bornes
            .prendre(&self.bornes.morceau, lus, "one of its elements exceeds 16 MB")?;
        Ok(lus)
    }
}

/// Ce qu'une partie dit d'une autre : sa nature (la fin de l'adresse qui la nomme) et son nom dans l'archive, ou
/// l'adresse d'un lien vers le dehors, jamais suivi.
#[derive(Debug, Clone)]
pub(super) struct Relation {
    pub(super) id: String,
    pub(super) nature: String,
    pub(super) cible: String,
    pub(super) dehors: bool,
}

/// La partie de cette nature parmi `relations` ; vide quand il n'y en a pas.
pub(super) fn nommee(relations: &HashMap<String, Relation>, nature: &str) -> String {
    relations
        .values()
        .find(|relation| relation.nature == nature && !relation.dehors)
        .map(|relation| relation.cible.clone())
        .unwrap_or_default()
}

pub(super) struct Archive {
    zip: ZipArchive<BufReader<Source>>,
    bornes: Rc<Bornes>,
}

impl Archive {
    pub(super) fn ouvrir(chemin: &Path, annulation: &Annulation) -> Result<Self, Refus> {
        let bornes = Rc::new(Bornes {
            annulation: annulation.clone(),
            table: Cell::new(MAX_TABLE),
            decompresse: Cell::new(MAX_DECOMPRESSE),
            morceau: Cell::new(MAX_MORCEAU),
            garde: Cell::new(MAX_GARDE),
            fin: Cell::new(Instant::now() + MAX_DUREE),
            refus: Cell::new(None),
        });
        let fichier = File::open(chemin).map_err(|erreur| bornes.refus(erreur))?;
        let source = Source {
            fichier,
            bornes: bornes.clone(),
        };
        let zip = ZipArchive::new(BufReader::new(source)).map_err(|erreur| bornes.refus(erreur))?;
        if zip.len() > MAX_ENTREES {
            return Err(Refus::TropGros("its archive has too many entries".into()));
        }
        bornes.table.set(u64::MAX);
        Ok(Self { zip, bornes })
    }

    /// Cette ouverture ne sert qu'à savoir ce qu'est l'archive : elle n'en lit que le début.
    pub(super) fn pour_reconnaitre(self) -> Self {
        self.bornes.decompresse.set(MAX_RECONNAISSANCE);
        self
    }

    /// La partie `nom` ; rien quand l'archive ne l'a pas.
    fn partie(&mut self, nom: &str) -> Result<Option<Partie<'_>>, Refus> {
        let bornes = self.bornes.clone();
        bornes.morceau();
        match self.zip.by_name(nom) {
            Ok(fichier) => Ok(Some(Partie { fichier, bornes })),
            Err(ZipError::FileNotFound) => Ok(None),
            Err(erreur) => Err(bornes.refus(format!("{nom}: {erreur}"))),
        }
    }

    /// Le XML de la partie `nom`, à lire de suite ; rien quand l'archive ne l'a pas.
    pub(super) fn xml(&mut self, nom: &str) -> Result<Option<Lecteur<'_>>, Refus> {
        let bornes = self.bornes.clone();
        Ok(self.partie(nom)?.map(|partie| Lecteur::new(nom, partie, bornes)))
    }

    /// Le XML d'une partie sans laquelle le document n'a pas de sens.
    pub(super) fn xml_exige(&mut self, nom: &str) -> Result<Lecteur<'_>, Refus> {
        self.xml(nom)?
            .ok_or_else(|| Refus::Abime(format!("{nom} is missing from it")))
    }

    /// Le début d'une petite partie de texte (le genre d'un document de LibreOffice).
    pub(super) fn mot(&mut self, nom: &str) -> Option<String> {
        let mut texte = String::new();
        self.partie(nom).ok()??.take(200).read_to_string(&mut texte).ok()?;
        Some(texte)
    }

    /// Les relations de la partie `nom` (vide : celles du document lui-même), dans l'ordre du fichier.
    pub(super) fn relations(&mut self, nom: &str) -> Result<Vec<Relation>, Refus> {
        let (dossier, fichier) = nom.rsplit_once('/').unwrap_or(("", nom));
        let table = format!("{}_rels/{fichier}.rels", prefixe(dossier));
        let mut relations = Vec::new();
        let Some(mut lecteur) = self.xml(&table)? else {
            return Ok(relations);
        };
        loop {
            match lecteur.suivant()? {
                Evenement::Debut(balise) if balise.nom() == "Relationship" => {
                    let dehors = balise.attribut("TargetMode").as_deref() == Some("External");
                    let cible = balise.attribut("Target").unwrap_or_default();
                    let nature = balise.attribut("Type").unwrap_or_default();
                    let relation = Relation {
                        id: balise.attribut("Id").unwrap_or_default(),
                        nature: nature.rsplit('/').next().unwrap_or_default().to_owned(),
                        cible: if dehors { cible } else { situer(dossier, &cible) },
                        dehors,
                    };
                    lecteur.garder(160 + relation.id.len() + relation.nature.len() + relation.cible.len())?;
                    relations.push(relation);
                }
                Evenement::Bout => return Ok(relations),
                Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
            }
        }
    }

    /// Les parties que celle-ci nomme, par identifiant.
    pub(super) fn parties(&mut self, nom: &str) -> Result<HashMap<String, Relation>, Refus> {
        let relations = self.relations(nom)?;
        Ok(relations.into_iter().map(|r| (r.id.clone(), r)).collect())
    }

    /// La partie principale d'un document d'Office.
    pub(super) fn principale(&mut self) -> Result<Option<String>, Refus> {
        Ok(self
            .relations("")?
            .into_iter()
            .find(|relation| relation.nature == "officeDocument" && !relation.dehors)
            .map(|relation| relation.cible))
    }

    /// Le genre d'un document d'Office, dit par la première balise de sa partie principale.
    pub(super) fn genre_office(&mut self) -> Result<Option<Genre>, Refus> {
        let Ok(Some(principale)) = self.principale() else {
            return Ok(None);
        };
        if principale.ends_with(".bin") {
            return Err(Refus::Ancien(
                "it is an Excel binary workbook (.xlsb). Ask the user to save it as .xlsx, then read that file.".into(),
                ".xlsx".into(),
            ));
        }
        let Ok(Some(mut lecteur)) = self.xml(&principale) else {
            return Ok(None);
        };
        loop {
            match lecteur.suivant() {
                Ok(Evenement::Debut(balise)) => {
                    return Ok(match balise.nom() {
                        "document" => Some(Genre::Word),
                        "workbook" => Some(Genre::Excel),
                        "presentation" => Some(Genre::PowerPoint),
                        _ => None,
                    });
                }
                Ok(Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre) => {}
                Ok(Evenement::Bout) | Err(_) => return Ok(None),
            }
        }
    }
}

fn prefixe(dossier: &str) -> String {
    if dossier.is_empty() {
        String::new()
    } else {
        format!("{dossier}/")
    }
}

/// Le nom dans l'archive d'une cible dite depuis `dossier`. Ce n'est qu'un nom : rien n'est cherché sur le disque.
fn situer(dossier: &str, cible: &str) -> String {
    let entier = match cible.strip_prefix('/') {
        Some(depuis_la_racine) => depuis_la_racine.to_owned(),
        None => format!("{}{cible}", prefixe(dossier)),
    };
    let mut morceaux: Vec<&str> = Vec::new();
    for morceau in entier.split('/') {
        match morceau {
            "" | "." => {}
            ".." => {
                morceaux.pop();
            }
            _ => morceaux.push(morceau),
        }
    }
    morceaux.join("/")
}

#[cfg(test)]
mod essais;
