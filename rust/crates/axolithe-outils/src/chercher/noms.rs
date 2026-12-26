//! Chercher des fichiers par motif de nom (Agentix, `search/glob.rs`).

use std::path::Path;
use std::sync::Arc;

use axolithe_core::Annulation;
use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::Value;

use super::{depart, limite, motif::Motif, parcourir, verifier};
use crate::accord::Contexte;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::taille::Limites;
use crate::workspace::Workspace;

pub struct Noms {
    spec: Spec,
    workspace: Arc<Workspace>,
    limites: Limites,
}

#[derive(Deserialize)]
struct Saisie {
    pattern: String,
    path: Option<String>,
    hidden: Option<bool>,
    limit: Option<usize>,
}

impl Noms {
    pub(crate) fn new(workspace: Arc<Workspace>, limites: Limites) -> Self {
        Self {
            spec: spec(
                "glob",
                "Search file paths using a glob pattern (examples: \"**/*.ts\", \"src/**/*.tsx\"). Files ignored by .gitignore are skipped.".into(),
                &[
                    ("pattern", "string", "Glob pattern to match files against", true),
                    ("path", "string", "Directory to search. Defaults to the working directory.", false),
                    ("hidden", "boolean", "Include hidden files and directories (default: false)", false),
                    ("limit", "integer", "Maximum number of files to return (default: 100)", false),
                ],
            ),
            workspace,
            limites,
        }
    }
}

fn chercher(
    workspace: &Workspace,
    racine: &Path,
    limites: &Limites,
    saisie: Saisie,
    annulation: &Annulation,
) -> Result<String, Echec> {
    if saisie.pattern.trim().is_empty() {
        return Err(Echec::new("pattern must not be empty"));
    }
    verifier(racine, saisie.path.as_deref(), false)?;
    let limite = limite(saisie.limit)?;
    let motif = Motif::saisi(&saisie.pattern)?;
    // Un motif qui nomme une entrée cachée demande les entrées cachées.
    let caches = saisie.hidden == Some(true)
        || saisie
            .pattern
            .replace('\\', "/")
            .split('/')
            .any(|partie| partie.starts_with('.'));
    let mut trouves = Vec::new();
    let mut plus = false;
    parcourir(workspace, racine, caches, annulation, |trouve| {
        // Un motif écrit depuis le Workspace marche aussi depuis un sous-dossier.
        if !motif.correspond(trouve.depuis_depart) && !motif.correspond(trouve.depuis_base) {
            return true;
        }
        if trouves.len() == limite {
            plus = true;
            return false;
        }
        trouves.push(trouve.affiche.to_owned());
        true
    });
    if trouves.is_empty() {
        let ou = saisie.path.map(|chemin| format!(" under {chemin}")).unwrap_or_default();
        return Ok(format!("No files match {}{ou}", saisie.pattern));
    }
    let note = if plus {
        format!("\n\n[More than {limite} files match. Narrow the pattern or raise limit.]")
    } else {
        String::new()
    };
    Ok(limites.borner(&format!("{}{note}", trouves.join("\n"))))
}

impl Outil for Noms {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "pattern")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move {
            let saisie: Saisie = lire_arguments(arguments)?;
            let racine = depart(&self.workspace, &self.spec.nom, saisie.path.as_deref(), contexte).await?;
            let (workspace, limites, annulation) = (
                self.workspace.clone(),
                self.limites.clone(),
                contexte.annulation.clone(),
            );
            tokio::task::spawn_blocking(move || chercher(&workspace, &racine, &limites, saisie, &annulation))
                .await
                .map_err(|erreur| Echec(format!("Search failed: {erreur}")))?
                .map(Rendu::Texte)
        })
    }
}
