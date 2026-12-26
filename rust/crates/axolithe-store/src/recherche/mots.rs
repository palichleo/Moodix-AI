//! Les mots d'une phrase tels que l'index les cherche : sans accents ni majuscules, de trois lettres au moins, chacun une
//! fois. Un mot se cherche tel quel ou par sa racine (« lampes » trouve « lampe », « lampadaire »).

use std::collections::HashSet;

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Au-delà, une phrase est un texte collé : ses premiers mots suffisent, et la recherche reste rapide.
pub const MOTS_MAX: usize = 40;

/// `texte` sans majuscules, ni accents sur les lettres latines ; ailleurs, le signe fait partie de la lettre (« й »,
/// « プ », « ά »), comme pour l'index.
pub fn plat(texte: &str) -> String {
    let mut accentuable = false;
    let sans = texte.nfd().filter(|lettre: &char| {
        if is_combining_mark(*lettre) {
            return !accentuable;
        }
        accentuable = lettre.is_ascii_alphabetic();
        true
    });
    sans.nfc().flat_map(char::to_lowercase).collect()
}

/// Un caractère d'une écriture sans espace entre les mots (chinois, japonais), ou qui vaut une syllabe et colle au mot sa
/// particule (coréen) : un seul dit déjà beaucoup, et un mot s'y cherche par son début.
fn sans_espace(lettre: char) -> bool {
    matches!(lettre, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{ac00}'..='\u{d7af}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{3ffff}')
}

/// Tous les mots de `texte`, chacun une fois.
pub fn tous(texte: &str) -> Vec<String> {
    let mut vus = HashSet::new();
    plat(texte)
        .split(|lettre: char| !lettre.is_alphanumeric())
        .filter(|mot| mot.chars().count() > 2 || mot.chars().any(sans_espace))
        .filter(|mot| vus.insert((*mot).to_string()))
        .map(str::to_string)
        .collect()
}

/// Les mots de `texte` à chercher.
pub fn mots(texte: &str) -> Vec<String> {
    let mut mots = tous(texte);
    mots.truncate(MOTS_MAX);
    mots
}

/// Après un mot que l'utilisateur est peut-être en train d'écrire : il se cherche par son début. Aucun mot ne porte ce signe.
const EN_COURS: char = '*';

/// Les mots de ce que l'utilisateur tape dans la recherche. Le dernier, court, n'est peut-être pas fini (« lam ») ; un plus long se
/// cherche déjà par sa racine. Rien de plus long que deux lettres (« 3D », « IA ») : ces mots-là se cherchent, entiers.
pub fn tapes(saisie: &str) -> Vec<String> {
    let mut mots = mots(saisie);
    let plat = plat(saisie);
    let dits = || plat.split(|lettre: char| !lettre.is_alphanumeric());
    if mots.is_empty() {
        mots.extend(
            dits()
                .filter(|mot| mot.chars().count() == 2)
                .take(MOTS_MAX)
                .map(str::to_string),
        );
        mots.dedup();
    } else if let Some(dernier) = dits().next_back()
        && let Some(mot) = mots.iter_mut().find(|mot| *mot == dernier)
        && racine(mot).is_none()
    {
        mot.push(EN_COURS);
    }
    mots
}

/// Le début par lequel un mot se cherche aussi : sans ses deux dernières lettres, entre 4 et 7 lettres. Rien pour un mot
/// court, qui se cherche entier.
pub fn racine(mot: &str) -> Option<String> {
    if let Some(debut) = mot.strip_suffix(EN_COURS) {
        return Some(debut.to_string());
    }
    if mot.chars().any(sans_espace) {
        return Some(mot.to_string());
    }
    let lettres = mot.chars().count();
    (lettres > 4).then(|| mot.chars().take((lettres - 2).clamp(4, 7)).collect())
}

/// La demande à l'index pour un mot : lui-même, ou ce qui commence par sa racine. Les mots n'ont que des lettres et des
/// chiffres : rien de ce que l'utilisateur tape n'y est un opérateur.
pub fn demande(mot: &str) -> String {
    match racine(mot) {
        Some(racine) if racine == mot => format!("\"{mot}\"*"),
        Some(racine) => format!("\"{mot}\" OR \"{racine}\"*"),
        None => format!("\"{mot}\""),
    }
}

/// La même en une seule forme, pour compter ce qui la porte : un mot commence toujours par sa racine.
pub fn une_forme(mot: &str) -> String {
    racine(mot).map_or_else(|| format!("\"{mot}\""), |racine| format!("\"{racine}\"*"))
}

/// Si `mot`, lu dans un texte et mis à plat, répond à l'un des mots cherchés.
pub fn repond(mot: &str, cherches: &[String]) -> bool {
    cherches
        .iter()
        .any(|cherche| mot == cherche || racine(cherche).is_some_and(|racine| mot.starts_with(&racine)))
}
