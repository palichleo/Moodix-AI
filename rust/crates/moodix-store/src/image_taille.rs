//! La largeur et la hauteur d'une image PNG ou JPEG lues dans ses premiers octets, sans la décoder : assez pour
//! savoir le format d'une image dont une vidéo part.
//!
//! Telle qu'on la voit : une photo de téléphone prise debout est gardée couchée dans son fichier, avec une note
//! (EXIF) qui dit de la tourner. Le navigateur et le moteur la tournent ; lue telle qu'elle est gardée, la vidéo
//! faite d'elle prenait le format d'une image en paysage.

/// Largeur et hauteur, en points.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Taille {
    pub largeur: u32,
    pub hauteur: u32,
}

fn taille(largeur: u32, hauteur: u32) -> Option<Taille> {
    (largeur > 0 && hauteur > 0 && largeur <= 131_072 && hauteur <= 131_072).then_some(Taille { largeur, hauteur })
}

fn u16_be(octets: &[u8], rang: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*octets.get(rang)?, *octets.get(rang + 1)?]))
}

fn u32_be(octets: &[u8], rang: usize) -> Option<u32> {
    let morceau = octets.get(rang..rang + 4)?;
    Some(u32::from_be_bytes([morceau[0], morceau[1], morceau[2], morceau[3]]))
}

/// La taille de l'image, ou rien.
pub fn taille_image(octets: &[u8]) -> Option<Taille> {
    if octets.len() < 24 {
        return None;
    }
    if u32_be(octets, 0)? == 0x8950_4e47 && &octets[12..16] == b"IHDR" {
        return taille(u32_be(octets, 16)?, u32_be(octets, 20)?);
    }
    if octets[0] != 0xff || octets[1] != 0xd8 {
        return None;
    }
    let mut rang = 2;
    let mut couchee = false;
    while rang + 9 < octets.len() {
        if octets[rang] != 0xff {
            return None;
        }
        let marque = octets[rang + 1];
        if marque == 0xff {
            rang += 1;
            continue;
        }
        // Les marques de début d'image portent la taille ; C4, C8 et CC sont des tables, pas des images.
        if (0xc0..=0xcf).contains(&marque) && ![0xc4, 0xc8, 0xcc].contains(&marque) {
            let largeur = u32::from(u16_be(octets, rang + 7)?);
            let hauteur = u32::from(u16_be(octets, rang + 5)?);
            return if couchee {
                taille(hauteur, largeur)
            } else {
                taille(largeur, hauteur)
            };
        }
        let longueur = usize::from(u16_be(octets, rang + 2)?);
        // Sa note, quand elle en a une : avant l'image, dans un segment à elle (APP1).
        if marque == 0xe1 && !couchee {
            let fin = (rang + 2 + longueur).min(octets.len());
            couchee = tournee_d_un_quart(octets.get(rang + 4..fin).unwrap_or_default());
        }
        rang += 2 + longueur;
    }
    None
}

/// La note d'un JPEG (les octets de son segment « Exif ») dit de tourner l'image d'un quart de tour : les
/// orientations 5 à 8, qui échangent sa largeur et sa hauteur. Une note coupée ou écrite autrement ne dit rien.
fn tournee_d_un_quart(exif: &[u8]) -> bool {
    if exif.len() < 14 || &exif[..6] != b"Exif\0\0" {
        return false;
    }
    let tiff = &exif[6..];
    let petit = match &tiff[..2] {
        b"II" => true,
        b"MM" => false,
        _ => return false,
    };
    let u16_a = |rang: usize| -> Option<u16> {
        let morceau = tiff.get(rang..rang + 2)?;
        let paire = [morceau[0], morceau[1]];
        Some(if petit {
            u16::from_le_bytes(paire)
        } else {
            u16::from_be_bytes(paire)
        })
    };
    let u32_a = |rang: usize| -> Option<u32> {
        let morceau = tiff.get(rang..rang + 4)?;
        let quatre = [morceau[0], morceau[1], morceau[2], morceau[3]];
        Some(if petit {
            u32::from_le_bytes(quatre)
        } else {
            u32::from_be_bytes(quatre)
        })
    };
    let lu = || -> Option<bool> {
        if u16_a(2)? != 42 {
            return Some(false);
        }
        let premier = usize::try_from(u32_a(4)?).ok()?;
        if premier + 2 > tiff.len() {
            return Some(false);
        }
        let entrees = usize::from(u16_a(premier)?);
        for rang in 0..entrees {
            let a = premier + 2 + rang * 12;
            if a + 12 > tiff.len() {
                return Some(false);
            }
            // L'orientation : un seul nombre court.
            if u16_a(a)? == 0x0112 {
                let valeur = u16_a(a + 8)?;
                return Some(u16_a(a + 2)? == 3 && u32_a(a + 4)? == 1 && (5..=8).contains(&valeur));
            }
        }
        Some(false)
    };
    lu().unwrap_or(false)
}

#[cfg(test)]
mod essais {
    //! tests/image-size.mjs.
    use super::*;

    fn court(valeur: u16, petit: bool) -> Vec<u8> {
        if petit {
            valeur.to_le_bytes().to_vec()
        } else {
            valeur.to_be_bytes().to_vec()
        }
    }

    fn long(valeur: u32, petit: bool) -> Vec<u8> {
        if petit {
            valeur.to_le_bytes().to_vec()
        } else {
            valeur.to_be_bytes().to_vec()
        }
    }

    fn exif(orientation: u16, petit: bool, genre: u16, nombre: u32, magique: u16) -> Vec<u8> {
        let mut tiff = if petit { b"II".to_vec() } else { b"MM".to_vec() };
        tiff.extend(court(magique, petit));
        tiff.extend(long(8, petit));
        tiff.extend(court(2, petit));
        for morceau in [court(0x010f, petit), court(2, petit), long(1, petit), long(0, petit)] {
            tiff.extend(morceau);
        }
        for morceau in [
            court(0x0112, petit),
            court(genre, petit),
            long(nombre, petit),
            court(orientation, petit),
            vec![0, 0],
        ] {
            tiff.extend(morceau);
        }
        tiff.extend(long(0, petit));
        let mut corps = b"Exif\0\0".to_vec();
        corps.extend(tiff);
        let mut segment = vec![0xff, 0xe1];
        segment.extend(court(u16::try_from(corps.len() + 2).unwrap(), false));
        segment.extend(corps);
        segment
    }

    fn simple(orientation: u16) -> Vec<u8> {
        exif(orientation, false, 3, 1, 42)
    }

    fn jfif() -> Vec<u8> {
        let mut segment = vec![0xff, 0xe0, 0x00, 0x10];
        segment.extend(b"JFIF\0");
        segment.extend([1, 1, 0, 0, 1, 0, 1, 0, 0]);
        segment
    }

    fn image(largeur: u16, hauteur: u16) -> Vec<u8> {
        let mut segment = vec![0xff, 0xc0, 0x00, 0x11, 8];
        segment.extend(court(hauteur, false));
        segment.extend(court(largeur, false));
        segment.extend([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
        segment
    }

    fn jpeg(segments: &[Vec<u8>]) -> Vec<u8> {
        let mut octets = vec![0xff, 0xd8];
        for segment in segments {
            octets.extend(segment);
        }
        octets.extend([0; 16]);
        octets
    }

    fn t(largeur: u32, hauteur: u32) -> Option<Taille> {
        Some(Taille { largeur, hauteur })
    }

    #[test]
    fn une_photo_gardee_couchee_est_dite_debout() {
        assert_eq!(taille_image(&jpeg(&[jfif(), image(4032, 3024)])), t(4032, 3024));
        for orientation in [1, 2, 3, 4] {
            assert_eq!(
                taille_image(&jpeg(&[simple(orientation), image(4032, 3024)])),
                t(4032, 3024)
            );
        }
        for orientation in [5, 6, 7, 8] {
            for petit in [false, true] {
                let note = exif(orientation, petit, 3, 1, 42);
                assert_eq!(taille_image(&jpeg(&[jfif(), note, image(4032, 3024)])), t(3024, 4032));
            }
        }
        // Une vraie, écrite par Pillow : 8 × 4 gardée, à tourner d'un quart (6).
        let vraie = base64::Engine::decode(
            &base64::engine::general_purpose::STANDARD,
            "/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAEAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL",
        )
        .unwrap();
        assert_eq!(taille_image(&vraie), t(4, 8));
    }

    #[test]
    fn une_note_illisible_ne_dit_rien() {
        let lire = |note: Vec<u8>| taille_image(&jpeg(&[note, image(640, 480)]));
        assert_eq!(lire(exif(6, false, 3, 1, 43)), t(640, 480));
        assert_eq!(lire(exif(6, false, 2, 1, 42)), t(640, 480));
        assert_eq!(lire(exif(6, false, 3, 2, 42)), t(640, 480));
        assert_eq!(lire(simple(9)), t(640, 480));
        assert_eq!(lire(simple(0)), t(640, 480));
        let entiere = simple(6);
        for longueur in 4..entiere.len() {
            let mut coupee = entiere[..2].to_vec();
            coupee.extend(court(u16::try_from(longueur - 2).unwrap(), false));
            coupee.extend(&entiere[4..longueur]);
            let attendu = if longueur < 44 { t(640, 480) } else { t(480, 640) };
            assert_eq!(lire(coupee), attendu, "une note de {longueur} octets");
        }
        let mut nommee = entiere.clone();
        nommee[4] = 0x58;
        assert_eq!(lire(nommee), t(640, 480));
        assert_eq!(taille_image(&jpeg(&[image(640, 480), simple(6)])), t(640, 480));
        let mut png = vec![0u8; 32];
        png[..4].copy_from_slice(&0x8950_4e47u32.to_be_bytes());
        png[12..16].copy_from_slice(b"IHDR");
        png[16..20].copy_from_slice(&1024u32.to_be_bytes());
        png[20..24].copy_from_slice(&768u32.to_be_bytes());
        assert_eq!(taille_image(&png), t(1024, 768));
        assert_eq!(taille_image(&[0; 8]), None);
    }
}
