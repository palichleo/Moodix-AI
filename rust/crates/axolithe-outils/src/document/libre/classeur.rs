//! Un classeur de LibreOffice (`.ods`). Ses cellules et ses lignes répétées ne sont écrites qu'une fois, avec leur
//! nombre : une feuille vide en a un million.

use super::recit::Recit;
use crate::document::Refus;
use crate::document::bords::Bords;
use crate::document::excel::arrondi;
use crate::document::feuille::{Feuille, Formules, MAX_COLONNES, classeur, lettres};
use crate::document::redaction::MAX_TEXTE;
use crate::document::xml::{Balise, Evenement, Lecteur};

/// Des cellules voisines de même contenu.
struct Suite {
    premiere: u32,
    nombre: u32,
    /// Rien quand le classeur n'a pas gardé le résultat de la formule.
    valeur: Option<String>,
    formule: Option<String>,
}

/// Ce que la balise d'une cellule dit de sa valeur ; rien : le texte qu'elle contient.
fn valeur(balise: &Balise<'_>) -> Option<String> {
    let nombre = || balise.nombre::<f64>("value");
    match balise.attribut("value-type")?.as_str() {
        "float" => nombre().map(arrondi),
        "percentage" => nombre().map(|nombre| format!("{}%", arrondi(nombre * 100.0))),
        "currency" => nombre().map(|nombre| {
            let monnaie = balise.attribut("currency").unwrap_or_default();
            format!("{} {monnaie}", arrondi(nombre)).trim_end().to_owned()
        }),
        "date" => balise.attribut("date-value").map(|date| date.replace('T', " ")),
        "boolean" => balise.attribut("boolean-value").map(|valeur| valeur.to_uppercase()),
        _ => None,
    }
}

/// Une formule écrite comme dans la barre de formule : `of:=SUM([.A1:.A3])` devient `SUM(A1:A3)`.
fn formule(brute: &str) -> String {
    let nue = brute.split_once('=').map_or(brute, |(_, formule)| formule);
    nue.replace("[.", "").replace(":.", ":").replace(['[', ']'], "")
}

/// Une ligne lue : ses cellules, et ses commentaires avec leur colonne.
#[derive(Default)]
struct Ligne {
    suites: Vec<Suite>,
    commentaires: Vec<(u32, String)>,
}

/// La ligne ouverte, lue jusqu'à sa fin.
fn ligne(lecteur: &mut Lecteur<'_>, recit: &mut Recit) -> Result<Ligne, Refus> {
    let fond = lecteur.profondeur();
    let mut ligne = Ligne::default();
    let mut colonne = 1u32;
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) if matches!(balise.nom(), "table-cell" | "covered-table-cell") => {
                let nombre = balise.nombre("number-columns-repeated").unwrap_or(1u32).max(1);
                let dite = valeur(&balise);
                let est_un_texte = balise.attribut("value-type").as_deref() == Some("string");
                let formule = balise.attribut("formula").map(|brute| formule(&brute));
                let contenu = recit.a_part(lecteur)?;
                ligne
                    .commentaires
                    .extend(recit.commentaires.drain(..).map(|(_, texte)| (colonne, texte)));
                let valeur = dite.or(Some(contenu).filter(|contenu| !contenu.is_empty() || est_un_texte));
                if colonne <= MAX_COLONNES && (valeur.as_ref().is_some_and(|v| !v.is_empty()) || formule.is_some()) {
                    let texte = |texte: &Option<String>| texte.as_ref().map_or(0, String::len);
                    lecteur.garder(texte(&valeur) + texte(&formule))?;
                    ligne.suites.push(Suite {
                        premiere: colonne,
                        nombre: nombre.min(MAX_COLONNES + 1 - colonne),
                        valeur,
                        formule,
                    });
                }
                colonne = colonne.saturating_add(nombre);
            }
            Evenement::Fin(fin) if fin.reste < fond => return Ok(ligne),
            Evenement::Bout => return Ok(ligne),
            Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

/// Pose une ligne ; la feuille pleine, seulement ses bords, qui disent encore sa taille. `redite` : la ligne répète celle
/// du dessus. Les formules au résultat vide n'y sont pas redites : rien n'arrêterait un milliard de lignes invisibles.
fn poser(feuille: &mut Feuille, formules: &Formules, ligne: u32, suites: &[Suite], redite: bool) {
    let muette = |suite: &&Suite| redite && suite.valeur.as_deref() == Some("");
    for suite in suites.iter().filter(|suite| !muette(suite)) {
        let derniere = suite.premiere + suite.nombre - 1;
        let mut colonne = suite.premiere;
        while colonne <= derniere {
            feuille.poser(
                formules,
                ligne,
                colonne,
                suite.valeur.as_deref(),
                suite.formule.as_deref(),
            );
            colonne = if feuille.est_pleine() && colonne < derniere {
                derniere
            } else {
                colonne + 1
            };
        }
    }
}

pub(super) fn lire(lecteur: &mut Lecteur<'_>, mut recit: Recit) -> Result<String, Refus> {
    let formules = Formules::new();
    let mut bords = Bords::default();
    let mut feuilles: Vec<Feuille> = Vec::new();
    let mut ouverte: Option<Feuille> = None;
    let mut reste = MAX_TEXTE;
    let mut rang = 1u32;
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) => match balise.nom() {
                "table" => {
                    let nom = balise.attribut("name").unwrap_or_default();
                    let style = balise.attribut("style-name").unwrap_or_default();
                    lecteur.garder(size_of::<Feuille>() + nom.len())?;
                    let mut feuille = Feuille::new(nom, false, reste);
                    for (pied, texte) in recit.pages.bords(recit.pages.commence("table", &style)) {
                        let liste = if pied { &mut feuille.apres } else { &mut feuille.avant };
                        liste.extend(bords.ligne(pied, &texte));
                    }
                    ouverte = Some(feuille);
                    rang = 1;
                }
                "table-row" => {
                    let nombre = balise.nombre("number-rows-repeated").unwrap_or(1u32).max(1);
                    let Ligne { suites, commentaires } = ligne(lecteur, &mut recit)?;
                    if let Some(feuille) = &mut ouverte {
                        for (colonne, texte) in commentaires {
                            feuille.commenter(format!("{}{rang}", lettres(colonne)), texte);
                        }
                        let derniere = rang.saturating_add(nombre - 1);
                        let mut numero = rang;
                        // Une ligne où rien ne se voit n'est posée qu'une fois.
                        let visible = suites.iter().any(|suite| suite.valeur.as_deref() != Some(""));
                        while !suites.is_empty() && numero <= derniere && (visible || numero == rang) {
                            poser(feuille, &formules, numero, &suites, numero > rang);
                            numero = if feuille.est_pleine() && numero < derniere {
                                derniere
                            } else {
                                numero.saturating_add(1)
                            };
                            if numero == u32::MAX {
                                break;
                            }
                        }
                    }
                    rang = rang.saturating_add(nombre);
                }
                "tracked-changes" | "shapes" | "forms" => lecteur.passer()?,
                "style" => {
                    let poids = recit.pages.noter(&balise);
                    lecteur.garder(poids)?;
                }
                _ => {}
            },
            Evenement::Fin(fin) if fin.nom() == "table" => {
                if let Some(feuille) = ouverte.take() {
                    reste -= feuille.prise();
                    feuilles.push(feuille);
                }
            }
            Evenement::Bout => return Ok(classeur(&feuilles, &[])),
            Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}
