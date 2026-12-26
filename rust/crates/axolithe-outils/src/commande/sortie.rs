//! Le texte de ce qu'une commande écrit : de l'UTF-8, et le reste dans la page de code de la console, où écrivent les vieux
//! programmes de Windows (`ipconfig`, `net`, PowerShell).

use axolithe_machine::console;

/// Le texte de `octets`, dont ce qui n'est pas de l'UTF-8 se lit dans la page `page`. Le début d'un caractère, seul à la
/// fin (une commande arrêtée là), n'est d'aucune page.
pub(crate) fn texte(octets: &[u8], page: u32) -> String {
    if page == console::UTF_8 {
        return String::from_utf8_lossy(octets).into_owned();
    }
    let mut texte = String::with_capacity(octets.len());
    let mut autres = Vec::new();
    let vider = |autres: &mut Vec<u8>, texte: &mut String| {
        if !autres.is_empty() {
            match console::lire(autres, page) {
                Some(lu) => texte.push_str(&lu),
                None => texte.push('\u{fffd}'),
            }
            autres.clear();
        }
    };
    let fini = entiers(octets);
    for morceau in octets[..fini].utf8_chunks() {
        if !morceau.valid().is_empty() {
            vider(&mut autres, &mut texte);
            texte.push_str(morceau.valid());
        }
        autres.extend_from_slice(morceau.invalid());
    }
    vider(&mut autres, &mut texte);
    texte.push_str(&String::from_utf8_lossy(&octets[fini..]));
    texte
}

/// Les octets de `octets` jusqu'au dernier caractère entier.
pub(crate) fn entiers(octets: &[u8]) -> usize {
    // Le début du dernier caractère est à trois octets de la fin au plus.
    for recul in 1..=octets.len().min(3) {
        let octet = octets[octets.len() - recul];
        if octet & 0b1100_0000 == 0b1000_0000 {
            continue;
        }
        let taille = match octet {
            0xC2..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF4 => 4,
            _ => 1,
        };
        return octets.len() - if taille > recul { recul } else { 0 };
    }
    octets.len()
}

#[cfg(all(test, windows))]
mod essais {
    use super::*;

    #[test]
    fn ce_qui_n_est_pas_de_l_utf_8_se_lit_dans_la_page_de_la_console() {
        assert_eq!(texte(b"\x82t\x82 \x85\r\n", 850), "été à\r\n");
        // Des accents d'UTF-8 et ceux d'un vieux programme, dans la même sortie.
        assert_eq!(texte("été, puis ".as_bytes(), 850), "été, puis ");
        assert_eq!(texte(b"\xc3\xa9 puis \x82", 850), "é puis é");
        assert_eq!(texte(b"\x82", console::UTF_8), "\u{fffd}");
        // Coupé au milieu d'un caractère : ce n'est pas « ├ ».
        assert_eq!(texte(b"caf\xc3", 850), "caf\u{fffd}");
        assert_eq!(texte(b"\xe2\x82", 850), "\u{fffd}");
    }
}
