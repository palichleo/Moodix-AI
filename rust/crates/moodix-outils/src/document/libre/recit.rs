//! Le texte d'un document de LibreOffice : paragraphes, titres, listes, tableaux, diapositives. Une note, un
//! commentaire ou une diapositive est un petit document dans le grand, lu par la même fonction.

use std::collections::HashSet;

use crate::document::Refus;
use crate::document::redaction::{Bloc, Page, Redaction, suivi};
use crate::document::xml::{Evenement, Lecteur};

/// Une liste ouverte.
struct Liste {
    numerotee: bool,
    rang: usize,
    /// Le prochain paragraphe est le premier de son élément : il en porte la marque.
    attend: bool,
}

#[derive(Default)]
struct Paragraphe {
    texte: String,
    titre: Option<usize>,
    lien: Option<(usize, String)>,
}

#[derive(Default)]
pub(super) struct Recit {
    /// Les styles de liste numérotés.
    numerotes: HashSet<String>,
    pub(super) notes: Vec<(String, String)>,
    pub(super) commentaires: Vec<(String, String)>,
    pub(super) diapositives: usize,
    page: Page,
    supprimes: usize,
    ajoutes: usize,
}

impl Recit {
    pub(super) fn avis(&self) -> Vec<String> {
        suivi(self.supprimes, self.ajoutes).into_iter().collect()
    }

    /// Ce que contient la balise ouverte, rédigé à part.
    pub(super) fn a_part(&mut self, lecteur: &mut Lecteur<'_>) -> Result<String, Refus> {
        let mut redaction = Redaction::default();
        self.lire(lecteur, &mut redaction)?;
        Ok(redaction.finir(&[]))
    }

    /// Lit la suite du texte jusqu'à la fin de la balise ouverte (ou de la partie, quand rien n'est ouvert).
    pub(super) fn lire(&mut self, lecteur: &mut Lecteur<'_>, redaction: &mut Redaction) -> Result<(), Refus> {
        let fond = lecteur.profondeur();
        let mut ouverts: Vec<Paragraphe> = Vec::new();
        let mut listes: Vec<Liste> = Vec::new();
        let mut style_de_liste = String::new();
        let (mut image, mut description) = (false, String::new());
        loop {
            let mut ajout: Option<String> = None;
            // Ce que ce morceau laisse en mémoire, en plus de l'ajout.
            let mut garde = 0;
            match lecteur.suivant()? {
                Evenement::Texte(texte) => {
                    if let Some(paragraphe) = ouverts.last_mut() {
                        ajouter(&mut paragraphe.texte, &texte);
                        garde = texte.len();
                    }
                }
                Evenement::Debut(balise) => match balise.nom() {
                    "p" => ouverts.push(Paragraphe::default()),
                    "h" => ouverts.push(Paragraphe {
                        titre: Some(balise.nombre("outline-level").unwrap_or(1)),
                        ..Paragraphe::default()
                    }),
                    "s" => ajout = Some(" ".repeat(balise.nombre("c").unwrap_or(1).min(100))),
                    "tab" => ajout = Some("\t".into()),
                    "line-break" => ajout = Some("\n".into()),
                    "a" => {
                        if let (Some(paragraphe), Some(cible)) = (ouverts.last_mut(), balise.attribut("href")) {
                            paragraphe.lien = Some((paragraphe.texte.len(), cible));
                        }
                    }
                    "list-style" => style_de_liste = balise.attribut("name").unwrap_or_default(),
                    "list-level-style-number" if balise.nombre("level") == Some(1) => {
                        garde = 64 + style_de_liste.len();
                        self.numerotes.insert(style_de_liste.clone());
                    }
                    "list" => {
                        // Une liste dans une liste ne redit pas toujours son style.
                        let numerotee = balise.attribut("style-name").map_or_else(
                            || listes.last().is_some_and(|liste| liste.numerotee),
                            |style| self.numerotes.contains(&style),
                        );
                        listes.push(Liste {
                            numerotee,
                            rang: 0,
                            attend: false,
                        });
                    }
                    "list-item" => {
                        if let Some(liste) = listes.last_mut() {
                            liste.rang += 1;
                            liste.attend = true;
                        }
                    }
                    "table" => redaction.ouvrir_tableau(),
                    "table-row" => redaction.ouvrir_ligne()?,
                    "table-cell" | "covered-table-cell" => redaction.ouvrir_cellule(),
                    "note" => {
                        let texte = self.a_part(lecteur)?;
                        let marque = format!("note {}", self.notes.len() + 1);
                        ajout = Some(format!("[{marque}]"));
                        garde = 64 + texte.len();
                        self.notes.push((marque, texte));
                    }
                    "annotation" => {
                        let texte = self.a_part(lecteur)?;
                        let marque = format!("comment {}", self.commentaires.len() + 1);
                        ajout = Some(format!("[{marque}]"));
                        garde = 64 + texte.len();
                        self.commentaires.push((marque, texte));
                    }
                    // Dans un commentaire ; dans un paragraphe, c'est un champ dont le texte se lit.
                    "creator" if ouverts.is_empty() => {
                        let auteur = lecteur.texte()?;
                        redaction.bloc(&Bloc::Paragraphe, &format!("{}:", auteur.trim()))?;
                    }
                    "tracked-changes" => {
                        let (mut supprimes, mut ajoutes) = (0, 0);
                        lecteur.enfants(|_, balise| match balise.nom() {
                            "deletion" => supprimes += 1,
                            "insertion" => ajoutes += 1,
                            _ => {}
                        })?;
                        self.supprimes += supprimes;
                        self.ajoutes += ajoutes;
                    }
                    "page" => {
                        let avant = std::mem::take(&mut self.page);
                        let corps = self.a_part(lecteur)?;
                        let page = std::mem::replace(&mut self.page, avant);
                        self.diapositives += 1;
                        redaction.diapositive(self.diapositives, false, &Page { corps, ..page })?;
                    }
                    "notes" => self.page.notes = self.a_part(lecteur)?,
                    "frame" => {
                        (image, description) = (false, String::new());
                        if balise.attribut("class").as_deref() == Some("title") {
                            self.page.titre = self.a_part(lecteur)?.replace('\n', " ");
                        }
                    }
                    "image" => image = true,
                    "desc" => description = lecteur.texte()?,
                    "title" if image && description.is_empty() => description = lecteur.texte()?,
                    "date" | "date-string" if ouverts.is_empty() => lecteur.passer()?,
                    "note-citation" | "forms" => lecteur.passer()?,
                    _ => {}
                },
                Evenement::Fin(fin) if fin.reste < fond => return Ok(()),
                Evenement::Fin(fin) => match fin.nom() {
                    "p" | "h" => {
                        if let Some(paragraphe) = ouverts.pop() {
                            let retrait = listes.len().saturating_sub(1);
                            let bloc = match (paragraphe.titre, listes.last_mut().filter(|liste| liste.attend)) {
                                (Some(niveau), _) => Bloc::Titre(niveau, String::new()),
                                (None, Some(liste)) if !paragraphe.texte.trim().is_empty() => {
                                    liste.attend = false;
                                    let marque = if liste.numerotee {
                                        format!("{}.", liste.rang)
                                    } else {
                                        "-".into()
                                    };
                                    Bloc::Element(retrait, marque)
                                }
                                (None, Some(_) | None) => Bloc::Paragraphe,
                            };
                            redaction.bloc(&bloc, &paragraphe.texte)?;
                        }
                    }
                    "a" => {
                        if let Some(paragraphe) = ouverts.last_mut()
                            && let Some((debut, cible)) = paragraphe.lien.take()
                        {
                            let texte = paragraphe.texte.split_off(debut);
                            let nue = cible.trim_start_matches("mailto:").trim_end_matches('/');
                            // Un lien du sommaire vers une page du document (`#…`) ne dit rien de plus que son texte.
                            if texte.trim().is_empty() || cible.starts_with('#') || texte.contains(nue) {
                                paragraphe.texte.push_str(&texte);
                            } else {
                                paragraphe.texte.push_str(&format!("[{texte}]({cible})"));
                            }
                        }
                    }
                    "list" => {
                        listes.pop();
                    }
                    "frame" if std::mem::take(&mut image) => {
                        let dite = std::mem::take(&mut description);
                        let dite = if dite.trim().is_empty() {
                            "[Image]".to_owned()
                        } else {
                            format!("[Image: {}]", dite.trim())
                        };
                        if ouverts.is_empty() {
                            redaction.bloc(&Bloc::Paragraphe, &dite)?;
                        } else {
                            ajout = Some(dite);
                        }
                    }
                    "table-cell" | "covered-table-cell" => redaction.fermer_cellule()?,
                    "table" => redaction.fermer_tableau()?,
                    _ => {}
                },
                Evenement::Bout => return Ok(()),
                Evenement::Autre => {}
            }
            lecteur.garder(garde + ajout.as_ref().map_or(0, String::len))?;
            if let (Some(ajout), Some(paragraphe)) = (ajout, ouverts.last_mut()) {
                paragraphe.texte.push_str(&ajout);
            }
        }
    }
}

/// Ajoute un texte dont les espaces et les fins de ligne ne comptent que pour une espace, comme le format le veut.
fn ajouter(texte: &mut String, ajout: &str) {
    for lettre in ajout.chars() {
        if !matches!(lettre, ' ' | '\t' | '\n' | '\r') {
            texte.push(lettre);
        } else if !texte.is_empty() && !texte.ends_with([' ', '\n', '\t']) {
            texte.push(' ');
        }
    }
}
