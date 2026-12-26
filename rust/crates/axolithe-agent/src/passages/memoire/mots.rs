//! Les mots d'un texte, pour les comparer : sans accents ni casse, ceux de trois lettres et plus. Une écriture sans blancs entre
//! ses mots se compare par petits morceaux.

use std::collections::BTreeSet;

use unicode_normalization::UnicodeNormalization;

use crate::passages::texte::{blancs_en_un, motif};

motif!(
    /// Une lettre y vaut une syllabe ou un mot : deux qui se suivent disent déjà de quoi on parle.
    syllabes,
    r"[\p{Han}\p{Hiragana}\p{Katakana}]"
);
motif!(
    /// Un alphabet, sans blancs : il en faut trois.
    lettres_serrees,
    r"[\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}]"
);

/// Le texte sans accents, en minuscules.
fn plat(texte: &str) -> String {
    texte
        .nfd()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .flat_map(char::to_lowercase)
        .collect()
}

fn coupes(plat: &str) -> impl Iterator<Item = &str> {
    let suites = plat.split(|c: char| !c.is_alphanumeric()).filter(|mot| !mot.is_empty());
    suites.flat_map(|suite| match suite {
        une if syllabes().is_match(une) => morceaux(une, 2),
        une if lettres_serrees().is_match(une) => morceaux(une, 3),
        mot => vec![mot],
    })
}

/// Les `combien` lettres qui se suivent, à partir de chacune ; la suite entière quand elle n'en a pas autant.
fn morceaux(suite: &str, combien: usize) -> Vec<&str> {
    let mut debuts: Vec<usize> = suite.char_indices().map(|(octet, _)| octet).collect();
    debuts.push(suite.len());
    let morceaux: Vec<&str> = debuts
        .windows(combien + 1)
        .map(|bouts| &suite[bouts[0]..bouts[combien]])
        .collect();
    if morceaux.is_empty() { vec![suite] } else { morceaux }
}

/// Trois lettres ; en octets, pour qu'une écriture dont une lettre vaut un mot (le chinois) y soit dès la première.
fn assez_long(mot: &str) -> bool {
    mot.len() > 2
}

/// Les mots d'un texte, et ses nombres même courts : souvent, c'est le nombre seul qui change (« 12 ruches », « 8 ruches »).
pub fn mots(texte: &str) -> BTreeSet<String> {
    let plat = plat(texte);
    let nombre = |mot: &str| mot.bytes().all(|octet| octet.is_ascii_digit());
    coupes(&plat)
        .filter(|mot| assez_long(mot) || nombre(mot))
        .map(str::to_string)
        .collect()
}

/// La même phrase, au point final, à la casse et aux accents près. Le reste compte : « C# » n'est pas « C++ », ni 65 € 65 $.
pub fn meme_phrase(une: &str, autre: &str) -> bool {
    nue(une) == nue(autre)
}

/// `texte` redit `phrase` tout entière avant d'ajouter autre chose.
pub fn commence_par(texte: &str, phrase: &str) -> bool {
    nue(texte).starts_with(&nue(phrase))
}

fn nue(phrase: &str) -> String {
    let phrase = plat(phrase).replace('’', "'");
    let finie = |c: char| c.is_whitespace() || matches!(c, '.' | '!' | '?' | '…' | '。' | '！' | '？');
    blancs_en_un(phrase.trim_matches(finie))
}

/// La part des mots de `dit` que `texte` porte ; aucune quand il n'a pas de mot.
pub fn part_dite(dit: &str, texte: &str) -> f64 {
    let (dit, texte) = (plat(dit), plat(texte));
    let la: BTreeSet<&str> = coupes(&texte).collect();
    // Une écriture sans blancs entre ses mots se cherche telle quelle.
    let porte = |mot: &str| la.contains(mot) || (!mot.is_ascii() && texte.contains(mot));
    let siens: Vec<&str> = coupes(&dit).filter(|mot| assez_long(mot)).collect();
    let portes = siens.iter().filter(|mot| porte(mot)).count();
    portes as f64 / siens.len().max(1) as f64
}
