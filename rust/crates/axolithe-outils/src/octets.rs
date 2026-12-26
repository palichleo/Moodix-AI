//! Un fichier et le texte qu'il écrit. Un vieux fichier de Windows n'est pas en UTF-8 : ses octets qui n'en sont pas se
//! lisent en Windows-1252, ses accents compris, et une modification ne touche qu'aux siens. Le `>` de Windows PowerShell
//! écrit en UTF-16 : sa marque de début le dit. Une écriture qui échoue laisse le fichier tel qu'il était.

use std::fs::{self, OpenOptions};
use std::io::{self, Write as _};
use std::ops::Range;
use std::path::{Component, Path};

use crate::changements::{Suivi, suivre};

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

/// Un fichier en UTF-16 le dit par ses deux premiers octets : `true` quand l'octet fort vient d'abord.
fn utf_16(octets: &[u8]) -> Option<bool> {
    match octets {
        [0xFF, 0xFE, ..] => Some(false),
        [0xFE, 0xFF, ..] => Some(true),
        _ => None,
    }
}

/// Les caractères de `octets`, en UTF-16, et ce que chacun y prend d'octets.
fn signes_utf_16(octets: &[u8], fort_d_abord: bool) -> impl Iterator<Item = (char, usize)> + '_ {
    let unites = octets.as_chunks::<2>().0.iter().map(move |paire| {
        if fort_d_abord {
            u16::from_be_bytes(*paire)
        } else {
            u16::from_le_bytes(*paire)
        }
    });
    char::decode_utf16(unites).map(|lu| {
        let c = lu.unwrap_or(char::REPLACEMENT_CHARACTER);
        (c, 2 * c.len_utf16())
    })
}

/// Un fichier qui commence par `debut` n'est-il pas du texte ? Un caractère nul le dit.
pub(crate) fn est_binaire(debut: &[u8]) -> bool {
    match utf_16(debut) {
        Some(fort_d_abord) => signes_utf_16(debut, fort_d_abord).any(|(c, _)| c == '\0'),
        None => debut.contains(&0),
    }
}

/// Le texte de `octets`.
pub(crate) fn texte(octets: &[u8]) -> String {
    if let Some(fort_d_abord) = utf_16(octets) {
        return signes_utf_16(octets, fort_d_abord).map(|(c, _)| c).collect();
    }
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
    let utf_16 = utf_16(octets);
    let neuf = if let Some(fort_d_abord) = utf_16 {
        let en_octets = |unite: u16| {
            if fort_d_abord {
                unite.to_be_bytes()
            } else {
                unite.to_le_bytes()
            }
        };
        neuf.encode_utf16().flat_map(en_octets).collect()
    } else if ancien {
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
    let signes: Box<dyn Iterator<Item = (char, usize)> + '_> = match utf_16 {
        Some(fort_d_abord) => Box::new(signes_utf_16(octets, fort_d_abord)),
        None => Box::new(octets.utf8_chunks().flat_map(|morceau| {
            let bons = morceau.valid().chars().map(|c| (c, c.len_utf8()));
            bons.chain(morceau.invalid().iter().map(|octet| (de_1252(*octet), 1)))
        })),
    };
    let mut signes = signes.peekable();
    loop {
        while borne == Some(vu) {
            if !dedans {
                resultat.extend_from_slice(&neuf);
            }
            dedans = !dedans;
            borne = bornes.next();
        }
        let Some((c, mut pris)) = signes.next() else {
            // Un octet seul à la fin d'un fichier en UTF-16.
            resultat.extend_from_slice(&octets[rang..]);
            return Ok(resultat);
        };
        if c == '\r'
            && let Some((_, siens)) = signes.next_if(|(suivant, _)| *suivant == '\n')
        {
            pris += siens;
        }
        if !dedans {
            resultat.extend_from_slice(&octets[rang..rang + pris]);
        }
        rang += pris;
        vu += c.len_utf8();
    }
}

/// Refuse un nom que Windows ne donne à aucun fichier, avec son erreur. Il ne le dit pas toujours lui-même : écrire
/// « note: un.txt » ferait un fichier « note » vide, le contenu caché derrière lui.
pub(crate) fn nom_permis(chemin: &Path) -> io::Result<()> {
    const ERROR_INVALID_NAME: i32 = 123;
    let refuse = |partie: Component<'_>| match partie {
        Component::Normal(nom) => nom.to_string_lossy().contains(['<', '>', ':', '"', '|', '?', '*']),
        Component::Prefix(_) | Component::RootDir | Component::CurDir | Component::ParentDir => false,
    };
    if cfg!(windows) && chemin.components().any(refuse) {
        return Err(io::Error::from_raw_os_error(ERROR_INVALID_NAME));
    }
    Ok(())
}

/// Écrit `octets` dans `chemin` pour le modèle, ses dossiers créés s'il le faut : toutes les écritures de l'agent passent
/// ici, et laissent de quoi les défaire (`changements`).
pub(crate) fn ecrire(chemin: &Path, octets: &[u8], suivi: Suivi<'_>) -> io::Result<()> {
    nom_permis(chemin)?;
    suivre(chemin, octets, suivi, || {
        if let Some(parent) = chemin.parent() {
            fs::create_dir_all(parent)?;
        }
        poser(chemin, octets)
    })
}

/// Met `octets` dans `chemin`, sans le vider d'abord : sa place est prise avant d'y toucher, et un échec (disque plein,
/// fichier tenu par un autre programme) lui rend ce qu'il avait. Le même fichier reste : ses liens, ses droits.
pub(crate) fn poser(chemin: &Path, octets: &[u8]) -> io::Result<()> {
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
    fn un_fichier_en_utf_16_se_lit_et_se_modifie_comme_un_autre() {
        let ecrire = |texte: &str, fort_d_abord: bool| -> Vec<u8> {
            let octets = |unite: u16| {
                if fort_d_abord {
                    unite.to_be_bytes()
                } else {
                    unite.to_le_bytes()
                }
            };
            texte.encode_utf16().flat_map(octets).collect()
        };
        for fort_d_abord in [false, true] {
            let lus = ecrire("\u{feff}été 😀\r\nfin\r\n", fort_d_abord);
            assert!(!est_binaire(&lus));
            assert_eq!(texte(&lus), "\u{feff}été 😀\r\nfin\r\n");
            let vue = texte(&lus).replace("\r\n", "\n");
            let debut = vue.find("fin").unwrap();
            let place: Vec<_> = std::iter::once(debut..debut + 3).collect();
            let voulu = "\u{feff}été 😀\r\nà → 😀\r\nb\r\n";
            assert_eq!(
                remplacer(&lus, &place, "à → 😀\nb").unwrap(),
                ecrire(voulu, fort_d_abord)
            );
            // Un octet de trop à la fin reste le sien.
            let bancal = [lus.as_slice(), b"x"].concat();
            assert_eq!(remplacer(&bancal, &place, "fin").unwrap(), bancal);
        }
        // La marque ne suffit pas : un caractère nul n'est pas du texte. Sans elle, un octet nul non plus.
        assert!(est_binaire(&ecrire("\u{feff}a\0b", false)));
        assert!(est_binaire(&ecrire("ab", false)));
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
