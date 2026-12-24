//! Les numéros que Word écrit lui-même devant ses titres et ses listes. Ils ne sont nulle part dans le texte : sans eux,
//! « l'article 4.2 » d'un contrat ne se trouve pas.

use std::collections::HashMap;

use crate::document::Refus;
use crate::document::archive::Archive;
use crate::document::xml::Evenement;

const NIVEAUX: usize = 9;

#[derive(Clone, Default)]
struct Niveau {
    /// `decimal`, `lowerLetter`, `bullet`…
    genre: String,
    /// Le modèle du numéro (`%1.%2.`).
    modele: String,
    debut: u32,
    /// Le style de paragraphe qui prend ce niveau.
    style: Option<String>,
}

#[derive(Default)]
struct Liste {
    /// Le modèle de liste qu'elle suit : deux listes du même modèle comptent ensemble.
    modele: String,
    /// Les niveaux qu'elle fait repartir, et d'où.
    reprises: HashMap<usize, u32>,
    commencee: bool,
}

#[derive(Default)]
pub(super) struct Numeros {
    modeles: HashMap<String, [Niveau; NIVEAUX]>,
    listes: HashMap<String, Liste>,
    comptes: HashMap<String, [Option<u32>; NIVEAUX]>,
}

impl Numeros {
    pub(super) fn lire(archive: &mut Archive, partie: &str) -> Result<Self, Refus> {
        let mut numeros = Self::default();
        let Some(mut lecteur) = archive.xml(partie)? else {
            return Ok(numeros);
        };
        loop {
            match lecteur.suivant()? {
                Evenement::Debut(balise) if balise.nom() == "abstractNum" => {
                    let id = balise.attribut("abstractNumId").unwrap_or_default();
                    let mut niveaux: [Niveau; NIVEAUX] = Default::default();
                    let mut rang = 0;
                    lecteur.enfants(|dans, balise| match (dans, balise.nom()) {
                        ([], "lvl") => rang = balise.nombre("ilvl").unwrap_or(0),
                        ([lvl], nom) if lvl == "lvl" => {
                            let Some(niveau) = niveaux.get_mut(rang) else { return };
                            match nom {
                                "start" => niveau.debut = balise.nombre("val").unwrap_or(1),
                                "numFmt" => niveau.genre = balise.attribut("val").unwrap_or_default(),
                                "lvlText" => niveau.modele = balise.attribut("val").unwrap_or_default(),
                                "pStyle" => niveau.style = balise.attribut("val"),
                                _ => {}
                            }
                        }
                        _ => {}
                    })?;
                    let noms = niveaux
                        .iter()
                        .map(|n| n.genre.len() + n.modele.len() + n.style.as_ref().map_or(0, String::len));
                    lecteur.garder(size_of_val(&niveaux) + id.len() + noms.sum::<usize>())?;
                    numeros.modeles.insert(id, niveaux);
                }
                Evenement::Debut(balise) if balise.nom() == "num" => {
                    let id = balise.attribut("numId").unwrap_or_default();
                    let mut liste = Liste::default();
                    let mut rang = 0;
                    lecteur.enfants(|dans, balise| match (dans, balise.nom()) {
                        ([], "abstractNumId") => liste.modele = balise.attribut("val").unwrap_or_default(),
                        ([], "lvlOverride") => rang = balise.nombre("ilvl").unwrap_or(0),
                        ([_], "startOverride") if rang < NIVEAUX => {
                            liste.reprises.insert(rang, balise.nombre("val").unwrap_or(1));
                        }
                        _ => {}
                    })?;
                    lecteur.garder(256 + id.len() + liste.modele.len())?;
                    numeros.listes.insert(id, liste);
                }
                Evenement::Bout => return Ok(numeros),
                Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
            }
        }
    }

    /// Le retrait et la marque du paragraphe suivant de la liste `numero` ; rien quand il n'est dans aucune liste. Le
    /// niveau que le paragraphe ne dit pas est celui de son style.
    pub(super) fn suivant(
        &mut self,
        numero: &str,
        niveau: Option<usize>,
        styles: &[String],
    ) -> Option<(usize, String)> {
        let liste = self.listes.get_mut(numero)?;
        let niveaux = self.modeles.get(&liste.modele)?;
        let rang = niveau
            .or_else(|| {
                // Son propre style d'abord, puis ceux qu'il prolonge.
                styles
                    .iter()
                    .find_map(|style| niveaux.iter().position(|niveau| niveau.style.as_ref() == Some(style)))
            })
            .unwrap_or(0)
            .min(NIVEAUX - 1);
        let comptes = self.comptes.entry(liste.modele.clone()).or_default();
        if !liste.commencee {
            liste.commencee = true;
            for (rang, debut) in &liste.reprises {
                if let Some(compte) = comptes.get_mut(*rang) {
                    *compte = debut.checked_sub(1);
                }
            }
        }
        comptes[rang] = Some(comptes[rang].map_or(niveaux[rang].debut, |compte| compte.saturating_add(1)));
        // Un nouveau titre fait repartir ceux qu'il contient.
        comptes[rang + 1..].fill(None);
        let marque = match niveaux[rang].genre.as_str() {
            "bullet" => "-".into(),
            "none" => String::new(),
            _ => {
                let mut marque = niveaux[rang].modele.clone();
                for (autre, niveau) in niveaux.iter().enumerate().take(rang + 1) {
                    let compte = comptes[autre].unwrap_or(niveau.debut);
                    marque = marque.replace(&format!("%{}", autre + 1), &ecrire(compte, &niveau.genre));
                }
                marque.trim().to_owned()
            }
        };
        Some((rang, marque))
    }
}

/// Un compte écrit comme son niveau le veut.
fn ecrire(compte: u32, genre: &str) -> String {
    match genre {
        "lowerLetter" => lettre(compte).to_lowercase(),
        "upperLetter" => lettre(compte),
        "lowerRoman" => romain(compte).to_lowercase(),
        "upperRoman" => romain(compte),
        "decimalZero" => format!("{compte:02}"),
        "bullet" | "none" => String::new(),
        _ => compte.to_string(),
    }
}

/// A à Z, puis AA, BB, comme Word.
fn lettre(compte: u32) -> String {
    let Some(rang) = compte.checked_sub(1).filter(|rang| *rang < 26 * 20) else {
        return compte.to_string();
    };
    char::from(b'A' + (rang % 26) as u8)
        .to_string()
        .repeat((rang / 26 + 1) as usize)
}

fn romain(mut compte: u32) -> String {
    if compte == 0 || compte >= 4000 {
        return compte.to_string();
    }
    let mut ecrit = String::new();
    for (valeur, signe) in [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ] {
        while compte >= valeur {
            ecrit.push_str(signe);
            compte -= valeur;
        }
    }
    ecrit
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_lettres_et_les_chiffres_romains_sont_ceux_de_word() {
        assert_eq!([1, 26, 27, 53].map(lettre), ["A", "Z", "AA", "AAA"]);
        assert_eq!([1, 4, 9, 14, 1994].map(romain), ["I", "IV", "IX", "XIV", "MCMXCIV"]);
        assert_eq!((lettre(0), romain(4000)), ("0".into(), "4000".into()));
    }
}
