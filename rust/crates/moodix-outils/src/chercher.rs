//! Trouver des fichiers et du texte (Agentix, `tools/search`) : par motif de nom (`glob`) et dans le contenu
//! (`grep`). Les entrées cachées et ce que nomme le `.gitignore` du dossier sont laissés de côté, comme ripgrep le
//! ferait. Chercher est libre dans le Workspace ; hors de lui, l'accord est demandé avant de parcourir quoi que ce
//! soit. Un arrêt de l'utilisateur arrête le parcours entre deux fichiers.

mod contenu;
mod motif;
mod noms;

use std::fs;
use std::path::{Path, PathBuf};

use moodix_core::Annulation;

use crate::accord::{Contexte, Demande, Genre, lecture_demandee};
use crate::outil::Echec;
use crate::workspace::Workspace;
use motif::Motif;

pub use contenu::Contenu;
pub use noms::Noms;

const LIMITE: usize = 100;

fn limite(valeur: Option<usize>) -> Result<usize, Echec> {
    match valeur {
        None => Ok(LIMITE),
        Some(0) => Err(Echec::new("limit must be a positive integer")),
        Some(limite) => Ok(limite.min(1000)),
    }
}

/// Le dossier où chercher ; un fichier quand l'outil sait en fouiller un.
fn depart(workspace: &Workspace, chemin: Option<&str>, fichier_permis: bool) -> Result<PathBuf, Echec> {
    let Some(saisi) = chemin else {
        return Ok(workspace.depart().to_owned());
    };
    let depart = workspace.resoudre(saisi)?.absolu;
    if depart.is_dir() || (fichier_permis && depart.is_file()) {
        Ok(depart)
    } else {
        Err(Echec(format!("Search path is not a directory: {saisi}")))
    }
}

/// L'accord d'une recherche hors du Workspace (ou sans Workspace), demandé avant de parcourir quoi que ce soit. Un
/// chemin que le Workspace ne sait pas lire est laissé à la recherche, qui dit pourquoi.
async fn accord_de_lecture(
    workspace: &Workspace,
    outil: &str,
    chemin: Option<&str>,
    contexte: &Contexte<'_>,
) -> Result<(), Echec> {
    let (absolu, detail, lieu) = match chemin {
        Some(saisi) => match workspace.resoudre(saisi) {
            Ok(resolu) => (resolu.absolu, saisi.to_owned(), resolu.lieu),
            Err(_) => return Ok(()),
        },
        None => {
            let depart = workspace.depart().to_owned();
            let lieu = workspace.lieu(&depart);
            (depart.clone(), depart.display().to_string(), lieu)
        }
    };
    if !lecture_demandee(lieu) {
        return Ok(());
    }
    contexte
        .obtenir(Demande {
            outil: outil.to_owned(),
            genre: Genre::Lecture,
            detail,
            chemin: absolu,
            lieu,
            lecture_seule: true,
            supprime: false,
            continue_: false,
            ecrit: None,
            deplacements: None,
        })
        .await
}

/// La part simple d'un `.gitignore` : des noms, des motifs, des chemins ancrés et leurs exceptions (`!`). Les `.gitignore`
/// des sous-dossiers ne sont pas lus.
struct Ignores(Vec<Regle>);

struct Regle {
    motif: Motif,
    dossier_seul: bool,
    /// `!` : ce qu'une règle d'avant ignorait ne l'est plus.
    exception: bool,
}

impl Ignores {
    fn charger(base: &Path) -> Self {
        let texte = fs::read_to_string(base.join(".gitignore")).unwrap_or_default();
        Self(
            texte
                .lines()
                .map(str::trim)
                .filter(|ligne| !ligne.is_empty() && !ligne.starts_with('#'))
                .filter_map(|ligne| {
                    let (ligne, exception) = ligne.strip_prefix('!').map_or((ligne, false), |reste| (reste, true));
                    let corps = ligne.trim_end_matches('/');
                    // Une règle que le motif ne sait pas lire n'ignore rien.
                    Some(Regle {
                        motif: Motif::new(corps.trim_start_matches('/'), corps.contains('/')).ok()?,
                        dossier_seul: ligne.ends_with('/'),
                        exception,
                    })
                })
                .collect(),
        )
    }

    fn laisse(&self, relatif: &str, dossier: bool) -> bool {
        let nom = relatif.rsplit('/').next().unwrap_or(relatif);
        nom == ".git"
            || nom == "node_modules"
            // Comme git : la dernière règle qui le nomme décide.
            || self
                .0
                .iter()
                .rev()
                .find(|regle| (dossier || !regle.dossier_seul) && regle.motif.correspond(relatif))
                .is_some_and(|regle| !regle.exception)
    }
}

/// Un motif, et s'il demande les entrées cachées en en nommant une.
pub(crate) struct Choix {
    motif: Motif,
    caches: bool,
}

/// Un motif écrit avec son dossier (« contrats/**/*.pdf ») : ce dossier, puis ce qu'on y prend, comme `glob` le ferait. Rien
/// quand ce n'est pas un motif.
pub(crate) fn couper(saisi: &str) -> Result<Option<(String, Choix)>, Echec> {
    let saisi = saisi.replace('\\', "/");
    let Some(signe) = saisi.find(['*', '?', '[', '{']) else {
        return Ok(None);
    };
    let (dossier, motif) = saisi.split_at(saisi[..signe].rfind('/').map_or(0, |rang| rang + 1));
    let choix = Choix {
        motif: Motif::new(motif, saisi.contains('/'))?,
        caches: motif.split('/').any(|partie| partie.starts_with('.')),
    };
    let dossier = if dossier.is_empty() { "." } else { dossier };
    Ok(Some((dossier.to_owned(), choix)))
}

/// Les fichiers de `depart` que `choix` prend (rien : tous), `max` au plus, dans l'ordre et avec les règles de `glob`.
pub(crate) fn choisir(
    workspace: &Workspace,
    depart: &Path,
    choix: Option<&Choix>,
    max: usize,
    annulation: &Annulation,
) -> Vec<PathBuf> {
    let mut trouves = Vec::new();
    let caches = choix.is_some_and(|choix| choix.caches);
    parcourir(workspace, depart, caches, annulation, |trouve| {
        if choix.is_none_or(|choix| choix.motif.correspond(trouve.depuis_depart)) {
            trouves.push(trouve.chemin.to_owned());
        }
        trouves.len() < max
    });
    trouves
}

/// Un fichier trouvé, nommé de trois façons.
struct Trouve<'a> {
    /// Comme le modèle le lit (relatif au Workspace, entier ailleurs).
    affiche: &'a str,
    /// Depuis le dossier où l'on cherche.
    depuis_depart: &'a str,
    /// Depuis le dossier du `.gitignore` : le Workspace quand on cherche dedans, sinon le départ.
    depuis_base: &'a str,
    chemin: &'a Path,
}

/// `chemin` sous `base`, avec des `/`.
fn relatif(chemin: &Path, base: &Path) -> String {
    chemin
        .strip_prefix(base)
        .unwrap_or(chemin)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Les fichiers sous `depart`, dans un ordre stable : les fichiers d'un dossier, puis ses sous-dossiers, chacun
/// par son nom. `visite` rend faux pour s'arrêter ; un arrêt de l'utilisateur arrête aussi.
fn parcourir(
    workspace: &Workspace,
    depart: &Path,
    caches: bool,
    annulation: &Annulation,
    mut visite: impl FnMut(&Trouve<'_>) -> bool,
) {
    let base = match workspace.racine() {
        Some(racine) if depart.starts_with(racine) => racine.to_owned(),
        Some(_) | None => depart.to_owned(),
    };
    let ignores = Ignores::charger(&base);
    let mut restants = vec![depart.to_owned()];
    while let Some(dossier) = restants.pop() {
        if annulation.est_annulee() {
            return;
        }
        let Ok(entrees) = fs::read_dir(&dossier) else {
            continue;
        };
        let mut entrees: Vec<_> = entrees.flatten().collect();
        entrees.sort_by_key(fs::DirEntry::file_name);
        let mut dossiers = Vec::new();
        for entree in entrees {
            if !caches && entree.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let chemin = entree.path();
            let depuis_base = relatif(&chemin, &base);
            let Ok(genre) = entree.file_type() else {
                continue;
            };
            if genre.is_dir() {
                if !ignores.laisse(&depuis_base, true) {
                    dossiers.push(chemin);
                }
            } else if genre.is_file() && !ignores.laisse(&depuis_base, false) {
                let trouve = Trouve {
                    affiche: &workspace.afficher(&chemin),
                    depuis_depart: &relatif(&chemin, depart),
                    depuis_base: &depuis_base,
                    chemin: &chemin,
                };
                if !visite(&trouve) || annulation.est_annulee() {
                    return;
                }
            }
        }
        restants.extend(dossiers.into_iter().rev());
    }
}

#[cfg(test)]
mod essais;
