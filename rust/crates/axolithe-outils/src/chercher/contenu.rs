//! Chercher dans le contenu des fichiers par expression régulière (Agentix, `search/grep.rs`).

use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::Arc;

use axolithe_core::Annulation;
use futures_util::future::BoxFuture;
use regex::RegexBuilder;
use serde::Deserialize;
use serde_json::Value;

use super::{depart, limite, motif::Motif, parcourir, verifier};
use crate::accord::Contexte;
use crate::octets;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::taille::{Limites, coupure_avant, taille_dite};
use crate::workspace::Workspace;

const MAX_OCTETS_DU_FICHIER: u64 = 2 * 1024 * 1024;
const MAX_CARACTERES_MONTRES: usize = 300;
/// Les fichiers trop gros nommés, au plus ; les autres sont comptés.
const MAX_NOMMES: usize = 3;

pub struct Contenu {
    spec: Spec,
    workspace: Arc<Workspace>,
    limites: Limites,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saisie {
    pattern: String,
    path: Option<String>,
    include: Option<String>,
    case_sensitive: Option<bool>,
    limit: Option<usize>,
}

/// Une longue ligne est montrée autour de sa première correspondance.
fn extrait(ligne: &str, a: usize) -> String {
    if ligne.chars().count() <= MAX_CARACTERES_MONTRES {
        return ligne.to_owned();
    }
    let de = coupure_avant(ligne, a.saturating_sub(80));
    let montre: String = ligne[de..].chars().take(MAX_CARACTERES_MONTRES).collect();
    let coupee = de + montre.len() < ligne.len();
    format!(
        "{}{montre}{}",
        if de > 0 { "…" } else { "" },
        if coupee { "…" } else { "" }
    )
}

/// Un fichier dont le début a un octet nul n'est pas du texte, sauf en UTF-16.
fn est_binaire(debut: &[u8]) -> bool {
    octets::est_binaire(&debut[..debut.len().min(8192)])
}

/// Le début d'un gros fichier dit si c'est du texte ; illisible, il est passé comme les autres.
fn gros_texte(chemin: &Path) -> bool {
    let mut debut = Vec::new();
    fs::File::open(chemin)
        .and_then(|fichier| fichier.take(8192).read_to_end(&mut debut))
        .is_ok_and(|_| !est_binaire(&debut))
}

/// Les textes trop gros pour être cherchés : combien, lesquels, et comment les lire quand même.
fn passes_dits(passes: &[String]) -> String {
    if passes.is_empty() {
        return String::new();
    }
    let nommes = passes.iter().take(MAX_NOMMES).cloned().collect::<Vec<_>>().join(", ");
    let reste = match passes.len().saturating_sub(MAX_NOMMES) {
        0 => String::new(),
        n => format!(" and {n} more"),
    };
    format!(
        "\n\n[Not searched, larger than {}: {nommes}{reste}. Read them in sections with offset and limit.]",
        taille_dite(MAX_OCTETS_DU_FICHIER as usize)
    )
}

impl Contenu {
    pub(crate) fn new(workspace: Arc<Workspace>, limites: Limites) -> Self {
        Self {
            spec: spec(
                "grep",
                "Search file contents with a regular expression. Returns matching lines with their file and line number. Files ignored by .gitignore are skipped.".into(),
                &[
                    ("pattern", "string", "Regular expression or literal text to match in file contents", true),
                    ("path", "string", "File or directory to search. Defaults to the working directory.", false),
                    ("include", "string", "Glob pattern to filter files (for example \"*.js\" or \"*.{ts,tsx}\")", false),
                    ("caseSensitive", "boolean", "Use case-sensitive matching (default: true)", false),
                    ("limit", "integer", "Maximum number of matching lines to return (default: 100)", false),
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
    if saisie.pattern.is_empty() {
        return Err(Echec::new("pattern must not be empty"));
    }
    verifier(racine, saisie.path.as_deref(), true)?;
    let limite = limite(saisie.limit)?;
    let construire = |source: &str| {
        RegexBuilder::new(source)
            .case_insensitive(saisie.case_sensitive == Some(false))
            .build()
    };
    // Les modèles cherchent souvent du code comme « fetch( » sans l'échapper.
    let (expression, note) = match construire(&saisie.pattern) {
        Ok(expression) => (expression, ""),
        Err(_) => (
            construire(&regex::escape(&saisie.pattern))
                .map_err(|erreur| Echec(format!("Invalid pattern: {erreur}")))?,
            "[Pattern is not a valid regular expression; searched as literal text.]\n\n",
        ),
    };
    let inclus = saisie.include.as_deref().map(Motif::saisi).transpose()?;
    let mut sortie: Vec<String> = Vec::new();
    let mut compte = 0;
    let mut plus = false;
    let mut passes: Vec<String> = Vec::new();
    let mut fouiller = |affiche: &str, filtre: &str, chemin: &Path| {
        if inclus.as_ref().is_some_and(|motif| !motif.correspond(filtre)) {
            return true;
        }
        if workspace.secret_trouve(chemin) {
            return true;
        }
        let Ok(meta) = fs::metadata(chemin) else {
            return true;
        };
        if meta.len() > MAX_OCTETS_DU_FICHIER {
            if gros_texte(chemin) {
                passes.push(affiche.to_owned());
            }
            return true;
        }
        let Ok(octets) = fs::read(chemin) else {
            return true;
        };
        if est_binaire(&octets) {
            return true;
        }
        let mut entete = false;
        for (rang, ligne) in octets::texte(&octets).lines().enumerate() {
            let Some(trouvee) = expression.find(ligne) else {
                continue;
            };
            if compte == limite {
                plus = true;
                return false;
            }
            if !entete {
                sortie.push(format!("{}{affiche}:", if sortie.is_empty() { "" } else { "\n" }));
                entete = true;
            }
            sortie.push(format!("  {}: {}", rang + 1, extrait(ligne, trouvee.start())));
            compte += 1;
        }
        true
    };
    if racine.is_file() {
        let affiche = workspace.afficher(racine);
        fouiller(&affiche, &affiche, racine);
    } else {
        parcourir(workspace, racine, false, annulation, |trouve| {
            fouiller(trouve.affiche, trouve.depuis_base, trouve.chemin)
        });
    }
    let passes = passes_dits(&passes);
    if compte == 0 {
        let filtre = saisie
            .include
            .map(|motif| format!(" in files matching {motif}"))
            .unwrap_or_default();
        return Ok(format!("{note}No matches for {}{filtre}{passes}", saisie.pattern));
    }
    let queue = if plus {
        format!("\n\n[More than {limite} matching lines. Narrow the pattern, add include, or raise limit.]")
    } else {
        String::new()
    };
    Ok(limites.borner(&format!("{note}{}{queue}{passes}", sortie.join("\n"))))
}

impl Outil for Contenu {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        match arguments["path"].as_str() {
            Some(chemin) => format!("{} in {chemin}", texte(arguments, "pattern")),
            None => texte(arguments, "pattern"),
        }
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
