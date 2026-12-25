//! Un document Word (`.docx`) : ses titres, ses listes avec leurs vrais numéros, ses tableaux, ses notes, et les en-têtes et
//! pieds de page que Word montre, une fois chacun, autour du texte de leur section (`bords`).
//!
//! Le texte rendu est celui que l'utilisateur voit. Ce que le suivi des modifications a retiré n'y est pas (le modèle
//! citerait une clause supprimée), le texte masqué non plus ; leur présence est dite en tête. Les commentaires, eux,
//! sont montrés : une marque à leur place, leur texte et leur auteur à la fin.

mod bords;
mod numeros;
mod styles;

use std::collections::HashMap;

use super::Refus;
use super::archive::{Archive, Relation, nommee};
use super::redaction::{Bloc, Redaction, suivi};
use super::xml::{Evenement, Lecteur};
use bords::Section;
use numeros::Numeros;
use styles::Styles;

/// Un numéro de liste tel qu'un paragraphe ou un style le demande : la liste, et le niveau.
type Liste = (Option<String>, Option<usize>);

#[derive(Default)]
struct Paragraphe {
    texte: String,
    style: Option<String>,
    liste: Liste,
    niveau: Option<usize>,
    /// Le lien ouvert : où son texte commence, et son adresse.
    lien: Option<(usize, String)>,
    /// La section qui finit avec lui.
    section: Option<Section>,
}

/// Ce qui est appelé depuis le texte et rendu à la fin.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Appel {
    Note,
    NoteDeFin,
    Commentaire,
}

#[derive(Default)]
struct Recit {
    styles: Styles,
    numeros: Numeros,
    liens: HashMap<String, Relation>,
    appels: Vec<(Appel, String)>,
    /// Combien de notes, et de commentaires, sont déjà appelés.
    notes: usize,
    commentaires: usize,
    supprimes: usize,
    ajoutes: usize,
    masque: bool,
    /// Les sections finies, chacune avec l'endroit du texte où elle finit.
    sections: Vec<(usize, Section)>,
}

impl Recit {
    /// La marque d'un appel : numérotée dans l'ordre du texte, les notes de fin à la suite des autres.
    fn marque(&mut self, appel: Appel, id: String) -> String {
        self.appels.push((appel, id));
        let (nom, rang) = match appel {
            Appel::Note | Appel::NoteDeFin => ("note", &mut self.notes),
            Appel::Commentaire => ("comment", &mut self.commentaires),
        };
        *rang += 1;
        format!("{nom} {rang}")
    }

    /// Un paragraphe fini : un titre, un élément de liste, ou du texte.
    fn finir(&mut self, paragraphe: &Paragraphe, redaction: &mut Redaction) -> Result<(), Refus> {
        let style = self.styles.trouver(paragraphe.style.as_deref());
        let niveau = paragraphe
            .niveau
            .or(style.niveau)
            .filter(|niveau| (1..=9).contains(niveau));
        let numero = paragraphe.liste.0.clone().or(style.liste.0);
        let marque = if paragraphe.texte.trim().is_empty() {
            None
        } else {
            let retrait = paragraphe.liste.1.or(style.liste.1);
            numero.and_then(|numero| self.numeros.suivant(&numero, retrait, &style.lignee))
        };
        let bloc = match (niveau, marque) {
            (Some(niveau), marque) => {
                let marque = marque.map_or(String::new(), |(_, marque)| marque);
                Bloc::Titre(niveau, if marque == "-" { String::new() } else { marque })
            }
            (None, Some((_, marque))) if marque.is_empty() => Bloc::Paragraphe,
            (None, Some((retrait, marque))) => Bloc::Element(retrait, marque),
            (None, None) => Bloc::Paragraphe,
        };
        redaction.bloc(&bloc, &paragraphe.texte)
    }

    /// Lit la suite du texte jusqu'à la fin de la balise ouverte (ou de la partie, quand rien n'est ouvert).
    fn lire(&mut self, lecteur: &mut Lecteur<'_>, redaction: &mut Redaction) -> Result<(), Refus> {
        let fond = lecteur.profondeur();
        // Une zone de texte met des paragraphes dans un paragraphe.
        let mut ouverts: Vec<Paragraphe> = Vec::new();
        let mut masque = false;
        let mut image_dite = false;
        loop {
            let mut ajout: Option<String> = None;
            match lecteur.suivant()? {
                Evenement::Debut(balise) => match balise.nom() {
                    "p" => ouverts.push(Paragraphe::default()),
                    "pPr" => {
                        let mut lu = Paragraphe::default();
                        lecteur.enfants(|dans, balise| match (dans, balise.nom()) {
                            ([], "sectPr") => lu.section = Some(Section::default()),
                            ([section], _) if section == "sectPr" => {
                                lu.section.get_or_insert_default().noter(balise);
                            }
                            ([], "pStyle") => lu.style = balise.attribut("val"),
                            ([], "outlineLvl") => lu.niveau = balise.nombre("val").map(|n: usize| n.saturating_add(1)),
                            ([liste], "numId") if liste == "numPr" => lu.liste.0 = balise.attribut("val"),
                            ([liste], "ilvl") if liste == "numPr" => lu.liste.1 = balise.nombre("val"),
                            _ => {}
                        })?;
                        lecteur.garder(lu.section.as_ref().map_or(0, Section::poids))?;
                        if let Some(paragraphe) = ouverts.last_mut() {
                            lu.texte = std::mem::take(&mut paragraphe.texte);
                            *paragraphe = lu;
                        }
                    }
                    "r" => masque = false,
                    "rPr" => lecteur.enfants(|dans, balise| {
                        masque |= dans.is_empty() && balise.nom() == "vanish" && balise.allume();
                    })?,
                    "t" => ajout = Some(lecteur.texte()?),
                    "tab" => ajout = Some("\t".into()),
                    "br" if balise.attribut("type").as_deref() == Some("page") => {}
                    "br" | "cr" => ajout = Some("\n".into()),
                    "noBreakHyphen" => ajout = Some("-".into()),
                    "docPr" => {
                        let dite = balise.attribut("descr").filter(|texte| !texte.trim().is_empty());
                        image_dite = dite.is_some();
                        ajout = dite.map(|texte| format!("[Image: {}]", texte.trim()));
                    }
                    "blip" | "imagedata" if !std::mem::take(&mut image_dite) => ajout = Some("[Image]".into()),
                    "footnoteReference" | "endnoteReference" | "commentReference" => {
                        let appel = match balise.nom() {
                            "footnoteReference" => Appel::Note,
                            "endnoteReference" => Appel::NoteDeFin,
                            _ => Appel::Commentaire,
                        };
                        let id = balise.attribut("id").unwrap_or_default();
                        lecteur.garder(64 + id.len())?;
                        ajout = Some(format!("[{}]", self.marque(appel, id)));
                    }
                    "hyperlink" => {
                        let cible = balise.relation().and_then(|id| self.liens.get(&id));
                        if let (Some(paragraphe), Some(cible)) = (ouverts.last_mut(), cible.filter(|c| c.dehors)) {
                            paragraphe.lien = Some((paragraphe.texte.len(), cible.cible.clone()));
                        }
                    }
                    "ins" => self.ajoutes += 1,
                    "del" => {
                        self.supprimes += 1;
                        lecteur.passer()?;
                    }
                    // Un passage déplacé est lu là où il est arrivé. Le repli redit, pour les vieux Word, ce qui précède.
                    "moveFrom" | "Fallback" | "tblPr" | "trPr" => lecteur.passer()?,
                    "sectPr" => {
                        let mut section = Section::default();
                        lecteur.enfants(|dans, balise| {
                            if dans.is_empty() {
                                section.noter(balise);
                            }
                        })?;
                        lecteur.garder(section.poids())?;
                        self.sections.push((redaction.place(), section));
                    }
                    "tbl" => redaction.ouvrir_tableau(),
                    "tr" => redaction.ouvrir_ligne()?,
                    "tc" => redaction.ouvrir_cellule(),
                    "tcPr" => lecteur.enfants(|dans, balise| {
                        if dans.is_empty() && balise.nom() == "gridSpan" {
                            redaction.etendre(balise.nombre("val").unwrap_or(1));
                        }
                    })?,
                    _ => {}
                },
                Evenement::Fin(fin) if fin.reste < fond => return Ok(()),
                Evenement::Fin(fin) => match fin.nom() {
                    "p" => {
                        if let Some(mut paragraphe) = ouverts.pop() {
                            self.finir(&paragraphe, redaction)?;
                            if let Some(section) = paragraphe.section.take() {
                                self.sections.push((redaction.place(), section));
                            }
                        }
                    }
                    "r" => masque = false,
                    "hyperlink" => {
                        if let Some(paragraphe) = ouverts.last_mut()
                            && let Some((debut, cible)) = paragraphe.lien.take()
                        {
                            let texte = paragraphe.texte.split_off(debut);
                            let nue = cible.trim_start_matches("mailto:").trim_end_matches('/');
                            if texte.trim().is_empty() || texte.contains(nue) {
                                paragraphe.texte.push_str(&texte);
                            } else {
                                lecteur.garder(cible.len())?;
                                paragraphe.texte.push_str(&format!("[{texte}]({cible})"));
                            }
                        }
                    }
                    "tc" => redaction.fermer_cellule()?,
                    "tbl" => redaction.fermer_tableau()?,
                    _ => {}
                },
                Evenement::Bout => return Ok(()),
                Evenement::Texte(_) | Evenement::Autre => {}
            }
            if let Some(ajout) = ajout
                && let Some(paragraphe) = ouverts.last_mut()
            {
                if masque {
                    self.masque |= !ajout.trim().is_empty();
                } else {
                    lecteur.garder(ajout.len())?;
                    paragraphe.texte.push_str(&ajout);
                }
            }
        }
    }

    /// Les textes appelés d'une partie (`footnotes.xml`, `comments.xml`), par identifiant.
    fn appeles(&mut self, archive: &mut Archive, partie: &str) -> Result<HashMap<String, String>, Refus> {
        let mut textes = HashMap::new();
        let Some(mut lecteur) = archive.xml(partie)? else {
            return Ok(textes);
        };
        loop {
            match lecteur.suivant()? {
                Evenement::Debut(balise) if matches!(balise.nom(), "footnote" | "endnote" | "comment") => {
                    let id = balise.attribut("id").unwrap_or_default();
                    let auteur = balise.attribut("author").filter(|auteur| !auteur.trim().is_empty());
                    let mut redaction = Redaction::default();
                    self.lire(&mut lecteur, &mut redaction)?;
                    let texte = redaction.finir(&[]);
                    lecteur.garder(64 + id.len() + texte.len())?;
                    textes.insert(
                        id,
                        auteur.map_or(texte.clone(), |auteur| format!("{}: {texte}", auteur.trim())),
                    );
                }
                Evenement::Bout => return Ok(textes),
                Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
            }
        }
    }
}

pub(super) fn lire(archive: &mut Archive) -> Result<String, Refus> {
    let principale = archive
        .principale()?
        .ok_or_else(|| Refus::Abime("its text is missing".into()))?;
    let relations = archive.parties(&principale)?;
    let nommee = |nature: &str| nommee(&relations, nature);
    let parties = [
        (Appel::Note, nommee("footnotes")),
        (Appel::NoteDeFin, nommee("endnotes")),
        (Appel::Commentaire, nommee("comments")),
    ];
    let mut recit = Recit {
        styles: Styles::lire(archive, &nommee("styles"))?,
        numeros: Numeros::lire(archive, &nommee("numbering"))?,
        liens: relations.clone(),
        ..Recit::default()
    };
    let mut redaction = Redaction::default();
    recit.lire(&mut archive.xml_exige(&principale)?, &mut redaction)?;
    recit.mettre_les_bords(archive, &relations, &mut redaction)?;

    let mut textes = HashMap::new();
    for (appel, partie) in parties {
        if recit.appels.iter().any(|(autre, _)| *autre == appel) {
            // Les liens d'une note sont ceux de sa propre partie.
            recit.liens = archive.parties(&partie)?;
            textes.insert(appel, recit.appeles(archive, &partie)?);
        }
    }
    let (mut notes, mut commentaires) = (Vec::new(), Vec::new());
    for (appel, id) in &recit.appels {
        let texte = textes
            .get(appel)
            .and_then(|textes| textes.get(id))
            .map_or("", String::as_str);
        let (liste, nom) = match appel {
            Appel::Note | Appel::NoteDeFin => (&mut notes, "note"),
            Appel::Commentaire => (&mut commentaires, "comment"),
        };
        liste.push((format!("{nom} {}", liste.len() + 1), texte));
    }
    redaction.remarques("Notes", &notes)?;
    redaction.remarques("Comments", &commentaires)?;

    let mut avis: Vec<String> = suivi(recit.supprimes, recit.ajoutes).into_iter().collect();
    if recit.masque {
        avis.push("Hidden text is left out.".into());
    }
    Ok(redaction.finir(&avis))
}
