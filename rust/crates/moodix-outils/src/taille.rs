//! La taille d'un résultat (Agentix, `tools/output.rs`, limites d'OpenCode) : jamais plus de 2000 lignes ni de la
//! part de la fenêtre du modèle qui lui revient. Ce qui dépasse garde son début et sa fin, là où une commande écrit
//! ce qui compte, et le texte entier est gardé dans un fichier que le modèle peut relire.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_LIGNES: usize = 2000;
pub const MAX_OCTETS: usize = 50 * 1024;

/// La taille d'un résultat : un douzième de la place que la conversation garde (fenêtre moins la réponse), à trois
/// octets par jeton environ, entre 8 Kio et les 50 Kio d'OpenCode.
pub fn taille_pour(fenetre: usize, reponse: usize) -> usize {
    (fenetre.saturating_sub(reponse) / 12 * 3).clamp(8 * 1024, MAX_OCTETS)
}

/// Une taille comme Agentix l'écrit au modèle (`format_size`).
pub fn taille_dite(octets: usize) -> String {
    if octets < 1024 {
        return format!("{octets} bytes");
    }
    let ko = octets as f64 / 1024.0;
    if ko > 1024.0 {
        format!("{:.1} MB", ko / 1024.0)
    } else {
        format!("{} KB", ko.round())
    }
}

/// La plus grande coupure de `texte` au plus à `octet`, entre deux caractères.
pub(crate) fn coupure_avant(texte: &str, octet: usize) -> usize {
    let mut i = octet.min(texte.len());
    while !texte.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// La plus petite coupure de `texte` au moins à `octet`, entre deux caractères.
pub(crate) fn coupure_apres(texte: &str, octet: usize) -> usize {
    let mut i = octet.min(texte.len());
    while !texte.is_char_boundary(i) {
        i += 1;
    }
    i
}

/// Les limites d'un résultat : sa taille, et le dossier où ce qui est trop long est gardé entier.
#[derive(Debug, Clone)]
pub struct Limites {
    pub octets: usize,
    pub dossier: Option<PathBuf>,
}

impl Limites {
    pub fn borner(&self, texte: &str) -> String {
        borner(texte, self.dossier.as_deref(), self.octets)
    }
}

fn garder(texte: &str, dossier: Option<&Path>) -> String {
    let Some(dossier) = dossier else {
        return "full output not saved".into();
    };
    let marque = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let fichier = dossier.join(format!("tool_{marque:x}.txt"));
    match fs::create_dir_all(dossier).and_then(|()| fs::write(&fichier, texte)) {
        Ok(()) => format!("full output saved to {}", fichier.display()),
        Err(erreur) => format!("full output could not be saved: {erreur}"),
    }
}

/// `texte` tenu dans `max` octets et 2000 lignes : son début et sa fin, et où le lire entier (`bound`).
pub fn borner(texte: &str, dossier: Option<&Path>, max: usize) -> String {
    borner_avec(texte, max, || garder(texte, dossier))
}

/// Le même, le texte entier étant déjà quelque part, que `ou` dit.
pub(crate) fn borner_vers(texte: &str, ou: &str, max: usize) -> String {
    borner_avec(texte, max, || ou.to_owned())
}

fn borner_avec(texte: &str, max: usize, garder: impl FnOnce() -> String) -> String {
    let lignes: Vec<&str> = texte.split('\n').collect();
    let total = lignes.len() - usize::from(texte.ends_with('\n'));
    if total <= MAX_LIGNES && texte.len() <= max {
        return texte.to_owned();
    }
    let garde = garder();
    let moitie = MAX_LIGNES / 2;
    let mut tete = 0;
    let mut taille = 0;
    for ligne in lignes.iter().take(moitie.min(total)) {
        taille += ligne.len() + 1;
        if taille > max / 2 {
            break;
        }
        tete += 1;
    }
    let mut queue = 0;
    taille = 0;
    for ligne in lignes[tete.max(total.saturating_sub(moitie))..total].iter().rev() {
        taille += ligne.len() + 1;
        if taille > max / 2 {
            break;
        }
        queue += 1;
    }
    if tete == 0 && queue == 0 {
        // Une seule ligne immense, comme un code minifié.
        let debut = &texte[..coupure_avant(texte, max / 2)];
        let fin = &texte[coupure_apres(texte, texte.len().saturating_sub(max / 2))..];
        let coupe = texte.len() - debut.len() - fin.len();
        return format!("{debut}\n\n[{} cut; {garde}]\n\n{fin}", taille_dite(coupe));
    }
    let derniere = total - queue;
    let coupe = lignes[tete..derniere].join("\n").len();
    let lesquelles = if tete + 1 == derniere {
        format!("line {derniere}")
    } else {
        format!("lines {}-{derniere}", tete + 1)
    };
    [
        lignes[..tete].join("\n"),
        format!("[{lesquelles} of {total} cut ({}); {garde}]", taille_dite(coupe)),
        lignes[derniere..total].join("\n"),
    ]
    .into_iter()
    .filter(|partie| !partie.is_empty())
    .collect::<Vec<_>>()
    .join("\n\n")
}

#[cfg(test)]
mod essais;
