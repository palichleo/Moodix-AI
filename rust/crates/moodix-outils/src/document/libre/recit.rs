//! Le texte d'un document de LibreOffice : paragraphes, titres, listes, tableaux, diapositives. Une note, un
//! commentaire ou une diapositive est un petit document dans le grand, lu par la même fonction.

use std::collections::HashSet;

use super::pages::{Bord, Pages};
use crate::document::bords::Bords;
use crate::document::redaction::{Bloc, Page, Redaction, suivi};
use crate::document::xml::{Balise, Evenement, Lecteur};
use crate::document::{Genre, Refus};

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
    pub(super) pages: Pages,
    /// Combien de petits documents (une note, une cellule) sont ouverts l'un dans l'autre.
    dedans: usize,
    /// Les endroits du texte où un style de page commence.
    changements: Vec<(usize, String)>,
    /// Chaque diapositive : où elle commence et finit dans le texte, et ses en-têtes et pieds de page.
    bords_des_diapositives: Vec<(usize, usize, Vec<Bord>)>,
}

impl Recit {
    pub(super) fn avis(&self) -> Vec<String> {
        suivi(self.supprimes, self.ajoutes).into_iter().collect()
    }

    /// Ce que contient la balise ouverte, rédigé à part.
    pub(super) fn a_part(&mut self, lecteur: &mut Lecteur<'_>) -> Result<String, Refus> {
        let mut redaction = Redaction::default();
        self.dedans += 1;
        let lu = self.lire(lecteur, &mut redaction);
        self.dedans -= 1;
        lu?;
        Ok(redaction.finir(&[]))
    }

    /// Un paragraphe ou un tableau du texte lui-même s'ouvre : son style fait-il commencer une page d'un autre style ?
    /// Rend les octets gardés.
    fn noter_la_page(&mut self, famille: &str, balise: &Balise<'_>, redaction: &Redaction) -> usize {
        if self.dedans > 0 || redaction.dans_un_tableau() {
            return 0;
        }
        let style = balise.attribut("style-name").unwrap_or_default();
        let Some(page) = self.pages.commence(famille, &style) else {
            return 0;
        };
        let poids = 64 + page.len();
        self.changements.push((redaction.place(), page.to_owned()));
        poids
    }

    /// Les en-têtes et les pieds de page à leur place : autour du texte de chaque style de page, ou de la diapositive qui
    /// les montre la première.
    pub(super) fn mettre_les_bords(&self, genre: Genre, redaction: &mut Redaction) -> Result<(), Refus> {
        let mut bords = Bords::default();
        let mut entourer = |debut: usize, fin: usize, siens: &[Bord]| {
            for (place, pieds) in [(debut, false), (fin, true)] {
                for (pied, texte) in siens.iter().filter(|(pied, _)| *pied == pieds) {
                    bords.mettre(place, *pied, texte);
                }
            }
        };
        if genre == Genre::Presentation {
            for (debut, fin, siens) in &self.bords_des_diapositives {
                entourer(*debut, *fin, siens);
            }
        } else {
            let (mut debut, mut page) = (0, None);
            for (place, suivante) in &self.changements {
                if *place > debut {
                    entourer(debut, *place, &self.pages.bords(page));
                }
                (debut, page) = (*place, Some(suivante.as_str()));
            }
            entourer(debut, redaction.place(), &self.pages.bords(page));
        }
        bords.poser(redaction)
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
                    nom @ ("p" | "h") => {
                        if ouverts.is_empty() {
                            garde = self.noter_la_page("paragraph", &balise, redaction);
                        }
                        ouverts.push(Paragraphe {
                            titre: (nom == "h").then(|| balise.nombre("outline-level").unwrap_or(1)),
                            ..Paragraphe::default()
                        });
                    }
                    "style" | "drawing-page-properties" => garde = self.pages.noter(&balise),
                    nom @ ("header-decl" | "footer-decl") => {
                        let pied = nom == "footer-decl";
                        let nom = balise.attribut("name").unwrap_or_default();
                        let texte = lecteur.texte()?;
                        garde = 64 + nom.len() + texte.len();
                        self.pages.declarer(pied, nom, texte.trim().to_owned());
                    }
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
                    "table" => {
                        garde = self.noter_la_page("table", &balise, redaction);
                        redaction.ouvrir_tableau();
                    }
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
                        let siens = self.pages.de_la_diapositive(&balise);
                        let avant = std::mem::take(&mut self.page);
                        let corps = self.a_part(lecteur)?;
                        let page = std::mem::replace(&mut self.page, avant);
                        self.diapositives += 1;
                        let debut = redaction.place();
                        redaction.diapositive(self.diapositives, false, &Page { corps, ..page })?;
                        garde = 64 + siens.iter().map(|(_, texte)| 32 + texte.len()).sum::<usize>();
                        self.bords_des_diapositives.push((debut, redaction.place(), siens));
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
