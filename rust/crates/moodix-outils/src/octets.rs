//! Un fichier et le texte qu'il écrit. Un vieux fichier de Windows n'est pas en UTF-8 : ses octets qui n'en sont pas se
//! lisent en Windows-1252, ses accents compris, et une modification ne touche qu'aux siens. Une écriture qui échoue
//! laisse le fichier tel qu'il était.

use std::fs::{self, OpenOptions};
use std::io::{self, Write as _};
use std::ops::Range;
use std::path::Path;

/// Ce que valent les octets 0x80 à 0x9F en Windows-1252 ; ses cinq places vides gardent leur numéro.
const DE_80_A_9F: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’',
    '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];
/// Un fichier d'avant plus lourd n'est pas gardé le temps de l'écriture.
const GARDE_MAX: u64 = 64 * 1024 * 1024;

fn de_1252(octet: u8) -> char {
    match octet {
        0x80..=0x9F => DE_80_A_9F[usize::from(octet - 0x80)],
        autre => char::from(autre),
    }
}

fn en_1252(c: char) -> Option<u8> {
    match u32::from(c) {
        code @ (0..=0x7F | 0xA0..=0xFF) => u8::try_from(code).ok(),
        _ => (0x80..=0x9F).find(|octet| de_1252(*octet) == c),
    }
}

/// Le texte de `octets`.
pub(crate) fn texte(octets: &[u8]) -> String {
    let mut texte = String::with_capacity(octets.len());
    for morceau in octets.utf8_chunks() {
        texte.push_str(morceau.valid());
        texte.extend(morceau.invalid().iter().map(|octet| de_1252(*octet)));
    }
    texte
}

/// Les fins de ligne de `texte` sont-elles pour la plupart `\r\n` ?
pub(crate) fn en_crlf(texte: &str) -> bool {
    texte.matches("\r\n").count() * 2 > texte.matches('\n').count()
}

/// `octets`, les passages `places` de son texte (vu avec des `\n` seuls ; dans l'ordre, sans se recouvrir) remplacés par
/// `remplace`. Le reste garde ses octets, le passage neuf prend les fins de ligne et les accents du fichier. L'erreur : un
/// caractère que le fichier ne sait pas écrire.
pub(crate) fn remplacer(octets: &[u8], places: &[Range<usize>], remplace: &str) -> Result<Vec<u8>, char> {
    let entier = texte(octets);
    let neuf = if en_crlf(&entier) {
        remplace.replace('\n', "\r\n")
    } else {
        remplace.to_owned()
    };
    // En Windows-1252 : des octets qui ne sont pas de l'UTF-8, et aucun accent qui en soit.
    let ancien = std::str::from_utf8(octets).is_err() && octets.utf8_chunks().all(|morceau| morceau.valid().is_ascii());
    let neuf = if ancien {
        neuf.chars()
            .map(|c| en_1252(c).ok_or(c))
            .collect::<Result<Vec<u8>, char>>()?
    } else {
        neuf.into_bytes()
    };
    let mut resultat = Vec::with_capacity(octets.len() + neuf.len());
    let mut bornes = places.iter().flat_map(|place| [place.start, place.end]);
    let mut borne = bornes.next();
    let mut dedans = false;
    // Où l'on en est dans le texte vu, et dans les octets.
    let (mut vu, mut rang) = (0, 0);
    let mut signes = octets
        .utf8_chunks()
        .flat_map(|morceau| {
            let bons = morceau.valid().chars().map(|c| (c, c.len_utf8()));
            bons.chain(morceau.invalid().iter().map(|octet| (de_1252(*octet), 1)))
        })
        .peekable();
    loop {
        while borne == Some(vu) {
            if !dedans {
                resultat.extend_from_slice(&neuf);
            }
            dedans = !dedans;
            borne = bornes.next();
        }
        let Some((c, mut pris)) = signes.next() else {
            return Ok(resultat);
        };
        if c == '\r' && signes.next_if(|(suivant, _)| *suivant == '\n').is_some() {
            pris += 1;
        }
        if !dedans {
            resultat.extend_from_slice(&octets[rang..rang + pris]);
        }
        rang += pris;
        vu += c.len_utf8();
    }
}

/// Écrit `octets` dans `chemin`, sans le vider d'abord : sa place est prise avant d'y toucher, et un échec (disque plein,
/// fichier tenu par un autre programme) lui rend ce qu'il avait. Le même fichier reste : ses liens, ses droits.
pub(crate) fn ecrire(chemin: &Path, octets: &[u8]) -> io::Result<()> {
    let mut fichier = match OpenOptions::new().write(true).open(chemin) {
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
            let mut neuf = OpenOptions::new().write(true).create_new(true).open(chemin)?;
            let fait = neuf.write_all(octets);
            drop(neuf);
            if fait.is_err() {
                let _ = fs::remove_file(chemin);
            }
            return fait;
        }
        ouvert => ouvert?,
    };
    let avant = fichier.metadata()?.len();
    let garde = if avant <= GARDE_MAX {
        fs::read(chemin)?
    } else {
        Vec::new()
    };
    let taille = octets.len() as u64;
    let fait = (|| {
        if taille > avant {
            fichier.set_len(taille)?;
        }
        fichier.write_all(octets)?;
        fichier.set_len(taille)
    })();
    if fait.is_err() {
        let _ = io::Seek::rewind(&mut fichier).and_then(|()| fichier.write_all(&garde));
        let _ = fichier.set_len(avant);
    }
    fait
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn chaque_octet_se_lit_et_se_recrit_le_meme() {
        for octet in 0..=255 {
            assert_eq!(en_1252(de_1252(octet)), Some(octet));
        }
        assert_eq!(texte(b"d\xe9j\xe0 \x80"), "déjà €");
        assert_eq!(texte("déjà €".as_bytes()), "déjà €");
        assert_eq!(en_1252('→'), None);
    }

    #[test]
    fn seul_le_passage_remplace_change_d_octets() {
        let place = |octets: &[u8], mot: &str| {
            let vue = texte(octets).replace("\r\n", "\n");
            let debut = vue.find(mot).unwrap();
            std::iter::once(debut..debut + mot.len()).collect::<Vec<_>>()
        };
        let faire = |octets: &[u8], mot: &str, neuf: &str| remplacer(octets, &place(octets, mot), neuf);
        assert_eq!(
            faire(b"\xe9\r\n\xe0 b\r\n", "à b", "ç\nd").unwrap(),
            b"\xe9\r\n\xe7\r\nd\r\n"
        );
        assert_eq!(faire(b"\xe9 b", "b", "→"), Err('→'));
        // Un octet perdu dans de l'UTF-8 n'en fait pas un fichier de Windows-1252.
        assert_eq!(faire("é \u{e0} b".as_bytes(), "b", "ç").unwrap(), "é à ç".as_bytes());
        assert_eq!(
            faire(b"\xc3\xa9 \xff b", "b", "\u{e7}").unwrap(),
            b"\xc3\xa9 \xff \xc3\xa7"
        );
        // Des fins de ligne mêlées restent les leurs.
        assert_eq!(faire(b"a\nb\r\nc\nd\n", "c", "e\nf").unwrap(), b"a\nb\r\ne\nf\nd\n");
        assert_eq!(remplacer(b"aXaX", &[0..1, 2..3], "").unwrap(), b"XX");
    }
}
