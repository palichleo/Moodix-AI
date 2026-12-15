//! Les prises et les références qu'un texte nomme (`citedIn` de public/cited-takes.mjs) : « la prise 12 »,
//! « prises 3 à 5 », « #ref4 ». Le serveur s'en sert pour garder dans les outils du modèle local les prises dont le
//! dernier message parle (lib/listed-takes.mjs).
//!
//! L'ancien code essayait ses motifs « collants » (`y`) à chaque position ; ici chaque motif commence par `^` et
//! s'essaie sur la suite du texte : aucun de leurs regards en arrière ne remonte avant cette position, sauf celui de
//! `NEXT`, qui y trouve toujours le dernier chiffre lu (jamais une lettre), comme avant.

use crate::motif;
use crate::motifs::{ESPACES_SUR_LA_LIGNE, remplacer_tout, trouve};

/// Au plus autant d'images sous une réponse (`MOST`).
pub const PLUS: usize = 8;

/// Ce qu'un texte nomme.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genre {
    Prise,
    Reference,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cite {
    pub genre: Genre,
    pub numero: i64,
}

const PAS_UNE_PRISE: &str = r"(?!\d|\p{L}|[.,]\d|\s?(?::\d|[x×]\s?\d|%|(?:[kp]|px|s|sec(?:s|onde?s?)?|fps|ips|fois|min(?:utes?)?|images?|frames?|steps?|étapes?|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)(?![\p{L}'’])))";

motif!(reference, r"^#ref(\d{1,4})(?!\d)", "iu");
motif!(
    prise,
    format!(r"^(prises?|take)\s*(?:n[°o]\.?\s*|#\s*)?(\d{{1,4}}){PAS_UNE_PRISE}"),
    "iu"
);
motif!(
    suivante,
    format!(
        r"^([{ESPACES_SUR_LA_LIGNE}]*)(,|&|/|-|–|(?<!\p{{L}})(?:et|ou|and|or|à|au)(?!\p{{L}}))([{ESPACES_SUR_LA_LIGNE}]*)(?:(?:la|les|prises?|take)\s+)?(?:n[°o]\.?\s*|#\s*)?(\d{{1,4}}){PAS_UNE_PRISE}"
    ),
    "iu"
);
motif!(mot, format!(r"^[{ESPACES_SUR_LA_LIGNE}]+\p{{L}}"), "u");
motif!(code, r"```[\s\S]*?(?:```|$)|`[^`\n]*`", "");
motif!(lettre_ou_chiffre, r"^[\p{L}\p{N}]$", "u");

fn longueur(texte: &str) -> usize {
    moodix_store::js::longueur(texte)
}

/// Ce qu'un texte nomme, dans son ordre, chacun une fois (`citedIn`).
pub fn cites_dans(texte: &str) -> Vec<Cite> {
    let source = remplacer_tout(code(), texte, "\n");
    let mut trouves: Vec<Cite> = Vec::new();
    let ajouter = |trouves: &mut Vec<Cite>, genre: Genre, numero: i64| {
        if numero < 1 || trouves.len() >= PLUS || trouves.iter().any(|c| c.genre == genre && c.numero == numero) {
            return;
        }
        trouves.push(Cite { genre, numero });
    };
    let mut at = 0;
    let mut precedent: Option<char> = None;
    while at < source.len() && trouves.len() < PLUS {
        let reste = &source[at..];
        if let Ok(Some(lu)) = reference().captures(reste) {
            let numero = lu.get(1).map_or(0, |m| m.as_str().parse().unwrap_or(0));
            ajouter(&mut trouves, Genre::Reference, numero);
            at += lu.get(0).map_or(1, |m| m.end());
            precedent = source[..at].chars().next_back();
            continue;
        }
        let ici = reste.chars().next().unwrap_or('\0');
        // Un mot ne commence qu'ici (pas « emprise 3 ») ; JavaScript, qui lit par unités UTF-16, ne voit pas une
        // lettre hors du plan de base derrière lui. `\b` refuse aussi « _prise ».
        let colle = precedent.is_some_and(|c| {
            (c.len_utf16() == 1 && trouve(lettre_ou_chiffre(), c.encode_utf8(&mut [0; 4]))) || c == '_'
        });
        if !colle && let Ok(Some(lu)) = prise().captures(reste) {
            let mut dernier: i64 = lu.get(2).map_or(0, |m| m.as_str().parse().unwrap_or(0));
            let mut fin = at + lu.get(0).map_or(0, |m| m.end());
            let plusieurs = lu.get(1).is_some_and(|m| m.as_str().to_lowercase().ends_with('s'));
            ajouter(&mut trouves, Genre::Prise, dernier);
            while let Ok(Some(suite)) = suivante().captures(&source[fin..]) {
                let numero: i64 = suite.get(4).map_or(0, |m| m.as_str().parse().unwrap_or(0));
                let avant = suite.get(1).map_or("", |m| m.as_str());
                let apres_sep = suite.get(3).map_or("", |m| m.as_str());
                let separateur = suite.get(2).map_or("", |m| m.as_str());
                let espaces = longueur(avant) + longueur(apres_sep);
                let apres = fin + suite.get(0).map_or(0, |m| m.end());
                if !plusieurs && separateur == "," {
                    let tout = suite.get(0).map_or("", |m| m.as_str());
                    let saute: String = tout
                        .chars()
                        .skip(avant.chars().count() + 1 + apres_sep.chars().count())
                        .collect();
                    if saute.starts_with(|c: char| c.is_ascii_digit())
                        && trouve(mot(), &source[apres..])
                        && !trouve(suivante(), &source[apres..])
                    {
                        break;
                    }
                }
                let tiret = separateur == "-" || separateur == "–";
                if tiret && espaces > 0 && !(plusieurs && longueur(avant) <= 1 && longueur(apres_sep) <= 1) {
                    break;
                }
                let intervalle = matches!(separateur.to_lowercase().as_str(), "à" | "au" | "-" | "–");
                if intervalle && numero > dernier && numero - dernier <= PLUS as i64 {
                    for entre in dernier + 1..=numero {
                        ajouter(&mut trouves, Genre::Prise, entre);
                    }
                } else {
                    ajouter(&mut trouves, Genre::Prise, numero);
                }
                dernier = numero;
                fin = apres;
            }
            precedent = source[..fin].chars().next_back();
            at = fin;
            continue;
        }
        precedent = Some(ici);
        at += ici.len_utf8();
    }
    trouves
}
