//! La même question posée à chaque fichier (`ask_each_file`). L'outil trouve et compte les fichiers, avec les règles de `glob`
//! et de `read`, demande l'accord quand il en faut un, et confie la suite à un `Lecteur`, que le serveur donne : elle se fait en
//! fond, un fichier à la fois, et le modèle est rappelé à la fin.
//!
//! Un fichier qui ne se lira pas (une photo, un document protégé) est écarté ici, avec sa raison : le modèle le sait dès sa
//! réponse. Aucun n'est laissé de côté sans être dit.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axolithe_core::textes::Raison;
use axolithe_core::{Annulation, Code, Probleme};
use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::accord::{Contexte, Demande, Genre, lecture_demandee};
use crate::chercher::{Choix, choisir, couper};
use crate::document::{self, Genre as Document};
use crate::lire::{Contenu, lire_fichier};
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, texte};
use crate::workspace::{Chemin, Workspace, est_dans};

pub const NOM: &str = "ask_each_file";
/// Au-delà, un motif a pris bien plus que ce qu'on lui demandait (tout un disque) : le modèle le resserre.
const FICHIERS_MAX: usize = 10_000;
/// Ce que la réponse cite des fichiers écartés.
const CITES: usize = 10;

const DESCRIPTION: &str = "Ask the same question of many files, each read in full and separately, so that none is forgotten and this conversation stays small. Use it as soon as the answer depends on what each of more than about ten files says: which ones are of a kind, a value from each, a count or a total. Searching for words would miss the files that say it differently, and reading them here would fill this conversation; read fewer yourself. It works in the background and the user sees the progress: answer them in one sentence after calling it. You are called again when every file has been read, with the answers in a table file, the files that could not be read, and the values not found as such in their file: open those files before you rely on them.";

/// Une lecture à faire, telle que l'outil l'a vérifiée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Neuve {
    pub question: String,
    pub colonnes: Vec<String>,
    /// Les fichiers trouvés, dans l'ordre de `glob` ; de ceux qui ne se liront pas, pourquoi.
    pub fichiers: Vec<(PathBuf, Option<Raison>)>,
    /// Le plus petit dossier qui les contient tous, et celui du Workspace.
    pub dossier: PathBuf,
    pub racine: Option<PathBuf>,
    /// Le service en ligne où ils partent, que l'utilisateur a accepté.
    pub service: Option<String>,
}

/// Qui lit les fichiers, un par un, pour une conversation : le serveur.
pub trait Lecteur: Send + Sync {
    /// Le service en ligne qui recevrait les fichiers ; rien quand ils ne quittent pas la maison.
    fn service(&self) -> BoxFuture<'_, Result<Option<String>, Probleme>>;
    /// Garde la lecture et la commence ; son numéro dans la conversation.
    fn commencer(&self, neuve: Neuve) -> BoxFuture<'_, Result<u32, Probleme>>;
}

pub struct ChaqueFichier {
    spec: Spec,
    workspace: Arc<Workspace>,
    lecteur: Arc<dyn Lecteur>,
}

#[derive(Deserialize)]
struct Saisie {
    files: Vec<String>,
    question: String,
    #[serde(default)]
    columns: Vec<String>,
}

/// Ce qu'est le fichier que l'on nomme `saisi`, et son chemin entier.
fn ouvrir(workspace: &Workspace, saisi: &str) -> Result<(PathBuf, Contenu), Raison> {
    let absolu = workspace.entier(saisi);
    let absolu = absolu.map_err(|echec| Raison::new(Code::LectureReservee, &[], echec.0))?;
    let contenu = lire_fichier(workspace, &absolu, saisi)?;
    Ok((absolu, contenu))
}

/// Le texte d'un fichier de la lecture et ce qui y manque (rien : il est entier), ou pourquoi il n'en a pas. `racine` : un
/// fichier qui y était y est encore, liens suivis.
pub async fn texte_de(
    chemin: &Path,
    racine: Option<&Path>,
    secrets: &[PathBuf],
    annulation: &Annulation,
) -> Result<(Arc<str>, Raison), Raison> {
    let absent = || Raison::new(Code::LectureIntrouvable, &[], "File not found");
    let dossier = chemin.parent().ok_or_else(absent)?;
    if racine.is_some_and(|racine| chemin.starts_with(racine) && !est_dans(chemin, racine)) {
        let dit = "It is now a link that leads outside the working directory";
        return Err(Raison::new(Code::LectureLienDehors, &[], dit));
    }
    let workspace = Workspace::aucun(dossier).map_err(|_| absent())?.avec_secrets(secrets);
    let nom = chemin.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let (saisi, lu) = (
        nom.clone(),
        tokio::task::spawn_blocking(move || ouvrir(&workspace, &nom)),
    );
    let lu = lu
        .await
        .map_err(|erreur| Raison::new(Code::LectureImpossible, &[], erreur.to_string()))?;
    let (texte, pdf): (Arc<str>, bool) = match lu.map_err(|refus| sans_le_nom(refus, &saisi))? {
        (_, Contenu::Texte(texte)) => (texte.into(), false),
        (_, Contenu::Image) => return Err(une_image()),
        (absolu, Contenu::Document(genre)) => {
            let lu = document::extraire(&absolu, genre, annulation).await;
            (lu.map_err(|refus| refus.raison(&saisi))?, genre == Document::Pdf)
        }
    };
    if pdf && document::pdf::sans_page_ecrite(&texte) {
        let dit = "It is a scan, only pictures of pages: there is no text to read";
        return Err(Raison::new(Code::LectureNumerise, &[], dit));
    }
    if texte.trim().is_empty() {
        return Err(Raison::new(Code::LectureSansTexte, &[], "It has no text"));
    }
    let manque = if pdf && document::pdf::a_des_pages_en_image(&texte) {
        let dit = "Some of its pages are pictures, not read";
        Raison::new(Code::LecturePagesEnImage, &[], dit)
    } else {
        Raison::default()
    };
    Ok((texte, manque))
}

/// Ce qu'un échec de lecture dit d'un fichier que l'on nomme déjà à côté (`saisi`), en une ligne.
fn sans_le_nom(mut raison: Raison, saisi: &str) -> Raison {
    let ligne = raison.au_modele.lines().next().unwrap_or_default();
    raison.au_modele = ligne.replace(&format!(": {saisi}"), "");
    raison
}

fn une_image() -> Raison {
    Raison::new(Code::LectureImage, &[], "It is an image: only text is read")
}

/// Le plus petit dossier qui contient tous ces fichiers.
fn commun<'a>(fichiers: impl Iterator<Item = &'a Path>) -> PathBuf {
    let mut parents = fichiers.filter_map(Path::parent);
    let premier = parents.next().unwrap_or(Path::new("")).to_path_buf();
    parents.fold(premier, |commun, parent| {
        let dedans = commun.ancestors().find(|dossier| parent.starts_with(dossier));
        dedans.map(Path::to_path_buf).unwrap_or_default()
    })
}

/// Les noms des valeurs, sans vide ni doublon.
fn propres(colonnes: Vec<String>) -> Vec<String> {
    let mut vus = HashSet::new();
    let nommees = colonnes.iter().map(|nom| nom.trim().to_string());
    nommees
        .filter(|nom| !nom.is_empty() && vus.insert(nom.clone()))
        .collect()
}

/// Ce que le modèle a écrit pour des fichiers : un chemin (un fichier, ou tout un dossier), ou un dossier et le motif de ceux
/// qu'on y prend. Un serveur du réseau n'est pas joint pour le savoir.
fn viser(workspace: &Workspace, voulu: &str) -> Result<(Chemin, Option<Choix>), Echec> {
    let chemin = workspace.resoudre(voulu)?;
    match couper(voulu)? {
        Some((dossier, motif)) if !chemin.proche || !chemin.absolu.exists() => {
            Ok((workspace.resoudre(&dossier)?, Some(motif)))
        }
        Some(_) | None => Ok((chemin, None)),
    }
}

/// Les fichiers visés, chacun une fois. Un fichier nommé qui n'existe pas reste dans la liste : il sera dit.
fn trouver(
    workspace: &Workspace,
    vises: Vec<(Chemin, Option<Choix>)>,
    annulation: &Annulation,
) -> Result<Vec<PathBuf>, Echec> {
    let (mut vus, mut trouves) = (HashSet::new(), Vec::new());
    for (chemin, motif) in vises {
        let siens = if motif.is_none() && !chemin.absolu.is_dir() {
            vec![chemin.absolu]
        } else {
            choisir(workspace, &chemin.absolu, motif.as_ref(), FICHIERS_MAX + 1, annulation)
        };
        trouves.extend(siens.into_iter().filter(|chemin| vus.insert(chemin.clone())));
        if trouves.len() > FICHIERS_MAX {
            return Err(Echec(format!(
                "More than {FICHIERS_MAX} files match. Narrow the pattern."
            )));
        }
    }
    Ok(trouves)
}

/// Pourquoi on sait déjà que ce fichier ne se lira pas ; un document n'est pas encore ouvert.
fn ecarte(workspace: &Workspace, chemin: &Path) -> Option<Raison> {
    let saisi = chemin.to_string_lossy();
    match ouvrir(workspace, &saisi) {
        Ok((_, Contenu::Texte(_) | Contenu::Document(_))) => None,
        Ok((_, Contenu::Image)) => Some(une_image()),
        Err(refus) => Some(sans_le_nom(refus, &saisi)),
    }
}

impl ChaqueFichier {
    pub fn new(workspace: Arc<Workspace>, lecteur: Arc<dyn Lecteur>) -> Self {
        let liste =
            |description: &str| json!({ "description": description, "items": { "type": "string" }, "type": "array" });
        Self {
            spec: Spec {
                nom: NOM.into(),
                description: DESCRIPTION.into(),
                parametres: json!({
                    "additionalProperties": false,
                    "properties": {
                        "columns": liste("Short names, one per value to find in each file (examples: \"vegetarian\", \"minutes\"). Numbers are then added up for you, and words counted. Leave it empty only to get one free sentence per file."),
                        "files": liste("Files, folders or glob patterns (examples: \"invoices\", \"contracts/**/*.pdf\")"),
                        "question": {
                            "description": "What to find in each file, column by column. For what you will count, give the few words to choose from; for what you will add up, ask for a number (example: \"vegetarian: yes or no; minutes: the cooking time, a number\"). The reader sees one file and this question, nothing else.",
                            "type": "string",
                        },
                    },
                    "required": ["files", "question", "columns"],
                    "type": "object",
                }),
            },
            workspace,
            lecteur,
        }
    }

    fn demande(&self, genre: Genre, chemin: &Chemin) -> Demande {
        let dit = self.workspace.afficher(&chemin.absolu);
        Demande::lecture(NOM, genre, dit, chemin.absolu.clone(), chemin.lieu)
    }

    async fn poser(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let question = saisie.question.trim().to_string();
        if question.is_empty() || saisie.files.is_empty() {
            return Err(Echec::new("files and question must not be empty"));
        }
        let illisible = |probleme: Probleme| Echec(probleme.texte());
        let service = self.lecteur.service().await.map_err(illisible)?;
        // L'accord de lire, comme `read` et `glob` : avant de parcourir quoi que ce soit. Quand les fichiers partent chez un
        // service, une seule question les vaut toutes, plus bas ; un serveur du réseau, lui, n'est jamais joint sans accord.
        let vises = saisie.files.iter().map(|voulu| viser(&self.workspace, voulu));
        let mut vises = vises.collect::<Result<Vec<_>, _>>()?;
        let mut demandes = HashSet::new();
        loop {
            for (chemin, _) in &vises {
                let seul = service.is_none() || !chemin.proche;
                if lecture_demandee(chemin.lieu) && seul && demandes.insert(chemin.reel.clone()) {
                    contexte.obtenir(self.demande(Genre::Lecture, chemin)).await?;
                }
            }
            // Le temps de toutes ces questions, l'un d'eux a pu devenir un lien : il se redemande là où il mène.
            let mut detournes = false;
            for (chemin, _) in &mut vises {
                if let Some(ailleurs) = self.workspace.detourne(chemin)? {
                    (*chemin, detournes) = (ailleurs, true);
                }
            }
            if !detournes {
                break;
            }
        }
        let (workspace, annulation) = (self.workspace.clone(), contexte.annulation.clone());
        let fichiers: Vec<(PathBuf, Option<Raison>)> = tokio::task::spawn_blocking(move || {
            let trouves = trouver(&workspace, vises, &annulation)?.into_iter();
            Ok::<_, Echec>(
                trouves
                    .map(|un| (ecarte(&workspace, &un), un))
                    .map(|(ecarte, un)| (un, ecarte))
                    .collect(),
            )
        })
        .await
        .map_err(|erreur| Echec(format!("Search failed: {erreur}")))??;
        // Arrêtée, la recherche rend ce qu'elle a : une partie des fichiers ne se lit pas pour le tout.
        if contexte.annulation.est_annulee() {
            return Err(Echec("Reading was stopped.".into()));
        }
        let mises_a_part = self.a_part(&fichiers);
        let a_lire = fichiers.iter().filter(|(_, ecarte)| ecarte.is_none());
        let combien = a_lire.clone().count();
        if combien == 0 {
            return Err(Echec(format!("No file to read.{mises_a_part}")));
        }
        let dossier = commun(a_lire.map(|(chemin, _)| chemin.as_path()));
        if service.is_some() {
            let demande = |chemin: &Chemin| self.demande(Genre::Envoi { fichiers: combien }, chemin);
            let envoyes = self.workspace.a_lire(dossier.clone());
            drop(contexte.obtenir_a(&self.workspace, &envoyes, demande).await?);
        }
        let neuve = Neuve {
            question,
            colonnes: propres(saisie.columns),
            fichiers,
            dossier,
            racine: self.workspace.racine().map(Path::to_path_buf),
            service,
        };
        let numero = self.lecteur.commencer(neuve).await.map_err(illisible)?;
        Ok(Rendu::Texte(format!(
            "Reading {numero} has started: {combien} files, in the background. Tell the user in one sentence, and do not read these files yourself or wait: you will be called again when it is over.{mises_a_part}"
        )))
    }

    /// Les fichiers écartés, dits au modèle.
    fn a_part(&self, fichiers: &[(PathBuf, Option<Raison>)]) -> String {
        let ecartes = fichiers
            .iter()
            .filter_map(|(chemin, ecarte)| Some((chemin, ecarte.as_ref()?)));
        let combien = ecartes.clone().count();
        if combien == 0 {
            return String::new();
        }
        let lignes = ecartes.take(CITES);
        let lignes: String = lignes
            .map(|(chemin, raison)| format!("\n- {}: {}", self.workspace.afficher(chemin), raison.au_modele))
            .collect();
        let suite = if combien > CITES { "\n- …" } else { "" };
        format!("\n{combien} files cannot be read and are set aside:{lignes}{suite}")
    }
}

impl Outil for ChaqueFichier {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "question")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.poser(lire_arguments(arguments)?, contexte).await })
    }
}

#[cfg(test)]
mod essais;
