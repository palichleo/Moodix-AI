//! Les en-têtes et les pieds de page : chacun est dans sa partie, nommée par les sections qui le montrent. Lu une fois, il est
//! mis avant le texte de la première, ou après.

use std::collections::{HashMap, HashSet};

use super::super::Refus;
use super::super::archive::{Archive, Relation, nommee};
use super::super::redaction::Redaction;
use super::super::xml::{Balise, Evenement};
use super::Recit;

/// Un en-tête ou un pied de page qu'une section nomme.
struct Bord {
    pied: bool,
    /// `default`, `first` (la première page) ou `even` (les pages paires).
    pages: String,
    relation: String,
}

/// Ce qu'une section dit des siens.
#[derive(Default)]
pub(super) struct Section {
    bords: Vec<Bord>,
    /// Sa première page a les siens.
    premiere: bool,
}

impl Section {
    /// Une balise directement dans son `sectPr`.
    pub(super) fn noter(&mut self, balise: &Balise<'_>) {
        match balise.nom() {
            nom @ ("headerReference" | "footerReference") => self.bords.push(Bord {
                pied: nom == "footerReference",
                pages: balise.attribut("type").unwrap_or_default(),
                relation: balise.relation().unwrap_or_default(),
            }),
            "titlePg" => self.premiere = balise.allume(),
            _ => {}
        }
    }

    /// Les octets qu'elle garde.
    pub(super) fn poids(&self) -> usize {
        let bords = self.bords.iter();
        64 + bords
            .map(|bord| 64 + bord.pages.len() + bord.relation.len())
            .sum::<usize>()
    }
}

/// Les pages paires ont-elles les leurs dans ce document ?
fn paires(archive: &mut Archive, reglages: &str) -> Result<bool, Refus> {
    let Some(mut lecteur) = archive.xml(reglages)? else {
        return Ok(false);
    };
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) if balise.nom() == "evenAndOddHeaders" => return Ok(balise.allume()),
            Evenement::Bout => return Ok(false),
            Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

impl Recit {
    /// Met dans le texte ceux que Word montre. Un même texte ne se redit pas, et un numéro de page seul ne se dit pas.
    pub(super) fn mettre_les_bords(
        &mut self,
        archive: &mut Archive,
        relations: &HashMap<String, Relation>,
        redaction: &mut Redaction,
    ) -> Result<(), Refus> {
        let sections = std::mem::take(&mut self.sections);
        let mut bords = sections.iter().flat_map(|(_, section)| &section.bords);
        let paires = bords.any(|bord| bord.pages == "even") && paires(archive, &nommee(relations, "settings"))?;
        let (mut parties, mut dits) = (HashSet::new(), HashSet::new());
        let (mut ajouts, mut debut) = (Vec::new(), 0);
        for (fin, section) in &sections {
            for pied in [false, true] {
                for bord in section.bords.iter().filter(|bord| bord.pied == pied) {
                    let montre = match bord.pages.as_str() {
                        "first" => section.premiere,
                        "even" => paires,
                        _ => true,
                    };
                    let Some(partie) = relations.get(&bord.relation).filter(|relation| !relation.dehors) else {
                        continue;
                    };
                    if !montre || !parties.insert(&partie.cible) {
                        continue;
                    }
                    self.liens = archive.parties(&partie.cible)?;
                    let Some(mut lecteur) = archive.xml(&partie.cible)? else {
                        continue;
                    };
                    let mut sienne = Redaction::d_une_ligne();
                    self.lire(&mut lecteur, &mut sienne)?;
                    let texte = sienne.en_une_ligne();
                    lecteur.garder(2 * texte.len())?;
                    if texte.contains(char::is_alphabetic) && dits.insert((pied, texte.clone())) {
                        let (place, nom) = if pied { (*fin, "Footer") } else { (debut, "Header") };
                        ajouts.push((place, format!("[{nom}] {texte}")));
                    }
                }
            }
            debut = *fin;
        }
        redaction.inserer(&ajouts)
    }
}
