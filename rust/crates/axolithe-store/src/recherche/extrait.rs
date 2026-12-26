//! Le bout d'un message où sont les mots cherchés, en morceaux : un texte, et s'il est l'un de ces mots. La page les met en clair
//! sans rien chercher elle-même.

use std::collections::HashSet;

use unicode_normalization::char::is_combining_mark;

use super::mots::{plat, repond};

pub type Morceau = (String, bool);

/// Ce qui se montre d'un message, en lettres, et ce qui en précède le premier mot trouvé.
const LARGEUR: usize = 160;
const AVANT: usize = 40;

/// Un mot trouvé : sa place dans le texte, en octets, et lequel des mots cherchés il est.
struct Trouve {
    debut: usize,
    fin: usize,
    lequel: String,
}

fn trouves(texte: &str, cherches: &[String]) -> Vec<Trouve> {
    let mut trouves = Vec::new();
    let mut debut = None;
    for (ici, lettre) in texte.char_indices().chain([(texte.len(), ' ')]) {
        let dedans = lettre.is_alphanumeric() || (debut.is_some() && is_combining_mark(lettre));
        match (debut, dedans) {
            (None, true) => debut = Some(ici),
            (Some(depuis), false) => {
                debut = None;
                let mot = plat(&texte[depuis..ici]);
                if repond(&mot, cherches) {
                    trouves.push(Trouve {
                        debut: depuis,
                        fin: ici,
                        lequel: mot,
                    });
                }
            }
            (None, false) | (Some(_), true) => {}
        }
    }
    trouves
}

/// L'octet où finissent `combien` lettres de `texte` à partir de `depuis`.
fn apres(texte: &str, depuis: usize, combien: usize) -> usize {
    texte[depuis..]
        .char_indices()
        .nth(combien)
        .map_or(texte.len(), |(octet, _)| depuis + octet)
}

/// Le début du mot le plus à gauche dans les `combien` lettres d'avant `depuis`.
fn avant(texte: &str, depuis: usize, combien: usize) -> usize {
    let lettres = texte[..depuis].char_indices().rev().take(combien);
    let debut = lettres.last().map_or(depuis, |(octet, _)| octet);
    if debut == 0 {
        return 0;
    }
    texte[debut..depuis]
        .char_indices()
        .find(|(_, lettre)| lettre.is_whitespace())
        .map_or(debut, |(octet, espace)| debut + octet + espace.len_utf8())
}

/// L'endroit de `texte` qui réunit le plus de mots cherchés, et combien ; rien quand aucun n'y est.
pub fn extrait(texte: &str, cherches: &[String]) -> Option<(usize, Vec<Morceau>)> {
    let trouves = trouves(texte, cherches);
    let mut meilleur: Option<(usize, usize)> = None;
    for (rang, premier) in trouves.iter().enumerate() {
        let limite = apres(texte, premier.debut, LARGEUR - AVANT);
        let reunis: HashSet<&str> = trouves[rang..]
            .iter()
            .take_while(|trouve| trouve.fin <= limite)
            .map(|trouve| trouve.lequel.as_str())
            .collect();
        if meilleur.is_none_or(|(combien, _)| reunis.len() > combien) {
            meilleur = Some((reunis.len(), rang));
        }
    }
    let (combien, rang) = meilleur?;
    let premier = &trouves[rang];
    let debut = avant(texte, premier.debut, AVANT);
    let fin = apres(texte, debut, LARGEUR).max(premier.fin);
    let mut morceaux: Vec<Morceau> = Vec::new();
    let mut ici = debut;
    for trouve in trouves
        .iter()
        .filter(|trouve| trouve.debut >= debut && trouve.fin <= fin)
    {
        morceaux.push((sur_une_ligne(&texte[ici..trouve.debut]), false));
        morceaux.push((texte[trouve.debut..trouve.fin].to_string(), true));
        ici = trouve.fin;
    }
    let reste = sur_une_ligne(&texte[ici..fin]);
    morceaux.push(if fin < texte.len() {
        (format!("{}…", reste.trim_end()), false)
    } else {
        (reste.trim_end().to_string(), false)
    });
    if let Some((texte, _)) = morceaux.first_mut() {
        *texte = format!("{}{}", if debut > 0 { "… " } else { "" }, texte.trim_start());
    }
    morceaux.retain(|(texte, _)| !texte.is_empty());
    Some((combien, morceaux))
}

/// Les blancs qui se suivent, lignes comprises, réduits à un espace ; ceux des bords aussi, qui séparent de ce qui les entoure.
fn sur_une_ligne(texte: &str) -> String {
    let mut sortie = String::with_capacity(texte.len());
    for lettre in texte.chars() {
        if !lettre.is_whitespace() {
            sortie.push(lettre);
        } else if !sortie.ends_with(' ') {
            sortie.push(' ');
        }
    }
    sortie
}
