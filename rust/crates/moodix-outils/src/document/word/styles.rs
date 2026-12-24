//! Les styles de paragraphe d'un document Word : lesquels sont des titres, et lesquels portent une liste.

use std::collections::HashMap;

use super::Liste;
use crate::document::Refus;
use crate::document::archive::Archive;
use crate::document::xml::Evenement;

/// Un style qui en prolonge un autre, qui en prolonge un autre : pas plus loin.
const MAX_LIGNEE: usize = 12;

#[derive(Default, Clone)]
pub(super) struct Style {
    base: Option<String>,
    /// Le niveau de titre, de 1 à 9.
    pub(super) niveau: Option<usize>,
    pub(super) liste: Liste,
    /// Son nom et ceux des styles qu'il prolonge, le sien d'abord.
    pub(super) lignee: Vec<String>,
}

#[derive(Default)]
pub(super) struct Styles {
    connus: HashMap<String, Style>,
    /// Le style des paragraphes qui n'en nomment aucun.
    defaut: Option<String>,
}

impl Styles {
    pub(super) fn lire(archive: &mut Archive, partie: &str) -> Result<Self, Refus> {
        let mut styles = Self::default();
        let Some(mut lecteur) = archive.xml(partie)? else {
            return Ok(styles);
        };
        loop {
            match lecteur.suivant()? {
                Evenement::Debut(balise) if balise.nom() == "style" => {
                    let id = balise.attribut("styleId").unwrap_or_default();
                    let de_paragraphe = balise.attribut("type").is_none_or(|genre| genre == "paragraph");
                    if de_paragraphe && balise.attribut("default").is_some_and(|d| d == "1" || d == "true") {
                        styles.defaut = Some(id.clone());
                    }
                    let mut style = Style::default();
                    let mut nom = String::new();
                    lecteur.enfants(|dans, balise| match (dans, balise.nom()) {
                        ([], "name") => nom = balise.attribut("val").unwrap_or_default().to_lowercase(),
                        ([], "basedOn") => style.base = balise.attribut("val"),
                        ([p], "outlineLvl") if p == "pPr" => {
                            style.niveau = balise.nombre("val").map(|n: usize| n.saturating_add(1));
                        }
                        ([p, n], "numId") if p == "pPr" && n == "numPr" => style.liste.0 = balise.attribut("val"),
                        ([p, n], "ilvl") if p == "pPr" && n == "numPr" => style.liste.1 = balise.nombre("val"),
                        _ => {}
                    })?;
                    // Word garde le nom anglais des styles qu'il fournit, quelle que soit la langue.
                    if nom == "title" {
                        style.niveau = Some(1);
                    } else if let Some(niveau) = nom.strip_prefix("heading ").and_then(|n| n.parse().ok()) {
                        style.niveau = Some(niveau);
                    }
                    if de_paragraphe {
                        let noms = [&style.base, &style.liste.0].into_iter().flatten().map(String::len);
                        lecteur.garder(256 + id.len() + noms.sum::<usize>())?;
                        styles.connus.insert(id, style);
                    }
                }
                Evenement::Bout => return Ok(styles),
                Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
            }
        }
    }

    /// Le style `id` avec ce qu'il reprend de ceux qu'il prolonge.
    pub(super) fn trouver(&self, id: Option<&str>) -> Style {
        let mut trouve = Style::default();
        let mut suivant = id.or(self.defaut.as_deref());
        while let Some(id) = suivant {
            let Some(style) = self.connus.get(id).filter(|_| trouve.lignee.len() < MAX_LIGNEE) else {
                break;
            };
            trouve.lignee.push(id.to_owned());
            trouve.niveau = trouve.niveau.or(style.niveau);
            trouve.liste.0 = trouve.liste.0.or_else(|| style.liste.0.clone());
            trouve.liste.1 = trouve.liste.1.or(style.liste.1);
            suivant = style.base.as_deref();
        }
        trouve
    }
}
