//! Les en-têtes et les pieds de page d'un document de LibreOffice. Un texte et un classeur les tiennent de leurs styles de
//! page (`styles.xml`), qu'un paragraphe, un tableau ou une feuille désigne par son style. Une présentation les déclare
//! dans son contenu, et chaque diapositive nomme ceux qu'elle montre.

use std::collections::{HashMap, HashSet};

use super::recit::Recit;
use crate::document::Refus;
use crate::document::archive::Archive;
use crate::document::redaction::Redaction;
use crate::document::xml::{Balise, Evenement};

/// Un style de paragraphe, de tableau ou de diapositive.
#[derive(Default)]
struct Style {
    /// Le style de page qui commence avec lui.
    page: Option<String>,
    parent: Option<String>,
    /// La diapositive n'affiche pas son en-tête, son pied.
    caches: [bool; 2],
}

/// Un en-tête (`false`) ou un pied de page, et son texte.
pub(super) type Bord = (bool, String);

#[derive(Default)]
struct DePage {
    nom: String,
    /// Celui des pages d'après.
    suivant: Option<String>,
    bords: Vec<Bord>,
    /// L'en-tête, le pied éteints : ceux de la première page et des pages paires le sont aussi.
    eteints: [bool; 2],
}

#[derive(Default)]
pub(super) struct Pages {
    /// Par famille et nom.
    styles: HashMap<(String, String), Style>,
    dernier: (String, String),
    de_page: Vec<DePage>,
    /// Ceux qu'une présentation déclare, par nom.
    declares: HashMap<(bool, String), String>,
}

impl Pages {
    /// Retient ce qu'une balise dit d'un style ; rend les octets gardés.
    pub(super) fn noter(&mut self, balise: &Balise<'_>) -> usize {
        match balise.nom() {
            "style" => {
                let (Some(famille), Some(nom)) = (balise.attribut("family"), balise.attribut("name")) else {
                    return 0;
                };
                let style = Style {
                    page: balise.attribut("master-page-name").filter(|page| !page.is_empty()),
                    parent: balise.attribut("parent-style-name"),
                    caches: [false; 2],
                };
                let longueur = |texte: &Option<String>| texte.as_ref().map_or(0, String::len);
                let poids = 128 + famille.len() + nom.len() + longueur(&style.page) + longueur(&style.parent);
                self.dernier = (famille, nom);
                self.styles.insert(self.dernier.clone(), style);
                poids
            }
            "drawing-page-properties" => {
                if let Some(style) = self.styles.get_mut(&self.dernier) {
                    style.caches = ["display-header", "display-footer"]
                        .map(|quoi| balise.attribut(quoi).as_deref() == Some("false"));
                }
                0
            }
            _ => 0,
        }
    }

    /// Le style de page qui commence avec ce style, ou avec celui dont il hérite.
    pub(super) fn commence(&self, famille: &str, style: &str) -> Option<&str> {
        let mut cle = (famille.to_owned(), style.to_owned());
        // Borné : un document abîmé peut faire hériter deux styles l'un de l'autre.
        for _ in 0..32 {
            let style = self.styles.get(&cle)?;
            if style.page.is_some() {
                return style.page.as_deref();
            }
            cle.1.clone_from(style.parent.as_ref()?);
        }
        None
    }

    /// Les en-têtes et les pieds de ce style de page et de ceux qui le suivent. Sans nom : celui d'un document qui n'en
    /// dit rien, « Standard », ou le premier.
    pub(super) fn bords(&self, nom: Option<&str>) -> Vec<Bord> {
        let trouver = |nom: &str| self.de_page.iter().find(|page| page.nom == nom);
        let mut page = match nom {
            Some(nom) => trouver(nom),
            None => trouver("Standard").or(self.de_page.first()),
        };
        let (mut vues, mut bords) = (HashSet::new(), Vec::new());
        while let Some(ici) = page.filter(|ici| vues.insert(ici.nom.as_str())) {
            bords.extend(ici.bords.iter().cloned());
            page = ici.suivant.as_deref().and_then(trouver);
        }
        bords
    }

    /// L'en-tête ou le pied de page qu'une présentation déclare.
    pub(super) fn declarer(&mut self, pied: bool, nom: String, texte: String) {
        self.declares.insert((pied, nom), texte);
    }

    /// Ceux qu'une diapositive nomme et affiche.
    pub(super) fn de_la_diapositive(&self, balise: &Balise<'_>) -> Vec<Bord> {
        let style = balise.attribut("style-name").unwrap_or_default();
        let style = self.styles.get(&("drawing-page".to_owned(), style));
        [(false, "use-header-name"), (true, "use-footer-name")]
            .into_iter()
            .filter(|(pied, _)| !style.is_some_and(|style| style.caches[usize::from(*pied)]))
            .filter_map(|(pied, attribut)| {
                let texte = self.declares.get(&(pied, balise.attribut(attribut)?))?;
                Some((pied, texte.clone()))
            })
            .collect()
    }
}

/// Lit `styles.xml` : les styles qui changent de page, et les styles de page avec leurs en-têtes et leurs pieds.
pub(super) fn lire(archive: &mut Archive, recit: &mut Recit) -> Result<(), Refus> {
    let Some(mut lecteur) = archive.xml("styles.xml")? else {
        return Ok(());
    };
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) => match balise.nom() {
                "master-page" => {
                    let page = DePage {
                        nom: balise.attribut("name").unwrap_or_default(),
                        suivant: balise.attribut("next-style-name"),
                        ..DePage::default()
                    };
                    let poids = 128 + page.nom.len() + page.suivant.as_ref().map_or(0, String::len);
                    recit.pages.de_page.push(page);
                    lecteur.garder(poids)?;
                }
                nom @ ("header" | "header-first" | "header-left" | "footer" | "footer-first" | "footer-left") => {
                    let pied = nom.starts_with("footer");
                    let principal = !nom.contains('-');
                    let affiche = balise.attribut("display").as_deref() != Some("false");
                    let eteint = recit.pages.de_page.last_mut().is_none_or(|page| {
                        let eteint = &mut page.eteints[usize::from(pied)];
                        *eteint |= principal && !affiche;
                        *eteint
                    });
                    if eteint || !affiche {
                        lecteur.passer()?;
                        continue;
                    }
                    let mut sienne = Redaction::d_une_ligne();
                    recit.lire(&mut lecteur, &mut sienne)?;
                    let texte = sienne.en_une_ligne();
                    lecteur.garder(64 + texte.len())?;
                    if let Some(page) = recit.pages.de_page.last_mut() {
                        page.bords.push((pied, texte));
                    }
                }
                _ => {
                    let poids = recit.pages.noter(&balise);
                    lecteur.garder(poids)?;
                }
            },
            Evenement::Bout => return Ok(()),
            Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}
