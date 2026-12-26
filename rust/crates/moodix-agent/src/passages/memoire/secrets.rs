//! Ce qui n'est jamais retenu, reconnu à sa forme : une clé d'accès, un mot de passe donné, une carte bancaire, un IBAN.

use crate::passages::texte::motif;

motif!(
    /// Les débuts connus d'une clé d'accès, et l'en-tête d'une clé privée.
    cle_connue,
    r"(?x)
    (?-u:\b)(?:sk|pk|rk)[-_][A-Za-z0-9_-]{8,} | (?-u:\b)gh[opsur]_[A-Za-z0-9]{16,} | (?-u:\b)github_pat_[A-Za-z0-9_]{16,}
    | (?-u:\b)glpat-[A-Za-z0-9_-]{12,} | (?-u:\b)hf_[A-Za-z0-9]{12,} | (?-u:\b)xox[a-z]-[A-Za-z0-9-]{8,}
    | (?-u:\b)A(?:KIA|SIA)[A-Z0-9]{12,} | (?-u:\b)AIza[A-Za-z0-9_-]{20,} | (?-u:\b)eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}
    | -----BEGIN\ [A-Z\ ]*KEY"
);
motif!(
    /// Un mot de passe, un code ou une clé, puis sa valeur.
    donne,
    r"(?xi)
    (?: mots?\ de\ passe | (?-u:\b)mdp | passwords? | passphrases? | (?-u:\b)pwd | (?-u:\b)passcode
        | codes?\ (?:pin|secret|d['’]acc[eè]s|de\ (?:la\ |ma\ )?carte|de\ s[eé]curit[eé]|du?\ wi-?fi) | (?-u:\b)pin(?-u:\b)(?:\ code)?
        | cl[eé]s?\ (?:d['’]api|api|secr[eè]te|wi-?fi|d['’]acc[eè]s) | (?:api|secret|access)\ keys? | (?-u:\b)tokens? )
    ,? (?: \ [^\s:=]{1,20} ){0,4} \s* (?: : | = | \ (?:est|is|c['’]est)\ ) \s* \S"
);
motif!(suite_de_chiffres, r"[0-9](?:[ .-]?[0-9]){12,18}");
motif!(iban, r"(?i)(?-u:\b)[a-z]{2}[0-9]{2}(?: ?[a-z0-9]){11,30}");
motif!(jeton, r"[A-Za-z0-9_+/=-]{24,}");

/// La clé de Luhn d'une carte bancaire.
fn luhn(chiffres: &str) -> bool {
    let somme: u32 = chiffres
        .bytes()
        .rev()
        .enumerate()
        .map(|(rang, chiffre)| {
            let valeur = u32::from(chiffre - b'0') * if rang % 2 == 1 { 2 } else { 1 };
            if valeur > 9 { valeur - 9 } else { valeur }
        })
        .sum();
    somme.is_multiple_of(10)
}

/// La clé d'un IBAN : ses quatre premiers caractères mis à la fin, le tout vaut 1 modulo 97.
fn iban_juste(texte: &str) -> bool {
    let serre: Vec<char> = texte.chars().filter(|c| !c.is_whitespace()).collect();
    // La phrase continue parfois juste après : chaque longueur possible s'essaie.
    (15..=serre.len()).any(|longueur| {
        let (debut, suite) = serre[..longueur].split_at(4);
        let reste = suite.iter().chain(debut).try_fold(0, |reste: u32, c| {
            let valeur = c.to_digit(36)?;
            Some((reste * if valeur > 9 { 100 } else { 10 } + valeur) % 97)
        });
        reste == Some(1)
    })
}

/// Un long mélange de majuscules, de minuscules et de chiffres d'un seul tenant : une clé, même d'un service inconnu.
fn au_hasard(jeton: &str) -> bool {
    let porte = |sorte: fn(&u8) -> bool| jeton.bytes().filter(sorte).count() >= 3;
    // Un chemin ou une adresse a des barres.
    jeton.matches('/').count() < 3
        && porte(u8::is_ascii_uppercase)
        && porte(u8::is_ascii_lowercase)
        && porte(u8::is_ascii_digit)
}

pub fn porte_un_secret(texte: &str) -> bool {
    let carte = |suite: regex::Match<'_>| {
        let chiffres: String = suite.as_str().chars().filter(char::is_ascii_digit).collect();
        luhn(&chiffres)
    };
    cle_connue().is_match(texte)
        || donne().is_match(texte)
        || suite_de_chiffres().find_iter(texte).any(carte)
        || iban().find_iter(texte).any(|trouve| iban_juste(trouve.as_str()))
        || jeton().find_iter(texte).any(|trouve| au_hasard(trouve.as_str()))
}
