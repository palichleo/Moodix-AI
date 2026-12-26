//! Les en-têtes et les pieds de page dans le texte rendu, de Word comme de LibreOffice : une ligne `[Header] …` ou
//! `[Footer] …`, un même texte une seule fois, et rien pour un texte sans une lettre (un numéro de page seul).

use std::collections::HashSet;

use super::Refus;
use super::redaction::Redaction;

#[derive(Default)]
pub(super) struct Bords {
    dits: HashSet<(bool, String)>,
    ajouts: Vec<(usize, String)>,
}

impl Bords {
    /// La ligne à écrire pour ce texte ; rien quand il est déjà dit, ou qu'il n'a rien à dire.
    pub(super) fn ligne(&mut self, pied: bool, texte: &str) -> Option<String> {
        let nom = if pied { "Footer" } else { "Header" };
        (texte.contains(char::is_alphabetic) && self.dits.insert((pied, texte.to_owned())))
            .then(|| format!("[{nom}] {texte}"))
    }

    /// La même, à mettre à `place` dans le texte (`poser`) : les places se donnent dans l'ordre.
    pub(super) fn mettre(&mut self, place: usize, pied: bool, texte: &str) {
        if let Some(ligne) = self.ligne(pied, texte) {
            self.ajouts.push((place, ligne));
        }
    }

    pub(super) fn poser(&self, redaction: &mut Redaction) -> Result<(), Refus> {
        redaction.inserer(&self.ajouts)
    }
}
