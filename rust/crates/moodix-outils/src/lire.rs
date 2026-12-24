//! Lire un fichier ou la liste d'un dossier (Agentix, `tools/read.rs`) : des lignes numérotées, par pages. Une image
//! est montrée au modèle comme une image quand il les voit (`image`). Lire est libre dans le Workspace ; hors de lui,
//! l'outil demande l'accord (le niveau du fournisseur décide s'il faut vous le demander).

use std::fs;
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::Value;

use crate::accord::{Contexte, Demande, Genre, lecture_demandee};
use crate::image::{Images, est_une_image};
use crate::octets;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::taille::{MAX_LIGNES, taille_dite};
use crate::workspace::Workspace;

const MAX_OCTETS_DU_FICHIER: u64 = 10 * 1024 * 1024;
const MAX_CARACTERES_D_UNE_LIGNE: usize = 2000;
/// Ce qu'on lit d'un fichier pour savoir s'il est binaire, comme Agentix.
const DEBUT: usize = 8192;

pub struct Lire {
    spec: Spec,
    workspace: Arc<Workspace>,
    octets: usize,
    images: Option<Arc<dyn Images>>,
}

#[derive(Deserialize)]
struct Saisie {
    path: String,
    offset: Option<usize>,
    limit: Option<usize>,
}

/// Le plus souvent, une mauvaise extension ou une mauvaise casse dans un dossier qui existe.
fn introuvable(workspace: &Workspace, saisi: &str, absolu: &Path) -> Echec {
    let radical = |nom: &str| nom.rsplit_once('.').map_or(nom, |(radical, _)| radical).to_lowercase();
    let voulu = absolu
        .file_name()
        .map(|n| radical(&n.to_string_lossy()))
        .unwrap_or_default();
    let mut proches: Vec<String> = absolu
        .parent()
        .and_then(|dossier| fs::read_dir(dossier).ok())
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entree| {
            let autre = radical(&entree.file_name().to_string_lossy());
            autre == voulu || (autre.len().min(voulu.len()) >= 4 && (autre.contains(&voulu) || voulu.contains(&autre)))
        })
        .map(|entree| workspace.afficher(&entree.path()))
        .collect();
    proches.sort();
    proches.truncate(3);
    let piste = if proches.is_empty() {
        String::new()
    } else {
        format!("\n\nDid you mean one of these?\n{}", proches.join("\n"))
    };
    Echec(format!("File not found: {saisi}{piste}"))
}

/// Ce qu'un fichier est, une fois ouvert.
pub(crate) enum Contenu {
    Texte(String),
    Image,
}

/// Le contenu d'un fichier : son texte, ou « image » ; l'outil de modification s'en sert aussi.
pub(crate) fn lire_fichier(workspace: &Workspace, saisi: &str) -> Result<(PathBuf, Contenu), Echec> {
    let absolu = workspace.resoudre(saisi)?.absolu;
    let Ok(meta) = fs::metadata(&absolu) else {
        return Err(introuvable(workspace, saisi, &absolu));
    };
    if meta.is_dir() {
        return Err(Echec(format!("Path is a directory, not a file: {saisi}")));
    }
    let illisible = |erreur: std::io::Error| Echec(format!("Unable to read {saisi}: {erreur}"));
    let mut debut = Vec::with_capacity(DEBUT);
    fs::File::open(&absolu)
        .and_then(|fichier| fichier.take(DEBUT as u64).read_to_end(&mut debut))
        .map_err(illisible)?;
    if debut.contains(&0) && est_une_image(&debut) {
        return Ok((absolu, Contenu::Image));
    }
    if meta.len() > MAX_OCTETS_DU_FICHIER {
        return Err(Echec(format!(
            "File is too large to read ({}): {saisi}. Use grep or the shell to extract what you need.",
            taille_dite(meta.len() as usize)
        )));
    }
    if octets::est_binaire(&debut) {
        return Err(Echec(format!("Cannot read binary file: {saisi}")));
    }
    let octets = fs::read(&absolu).map_err(illisible)?;
    Ok((absolu, Contenu::Texte(octets::texte(&octets))))
}

/// Le texte d'un fichier, pour qui ne sait pas faire d'une image autre chose qu'un fichier binaire.
pub(crate) fn lire_texte(workspace: &Workspace, saisi: &str) -> Result<(PathBuf, String), Echec> {
    match lire_fichier(workspace, saisi)? {
        (absolu, Contenu::Texte(texte)) => Ok((absolu, texte)),
        (_, Contenu::Image) => Err(Echec(format!("Cannot read binary file: {saisi}"))),
    }
}

/// Une page de `elements` (lignes ou entrées d'un dossier) : au plus `limit`, 2000 et `max` octets.
fn page(elements: &[String], saisie: &Saisie, unite: &str, max: usize) -> Result<String, Echec> {
    let depart = saisie.offset.unwrap_or(1);
    let nombre = saisie.limit.unwrap_or(MAX_LIGNES).min(MAX_LIGNES);
    if depart < 1 {
        return Err(Echec::new("offset must be a positive integer (1-based)"));
    }
    if nombre < 1 {
        return Err(Echec::new("limit must be a positive integer"));
    }
    if depart > elements.len() && !elements.is_empty() {
        return Err(Echec(format!(
            "offset {depart} is past the end; there are {} {unite}",
            elements.len()
        )));
    }
    let mut pris = Vec::new();
    let mut octets = 0;
    let mut rang = depart - 1;
    while rang < elements.len() && pris.len() < nombre {
        octets += elements[rang].len() + 1;
        if octets > max && !pris.is_empty() {
            break;
        }
        pris.push(elements[rang].as_str());
        rang += 1;
    }
    let fin = if rang < elements.len() {
        format!("\n[Output truncated. Continue reading with offset: {}]", rang + 1)
    } else {
        format!("\n(End - {} {unite} in total)", elements.len())
    };
    Ok(format!("{}\n{fin}", pris.join("\n")))
}

/// Les entrées d'un dossier, les dossiers d'abord, chacune par son nom.
fn lister(dossier: &Path, saisie: &Saisie, max: usize) -> Result<String, Echec> {
    let mut entrees: Vec<(bool, String)> = fs::read_dir(dossier)
        .map_err(|erreur| Echec(format!("Unable to list {}: {erreur}", saisie.path)))?
        .flatten()
        .map(|entree| {
            let est_dossier = entree.file_type().is_ok_and(|genre| genre.is_dir());
            (est_dossier, entree.file_name().to_string_lossy().into_owned())
        })
        .collect();
    if entrees.is_empty() {
        return Ok("(empty directory)".into());
    }
    entrees.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let noms: Vec<String> = entrees
        .into_iter()
        .map(|(est_dossier, nom)| if est_dossier { format!("{nom}/") } else { nom })
        .collect();
    page(&noms, saisie, "entries", max)
}

/// Les lignes d'un texte, numérotées comme Agentix les montre (`12: `).
fn numeroter(contenu: &str, saisie: &Saisie, max: usize) -> Result<String, Echec> {
    if contenu.is_empty() {
        return Ok("(empty file)".into());
    }
    let contenu = contenu.replace("\r\n", "\n");
    let lignes: Vec<String> = contenu
        .strip_suffix('\n')
        .unwrap_or(&contenu)
        .split('\n')
        .enumerate()
        .map(|(rang, ligne)| {
            if ligne.chars().count() > MAX_CARACTERES_D_UNE_LIGNE {
                let coupee: String = ligne.chars().take(MAX_CARACTERES_D_UNE_LIGNE).collect();
                format!("{}: {coupee}… (line truncated)", rang + 1)
            } else {
                format!("{}: {ligne}", rang + 1)
            }
        })
        .collect();
    page(&lignes, saisie, "lines", max)
}

impl Lire {
    pub(crate) fn new(workspace: Arc<Workspace>, octets: usize, images: Option<Arc<dyn Images>>) -> Self {
        let ko = octets / 1024;
        // La seule phrase ajoutée à celle d'Agentix, et seulement quand le modèle voit les images.
        let image = if images.is_some() {
            " An image file is shown to you as an image."
        } else {
            ""
        };
        Self {
            spec: spec(
                "read",
                format!(
                    "Read a file or list a directory. File lines are returned with a line-number prefix such as `12: `, which is not part of the file. A call returns at most 2000 lines or {ko} KB. Use offset and limit to read a large file in sections, and use grep to find specific content in it.{image}"
                ),
                &[
                    (
                        "path",
                        "string",
                        "File or directory to read, relative to the working directory",
                        true,
                    ),
                    (
                        "offset",
                        "integer",
                        "The line or directory entry to start reading from (1-based)",
                        false,
                    ),
                    (
                        "limit",
                        "integer",
                        "The maximum number of lines or entries to read (defaults to and capped at 2000)",
                        false,
                    ),
                ],
            ),
            workspace,
            octets,
            images,
        }
    }

    async fn lire(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let chemin = self.workspace.resoudre(&saisie.path)?;
        // Hors du Workspace, l'accord d'abord : rien n'est lu avant, pas même la liste du dossier d'un fichier absent.
        if lecture_demandee(chemin.lieu) {
            contexte
                .obtenir(Demande {
                    outil: self.spec.nom.clone(),
                    genre: Genre::Lecture,
                    detail: saisie.path.clone(),
                    chemin: chemin.absolu.clone(),
                    lieu: chemin.lieu,
                    lecture_seule: true,
                    supprime: false,
                    ecrit: None,
                })
                .await?;
        }
        let absolu = chemin.absolu;
        if absolu.is_dir() {
            return lister(&absolu, &saisie, self.octets).map(Rendu::Texte);
        }
        match lire_fichier(&self.workspace, &saisie.path)? {
            (absolu, Contenu::Texte(contenu)) => {
                let montre = numeroter(&contenu, &saisie, self.octets)?;
                self.workspace.empreintes.noter(&absolu, &contenu);
                Ok(Rendu::Texte(montre))
            }
            (absolu, Contenu::Image) => {
                let Some(images) = &self.images else {
                    return Err(Echec(format!(
                        "Cannot show image file: {}. This model cannot see images.",
                        saisie.path
                    )));
                };
                let adresse = images
                    .copie(&absolu, contexte.annulation)
                    .await
                    .map_err(|probleme| Echec(format!("Unable to read image {}: {}", saisie.path, probleme.texte())))?;
                Ok(Rendu::Image {
                    adresse,
                    texte: format!("Image file: {}", self.workspace.afficher(&absolu)),
                })
            }
        }
    }
}

impl Outil for Lire {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "path")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.lire(lire_arguments(arguments)?, contexte).await })
    }
}
