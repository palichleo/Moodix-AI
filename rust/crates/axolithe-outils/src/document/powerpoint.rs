//! Une présentation PowerPoint (`.pptx`) : ses diapositives dans l'ordre où elles passent, chacune avec son titre, son
//! texte, ses tableaux, puis les notes de l'orateur et les commentaires.

use super::Refus;
use super::archive::Archive;
use super::redaction::{Bloc, Page, Redaction};
use super::xml::{Evenement, Lecteur, vrai};

/// Ce qu'une forme de la diapositive contient.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Forme {
    Titre,
    /// Une liste à puces de la mise en page.
    Corps,
    Libre,
    /// Un numéro de page, une date, un pied de page.
    Ignoree,
}

impl Forme {
    /// D'après l'emplacement de la mise en page qu'elle remplit. D'une page de notes, seules les notes comptent.
    fn de(genre: Option<&str>, notes: bool) -> Self {
        match genre {
            Some("body") if notes => Forme::Libre,
            _ if notes => Forme::Ignoree,
            Some("title" | "ctrTitle") => Forme::Titre,
            Some("sldNum" | "dt" | "ftr" | "hdr") => Forme::Ignoree,
            Some("subTitle") => Forme::Libre,
            Some(_) | None => Forme::Corps,
        }
    }
}

/// Le titre et le texte d'une diapositive, ou les notes d'une page de notes ; et si elle est cachée.
fn page(lecteur: &mut Lecteur<'_>, notes: bool) -> Result<(String, String, bool), Refus> {
    let ordinaire = if notes { Forme::Ignoree } else { Forme::Libre };
    let mut redaction = Redaction::default();
    let (mut titre, mut cachee) = (String::new(), false);
    let mut forme = ordinaire;
    let (mut texte, mut niveau) = (String::new(), 0);
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) => match balise.nom() {
                "sld" => cachee = balise.attribut("show").is_some_and(|montree| !vrai(&montree)),
                "sp" | "graphicFrame" => forme = ordinaire,
                "ph" => forme = Forme::de(balise.attribut("type").as_deref(), notes),
                "pic" if !notes => {
                    let mut dite = String::new();
                    lecteur.enfants(|_, balise| {
                        if balise.nom() == "cNvPr" {
                            dite = balise.attribut("descr").unwrap_or_default();
                        }
                    })?;
                    let dite = if dite.trim().is_empty() {
                        "[Image]".to_owned()
                    } else {
                        format!("[Image: {}]", dite.trim())
                    };
                    redaction.bloc(&Bloc::Paragraphe, &dite)?;
                }
                "chart" => redaction.bloc(&Bloc::Paragraphe, "[Chart, not shown]")?,
                "p" => {
                    texte.clear();
                    niveau = 0;
                }
                "pPr" => niveau = balise.nombre("lvl").unwrap_or(0),
                "t" => {
                    let morceau = lecteur.texte()?;
                    lecteur.garder(morceau.len())?;
                    texte.push_str(&morceau);
                }
                "br" => texte.push('\n'),
                "tbl" => redaction.ouvrir_tableau(),
                "tr" => redaction.ouvrir_ligne()?,
                "tc" => redaction.ouvrir_cellule(),
                // Le repli redit, pour les vieux PowerPoint, ce qui précède.
                "Fallback" => lecteur.passer()?,
                _ => {}
            },
            Evenement::Fin(fin) => match fin.nom() {
                "p" => match forme {
                    Forme::Titre => {
                        let morceau = texte.split_whitespace().collect::<Vec<_>>().join(" ");
                        if !titre.is_empty() && !morceau.is_empty() {
                            titre.push(' ');
                        }
                        titre.push_str(&morceau);
                    }
                    Forme::Corps => redaction.bloc(&Bloc::Element(niveau, "-".into()), &texte)?,
                    Forme::Libre => redaction.bloc(&Bloc::Paragraphe, &texte)?,
                    Forme::Ignoree => {}
                },
                "tc" => redaction.fermer_cellule()?,
                "tbl" => redaction.fermer_tableau()?,
                _ => {}
            },
            Evenement::Bout => return Ok((titre, redaction.finir(&[]), cachee)),
            Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

/// Les textes d'une partie annexe (un schéma SmartArt, des commentaires), un par ligne.
fn textes(archive: &mut Archive, partie: &str, avant: &str, redaction: &mut Redaction) -> Result<(), Refus> {
    let Some(mut lecteur) = archive.xml(partie)? else {
        return Ok(());
    };
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) if matches!(balise.nom(), "t" | "text") => {
                let texte = lecteur.texte()?;
                if !texte.trim().is_empty() {
                    redaction.bloc(&Bloc::Paragraphe, &format!("{avant}{}", texte.trim()))?;
                }
            }
            Evenement::Bout => return Ok(()),
            Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

/// Les relations qui mènent aux diapositives, dans l'ordre où elles passent.
fn ordre(archive: &mut Archive, principale: &str) -> Result<Vec<String>, Refus> {
    let mut ordre = Vec::new();
    let mut lecteur = archive.xml_exige(principale)?;
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) if balise.nom() == "sldId" => {
                if let Some(relation) = balise.relation() {
                    lecteur.garder(64 + relation.len())?;
                    ordre.push(relation);
                }
            }
            Evenement::Bout => return Ok(ordre),
            Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

pub(super) fn lire(archive: &mut Archive) -> Result<String, Refus> {
    let principale = archive
        .principale()?
        .ok_or_else(|| Refus::Abime("its presentation is missing".into()))?;
    let ordre = ordre(archive, &principale)?;
    let relations = archive.parties(&principale)?;
    let mut redaction = Redaction::default();
    let s = if ordre.len() == 1 { "" } else { "s" };
    redaction.redige(&format!("Presentation with {} slide{s}.", ordre.len()))?;
    for (rang, id) in ordre.iter().enumerate() {
        let Some(relation) = relations.get(id).filter(|relation| !relation.dehors) else {
            return Err(Refus::Abime(format!("slide {} is missing", rang + 1)));
        };
        let (titre, mut corps, cachee) = page(&mut archive.xml_exige(&relation.cible)?, false)?;
        let mut notes = String::new();
        let mut annexes = Redaction::default();
        for liee in archive.relations(&relation.cible)? {
            match liee.nature.as_str() {
                _ if liee.dehors => {}
                "notesSlide" => {
                    if let Some(mut lecteur) = archive.xml(&liee.cible)? {
                        notes = page(&mut lecteur, true)?.1;
                    }
                }
                "diagramData" => textes(archive, &liee.cible, "- ", &mut annexes)?,
                "comments" => textes(archive, &liee.cible, "[comment] ", &mut annexes)?,
                _ => {}
            }
        }
        let annexes = annexes.finir(&[]);
        if !annexes.is_empty() {
            corps = format!("{corps}\n{annexes}").trim_start().to_owned();
        }
        redaction.diapositive(rang + 1, cachee, &Page { titre, corps, notes })?;
    }
    Ok(redaction.finir(&[]))
}
